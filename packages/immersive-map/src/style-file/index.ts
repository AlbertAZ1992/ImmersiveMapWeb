// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The .imstyle file: the map's settings in one file, protobuf by the schema
// in ImmersiveMapCore (crates/map-style-file). Made in the studio
// (immersivemap.dev/studio/), taken by an engine whole:
//
//   const settings = ImmersiveMapSettings.fromStyleFile(new Uint8Array(await response.arrayBuffer()));
//
// It holds the settings that differ from the defaults, so a setting it does
// not hold is the default of the engine that reads it.

import { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import type { ImmersiveMapSettingsData } from "../configuration/immersive-map-settings.ts";
import { immersiveMapVersion } from "../version.ts";
import { decodeStyleFile, diffSettingsData, encodeStyleFile, mergeSettingsData } from "./codec.ts";
import type { StyleFileAsset, StyleFilePatch } from "./codec.ts";

export {
  StyleFileError,
  checkStyleFilePatch,
  decodeStyleFile,
  diffSettingsData,
  encodeStyleFile,
  mergeSettingsData,
  styleFileFormatVersion,
  styleFileMagic,
} from "./codec.ts";
export type { StyleFileAsset, StyleFileContents, StyleFilePatch, StyleFileProblem } from "./codec.ts";
export { styleFileSchema } from "./schema.ts";
// The comments of every setting, for an editor: a bundler leaves them out of a map that does not import them.
export { styleFileSchemaDocs } from "./schema-docs.ts";
export type {
  StyleFileFieldType,
  StyleFileSchema,
  StyleFileSchemaDocs,
  StyleFileSchemaEnum,
  StyleFileSchemaField,
  StyleFileSchemaMessage,
} from "./schema-types.ts";

/** A style file read: its settings over the base, and what else it holds. */
export interface ImmersiveMapStyleFile {
  readonly settings: ImmersiveMapSettings;
  /** The settings that differ from the base, as the file holds them. */
  readonly patch: StyleFilePatch;
  /** The engine that wrote the file (`"0.5.0"`). */
  readonly engineVersion: string;
  readonly assets: readonly StyleFileAsset[];
}

/**
 * Reads a style file: its settings laid over `base`, the defaults unless
 * given. Throws a `StyleFileError` for bytes that are not a style file, a
 * later layout, or values out of their range, each problem with its path.
 */
export function readStyleFile(bytes: Uint8Array | ArrayBuffer, base: ImmersiveMapSettings = ImmersiveMapSettings.default): ImmersiveMapStyleFile {
  const contents = decodeStyleFile(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const data = mergeSettingsData<ImmersiveMapSettingsData>(base.data, contents.patch);
  return { settings: new ImmersiveMapSettings(data), patch: contents.patch, engineVersion: contents.engineVersion, assets: contents.assets };
}

/**
 * Writes a style file of the settings: those that differ from `base`, the
 * defaults unless given, with the assets given. Throws a `StyleFileError`
 * for a value out of its range.
 */
export function writeStyleFile(
  settings: ImmersiveMapSettings,
  options: { readonly base?: ImmersiveMapSettings | undefined; readonly assets?: readonly StyleFileAsset[] | undefined } = {},
): Uint8Array {
  const base = options.base ?? ImmersiveMapSettings.default;
  return encodeStyleFile({ engineVersion: immersiveMapVersion, patch: diffSettingsData(base.data, settings.data), assets: options.assets ?? [] });
}
