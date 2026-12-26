import { describe, it, expect } from "vitest";
import { landmarkCuts, tileBuildingRanges } from "../tile-building-range.ts";

const tile = { x: 320, y: 600, z: 16 };
const ranges = tileBuildingRanges([["22", 0, 3], ["22", 3, 6], ["45", 9, 3]]);
ranges.ordinals.set([1, 0, 2]);
const buildingAnchors = new Float32Array([3950, 120, 1024, 2048, 1024, 2048]);
const owner = { ranges, tile, buildingAnchors };
const mask = {
  ids: new Map([[14, new Set([22])]]),
  x: 320.25 / 65536,
  y: 600.5 / 65536,
  radius: 0.01 / 65536,
};

describe("legacy landmark ids on independent building tiles", () => {
  it("leaves distant parts of the same feature and restores the tower when removed", () => {
    expect(landmarkCuts(owner, [mask])).toEqual(Uint32Array.of(0, 3));
    expect(landmarkCuts(owner, [])).toBeUndefined();
    expect(landmarkCuts(owner, [{ ...mask, x: mask.x + 1 }])).toEqual(Uint32Array.of(0, 3));
  });

  it("honors explicit zoom-specific masks before the old z14 ids", () => {
    const ids = new Map([...mask.ids, [16, new Set([45])]]);
    expect(landmarkCuts(owner, [{ ...mask, ids }])).toEqual(Uint32Array.of(9, 12));
  });

  it("does not remove volumes without an anchor or an id", () => {
    expect(landmarkCuts({ ...owner, buildingAnchors: new Float32Array() }, [mask])).toBeUndefined();
    expect(landmarkCuts({ ...owner, ranges: undefined }, [mask])).toBeUndefined();
  });
});
