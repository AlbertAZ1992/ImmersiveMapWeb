// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The .imstyle file read and written by its schema (ImmersiveMapCore's
// crates/map-style-file, whose table crates/core-sync writes into
// schema.ts), the way the core's Rust reads and writes it: the same bytes,
// the same check, the same problems at the same paths.
//
// The settings travel as a patch in the engine's shape: the groups and the
// values of ImmersiveMapSettingsData that differ from the defaults, a colour
// `[r, g, b]`, a curve `{ "15": 0.2 }`, a union `{ kind, … }`, a null where a
// setting is null. `diffSettingsData` makes one of two settings,
// `mergeSettingsData` lays one over settings.

import { deepEqual } from "../configuration/deep.ts";
import { styleFileSchema } from "./schema.ts";
import type { StyleFileSchemaField, StyleFileSchemaMessage } from "./schema-types.ts";
import { WireError, WireReader, WireType, WireWriter } from "./wire.ts";

/** The four bytes an .imstyle file starts with: `IMST`. */
export const styleFileMagic: readonly number[] = Object.freeze([0x49, 0x4d, 0x53, 0x54]);

/** The layout of the file this engine reads and writes. */
export const styleFileFormatVersion: number = styleFileSchema.formatVersion;

/** Settings in the engine's shape, those of a group that differ from another's. */
export type StyleFilePatch = { readonly [key: string]: unknown };

/** A value a file may not hold, at its path in the settings (`scene.groundFog.maximumOpacity[zoom 10]`). */
export interface StyleFileProblem {
  readonly path: string;
  readonly message: string;
}

/** A file that could not be read or written: not a style file, damaged, of a later layout, or holding values out of their range. */
export class StyleFileError extends Error {
  /** The values out of their range, by path; empty for a file that is not one, or is damaged. */
  readonly problems: readonly StyleFileProblem[];

  constructor(message: string, problems: readonly StyleFileProblem[] = []) {
    super(problems.length === 0 ? message : `${message}:\n${problems.map((p) => `  ${p.path}: ${p.message}`).join("\n")}`);
    this.name = "StyleFileError";
    this.problems = problems;
  }
}

/** A file carried in a style file. */
export interface StyleFileAsset {
  /** The name the settings refer to it by, unique in the file. */
  readonly name: string;
  /** Its media type (`image/png`). */
  readonly mediaType: string;
  readonly data: Uint8Array;
}

/** What a style file holds. */
export interface StyleFileContents {
  /** The engine that wrote it (`"0.5.0"`), for the record. */
  readonly engineVersion: string;
  /** The settings that differ from the defaults. */
  readonly patch: StyleFilePatch;
  readonly assets: readonly StyleFileAsset[];
}

// ---- the schema ----

type Shape = "tuple" | "numberRecord" | "stringRecord" | "list" | "union" | "group";

interface PreparedMessage {
  readonly name: string;
  readonly shape: Shape;
  /** Its fields by number, a nullable setting under both its numbers. */
  readonly byNumber: ReadonlyMap<number, StyleFileSchemaField>;
  /** Its fields in the order of their numbers. */
  readonly fields: readonly StyleFileSchemaField[];
  readonly byKey: ReadonlyMap<string, StyleFileSchemaField>;
}

const prepared = new Map<string, PreparedMessage>();

function shapeOf(name: string, message: StyleFileSchemaMessage): Shape {
  if (name === "Rgb" || name === "Rgba" || name === "Vector3" || name === "Pair") return "tuple";
  if (name === "ZoomCurve" || name === "NumberMap") return "numberRecord";
  if (name === "StringMap") return "stringRecord";
  if (message.union) return "union";
  if (name.endsWith("List") && message.fields.some((f) => f.key === "items" && f.repeated)) return "list";
  return "group";
}

function messageOf(name: string): PreparedMessage {
  const cached = prepared.get(name);
  if (cached) return cached;
  const message = styleFileSchema.messages[name];
  if (!message) throw new Error(`the .imstyle schema has no message ${name}`);
  const fields = [...message.fields].sort((a, b) => a.number - b.number);
  const byNumber = new Map<number, StyleFileSchemaField>();
  for (const field of fields) {
    byNumber.set(field.number, field);
    if (field.nullNumber !== undefined) byNumber.set(field.nullNumber, field);
  }
  const out: PreparedMessage = { name, shape: shapeOf(name, message), byNumber, fields, byKey: new Map(fields.map((f) => [f.key, f])) };
  prepared.set(name, out);
  return out;
}

/** A field's message, which the schema names for every field of a message type. */
function refOf(field: StyleFileSchemaField): string {
  if (field.ref === undefined) throw new Error(`the .imstyle schema's field ${field.name} names no type`);
  return field.ref;
}

function enumOf(field: StyleFileSchemaField) {
  const e = styleFileSchema.enums[refOf(field)];
  if (!e) throw new Error(`the .imstyle schema has no enum ${field.ref}`);
  return e;
}

/** A number as the engine writes a stop's zoom, and the core its key (`"15"`, `"15.5"`). */
function numberKey(value: number): string {
  return String(value);
}

const join = (path: string, key: string) => (path === "" ? key : `${path}.${key}`);

// ---- reading ----

type Raw = Map<number, unknown[]>;

/** A nullable setting's null as read: kept under the value's number, so that the one read last wins, as of any oneof. */
const readNull = Symbol("null");

/** The fields of a message's bytes by number, each value as the schema reads it, a repeated field's in order. */
function readRaw(message: PreparedMessage, bytes: Uint8Array): Raw {
  const reader = new WireReader(bytes);
  const raw: Raw = new Map();
  const push = (number: number, value: unknown) => {
    const list = raw.get(number);
    if (list) list.push(value);
    else raw.set(number, [value]);
  };
  while (!reader.atEnd) {
    const { number, wireType } = reader.tag();
    const field = message.byNumber.get(number);
    if (!field) {
      reader.skip(wireType);
      continue;
    }
    if (number === field.nullNumber) {
      if (wireType !== WireType.Varint) throw new WireError(`${message.name}.${field.name}: not a null`);
      reader.varint();
      push(field.number, readNull);
      continue;
    }
    switch (field.type) {
      case "double":
        if (wireType === WireType.LengthDelimited) {
          const packed = new WireReader(reader.delimited());
          while (!packed.atEnd) push(number, packed.double());
        } else if (wireType === WireType.Fixed64) {
          push(number, reader.double());
        } else {
          throw new WireError(`${message.name}.${field.name}: not a double`);
        }
        break;
      case "bool":
      case "enum":
      case "uint32":
        if (wireType !== WireType.Varint) throw new WireError(`${message.name}.${field.name}: not a varint`);
        push(number, field.type === "bool" ? reader.varint() !== 0 : reader.varint());
        break;
      case "string":
        if (wireType !== WireType.LengthDelimited) throw new WireError(`${message.name}.${field.name}: not a string`);
        push(number, reader.string());
        break;
      case "bytes":
      case "message":
      case "map":
        if (wireType !== WireType.LengthDelimited) throw new WireError(`${message.name}.${field.name}: not a message`);
        push(number, reader.delimited());
        break;
    }
  }
  return raw;
}

/** The last value of a field that is not repeated, as protobuf takes it. */
function last(raw: Raw, number: number): unknown {
  const list = raw.get(number);
  return list ? list[list.length - 1] : undefined;
}

function readScalar(field: StyleFileSchemaField, value: unknown, path: string, problems: StyleFileProblem[]): unknown {
  switch (field.type) {
    case "enum": {
      const e = enumOf(field);
      const entry = e.values.find(([number]) => number === value);
      if (!entry) {
        problems.push({ path, message: `${String(value)} is not one of ${field.ref}'s values` });
        return undefined;
      }
      return e.numeric ? Number(entry[1]) : entry[1];
    }
    case "message":
      return readMessage(messageOf(refOf(field)), value as Uint8Array, path, problems);
    case "map":
      return readStringMap(value as Uint8Array[]);
    default:
      return value;
  }
}

function readStringMap(entries: readonly Uint8Array[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const bytes of entries) {
    const reader = new WireReader(bytes);
    let key = "";
    let value = "";
    while (!reader.atEnd) {
      const { number, wireType } = reader.tag();
      if (number === 1 && wireType === WireType.LengthDelimited) key = reader.string();
      else if (number === 2 && wireType === WireType.LengthDelimited) value = reader.string();
      else reader.skip(wireType);
    }
    out[key] = value;
  }
  return out;
}

function readMessage(message: PreparedMessage, bytes: Uint8Array, path: string, problems: StyleFileProblem[]): unknown {
  const raw = readRaw(message, bytes);
  switch (message.shape) {
    case "tuple":
      return message.fields.map((f) => (last(raw, f.number) as number | undefined) ?? 0);
    case "numberRecord": {
      const records = message.fields[0]!;
      const entry = messageOf(refOf(records));
      const [keyField, valueField] = entry.fields;
      const out: Record<string, number> = {};
      const curve = message.name === "ZoomCurve";
      for (const item of (raw.get(records.number) ?? []) as Uint8Array[]) {
        const stop = readRaw(entry, item);
        const key = (last(stop, keyField!.number) as number | undefined) ?? 0;
        const value = (last(stop, valueField!.number) as number | undefined) ?? 0;
        const name = numberKey(key);
        if (Object.hasOwn(out, name)) problems.push({ path: curve ? `${path}[zoom ${name}]` : `${path}[${name}]`, message: "a second stop at this zoom" });
        out[name] = value;
      }
      return out;
    }
    case "stringRecord":
      return readStringMap((raw.get(message.fields[0]!.number) ?? []) as Uint8Array[]);
    case "list": {
      const items = message.byKey.get("items")!;
      return (raw.get(items.number) ?? []).map((value, index) => readScalar(items, value, `${path}[${index}]`, problems));
    }
    case "union": {
      // The variant the bytes name last, as for any oneof.
      let chosen: StyleFileSchemaField | undefined;
      let chosenBytes: Uint8Array | undefined;
      const reader = new WireReader(bytes);
      while (!reader.atEnd) {
        const { number, wireType } = reader.tag();
        const field = message.byNumber.get(number);
        if (field && wireType === WireType.LengthDelimited) {
          chosen = field;
          chosenBytes = reader.delimited();
        } else {
          reader.skip(wireType);
        }
      }
      if (!chosen || !chosenBytes) return {};
      const variant = readMessage(messageOf(refOf(chosen)), chosenBytes, path, problems) as Record<string, unknown>;
      return { kind: chosen.variant, ...variant };
    }
    case "group": {
      const out: Record<string, unknown> = {};
      for (const field of message.fields) {
        const here = join(path, field.key);
        if (field.nullNumber !== undefined) {
          if (!raw.has(field.number)) continue;
          const v = last(raw, field.number);
          out[field.key] = v === readNull ? null : readScalar(field, v, here, problems);
          continue;
        }
        if (!raw.has(field.number)) continue;
        if (field.repeated) {
          out[field.key] = raw.get(field.number)!.map((v, i) => readScalar(field, v, `${here}[${i}]`, problems));
        } else if (field.type === "map") {
          out[field.key] = readStringMap(raw.get(field.number) as Uint8Array[]);
        } else {
          const value = readScalar(field, last(raw, field.number), here, problems);
          if (value !== undefined) out[field.key] = value;
        }
      }
      return out;
    }
  }
}

/**
 * Reads a style file and checks it: the settings in it as a patch in the
 * engine's shape. Throws a `StyleFileError` for bytes that are not a style
 * file, a later layout, or values out of their range.
 */
export function decodeStyleFile(bytes: Uint8Array): StyleFileContents {
  if (bytes.length < 4 || styleFileMagic.some((byte, index) => bytes[index] !== byte)) {
    throw new StyleFileError("not an .imstyle file: it does not start with IMST");
  }
  const body = bytes.subarray(4);
  const file = messageOf("StyleFile");
  let raw: Raw;
  try {
    raw = readRaw(file, body);
  } catch (error) {
    if (error instanceof WireError) throw new StyleFileError(`the .imstyle file is damaged: ${error.message}`);
    throw error;
  }
  const field = (key: string) => file.byKey.get(key)!;
  const formatVersion = (last(raw, field("formatVersion").number) as number | undefined) ?? 0;
  if (formatVersion !== styleFileFormatVersion) {
    throw new StyleFileError(`the .imstyle file is of format ${formatVersion}, this reader knows ${styleFileFormatVersion}`);
  }
  const problems: StyleFileProblem[] = [];
  let patch: StyleFilePatch;
  let assets: StyleFileAsset[];
  try {
    const settingsBytes = last(raw, field("settings").number) as Uint8Array | undefined;
    patch = settingsBytes ? (readMessage(messageOf("Settings"), settingsBytes, "", problems) as StyleFilePatch) : {};
    const asset = messageOf(refOf(field("assets")));
    assets = ((raw.get(field("assets").number) ?? []) as Uint8Array[]).map((item) => {
      const a = readRaw(asset, item);
      const get = (key: string) => last(a, asset.byKey.get(key)!.number);
      return { name: (get("name") as string | undefined) ?? "", mediaType: (get("mediaType") as string | undefined) ?? "", data: (get("data") as Uint8Array | undefined)?.slice() ?? new Uint8Array() };
    });
  } catch (error) {
    if (error instanceof WireError) throw new StyleFileError(`the .imstyle file is damaged: ${error.message}`);
    throw error;
  }
  problems.push(...checkStyleFilePatch(patch), ...checkAssets(assets));
  if (problems.length > 0) throw new StyleFileError("the .imstyle file holds values out of their range", problems);
  return { engineVersion: (last(raw, field("engineVersion").number) as string | undefined) ?? "", patch, assets };
}

// ---- writing ----

function writeScalar(writer: WireWriter, field: StyleFileSchemaField, value: unknown, path: string): void {
  switch (field.type) {
    case "double":
      writer.double(field.number, value as number);
      return;
    case "bool":
      writer.varint(field.number, value ? 1 : 0);
      return;
    case "uint32":
      writer.varint(field.number, value as number);
      return;
    case "string":
      writer.string(field.number, value as string);
      return;
    case "bytes":
      writer.bytes(field.number, value as Uint8Array);
      return;
    case "enum": {
      const e = enumOf(field);
      const literal = e.numeric ? numberKey(value as number) : (value as string);
      const entry = e.values.find(([, l]) => l === literal);
      if (!entry) throw new StyleFileError("the settings cannot be written", [{ path, message: `${JSON.stringify(literal)} is not one of the values` }]);
      writer.varint(field.number, entry[0]);
      return;
    }
    case "message":
      writer.bytes(field.number, writeMessage(messageOf(refOf(field)), value, path));
      return;
    case "map":
      writeStringMap(writer, field.number, value as Record<string, string>);
      return;
  }
}

function writeStringMap(writer: WireWriter, number: number, map: Readonly<Record<string, string>>): void {
  for (const key of Object.keys(map).sort()) {
    const entry = new WireWriter();
    // A map entry's key and value are left out when empty, as protobuf's implicit fields are.
    if (key !== "") entry.string(1, key);
    if (map[key] !== "") entry.string(2, map[key]!);
    writer.bytes(number, entry.finish());
  }
}

function writeMessage(message: PreparedMessage, value: unknown, path: string): Uint8Array {
  const writer = new WireWriter();
  switch (message.shape) {
    case "tuple":
      // Fields without presence: a zero is left out, as protobuf writes one.
      message.fields.forEach((field, index) => {
        const component = (value as readonly number[])[index] ?? 0;
        if (component !== 0) writer.double(field.number, component);
      });
      break;
    case "numberRecord": {
      const records = message.fields[0]!;
      const entry = messageOf(refOf(records));
      const [keyField, valueField] = entry.fields;
      const stops = Object.entries(value as Record<string, number>).map(([k, v]) => [Number(k), v] as const);
      // Written by the key, so that every port writes a record in the same bytes.
      stops.sort((a, b) => a[0] - b[0]);
      for (const [k, v] of stops) {
        const stop = new WireWriter();
        if (k !== 0) stop.double(keyField!.number, k);
        if (v !== 0) stop.double(valueField!.number, v);
        writer.bytes(records.number, stop.finish());
      }
      break;
    }
    case "stringRecord":
      writeStringMap(writer, message.fields[0]!.number, value as Record<string, string>);
      break;
    case "list": {
      const items = message.byKey.get("items")!;
      (value as readonly unknown[]).forEach((item, index) => writeScalar(writer, items, item, `${path}[${index}]`));
      break;
    }
    case "union": {
      const { kind, ...rest } = value as { readonly kind: string };
      const variant = message.fields.find((f) => f.variant === kind);
      if (!variant) throw new StyleFileError("the settings cannot be written", [{ path: join(path, "kind"), message: `no kind ${JSON.stringify(kind)}` }]);
      writer.bytes(variant.number, writeMessage(messageOf(refOf(variant)), rest, path));
      break;
    }
    case "group": {
      const object = value as Readonly<Record<string, unknown>>;
      for (const key of Object.keys(object)) {
        if (!message.byKey.has(key)) throw new StyleFileError("the settings cannot be written", [{ path: join(path, key), message: "no such setting" }]);
      }
      for (const field of message.fields) {
        const v = object[field.key];
        if (v === undefined) continue;
        const here = join(path, field.key);
        if (v === null && field.nullNumber !== undefined) {
          writer.varint(field.nullNumber, 0);
        } else if (field.repeated) {
          (v as readonly unknown[]).forEach((item, index) => writeScalar(writer, field, item, `${here}[${index}]`));
        } else {
          writeScalar(writer, field, v, here);
        }
      }
      break;
    }
  }
  return writer.finish();
}

/**
 * Writes a style file of the patch, checked first: throws a
 * `StyleFileError` for a value out of its range or a setting the schema does
 * not have.
 */
export function encodeStyleFile(contents: StyleFileContents): Uint8Array {
  const problems = [...checkStyleFilePatch(contents.patch), ...checkAssets(contents.assets)];
  if (problems.length > 0) throw new StyleFileError("the settings cannot be written", problems);
  const file = messageOf("StyleFile");
  const field = (key: string) => file.byKey.get(key)!;
  const writer = new WireWriter();
  writer.varint(field("formatVersion").number, styleFileFormatVersion);
  if (contents.engineVersion !== "") writer.string(field("engineVersion").number, contents.engineVersion);
  writer.bytes(field("settings").number, writeMessage(messageOf("Settings"), contents.patch, ""));
  for (const asset of contents.assets) {
    const a = new WireWriter();
    if (asset.name !== "") a.string(1, asset.name);
    if (asset.mediaType !== "") a.string(2, asset.mediaType);
    if (asset.data.length > 0) a.bytes(3, asset.data);
    writer.bytes(field("assets").number, a.finish());
  }
  const body = writer.finish();
  const out = new Uint8Array(4 + body.length);
  out.set(styleFileMagic, 0);
  out.set(body, 4);
  return out;
}

// ---- the check ----

function checkAssets(assets: readonly StyleFileAsset[]): StyleFileProblem[] {
  const problems: StyleFileProblem[] = [];
  const names = new Set<string>();
  assets.forEach((asset, index) => {
    const path = `assets[${index}]`;
    if (asset.name === "") problems.push({ path, message: "an asset needs a name" });
    else if (names.has(asset.name)) problems.push({ path, message: `a second asset named ${JSON.stringify(asset.name)}` });
    names.add(asset.name);
  });
  return problems;
}

type Range = readonly [number | null, number | null] | undefined;

function checkNumber(value: unknown, range: Range, path: string, problems: StyleFileProblem[]): void {
  if (typeof value !== "number") {
    problems.push({ path, message: "a number was expected" });
    return;
  }
  if (!Number.isFinite(value)) {
    problems.push({ path, message: `${value} is not a finite number` });
    return;
  }
  if (!range) return;
  const [min, max] = range;
  if ((min !== null && value < min) || (max !== null && value > max)) {
    const message =
      min !== null && max !== null
        ? `${value} is out of its range ${min}…${max}`
        : min !== null
          ? `${value} is out of its range: at least ${min}`
          : `${value} is out of its range: at most ${max}`;
    problems.push({ path, message });
  }
}

function checkMessage(message: PreparedMessage, value: unknown, path: string, valuesRange: Range, complete: boolean, problems: StyleFileProblem[]): void {
  switch (message.shape) {
    case "tuple": {
      if (!Array.isArray(value) || value.length !== message.fields.length) {
        problems.push({ path, message: `${message.fields.length} numbers were expected` });
        return;
      }
      message.fields.forEach((field, index) => checkNumber(value[index], field.range, `${path}.${field.name}`, problems));
      return;
    }
    case "numberRecord": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        problems.push({ path, message: "an object was expected" });
        return;
      }
      const curve = message.name === "ZoomCurve";
      const keyField = messageOf(refOf(message.fields[0]!)).fields[0]!;
      const entries = Object.entries(value).map(([k, v]) => [Number(k), v] as const).sort((a, b) => a[0] - b[0]);
      if (curve && entries.length === 0) problems.push({ path, message: "a curve needs at least one stop" });
      for (const [key, v] of entries) {
        const here = curve ? `${path}[zoom ${numberKey(key)}]` : `${path}[${numberKey(key)}]`;
        checkNumber(key, keyField.range, here, problems);
        checkNumber(v, valuesRange, here, problems);
      }
      return;
    }
    case "stringRecord":
      if (typeof value !== "object" || value === null || Object.values(value).some((v) => typeof v !== "string")) problems.push({ path, message: "strings by name were expected" });
      return;
    case "list": {
      const items = message.byKey.get("items")!;
      if (!Array.isArray(value)) {
        problems.push({ path, message: "an array was expected" });
        return;
      }
      value.forEach((item, index) => checkValue(items, item, `${path}[${index}]`, true, problems));
      return;
    }
    case "union": {
      const kind = (value as { readonly kind?: unknown } | null)?.kind;
      if (kind === undefined) {
        problems.push({ path, message: "no kind is chosen" });
        return;
      }
      const variant = message.fields.find((f) => f.variant === kind);
      if (!variant) {
        problems.push({ path: join(path, "kind"), message: `no kind ${JSON.stringify(kind)}` });
        return;
      }
      const { kind: _, ...rest } = value as Record<string, unknown>;
      checkMessage(messageOf(refOf(variant)), rest, path, undefined, complete, problems);
      return;
    }
    case "group": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        problems.push({ path, message: "an object was expected" });
        return;
      }
      const object = value as Readonly<Record<string, unknown>>;
      for (const field of message.fields) {
        const here = join(path, field.key);
        const v = object[field.key];
        if (v === undefined) {
          if (complete) problems.push({ path: here, message: "missing: it is written whole" });
        } else if (v === null && field.nullNumber !== undefined) {
          // A null setting.
        } else {
          checkValue(field, v, here, complete, problems);
        }
      }
      for (const key of Object.keys(object)) {
        if (!message.byKey.has(key)) problems.push({ path: join(path, key), message: "no such setting" });
      }
      return;
    }
  }
}

function checkValue(field: StyleFileSchemaField, value: unknown, path: string, complete: boolean, problems: StyleFileProblem[]): void {
  switch (field.type) {
    case "double":
      checkNumber(value, field.range, path, problems);
      return;
    case "bool":
      if (typeof value !== "boolean") problems.push({ path, message: "true or false was expected" });
      return;
    case "string":
      if (typeof value !== "string") problems.push({ path, message: "a string was expected" });
      return;
    case "enum": {
      const e = enumOf(field);
      const literal = e.numeric && typeof value === "number" ? numberKey(value) : value;
      if (!e.values.some(([, l]) => l === literal)) problems.push({ path, message: `${JSON.stringify(value)} is not one of the values` });
      return;
    }
    case "message":
      checkMessage(messageOf(refOf(field)), value, path, field.range, complete, problems);
      return;
    case "map":
      if (typeof value !== "object" || value === null) problems.push({ path, message: "strings by name were expected" });
      return;
    default:
      return;
  }
}

/** Everything in a patch the schema does not allow; none for a good one. */
export function checkStyleFilePatch(patch: StyleFilePatch): StyleFileProblem[] {
  const problems: StyleFileProblem[] = [];
  checkMessage(messageOf("Settings"), patch, "", undefined, false, problems);
  return problems;
}

// ---- the patch of two settings, and the settings of a patch ----

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

function diffGroup(message: PreparedMessage, base: Readonly<Record<string, unknown>>, value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of message.fields) {
    const b = base[field.key];
    const v = value[field.key];
    if (v === undefined || deepEqual(b, v)) continue;
    out[field.key] = diffValue(field, b, v);
  }
  return out;
}

function diffValue(field: StyleFileSchemaField, base: unknown, value: unknown): unknown {
  if (value === null || field.type !== "message" || field.repeated) return value;
  const message = messageOf(refOf(field));
  if (message.shape === "group" && isObject(base) && isObject(value)) return diffGroup(message, base, value);
  if (message.shape === "union" && isObject(base) && isObject(value) && base.kind === value.kind) {
    const variant = message.fields.find((f) => f.variant === value.kind);
    if (variant) return { kind: value.kind, ...diffGroup(messageOf(refOf(variant)), base, value) };
  }
  // A value of its own, or one the base has none of: written whole.
  return value;
}

/** The patch of `value` over `base`: the settings of `value` that differ, a group by its differing fields. */
export function diffSettingsData(base: object, value: object): StyleFilePatch {
  return diffGroup(messageOf("Settings"), base as Readonly<Record<string, unknown>>, value as Readonly<Record<string, unknown>>);
}

function mergeGroup(message: PreparedMessage, base: Readonly<Record<string, unknown>> | undefined, patch: Readonly<Record<string, unknown>>, path: string, problems: StyleFileProblem[]): Record<string, unknown> {
  const out: Record<string, unknown> = base ? { ...base } : {};
  for (const field of message.fields) {
    const here = join(path, field.key);
    const p = patch[field.key];
    if (p === undefined) {
      if (!base) problems.push({ path: here, message: "missing: it is written whole" });
      continue;
    }
    // A setting this engine's settings do not have (a later engine's) is left out.
    if (base && !Object.hasOwn(base, field.key)) continue;
    out[field.key] = mergeValue(field, base?.[field.key], p, here, problems);
  }
  return out;
}

function mergeValue(field: StyleFileSchemaField, base: unknown, patch: unknown, path: string, problems: StyleFileProblem[]): unknown {
  if (patch === null || field.type !== "message" || field.repeated) return patch;
  const message = messageOf(refOf(field));
  if (message.shape === "group") return mergeGroup(message, isObject(base) ? base : undefined, patch as Record<string, unknown>, path, problems);
  if (message.shape === "union") {
    const { kind, ...rest } = patch as { readonly kind: string };
    const variant = message.fields.find((f) => f.variant === kind)!;
    const sameKind = isObject(base) && base.kind === kind;
    return { kind, ...mergeGroup(messageOf(refOf(variant)), sameKind ? base : undefined, rest, path, problems) };
  }
  // A list, a curve, a colour: the patch's whole.
  return patch;
}

/**
 * The settings of a patch laid over `base`: a group merged field by field,
 * everything else replaced. A group the base has none of (it is null, or of
 * another kind) must be whole in the patch: a `StyleFileError` says what is
 * missing.
 */
export function mergeSettingsData<T extends object>(base: T, patch: StyleFilePatch): T {
  const problems: StyleFileProblem[] = [];
  const merged = mergeGroup(messageOf("Settings"), base as Readonly<Record<string, unknown>>, patch, "", problems);
  if (problems.length > 0) throw new StyleFileError("the .imstyle file leaves out settings it must hold whole", problems);
  return merged as T;
}
