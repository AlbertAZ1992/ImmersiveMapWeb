// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * Where model tiles come from, the main thread's side of the model tile
 * worker (`model-tile-worker.ts`, the Swift `ModelTileSource`): a tile is
 * requested apart from the map's own tiles, by a worker of its own
 * (`VersionedTileWorkerClient`).
 */

import type { ImmersiveMapSettings } from "../../configuration/immersive-map-settings.ts";
import { VersionedTileWorkerClient } from "../../tile/loading/versioned/versioned-tile-worker-client.ts";
import { versionedTileSourceKey, versionedTileWorkerConfig } from "../../tile/loading/versioned/versioned-tile-worker-protocol.ts";
import type { DecodedModelTile, ModelTileTextureMode, ModelTileWorkerConfig } from "./model-tile-worker-protocol.ts";

/**
 * What the worker reads the settings' model tiles by, the archive before the
 * addresses, `undefined` for a map without a source of them. A relative URL
 * is resolved against `page`.
 */
export function modelTileWorkerConfig(settings: ImmersiveMapSettings, page: string, textureMode: ModelTileTextureMode): ModelTileWorkerConfig | undefined {
  const config = versionedTileWorkerConfig(settings.data.modelArchive, settings.tiles.cache, page);
  return config === undefined ? undefined : { ...config, textureMode };
}

/** Names the model tiles' source, the headers aside (`versionedTileSourceKey`). */
export const modelTileSourceKey: (config: ModelTileWorkerConfig | undefined) => string = versionedTileSourceKey;

export class ModelTileSource extends VersionedTileWorkerClient<ModelTileWorkerConfig, DecodedModelTile> {
  constructor(config: ModelTileWorkerConfig) {
    super(new Worker(new URL("./model-tile-worker.ts", import.meta.url), { type: "module", name: "model-tiles" }), "model tile", config);
  }
}
