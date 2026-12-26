// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The messages between the main thread and the road tile worker
 * (`road-tile-worker.ts`). A decoded tile crosses as its blocks,
 * transferred, and its metadata as a plain object.
 */

import type { TileAddresses } from "../tile/loading/tile-address-client.ts";
import type { HeldVersionedTile } from "../tile/loading/versioned/versioned-tile-source.ts";
import type { Tile } from "../tile/tile.ts";

/** The database the road tiles are kept in, apart from the other tiles' and their quotas. */
export const roadTileDatabaseName = "immersive-map-road-tiles";

export interface RoadTileWorkerConfig {
  /** The tiles by address, or the absolute URL of the archive they are read out of. */
  readonly source: { readonly addresses: TileAddresses } | { readonly archiveURL: string };
  readonly requestHeaders: Readonly<Record<string, string>>;
  /** Names the source on disk (`versionedTileSourceIdentity`). */
  readonly identity: string;
  /** The byte quota of the tiles kept on disk, 0 for none. */
  readonly diskCacheSizeInBytes: number;
  /** Clear the tiles kept on disk before the first load (`TileCacheSettings.clearDiskCachesOnLaunch`). */
  readonly clearsDiskCache: boolean;
}

/** A decoded tile's metadata, as the Wasm module's `DecodedRoadTile.meta` writes it (the core's `road_tile::gpu`). */
export interface RoadTileMeta {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
  /** Metres above the map's plane a stored height of 0 stands at. */
  readonly baseHeight: number;
  /** Metres above the map's plane of the tile's highest vertex. */
  readonly topHeight: number;
  readonly objectCount: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly paintRecordCount: number;
  readonly shadowVertexCount: number;
  readonly shadowIndexCount: number;
  /** The ids of the tile's objects that stand in for buildings (`road:...`), each once. */
  readonly standInIds: readonly string[];
}

/** A tile ready for the GPU: its metadata and its blocks. */
export interface DecodedRoadTile {
  readonly meta: RoadTileMeta;
  /** The ETag it came with, what it is asked for again by, `undefined` when its source sent none. */
  readonly sourceETag: string | undefined;
  /** 20 bytes a vertex (`ROAD_TILE_VERTEX_STRIDE`). */
  readonly vertices: Uint8Array<ArrayBuffer>;
  /** 32-bit indices, a triangle list. */
  readonly indices: Uint8Array<ArrayBuffer>;
  /** The paint table, four floats a record. */
  readonly paint: Uint8Array<ArrayBuffer>;
  /** The tile's shadow mesh, eight bytes a vertex and 32-bit indices: `undefined` for a tile that casts nothing. */
  readonly shadowVertices: Uint8Array<ArrayBuffer> | undefined;
  readonly shadowIndices: Uint8Array<ArrayBuffer> | undefined;
}

export type ToRoadTileWorker =
  | { readonly type: "init"; readonly config: RoadTileWorkerConfig }
  /** The source may have changed: the loads after this ask it again, by the headers of this configuration. */
  | { readonly type: "refresh"; readonly config: RoadTileWorkerConfig }
  /** `held` for a tile on the GPU already, asked for again. */
  | { readonly type: "load"; readonly id: number; readonly tile: Tile; readonly held?: HeldVersionedTile | undefined };

export type FromRoadTileWorker =
  | { readonly type: "ready" }
  | { readonly type: "init-error"; readonly message: string }
  /** `isConfirmed` is false for a copy on disk the source could not be asked about. */
  | { readonly type: "tile"; readonly id: number; readonly tile: DecodedRoadTile; readonly isConfirmed: boolean }
  /** The tile held is still the source's. */
  | { readonly type: "unchanged"; readonly id: number }
  | { readonly type: "missing"; readonly id: number }
  /** The source holds no tiles of the tile's zoom at all. */
  | { readonly type: "zoom-missing"; readonly id: number }
  | { readonly type: "failed"; readonly id: number; readonly kind: "unreadable" | "unavailable"; readonly reason: string; readonly retryAfter?: number | undefined };
