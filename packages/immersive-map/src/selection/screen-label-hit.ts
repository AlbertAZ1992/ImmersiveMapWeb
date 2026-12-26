import type { RoadLabelTileRecord } from "../labels/road/road-label-cache.ts";
import type { GeoCoordinate } from "../geo/geo-coordinate.ts";
import { ImmersiveMapProjection as projection } from "../geo/immersive-map-projection.ts";
import { LabelFrameRecordLayout as L } from "../labels/base/base-label-cache.ts";
import type { BaseLabelPrepare } from "../labels/subsystems/base-label-prepare.ts";
import type { LabelOpacityFrame } from "../style/theme.ts";
import type { TextLabelPlacementInput } from "../tile/store/prepared-labels.ts";
import type { Tile } from "../tile/tile.ts";
import type { ImmersiveMapScreenPoint } from "./immersive-map-selection.ts";

/** A named point or place in the last screen layout. IDs stay lossless at 64 bits. */
export interface ImmersiveMapLabelHit {
  readonly name: string;
  readonly category: string | null;
  readonly featureId: string | null;
  readonly poi: boolean;
  readonly road?: boolean;
  readonly nearby: boolean;
  readonly coordinate: GeoCoordinate;
}

interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly drawWidth: number;
  readonly drawHeight: number;
  readonly pixelsPerPoint: number;
  readonly opacity: LabelOpacityFrame;
}

interface Match {
  hit: ImmersiveMapLabelHit;
  rank: number;
  distance: number;
}

function coordinate(tile: Tile, uv: readonly [number, number]): GeoCoordinate {
  const side = 2 ** tile.z;
  const x = (tile.x + uv[0]) / side;
  const y = (tile.y + uv[1]) / side;
  return {
    latitude: projection.latitudeFromNormalizedWorldY(y) * (180 / Math.PI),
    longitude: projection.longitudeFromNormalizedWorldX(x) * (180 / Math.PI),
  };
}

function pickable(
  input: TextLabelPlacementInput,
  opacity: LabelOpacityFrame,
  alpha: number,
) {
  const pick = input.pick;
  if (!pick) return null;
  const strength = pick.opacity * (pick.poi ? opacity.pois : opacity.names);
  return strength * alpha > 0.01 ? pick : null;
}

type Query = {
  viewport: Viewport;
  point: ImmersiveMapScreenPoint;
  radius: number;
};

function canPick({ viewport: v, point: p, radius }: Query) {
  if (!(Math.min(v.width, v.height, v.drawWidth, v.drawHeight) > 0)) return false;
  if (!(p.x >= 0 && p.y >= 0 && p.x < v.width && p.y < v.height)) return false;
  return Number.isFinite(radius) && radius >= 0;
}

// The layout's origin is at the bottom left in device pixels.
function probe(q: Query, cx: number, cy: number, halfWidth: number, halfHeight: number) {
  const { width, height, drawWidth, drawHeight } = q.viewport;
  if (!(halfWidth > 0 && halfHeight > 0)) return;
  if (cx + halfWidth <= 0 || cx - halfWidth >= drawWidth) return;
  if (cy + halfHeight <= 0 || cy - halfHeight >= drawHeight) return;
  const sx = width / drawWidth;
  const sy = height / drawHeight;
  const dx = q.point.x - cx * sx;
  const dy = q.point.y - (drawHeight - cy) * sy;
  const gap = Math.max(Math.abs(dx) - halfWidth * sx, Math.abs(dy) - halfHeight * sy);
  if (!(gap <= q.radius)) return;
  return { nearby: gap > 0, distance: dx * dx + dy * dy };
}

function improves(best: Match | undefined, rank: number, distance: number) {
  return !best || rank < best.rank || (rank === best.rank && distance < best.distance);
}

function pointMatch(
  prepare: BaseLabelPrepare, q: Query, i: number, best: Match | undefined,
): Match | undefined {
  const { baseCache: cache } = prepare;
  const data = cache.frameRecords;
  const r = i * L.floats;
  if (!prepare.isBaseLabelVisible(i) || !data[r + L.visible]) return best;
  const scale = data[r + L.perspectiveScale]! * q.viewport.pixelsPerPoint * 0.5;
  const hit = probe(
    q, data[r + L.screenX]!, data[r + L.screenY]!,
    data[r + L.sizeX]! * scale, data[r + L.sizeY]! * scale,
  );
  if (!hit) return best;
  const owner = cache.tileRecords[cache.tileSlots[i]!]!;
  const input = owner.resident.gpu.meta.labels.text.placementInputs[i - owner.start]!;
  const pick = pickable(input, q.viewport.opacity, data[r + L.fadeAlpha]!);
  if (!pick) return best;
  const { nearby, distance } = hit;
  const { name, featureId, category, poi } = pick;
  const rank = (nearby ? 3 : 0) + (poi ? 0 : 2);
  if (!improves(best, rank, distance)) return best;
  const anchor = coordinate(owner.resident.tile, input.uv);
  return { rank, distance, hit: { name, featureId, category, poi, nearby, coordinate: anchor } };
}

// Test the placed glyphs. The rectangle around an entire street also covers the
// empty space inside bends. Rivers share this pipeline but have no roadOpacity.
function roadMatch(
  prepare: BaseLabelPrepare, q: Query, record: RoadLabelTileRecord, i: number,
  best: Match | undefined,
): Match | undefined {
  const { placements: p, boxHalfSizes: sizes } = record.placement;
  if (!p[i * 4 + 3]) return best;
  const { glyphInstances, anchors, pathPoints } = record.geometry;
  const local = glyphInstances[i]!;
  const instance = record.instanceStart + local;
  if (!prepare.roadCollisionVisibility[instance]) return best;
  const hit = probe(q, p[i * 4]!, p[i * 4 + 1]!, sizes[i * 2]!, sizes[i * 2 + 1]!);
  if (!hit) return best;
  const labels = record.resident.gpu.meta.labels.road.pathLabels;
  const label = labels[record.pathLabelIndices[anchors[local * 3]!]!];
  if (!label?.roadOpacity || !label.text.trim()) return best;
  if (!(label.roadOpacity * q.viewport.opacity.names * prepare.roadAlphas[instance]! > 0.01)) {
    return best;
  }
  const { nearby, distance } = hit;
  const rank = nearby ? 4 : 1;
  if (!improves(best, rank, distance)) return best;
  const offset = anchors[local * 3 + 2]! * 2;
  const uv = [pathPoints[offset]!, pathPoints[offset + 1]!] as const;
  // A street can combine several segments. Its layout key is not a source ID.
  return {
    rank, distance,
    hit: {
      name: label.text.trim(), category: "road", road: true, poi: false, nearby,
      featureId: null, coordinate: coordinate(record.resident.tile, uv),
    },
  };
}

// Rank exact hits before nearby ones, then shops, streets and areas. Nothing
// runs per frame and no separate copy of the visible label set is maintained.
export function pickScreenLabel(
  prepare: BaseLabelPrepare,
  viewport: Viewport,
  point: ImmersiveMapScreenPoint,
  radius: number,
): ImmersiveMapLabelHit | null {
  const q = { viewport, point, radius };
  if (!canPick(q)) return null;
  const { spans } = prepare;
  let best: Match | undefined;
  for (let span = 0; span + 1 < spans.length; span += 2) {
    for (let i = spans[span]!; i < spans[span + 1]!; i++) {
      best = pointMatch(prepare, q, i, best);
    }
  }
  if (!viewport.opacity.names || best?.rank === 0) return best?.hit ?? null;
  for (const { record } of prepare.roadDraws) {
    for (let i = 0; i < record.glyphCount; i++) best = roadMatch(prepare, q, record, i, best);
  }
  return best?.hit ?? null;
}
