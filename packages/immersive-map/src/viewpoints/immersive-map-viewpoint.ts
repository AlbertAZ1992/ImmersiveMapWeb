// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * A viewpoint: a place something was seen from and what it saw, such as a
 * photo with where its camera stood and where it looked. The map draws it
 * as a dot at the place and its view as a sector on the ground, from the
 * place out along its bearing, as wide as its field of view
 * (`ImmersiveMapViewpointsController`).
 */

import type { Rgba } from "../configuration/color.ts";
import type { GeoCoordinate } from "../geo/geo-coordinate.ts";
import type { ImmersiveMapScreenPoint } from "../selection/immersive-map-selection.ts";

export interface ImmersiveMapViewpoint {
  /** Names the viewpoint among the controller's: in a tap, in the selection, in the one brought forward. */
  readonly id: number;
  /** Where it was seen from. */
  readonly coordinate: GeoCoordinate;
  /** Where it looked, in degrees clockwise from north. */
  readonly bearingDegrees: number;
  /** How wide it saw, in degrees, 1 to 359. 60 when left out. */
  readonly fieldOfViewDegrees?: number | undefined;
  /** How far its view is drawn out on the ground, in metres. The style's `rangeMeters` when left out. */
  readonly rangeMeters?: number | undefined;
}

/** How the viewpoints draw: each state its colour, the dot's size, and how far a view reaches. */
export interface ImmersiveMapViewpointStyle {
  /** A viewpoint not selected: its dot and its view's outline in this colour, the view's fill a share of it. */
  readonly color: Rgba;
  /** A selected viewpoint. */
  readonly selectedColor: Rgba;
  /** The dot's radius on screen, in points. A selected or forward one is drawn a little larger. */
  readonly pointRadiusPoints: number;
  /** How much of its colour a view's fill takes, 0 to 1: 0 draws the outline alone. */
  readonly viewFillOpacity: number;
  /** The width of a view's outline on screen, in points. */
  readonly viewStrokeWidthPoints: number;
  /** How far a view is drawn out when its viewpoint names no range, in metres. */
  readonly rangeMeters: number;
  /** The camera zoom the dots draw from. */
  readonly pointsMinimumZoom: number;
  /** The camera zoom the views draw from: from further away the sectors are specks, and only the dots show. */
  readonly viewsMinimumZoom: number;
}

export type ImmersiveMapViewpointStyleOptions = { readonly [K in keyof ImmersiveMapViewpointStyle]?: ImmersiveMapViewpointStyle[K] | undefined };

export const defaultViewpointStyle: ImmersiveMapViewpointStyle = Object.freeze({
  color: [0.16, 0.5, 0.96, 1] as Rgba,
  selectedColor: [0.95, 0.45, 0.1, 1] as Rgba,
  pointRadiusPoints: 5,
  viewFillOpacity: 0.18,
  viewStrokeWidthPoints: 1.5,
  rangeMeters: 60,
  pointsMinimumZoom: 9,
  viewsMinimumZoom: 14,
});

/** A tap on a viewpoint's dot or on its view (`ImmersiveMapViewpointsController.onTap`). */
export interface ImmersiveMapViewpointTapEvent {
  readonly viewpoint: ImmersiveMapViewpoint;
  /** The place on the map under the tap. */
  readonly coordinate: GeoCoordinate;
  /** The tap in CSS pixels of the map's element, origin top left. */
  readonly screenPoint: ImmersiveMapScreenPoint;
}

/** The field of view a viewpoint is drawn with when it names none, in degrees. */
export const defaultViewpointFieldOfViewDegrees = 60;

const earthRadiusMeters = 6_371_008.8;
const radians = Math.PI / 180;

/** The place `meters` from `origin` along `bearingDegrees`, on the sphere. */
export function coordinateAlongBearing(origin: GeoCoordinate, bearingDegrees: number, meters: number): GeoCoordinate {
  const distance = meters / earthRadiusMeters;
  const bearing = bearingDegrees * radians;
  const latitude = origin.latitude * radians;
  const sinLatitude = Math.sin(latitude) * Math.cos(distance) + Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing);
  const toLatitude = Math.asin(Math.min(1, Math.max(-1, sinLatitude)));
  const toLongitude = origin.longitude * radians + Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude), Math.cos(distance) - Math.sin(latitude) * sinLatitude);
  // Kept within -180...180 across the antimeridian.
  const longitude = ((((toLongitude / radians + 180) % 360) + 360) % 360) - 180;
  return { latitude: toLatitude / radians, longitude };
}

/**
 * A viewpoint's view on the ground: the ring of the sector from its place
 * out to `rangeMeters`, `fieldOfViewDegrees` wide about its bearing, the
 * arc a point every few degrees. The place first, then the arc from the
 * view's left edge to its right.
 */
export function viewpointSector(coordinate: GeoCoordinate, bearingDegrees: number, fieldOfViewDegrees: number, rangeMeters: number): GeoCoordinate[] {
  const width = Math.min(359, Math.max(1, Number.isFinite(fieldOfViewDegrees) ? fieldOfViewDegrees : defaultViewpointFieldOfViewDegrees));
  const range = Math.max(0, Number.isFinite(rangeMeters) ? rangeMeters : 0);
  const steps = Math.max(2, Math.ceil(width / 6));
  const ring: GeoCoordinate[] = [coordinate];
  for (let i = 0; i <= steps; i++) ring.push(coordinateAlongBearing(coordinate, bearingDegrees - width / 2 + (width * i) / steps, range));
  return ring;
}
