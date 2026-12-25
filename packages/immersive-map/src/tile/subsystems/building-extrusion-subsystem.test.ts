import { describe, expect, it } from "vitest";
import { BuildingRise } from "./building-extrusion-subsystem.ts";

function placement(x: number, y: number, z = 14, worldWrap = 0) {
  const tile = { x, y, z };
  return { placeIn: { tile, worldWrap }, resident: { tile } };
}

const block = placement(320, 600);
const other = placement(321, 600);
const loading = { isModelTilePending: (tile: { x: number }) => tile.x === 320 };
const ready = { isModelTilePending: () => false };

describe("ordinary buildings with an optional model archive", () => {
  it("bounds a stalled model by the normal rise and keeps neighboring blocks visible", () => {
    const rise = new BuildingRise();
    rise.advance([], 0, 0.3);
    rise.advance([block, other], 1, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(false);
    expect(rise.isVisible(other.placeIn)).toBe(true);
    expect(rise.isAnimating).toBe(true);
    rise.advance([block, other], 1.15, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(false);
    rise.advance([block, other], 1.31, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(true);
    expect(rise.heightScale(block.placeIn, 1.31)).toBe(1);
    expect(rise.isAnimating).toBe(false);
  });

  it("continues the original rise on arrival and keeps the block on later requests", () => {
    const rise = new BuildingRise();
    rise.advance([], 0, 0.3);
    rise.advance([block], 1, 0.3, loading);
    rise.advance([block], 1.15, 0.3, ready);
    expect(rise.isVisible(block.placeIn)).toBe(true);
    expect(rise.heightScale(block.placeIn, 1.15)).toBeCloseTo(0.875);
    rise.advance([block], 1.2, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(true);
  });

  it("keeps the opening view and inherited heights through a zoom", () => {
    const rise = new BuildingRise();
    const parent = placement(160, 300, 13);
    rise.advance([parent], 0, 0.3, { isModelTilePending: () => true });
    expect(rise.isVisible(parent.placeIn)).toBe(true);
    rise.advance([block], 0.1, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(true);
    expect(rise.heightScale(block.placeIn, 0.1)).toBe(1);
  });

  it("draws immediately with motion disabled and does not retain old waits", () => {
    const rise = new BuildingRise();
    rise.advance([], 0, 0.3);
    rise.advance([block], 1, 0.3, loading);
    rise.advance([block], 1.01, 0, loading);
    expect(rise.isVisible(block.placeIn)).toBe(true);
    rise.advance([], 2, 0.3);
    rise.advance([block], 3, 0.3);
    expect(rise.isVisible(block.placeIn)).toBe(true);
  });

  it("keeps a standing world copy when the same block enters across the date line", () => {
    const rise = new BuildingRise();
    const copy = placement(320, 600, 14, 1);
    rise.advance([block], 0, 0.3, ready);
    rise.advance([block, copy], 1, 0.3, loading);
    expect(rise.isVisible(block.placeIn)).toBe(true);
    expect(rise.isVisible(copy.placeIn)).toBe(false);
    rise.advance([block, copy], 1.31, 0.3, loading);
    expect(rise.isVisible(copy.placeIn)).toBe(true);
  });
});
