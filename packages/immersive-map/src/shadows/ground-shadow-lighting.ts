// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/** Web's flat ground mask. The shared receivers still use hardware comparisons. */
export function groundShadowVariant(source: string): string {
  const padding = "padding: vec2f,";
  const visibility = "let mapVisibility = shadowMapVisibility(shadow, shadowMap, shadowSampler, worldPosition, vec3f(0.0), blend, false);";
  for (const hook of [padding, visibility]) {
    if (source.split(hook).length !== 2) throw new Error("Ground mask changed in ground-shadow-mask.wgsl");
  }
  return source
    .replace(padding, "unitsPerMeter: f32,\n    padding: f32,")
    .replace(visibility, "let mapVisibility = groundVisibility(worldPosition, blend);") + groundLighting;
}

const groundLighting = /* wgsl */ `
@group(0) @binding(4) var shadowDepthSampler: sampler;

// Gather at the centre of the footprint so gather and fract always choose
// the same cell. The four depths are ordered in rows, left to right.
fn groundDepths(texel: vec2f) -> vec4f {
    let center = (floor(texel) + 1.0) * shadow.near.texelSizeUV;
    return textureGather(shadowMap, shadowDepthSampler, center, kShadowNearSlice).wzxy;
}

fn groundBilinear(values: vec4f, texel: vec2f) -> f32 {
    let w = fract(texel);
    return mix(mix(values.x, values.y, w.x), mix(values.z, values.w, w.x), w.y);
}

// A high roof should leave only a pale silhouette on an open plaza. Give
// distant blockers less weight before interpolation, so a sky texel can
// never turn a nearby wall into a distant one.
fn localShade(uvz: vec3f, depthPerMeter: f32) -> f32 {
    let texel = uvz.xy / shadow.near.texelSizeUV - 0.5;
    let gap = uvz.z - shadow.near.depthBias - groundDepths(texel);
    let d = gap / (116.0 * depthPerMeter);
    let weight = select(vec4f(0.0), 1.0 / (1.0 + d * d), gap > vec4f(0.0));
    return groundBilinear(weight, texel);
}

// At a point just above lit pavement the depth map often holds the wall
// immediately behind it, giving the foot of the wall a soft contact shade.
fn wallProximity(uvz: vec3f, range: f32) -> f32 {
    if (!shadowWindowContains(shadow.near, uvz)) { return 0.0; }
    let texel = uvz.xy / shadow.near.texelSizeUV - 0.5;
    let depth = groundDepths(texel);
    let gap = (depth - uvz.z) / range;
    let falloff = 1.0 - saturate(gap);
    let shade = select(falloff * falloff * smoothstep(vec4f(-0.6), vec4f(-0.08), gap), vec4f(0.0), depth >= vec4f(1.0));
    return groundBilinear(shade, texel);
}

fn groundVisibility(world: vec3f, blend: vec3f) -> f32 {
    let visible = shadowMapVisibility(shadow, shadowMap, shadowSampler, world, vec3f(0.0), blend, false);
    if (mask.unitsPerMeter <= 0.0) { return visible; }
    let shade = 1.0 - visible;
    let distant = 0.60 * shade;
    let m = shadow.near.worldToShadowTexture;
    let start = (m * vec4f(world, 1.0)).xyz;
    if (blend.x <= 0.0 || !shadowWindowContains(shadow.near, start)) { return 1.0 - distant; }

    // The orthographic depth row measures the projection's depth per unit,
    // even where its angle differs from the sun used by the materials.
    let depthPerMeter = length(vec3f(m[0].z, m[1].z, m[2].z)) * mask.unitsPerMeter;
    var nearShade = 0.0;
    if (shade > 0.0) {
        nearShade = shade * mix(0.22, 1.0, localShade(start, depthPerMeter));
    }
    if (visible > 0.0) {
        let up = m[2].xyz * mask.unitsPerMeter;
        let close = wallProximity(start + 5.0 * up, 6.0 * depthPerMeter);
        let wide = wallProximity(start + 13.0 * up, 15.0 * depthPerMeter);
        nearShade += visible * (0.40 * close + 0.44 * wide);
    }
    return 1.0 - mix(distant, nearShade, blend.x);
}
`;
