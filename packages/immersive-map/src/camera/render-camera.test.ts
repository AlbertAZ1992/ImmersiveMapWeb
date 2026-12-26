// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, test } from "vitest";
import { mat4TransformVec4 } from "../math/matrix.ts";
import { CAMERA_UNIFORM_BYTE_LENGTH, writeCameraUniform, writeGpuCameraUniform } from "./camera-uniform.ts";
import { FrameCameraStateResolver } from "./frame-camera-state-resolver.ts";
import { ImmersiveMapCameraState } from "./immersive-map-camera-state.ts";
import { RenderCamera } from "./render-camera.ts";
import { RenderCameraPoseResolver } from "./render-camera-pose-resolver.ts";
import { daySettings } from "../testing/day-settings.ts";

function expectClose(actual: number, expected: number, accuracy: number): void {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(accuracy);
}

function posedCamera(zoom: number, bearing: number, pitch: number): RenderCamera {
  const camera = new RenderCamera();
  camera.recalculateProjection(4 / 3);
  new RenderCameraPoseResolver().updateIfNeeded(camera, ImmersiveMapCameraState.make([0.5, 0.5], zoom, bearing, pitch), 1);
  return camera;
}

/** The render camera and what the frame takes from it: the pose, the frustum and the uniform. */
describe("RenderCamera", () => {
  test("constant zoom speed preserves magnification across whole levels", () => {
    const span = (z: number) => posedCamera(z, 0, 0).eye[2] / 2 ** Math.floor(z);
    const step = 1.93 / 60;
    for (let level = 1; level <= 19; level++) {
      expectClose(span(level - step) / span(level), 2 ** step, 1e-12);
      expectClose(span(level) / span(level + step), 2 ** step, 1e-12);
    }
  });

  test("the pose looks at the origin from the zoom's arm", () => {
    const camera = posedCamera(10.5, 0, 0);
    expectClose(camera.eye[2], Math.SQRT1_2, 1e-12);
    // The view centre lands on the screen centre.
    const clip = mat4TransformVec4(camera.cameraMatrix!, [0, 0, 0, 1]);
    expectClose(clip[0] / clip[3], 0, 1e-12);
    expectClose(clip[1] / clip[3], 0, 1e-12);
  });

  test("a pitched camera stands south of the point at bearing 0 and turns with the bearing", () => {
    const north = posedCamera(10, 0, Math.PI / 4);
    expect(north.eye[1]).toBeLessThan(0);
    expectClose(north.eye[0], 0, 1e-12);
    const east = posedCamera(10, Math.PI / 2, Math.PI / 4);
    expect(east.eye[0]).toBeGreaterThan(0);
    expectClose(east.eye[1], 0, 1e-12);
  });

  test("the frustum holds the view centre and drops what is behind the eye", () => {
    const camera = posedCamera(10, 0, 0);
    const frustum = camera.frustum!;
    expect(frustum.isSphereVisible([0, 0, 0], 0.01)).toBe(true);
    expect(frustum.containsSphere([0, 0, 0], 0.001)).toBe(true);
    expect(frustum.isSphereVisible([0, 0, 5], 0.1)).toBe(false);
    expect(frustum.isBoxVisible([-0.1, -0.1, -0.1, 1], [0.1, 0.1, 0.1, 1])).toBe(true);
    expect(frustum.isBoxVisibleXYZ(100, 100, -1, 101, 101, 0)).toBe(false);
  });

  test("the GPU depth adjustment moves the far plane and leaves x, y and w alone", () => {
    const camera = posedCamera(10, 0, 0);
    const point = [0.1, 0.05, 0, 1] as const;
    const cpu = mat4TransformVec4(camera.cameraMatrix!, point);
    const gpu = mat4TransformVec4(RenderCamera.gpuClipDepthAdjustment, cpu);
    expect(gpu[0]).toBe(cpu[0]);
    expect(gpu[1]).toBe(cpu[1]);
    expect(gpu[3]).toBe(cpu[3]);
    expect(gpu[2] / gpu[3]).not.toBe(cpu[2] / cpu[3]);
    expectClose(RenderCamera.realDepthScale, 1 - 1536 * 3.2e-6, 1e-15);
  });

  test("the uniform is the matrix column-major, the eye and a zero pad", () => {
    const camera = posedCamera(10, 0.3, 0.6);
    const staging = new Float32Array(CAMERA_UNIFORM_BYTE_LENGTH / 4 + 4).fill(7);
    writeCameraUniform(staging, 16, camera.cameraMatrix!, camera.eye);
    expect(staging[0]).toBe(7);
    for (let index = 0; index < 16; index++) {
      expect(staging[4 + index]).toBe(Math.fround(camera.cameraMatrix![index]!));
    }
    expect(staging[20]).toBe(Math.fround(camera.eye[0]));
    expect(staging[22]).toBe(Math.fround(camera.eye[2]));
    expect(staging[23]).toBe(0);
    writeGpuCameraUniform(staging, 16, camera.cameraMatrix!, camera.eye);
    expect(staging[14]).not.toBe(Math.fround(camera.cameraMatrix![10]!));
    expect(() => writeCameraUniform(staging, 32, camera.cameraMatrix!, camera.eye)).toThrow(RangeError);
  });

  test("a centered print crop keeps the same view of ground and roofs at every pitch", () => {
    const resolver = new FrameCameraStateResolver(daySettings.data);
    const fraction = 680 / 1000;
    for (const pitch of [0, 0.74, 1.01]) {
      resolver.setCameraState(ImmersiveMapCameraState.make([0.3, 0.4], 14, 0.51, pitch));
      const source = resolver.makeFrameState(800, 1000, 1)!;
      const original = source.cameraMatrices.projectionView.slice();
      const eye = [...source.cameraEye];
      const cropped = resolver.makeFrameState(8000, 8000, 1, fraction)!;
      expect(cropped.cameraEye).toEqual(eye);
      expect(cropped.mapCameraState.zoom).toEqual(14);
      for (const z of [0, 0.08, 0.18]) {
        const world = [0.11, -0.16, z, 1] as const;
        const full = mat4TransformVec4(original, world);
        const clip = mat4TransformVec4(cropped.cameraMatrices.projectionView, world);
        expectClose(clip[0], full[0] * 800 / 680, 1e-12);
        expectClose(clip[1], full[1] * 1000 / 680, 1e-12);
        expectClose(clip[2], full[2], 1e-12);
        expectClose(clip[3], full[3], 1e-12);
      }
      const restored = resolver.makeFrameState(8000, 8000, 1)!;
      expect(restored.verticalFovRadians).toBe(RenderCamera.verticalFovRadians);
      expectClose(restored.cameraMatrices.projectionView[5]!, original[5]!, 1e-12);
    }
  });

  test.each([
    [0.0, 0.0, 0, 0],
    [0.74, 0.51, 1430, 995],
    [1.01, -0.86, 90, 64],
  ])("an 8K off-axis crop matches source pixels at pitch %d", (pitch, bearing, x, y) => {
    const resolver = new FrameCameraStateResolver(daySettings.data);
    resolver.setCameraState(ImmersiveMapCameraState.make([0.983, 0.12], 14.5, bearing, pitch));
    const original = resolver.makeFrameState(2160, 1440, 1)!;
    const source = original.cameraMatrices.projectionView.slice();
    const view = original.cameraMatrices.view.slice();
    const eye = [...original.cameraEye];
    const offset = [(x + 320 - 1080) / 640, (y + 180 - 720) / 360] as const;
    const crop = resolver.makeFrameState(8000, 4500, 1, 360 / 1440, offset)!;
    expect(crop.cameraEye).toEqual(eye);
    expect(crop.cameraMatrices.view).toEqual(view);
    const gpu = new Float32Array(CAMERA_UNIFORM_BYTE_LENGTH / 4);
    writeGpuCameraUniform(gpu, 0, crop.cameraMatrices.projectionView, crop.cameraEye);
    const uploaded = Float64Array.from(gpu.subarray(0, 16));
    for (const z of [-0.03, 0, 0.08, 0.18]) {
      const point = [0.11, -0.16, z, 1] as const;
      const full = mat4TransformVec4(source, point);
      const expectedX = ((1 + full[0] / full[3]) * 1080 - x) * 8000 / 640;
      const expectedY = ((1 - full[1] / full[3]) * 720 - y) * 4500 / 360;
      const clip = mat4TransformVec4(crop.cameraMatrices.projectionView, point);
      expectClose(clip[2], full[2], 1e-12);
      expectClose(clip[3], full[3], 1e-12);
      expectClose((1 + clip[0] / clip[3]) * 4000, expectedX, 1e-8);
      expectClose((1 - clip[1] / clip[3]) * 2250, expectedY, 1e-8);
      const shader = mat4TransformVec4(uploaded, point);
      expectClose((1 + shader[0] / shader[3]) * 4000, expectedX, 0.01);
      expectClose((1 - shader[1] / shader[3]) * 2250, expectedY, 0.01);
    }
  });

  test("offset changes and resets invalidate the same-size projection", () => {
    const resolver = new FrameCameraStateResolver(daySettings.data);
    const matrix = (offset?: readonly [number, number]) =>
      resolver.makeFrameState(1000, 1600, 1, 0.37, offset)!.cameraMatrices.projectionView.slice();
    const centered = matrix();
    const pair: [number, number] = [0.86, 0];
    const right = matrix(pair);
    expect(right).not.toEqual(centered);
    pair[1] = -0.56;
    expect(matrix(pair)).not.toEqual(right);
    expect(matrix()).toEqual(centered);
    expect(matrix([0, 0])).toEqual(centered);
  });

  test("the frame state is one object, rewritten in place", () => {
    const resolver = new FrameCameraStateResolver(daySettings.data);
    resolver.setCameraState(ImmersiveMapCameraState.make([0.3, 0.4], 12, 0, 0.5));
    const first = resolver.makeFrameState(800, 600, 1);
    const matrix = first!.cameraMatrices.projectionView.slice();
    resolver.setCameraState(ImmersiveMapCameraState.make([0.3, 0.4], 13.5, 0.2, 0.5));
    const second = resolver.makeFrameState(800, 600, 1);
    expect(second).toBe(first);
    expect(second!.cameraMatrices.projectionView).not.toEqual(matrix);
    expect(second!.mapCameraState.zoom).toBe(13.5);
    expect(resolver.cameraJumpCount).toBe(2);
    expect(resolver.makeFrameState(0, 600)).toBeNull();
    expect(resolver.lastSkipReason).toBe("zeroDrawableSize");
  });
});
