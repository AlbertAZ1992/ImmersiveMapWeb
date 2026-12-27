// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { SceneSettings } from "../../../configuration/scene-settings.ts";
import { colorCurveValue } from "../../../configuration/zoom-curve.ts";
import { ImmersiveMapProjection } from "../../../geo/immersive-map-projection.ts";
import type { FlatRenderState } from "../../../presentation/resolved-presentation-state.ts";
import { ModelTileLightingUniform } from "./model-tile-lighting-uniform.ts";

/**
 * The model tiles' group 3 (`ModelTileLighting` in model-tile.wgsl): the
 * lights' block, then the sun and the day's share, the sky's colour and the
 * metres in a world unit, and the horizon's colour and how much of the sky a
 * curtain wall's glass reflects. The roads keep the lights' block alone.
 */
export const ModelTileFrameLighting = {
  byteLength: ModelTileLightingUniform.byteLength + 3 * 16,

  write(target: Float32Array, scene: Pick<SceneSettings, "modelLighting" | "light" | "fog">, darkness: number, zoom: number, flat: FlatRenderState): void {
    ModelTileLightingUniform.write(target, scene.modelLighting, darkness, zoom);
    const offset = ModelTileLightingUniform.byteLength / 4;
    // Keep the style's sun and sky even with the shadow map or ground fog off.
    const [x, y, z] = scene.light.direction;
    const length = Math.hypot(x, y, z) || 1;
    target[offset] = x / length;
    target[offset + 1] = y / length;
    target[offset + 2] = z / length;
    target[offset + 3] = 1 - darkness;
    target.set(colorCurveValue(scene.fog.skyColor, zoom), offset + 4);
    // Models are in Mercator metres, independent of the footprint style.
    const latitude = ImmersiveMapProjection.latitudeFromNormalizedWorldY(ImmersiveMapProjection.centerWorldMercatorFromFlatPan(flat.pan)[1]);
    target[offset + 7] = 1 / ImmersiveMapProjection.worldUnitsPerMeter(latitude, flat.renderMapSize);
    target.set(colorCurveValue(scene.fog.horizonColor, zoom), offset + 8);
    const reflection = scene.modelLighting.glassReflection;
    target[offset + 11] = Number.isFinite(reflection) ? Math.min(Math.max(reflection, 0), 1) : 0;
  },
};
