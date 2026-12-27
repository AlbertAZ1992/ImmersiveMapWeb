// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The same soft falloff for the two kinds of model tile and for the walls
// extruded from footprints. Only walls lose skylight: a low roof or the
// horizontal part of a plaza is not a wall at street level.
export const wallShading = /* wgsl */ `
fn wallBaseShade(normal: vec3f, heightMeters: f32) -> f32 {
    let wall = saturate(1.0 - normal.z * normal.z);
    let h = max(heightMeters, 0.0);
    // A short contact band and a much longer falloff up the street.
    let obscured = 0.13 * exp2(-h / 6.0) + 0.25 * exp2(-h / 45.0);
    return 1.0 - wall * obscured;
}
`;

/** Web's wall lighting. Keep the core's orientation, relief, shadows and fog. */
export function extrudedWallVariant(source: string): string {
  const gradient = "mix(kBaseDarkening, 1.0, smoothstep(0.0, kGradientRampMeters, heightMeters))";
  if (source.indexOf(gradient) < 0 || source.indexOf(gradient) !== source.lastIndexOf(gradient)) throw new Error("Wall gradient changed in tile-extruded.wgsl");
  return source.replace(gradient, "wallBaseShade(worldNormal, heightMeters)") + wallShading;
}
