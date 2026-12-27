// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The model tiles' subsystem over a real store and a device that draws
// nothing: what a tile draws with some of its models hidden, and
// how it stands while a refresh swaps its contents.

import { describe, expect, test } from "vitest";
import { daySettings } from "../../testing/day-settings.ts";
import { makeFakeDevice, makeFakePass } from "../../testing/fake-gpu.ts";
import { ImmersiveMapProjection } from "../../geo/immersive-map-projection.ts";
import { DrawParameters } from "../../render/core/draw-parameters.ts";
import { SceneModelFrameState } from "../../render/core/scene-model-frame-state.ts";
import type { FrameContext } from "../../render/frame-engine.ts";
import { type VersionedTileLoad, VersionedTileStore } from "../../tile/loading/versioned/versioned-tile-store.ts";
import type { VisibleTile } from "../../tile/placement/place-tile.ts";
import type { StandingFrame } from "../../tile/subsystems/standing-frame.ts";
import { type Tile, tileKey } from "../../tile/tile.ts";
import type { ModelPipelines } from "../pipelines/model-pipelines.ts";
import { HiddenModelTileModels } from "./model-tile-hiding.ts";
import { ModelTileMesh } from "./model-tile-mesh.ts";
import type { ShadowCasterPassPlan } from "../../shadows/shadow-map-reuse-controller.ts";
import { ModelTileRenderSubsystem } from "./model-tile-render-subsystem.ts";
import type { ModelTileTriangleCuller, TriangleCullJob } from "./model-tile-triangle-culler.ts";
import type { ModelTileMeta } from "./model-tile-worker-protocol.ts";

const tile: Tile = { z: 14, x: 10706, y: 7004 };
/** The stored positions, 0 to 1 across the tile's box, into tile space. */
const positionMatrix = [4096, 0, 0, 0, 0, 4096, 0, 0, 0, 0, 100, 0, 0, 0, 0, 1];

/** Three models of 2, 3 and 4 triangles, one after another in the index buffer: the first and the last of one id. */
const table = [
  { id: "way/1", firstIndex: 0, indexCount: 6 },
  { id: "way/2", firstIndex: 6, indexCount: 9 },
  { id: "way/1", firstIndex: 15, indexCount: 12 },
];

/** The same three in a tile of version 7, each counting its indices from its own first vertex. */
const compactTable = table.map((model, i) => ({ ...model, firstVertex: i * 10 }));

/** A house casting by its own geometry and two objects with separate 2- and 3-triangle shadow meshes. */
const objectTable = [
  { id: "way/1", firstIndex: 0, indexCount: 6, firstVertex: 0 },
  { id: "bridge", firstIndex: 6, indexCount: 9, firstVertex: 10, firstShadowIndex: 0, shadowIndexCount: 6 },
  { id: "pier", firstIndex: 15, indexCount: 12, firstVertex: 20, firstShadowIndex: 6, shadowIndexCount: 9 },
];

type TableModel = { id: string; firstIndex: number; indexCount: number; firstVertex?: number; firstShadowIndex?: number; shadowIndexCount?: number };

function makeMesh(at: Tile, models: readonly TableModel[] = table): ModelTileMesh {
  const isCompact = models === compactTable || models === objectTable;
  const { device } = makeFakeDevice();
  const buffer = () => device.createBuffer({ size: 16, usage: 0 });
  const bounds = { boundsMinimum: [0, 0, 0] as const, boundsMaximum: [4096, 4096, 100] as const };
  const meta = { ...(isCompact ? {} : { texture: {} }), zoom: at.z, x: at.x, y: at.y, indexCount: 27, positionMatrix, ...bounds, models: models.map((model) => ({ ...model, ...bounds })) };
  const texture = { destroy: () => undefined } as unknown as GPUTexture;
  const shadow = models === objectTable ? { vertexBuffer: buffer(), indexBuffer: buffer(), indexCount: 15 } : undefined;
  return new ModelTileMesh(meta as unknown as ModelTileMeta, buffer(), buffer(), buffer(), isCompact ? undefined : texture, isCompact ? undefined : ({} as GPUBindGroup), 0, undefined, shadow);
}

/** A map looking at `tile`, the one tile its source has. */
function makeScene(load: VersionedTileLoad<ModelTileMesh>, options: { culled?: boolean; tiles?: readonly VisibleTile[] } = {}) {
  const { device } = makeFakeDevice();
  let frames = 0;
  const hidden = new HiddenModelTileModels(() => void frames++);
  const store = new VersionedTileStore<ModelTileMesh>({ costLimitBytes: 1 << 20, concurrentLoads: 64, load: (at, held) => (tileKey(at) === tileKey(tile) ? load(at, held) : Promise.resolve({ kind: "missing" })), invalidate: () => undefined });
  // A camera that sees the whole of the tile from straight above.
  const [x, y, size] = ImmersiveMapProjection.flatTileOriginAndSize(tile.x, tile.y, tile.z, 0, [0, 0], 1);
  const flatRenderState = { pan: [-2 * (x + size / 2), 2 * (y + size / 2)] as const, renderMapSize: 1 };
  const projectionView = new Float64Array([1 / size, 0, 0, 0, 0, 1 / size, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1]);
  const state = new SceneModelFrameState();
  let time = 0;
  let jobs: readonly TriangleCullJob[] = [];
  const culler = { encode: (_encoder: unknown, next: readonly TriangleCullJob[]) => void (jobs = next), encodeCasters: () => undefined, drawArguments: () => ({}), destroy: () => undefined } as unknown as ModelTileTriangleCuller;
  const named = (label: string) => ({ label });
  const pipelines = {
    pipelines: {
      modelTile: named("tile"), modelTileClipped: named("rising"), compactModelTile: named("compact tile"), compactModelTileClipped: named("compact rising"),
      modelTileCaster: named("caster"), texturedModelTileCaster: named("textured depth"), compactModelTileCaster: named("compact depth"),
    },
    writeModelTileLighting: () => undefined,
  } as unknown as ModelPipelines;
  // The light looks straight down, and the far window's pass runs as `farPass` says.
  let farPass: ShadowCasterPassPlan | undefined;
  const shadows = { frameState: { lightProjectionView: projectionView.slice(), farLightProjectionView: projectionView.slice(), mapResolution: 2048, get casterPasses() { return farPass === undefined ? undefined : new Map([["far", farPass]]); } } };
  const visibleTiles = options.tiles ?? [{ tile, worldWrap: 0 }];
  const subsystem = new ModelTileRenderSubsystem(
    pipelines,
    { bindGroup: () => ({}), shadows } as unknown as StandingFrame,
    store,
    undefined,
    () => ({ minimumZoom: 13, distanceZoomDrop: 0, riseSeconds: 1, depthBias: () => 0, scene: daySettings.scene, darkness: 0 }),
    () => ({
      renderSurfaceMode: "flat",
      planningZoom: 14,
      visibleContent: { visibleTiles, tileZoomLevel: 14, center: { tileX: tile.x + 0.5, tileY: tile.y + 0.5 }, flatRingBands: [] },
      flatRenderState,
      cameraEye: [0, 0, size],
      projectionView,
      timeSeconds: time,
      standingBuildings: [],
    }),
    state,
    options.culled === true ? culler : undefined,
    1,
    () => hidden.modelIDs,
  );
  const context = { planningZoom: 14, drawWidth: 800, drawHeight: 800, drawParameters: new DrawParameters(device, "test") } as unknown as FrameContext;
  const counts = (layer: "sceneModels" | "shadowCasters" | "farShadowCasters") => {
    const { pass, draws } = makeFakePass();
    if (layer !== "sceneModels") subsystem.prepareShadowGPU(layer, context, {} as GPUCommandEncoder, () => ({}));
    subsystem.encode(layer, pass, context);
    return draws.map((draw) => [draw.pipeline, draw.firstIndex, draw.indexCount]);
  };
  return {
    store,
    state,
    hidden,
    subsystem,
    context,
    counts,
    projectionView,
    setFarPass: (plan: ShadowCasterPassPlan | undefined) => void (farPass = plan),
    frames: () => frames,
    jobs: () => jobs,
    async frame(at: number): Promise<void> {
      // What landed since the last frame is in the store by now.
      for (let i = 0; i < 5; i++) await Promise.resolve();
      time = at;
      state.reset();
      subsystem.update(context);
      subsystem.prepareGPU(context, {} as GPUCommandEncoder, () => ({}));
    },
  };
}

const loaded: VersionedTileLoad<ModelTileMesh> = (at) => Promise.resolve({ kind: "contents", contents: makeMesh(at) });

/** Two frames: the tile asked for, and drawn standing. */
async function standing(options: { culled?: boolean; tiles?: readonly VisibleTile[] } = {}) {
  const scene = makeScene(loaded, options);
  await scene.frame(0);
  await scene.frame(1);
  await scene.frame(3);
  return scene;
}

describe("the models that stand in for no building", () => {
  const objects: VersionedTileLoad<ModelTileMesh> = (at) => Promise.resolve({ kind: "contents", contents: makeMesh(at, objectTable) });

  test("cast once by their shadow meshes while the house uses its drawing mesh", async () => {
    const scene = makeScene(objects);
    await scene.frame(0);
    await scene.frame(1);
    expect(scene.counts("shadowCasters"), "a rising tile casts nothing").toEqual([]);
    expect(scene.subsystem.shadowCasterSignature).toBe(0);
    await scene.frame(3);
    expect(scene.counts("sceneModels")).toEqual([["compact tile", 0, 6], ["compact tile", 6, 9], ["compact tile", 15, 12]]);
    // The two shadow meshes follow one another: one draw.
    expect(scene.counts("shadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 0, 15]]);
    expect(scene.counts("farShadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 0, 15]]);
    const standing = scene.subsystem.shadowCasterSignature;
    expect(standing).not.toBe(0);
    await scene.frame(4);
    expect(scene.subsystem.shadowCasterSignature, "the same casters keep the shadow map").toBe(standing);
  });

  test("cast no shadow while the app hides them, and the shadow map is drawn again", async () => {
    const scene = makeScene(objects);
    for (const at of [0, 1, 3]) await scene.frame(at);
    const whole = scene.subsystem.shadowCasterSignature;
    scene.hidden.setModelIDs(["bridge"]);
    await scene.frame(4);
    expect(scene.counts("shadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 6, 9]]);
    const cut = scene.subsystem.shadowCasterSignature;
    expect(cut).not.toBe(whole);
    scene.hidden.setModelIDs(["bridge", "pier"]);
    await scene.frame(5);
    expect(scene.counts("shadowCasters")).toEqual([["compact depth", 0, 6]]);
    expect(scene.subsystem.shadowCasterSignature).not.toBe(cut);
    scene.hidden.setModelIDs([]);
    await scene.frame(6);
    expect(scene.counts("shadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 0, 15]]);
    expect([0, whole, cut]).not.toContain(scene.subsystem.shadowCasterSignature);
  });

  test("are in a kept slice already, and are drawn over a region drawn again", async () => {
    const scene = makeScene(objects);
    for (const at of [0, 1, 3]) await scene.frame(at);
    scene.setFarPass({ added: new Set(["a building tile"]), removed: [], hole: undefined });
    expect(scene.counts("farShadowCasters")).toEqual([]);
    expect(scene.counts("shadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 0, 15]]);
    scene.setFarPass({ added: new Set(), removed: ["a building tile"], hole: undefined, region: { scissor: [0, 0, 8, 8], cullingProjectionView: new Float64Array(16) } });
    expect(scene.counts("farShadowCasters")).toEqual([["compact depth", 0, 6], ["caster", 0, 15]]);
    const outside = new Float64Array(16);
    outside[12] = 2;
    scene.setFarPass({ added: new Set(), removed: ["a building tile"], hole: undefined, region: { scissor: [0, 0, 8, 8], cullingProjectionView: outside } });
    expect(scene.counts("farShadowCasters")).toEqual([]);
  });

  test("a textured tile with no separate shadow mesh casts with its geometry", async () => {
    const scene = await standing();
    expect(scene.counts("shadowCasters")).toEqual([["textured depth", 0, 27]]);
    expect(scene.subsystem.shadowCasterSignature).not.toBe(0);
  });

  test("a building outside the eye's view still casts into the light's window", async () => {
    const scene = await standing({ culled: true });
    const signature = scene.subsystem.shadowCasterSignature;
    scene.projectionView[12] = 12;
    await scene.frame(4);
    expect(scene.jobs()).toEqual([]);
    expect(scene.counts("shadowCasters")).toEqual([["textured depth", 0, 27]]);
    expect(scene.subsystem.shadowCasterSignature).toBe(signature);
  });
});

describe("models hidden by their ids", () => {
  test("go from the world pass, and come back", async () => {
    const scene = await standing();
    const whole = [["tile", 0, 27]];
    expect(scene.counts("sceneModels")).toEqual(whole);
    const wholeSignature = scene.subsystem.shadowCasterSignature;

    scene.hidden.setModelIDs(["way/2", "way/404"]);
    await scene.frame(4);
    expect(scene.counts("sceneModels")).toEqual([["tile", 0, 6], ["tile", 15, 12]]);
    expect([...scene.state.drawnModelIDs], "its building stays out").toEqual(["way/1", "way/2"]);
    expect(scene.counts("shadowCasters")).toEqual([["textured depth", 0, 6], ["textured depth", 15, 12]]);
    const changed = scene.subsystem.shadowCasterSignature;
    expect(changed).not.toBe(wholeSignature);
    scene.hidden.setModelIDs(["way/2"]);
    await scene.frame(4.5);
    expect(scene.subsystem.shadowCasterSignature, "an unrelated hidden id leaves the cached slice intact").toBe(changed);

    scene.hidden.setModelIDs([]);
    await scene.frame(5);
    expect(scene.counts("sceneModels")).toEqual(whole);
    expect(scene.subsystem.shadowCasterSignature).not.toBe(changed);
  });

  test("go with every range of their id, and a tile of nothing else draws nothing", async () => {
    const scene = await standing();
    scene.hidden.setModelIDs(["way/1"]);
    await scene.frame(4);
    expect(scene.counts("sceneModels")).toEqual([["tile", 6, 9]]);
    scene.hidden.setModelIDs(["way/1", "way/2"]);
    await scene.frame(5);
    expect(scene.counts("sceneModels")).toEqual([]);
    expect(scene.state.drawnModelIDs.size).toBe(2);
    expect(scene.counts("shadowCasters")).toEqual([]);
    expect(scene.subsystem.shadowCasterSignature).toBe(0);
  });

  test("are left out of what the GPU culls", async () => {
    const scene = await standing({ culled: true });
    expect(scene.jobs()[0]!.runs).toEqual([0, 9, 0]);
    scene.hidden.setModelIDs(["way/2"]);
    await scene.frame(4);
    expect(scene.jobs()[0]!.runs).toEqual([0, 2, 0, 5, 4, 0]);
    expect(scene.jobs()[0]!.triangleCount).toBe(6);
  });

  test("hold in every copy of the world and in a tile loaded after they were hidden", async () => {
    const scene = makeScene(loaded, { tiles: [{ tile, worldWrap: 0 }, { tile, worldWrap: 1 }] });
    scene.hidden.setModelIDs(["way/2"]);
    for (const at of [0, 1, 3]) await scene.frame(at);
    expect(scene.counts("sceneModels").length).toBeGreaterThan(0);
    expect(scene.counts("sceneModels").every(([, first]) => first !== 6)).toBe(true);
  });

  test("ask for a frame when the set is another", () => {
    const scene = makeScene(loaded);
    scene.hidden.setModelIDs(["way/2"]);
    scene.hidden.setModelIDs(new Set(["way/2"]));
    expect(scene.frames()).toBe(1);
  });

  test("stay in a tile whose table does not cut it into triangles", async () => {
    const broken = [{ id: "way/1", firstIndex: 1, indexCount: 3 }];
    const scene = makeScene((at) => Promise.resolve({ kind: "contents", contents: makeMesh(at, broken) }));
    scene.hidden.setModelIDs(["way/1"]);
    for (const at of [0, 1, 3]) await scene.frame(at);
    expect(scene.counts("sceneModels")).toEqual([["tile", 0, 27]]);
  });
});

describe("a tile of version 7", () => {
  const compact: VersionedTileLoad<ModelTileMesh> = (at) => Promise.resolve({ kind: "contents", contents: makeMesh(at, compactTable) });

  test("draws a model a call by its own pipeline, 16-bit indices from the model's vertex", async () => {
    const scene = makeScene(compact);
    for (const at of [0, 1, 1.5]) await scene.frame(at);
    expect(scene.counts("sceneModels").every(([pipeline]) => pipeline === "compact rising")).toBe(true);
    await scene.frame(3);
    const { pass, draws } = makeFakePass();
    scene.subsystem.encode("sceneModels", pass, scene.context);
    expect(draws.map((draw) => [draw.pipeline, draw.indexFormat, draw.firstIndex, draw.indexCount, draw.baseVertex])).toEqual([
      ["compact tile", "uint16", 0, 6, 0],
      ["compact tile", "uint16", 6, 9, 10],
      ["compact tile", "uint16", 15, 12, 20],
    ]);
  });

  test("hands the culling each model with its first vertex, a hidden one left out", async () => {
    const scene = makeScene(compact, { culled: true });
    scene.hidden.setModelIDs(["way/2"]);
    for (const at of [0, 1, 3]) await scene.frame(at);
    expect(scene.jobs()[0]!.runs).toEqual([0, 2, 0, 5, 4, 20]);
    const { pass, draws } = makeFakePass();
    scene.subsystem.prepareShadowGPU("shadowCasters", scene.context, {} as GPUCommandEncoder, () => ({}));
    scene.subsystem.encode("shadowCasters", pass, scene.context);
    expect(draws.map((draw) => [draw.pipeline, draw.indexFormat, draw.firstIndex, draw.indexCount, draw.baseVertex])).toEqual([
      ["compact depth", "uint16", 0, 6, 0],
      ["compact depth", "uint16", 15, 12, 20],
    ]);
  });
});

describe("a tile a refresh swaps", () => {
  test("stands at its height, the hidden model hidden in the new contents too", async () => {
    const scene = await standing();
    scene.hidden.setModelIDs(["way/2"]);
    const refreshed = scene.store.refresh();
    await scene.frame(4);
    const previous = scene.subsystem.shadowCasterSignature;
    expect(scene.counts("sceneModels"), "the old contents while the new are on their way").toEqual([["tile", 0, 6], ["tile", 15, 12]]);
    await scene.frame(5);
    expect(await refreshed).toBe("current");
    expect(scene.subsystem.shadowCasterSignature).not.toBe(previous);
    expect(scene.counts("shadowCasters")).toEqual([["textured depth", 0, 6], ["textured depth", 15, 12]]);
    expect(scene.subsystem.isActive).toBe(false);
    expect(scene.counts("sceneModels"), "standing, the model hidden").toEqual([["tile", 0, 6], ["tile", 15, 12]]);
    // What the page does once the promise is in: the next frame has it.
    scene.hidden.setModelIDs([]);
    await scene.frame(6);
    expect(scene.counts("sceneModels")).toEqual([["tile", 0, 27]]);
  });

  test("known empty before stands at once and does not rise", async () => {
    let isBaked = false;
    const scene = makeScene((at) => Promise.resolve(isBaked ? { kind: "contents", contents: makeMesh(at) } : { kind: "missing" }));
    await scene.frame(0);
    await scene.frame(1);
    expect(scene.counts("sceneModels")).toEqual([]);
    isBaked = true;
    void scene.store.refresh();
    await scene.frame(2);
    await scene.frame(3);
    expect(scene.counts("sceneModels")).toEqual([["tile", 0, 27]]);
    expect(scene.subsystem.isActive).toBe(false);
  });
});
