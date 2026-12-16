// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { styleFileSchema } from "./schema.ts";
import type { StyleFileApplyClass, StyleFileSchemaMessage } from "./schema-types.ts";

const cost: Readonly<Record<StyleFileApplyClass, number>> = { frame: 0, tiles: 1, renderer: 2 };

/** Whether `a` costs more to apply than `b`. */
export function applyClassCostsMore(a: StyleFileApplyClass, b: StyleFileApplyClass): boolean {
  return cost[a] > cost[b];
}

/**
 * How soon a change of the setting at the path shows on an open map, as
 * the schema promises it: the class of the nearest field on the way from
 * the settings' root that states one, `frame` under none. The path is of
 * the engine's names (`["labels", "language", "code"]`) and may run past
 * the schema's fields, into a curve's stops. For an editor: a `frame`
 * setting is a slider, a `tiles` setting redraws the map tile by tile.
 */
export function styleFileApplyClass(path: readonly string[]): StyleFileApplyClass {
  let result: StyleFileApplyClass = "frame";
  let message: StyleFileSchemaMessage | undefined = styleFileSchema.messages["Settings"];
  for (const key of path) {
    const field = message?.fields.find((f) => f.key === key);
    if (field === undefined) break;
    result = field.apply ?? result;
    message = field.type === "message" && field.ref !== undefined ? styleFileSchema.messages[field.ref] : undefined;
    // A union's variant is under the union's own key: its fields are the variant's.
    if (message?.union === true) message = undefined;
  }
  return result;
}
