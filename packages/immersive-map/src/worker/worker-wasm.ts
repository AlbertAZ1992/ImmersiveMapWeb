// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * Compiles `worker_wasm_bg.wasm` once on the main thread so every tile worker
 * in a pool (and any later pool in the same session, such as a theme or
 * archive swap) instantiates the shared `WebAssembly.Module` instead of
 * fetching and compiling its own copy.
 */

const WORKER_WASM_URL = new URL("../wasm/worker_wasm/worker_wasm_bg.wasm", import.meta.url);

let cachedModule: Promise<WebAssembly.Module | undefined> | undefined;

function resolveHttpUrl(url: URL | string): URL | undefined {
  const raw = typeof url === "string" ? url : typeof url.href === "string" ? url.href : String(url);
  try {
    const resolved =
      typeof globalThis.location?.href === "string"
        ? new URL(raw, globalThis.location.href)
        : new URL(raw);
    return resolved.protocol === "http:" || resolved.protocol === "https:" ? resolved : undefined;
  } catch {
    return undefined;
  }
}

export async function compileWorkerWasm(
  url: URL | string = WORKER_WASM_URL,
  fetcher: typeof fetch = fetch,
): Promise<WebAssembly.Module> {
  const resolved = resolveHttpUrl(url) ?? (typeof url === "string" ? new URL(url) : url);
  const response = await fetcher(resolved);
  if (!response.ok) throw new Error(`HTTP ${response.status} loading ${resolved.pathname}`);
  const contentType = response.headers.get("content-type") ?? "";
  if (typeof WebAssembly.compileStreaming === "function" && contentType.includes("application/wasm")) {
    return WebAssembly.compileStreaming(response);
  }
  return WebAssembly.compile(await response.arrayBuffer());
}

/**
 * Returns a session-cached `WebAssembly.Module` promise when running over
 * HTTP(S), or `undefined` synchronously in non-HTTP environments (such as
 * Node test runners) so callers keep synchronous worker startup.
 *
 * A failed fetch or compile clears the cache and resolves to `undefined`,
 * letting each worker fall back to loading by URL and allowing later retries.
 */
export function sharedWorkerWasmModule(
  url: URL | string = WORKER_WASM_URL,
  fetcher?: typeof fetch,
): Promise<WebAssembly.Module | undefined> | undefined {
  if (typeof WebAssembly === "undefined" || typeof WebAssembly.compile !== "function") return undefined;
  const resolved = resolveHttpUrl(url);
  if (resolved === undefined) return undefined;
  const runFetch = fetcher ?? (typeof fetch === "function" ? fetch : undefined);
  if (runFetch === undefined) return undefined;
  if (cachedModule !== undefined) return cachedModule;
  const pending = compileWorkerWasm(resolved, runFetch).catch(() => {
    if (cachedModule === pending) cachedModule = undefined;
    return undefined;
  });
  cachedModule = pending;
  return pending;
}

/** Resets the cached module promise (for tests). */
export function resetSharedWorkerWasmModuleForTests(): void {
  cachedModule = undefined;
}
