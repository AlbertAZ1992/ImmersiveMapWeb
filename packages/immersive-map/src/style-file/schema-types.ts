// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The shape of the .imstyle schema's table, which crates/core-sync writes
// from ImmersiveMapCore (map_style_file::schema_json) into schema.ts.

/** A field's type on the wire: a map is one of strings by strings. */
export type StyleFileFieldType = "double" | "bool" | "string" | "uint32" | "bytes" | "enum" | "message" | "map";

/**
 * How soon a changed setting shows on an open map, the standard's promise
 * to an editor: `frame`, the next frame draws by it; `tiles`, the tiles on
 * screen stay and are prepared again behind them; `renderer`, the map's GPU
 * side is built again. An engine may apply a setting sooner, never later.
 */
export type StyleFileApplyClass = "frame" | "tiles" | "renderer";

/** A field of a message in the schema. */
export interface StyleFileSchemaField {
  /** The field's number, the value's for a nullable setting. */
  readonly number: number;
  /** Its protobuf name (snake case). */
  readonly name: string;
  /** The engine's name of the setting (`tileArchiveURL`). */
  readonly key: string;
  readonly type: StyleFileFieldType;
  /** The message or enum of a field of one, by its short name. */
  readonly ref?: string;
  readonly repeated?: boolean;
  /** The values a number may take, `null` for an open bound; for a curve, its values'. */
  readonly range?: readonly [number | null, number | null];
  /** A setting that may be null: the number of its null. */
  readonly nullNumber?: number;
  /** In a union: the engine's `kind` of this variant. */
  readonly variant?: string;
  /** How soon a change of the setting shows, where the field states it: it holds for everything under the field (`styleFileApplyClass`). */
  readonly apply?: StyleFileApplyClass;
  /** The string names a file carried in the style file (`StyleFileAsset.name`). */
  readonly asset?: boolean;
}

/** A message of the schema. */
export interface StyleFileSchemaMessage {
  /** A union of the engine's `kind`: its fields are its variants. */
  readonly union?: boolean;
  readonly fields: readonly StyleFileSchemaField[];
}

/** An enum of the schema: its values as `[number, literal]`, the literals numbers' text where `numeric`. */
export interface StyleFileSchemaEnum {
  readonly numeric: boolean;
  readonly values: readonly (readonly [number, string])[];
}

/** The .imstyle schema: every message and enum by its short name. */
export interface StyleFileSchema {
  readonly package: string;
  /** The layout of the file this schema describes, `StyleFile.format_version`. */
  readonly formatVersion: number;
  readonly messages: Readonly<Record<string, StyleFileSchemaMessage>>;
  readonly enums: Readonly<Record<string, StyleFileSchemaEnum>>;
}

/** The comments of the schema: a message's, its fields' by key, an enum's. */
export interface StyleFileSchemaDocs {
  readonly messages: Readonly<Record<string, { readonly doc?: string; readonly fields?: Readonly<Record<string, string>> }>>;
  readonly enums: Readonly<Record<string, string>>;
}
