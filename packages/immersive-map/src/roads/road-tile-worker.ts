// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />

/**
 * The road tile worker: a tile comes from the disk cache, or from its
 * source and is then kept on disk, and is decoded and checked in the
 * worker's own Wasm (crates/model-wasm, `decodeRoadTile`, the core's
 * `road-tile`). What goes back is the tile as the GPU takes it, each block
 * transferred.
 *
 * Where a tile comes from and when its copy on disk still serves is the
 * versioned tiles' own rule (`VersionedTileSource`), as for the model
 * tiles: an archive is a PMTiles file read by the same client, the header
 * and the directory once, then one range request per tile, and a tile the
 * directory does not list costs no request.
 *
 * A tile whose bytes do not decode (another version, a damaged file, an
 * index past its vertices) is answered as unreadable and dropped from the
 * disk, so the next request asks the source again. The map draws its own
 * flat roads there meanwhile.
 */

import init, { Archive, decodeRoadTile, LocateKind } from "../wasm/model_wasm/model_wasm.js";
import { type ArchiveModule, PMTilesArchiveClient } from "../tile/loading/archive-client.ts";
import { TileAddressClient } from "../tile/loading/tile-address-client.ts";
import { clearPreparedTileDatabase, openPreparedTileDatabase, PreparedTileDiskCache } from "../tile/loading/prepared-tile-cache.ts";
import { type HeldVersionedTile, type HeldVersionedTileOutcome, VersionedTileSource, versionedTileFailure } from "../tile/loading/versioned/versioned-tile-source.ts";
import type { Tile } from "../tile/tile.ts";
import { type FromRoadTileWorker, type RoadTileMeta, roadTileDatabaseName, type RoadTileWorkerConfig, type ToRoadTileWorker } from "./road-tile-worker-protocol.ts";
import { roadTileZooms } from "./road-tile-zooms.ts";

declare const self: DedicatedWorkerGlobalScope;

interface State {
  readonly source: VersionedTileSource<null>;
  /** The database of the disk cache, `undefined` for none. */
  readonly db: IDBDatabase | undefined;
}

let state: Promise<State> | undefined;

function post(message: FromRoadTileWorker, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

async function initialize(config: RoadTileWorkerConfig): Promise<State> {
  await init({ module_or_path: new URL("../wasm/model_wasm/model_wasm_bg.wasm", import.meta.url) });
  let db: IDBDatabase | undefined;
  if (config.diskCacheSizeInBytes > 0) {
    try {
      if (config.clearsDiskCache) await clearPreparedTileDatabase(roadTileDatabaseName);
      db = await openPreparedTileDatabase(roadTileDatabaseName);
    } catch {
      // The cache is an optimisation: without it every tile comes from its source.
      db = undefined;
    }
  }
  post({ type: "ready" });
  return { source: makeSource(config, db, false), db };
}

/** The tiles' source, knowing nothing yet of what it holds. `revalidates` asks it past the browser's HTTP cache. */
function makeSource(config: RoadTileWorkerConfig, db: IDBDatabase | undefined, revalidates: boolean): VersionedTileSource<null> {
  // No time to live: an entry goes by the quota, or when its source has another upload.
  const cache = db === undefined ? undefined : new PreparedTileDiskCache<null>(db, config.identity, { byteQuota: config.diskCacheSizeInBytes, timeToLive: Infinity });
  const module: ArchiveModule = { Archive, LocateKind, tileId: (z, x, y) => Archive.tileId(z, x, y) };
  const origin =
    "archiveURL" in config.source
      ? { archive: new PMTilesArchiveClient(module, config.source.archiveURL, config.requestHeaders) }
      : { addresses: new TileAddressClient(config.source.addresses, config.requestHeaders, revalidates), hasZoom: (zoom: number) => zoom >= roadTileZooms.coarsest && zoom <= roadTileZooms.deepest };
  return new VersionedTileSource(origin, cache);
}

async function load(id: number, tile: Tile, held: HeldVersionedTile | undefined): Promise<void> {
  // The source as it is now: a refresh puts another in its place for the loads after it.
  const { source } = await state!;
  let found: HeldVersionedTileOutcome<null>;
  try {
    found = await source.tile(tile, held);
  } catch (error) {
    post({ type: "failed", id, kind: "unavailable", ...versionedTileFailure(error) });
    return;
  }
  if (found.kind === "missing") {
    post({ type: "missing", id });
    return;
  }
  if (found.kind === "zoomMissing") {
    post({ type: "zoom-missing", id });
    return;
  }
  if (found.kind === "unchanged") {
    post({ type: "unchanged", id });
    return;
  }
  // Kept as it came: a tile that does not decode is dropped below.
  if (found.kind === "fresh") void source.keep(tile, { arena: found.bytes.slice().buffer, meta: null, sourceETag: found.sourceETag });
  const bytes = found.kind === "fresh" ? found.bytes : new Uint8Array(found.entry.arena);
  const sourceETag = (found.kind === "fresh" ? found.sourceETag : found.entry.sourceETag) || undefined;
  // The bytes may be a cached file gone bad: without it the next request asks the source again.
  if (!decode(id, tile, bytes, sourceETag, found.kind === "fresh" || found.isConfirmed !== false)) await source.discard(tile);
}

/** The tile's bytes decoded and sent back, or word that they cannot be: `false`. */
function decode(id: number, tile: Tile, bytes: Uint8Array, sourceETag: string | undefined, isConfirmed: boolean): boolean {
  let decoded: ReturnType<typeof decodeRoadTile>;
  try {
    decoded = decodeRoadTile(bytes, tile.z, tile.x, tile.y);
  } catch (error) {
    post({ type: "failed", id, kind: "unreadable", reason: error instanceof Error ? error.message : String(error) });
    return false;
  }
  try {
    const meta = JSON.parse(decoded.meta) as RoadTileMeta;
    const vertices = decoded.takeVertices() as Uint8Array<ArrayBuffer>;
    const indices = decoded.takeIndices() as Uint8Array<ArrayBuffer>;
    const paint = decoded.takePaint() as Uint8Array<ArrayBuffer>;
    const shadowVertices = decoded.takeShadowVertices() as Uint8Array<ArrayBuffer> | undefined;
    const shadowIndices = decoded.takeShadowIndices() as Uint8Array<ArrayBuffer> | undefined;
    const blocks = [vertices, indices, paint, shadowVertices, shadowIndices].flatMap((block) => (block === undefined ? [] : [block.buffer]));
    post({ type: "tile", id, tile: { meta, sourceETag, vertices, indices, paint, shadowVertices, shadowIndices }, isConfirmed }, blocks);
    return true;
  } finally {
    decoded.free();
  }
}

self.onmessage = (event: MessageEvent<ToRoadTileWorker>) => {
  const message = event.data;
  switch (message.type) {
    case "init":
      state = initialize(message.config);
      state.catch((error: unknown) => post({ type: "init-error", message: String(error) }));
      break;
    case "refresh": {
      const { config } = message;
      state = state?.then((s) => ({ ...s, source: makeSource(config, s.db, true) }));
      // A start that failed has been told already.
      state?.catch(() => undefined);
      break;
    }
    case "load":
      load(message.id, message.tile, message.held).catch((error: unknown) => post({ type: "failed", id: message.id, kind: "unavailable", reason: String(error) }));
      break;
  }
};
