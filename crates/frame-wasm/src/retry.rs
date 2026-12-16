// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

//! The binding of the tiles' retry windows (`tile_loading::retry`): when a
//! tile that failed is asked for again, the rules every host of the core
//! has in common. The loader asks about a tile by its three numbers and
//! gives the time with every call, since the module has no clock. A time
//! that is not there crosses as NaN. The TypeScript side is
//! packages/immersive-map/src/tile/loading/retry-controller.ts.

use tile_loading::retry::{DownloadFailure, FailureReason, RetryPolicy, TileRetryController};
use wasm_bindgen::prelude::*;

/// A tile as the windows are keyed by it.
fn key(z: u32, x: u32, y: u32) -> u64 {
    (u64::from(z) << 58) | (u64::from(x) << 29) | u64::from(y)
}

/// The failure a code names: the order of `retry-controller.ts`'s table.
fn reason(code: u32, retry_after: f64) -> FailureReason {
    let retry_after = (!retry_after.is_nan()).then_some(retry_after);
    match code {
        0 => FailureReason::ParseFailed,
        1 => FailureReason::MaterializeFailed,
        2 => FailureReason::Stalled,
        3 => FailureReason::Download(DownloadFailure::MissingAuthorizationToken),
        4 => FailureReason::Download(DownloadFailure::Unauthorized),
        5 => FailureReason::Download(DownloadFailure::Forbidden),
        6 => FailureReason::Download(DownloadFailure::NotFound),
        7 => FailureReason::Download(DownloadFailure::Gone),
        8 => FailureReason::Download(DownloadFailure::RateLimited { retry_after }),
        9 => FailureReason::Download(DownloadFailure::Server),
        10 => FailureReason::Download(DownloadFailure::Client),
        11 => FailureReason::Download(DownloadFailure::NoAnswer),
        12 => FailureReason::Download(DownloadFailure::ArchiveUnavailable),
        _ => FailureReason::Download(DownloadFailure::Network),
    }
}

/// The retry windows of a map's tiles.
#[wasm_bindgen]
pub struct TileRetry {
    controller: TileRetryController<u64>,
}

#[wasm_bindgen]
impl TileRetry {
    /// The windows by a policy: its eleven numbers in the order of
    /// `RetryPolicy`'s fields in `retry-controller.ts`.
    #[wasm_bindgen(constructor)]
    pub fn new(policy: &[f64]) -> TileRetry {
        let defaults = RetryPolicy::default();
        let controller = match policy {
            &[base_backoff, maximum_backoff, parse_failure_cooldown, not_found_cooldown, missing_authorization_token_cooldown, auth_cooldown, generic_client_cooldown, rate_limit_cooldown, global_auth_cooldown, global_rate_limit_cooldown, maximum_exponent] => TileRetryController::new(RetryPolicy {
                base_backoff,
                maximum_backoff,
                maximum_exponent: maximum_exponent as u32,
                parse_failure_cooldown,
                not_found_cooldown,
                missing_authorization_token_cooldown,
                auth_cooldown,
                generic_client_cooldown,
                rate_limit_cooldown,
                global_auth_cooldown,
                global_rate_limit_cooldown,
            }),
            _ => TileRetryController::new(defaults),
        };
        TileRetry { controller }
    }

    /// Whether nothing is held back: the loader asks about no tile then.
    #[wasm_bindgen(getter, js_name = isIdle)]
    pub fn is_idle(&self) -> bool {
        self.controller.is_idle()
    }

    #[wasm_bindgen(js_name = shouldBlock)]
    pub fn should_block(&mut self, z: u32, x: u32, y: u32, now: f64) -> bool {
        self.controller.should_block(&key(z, x, y), now)
    }

    #[wasm_bindgen(js_name = registerSuccess)]
    pub fn register_success(&mut self, z: u32, x: u32, y: u32, now: f64) {
        self.controller.register_success(&key(z, x, y), now);
    }

    #[wasm_bindgen(js_name = registerFailure)]
    pub fn register_failure(&mut self, z: u32, x: u32, y: u32, code: u32, retry_after: f64, now: f64) {
        self.controller.register_failure(key(z, x, y), reason(code, retry_after), now);
    }

    /// The nearest moment after `now` a held tile may be asked for again, NaN with none.
    #[wasm_bindgen(js_name = earliestNextRetry)]
    pub fn earliest_next_retry(&mut self, now: f64) -> f64 {
        self.controller.earliest_next_retry(now).unwrap_or(f64::NAN)
    }

    /// Keeps the windows of the wanted tiles alone: `tiles` is their z, x and y in a row.
    #[wasm_bindgen(js_name = retainOnly)]
    pub fn retain_only(&mut self, tiles: &[u32], now: f64) {
        let wanted: std::collections::HashSet<u64> = tiles.as_chunks::<3>().0.iter().map(|&[z, x, y]| key(z, x, y)).collect();
        self.controller.retain_only(|tile| wanted.contains(tile), now);
    }

    /// The network is back: whether any tile was let go.
    #[wasm_bindgen(js_name = retryNetworkFailuresNow)]
    pub fn retry_network_failures_now(&mut self) -> bool {
        self.controller.retry_network_failures_now()
    }

    pub fn reset(&mut self) {
        self.controller.reset();
    }
}
