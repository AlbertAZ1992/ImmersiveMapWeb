// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The map's side of the road tiles: their worker, their store and the
 * subsystem that draws them, made from the settings and made again in place
 * when the settings name another source or turn the roads on or off. With
 * no source named, or with the roads off, there is no worker and no store:
 * nothing is asked for, and the map draws its own flat roads.
 */

import { deepEqual } from "../configuration/deep.ts";
import type { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import type { GpuContext } from "../render/core/gpu-context.ts";
import type { FrameEngine } from "../render/frame-engine.ts";
import type { SceneModelFrameState } from "../render/core/scene-model-frame-state.ts";
import type { ModelTileDarknessSource } from "../scene-models/model-tiles/lighting/model-tile-darkness.ts";
import { type VersionedTileRefreshOutcome, VersionedTileStore } from "../tile/loading/versioned/versioned-tile-store.ts";
import type { StandingPipelines } from "../tile/pipelines/standing-pipelines.ts";
import type { TilePipelineContext } from "../tile/pipelines/tile-pipeline.ts";
import type { StandingFrame } from "../tile/subsystems/standing-frame.ts";
import { versionedTileSourceKey } from "../tile/loading/versioned/versioned-tile-worker-protocol.ts";
import { tileKey } from "../tile/tile.ts";
import { RoadPipelines } from "./road-pipelines.ts";
import { type RoadTileMesh, uploadRoadTile } from "./road-tile-mesh.ts";
import { type RoadTileFrameInput, RoadTileRenderSubsystem } from "./road-tile-render-subsystem.ts";
import { RoadTileSource, roadTileWorkerConfig } from "./road-tile-source.ts";
import type { RoadTileWorkerConfig } from "./road-tile-worker-protocol.ts";

export interface RoadTileRuntimeOptions {
  readonly gpu: GpuContext;
  readonly pipeline: TilePipelineContext;
  readonly standingPipelines: StandingPipelines;
  readonly standingFrame: StandingFrame;
  readonly settings: () => ImmersiveMapSettings;
  /** The darkness the app set, `undefined` for a map that draws by its settings' alone. */
  readonly darkness: ModelTileDarknessSource | undefined;
  readonly frame: () => RoadTileFrameInput;
  /** The frame's model state: the objects of the road tiles that stand in for buildings are named in it. */
  readonly models: SceneModelFrameState;
  /** Asks the map for a frame: a tile landed or a retry is due. */
  readonly requestFrame: () => void;
}

export class RoadTileRuntime {
  readonly subsystem: RoadTileRenderSubsystem;
  private readonly pipelines: RoadPipelines;
  private source: RoadTileSource | undefined;
  private store: VersionedTileStore<RoadTileMesh> | undefined;
  /** What the source reads by, `undefined` for a map without a source of road tiles or with the roads off. */
  private config: RoadTileWorkerConfig | undefined;

  constructor(private readonly options: RoadTileRuntimeOptions) {
    this.pipelines = new RoadPipelines(options.pipeline, options.standingPipelines, options.gpu.capabilities.clipDistances);
    this.subsystem = new RoadTileRenderSubsystem(
      this.pipelines,
      options.standingFrame,
      this.makeStore(options.settings()),
      () => {
        const settings = options.settings();
        const { modelLighting } = settings.scene;
        return { roads: settings.data.roadArchive, modelLighting, darkness: options.darkness?.appDarkness ?? modelLighting.darkness };
      },
      options.frame,
      options.models,
    );
  }

  register(engine: FrameEngine): void {
    engine.register(this.subsystem);
  }

  /**
   * The roads' settings applied to the open map: a new budget trims the
   * loaded tiles, and another source, or the roads turned on or off,
   * replaces the store and the worker, the pipelines kept. Other headers
   * alone ask the same source again, the tiles drawn staying meanwhile.
   */
  applySettings(settings: ImmersiveMapSettings): void {
    const config = roadTileWorkerConfig(settings, location.href);
    const last = this.config;
    if (versionedTileSourceKey(config) !== versionedTileSourceKey(last)) {
      this.source?.destroy();
      this.source = undefined;
      this.subsystem.replaceArchive(this.makeStore(settings));
      this.options.requestFrame();
      return;
    }
    this.store?.setCostLimit(settings.data.roadArchive.memoryBudgetInBytes);
    if (deepEqual(config?.requestHeaders, last?.requestHeaders)) return;
    this.config = config;
    void this.refresh();
  }

  /** The road tiles asked for again, each drawn as it is until its new contents are on the GPU. */
  refresh(): Promise<VersionedTileRefreshOutcome> {
    if (this.store === undefined || this.config === undefined) return Promise.resolve("current");
    this.source?.refresh(this.config);
    return this.store.refresh();
  }

  /** The road tiles still on their way. */
  get pendingCount(): number {
    return this.subsystem.pendingCount;
  }

  /** The network is back after being away: the road tiles that failed without it are asked again. */
  networkDidReturn(): void {
    this.store?.networkDidReturn();
  }

  destroy(): void {
    this.subsystem.destroy();
    this.source?.destroy();
    this.pipelines.destroy();
  }

  /** The store of the settings' road tiles, none for a map without a source of them or with the roads off. */
  private makeStore(settings: ImmersiveMapSettings): VersionedTileStore<RoadTileMesh> | undefined {
    const { options, pipelines } = this;
    const { device } = options.gpu;
    const config = roadTileWorkerConfig(settings, location.href);
    this.config = config;
    this.store = undefined;
    if (config === undefined) return undefined;
    // Built off the frame: the first tile that loads finds them made.
    void pipelines.prewarm();
    const source = new RoadTileSource(config);
    const store = new VersionedTileStore<RoadTileMesh>({
      costLimitBytes: settings.data.roadArchive.memoryBudgetInBytes,
      invalidate: options.requestFrame,
      notice: (tile, { kind, reason }) => {
        if (kind === "unreadable") return `ImmersiveMap: road tile ${tileKey(tile)} cannot be read (${reason}). The map draws its own roads there. Check that the road tiles were built for this version of the engine.`;
        return reason.startsWith("archive unreadable") ? `ImmersiveMap: the road tiles could not be read (${reason}). Check that roadArchive points at a PMTiles v3 archive of road tiles.` : undefined;
      },
      load: async (tile, held) => {
        const answer = await source.load(tile, held === undefined ? undefined : { sourceETag: held.sourceETag });
        if (answer.kind !== "tile") return answer;
        return { kind: "contents", contents: uploadRoadTile(device, pipelines.paintLayout, answer.tile), isConfirmed: answer.isConfirmed };
      },
    });
    this.source = source;
    this.store = store;
    return store;
  }
}
