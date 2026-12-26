import { describe, expect, it } from "vitest";
import { ExtrusionRise } from "../../utils/extrusion-rise.ts";
import { visibleTileKey } from "../placement/place-tile.ts";
import { squaresOverlap } from "./standing-frame.ts";

const block = { tile: { x: 320, y: 600, z: 14 }, worldWrap: 0 };
const other = { tile: { x: 321, y: 600, z: 14 }, worldWrap: 0 };

describe("ordinary blocks rise independently of the optional model archive", () => {
  it("raises adjacent blocks without waiting for a model", () => {
    const rise = new ExtrusionRise(visibleTileKey);
    rise.advance([], 0, 0.3);
    rise.advance([block, other], 1, 0.3);
    expect(rise.isAnimating).toBe(true);
    expect(rise.heightScale(block, 1.15)).toBeCloseTo(0.875);
    expect(rise.heightScale(other, 1.15)).toBeCloseTo(0.875);
    rise.advance([block], 1.31, 0.3);
    expect(rise.heightScale(block, 1.31)).toBe(1);
    expect(rise.isAnimating).toBe(false);
  });

  it("continues the original rise during subsequent frames", () => {
    const rise = new ExtrusionRise(visibleTileKey);
    rise.advance([], 0, 0.3);
    rise.advance([block], 1, 0.3);
    rise.advance([block], 1.15, 0.3);
    expect(rise.heightScale(block, 1.15)).toBeCloseTo(0.875);
    rise.advance([block], 1.2, 0.3);
    expect(rise.startTime(block)).toBe(1);
  });

  it("keeps opening and inherited heights through a zoom", () => {
    const rise = new ExtrusionRise(visibleTileKey);
    const parent = { tile: { x: 160, y: 300, z: 13 }, worldWrap: 0 };
    rise.advance([parent], 0, 0.3);
    expect(rise.heightScale(parent, 0)).toBe(1);
    rise.advance([block], 0.1, 0.3, squaresOverlap);
    expect(rise.heightScale(block, 0.1)).toBe(1);
  });

  it("draws immediately with motion disabled", () => {
    const rise = new ExtrusionRise(visibleTileKey);
    rise.advance([], 0, 0.3);
    rise.advance([block], 1, 0.3);
    rise.advance([block], 1.01, 0);
    expect(rise.heightScale(block, 1.01)).toBe(1);
  });

  it("keeps a standing world copy when the same block enters across the date line", () => {
    const rise = new ExtrusionRise(visibleTileKey);
    const copy = { ...block, worldWrap: 1 };
    rise.advance([block], 0, 0.3);
    rise.advance([block, copy], 1, 0.3, squaresOverlap);
    expect(rise.heightScale(block, 1)).toBe(1);
    expect(rise.heightScale(copy, 1)).toBe(0);
    rise.advance([block, copy], 1.31, 0.3);
    expect(rise.heightScale(copy, 1.31)).toBe(1);
  });
});
