// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { StyleFileAsset } from "./codec.ts";

/** An asset the page has read, with the revision of its bytes. */
interface StoredAsset {
  readonly blob: Blob;
  readonly revision: string;
}

const stored = new Map<string, StoredAsset>();

/** A hash of the bytes, two 32-bit FNV-1a lanes, fast enough for an archive of megabytes. */
function bytesRevision(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ bytes.length;
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index]!;
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul(b ^ byte, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/**
 * The files style files carry (`StyleFileAsset`), as the maps of the page
 * read them: a setting names an asset by its name in the file (the
 * overview's archive, `ImmersiveMapOverviewSource`), and a map finds its
 * bytes here. Reading a style file (`ImmersiveMapSettings.fromStyleFile`,
 * `settings.styleFile`, `readStyleFile`) stores its assets, so an app does
 * nothing more. A studio that changes an asset stores it again by its name.
 * A name holds the last bytes stored under it, and the prepared tiles know
 * an asset by the hash of its bytes, so new bytes under a name prepare the
 * tiles again.
 */
export const ImmersiveMapStyleFileAssets = Object.freeze({
  /** Stores assets under their names, each in place of the one stored under its name before. */
  store(assets: readonly StyleFileAsset[]): void {
    for (const asset of assets) {
      const data = asset.data;
      stored.set(asset.name, { blob: new Blob([data.slice()], { type: asset.mediaType }), revision: bytesRevision(data) });
    }
  },

  /** The bytes stored under a name, `undefined` for a name no style file read in the page carried. */
  blob(name: string): Blob | undefined {
    return stored.get(name)?.blob;
  },

  /** The hash of the bytes stored under a name, `undefined` for a name with none. */
  revision(name: string): string | undefined {
    return stored.get(name)?.revision;
  },
});
