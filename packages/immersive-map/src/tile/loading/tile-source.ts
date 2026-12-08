// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The map's tile source as the settings name it: a PMTiles archive, when
 * there is one, or tiles by address (the Swift `ImmersiveMapTileSource`).
 */

import type { NetworkSettings } from "../../configuration/tile-settings.ts";
import type { TileArchiveDepths } from "./archive-depths.ts";
import type { TileAddresses } from "./tile-address-client.ts";

/** What the tile workers read, every URL good in a worker, which resolves a relative one against its own script. */
export function workerTileSource(network: NetworkSettings, page: string): string | TileAddresses {
  if (network.tileArchiveURL !== null) return new URL(network.tileArchiveURL, page).href;
  return { template: network.tileURLTemplate, base: page, maximumZoom: network.tileURLMaximumZoom };
}

/** What tells the source from another: the archive's absolute URL, or the template's. */
export function tileSourceRevision(network: NetworkSettings, page: string): string {
  return new URL(network.tileArchiveURL ?? network.tileURLTemplate, page).href;
}

/** The source's depth: an archive's as last read from its header, null while it never was, or the one the addresses were given with. */
export function tileSourceDepth(network: NetworkSettings, page: string, depths: TileArchiveDepths): number | null {
  return network.tileArchiveURL === null ? network.tileURLMaximumZoom : depths.maximumZoom(tileSourceRevision(network, page));
}
