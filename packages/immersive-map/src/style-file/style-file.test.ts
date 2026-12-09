// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/// <reference types="node" />
// Node's fs reads the core's example bytes: the package's own types are the browser's.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CameraBoundsEdgeBehavior } from "../configuration/camera-settings.ts";
import { ImmersiveMapSettings } from "../configuration/immersive-map-settings.ts";
import { immersiveMapVersion } from "../version.ts";
import { StyleFileError, checkStyleFilePatch, decodeStyleFile, diffSettingsData, encodeStyleFile, readStyleFile, styleFileSchema, writeStyleFile } from "./index.ts";
import type { StyleFilePatch } from "./index.ts";

// The core's example (crates/map-style-file/tests/data), which core-sync copies here.
const exampleFile = new Uint8Array(readFileSync(new URL("./testdata/example.imstyle", import.meta.url)));
const examplePatch = JSON.parse(readFileSync(new URL("./testdata/example.json", import.meta.url), "utf8")) as StyleFilePatch;

function problemsOf(patch: StyleFilePatch): string[] {
  return checkStyleFilePatch(patch).map((p) => `${p.path}: ${p.message}`);
}

/** Settings far from the defaults in every kind of value the schema has. */
const varied = ImmersiveMapSettings.default
  .night()
  .shadows({ strength: { 14: 0, 15.5: 0.4 } })
  .groundRelief({ exaggeration: 1.8 })
  .cameraBounds({
    southWest: { latitude: 55.57, longitude: 37.36 },
    northEast: { latitude: 55.92, longitude: 37.86 },
    edgeBehavior: CameraBoundsEdgeBehavior.elastic({ maximumStretch: 150 }),
  })
  .edit((s) => {
    s.scene.fog.skyColor = [0.1, 0.2, 0.3];
    s.scene.groundFog.color = [0.5, 0.5, 0.6];
    s.tiles.network.tileRequestHeaders = { Authorization: "Bearer x", "X-App": "studio" };
    s.attribution.position = "topLeading";
    s.pins.size = 128;
    s.pins.shape = { kind: "paths", paths: ["M0 0H1V1H0Z"], anchor: { x: 0.5, y: 1 }, pictureArea: { x: 0, y: 0, width: 1, height: 0.9 } };
    s.modelArchive.archiveURL = null;
  });

describe("the .imstyle file", () => {
  it("reads the core's example as the core does, and writes it to the same bytes", () => {
    const contents = decodeStyleFile(exampleFile);
    expect(contents.engineVersion).toBe("0.5.0");
    expect(contents.patch).toEqual(examplePatch);
    expect(encodeStyleFile({ engineVersion: "0.5.0", patch: examplePatch, assets: [] })).toEqual(exampleFile);
  });

  it("holds nothing for the defaults", () => {
    const bytes = ImmersiveMapSettings.default.toStyleFile();
    expect(decodeStyleFile(bytes).patch).toEqual({});
    expect(bytes.length).toBeLessThan(16);
  });

  it("gives back the settings it was written of", () => {
    const back = ImmersiveMapSettings.fromStyleFile(varied.toStyleFile());
    expect(back.equals(varied)).toBe(true);
    // Over other settings, and with assets.
    const assets = [{ name: "pin.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }];
    const night = ImmersiveMapSettings.default.night();
    const file = readStyleFile(writeStyleFile(varied, { base: night, assets }), night);
    expect(file.settings.equals(varied)).toBe(true);
    expect(file.assets).toEqual(assets);
    expect(file.engineVersion).toBe(immersiveMapVersion);
  });

  it("writes of a group only what differs", () => {
    const settings = ImmersiveMapSettings.default.groundRelief({ exaggeration: 2 });
    expect(diffSettingsData(ImmersiveMapSettings.default.data, settings.data)).toEqual({ tiles: { groundRelief: { exaggeration: 2 } } });
  });

  it("refuses a value out of its range, with its path, in the core's words", () => {
    expect(problemsOf({ scene: { groundFog: { maximumOpacity: { 8: 0, 10: 1.5 } } } })).toEqual(["scene.groundFog.maximumOpacity[zoom 10]: 1.5 is out of its range 0…1"]);
    expect(problemsOf({ tiles: { groundRelief: { exaggeration: -2 } } })).toEqual(["tiles.groundRelief.exaggeration: -2 is out of its range: at least 0"]);
    expect(problemsOf({ tiles: { groundRelief: { exaggeration: Number.NaN } } })).toEqual(["tiles.groundRelief.exaggeration: NaN is not a finite number"]);
    expect(problemsOf({ scene: { shadows: { strength: {} } } })).toEqual(["scene.shadows.strength: a curve needs at least one stop"]);
    expect(problemsOf({ scene: { fogg: {} } })).toEqual(["scene.fogg: no such setting"]);
    const bad = ImmersiveMapSettings.default.edit((s) => {
      s.scene.fog.skyColor = [0.2, -0.1, 0.5];
    });
    expect(() => bad.toStyleFile()).toThrow(StyleFileError);
    try {
      bad.toStyleFile();
    } catch (error) {
      expect((error as StyleFileError).problems).toEqual([{ path: "scene.fog.skyColor.g", message: "-0.1 is out of its range 0…1" }]);
    }
  });

  it("refuses what is not a style file, and a later layout", () => {
    expect(() => decodeStyleFile(new TextEncoder().encode('{"scene":{}}'))).toThrow("not an .imstyle file");
    const later = ImmersiveMapSettings.default.toStyleFile().slice();
    expect([...later.subarray(4, 6)]).toEqual([0x08, 1]);
    later[5] = 2;
    expect(() => decodeStyleFile(later)).toThrow("of format 2");
    expect(() => decodeStyleFile(exampleFile.subarray(0, 40))).toThrow("damaged");
  });

  it("needs whole what the defaults have none of", () => {
    const patch = { camera: { bounds: { southWest: { latitude: 55.5, longitude: 37.3 } } } };
    const bytes = encodeStyleFile({ engineVersion: "0.5.0", patch, assets: [] });
    expect(() => ImmersiveMapSettings.fromStyleFile(bytes)).toThrow("camera.bounds.northEast: missing: it is written whole");
  });
});

describe("the .imstyle schema", () => {
  it("has every setting of the engine, and none it does not have", () => {
    const missing: string[] = [];
    const stale: string[] = [];
    const walk = (messageName: string, value: unknown, path: string) => {
      const message = styleFileSchema.messages[messageName];
      if (!message || value === null || typeof value !== "object") return;
      if (message.union) {
        const { kind, ...rest } = value as { kind: string };
        const variant = message.fields.find((f) => f.variant === kind);
        if (!variant) missing.push(`${path} kind ${kind}`);
        else walk(variant.ref!, rest, path);
        return;
      }
      if (messageName.endsWith("List")) {
        (value as unknown[]).forEach((item, i) => walk(message.fields[0]!.ref!, item, `${path}[${i}]`));
        return;
      }
      if (Array.isArray(value) || ["ZoomCurve", "NumberMap", "StringMap"].includes(messageName)) return;
      const keys = new Set(Object.keys(value));
      for (const field of message.fields) {
        if (!keys.has(field.key)) stale.push(`${path}.${field.key}`);
        else if (field.type === "message") walk(field.ref!, (value as Record<string, unknown>)[field.key], `${path}.${field.key}`);
      }
      for (const key of keys) if (!message.fields.some((f) => f.key === key)) missing.push(`${path}.${key}`);
    };
    for (const settings of [ImmersiveMapSettings.default, varied, ImmersiveMapSettings.default.mountainGroundFog({ isEnabled: true })]) {
      walk("Settings", settings.data, "");
    }
    expect(missing, "settings of the engine the schema lacks: add them to ImmersiveMapCore's crates/map-style-file/proto").toEqual([]);
    expect(stale, "settings of the schema the engine lacks").toEqual([]);
  });

  it("is the package's version in what it writes", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    expect(immersiveMapVersion).toBe(pkg.version);
  });
});
