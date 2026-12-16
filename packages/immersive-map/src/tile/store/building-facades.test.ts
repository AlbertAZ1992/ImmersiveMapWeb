import { describe, expect, it } from "vitest";
import { facadeTable, writeFacades } from "./building-facades.ts";
import type { ArenaSlot, TileArenaMeta } from "./tile-gpu.ts";

const slots: ArenaSlot[] = [
  { kind: "extrudedVertices" },
  { kind: "extrudedIndices" },
  { kind: "extrudedStyles" },
];

function tile(width: 2 | 4) {
  const arena = new ArrayBuffer(528);
  const meta = {
    buildingAnchors: [[3, 9], [2, 7]],
    buildingRanges: [["22", 3, 3], ["56", 0, 3]],
    spans: [
      { byteOffset: 0, byteCount: 72, elementCount: 6 },
      { byteOffset: 256, byteCount: width * 6, elementCount: 6, indexWidth: width },
      { byteOffset: 512, byteCount: 8, elementCount: 1 },
    ],
  } as unknown as TileArenaMeta;
  const Type = width === 2 ? Uint16Array : Uint32Array;
  new Type(arena, 256, 6).set([0, 1, 2, 3, 4, 5]);
  new Uint8Array(arena, 512).fill(37);
  const vertices = new Int16Array(arena);
  for (const [i, z] of [-4, 48, 17, 12, 9, 123].entries()) {
    vertices[i * 6 + 2] = z;
    vertices[i * 6 + 5] = i < 3 ? 0 : 1;
  }
  return { arena, meta };
}

function records({ arena, meta }: ReturnType<typeof tile>) {
  const layout = facadeTable(meta, slots, arena.byteLength)!;
  const { offset, byteCount } = layout.table;
  expect(offset % 256).toBe(0);
  const result = new ArrayBuffer(offset + byteCount);
  writeFacades(result, arena, meta, layout);
  expect(new Uint8Array(result, offset, 8)).toEqual(new Uint8Array(arena, 512, 8));
  return new Float32Array(result, offset + 16);
}

describe("facade table", () => {
  it.each([2, 4] as const)("resolves feature IDs via %i-byte indices", (width) => {
    const sample = tile(width);
    const data = records(sample);
    expect([...data.slice(0, 3)]).toEqual([3, 9, 12]);
    expect([...data.slice(4, 7)]).toEqual([2, 7, 30.75]);
    expect(data[3]).not.toBe(data[7]);
    sample.meta.buildingRanges.reverse();
    expect(records(sample)).toEqual(data);
    sample.meta.buildingRanges = [["22", 0, 3]];
    expect(records(sample)[3]).toEqual(data[7]);
    expect(records(sample)[7]).toBe(0);
  });

  it.each([2, 4] as const)("separates grouped interior buildings with %i-byte indices", (width) => {
    const sample = tile(width);
    sample.meta.buildingRanges = [["22", 0, 3], ["22", 3, 3]];
    const positions = new Int16Array(sample.arena);
    for (let i = 0; i < 6; i++) {
      positions[i * 6] = 120 + i;
      positions[i * 6 + 1] = 400;
    }
    const data = records(sample);
    expect(data[3]).not.toBe(data[7]);
    sample.meta.buildingRanges.reverse();
    expect(records(sample)).toEqual(data);

    // A clipped piece keeps its ID seed even if the neighbour has no other pieces.
    positions[0] = 0;
    positions[18] = 4096 * 4;
    const clipped = records(sample);
    expect(clipped[3]).toEqual(clipped[7]);
    sample.meta.buildingRanges = [["22", 0, 3]];
    expect(records(sample)[3]).toEqual(clipped[3]);
  });

  it("skips unpopulated or incompatible vertex data", () => {
    const { meta, arena } = tile(2);
    meta.spans[0]!.byteCount = 64;
    expect(facadeTable(meta, slots, arena.byteLength)).toBeUndefined();
    meta.spans[0]!.byteCount = 72;
    meta.buildingAnchors = [];
    expect(facadeTable(meta, slots, arena.byteLength)).toBeUndefined();
  });
});
