// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { OverviewSettings } from "../../configuration/tile-settings.ts";
import { ImmersiveMapStyleFileAssets } from "../../style-file/assets.ts";
import { bundledOverviewURL } from "./overview-tile-source.ts";

/** The overview's archive as the tile workers read it, and what the prepared tiles know it by. */
export interface ResolvedOverviewSource {
  /** The archive: its absolute URL, or its bytes for an archive a style file carried. */
  readonly archive: string | Blob;
  /** The archive's part of the prepared tiles' identity: empty for the engine's own. */
  readonly revision: string;
}

/**
 * The archive of the overview's settings (`OverviewSettings.source`), the
 * engine's own for an asset no style file read in the page carried, which
 * is logged: the map draws on with the overview it ships.
 */
export function resolvedOverviewSource(overview: OverviewSettings, base: string): ResolvedOverviewSource {
  const source = overview.source;
  switch (source.kind) {
    case "builtIn":
      return { archive: bundledOverviewURL, revision: "" };
    case "url": {
      const url = new URL(source.url, base).href;
      return { archive: url, revision: `u:${url}` };
    }
    case "asset": {
      const blob = ImmersiveMapStyleFileAssets.blob(source.name);
      const revision = ImmersiveMapStyleFileAssets.revision(source.name);
      if (blob === undefined || revision === undefined) {
        console.error(`ImmersiveMap: no style file read in the page carries the asset "${source.name}" the overview names, so the map draws the overview it ships.`);
        return { archive: bundledOverviewURL, revision: "" };
      }
      return { archive: blob, revision: `a:${revision}` };
    }
  }
}
