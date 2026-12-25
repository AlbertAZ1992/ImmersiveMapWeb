import { describe, expect, it, vi } from "vitest";
import { TileWorkerSwap } from "./tile-worker-swap.ts";

function pool() {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  return { ready: promise, resolve, reject, destroy: vi.fn() };
}

function setup() {
  const first = pool();
  const last = pool();
  const create = vi.fn().mockReturnValueOnce(first).mockReturnValue(last);
  const install = vi.fn();
  const swap = new TileWorkerSwap(create, install);
  return { first, last, create, install, swap };
}

describe("tile worker replacement", () => {
  it("coalesces same-turn writes and waits for the workers", async () => {
    const { first, create, install, swap } = setup();
    const request = swap.request();
    expect(swap.request()).toBe(request);
    await Promise.resolve();
    expect(create).toHaveBeenCalledTimes(1);
    expect(swap.pending).toBe(request);
    expect(install).not.toHaveBeenCalled();
    first.resolve();
    await request;
    expect(install).toHaveBeenCalledWith(first);
    expect(swap.pending).toBeUndefined();
    expect(first.destroy).not.toHaveBeenCalled();
  });

  it("replaces a stalled startup and ignores late results", async () => {
    const { first, last, install, swap } = setup();
    const initial = swap.request();
    await Promise.resolve();
    const newer = swap.request();
    expect(newer).toBe(initial);
    last.resolve();
    await initial;
    first.resolve();
    await Promise.resolve();
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith(last);
    expect(last.destroy).not.toHaveBeenCalled();
  });

  it("ignores a failure superseded before the next microtask", async () => {
    const { first, last, install, swap } = setup();
    const initial = swap.request();
    await Promise.resolve();
    first.reject(new Error("superseded"));
    swap.request();
    last.resolve();
    await initial;
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith(last);
    expect(swap.needsRetry).toBe(false);
  });

  it("reports failed startup, retains the installed workers and allows retry", async () => {
    const { first, last, install, swap } = setup();
    const request = swap.request();
    first.reject(new Error("worker startup failed"));
    await expect(request).rejects.toThrow("worker startup failed");
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    expect(swap.pending).toBeUndefined();
    expect(swap.needsRetry).toBe(true);
    last.resolve();
    await swap.request();
    expect(install).toHaveBeenCalledWith(last);
    expect(swap.needsRetry).toBe(false);
  });

  it("disposes starting workers even if ready never settles", async () => {
    const { first, create, install, swap } = setup();
    const request = swap.request();
    await Promise.resolve();
    swap.destroy();
    await request;
    await swap.request();
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    expect(swap.pending).toBeUndefined();
  });
});
