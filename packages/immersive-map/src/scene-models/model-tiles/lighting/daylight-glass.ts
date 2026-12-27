// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { wallShading } from "../../../buildings/wall-shading.ts";
import { maximumModelLightCount } from "../../../configuration/model-lighting-settings.ts";
import type { SceneSettings } from "../../../configuration/scene-settings.ts";
import { colorCurveValue } from "../../../configuration/zoom-curve.ts";
import { ImmersiveMapProjection } from "../../../geo/immersive-map-projection.ts";
import type { FlatRenderState } from "../../../presentation/resolved-presentation-state.ts";
import { ModelTileLightingUniform } from "./model-tile-lighting-uniform.ts";

/** The model tiles' group 3. Roads keep the shared lighting block alone. */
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
  },
};

/**
 * The Web variant of the core's model-tile.wgsl. Keep window coverage,
 * mullions, lights, fog and the two clip variants on the shared path.
 * check-shaders.mjs compiles this same variant when the core is updated.
 */
export function daylightGlassVariant(source: string): string {
  const lights = `lights: array<vec4f, ${maximumModelLightCount}>,`;
  const pane = "base = mix(in.color, glass, glassShare);";
  const light = "faceLight * shadowColorMultiplier(shadow, shadowFactor) * modelTileLighting.wall.xyz";
  if (source.split(light).length !== 3) throw new Error("Model tile face lighting changed in model-tile.wgsl");
  for (const hook of [lights, pane]) {
    if (source.indexOf(hook) < 0 || source.indexOf(hook) !== source.lastIndexOf(hook)) throw new Error("Model tile lighting or window coverage changed in model-tile.wgsl");
  }
  return source
    .replace(lights, lights + "\n    sunAndDaylight: vec4f,\n    skyAndMetersPerUnit: vec4f,\n    horizon: vec4f,")
    .replaceAll(light, light + " * modelWallShade(normal, in.worldPosition.z)")
    .replace(pane, "base = mix(in.color, daylightGlass(in, normal, glass, faceLight, shadowFactor), glassShare);") + wallShading + daylightGlass;
}

const daylightGlass = /* wgsl */ `
fn modelWallShade(normal: vec3f, z: f32) -> f32 {
    let height = z * modelTileLighting.skyAndMetersPerUnit.w;
    return mix(1.0, wallBaseShade(normal, height), modelTileLighting.sunAndDaylight.w);
}

// A flush curtain wall has little of the shade of a recessed window head.
// The pane reflects a broad sky gradient, strongest at grazing angles. Below
// the horizon the reflected light fades toward the pane's own colour.
fn daylightGlass(in: CompactModelTileFragmentIn, normal: vec3f, glass: vec3f, faceLight: f32, shadowFactor: f32) -> vec3f {
    let sun = modelTileLighting.sunAndDaylight;
    if (sun.w <= 0.0 || !isCurtainWindow(in.window)) { return glass; }
    let view = normalize(camera.eye - in.worldPosition);
    let ray = reflect(-view, normal);
    let grazing = 1.0 - saturate(abs(dot(normal, view)));
    let fresnel = 0.34 + 0.52 * pow(grazing, 5.0);
    let sky = mix(modelTileLighting.horizon.rgb, modelTileLighting.skyAndMetersPerUnit.rgb, 0.32 + 0.68 * smoothstep(0.0, 0.55, ray.z));
    let reflection = fresnel * (0.54 + 0.46 * smoothstep(-0.7, 0.0, ray.z));
    let pane = mix(glass, drawnWindowGlass(in.window), 0.75);
    // Only the direct glint disappears in shadow. The shared lighting below
    // still tints the pane, but a reflection is not diffuse light.
    let visible = 1.0 - saturate((1.0 - shadowFactor) / max(shadow.eyeAndStrength.w, 0.0001));
    let lobe = pow(saturate(dot(ray, sun.xyz)), 128.0);
    let specular = mix(lobe, lobe * lobe * lobe * lobe, 0.82);
    let glint = visible * smoothstep(0.0, 0.12, dot(normal, sun.xyz)) * specular;
    let reflected = mix(pane, sky / faceLight, reflection);
    let sunlit = mix(reflected, vec3f(1.08, 1.06, 1.03) / faceLight, glint);
    return mix(glass, sunlit, sun.w * sun.w);
}
`;
