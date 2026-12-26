// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * A building tile on the GPU (the Swift class of the name). One buffer holds
 * its vertices, its indices and its styles, as the core wrote them. The roofs
 * and the models' ranges stay on the CPU in the frame's Wasm
 * (`BuildingTileContents`), where the labels, the trees and the hidden
 * buildings are worked out.
 */

import { ImmersiveMapProjection } from "../geo/immersive-map-projection.ts";
import { BuildingTileContents } from "../wasm/frame_wasm/frame_wasm.js";
import type { VersionedTileContents } from "../tile/loading/versioned/versioned-tile-store.ts";
import type { Tile } from "../tile/tile.ts";
import type { BuildingAnchorTile } from "./building-relief-lifts.ts";
import { type ExtrudedGeometry, type PreparedBuildingTile, readExtrudedGeometry } from "./building-tile-format.ts";

import { facadeTable, writeFacades, type FacadeTable } from "../tile/store/building-facades.ts";
import type { TileBuildingRanges } from "../tile/tile-building-range.ts";

let nextId = 1;

export class BuildingTile implements VersionedTileContents, BuildingAnchorTile {
  /** Another one for each tile that landed: what tells it from a later tile of the same ground. */
  readonly id = nextId++;
  readonly buildingAnchors: Float32Array;
  readonly isFlat: boolean;
  readonly mercatorScale: number;
  readonly costInBytes: number;
  private destroyed = false;

  private constructor(
    readonly tile: Tile,
    readonly buffer: GPUBuffer,
    readonly geometry: ExtrudedGeometry,
    readonly contents: BuildingTileContents,
    prepared: PreparedBuildingTile,
    readonly facades: FacadeTable | undefined,
    readonly ranges: TileBuildingRanges | undefined,
  ) {
    this.buildingAnchors = Float32Array.from(prepared.meta.buildingAnchors.flat());
    this.isFlat = prepared.meta.isFlat;
    this.mercatorScale = ImmersiveMapProjection.tileMercatorScale(tile.y, tile.z);
    this.costInBytes = buffer.size;
  }

  /** The tile on the GPU, `undefined` when what the worker handed over cannot be read. */
  static make(device: GPUDevice, tile: Tile, prepared: PreparedBuildingTile): BuildingTile | undefined {
    const { arena, meta, roofs } = prepared;
    const geometry = readExtrudedGeometry(meta, arena.byteLength);
    if (geometry === undefined) return undefined;
    const contents = BuildingTileContents.read(roofs, JSON.stringify(meta.modelRanges), Uint32Array.from(meta.quarterIndexStarts), geometry.indexCount);
    if (contents === undefined) return undefined;
    const layout = facadeTable(meta, arena.byteLength);
    const table = layout?.table;
    const buffer = device.createBuffer({
      label: `buildings ${tile.z}/${tile.x}/${tile.y}`,
      size: table ? table.offset + table.byteCount : Math.ceil(arena.byteLength / 4) * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE,
      mappedAtCreation: true,
    });
    const output = buffer.getMappedRange();
    new Uint8Array(output, 0, arena.byteLength).set(new Uint8Array(arena));
    const ranges = layout && writeFacades(output, arena, meta, layout);
    buffer.unmap();
    return new BuildingTile(tile, buffer, geometry, contents, prepared, table, ranges);
  }

  get landmarkTile(): this { return this; }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.buffer.destroy();
    this.contents.free();
  }
}
