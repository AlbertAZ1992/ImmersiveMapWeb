// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * A model tile read from its address, where the archive's directory lists it
 * (the Swift `ModelTileSource.archiveBytes`): a tile that is not listed costs
 * no request, and one that is comes of the version the directory is of, whose
 * ETag the answer carries.
 */

import { ArchiveFailure, type ArchiveOutcome, type PMTilesArchiveClient } from "../../tile/loading/archive-client.ts";
import type { TileAddressClient } from "../../tile/loading/tile-address-client.ts";
import type { Tile } from "../../tile/tile.ts";

export async function addressedTileBytes(
  archive: Pick<PMTilesArchiveClient, "presence" | "archiveETag" | "forgetIndex">,
  addresses: Pick<TileAddressClient, "tileBytes">,
  tile: Tile,
): Promise<ArchiveOutcome> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const presence = await archive.presence(tile.z, tile.x, tile.y);
    if (presence !== "held") return { kind: presence };
    const etag = await archive.archiveETag();
    const outcome = await addresses.tileBytes(tile.z, tile.x, tile.y, undefined, etag?.replaceAll('"', ""));
    if (outcome.kind === "tile") return { ...outcome, etag };
    if (outcome.kind !== "missing") return outcome;
    // Listed, and not there: published again since the directory was read.
    archive.forgetIndex();
  }
  // Tried again later: a place the directory lists is not one with no models.
  throw new ArchiveFailure({ kind: "http", statusCode: 404, body: "", retryAfter: undefined });
}
