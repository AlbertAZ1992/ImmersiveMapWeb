// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * What crosses between the main thread and the model tile worker
 * (`model-tile-worker.ts`) that is the model tiles' own: a decoded tile
 * crosses as its blocks, transferred, and its metadata as a plain object.
 * The messages are every versioned layer's (`versioned-tile-worker-protocol.ts`).
 */

import type { VersionedTileWorkerConfig } from "../../tile/loading/versioned/versioned-tile-worker-protocol.ts";

/** The database the model tiles are kept in, apart from the prepared map tiles' and their quota. */
export const modelTileDatabaseName = "immersive-map-model-tiles";

/** How the worker prepares a tile's textures: the ASTC blocks as stored, or decoded to RGBA8 for a GPU without `texture-compression-astc`. */
export type ModelTileTextureMode = "astc" | "rgba8";

/** What the worker reads the model tiles by, and how it prepares their textures. */
export interface ModelTileWorkerConfig extends VersionedTileWorkerConfig {
  readonly textureMode: ModelTileTextureMode;
}

/** How a tile's blocks lie: version 6 of the format, or version 7 (`CompactTile` in the core), which has no texture and whose indices are 16 bits wide and count from their model's first vertex. */
export function isCompactModelTile(meta: Pick<ModelTileMeta, "texture">): boolean {
  return meta.texture === undefined;
}

/** One mip level of a decoded tile's texture: its size, how `writeTexture` reads it, and where its layer 0 starts (the layers of a level follow one another). */
export interface ModelTileTextureLevel {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  readonly rowsPerImage: number;
  readonly layerByteCount: number;
  readonly byteOffset: number;
}

/** A decoded tile's texture array and how `writeTexture` reads it. */
export interface ModelTileTexture {
  readonly format: ModelTileTextureMode;
  readonly width: number;
  readonly height: number;
  readonly mipLevelCount: number;
  readonly layerCount: number;
  readonly blockEdge: number;
  readonly levels: readonly ModelTileTextureLevel[];
}

/** A decoded tile's metadata, as the model Wasm module's `DecodedModelTile.meta` writes it. */
export interface ModelTileMeta {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  /** Dedicated shadow geometry in a tile of version 7, 0 or missing for none. */
  readonly shadowVertexCount?: number;
  readonly shadowIndexCount?: number;
  readonly boundsMinimum: readonly [number, number, number];
  readonly boundsMaximum: readonly [number, number, number];
  /** The stored positions into tile space, column-major (`ModelTileContents.positionMatrix`). */
  readonly positionMatrix: readonly number[];
  /** `undefined` for a tile of version 7, whose vertices carry their colours. */
  readonly texture?: ModelTileTexture;
  readonly models: readonly {
    readonly id: string;
    /** What the model's indices count from, 0 without it. */
    readonly firstVertex?: number;
    readonly firstIndex: number;
    readonly indexCount: number;
    /** The model's part of the tile's dedicated shadow indices. With no range the model casts with its drawing mesh. */
    readonly firstShadowIndex?: number;
    readonly shadowIndexCount?: number;
    readonly boundsMinimum: readonly [number, number, number];
    readonly boundsMaximum: readonly [number, number, number];
    readonly latitude: number;
    readonly longitude: number;
    readonly altitudeMeters: number;
  }[];
}

/** A tile ready for the GPU: its metadata and its blocks. */
export interface DecodedModelTile {
  readonly meta: ModelTileMeta;
  /** The ETag it came with, what it is asked for again by (`HeldVersionedTile`), `undefined` when its source sent none. */
  readonly sourceETag: string | undefined;
  readonly vertices: Uint8Array<ArrayBuffer>;
  /** Whole words: 32-bit indices, or the 16-bit ones of a tile of version 7. */
  readonly indices: Uint8Array<ArrayBuffer>;
  /** `undefined` for a tile of version 7. */
  readonly texture: Uint8Array<ArrayBuffer> | undefined;
  /** Optional shadow meshes, eight bytes a vertex (the position as three of four unsigned normalized shorts across the tile's box) and 32-bit indices counted from the first. */
  readonly shadowVertices?: Uint8Array<ArrayBuffer> | undefined;
  readonly shadowIndices?: Uint8Array<ArrayBuffer> | undefined;
}
