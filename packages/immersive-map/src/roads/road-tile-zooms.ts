// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { PyramidZooms } from "../tile/placement/pyramid-coverage.ts";

/**
 * The zooms there are road tiles at, a pyramid over the same ground as the
 * model tiles': a road is in every zoom, lighter in the coarser ones, and
 * ground the map shows at a zoom shows the road tile of that zoom. A camera
 * closer than the deepest zoom sees the deepest zoom's tiles, and one
 * farther than the coarsest sees the map's own flat roads.
 */
export const roadTileZooms: PyramidZooms = Object.freeze({ coarsest: 14, deepest: 16 });
