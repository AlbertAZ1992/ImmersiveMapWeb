// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />

/**
 * The road tile worker: a tile comes from the disk cache or from its source
 * (`serveVersionedTiles`, as the model tiles do) and is decoded and checked
 * in the worker's own Wasm (crates/model-wasm, `decodeRoadTile`, the core's
 * `road-tile`). What goes back is the tile as the GPU takes it, each block
 * transferred.
 *
 * A tile whose bytes do not decode (another version, a damaged file, an
 * index past its vertices) is answered as unreadable, and the map draws its
 * own flat roads there meanwhile.
 */

import init, { Archive, decodeRoadTile, LocateKind } from "../wasm/model_wasm/model_wasm.js";
import { blockBuffers, serveVersionedTiles } from "../tile/loading/versioned/versioned-tile-worker-host.ts";
import { type DecodedRoadTile, type RoadTileMeta, roadTileDatabaseName, type RoadTileWorkerConfig } from "./road-tile-worker-protocol.ts";
import { roadTileZooms } from "./road-tile-zooms.ts";

serveVersionedTiles<RoadTileWorkerConfig, DecodedRoadTile>({
  databaseName: roadTileDatabaseName,
  zooms: roadTileZooms,
  start: () => init({ module_or_path: new URL("../wasm/model_wasm/model_wasm_bg.wasm", import.meta.url) }),
  archive: () => ({ Archive, LocateKind, tileId: (z, x, y) => Archive.tileId(z, x, y) }),
  decode: (bytes, tile, sourceETag) => {
    const decoded = decodeRoadTile(bytes, tile.z, tile.x, tile.y);
    try {
      const meta = JSON.parse(decoded.meta) as RoadTileMeta;
      const vertices = decoded.takeVertices() as Uint8Array<ArrayBuffer>;
      const indices = decoded.takeIndices() as Uint8Array<ArrayBuffer>;
      const paint = decoded.takePaint() as Uint8Array<ArrayBuffer>;
      const shadowVertices = decoded.takeShadowVertices() as Uint8Array<ArrayBuffer> | undefined;
      const shadowIndices = decoded.takeShadowIndices() as Uint8Array<ArrayBuffer> | undefined;
      return { tile: { meta, sourceETag, vertices, indices, paint, shadowVertices, shadowIndices }, transfer: blockBuffers([vertices, indices, paint, shadowVertices, shadowIndices]) };
    } finally {
      decoded.free();
    }
  },
});
