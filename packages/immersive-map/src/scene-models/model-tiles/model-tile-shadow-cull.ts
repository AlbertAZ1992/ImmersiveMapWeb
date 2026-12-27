// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// Appended to model-tile-cull.wgsl. Keep its two vertex layouts, index
// decoding and runs. A caster has no back faces and clamps its depth.
// Only a triangle whose outline misses every depth texel can be dropped.
// Equal depths are interchangeable, so each subgroup can append directly
// to the scratch left by the world's pack, in any order.
export const shadowCullSource = /* wgsl */ `
struct ShadowDraw {
    indexCount: atomic<u32>,
    instances: u32,
    firstIndex: u32,
    baseVertex: u32,
    firstInstance: u32,
}
@group(0) @binding(10) var<storage, read_write> shadowDraw: ShadowDraw;

fn castsShadow(a: vec2f, b: vec2f, c: vec2f) -> bool {
    let half = 0.5 * parameters.viewport;
    let lo = (min(a, min(b, c)) + 1.0) * half - parameters.margin;
    let hi = (max(a, max(b, c)) + 1.0) * half + parameters.margin;
    let first = max(ceil(lo - 0.5), vec2f(0.0));
    let last = min(floor(hi - 0.5), parameters.viewport - 1.0);
    if (any(first > last)) { return false; }
    // All possible texel centres form a rectangle. Drop it if an edge
    // separates it from the triangle, testing both windings with a margin.
    let center = (first + last + 1.0) * 0.5 - half;
    let radius = (last - first) * 0.5 + parameters.margin;
    let x = vec3f(a.x, b.x, c.x) * half.x - center.x;
    let y = vec3f(a.y, b.y, c.y) * half.y - center.y;
    let crossZ = x * y.yzx - y * x.yzx;
    let reach = abs(x - x.yzx) * radius.y + abs(y - y.yzx) * radius.x;
    return all(crossZ >= -reach) || all(crossZ <= reach);
}

@compute @workgroup_size(256)
fn cullCasters(
    @builtin(workgroup_id) group: vec3u,
    @builtin(local_invocation_index) local: u32,
    @builtin(subgroup_invocation_id) lane: u32,
) {
    if (local == 0u) { storedToClip = parameters.model; }
    workgroupBarrier();
    let triangle = workgroupIndex(group) * workgroupSize + local;
    var kept = false;
    var corners = vec3u(0u);
    if (triangle < parameters.triangleCount) {
        corners = cornersOf(triangle);
        kept = castsShadow(clipPosition(corners.x).xy, clipPosition(corners.y).xy, clipPosition(corners.z).xy);
    }
    let ballot = subgroupBallot(kept);
    let count = countOneBits(ballot.x) + countOneBits(ballot.y) + countOneBits(ballot.z) + countOneBits(ballot.w);
    var start = 0u;
    if (lane == subgroupBroadcastFirst(lane) && count > 0u) { start = atomicAdd(&shadowDraw.indexCount, count * 3u); }
    let base = subgroupBroadcastFirst(start);
    if (kept) {
        let place = shadowDraw.firstIndex + base + keptBelow(ballot, lane) * 3u;
        culled[place] = corners.x;
        culled[place + 1u] = corners.y;
        culled[place + 2u] = corners.z;
    }
}
`;
