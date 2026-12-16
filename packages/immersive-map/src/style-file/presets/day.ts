// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { dayStyleFileBase64 } from "./day-bytes.ts";

/**
 * The map of a day, one of the two style files the engine ships: the light
 * map under a blue sky, the hosted tiles and models, the globe at low zoom.
 * It is a style file like any other, whole, the same one in every engine
 * (ImmersiveMapCore's `presets/day.imstyle`), and a map is made of it:
 *
 * ```ts
 * const map = await ImmersiveMap.create({ container, settings: dayStyleFile });
 * ```
 *
 * For a map of your own, change the settings after it with the modifiers
 * (`ImmersiveMapSettings.fromStyleFile(dayStyleFile).shadows({ strength: 0.6 })`),
 * or make the file in the studio.
 */
export const dayStyleFile: Uint8Array = Uint8Array.from(atob(dayStyleFileBase64), (c) => c.charCodeAt(0));
