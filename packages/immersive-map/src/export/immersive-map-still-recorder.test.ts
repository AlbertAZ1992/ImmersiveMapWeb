// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, test, vi } from "vitest";
import { ImmersiveMapStillCaptureError, type ImmersiveMapStillCaptureErrorCode } from "./immersive-map-export-errors.ts";
import { ImmersiveMapStillRecorder } from "./immersive-map-still-recorder.ts";
import { OffscreenExportSession } from "./offscreen-export-session.ts";
import { daySettings } from "../testing/day-settings.ts";

/**
 * The CPU cases of the Swift `ImmersiveMapStillRecorderTests`: a capture
 * refuses what it cannot do before touching the GPU and leaves the recorder
 * free. The rendering cases run in the browser e2e tests (`tests/e2e/export.spec.ts`).
 */
describe("ImmersiveMapStillRecorder", () => {
  async function captureError(recorder: ImmersiveMapStillRecorder, options: Parameters<ImmersiveMapStillRecorder["capture"]>[0]): Promise<ImmersiveMapStillCaptureErrorCode | null> {
    try {
      await recorder.capture(options);
      return null;
    } catch (error) {
      expect(error).toBeInstanceOf(ImmersiveMapStillCaptureError);
      return (error as ImmersiveMapStillCaptureError).code;
    }
  }

  test("a capture refuses an invalid configuration before touching the GPU", async () => {
    const recorder = new ImmersiveMapStillRecorder();
    expect(await captureError(recorder, { settings: daySettings, configuration: { width: 0 } })).toBe("invalidConfiguration");
    expect(recorder.isCapturing).toBe(false);
  });

  test("the refusal names the field out of range", async () => {
    const recorder = new ImmersiveMapStillRecorder();
    await expect(recorder.capture({ settings: daySettings, configuration: { pixelsPerPoint: 9 } })).rejects.toThrow(/pixelsPerPoint/);
  });

  test("a crop must be a positive fraction of the original height", async () => {
    const recorder = new ImmersiveMapStillRecorder();
    for (const projectionHeightFraction of [0, -1, NaN, 1.01, Infinity]) {
      await expect(recorder.capture({
        settings: daySettings, configuration: { projectionHeightFraction },
      })).rejects.toThrow(/projectionHeightFraction/);
    }
  });

  test("malformed projection offsets fail before a capture touches WebGPU", async () => {
    const recorder = new ImmersiveMapStillRecorder();
    const bad = [null, 2, {}, [0], [1, 2, 3], ["1", 0], [0, NaN], [-Infinity, 0], [0, 1e100]];
    for (const value of bad) {
      const projectionCenterOffset = value as readonly [number, number];
      const configuration = { projectionCenterOffset };
      await expect(recorder.capture({ settings: daySettings, configuration }))
        .rejects.toThrow(/projectionCenterOffset/);
    }
    expect(recorder.isCapturing).toBe(false);
  });

  test("an aborted signal cancels the capture before it starts", async () => {
    const recorder = new ImmersiveMapStillRecorder();
    expect(await captureError(recorder, { settings: daySettings, signal: AbortSignal.abort() })).toBe("cancelled");
    expect(recorder.isCapturing).toBe(false);
  });

  test("a capture without WebGPU is refused and leaves the recorder free", async () => {
    // Vitest runs in Node, which has no `navigator.gpu`.
    const recorder = new ImmersiveMapStillRecorder();
    expect(await captureError(recorder, { settings: daySettings, configuration: { width: 375, height: 667 } })).toBe("webGPUUnavailable");
    expect(recorder.isCapturing).toBe(false);
  });

  test("the final frame is drawn past every settle pass", () => {
    expect(ImmersiveMapStillRecorder.finalSceneTime).toBeGreaterThan(ImmersiveMapStillRecorder.maximumSettlePasses * ImmersiveMapStillRecorder.sceneTimeStep);
  });
});

type Frame = NonNullable<ReturnType<OffscreenExportSession["render"]>>;

function sessionWith(frame: Partial<Frame>) {
  vi.stubGlobal("navigator", { gpu: {} });
  const encode = vi.fn((done: BlobCallback) => done(new Blob()));
  const session = {
    map: { canvas: { toBlob: encode }, maxTextureDimension2D: 16384 },
    sceneTime: 0,
    consumeInvalidation: () => false,
    waitForInvalidation: vi.fn(async () => {}),
    render: vi.fn((): Partial<Frame> => frame),
    destroy: vi.fn(),
  };
  vi.spyOn(OffscreenExportSession, "open").mockResolvedValue(
    session as unknown as OffscreenExportSession,
  );
  return { session, encode };
}

describe("still resource readiness", () => {
  const options = {
    settings: daySettings,
    configuration: { settleTimeout: 0 },
    requireResources: true,
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test.each([
    "requestedTiles",
    "pendingTerrainTiles",
    "pendingLayerMeshes",
    "pendingSceneModelMeshes",
    "pendingBuildingTiles",
    "unavailableBuildingTiles",
  ])("refuses to encode a strict still while %s remain", async (key) => {
    const { session, encode } = sessionWith({ [key]: 1 });
    const recorder = new ImmersiveMapStillRecorder();
    await expect(recorder.capture(options)).rejects.toMatchObject({ code: "resourcesUnavailable" });
    expect(encode).not.toHaveBeenCalled();
    expect(session.destroy).toHaveBeenCalledOnce();
    expect(recorder.isCapturing).toBe(false);
    session.render.mockReturnValue({});
    await expect(recorder.capture(options)).resolves.toBeInstanceOf(Blob);
  });

  test("only the crop reaches the device and respects its texture limit", async () => {
    const { session, encode } = sessionWith({});
    session.map.maxTextureDimension2D = 8192;
    const recorder = new ImmersiveMapStillRecorder();
    const configuration = {
      width: 8000, height: 4500, settleTimeout: 0,
      projectionHeightFraction: 0.25, projectionCenterOffset: [1.15, -1.2] as const,
    };
    await recorder.capture({ ...options, configuration });
    expect(OffscreenExportSession.open).toHaveBeenCalledWith(expect.objectContaining({
      width: 8000, height: 4500,
      projectionHeightFraction: 0.25, projectionCenterOffset: [1.15, -1.2],
    }));
    await expect(recorder.capture({
      ...options, configuration: { ...configuration, width: 8193 },
    })).rejects.toMatchObject({ code: "invalidConfiguration" });
    expect(encode).toHaveBeenCalledOnce();
  });

  test("preserves best-effort encoding by default", async () => {
    const { encode } = sessionWith({ requestedTiles: 4 });
    const { settings, configuration } = options;
    await new ImmersiveMapStillRecorder().capture({ settings, configuration });
    expect(encode).toHaveBeenCalledOnce();
  });

  test("bounds retries for an indefinitely unavailable bitmap", async () => {
    const { session } = sessionWith({ requestedTiles: 1 });
    const read = vi.fn();
    vi.stubGlobal("createImageBitmap", read);
    const recorder = new ImmersiveMapStillRecorder();
    await expect(recorder.captureImageBitmap({
      ...options, configuration: { settleTimeout: 60 },
    })).rejects.toMatchObject({ code: "resourcesUnavailable" });
    expect(session.render.mock.calls.length).toBeGreaterThan(200);
    expect(session.render.mock.calls.length).toBeLessThan(1000);
    expect(read).not.toHaveBeenCalled();
  });

  test("holds scene time past 200 passes until a slow tile becomes available", async () => {
    const { session, encode } = sessionWith({ pendingBuildingTiles: 1 });
    session.waitForInvalidation.mockImplementation(async () => {
      if (session.render.mock.calls.length === 205) {
        expect(session.sceneTime).toBe(50);
        session.render.mockReturnValue({});
      }
    });
    await new ImmersiveMapStillRecorder().capture({ ...options, configuration: { settleTimeout: 12 } });
    expect(encode).toHaveBeenCalledOnce();
    expect(session.sceneTime).toBe(60);
  });

  test("waits for final-frame requests and resubmits before encoding", async () => {
    const { session, encode } = sessionWith({});
    session.render.mockReturnValueOnce({}).mockReturnValueOnce({})
      .mockReturnValueOnce({ unavailableBuildingTiles: 1 });
    await new ImmersiveMapStillRecorder().capture({ ...options, configuration: { settleTimeout: 12 } });
    expect(session.waitForInvalidation).toHaveBeenCalledOnce();
    expect(session.render).toHaveBeenCalledTimes(6);
    expect(encode).toHaveBeenCalledOnce();
  });

  test("does not grant another timeout on final-frame requests", async () => {
    const { session, encode } = sessionWith({ pendingBuildingTiles: 1 });
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    session.render.mockReturnValueOnce({}).mockReturnValueOnce({});
    session.waitForInvalidation.mockImplementation(async () => { clock.mockReturnValue(12001); });
    const capture = new ImmersiveMapStillRecorder().capture({
      ...options, configuration: { settleTimeout: 12 },
    });
    await expect(capture).rejects.toMatchObject({ code: "resourcesUnavailable" });
    expect(session.waitForInvalidation).toHaveBeenCalledOnce();
    expect(encode).not.toHaveBeenCalled();
  });

  test("checks for newly requested resources on the frame sent for encoding", async () => {
    const { session, encode } = sessionWith({ requestedTiles: 1 });
    session.render.mockReturnValueOnce({}).mockReturnValueOnce({});
    await expect(new ImmersiveMapStillRecorder().capture(options)).rejects.toMatchObject({
      code: "resourcesUnavailable",
    });
    expect(encode).not.toHaveBeenCalled();
  });

  test("allows a strict capture when only animation remains at timeout", async () => {
    const { session, encode } = sessionWith({ labelFadeActive: true });
    session.render.mockReturnValueOnce({ requestedTiles: 2 });
    await new ImmersiveMapStillRecorder().capture(options);
    expect(encode).toHaveBeenCalledOnce();
  });

  test("does not encode after cancellation on the final render", async () => {
    const { session, encode } = sessionWith({});
    const controller = new AbortController();
    session.render.mockReturnValueOnce({}).mockReturnValueOnce({}).mockImplementationOnce(() => {
      controller.abort();
      return { requestedTiles: 1 };
    });
    const capture = new ImmersiveMapStillRecorder().capture({
      ...options, signal: controller.signal,
    });
    await expect(capture).rejects.toMatchObject({ code: "cancelled" });
    expect(encode).not.toHaveBeenCalled();
  });

  test("reports cancellation before a pending resource error", async () => {
    const { session, encode } = sessionWith({ requestedTiles: 1 });
    const controller = new AbortController();
    session.waitForInvalidation.mockImplementationOnce(async () => controller.abort());
    const capture = new ImmersiveMapStillRecorder().capture({
      ...options, signal: controller.signal,
    });
    await expect(capture).rejects.toMatchObject({ code: "cancelled" });
    expect(session.destroy).toHaveBeenCalledOnce();
    expect(encode).not.toHaveBeenCalled();
  });
});
