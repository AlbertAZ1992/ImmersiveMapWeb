// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The pipelines the road tiles draw with (scene-models/shaders/road-tile.wgsl):
 * the opaque world-pass pipeline over a road tile's vertex, and the casters,
 * depth alone from the light's camera.
 *
 * The world pass tests and writes the scene depth and raises the surface
 * mask bit where a road lands, as the buildings and the models do, and
 * reads the buildings' frame group: the camera, their fog and the shadows.
 * Group 2 is a tile's paint table and group 3 the frame's colours
 * (`RoadStyle`).
 */

import { type RoadArchiveSettings, roadMaterialCodes, roadPaintCodes } from "../configuration/road-archive-settings.ts";
import { clipDistanceVariant } from "../globe/clip-distance-variant.ts";
import clipDistancesLibrary from "../globe/shaders/clip-distances.wgsl?raw";
import groundFog from "../ground-fog/shaders/ground-fog.wgsl?raw";
import { stageEntry } from "../render/core/stage-constants.ts";
import roadTileSource from "../scene-models/shaders/road-tile.wgsl?raw";
import { ShadowCascadeAtlas } from "../shadows/shadow-cascade-atlas.ts";
import shadowLibrary from "../shadows/shaders/shadow.wgsl?raw";
import { TileSourceStencilPriority } from "../tile/drawers/depth-rank.ts";
import type { StandingPipelines } from "../tile/pipelines/standing-pipelines.ts";
import type { TilePipelineContext } from "../tile/pipelines/tile-pipeline.ts";
import standingFrame from "../tile/shaders/standing-frame.wgsl?raw";
import { ROAD_TILE_VERTEX_STRIDE } from "./road-tile-mesh.ts";

/** The colours a frame's roads draw with (road-tile.wgsl `RoadStyle`): sixteen materials, four paints and the light, four floats each. */
export const RoadStyleUniform = {
  materialCount: 16,
  paintCount: 4,
  floatCount: (16 + 4 + 1) * 4,
  byteLength: (16 + 4 + 1) * 16,
  paintOffset: 16 * 4,
  lightOffset: (16 + 4) * 4,
} as const;

/**
 * Writes the frame's colours into `style` (`RoadStyleUniform.floatCount`
 * floats): the settings' materials and paints by their codes, and `light`,
 * what the night leaves of the models' walls. A code past the ones there
 * are draws as the first of its kind.
 */
export function writeRoadStyle(style: Float32Array, roads: Pick<RoadArchiveSettings, "materials" | "paints">, light: readonly [number, number, number]): void {
  const { materialCount, paintCount, paintOffset, lightOffset } = RoadStyleUniform;
  const color = (rgb: readonly [number, number, number], index: number): void => style.set([rgb[0], rgb[1], rgb[2], 1], index * 4);
  for (let code = 0; code < materialCount; code++) color(roads.materials[roadMaterialCodes[code] ?? roadMaterialCodes[0]!], code);
  for (let code = 0; code < paintCount; code++) color(roads.paints[roadPaintCodes[code] ?? roadPaintCodes[0]!], paintOffset / 4 + code);
  color(light, lightOffset / 4);
}

/** The place, the height and the object as four shorts, the normal as two bytes, then u and v. */
const roadTileVertexLayout: GPUVertexBufferLayout = {
  arrayStride: ROAD_TILE_VERTEX_STRIDE,
  attributes: [
    { shaderLocation: 0, offset: 0, format: "uint16x4" },
    { shaderLocation: 1, offset: 8, format: "snorm8x2" },
    { shaderLocation: 2, offset: 12, format: "float32x2" },
  ],
};

/** A vertex of a road tile's shadow mesh: the place and the height as the first three of four shorts. */
const roadTileShadowVertexLayout: GPUVertexBufferLayout = {
  arrayStride: 8,
  attributes: [{ shaderLocation: 0, offset: 0, format: "uint16x4" }],
};

type Built = { roadTile: GPURenderPipeline; roadTileCaster: GPURenderPipeline };

export class RoadPipelines {
  /** A road tile's paint table (group 2). */
  readonly paintLayout: GPUBindGroupLayout;
  /** The frame's colours (group 3). */
  readonly styleGroup: GPUBindGroup;
  private readonly styleLayout: GPUBindGroupLayout;
  private readonly styleBuffer: GPUBuffer;
  private built: Built | undefined;

  constructor(
    private readonly context: TilePipelineContext,
    private readonly standing: StandingPipelines,
    private readonly clipDistances: boolean,
  ) {
    const { device } = context;
    const fragment = GPUShaderStage.FRAGMENT;
    this.paintLayout = device.createBindGroupLayout({ label: "road tile paint", entries: [{ binding: 0, visibility: fragment, buffer: { type: "read-only-storage", minBindingSize: 16 } }] });
    this.styleLayout = device.createBindGroupLayout({ label: "road style", entries: [{ binding: 0, visibility: fragment, buffer: { minBindingSize: RoadStyleUniform.byteLength } }] });
    this.styleBuffer = device.createBuffer({ label: "road style", size: RoadStyleUniform.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.styleGroup = device.createBindGroup({ label: "road style", layout: this.styleLayout, entries: [{ binding: 0, resource: { buffer: this.styleBuffer } }] });
  }

  /** Writes the frame's colours (`RoadStyleUniform.floatCount` floats). */
  writeStyle(style: Float32Array<ArrayBuffer>): void {
    this.context.device.queue.writeBuffer(this.styleBuffer, 0, style);
  }

  /** The shared per-draw records' layout the road tiles read. */
  get drawLayout(): GPUBindGroupLayout {
    return this.standing.drawLayout;
  }

  /** The casters' group 0, who read nothing of the frame. */
  get emptyGroup(): GPUBindGroup {
    return this.standing.emptyGroup;
  }

  get pipelines(): Built {
    if (!this.built) {
      const d = this.descriptors();
      const { device } = this.context;
      this.built = { roadTile: device.createRenderPipeline(d.roadTile), roadTileCaster: device.createRenderPipeline(d.roadTileCaster) };
    }
    return this.built;
  }

  /** Builds the pipelines up front, so no frame stalls on a compile. */
  async prewarm(): Promise<void> {
    if (this.built) return;
    const d = this.descriptors();
    const { device } = this.context;
    const [roadTile, roadTileCaster] = await Promise.all([device.createRenderPipelineAsync(d.roadTile), device.createRenderPipelineAsync(d.roadTileCaster)]);
    this.built ??= { roadTile, roadTileCaster };
  }

  destroy(): void {
    this.styleBuffer.destroy();
  }

  private descriptors(): Record<keyof Built, GPURenderPipelineDescriptor> {
    const { device, colorFormat, depthStencilFormat, sampleCount } = this.context;
    const code = clipDistanceVariant([clipDistancesLibrary, shadowLibrary, groundFog, standingFrame, roadTileSource].join("\n"), this.clipDistances);
    const module = device.createShaderModule({ label: "road tile", code });
    const s = this.standing;
    const layout = device.createPipelineLayout({ bindGroupLayouts: [s.standingFrameLayout, s.drawLayout, this.paintLayout, this.styleLayout] });
    const casterLayout = device.createPipelineLayout({ bindGroupLayouts: [s.emptyLayout, s.drawLayout] });
    const P = TileSourceStencilPriority;
    // The scene depth with the surface mask bit raised where a road lands, as the models' (`surfaceMask` in model-pipelines.ts).
    const face: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "replace" };
    return {
      roadTile: {
        label: "road tile",
        layout,
        vertex: { module, ...stageEntry(code, "roadTileVertex", {}), buffers: [roadTileVertexLayout] },
        fragment: { module, ...stageEntry(code, "roadTileFragment", {}), targets: [{ format: colorFormat }] },
        // Wound counter-clockwise seen from outside.
        primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: "back" },
        depthStencil: { format: depthStencilFormat, depthWriteEnabled: true, depthCompare: "less-equal", stencilFront: face, stencilBack: face, stencilReadMask: P.priorityMask, stencilWriteMask: P.surfaceMaskBit },
        multisample: { count: sampleCount },
      },
      roadTileCaster: {
        label: "road tile caster",
        layout: casterLayout,
        vertex: { module, entryPoint: "roadTileShadowVertex", buffers: [roadTileShadowVertexLayout] },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: ShadowCascadeAtlas.depthFormat, depthWriteEnabled: true, depthCompare: "less-equal" },
      },
    };
  }
}
