// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import type { ImmersiveMapSettingsApplicationPlan } from "../configuration/settings-application-planner.ts";

/**
 * How the map applies a settings change, the web host's reading of the
 * planner's plan (`planSettingsApplication`), the Swift
 * `ImmersiveMapHostRuntime.applySettings`:
 * - `none`: nothing changed;
 * - `live`: the running map takes the settings in place on its next frame;
 * - `tiles`: the tile workers and every tile are built again under the new
 *   settings, the GPU and everything else kept (the path the archive's depth
 *   takes, `TileArchiveDepths`);
 * - `renderer`: the map's GPU side is built again, as the Swift host
 *   recreates its renderer.
 */
export type ImmersiveMapSettingsRebuild = "none" | "live" | "tiles" | "renderer";

/**
 * The rebuild a plan takes on the web map, by its actions: the renderer
 * when the plan recreates it, the tiles when it prepares them again or
 * throws a cache away (new tile workers and a new loader, the tiles on
 * screen kept as stale stand-ins until theirs land), and the live path for
 * the rest, which the frames read or the map takes in place
 * (`ImmersiveMapRenderer.applyLiveSettings`). Each setting's class is the
 * style file schema's promise (`styleFileApplyClass`), which
 * `apply-class.test.ts` holds this to.
 */
export function resolveSettingsRebuild(previous: ImmersiveMapSettings, next: ImmersiveMapSettings, plan: ImmersiveMapSettingsApplicationPlan): ImmersiveMapSettingsRebuild {
  if (previous.equals(next)) return "none";
  if (plan.requiresRendererRecreation) return "renderer";
  if (plan.actions.has("rebuildPreparedData") || plan.actions.has("invalidateCaches")) return "tiles";
  return "live";
}
