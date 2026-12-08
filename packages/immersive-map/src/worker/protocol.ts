// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/** Messages between the map's loader and its tile workers. */

import type { GroundReliefEncoding } from "../configuration/terrain-source.ts";
import type { ArchiveFailure } from "../tile/loading/archive-client.ts";
import type { DownloadFailure } from "../tile/loading/download-failure.ts";
import type { TileAddresses } from "../tile/loading/tile-address-client.ts";
import type { TerrainLoadResult } from "../tile/relief/store/terrain-fetch.ts";
import type { Tile } from "../tile/tile.ts";

/**
 * What a worker starts on, known as soon as the map has its settings: the
 * archives, whose indexes it reads while the rest of the map loads.
 */
export interface WorkerArchives {
  /** The map's tiles: a PMTiles archive, by its absolute URL or as a Blob for an offline map, or tiles by address. */
  archive: string | Blob | TileAddresses;
  requestHeaders: Record<string, string>;
  /** Lays the bundled overview into the tiles of zooms 0 to 7. */
  overviewEnabled: boolean;
  overviewURL: string;
  /** Whether the setup will name a prepared-tile cache. */
  cacheEnabled: boolean;
}

/** The rest of a worker's configuration, which waits for the label atlases' glyphs. */
export interface WorkerSetup {
  /** The prepared-tile cache, `undefined` when it is off. */
  cache: { namespace: string; byteQuota: number; timeToLive: number; sourceRevision: string } | undefined;
  /** What the parser is told, structured-cloneable (the Swift `TileParseOptions` and the style). */
  parse: unknown;
}

/** The archive a worker reads a directory of. */
export type DirectorySource = "archive" | "overview";

/** A tile's prepared form: the arena (its GPU bytes) and its CPU metadata. */
export interface PreparedTilePayload {
  arena: ArrayBuffer;
  meta: unknown;
}

export type ToWorker =
  | { type: "start"; archives: WorkerArchives }
  | { type: "init"; setup: WorkerSetup }
  /** A range of an archive's index the worker asked for, or why there is none (`ArchiveFailure.failure`). */
  | { type: "directory"; request: number; bytes: Uint8Array<ArrayBuffer>; etag: string | undefined }
  | { type: "directoryError"; request: number; failure: ArchiveFailure["failure"] }
  | { type: "disk"; id: number; tile: Tile }
  | { type: "download"; id: number; tile: Tile }
  | { type: "prepare"; id: number; tile: Tile; handle: number; etag: string | undefined }
  | { type: "release"; handle: number }
  | { type: "remove"; tile: Tile }
  /** A terrain tile at `url` (the template already filled in), decoded by `encoding`. `source` names its template for the console. */
  | { type: "terrain"; id: number; tile: Tile; url: string; encoding: GroundReliefEncoding; source: string }
  | { type: "cancel"; id: number };

export type FromWorker =
  | { type: "ready"; available: [string, number][] | undefined }
  | { type: "init-error"; message: string }
  /** A range of an archive's index, read once for all the workers (`ArchiveDirectoryCache`). */
  | { type: "directory"; request: number; source: DirectorySource; offset: number; length: number; expectedETag: string | undefined; allowShort: boolean }
  /** The worker found the archive replaced: what was read under `staleETag` is read again. */
  | { type: "directoryReset"; source: DirectorySource; staleETag: string | undefined }
  | { type: "disk"; id: number; prepared: PreparedTilePayload | undefined }
  | { type: "download"; id: number; result: { ok: true; handle: number; etag: string | undefined; bytes: number } | { ok: false; failure: DownloadFailure } }
  | { type: "prepare"; id: number; prepared: PreparedTilePayload | undefined; timings: { parse: number } }
  | { type: "terrain"; id: number; result: TerrainLoadResult }
  | { type: "saved"; tile: Tile }
  /** The archive's deepest zoom, read from its header once a session, at the first download. */
  | { type: "archiveDepth"; maxZoom: number }
  | { type: "error"; id: number; message: string };
