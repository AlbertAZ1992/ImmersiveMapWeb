// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, test, vi } from "vitest";
import { yieldToEventLoop } from "./offscreen-export-session.ts";

describe("offscreen task scheduling", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("a strict hidden still can yield to a worker turn without a timer", async () => {
    vi.stubGlobal("document", { hidden: true });
    vi.useFakeTimers();
    let done = false;
    const turn = yieldToEventLoop(true).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await turn;
    expect(done).toBe(true);
  });

  test("cancelling a posted task releases both ports", async () => {
    const controller = new AbortController();
    const first = { close: vi.fn() };
    const second = { postMessage: vi.fn(), close: vi.fn() };
    vi.stubGlobal("document", { hidden: true });
    vi.stubGlobal("MessageChannel", class {
      port1 = first;
      port2 = second;
    });
    const turn = yieldToEventLoop(true, controller.signal);
    controller.abort();
    await turn;
    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
    await yieldToEventLoop(true, controller.signal);
    expect(second.postMessage).toHaveBeenCalledOnce();
  });

  test("preserves the timer for default, foreground and unsupported captures", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("document", { hidden: true });
    const normal = yieldToEventLoop();
    vi.stubGlobal("document", { hidden: false });
    const foreground = yieldToEventLoop(true);
    vi.stubGlobal("document", { hidden: true });
    vi.stubGlobal("MessageChannel", undefined);
    const fallback = yieldToEventLoop(true);
    expect(vi.getTimerCount()).toBe(3);
    vi.runAllTimers();
    await Promise.all([normal, foreground, fallback]);
  });
});
