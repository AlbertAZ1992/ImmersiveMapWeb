// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The Swift `TileGridSettingsTests`.

import { describe, expect, test } from "vitest";
import { ImmersiveMapSettings } from "./immersive-map-settings.ts";
import { planSettingsApplication } from "./settings-application-planner.ts";
import { clampedTileGridZoomRange, tileGridSettings } from "./tile-grid-settings.ts";
import { daySettings } from "../testing/day-settings.ts";

describe("TileGridSettings", () => {
  test("the day's values show every zoom and select by a tap, any number of tiles", () => {
    const grid = daySettings.tileGrid;
    expect(grid).toEqual(daySettings.data.tileGrid);
    expect(grid.zoomRange).toEqual([0, 24]);
    expect([grid.selectionGesture, grid.selectionMode, grid.selectionLimit, grid.selectableBounds]).toEqual(["tap", "multiple", null, null]);
  });

  test("a value set never resets the others, and each is held to what it can be", () => {
    const settings = daySettings.tileGridSettings({ zoomRange: [12, 15], lineWidthPoints: 2 }).tileGridSettings({ labelMaximumWidthShare: 3, minimumTileScreenPoints: -5, maximumDrawnTiles: -1 });
    expect(settings.tileGrid.zoomRange).toEqual([12, 15]);
    expect(settings.tileGrid.lineWidthPoints).toBe(2);
    expect(settings.tileGrid.labelMaximumWidthShare).toBe(1);
    expect(settings.tileGrid.minimumTileScreenPoints).toBe(1);
    expect(settings.tileGrid.maximumDrawnTiles).toBe(0);
    expect(settings.tileGrid.labelFormat).toBe("zxy");
  });

  test("a zoom range is held to the zooms a tile is named at", () => {
    expect(clampedTileGridZoomRange([-3, 40])).toEqual([0, 24]);
    expect(clampedTileGridZoomRange([9, 4])).toEqual([9, 9]);
    expect(tileGridSettings({ zoomRange: [15.9, 15.2] }, daySettings.data.tileGrid).zoomRange).toEqual([15, 15]);
  });

  test("the limit and the area are set as given, null included", () => {
    const city = { southWest: { latitude: 55, longitude: 37 }, northEast: { latitude: 56, longitude: 38 } };
    const limited = daySettings.tileGridSelection({ limit: 20, selectableBounds: city });
    expect(limited.tileGrid.selectionLimit).toBe(20);
    expect(limited.tileGrid.selectableBounds).toEqual(city);
    // Another setting leaves them be.
    expect(limited.tileGridSettings({ lineWidthPoints: 3 }).tileGrid.selectionLimit).toBe(20);
    const free = limited.tileGridSelection({ limit: null, selectableBounds: null });
    expect([free.tileGrid.selectionLimit, free.tileGrid.selectableBounds]).toEqual([null, null]);
    expect(daySettings.tileGridSelection({ limit: -4, selectableBounds: null }).tileGrid.selectionLimit).toBe(0);
  });

  test("the grid's settings and the tap's apply live", () => {
    const next = daySettings.tileGridSettings({ zoomRange: [15, 15] });
    const plan = planSettingsApplication(daySettings, next);
    expect([...plan.changedDomains]).toEqual(["tileGrid"]);
    expect(plan.requiresRendererRecreation).toBe(false);
    const taps = planSettingsApplication(daySettings, daySettings.doubleTapZoom(false).tapMovementTolerance(8));
    expect([...taps.changedDomains]).toEqual(["camera"]);
    expect(taps.requiresRendererRecreation).toBe(false);
  });

  test("the grid's settings come back from their JSON", () => {
    const written = daySettings.tileGridSettings({ selectionGesture: "doubleTap" });
    expect(ImmersiveMapSettings.from(JSON.parse(JSON.stringify(written))).tileGrid.selectionGesture).toBe("doubleTap");
  });
});
