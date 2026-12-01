// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { ReplacedBuildings, SceneModelFrameState } from "./scene-model-frame-state.ts";

/** Swift `ReplacedBuildingsTests`: a map tile leaves out the ids listed for its own zoom. */
describe("ReplacedBuildings", () => {
  it("gives a map tile the list of its own zoom", () => {
    const replaced = new ReplacedBuildings({ 14: [100], 15: [1, 2] });
    expect([...replaced.ids(14)]).toEqual([100]);
    expect([...replaced.ids(15)]).toEqual([1, 2]);
  });

  it("gives a tile deeper than every list the deepest", () => {
    const replaced = new ReplacedBuildings({ 14: [100], 15: [1, 2] });
    expect([...replaced.ids(16)]).toEqual([1, 2]);
  });

  it("gives a shallower tile with no list of its own none", () => {
    expect(new ReplacedBuildings({ 15: [1, 2] }).ids(14).size).toBe(0);
    expect(ReplacedBuildings.none.ids(15).size).toBe(0);
  });

  it("adds the lists of several model tiles up zoom by zoom", () => {
    let replaced = ReplacedBuildings.none;
    expect(replaced.isEmpty).toBe(true);
    replaced = replaced.union(new Map([[14, new Set([100])], [15, new Set([1])]]));
    replaced = replaced.union(new Map([[15, new Set([2])]]));
    expect(replaced.equals(new ReplacedBuildings({ 14: [100], 15: [1, 2] }))).toBe(true);
    expect(replaced.isEmpty).toBe(false);
    expect(new ReplacedBuildings({ 15: [] }).isEmpty).toBe(true);
    // The union leaves the lists it started from as they were.
    expect(ReplacedBuildings.none.isEmpty).toBe(true);
  });

});

/** Swift `ExtrusionRiseTests`: the buildings of a map tile wait for the model tile it lies in, of whichever level of detail is on its way, and a map tile coarser than that model tile does not. */
describe("SceneModelFrameState.isModelTilePending", () => {
  it("says whether a model tile over a map tile is on its way", () => {
    const state = new SceneModelFrameState();
    expect(state.isModelTilePending({ x: 9651, y: 12319, z: 15 })).toBe(false);

    state.pendingModelTiles = new Set(["14/4825/6159"]);
    expect(state.isModelTilePending({ x: 9651, y: 12319, z: 15 })).toBe(true);
    expect(state.isModelTilePending({ x: 4825, y: 6159, z: 14 })).toBe(true);
    expect(state.isModelTilePending({ x: 4826, y: 6159, z: 14 })).toBe(false);
    // Coarser than the model tile.
    expect(state.isModelTilePending({ x: 2412, y: 3079, z: 13 })).toBe(false);

    // Zoom 13 is no level.
    state.pendingModelTiles = new Set(["13/2412/3079"]);
    expect(state.isModelTilePending({ x: 9651, y: 12319, z: 15 })).toBe(false);
  });

  /** A map tile of the frame's base zoom waits for the finer model tiles under it, which it asked for. A coarser map tile does not. */
  it("makes a map tile of the base zoom wait for the model tiles under it", () => {
    const state = new SceneModelFrameState();
    state.baseMapZoom = 15;
    state.pendingModelTiles = new Set(["16/19303/24639"]);
    expect(state.isModelTilePending({ x: 9651, y: 12319, z: 15 })).toBe(true);
    expect(state.isModelTilePending({ x: 9652, y: 12319, z: 15 })).toBe(false);
    // Above the base zoom.
    expect(state.isModelTilePending({ x: 4825, y: 6159, z: 14 })).toBe(false);

    // Not of the base zoom.
    state.baseMapZoom = 16;
    expect(state.isModelTilePending({ x: 9651, y: 12319, z: 15 })).toBe(false);
  });
});
