// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The tile-download retry windows, so the map does not create a request
 * storm under persistent errors: a per-tile backoff and a global cooldown
 * (an emergency fuse on 401/403 and 429 that throttles the whole stream).
 * The rules are ImmersiveMapCore's (`tile_loading::retry`), the ones the
 * native renderer loads by, run in the frame's Wasm module: this is their
 * binding, and nothing of a rule is decided here. Times are seconds.
 */

import { assertFrameWasm } from "../../frame/frame-wasm.ts";
import { TileRetry } from "../../wasm/frame_wasm/frame_wasm.js";
import type { TileRetryFailureReason } from "./download-failure.ts";
import { type Tile, tileFromKey } from "../tile.ts";

export interface RetryPolicy {
  baseBackoff: number;
  maxBackoff: number;
  parseFailureCooldown: number;
  notFoundCooldown: number;
  missingAuthorizationTokenCooldown: number;
  authCooldown: number;
  genericClientCooldown: number;
  rateLimitCooldown: number;
  globalAuthCooldown: number;
  globalRateLimitCooldown: number;
  maxExponent: number;
}

export const defaultRetryPolicy: Readonly<RetryPolicy> = {
  baseBackoff: 0.5,
  maxBackoff: 30,
  parseFailureCooldown: 120,
  notFoundCooldown: 600,
  missingAuthorizationTokenCooldown: 30,
  authCooldown: 30,
  genericClientCooldown: 60,
  rateLimitCooldown: 5,
  globalAuthCooldown: 15,
  globalRateLimitCooldown: 2,
  maxExponent: 6,
};

/** The policy as the module takes it: its numbers in the order of `RetryPolicy`'s fields. */
function policyNumbers(policy: Readonly<RetryPolicy>): Float64Array {
  return Float64Array.of(
    policy.baseBackoff,
    policy.maxBackoff,
    policy.parseFailureCooldown,
    policy.notFoundCooldown,
    policy.missingAuthorizationTokenCooldown,
    policy.authCooldown,
    policy.genericClientCooldown,
    policy.rateLimitCooldown,
    policy.globalAuthCooldown,
    policy.globalRateLimitCooldown,
    policy.maxExponent,
  );
}

/** A failure as the module names it: the codes of crates/frame-wasm/src/retry.rs. */
function failureCode(reason: TileRetryFailureReason): number {
  switch (reason.kind) {
    case "parseFailed":
      return 0;
    case "materializeFailed":
      return 1;
    case "stalled":
      return 2;
    case "download":
      switch (reason.failure.kind) {
        case "missingAuthorizationToken":
          return 3;
        case "unauthorized":
          return 4;
        case "forbidden":
          return 5;
        case "notFound":
          return 6;
        case "gone":
          return 7;
        case "rateLimited":
          return 8;
        case "server":
          return 9;
        case "client":
          return 10;
        case "nonHTTPResponse":
        case "emptyBody":
          return 11;
        case "archiveUnavailable":
          return 12;
        case "network":
          return 13;
      }
  }
}

export class TileRetryController {
  private readonly retry: TileRetry;
  /**
   * Whether no tile is held back, as the module last said. Nothing has
   * failed nearly always, and then no question crosses into the module:
   * the loader asks about every wanted tile every frame.
   */
  private idle = true;

  constructor(
    policy: Readonly<RetryPolicy> = defaultRetryPolicy,
    private readonly now: () => number = () => performance.now() / 1000,
  ) {
    assertFrameWasm();
    this.retry = new TileRetry(policyNumbers(policy));
  }

  /** Whether the tile must not be requested right now: the global cooldown or its own backoff. */
  shouldBlock(tile: Tile): boolean {
    if (this.idle) return false;
    return this.retry.shouldBlock(tile.z, tile.x, tile.y, this.now());
  }

  registerSuccess(tile: Tile): void {
    if (this.idle) return;
    this.retry.registerSuccess(tile.z, tile.x, tile.y, this.now());
    this.idle = this.retry.isIdle;
  }

  registerFailure(tile: Tile, reason: TileRetryFailureReason): void {
    const retryAfter = reason.kind === "download" && reason.failure.kind === "rateLimited" ? (reason.failure.retryAfter ?? NaN) : NaN;
    this.retry.registerFailure(tile.z, tile.x, tile.y, failureCode(reason), retryAfter, this.now());
    this.idle = false;
  }

  /**
   * The nearest future moment a blocked tile becomes requestable: the
   * scheduler wakes the on-demand render loop then. Expired windows are
   * ignored. An active global cooldown wins: no tile unblocks before it.
   */
  earliestNextRetryDate(): number | undefined {
    if (this.idle) return undefined;
    const at = this.retry.earliestNextRetry(this.now());
    return Number.isNaN(at) ? undefined : at;
  }

  /** Keeps retry state only for the current tile set. */
  retainOnly(keys: ReadonlySet<string>): void {
    if (this.idle) return;
    const tiles = new Uint32Array(keys.size * 3);
    let index = 0;
    for (const key of keys) {
      const tile = tileFromKey(key);
      tiles[index++] = tile.z;
      tiles[index++] = tile.x;
      tiles[index++] = tile.y;
    }
    this.retry.retainOnly(tiles, this.now());
    this.idle = this.retry.isIdle;
  }

  /**
   * The network is back: forgets the windows of the tiles whose request
   * never reached a server, so the next frame asks for them at once.
   * What a server answered and the global cooldown stay. Whether any tile
   * was let go.
   */
  retryNetworkFailuresNow(): boolean {
    if (this.idle) return false;
    const released = this.retry.retryNetworkFailuresNow();
    this.idle = this.retry.isIdle;
    return released;
  }

  reset(): void {
    this.retry.reset();
    this.idle = true;
  }
}
