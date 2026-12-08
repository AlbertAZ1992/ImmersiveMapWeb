// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The archives' indexes as the map's tile workers share them: each worker
 * has its own `PMTilesArchiveClient`, and every one of them needs the header
 * and the leaf directories of the tiles it is given. Read through this cache
 * on the main thread (`WorkerTilePipeline`), a range of an index is one
 * request, however many workers ask and whenever they do, and the header is
 * on its way before the first worker has started.
 *
 * What is kept is the ranges as the server sent them, a few hundred
 * kilobytes: the workers keep the directories they decoded themselves, so a
 * range is asked for again only by another worker.
 */

import { type ArchiveRange, fetchArchiveRange, INITIAL_FETCH_BYTES } from "./archive-client.ts";

interface Entry {
  readonly source: string;
  readonly range: Promise<ArchiveRange>;
  /** The ETag the range was answered under, once it is. */
  etag: string | undefined;
  settled: boolean;
}

export type ArchiveRangeFetch = (
  source: string,
  requestHeaders: Readonly<Record<string, string>>,
  offset: number,
  length: number,
  expectedETag: string | undefined,
  signal: AbortSignal | undefined,
  allowShort: boolean,
) => Promise<ArchiveRange>;

export class ArchiveDirectoryCache {
  /** By source, offset and length, the least recently read first. */
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly capacity = 48,
    private readonly fetchRange: ArchiveRangeFetch = fetchArchiveRange,
  ) {}

  /** Asks for the archive's header and root directory, which every client reads first. */
  warm(source: string, requestHeaders: Readonly<Record<string, string>>): void {
    this.read(source, requestHeaders, 0, INITIAL_FETCH_BYTES, undefined, true).catch(() => undefined);
  }

  /**
   * The range, read once: askers of a range on its way share its request.
   * A request that fails is not kept, so the next asker tries again.
   */
  read(source: string, requestHeaders: Readonly<Record<string, string>>, offset: number, length: number, expectedETag: string | undefined, allowShort: boolean): Promise<ArchiveRange> {
    const key = `${source}\n${offset}\n${length}`;
    const kept = this.entries.get(key);
    if (kept !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, kept);
      return kept.range;
    }
    const range = this.fetchRange(source, requestHeaders, offset, length, expectedETag, undefined, allowShort);
    const entry: Entry = { source, range, etag: undefined, settled: false };
    this.entries.set(key, entry);
    range.then(
      (answered) => {
        entry.etag = answered.etag;
        entry.settled = true;
      },
      () => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
      },
    );
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.capacity) break;
      this.entries.delete(oldest);
    }
    return range;
  }

  /**
   * A client found the archive replaced: the ranges answered under
   * `staleETag` are of the older upload and are read again. Every range of
   * the source goes when the client knew no ETag. A client still on the older
   * index learns of the newer one from the ETag of what it reads next.
   */
  reset(source: string, staleETag: string | undefined): void {
    for (const [key, entry] of this.entries) {
      if (entry.source === source && entry.settled && (staleETag === undefined || entry.etag === staleETag)) this.entries.delete(key);
    }
  }
}
