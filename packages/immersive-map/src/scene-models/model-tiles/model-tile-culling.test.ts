// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { modelRuns, modelShadowRuns, type ModelTileCullModel, runTriangleCount } from "./model-tile-culling.ts";
import { cullModels } from "./model-tile-mesh.ts";

/**
 * A camera looking straight down at the tile's box: clip x and y run -1 to
 * 1 across the box, so a drawable of `4096 / u` pixels shows `u` tile units
 * a pixel (Y down on the screen).
 */
function storedToClip(): Float64Array {
  return Float64Array.from([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0.5, 0, -1, -1, 0.25, 1]);
}

const box = (min: [number, number, number], max: [number, number, number], firstIndex: number, indexCount: number, firstVertex = 0): ModelTileCullModel => ({ firstIndex, indexCount, firstVertex, boundsMinimum: min, boundsMaximum: max });
describe("modelRuns", () => {
  it("draws every model, merging neighbours into one run", () => {
    const models = [box([100, 100, 0], [1000, 1000, 50], 0, 30), box([1000, 1000, 0], [2000, 2000, 50], 30, 60), box([3000, 3000, 0], [4000, 4000, 50], 90, 9)];
    const runs = modelRuns(models);
    expect(runs).toEqual([0, 33, 0]);
    expect(runTriangleCount(runs)).toBe(33);
  });

  it("keeps neighbours apart whose indices count from vertices of their own", () => {
    const models = [box([100, 100, 0], [1000, 1000, 50], 0, 30, 0), box([1000, 1000, 0], [2000, 2000, 50], 30, 60, 17)];
    expect(modelRuns(models)).toEqual([0, 10, 0, 10, 20, 17]);
  });

  it("splits the runs around the models left out of what it is given", () => {
    expect(modelRuns([box([100, 100, 0], [500, 500, 50], 0, 3), box([3500, 100, 0], [4000, 500, 50], 6, 3)])).toEqual([0, 1, 0, 2, 1, 0]);
  });
});

/** A model that casts by a shadow mesh of its own, the mesh's range the model's. */
const caster = (...of: Parameters<typeof box>): ModelTileCullModel => {
  const model = box(...of);
  return { ...model, shadow: { firstIndex: model.firstIndex, indexCount: model.indexCount, firstVertex: model.firstVertex } };
};

describe("modelShadowRuns", () => {
  it("clips to the light in x and y alone, including the height of a leaning projection", () => {
    const light = storedToClip();
    const models = [
      caster([0.1, 0.1, -12], [0.3, 0.3, -10], 0, 6),
      caster([1.1, 0.1, 0], [1.3, 0.2, 1], 6, 9),
      caster([0.1, -0.2, 0], [0.3, -0.1, 1], 15, 3),
      caster([0.2, 0.3, 30], [0.4, 0.4, 40], 18, 6, 10),
    ];
    expect(modelShadowRuns(models, light, light)).toEqual([0, 2, 0, 6, 2, 10]);
    light[8] = -0.25;
    expect(modelShadowRuns(models, light, light)).toEqual([2, 3, 0]);
  });

  it("skips only boxes wholly inside the far window's hole in world space", () => {
    const matrix = storedToClip();
    const models = [
      caster([0.45, 0.45, 0], [0.55, 0.55, 1], 0, 3),
      caster([0.5, 0.5, 0], [0.58, 0.58, 1], 3, 6),
      caster([0.45, 0.45, 0], [0.55, 0.55, 2], 9, 3, 10),
    ];
    expect(modelShadowRuns(models, matrix, matrix, { x: 0, y: 0, radius: 0.2, maxCasterHeight: 1 })).toEqual([1, 2, 0, 3, 1, 10]);
  });
});

describe("cullModels", () => {
  const model = (firstIndex: number, indexCount: number) => ({ id: `way/${firstIndex}`, firstIndex, indexCount, boundsMinimum: [0, 0, 0] as const, boundsMaximum: [1, 1, 1] as const, latitude: 0, longitude: 0, altitudeMeters: 0 });

  it("takes the models in the index buffer's order", () => {
    expect(cullModels({ indexCount: 9, models: [model(6, 3), model(0, 6)] }).map((m) => [m.id, m.firstIndex])).toEqual([["way/0", 0], ["way/6", 6]]);
  });

  it("takes none when a model is not whole triangles inside the buffer", () => {
    expect(cullModels({ indexCount: 9, models: [model(0, 4), model(4, 5)] })).toEqual([]);
    expect(cullModels({ indexCount: 9, models: [model(0, 12)] })).toEqual([]);
  });

  it("casts a piece by its shadow range, and one with a missing or invalid range not at all", () => {
    const pieces = [
      { ...model(0, 6), firstShadowIndex: 0, shadowIndexCount: 3 },
      { ...model(6, 3), id: "way/0", firstVertex: 5 },
      { ...model(9, 6), firstShadowIndex: 3, shadowIndexCount: 6, firstVertex: 9 },
    ];
    const models = cullModels({ indexCount: 15, models: pieces }, 3);
    expect(modelShadowRuns(models, storedToClip(), storedToClip())).toEqual([0, 1, 0]);
  });
});
