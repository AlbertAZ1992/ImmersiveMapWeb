import type { ArenaSpan } from "./tile-gpu.ts";
import type { BuildingTileMeta } from "../../buildings/building-tile-format.ts";
import { tileBuildingRanges } from "../tile-building-range.ts";

const stride = 12;

/** Keep one vec4 per volume after a copy of the colour table, outside the cached tile. */
export interface FacadeTable {
  readonly offset: number;
  readonly byteCount: number;
  readonly first: number;
}

export function facadeTable(meta: BuildingTileMeta, bytes: number) {
  const [vertices, indices, styles] = meta.spans;
  const count = meta.buildingAnchors.length;
  if (!count || !vertices || !indices || !styles || !indices.indexWidth) return;
  if (vertices.byteCount !== vertices.elementCount * stride || count > vertices.elementCount) return;
  if (!styles.byteCount || styles.byteCount !== styles.elementCount * 8) return;
  const padded = Math.ceil(styles.byteCount / 16) * 16;
  const table: FacadeTable = {
    offset: Math.ceil(bytes / 256) * 256,
    first: padded / 16,
    byteCount: padded + count * 16,
  };
  return { table, styles, vertices, indices };
}

function stableSeed(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

// XY coordinates use quarter units in a 4096-unit tile. Clipped volumes keep
// their original feature seed because their local anchors differ across neighbours.
function touchesEdge(x: number, y: number) {
  const limit = 4 * 4096;
  return x <= 0 || y <= 0 || x >= limit || y >= limit;
}

function indexView(arena: ArrayBuffer, span: ArenaSpan) {
  const Type = span.indexWidth === 2 ? Uint16Array : Uint32Array;
  return new Type(arena, span.byteOffset, span.byteCount / Type.BYTES_PER_ELEMENT);
}

/** Vertices carry a building ordinal. Ranges are sorted by feature ID, not ordinal. */
export function writeFacades(
  output: ArrayBuffer,
  arena: ArrayBuffer,
  meta: BuildingTileMeta,
  layout: NonNullable<ReturnType<typeof facadeTable>>,
) {
  const { table, vertices, indices, styles } = layout;
  const bytes = new Uint8Array(arena, styles.byteOffset, styles.byteCount);
  new Uint8Array(output, table.offset, styles.byteCount).set(bytes);
  const records = new Float32Array(output, table.offset + table.first * 16, meta.buildingAnchors.length * 4);
  meta.buildingAnchors.forEach(([x, y], i) => {
    records[i * 4] = x;
    records[i * 4 + 1] = y;
  });
  const words = new Uint16Array(arena, vertices.byteOffset, vertices.byteCount / 2);
  const signed = new Int16Array(arena, vertices.byteOffset, words.length);
  const edges = new Uint8Array(meta.buildingAnchors.length);
  for (let i = 0; i < words.length; i += stride / 2) {
    if (touchesEdge(signed[i]!, signed[i + 1]!)) edges[words[i + 5]!] = 1;
    const field = words[i + 5]! * 4 + 2;
    if (field < records.length) records[field] = Math.max(records[field]!, signed[i + 2]! * 0.25);
  }
  const elements = indexView(arena, indices);
  const ranges = meta.buildingRanges ?? [];
  const lookup = tileBuildingRanges(ranges);
  for (let i = 0; i < ranges.length; i++) {
    const [id, start, count] = ranges[i]!;
    if (!count || start >= elements.length) continue;
    const ordinal = words[elements[start]! * (stride / 2) + 5];
    if (ordinal === undefined || ordinal >= records.length / 4) continue;
    lookup.ordinals[i] = ordinal;
    // A single multipart feature may contain an entire neighbourhood.
    const grouped = ranges[i - 1]?.[0] === id || ranges[i + 1]?.[0] === id;
    const [x, y] = meta.buildingAnchors[ordinal]!;
    const key = grouped && !edges[ordinal] ? id + "/" + Math.round(x) + "/" + Math.round(y) : id;
    records[ordinal * 4 + 3] = stableSeed(key);
  }
  return lookup;
}
