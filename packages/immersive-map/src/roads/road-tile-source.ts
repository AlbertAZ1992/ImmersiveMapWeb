// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * Where road tiles come from, the main thread's side of the road tile
 * worker (`road-tile-worker.ts`): a tile is requested apart from the map's
 * own tiles and from the models', by a worker of its own
 * (`VersionedTileWorkerClient`).
 */

import type { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import { hasRoadTiles } from "../configuration/road-archive-settings.ts";
import { VersionedTileWorkerClient } from "../tile/loading/versioned/versioned-tile-worker-client.ts";
import { versionedTileWorkerConfig } from "../tile/loading/versioned/versioned-tile-worker-protocol.ts";
import type { DecodedRoadTile, RoadTileWorkerConfig } from "./road-tile-worker-protocol.ts";

/**
 * What the worker reads the settings' road tiles by, the archive before the
 * addresses, `undefined` for a map without a source of them or with the
 * roads turned off: no worker is started and nothing is asked for. A
 * relative URL is resolved against `page`.
 */
export function roadTileWorkerConfig(settings: ImmersiveMapSettings, page: string): RoadTileWorkerConfig | undefined {
  const roads = settings.data.roadArchive;
  return hasRoadTiles(roads) ? versionedTileWorkerConfig(roads, settings.tiles.cache, page) : undefined;
}

export class RoadTileSource extends VersionedTileWorkerClient<RoadTileWorkerConfig, DecodedRoadTile> {
  constructor(config: RoadTileWorkerConfig) {
    super(new Worker(new URL("./road-tile-worker.ts", import.meta.url), { type: "module", name: "road-tiles" }), "road tile", config);
  }
}
