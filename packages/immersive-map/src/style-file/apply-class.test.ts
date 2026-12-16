// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/// <reference types="node" />
// Node's fs reads the core's day settings: the package's own types are the browser's.

// Ported from `StyleFileApplyClassTests`.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import type { ImmersiveMapSettingsData } from "../configuration/immersive-map-settings.ts";
import { planSettingsApplication } from "../configuration/settings-application-planner.ts";
import { stylesPrepareAlike } from "../tile/palette/tile-palette.ts";
import { resolveSettingsRebuild } from "../ui/immersive-map-settings-rebuild.ts";
import { applyClassCostsMore, styleFileApplyClass } from "./apply-class.ts";
import type { StyleFileSettings } from "./codec.ts";
import type { StyleFileApplyClass } from "./schema-types.ts";
import { daySettings } from "../testing/day-settings.ts";

// Every setting of the day's file, which core-sync copies here.
const day = JSON.parse(readFileSync(new URL("./testdata/day.json", import.meta.url), "utf8")) as StyleFileSettings;

/** Values to change a leaf to, the first one the settings take is the probe. */
function candidates(value: unknown): unknown[] {
  if (typeof value === "boolean") return [!value];
  if (typeof value === "number") return [value + 1, value - 1, value * 0.5, value + 0.01, value * 2];
  if (Array.isArray(value) && typeof value[0] === "number") return [[value[0] > 0.5 ? value[0] - 0.25 : value[0] + 0.25, ...value.slice(1)]];
  return [];
}

/** How the web map applies a change of the day's settings to `next`, in the schema's classes. */
function appliedClass(next: ImmersiveMapSettings): StyleFileApplyClass | undefined {
  const base = daySettings;
  const rebuild = resolveSettingsRebuild(base, next, planSettingsApplication(base, next, stylesPrepareAlike));
  return rebuild === "none" ? undefined : rebuild === "live" ? "frame" : rebuild;
}

function settingsWith(path: readonly string[], value: unknown): ImmersiveMapSettings | undefined {
  const data = structuredClone(daySettings.data) as unknown as Record<string, unknown>;
  let at = data;
  for (const key of path.slice(0, -1)) at = at[key] as Record<string, unknown>;
  at[path[path.length - 1]!] = value;
  try {
    const next = new ImmersiveMapSettings(data as unknown as ImmersiveMapSettingsData);
    return next.equals(daySettings) ? undefined : next;
  } catch {
    return undefined;
  }
}

describe("how soon a changed setting shows", () => {
  /**
   * Every setting of the standard, changed alone on the day's file, applies
   * no later than the schema promises (its `apply` class, `frame`,
   * `tiles` or `renderer`), which an editor shows its user. A setting this
   * fails for is made to apply sooner, or its class settled in the core's
   * schema.
   */
  it("is no later than the schema promises", () => {
    const late: string[] = [];
    let probed = 0;
    const walk = (path: string[], value: unknown): void => {
      if (value !== null && typeof value === "object" && !Array.isArray(value) && !("kind" in value)) {
        for (const [key, child] of Object.entries(value)) walk([...path, key], child);
        return;
      }
      for (const candidate of candidates(value)) {
        const next = settingsWith(path, candidate);
        if (next === undefined) continue;
        const applied = appliedClass(next);
        if (applied === undefined) break;
        probed += 1;
        const promised = styleFileApplyClass(path);
        if (applyClassCostsMore(applied, promised)) late.push(`${path.join(".")}: ${applied}, promised ${promised}`);
        break;
      }
    };
    walk([], day);
    expect(probed, "the probes reach the settings").toBeGreaterThan(400);
    expect(late).toEqual([]);
  });

  it("is the tiles' for another overview archive", () => {
    const next = settingsWith(["tiles", "overview", "source"], { kind: "url", url: "https://example.com/overview.pmtiles" })!;
    expect(styleFileApplyClass(["tiles", "overview", "source"])).toBe("tiles");
    expect(appliedClass(next)).toBe("tiles");
  });
});
