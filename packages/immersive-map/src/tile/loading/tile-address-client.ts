// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * Reads tiles by address, one request each, at a URL template with `{z}`,
 * `{x}` and `{y}` in it (`NetworkSettings.tileURLTemplate`, the hosted
 * models' tiles). A port of the Swift `TileURLClient`. A tile at its address
 * is a file a CDN keeps, with no directory to read before it, and the
 * browser's own HTTP cache keeps it too. It answers and fails as the archive
 * client does, so the loader tells the two apart no more than the retry
 * rules do.
 */

import { type Tile, tileURL } from "../tile.ts";
import { ArchiveFailure, type ArchiveOutcome, inflate } from "./archive-client.ts";

/** Where tiles by address are: structured-cloneable, for a worker. */
export interface TileAddresses {
  readonly template: string;
  /** What a relative template is resolved against: the page's URL, since a worker's own is its script's. */
  readonly base: string;
  /** The deepest zoom there are tiles at. */
  readonly maximumZoom: number;
}

const COMPRESSION_GZIP = 2;

export class TileAddressClient {
  constructor(
    private readonly addresses: TileAddresses,
    private readonly requestHeaders: Readonly<Record<string, string>> = {},
  ) {}

  /** What the console calls the source. */
  get source(): string {
    return this.addresses.template;
  }

  /** None: a tile is told from another upload's by its address. */
  archiveETag(): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }

  maximumZoom(): Promise<number> {
    return Promise.resolve(this.addresses.maximumZoom);
  }

  /** A tile's address. `version` fills `{version}` in, for a template of tiles asked of one version. */
  url(tile: Tile, version = ""): string {
    return new URL(tileURL(this.addresses.template, tile).replaceAll("{version}", encodeURIComponent(version)), this.addresses.base).href;
  }

  /** The bytes of tile z/x/y, decompressed, or the reason there are none. HTTP 204, 404 and 410 are a tile the host does not have. */
  async tileBytes(z: number, x: number, y: number, signal?: AbortSignal, version = ""): Promise<ArchiveOutcome> {
    if (z > this.addresses.maximumZoom) return { kind: "outsideZoomRange" };
    let response: Response;
    let body: Uint8Array<ArrayBuffer>;
    try {
      response = await fetch(this.url({ x, y, z }, version), { headers: { ...this.requestHeaders }, ...(signal ? { signal } : {}) });
      body = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ArchiveFailure({ kind: "network", description: String(error) });
    }
    if (response.status === 204 || response.status === 404 || response.status === 410) return { kind: "missing" };
    if (response.status !== 200) {
      const retryAfter = Number(response.headers.get("Retry-After") ?? Number.NaN);
      throw new ArchiveFailure({ kind: "http", statusCode: response.status, body: new TextDecoder().decode(body), retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined });
    }
    // A host that sends a gzipped tile without saying so: the browser has inflated the ones it was told about.
    if (body[0] !== 0x1f || body[1] !== 0x8b) return { kind: "tile", bytes: body, etag: undefined };
    try {
      return { kind: "tile", bytes: await inflate(body, COMPRESSION_GZIP), etag: undefined };
    } catch (error) {
      throw new ArchiveFailure({ kind: "archiveUnreadable", reason: `tile ${z}/${x}/${y}: ${String(error)}` });
    }
  }
}
