// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, test } from "vitest";
import type { ArchiveOutcome } from "../../tile/loading/archive-client.ts";
import { addressedTileBytes } from "./addressed-model-tiles.ts";

const tile = { x: 1, y: 2, z: 14 };
const bytes = new Uint8Array([1]);

/** An archive whose directory is read under `etags`, one after the other as it is forgotten, and a host with the tile in `published`. */
function archiveAndHost(presence: "held" | "missing" | "outsideZoomRange", etags: string[], published: string) {
  const asked: (string | undefined)[] = [];
  let read = 0;
  const archive = {
    presence: async () => presence,
    archiveETag: async () => etags[Math.min(read, etags.length - 1)],
    forgetIndex: () => void read++,
  };
  const addresses = {
    tileBytes: async (_z: number, _x: number, _y: number, _signal?: AbortSignal, version?: string): Promise<ArchiveOutcome> => {
      asked.push(version);
      return version === published ? { kind: "tile", bytes, etag: undefined } : { kind: "missing" };
    },
  };
  return { load: () => addressedTileBytes(archive, addresses, tile), asked };
}

describe("a model tile by its address", () => {
  test("a listed tile is asked for in the directory's version", async () => {
    const { load, asked } = archiveAndHost("held", ['"one"'], "one");
    expect(await load()).toEqual({ kind: "tile", bytes, etag: '"one"' });
    expect(asked).toEqual(["one"]);
  });

  test.each(["missing", "outsideZoomRange"] as const)("a tile that is %s costs no request", async (presence) => {
    const { load, asked } = archiveAndHost(presence, ['"one"'], "one");
    expect(await load()).toEqual({ kind: presence });
    expect(asked).toEqual([]);
  });

  test("an archive published again is read again, and the tile kept as the new version's", async () => {
    const { load, asked } = archiveAndHost("held", ['"one"', '"two"'], "two");
    expect(await load()).toEqual({ kind: "tile", bytes, etag: '"two"' });
    expect(asked).toEqual(["one", "two"]);
  });

  test("a listed tile its address never has is a failure, not a place without models", async () => {
    const { load, asked } = archiveAndHost("held", ['"one"'], "two");
    await expect(load()).rejects.toMatchObject({ failure: { kind: "http", statusCode: 404 } });
    expect(asked).toEqual(["one", "one"]);
  });
});
