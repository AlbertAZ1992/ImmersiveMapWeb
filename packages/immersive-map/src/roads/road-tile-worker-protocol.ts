// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * What crosses between the main thread and the road tile worker
 * (`road-tile-worker.ts`) that is the road tiles' own: a decoded tile
 * crosses as its blocks, transferred, and its metadata as a plain object.
 * The messages are every versioned layer's (`versioned-tile-worker-protocol.ts`).
 */

import type { VersionedTileWorkerConfig } from "../tile/loading/versioned/versioned-tile-worker-protocol.ts";

/** The database the road tiles are kept in, apart from the other tiles' and their quotas. */
export const roadTileDatabaseName = "immersive-map-road-tiles";

/** What the worker reads the road tiles by. */
export type RoadTileWorkerConfig = VersionedTileWorkerConfig;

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
