// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * Where each building's volume sits in a tile's extruded index buffer, a
 * port of the Swift `TileBuildingRange`: the indices from `indexStart`,
 * `indexCount` of them, belong to the building whose tile feature id is
 * `featureID`. The parser writes them sorted by feature id, then by start
 * (the arena metadata's `buildingRanges`).
 *
 * A tile keeps these beside its extruded geometry so the frame can leave a
 * building out without parsing the tile again: when a model stands in for
 * a building, the drawer draws from a copy of the indices without the
 * ranges of that building's id (`HiddenBuildingIndexBuffers`).
 *
 * Feature ids are plain numbers here: the default schema's ids (the OSM
 * element's kind above bit 44, its id below) stay under 2^53.
 */

import type { LandmarkMask } from "../render/core/scene-model-frame-state.ts";
import type { Tile } from "./tile.ts";

/** A tile's ranges, columns of numbers: the ids ascending, each id's ranges by start. */
export interface TileBuildingRanges {
  readonly featureIDs: Float64Array;
  readonly indexStarts: Uint32Array;
  readonly indexCounts: Uint32Array;
  readonly ordinals: Uint32Array;
}

/** The ranges as the arena metadata carries them, ids as decimal strings. */
export function tileBuildingRanges(ranges: readonly (readonly [string | number, number, number])[]): TileBuildingRanges {
  const count = ranges.length;
  const featureIDs = new Float64Array(count);
  const indexStarts = new Uint32Array(count);
  const indexCounts = new Uint32Array(count);
  ranges.forEach(([id, start, length], i) => {
    featureIDs[i] = Number(id);
    indexStarts[i] = start;
    indexCounts[i] = length;
  });
  return { featureIDs, indexStarts, indexCounts, ordinals: new Uint32Array(count).fill(0xffffffff) };
}

export interface LandmarkTile {
  readonly tile: Tile;
  readonly buildingAnchors: Float32Array;
  readonly ranges: TileBuildingRanges | undefined;
}

function firstRange(ids: Float64Array, featureID: number) {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ids[middle]! < featureID) low = middle + 1;
    else high = middle;
  }
  return low;
}

function inside(tile: LandmarkTile, ordinal: number, mask: LandmarkMask) {
  const { x, y, z } = tile.tile;
  const u = tile.buildingAnchors[ordinal * 2];
  const v = tile.buildingAnchors[ordinal * 2 + 1];
  if (u === undefined || v === undefined) return false;
  const dx = (x + u / 4096) / 2 ** z - mask.x;
  const dy = (y + 1 - v / 4096) / 2 ** z - mask.y;
  return Math.hypot(dx - Math.round(dx), dy) <= mask.radius;
}

/** A scene landmark hides nearby parts only. IDs from the old z14 source are
 * also valid on ungrouped building tiles with a matching OSM element. */
export function landmarkCuts(owner: LandmarkTile, masks: readonly LandmarkMask[]) {
  const { ranges, tile } = owner;
  if (!ranges || !masks.length) return undefined;
  const cuts: number[] = [];
  for (const mask of masks) {
    const ids = mask.ids.get(tile.z) ?? mask.ids.get(14);
    if (!ids) continue;
    for (const id of ids) {
      let i = firstRange(ranges.featureIDs, id);
      while (ranges.featureIDs[i] === id) {
        if (inside(owner, ranges.ordinals[i]!, mask)) {
          const start = ranges.indexStarts[i]!;
          cuts.push(start, start + ranges.indexCounts[i]!);
        }
        i++;
      }
    }
  }
  return cuts.length ? Uint32Array.from(cuts) : undefined;
}
