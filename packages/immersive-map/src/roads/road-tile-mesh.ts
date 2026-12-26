// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * A road tile on the GPU: the vertices and the indices of its one draw, the
 * paint table its fragments read what a deck is painted with from, and its
 * shadow mesh, if it casts. A road tile is light (a few thousand triangles),
 * so it is written whole in the frame it lands.
 */

import type { VersionedTileContents } from "../tile/loading/versioned/versioned-tile-store.ts";
import type { Tile } from "../tile/tile.ts";
import type { DecodedRoadTile } from "./road-tile-worker-protocol.ts";

/** The 20-byte vertex of a road tile laid out for the GPU (the core's `road_tile::gpu::VERTEX_STRIDE`). */
export const ROAD_TILE_VERTEX_STRIDE = 20;

/** The steps of a road tile's grid its west and south edges are, and the steps across the tile (`RoadTile::GRID_ORIGIN`, `GRID_TILE`). */
export const roadTileGrid = Object.freeze({ origin: 8192, tile: 49152 });

export interface RoadTileShadow {
  readonly vertexBuffer: GPUBuffer;
  readonly indexBuffer: GPUBuffer;
  readonly indexCount: number;
}

export class RoadTileMesh implements VersionedTileContents {
  readonly tile: Tile;
  readonly costInBytes: number;
  private destroyed = false;

  constructor(
    tile: Tile,
    readonly vertexBuffer: GPUBuffer,
    readonly indexBuffer: GPUBuffer,
    readonly indexCount: number,
    private readonly paintBuffer: GPUBuffer,
    /** The paint table, group 2 of the world pass. */
    readonly paintGroup: GPUBindGroup,
    readonly shadow: RoadTileShadow | undefined,
    /** Metres above the map's plane a stored height of 0 stands at, and of the tile's highest vertex. */
    readonly baseHeight: number,
    readonly topHeight: number,
    readonly sourceETag: string | undefined,
    /** The ids of the tile's objects that stand in for buildings: a building that names one is not drawn while the tile is. */
    readonly standInIDs: readonly string[],
  ) {
    this.tile = tile;
    this.costInBytes = vertexBuffer.size + indexBuffer.size + paintBuffer.size + (shadow?.vertexBuffer.size ?? 0) + (shadow?.indexBuffer.size ?? 0);
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.vertexBuffer.destroy();
    this.indexBuffer.destroy();
    this.paintBuffer.destroy();
    this.shadow?.vertexBuffer.destroy();
    this.shadow?.indexBuffer.destroy();
  }
}

/** A block in a buffer of its own, of whole words and never empty. */
function bufferOf(device: GPUDevice, label: string, block: Uint8Array<ArrayBuffer>, usage: GPUBufferUsageFlags): GPUBuffer {
  const buffer = device.createBuffer({ label, size: Math.max(16, Math.ceil(block.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
  new Uint8Array(buffer.getMappedRange()).set(block);
  buffer.unmap();
  return buffer;
}

/** The decoded tile written to the GPU. `paintLayout` is the layout of the paint table's group (`RoadPipelines.paintLayout`). */
export function uploadRoadTile(device: GPUDevice, paintLayout: GPUBindGroupLayout, decoded: DecodedRoadTile): RoadTileMesh {
  const { meta } = decoded;
  const name = `road tile ${meta.zoom}/${meta.x}/${meta.y}`;
  const vertexBuffer = bufferOf(device, `${name} vertices`, decoded.vertices, GPUBufferUsage.VERTEX);
  const indexBuffer = bufferOf(device, `${name} indices`, decoded.indices, GPUBufferUsage.INDEX);
  const paintBuffer = bufferOf(device, `${name} paint`, decoded.paint, GPUBufferUsage.STORAGE);
  const paintGroup = device.createBindGroup({ label: `${name} paint`, layout: paintLayout, entries: [{ binding: 0, resource: { buffer: paintBuffer } }] });
  const shadow =
    decoded.shadowVertices !== undefined && decoded.shadowIndices !== undefined && meta.shadowIndexCount > 0
      ? {
          vertexBuffer: bufferOf(device, `${name} shadow vertices`, decoded.shadowVertices, GPUBufferUsage.VERTEX),
          indexBuffer: bufferOf(device, `${name} shadow indices`, decoded.shadowIndices, GPUBufferUsage.INDEX),
          indexCount: meta.shadowIndexCount,
        }
      : undefined;
  return new RoadTileMesh({ x: meta.x, y: meta.y, z: meta.zoom }, vertexBuffer, indexBuffer, meta.indexCount, paintBuffer, paintGroup, shadow, meta.baseHeight, meta.topHeight, decoded.sourceETag, meta.standInIds ?? []);
}
