// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />

/**
 * The model tile worker, the Swift `ModelTileSource` and the decoding half
 * of `ModelTileStore`'s load: a tile comes from the disk cache or from its
 * source (`serveVersionedTiles`) and is decoded and checked in the worker's
 * own Wasm (crates/model-wasm, the port of `ModelTileFormat`). What goes
 * back is the tile as the GPU takes it: its vertex and index blocks and,
 * for a tile that has one, its texture, the ASTC blocks as stored, or
 * decoded to RGBA8 on a GPU without ASTC, each transferred.
 *
 * A tile the archive's directory does not list costs no request, which
 * matters here because most of the map has no models.
 */

import init, { Archive, decodeModelTile, LocateKind } from "../../wasm/model_wasm/model_wasm.js";
import { blockBuffers, serveVersionedTiles } from "../../tile/loading/versioned/versioned-tile-worker-host.ts";
import { type DecodedModelTile, type ModelTileMeta, modelTileDatabaseName, type ModelTileWorkerConfig } from "./model-tile-worker-protocol.ts";
import { modelTileZooms } from "./model-tile-zooms.ts";

serveVersionedTiles<ModelTileWorkerConfig, DecodedModelTile>({
  databaseName: modelTileDatabaseName,
  zooms: modelTileZooms,
  start: () => init({ module_or_path: new URL("../../wasm/model_wasm/model_wasm_bg.wasm", import.meta.url) }),
  archive: () => ({ Archive, LocateKind, tileId: (z, x, y) => Archive.tileId(z, x, y) }),
  decode: (bytes, tile, sourceETag, config) => {
    const decoded = decodeModelTile(bytes, tile.z, tile.x, tile.y, config.textureMode === "astc" ? 0 : 1);
    try {
      const meta = JSON.parse(decoded.meta) as ModelTileMeta;
      const vertices = decoded.takeVertices() as Uint8Array<ArrayBuffer>;
      const indices = decoded.takeIndices() as Uint8Array<ArrayBuffer>;
      const texture = decoded.takeTexture() as Uint8Array<ArrayBuffer> | undefined;
      const shadowVertices = decoded.takeShadowVertices() as Uint8Array<ArrayBuffer> | undefined;
      const shadowIndices = decoded.takeShadowIndices() as Uint8Array<ArrayBuffer> | undefined;
      return { tile: { meta, sourceETag, vertices, indices, texture, shadowVertices, shadowIndices }, transfer: blockBuffers([vertices, indices, texture, shadowVertices, shadowIndices]) };
    } finally {
      decoded.free();
    }
  },
});
