// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, test } from "vitest";
import { ArchiveFailure, type ArchiveRange } from "./archive-client.ts";
import { ArchiveDirectoryCache } from "./archive-directory-cache.ts";

/** A server whose archive is the upload `etag` names, counting its requests. */
function server() {
  const state = { etag: "one", requests: [] as string[], fails: false };
  const fetchRange = async (source: string, _headers: unknown, offset: number, length: number): Promise<ArchiveRange> => {
    state.requests.push(`${source} ${offset}+${length}`);
    await Promise.resolve();
    if (state.fails) throw new ArchiveFailure({ kind: "network", description: "offline" });
    return { bytes: new Uint8Array(length), etag: state.etag };
  };
  return { state, cache: (capacity = 48) => new ArchiveDirectoryCache(capacity, fetchRange) };
}

describe("ArchiveDirectoryCache", () => {
  test("a range asked by several workers at once and again later is one request", async () => {
    const { state, cache } = server();
    const directories = cache();
    const [first, second] = await Promise.all([directories.read("a", {}, 0, 16, undefined, true), directories.read("a", {}, 0, 16, undefined, true)]);
    expect(first).toBe(second);
    await directories.read("a", {}, 0, 16, "one", true);
    expect(state.requests).toEqual(["a 0+16"]);
  });

  test("ranges of another archive or another place are their own requests", async () => {
    const { state, cache } = server();
    const directories = cache();
    await directories.read("a", {}, 0, 16, undefined, true);
    await directories.read("b", {}, 0, 16, undefined, true);
    await directories.read("a", {}, 16, 16, "one", false);
    expect(state.requests).toEqual(["a 0+16", "b 0+16", "a 16+16"]);
  });

  test("a request that failed is asked again", async () => {
    const { state, cache } = server();
    const directories = cache();
    state.fails = true;
    await expect(directories.read("a", {}, 0, 16, undefined, true)).rejects.toThrow(ArchiveFailure);
    state.fails = false;
    await expect(directories.read("a", {}, 0, 16, undefined, true)).resolves.toMatchObject({ etag: "one" });
    expect(state.requests).toHaveLength(2);
  });

  test("a replaced archive's ranges are read again, once, and the other archive's are kept", async () => {
    const { state, cache } = server();
    const directories = cache();
    await directories.read("a", {}, 0, 16, undefined, true);
    await directories.read("b", {}, 0, 16, undefined, true);
    state.etag = "two";
    directories.reset("a", "one");
    expect((await directories.read("a", {}, 0, 16, undefined, true)).etag).toBe("two");
    // A second worker finding the same replacement leaves the newer index in place.
    directories.reset("a", "one");
    expect((await directories.read("a", {}, 0, 16, undefined, true)).etag).toBe("two");
    await directories.read("b", {}, 0, 16, undefined, true);
    expect(state.requests).toEqual(["a 0+16", "b 0+16", "a 0+16"]);
  });

  test("the least recently read range goes first past the capacity", async () => {
    const { state, cache } = server();
    const directories = cache(2);
    await directories.read("a", {}, 0, 16, undefined, true);
    await directories.read("a", {}, 16, 16, undefined, false);
    await directories.read("a", {}, 0, 16, undefined, true);
    await directories.read("a", {}, 32, 16, undefined, false);
    await directories.read("a", {}, 0, 16, undefined, true);
    await directories.read("a", {}, 16, 16, undefined, false);
    expect(state.requests).toEqual(["a 0+16", "a 16+16", "a 32+16", "a 16+16"]);
  });
});
