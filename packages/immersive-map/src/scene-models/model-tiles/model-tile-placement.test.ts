// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { ImmersiveMapProjection } from "../../geo/immersive-map-projection.ts";
import { mat4TransformVec4 } from "../../math/matrix.ts";
import type { VisibleTile } from "../../tile/placement/place-tile.ts";
import { modelTilePlacement, wantedModelTiles } from "./model-tile-placement.ts";

/** Swift `ModelTileWantedTilesTests`: the model tiles over the map tiles a frame draws, and the ring around them, nearest first. */
const visible = (x: number, y: number, z: number, worldWrap = 0): VisibleTile => ({ tile: { x, y, z }, worldWrap });
const wanted = (x: number, y: number, worldWrap = 0): VisibleTile => visible(x, y, 14, worldWrap);
const keys = (tiles: readonly VisibleTile[]) => tiles.map((t) => `${t.tile.z}/${t.tile.x}/${t.tile.y}@${t.worldWrap}`);

describe("wantedModelTiles", () => {
  it("wants a map tile of the same zoom and its ring", () => {
    const tiles = wantedModelTiles([visible(9904, 5121, 14)], 14, 15);
    expect(tiles[0]).toEqual(wanted(9904, 5121));
    expect(tiles.length).toBe(9);
    expect(new Set(keys(tiles)).size).toBe(9);
    expect(keys(tiles)).toContain("14/9903/5120@0");
    expect(keys(tiles)).toContain("14/9905/5122@0");
  });

  it("wants the model tile over deeper map tiles once", () => {
    const tiles = wantedModelTiles([visible(39616, 20484, 16), visible(39617, 20484, 16), visible(39616, 20485, 16), visible(39619, 20487, 16)], 14, 15);
    expect(tiles[0]).toEqual(wanted(9904, 5121));
    expect(tiles.length).toBe(9);
  });

  it("wants nothing for coarser map tiles", () => {
    expect(wantedModelTiles([visible(4952, 2560, 13), visible(0, 0, 2)], 14, 15)).toEqual([]);
  });

  /** A level may be finer than the frame's finest map tiles (the models of zoom 16 under the archive's deepest tiles of 15): a map tile of the frame's base zoom wants the four model tiles under it, and the ring around them. */
  it("wants the finer tiles under a map tile of the base zoom", () => {
    const tiles = wantedModelTiles([visible(19808, 10240, 15)], 16, 15);
    const under = [0, 1, 2, 3].map((i) => `16/${39616 + (i % 2)}/${20480 + Math.floor(i / 2)}@0`);
    expect(new Set(keys(tiles.slice(0, 4)))).toEqual(new Set(under));
    // Four and the ring of twelve around them.
    expect(tiles.length).toBe(16);
    expect(new Set(keys(tiles)).size).toBe(16);
  });

  /** Only the base zoom's map tiles stand for the finer ground: a map tile coarser than that is far from the camera. */
  it("wants no finer tiles under a map tile above the base zoom", () => {
    expect(wantedModelTiles([visible(9904, 5120, 14)], 16, 15)).toEqual([]);
    expect(wantedModelTiles([visible(19808, 10240, 15)], 16, 16)).toEqual([]);
  });

  it("wants the tiles of a coarser level's own zoom, which reach the map tiles the finer one is too deep for", () => {
    const tiles = wantedModelTiles([visible(9904, 5121, 14), visible(4960, 2560, 13)], 12, 15);
    expect(tiles[0]).toEqual(visible(2476, 1280, 12));
    expect(tiles[1]).toEqual(visible(2480, 1280, 12));
    expect(tiles.every((t) => t.tile.z === 12)).toBe(true);
  });

  it("puts the tiles in view before their ring", () => {
    const tiles = wantedModelTiles([visible(9904, 5121, 14), visible(9910, 5121, 14)], 14, 15);
    expect(tiles.slice(0, 2)).toEqual([wanted(9904, 5121), wanted(9910, 5121)]);
    expect(tiles.length).toBe(18);
  });

  it("crosses the seam into the next copy and stops at the edge", () => {
    const tiles = wantedModelTiles([visible(0, 0, 14)], 14, 15);
    // No row above the top one.
    expect(tiles.length).toBe(6);
    expect(keys(tiles)).toContain("14/16383/0@-1");
    expect(keys(tiles)).toContain("14/16383/1@-1");
    expect(keys(tiles)).toContain("14/1/1@0");
    expect(tiles.every((t) => t.tile.y >= 0)).toBe(true);
  });

  it("keeps the copy of the world a tile is seen in", () => {
    const tiles = wantedModelTiles([visible(9904, 5121, 14, 0), visible(9904, 5121, 14, 1)], 14, 15);
    expect(tiles.slice(0, 2)).toEqual([wanted(9904, 5121), wanted(9904, 5121, 1)]);
    expect(tiles.length).toBe(18);
  });
});

describe("modelTilePlacement", () => {
  it("places a model tile where the map tile is", () => {
    const flat = { pan: [0.1, -0.2] as const, renderMapSize: 4096 };
    const tile = { x: 9904, y: 5121, z: 14 };
    const [ex, ey, size] = ImmersiveMapProjection.flatTileOriginAndSize(tile.x, tile.y, tile.z, 1, flat.pan, flat.renderMapSize);
    const placement = modelTilePlacement(tile, 1, flat);
    expect(placement.origin).toEqual([ex, ey, 0]);
    expect(placement.scale).toBe(size / 4096);
    const far = mat4TransformVec4(placement.modelMatrix, [4096, 4096, 0, 1]);
    expect(far[0]).toBeCloseTo(ex + size, 9);
    expect(far[1]).toBeCloseTo(ey + size, 9);
    // Heights take the same scale.
    expect(mat4TransformVec4(placement.modelMatrix, [0, 0, 4096, 1])[2]).toBeCloseTo(size, 9);
  });
});
