// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { ImmersiveMapLayer, ImmersiveMapLayerOptions } from "../layers/immersive-map-layer.ts";
import type { ImmersiveMapLayerTapEvent } from "../layers/immersive-map-layer-tap-event.ts";
import type { ImmersiveMapShapesSource } from "../layers/immersive-map-layers-controller.ts";
import { coordinateAlongBearing, type ImmersiveMapViewpoint, viewpointSector } from "./immersive-map-viewpoint.ts";
import { ImmersiveMapViewpointsController, viewpointPointsLayerID, viewpointViewsLayerID } from "./immersive-map-viewpoints-controller.ts";

/** The layers as the viewpoints change them, and the taps' listener while they listen. */
function harness() {
  const sources = new Map<string, ImmersiveMapShapesSource>();
  const layers = new Map<string, ImmersiveMapLayerOptions>();
  let listener: ((event: ImmersiveMapLayerTapEvent) => void) | null = null;
  const controller = new ImmersiveMapViewpointsController(
    {
      register: (name, source) => void sources.set(name, source),
      unregister: (name) => void sources.delete(name),
      upsert: (list) => list.forEach((layer) => layers.set(layer.id!, layer)),
      remove: (ids) => ids.forEach((id) => layers.delete(id)),
    },
    (l) => {
      listener = l;
      return () => (listener = null);
    },
  );
  const tap = (layerID: string, shapeID: number) =>
    listener?.({ layer: { id: layerID } as ImmersiveMapLayer, shapeID, coordinate: { latitude: 1, longitude: 2 }, screenPoint: { x: 3, y: 4 } });
  return { controller, sources, layers, tap, listening: () => listener !== null };
}

const warsaw = { latitude: 52.2297, longitude: 21.0122 };
const photo = (id: number, bearingDegrees = 0): ImmersiveMapViewpoint => ({ id, coordinate: warsaw, bearingDegrees, fieldOfViewDegrees: 90, rangeMeters: 100 });

describe("a viewpoint's view", () => {
  it("goes its range out along its bearing", () => {
    const north = coordinateAlongBearing(warsaw, 0, 1000);
    expect(north.longitude).toBeCloseTo(warsaw.longitude, 9);
    // A degree of latitude is about 111.2 km.
    expect((north.latitude - warsaw.latitude) * 111_195).toBeCloseTo(1000, 0);
    const east = coordinateAlongBearing(warsaw, 90, 1000);
    expect((east.longitude - warsaw.longitude) * 111_195 * Math.cos((warsaw.latitude * Math.PI) / 180)).toBeCloseTo(1000, 0);
    expect(coordinateAlongBearing({ latitude: 0, longitude: 179.999 }, 90, 1000).longitude).toBeLessThan(-179.9);
  });

  it("is a sector from its place, as wide as its field of view", () => {
    const ring = viewpointSector(warsaw, 90, 90, 100);
    expect(ring[0]).toEqual(warsaw);
    // Looking east, 90 degrees wide: the left edge to the north-east, the right to the south-east.
    const left = ring[1]!, right = ring.at(-1)!;
    expect(left.latitude).toBeGreaterThan(warsaw.latitude);
    expect(right.latitude).toBeLessThan(warsaw.latitude);
    expect(left.longitude).toBeCloseTo(right.longitude, 6);
    expect(left.longitude).toBeGreaterThan(warsaw.longitude);
    // The arc bows out: its middle is further east than its ends.
    expect(ring[Math.floor(ring.length / 2)]!.longitude).toBeGreaterThan(left.longitude);
    expect(viewpointSector(warsaw, 0, 6, 100).length).toBe(4);
    expect(viewpointSector(warsaw, 0, 1000, 100).length).toBe(62);
  });
});

describe("ImmersiveMapViewpointsController", () => {
  it("draws the viewpoints as a view and a dot each, over the app's layers", () => {
    const { controller, sources, layers, listening } = harness();
    expect(listening()).toBe(false);
    controller.set([photo(7), photo(9, 180)]);
    expect([...layers.keys()]).toEqual([viewpointViewsLayerID, viewpointPointsLayerID]);
    expect(sources.get(viewpointViewsLayerID)!.polygons!.map((p) => p.id)).toEqual([7, 9]);
    expect(sources.get(viewpointPointsLayerID)!.points!.map((p) => p.coordinate)).toEqual([warsaw, warsaw]);
    expect(layers.get(viewpointViewsLayerID)!.zoomRange).toEqual({ lowerBound: 14, upperBound: 30 });
    expect(listening()).toBe(true);
  });

  it("draws the selected ones in their colour, and the one brought forward last and larger", () => {
    const { controller, sources } = harness();
    controller.set([photo(1), photo(2), photo(3)]);
    const before = sources.get(viewpointPointsLayerID)!.identity;
    controller.select([2, 99]);
    expect([...controller.selectedIDs]).toEqual([2]);
    expect(sources.get(viewpointPointsLayerID)!.identity).not.toBe(before);
    const points = sources.get(viewpointPointsLayerID)!.points!;
    expect(points.map((p) => p.id)).toEqual([1, 3, 2]);
    expect(points[2]!.style!.color).toEqual(controller.style.selectedColor);
    expect(points[0]!.style!.color).toEqual(controller.style.color);

    controller.bringForward(1);
    const forward = sources.get(viewpointPointsLayerID)!.points!;
    expect(forward.map((p) => p.id)).toEqual([3, 2, 1]);
    expect(forward[2]!.style!.radiusPoints).toBeGreaterThan(forward[0]!.style!.radiusPoints!);
    expect(controller.toggleSelected(2)).toBe(false);
    expect(controller.toggleSelected(3)).toBe(true);
    controller.set([photo(1)]);
    expect([...controller.selectedIDs]).toEqual([]);
    expect(controller.forwardID).toBe(1);
  });

  /** The map keeps a prepared layer on disk under its source's identity: the same viewpoints are the same identity in every session, and others another. */
  it("names its layers' data by what is drawn", () => {
    const first = harness(), second = harness();
    first.controller.set([photo(1), photo(2)]);
    second.controller.set([photo(1), photo(2)]);
    const identity = first.sources.get(viewpointViewsLayerID)!.identity;
    expect(second.sources.get(viewpointViewsLayerID)!.identity).toBe(identity);
    second.controller.set([photo(1), photo(3)]);
    expect(second.sources.get(viewpointViewsLayerID)!.identity).not.toBe(identity);
    second.controller.set([photo(1), photo(2)]);
    second.controller.select([2]);
    expect(second.sources.get(viewpointPointsLayerID)!.identity).not.toBe(first.sources.get(viewpointPointsLayerID)!.identity);
  });

  it("names the viewpoint a tap lands on, and no shape of another layer", () => {
    const { controller, tap } = harness();
    const taps: number[] = [];
    controller.onTap = (event) => taps.push(event.viewpoint.id);
    controller.set([photo(7), photo(9)]);
    tap(viewpointPointsLayerID, 9);
    tap(viewpointViewsLayerID, 7);
    tap("zones", 7);
    tap(viewpointPointsLayerID, 100);
    expect(taps).toEqual([9, 7]);
  });

  it("takes its layers away, and stops listening, with nothing to draw", () => {
    const { controller, sources, layers, listening } = harness();
    controller.set([photo(7)]);
    controller.select([7]);
    controller.isVisible = false;
    expect(layers.size).toBe(0);
    expect(sources.size).toBe(0);
    expect(listening()).toBe(false);
    controller.isVisible = true;
    expect(layers.size).toBe(2);
    // Hidden, the selection was kept.
    expect([...controller.selectedIDs]).toEqual([7]);
    controller.clear();
    expect(layers.size).toBe(0);
    expect(listening()).toBe(false);
  });

  it("takes a change of its style", () => {
    const { controller, sources, layers } = harness();
    controller.set([photo(7)]);
    controller.setStyle({ rangeMeters: 10, viewsMinimumZoom: 16, color: [1, 0, 0, 1] });
    expect(layers.get(viewpointViewsLayerID)!.zoomRange).toEqual({ lowerBound: 16, upperBound: 30 });
    expect(sources.get(viewpointPointsLayerID)!.points![0]!.style!.color).toEqual([1, 0, 0, 1]);
    expect(controller.style.pointRadiusPoints).toBe(5);
  });
});
