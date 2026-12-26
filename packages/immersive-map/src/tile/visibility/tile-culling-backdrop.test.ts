// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// Ported from the Swift `TileCullingBackdropTests`: the rules' bands are the
// whole coverage of the flat map, nothing is placed under them, and no band
// goes down to the world cover's zoom.

import { describe, expect, test } from "vitest";
import { FrameCameraStateResolver } from "../../camera/frame-camera-state-resolver.ts";
import { ImmersiveMapCameraState } from "../../camera/immersive-map-camera-state.ts";
import type { ViewMode } from "../../camera/view-mode.ts";
import { ImmersiveMapProjection } from "../../geo/immersive-map-projection.ts";
import { mat4TransformVec4, type Mat4 } from "../../math/matrix.ts";
import { PresentationStateResolver } from "../../presentation/presentation-state-resolver.ts";
import { FrameVisibilityResolver } from "./frame-visibility-resolver.ts";
import { TileCulling, type TileCullingInputs } from "./tile-culling.ts";
import { daySettings } from "../../testing/day-settings.ts";

function makeFixture(zoom: number, renderSurfaceMode: ViewMode): Omit<TileCullingInputs, "targetZoom"> {
  const settings = daySettings;
  const center = ImmersiveMapProjection.worldMercator((40.7 * Math.PI) / 180, (-74.0 * Math.PI) / 180);
  const resolver = new FrameCameraStateResolver(settings);
  resolver.setCameraState(ImmersiveMapCameraState.make(center, zoom, 0, 0));
  const frame = resolver.makeFrameState(1024, 768);
  if (frame === null) throw new Error("a camera frame state is required for the tile culling fixture");
  const resolvedPresentation = PresentationStateResolver.resolve(frame.mapCameraState, settings.presentation, renderSurfaceMode);
  return {
    cameraState: frame.mapCameraState,
    resolvedPresentation,
    cameraMatrix: new Float64Array(frame.cameraMatrices.projectionView),
    cameraFrustum: frame.cameraFrustum,
    cameraEye: frame.cameraEye,
  };
}

// Intersect a source pixel with the plane, independently of the cropped camera.
function sourceGround(m: Mat4, x: number, y: number) {
  const u = 2 * x / 2160 - 1;
  const v = 1 - 2 * y / 1440;
  const a = m[0]! - u * m[3]!;
  const b = m[4]! - u * m[7]!;
  const c = m[1]! - v * m[3]!;
  const d = m[5]! - v * m[7]!;
  const e = u * m[15]! - m[12]!;
  const f = v * m[15]! - m[13]!;
  const det = a * d - b * c;
  return [(e * d - b * f) / det, (a * f - e * c) / det, 0, 1] as const;
}

describe("TileCulling", () => {
  test("the crop corners and centre have the corresponding source tiles", () => {
    const camera = new FrameCameraStateResolver(daySettings.data);
    camera.setCameraState(ImmersiveMapCameraState.make([0.99999, 0.12], 15.35, 0.61, 0.85));
    const full = camera.makeFrameState(2160, 1440, 1)!.cameraMatrices.projectionView.slice();
    const frame = camera.makeFrameState(8000, 4500, 1, 0.25, [1.15, -1.2])!;
    const presentation = PresentationStateResolver.resolve(
      frame.mapCameraState, daySettings.presentation, "flat",
    );
    const { visibleTiles } = new FrameVisibilityResolver().resolve({
      cameraFrameState: frame, resolvedPresentation: presentation, tiles: daySettings.tiles,
    });
    const { pan, renderMapSize } = presentation.flatRenderState;
    for (const u of [0.001, 0.5, 0.999]) {
      for (const v of [0.001, 0.5, 0.999]) {
        const point = sourceGround(full, 1496 + u * 640, 108 + v * 360);
        const clip = mat4TransformVec4(frame.cameraMatrices.projectionView, point);
        expect((1 + clip[0] / clip[3]) * 4000).toBeCloseTo(u * 8000, 6);
        expect((1 - clip[1] / clip[3]) * 2250).toBeCloseTo(v * 4500, 6);
        expect(frame.cameraFrustum!.isBoxVisible(point, point)).toBe(true);
        expect(visibleTiles.some(({ tile, worldWrap }) => {
          const [x, y, size] = ImmersiveMapProjection.flatTileOriginAndSize(
            tile.x, tile.y, tile.z, worldWrap, pan, renderMapSize,
          );
          return point[0] >= x && point[0] <= x + size && point[1] >= y && point[1] <= y + size;
        })).toBe(true);
      }
    }
  });
  test("still coverage follows the changing vertical crop and off-axis frustum", () => {
    const visibility = new FrameVisibilityResolver();
    const camera = new FrameCameraStateResolver(daySettings.data);
    camera.setCameraState(ImmersiveMapCameraState.make([0.95, 0.16], 15.35, 0.61, 0.85));
    const content = (height: number, offset?: readonly [number, number]) => {
      const frame = camera.makeFrameState(8000, 4500, 1, height, offset)!;
      const presentation = PresentationStateResolver.resolve(
        frame.mapCameraState, daySettings.presentation, "flat",
      );
      return visibility.resolve({
        cameraFrameState: frame, resolvedPresentation: presentation, tiles: daySettings.tiles,
      });
    };
    const full = content(1);
    const middle = content(0.25);
    expect(middle).not.toBe(full);
    const right = content(0.25, [1.15, 0]);
    const upper = content(0.25, [1.15, -1.2]);
    expect(right.visibleTiles.length).toBeGreaterThan(0);
    expect(upper.visibleTiles.length).toBeGreaterThan(0);
    expect(right.visibleTiles).not.toEqual(middle.visibleTiles);
    expect(upper.visibleTiles).not.toEqual(right.visibleTiles);
    expect(content(0.25, [1.15, -1.2])).toBe(upper);
    expect(content(0.25).visibleTiles).toEqual(middle.visibleTiles);
  });

  test("flat mode stays above the floor zoom", () => {
    const fixture = makeFixture(9.0, "flat");
    const content = new TileCulling().resolveVisibleContent({ ...fixture, targetZoom: 9 });
    expect(content.visibleTiles.length).toBeGreaterThan(0);
    expect(content.visibleTiles.every((t) => t.tile.z === 9), "straight down: the first rule at the target zoom").toBe(true);
    expect(content.visibleTiles.every((t) => t.tile.z > TileCulling.flatBackdropZoomLevel)).toBe(true);
  });

  /**
   * The coverage version is the working set's gate: it moves when the
   * targets differ from the last frame's, and not when the walk merely ran
   * again over the same pose.
   */
  test("the coverage version moves only with the coverage", () => {
    const culling = new TileCulling();
    const fixture = makeFixture(9.0, "flat");
    const first = culling.resolveVisibleContent({ ...fixture, targetZoom: 9 });
    const again = culling.resolveVisibleContent({ ...fixture, targetZoom: 9 });
    expect(again.visibleTiles).toEqual(first.visibleTiles);
    expect(again.coverageVersion, "the same coverage keeps its version").toBe(first.coverageVersion);
    const coarser = culling.resolveVisibleContent({ ...fixture, targetZoom: 8 });
    expect(coarser.visibleTiles).not.toEqual(first.visibleTiles);
    expect(coarser.coverageVersion, "a different coverage moves it").not.toBe(first.coverageVersion);
  });
});
