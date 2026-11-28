// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { Rgba } from "../configuration/color.ts";
import type { ImmersiveMapLayerOptions, ImmersiveMapPoint, ImmersiveMapPolygon } from "../layers/immersive-map-layer.ts";
import type { ImmersiveMapLayerTapEvent } from "../layers/immersive-map-layer-tap-event.ts";
import type { ImmersiveMapShapesSource } from "../layers/immersive-map-layers-controller.ts";
import {
  defaultViewpointFieldOfViewDegrees,
  defaultViewpointStyle,
  type ImmersiveMapViewpoint,
  type ImmersiveMapViewpointStyle,
  type ImmersiveMapViewpointStyleOptions,
  type ImmersiveMapViewpointTapEvent,
  viewpointSector,
} from "./immersive-map-viewpoint.ts";

/** The layers' controller as the viewpoints use it: their shapes registered, and their two layers kept over the app's. */
export interface ViewpointLayers {
  register(name: string, source: ImmersiveMapShapesSource): void;
  unregister(name: string): void;
  upsert(layers: readonly ImmersiveMapLayerOptions[]): void;
  remove(ids: readonly string[]): void;
}

/** The ids of the two layers the viewpoints draw by, and the names of their sources: the views under the dots. */
export const viewpointViewsLayerID = "immersive-map.viewpoints.views";
export const viewpointPointsLayerID = "immersive-map.viewpoints.points";

/**
 * Shows viewpoints on a map: places something was seen from, each with the
 * view it had, such as photos with where their cameras stood and looked.
 * A viewpoint draws as a dot at its place and its view as a sector on the
 * ground. The app's handle is the map's own (`ImmersiveMap.viewpoints`):
 *
 * ```ts
 * map.viewpoints.set([{ id: 1, coordinate: { latitude: 52.23, longitude: 21.01 }, bearingDegrees: 40, fieldOfViewDegrees: 70 }]);
 * map.viewpoints.onTap = (event) => map.viewpoints.toggleSelected(event.viewpoint.id);
 * ```
 *
 * Any number of viewpoints can be selected, each drawn in the selected
 * colour (`select`, `toggleSelected`): what the app's own list of them has
 * picked. One can be brought forward (`bringForward`), drawn over the
 * others and larger: the one under the pointer in that list. A tap on a
 * dot or on a view names its viewpoint (`onTap`). The viewpoints are no
 * part of the map's selection (`ImmersiveMapSelectionController`): which
 * are selected is the app's to say.
 *
 * The viewpoints draw as shapes of two layers of the map's layers
 * (`ImmersiveMap.layers`), kept over the app's own. An app that replaces
 * every layer (`layers.set`) takes them away until the viewpoints next
 * change: change the app's layers with `upsert` and `remove` instead.
 * Everything runs on the main thread.
 */
export class ImmersiveMapViewpointsController {
  private current: readonly ImmersiveMapViewpoint[] = [];
  private selected: ReadonlySet<number> = new Set();
  private forward: number | null = null;
  private visible = true;
  private currentStyle: ImmersiveMapViewpointStyle = defaultViewpointStyle;
  private drawn = false;
  private unsubscribe: (() => void) | null = null;

  /** A tap on a viewpoint's dot or on its view. */
  onTap: ((event: ImmersiveMapViewpointTapEvent) => void) | null = null;

  /**
   * @internal The map builds its own. `subscribe` listens to the taps on
   * the map's layers and answers how to stop: asked only while there are
   * viewpoints, since a map keeps its layers' shapes for the taps while
   * anything listens.
   */
  constructor(
    private readonly layers: ViewpointLayers,
    private readonly subscribe: (listener: (event: ImmersiveMapLayerTapEvent) => void) => () => void,
  ) {}

  /** The viewpoints as they are now. */
  get viewpoints(): readonly ImmersiveMapViewpoint[] {
    return this.current;
  }

  /** Replaces every viewpoint. A selected or forward one that is not among them is let go. One id names one viewpoint: the last given under it. */
  set(viewpoints: readonly ImmersiveMapViewpoint[]): void {
    const byID = new Map<number, ImmersiveMapViewpoint>();
    for (const viewpoint of viewpoints) byID.set(viewpoint.id, Object.freeze({ ...viewpoint }));
    this.current = Object.freeze([...byID.values()]);
    this.selected = new Set([...this.selected].filter((id) => byID.has(id)));
    if (this.forward !== null && !byID.has(this.forward)) this.forward = null;
    this.draw();
  }

  /** Takes every viewpoint away. */
  clear(): void {
    this.set([]);
  }

  /** The ids of the selected viewpoints. */
  get selectedIDs(): ReadonlySet<number> {
    return this.selected;
  }

  /** Selects exactly the viewpoints with these ids. An id of no viewpoint is left out. */
  select(ids: Iterable<number>): void {
    const known = new Set(this.current.map((v) => v.id));
    const next = new Set([...ids].filter((id) => known.has(id)));
    if (next.size === this.selected.size && [...next].every((id) => this.selected.has(id))) return;
    this.selected = next;
    this.draw();
  }

  /** Selects the viewpoint when it is not selected, and lets it go when it is. Answers whether it is selected now. */
  toggleSelected(id: number): boolean {
    const next = new Set(this.selected);
    if (!next.delete(id)) next.add(id);
    this.select(next);
    return this.selected.has(id);
  }

  /** The viewpoint brought forward, null when none is. */
  get forwardID(): number | null {
    return this.forward;
  }

  /** Draws one viewpoint over the others and larger, its view filled more: the one the app points at. Null puts it back. */
  bringForward(id: number | null): void {
    const next = id !== null && this.current.some((v) => v.id === id) ? id : null;
    if (next === this.forward) return;
    this.forward = next;
    this.draw();
  }

  /** Whether the viewpoints draw. Hidden, they keep their selection. */
  get isVisible(): boolean {
    return this.visible;
  }

  set isVisible(isVisible: boolean) {
    if (isVisible === this.visible) return;
    this.visible = isVisible;
    this.draw();
  }

  /** How the viewpoints draw. */
  get style(): ImmersiveMapViewpointStyle {
    return this.currentStyle;
  }

  /** Changes how the viewpoints draw, a value left out kept as it is. */
  setStyle(options: ImmersiveMapViewpointStyleOptions): void {
    const next = { ...this.currentStyle };
    for (const [key, value] of Object.entries(options)) if (value !== undefined) (next as Record<string, unknown>)[key] = value;
    this.currentStyle = Object.freeze(next);
    this.draw();
  }

  /** @internal The map is torn down: the listener goes, the layers are the map's to let go. */
  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** The viewpoints as shapes of the two layers, registered anew under a new identity, or the layers taken away when there is nothing to draw. */
  private draw(): void {
    const shown = this.visible && this.current.length > 0;
    if (!shown) {
      if (this.drawn) {
        this.layers.remove([viewpointViewsLayerID, viewpointPointsLayerID]);
        this.layers.unregister(viewpointViewsLayerID);
        this.layers.unregister(viewpointPointsLayerID);
        this.drawn = false;
      }
      this.unsubscribe?.();
      this.unsubscribe = null;
      return;
    }
    const style = this.currentStyle;
    // The forward one last, so it draws over the others; the selected over the rest.
    const rank = (v: ImmersiveMapViewpoint) => (v.id === this.forward ? 2 : this.selected.has(v.id) ? 1 : 0);
    const ordered = [...this.current].sort((a, b) => rank(a) - rank(b));
    const polygons: ImmersiveMapPolygon[] = [];
    const points: ImmersiveMapPoint[] = [];
    for (const viewpoint of ordered) {
      const isForward = viewpoint.id === this.forward;
      const color = this.selected.has(viewpoint.id) ? style.selectedColor : style.color;
      const emphasised = isForward || this.selected.has(viewpoint.id);
      const fill = Math.min(1, style.viewFillOpacity * (isForward ? 2.2 : emphasised ? 1.5 : 1));
      polygons.push({
        id: viewpoint.id,
        exterior: viewpointSector(viewpoint.coordinate, viewpoint.bearingDegrees, viewpoint.fieldOfViewDegrees ?? defaultViewpointFieldOfViewDegrees, viewpoint.rangeMeters ?? style.rangeMeters),
        style: { fillColor: withAlpha(color, color[3] * fill), strokeColor: color, strokeWidthPoints: style.viewStrokeWidthPoints * (isForward ? 1.6 : 1) },
      });
      points.push({
        id: viewpoint.id,
        coordinate: viewpoint.coordinate,
        style: { color, radiusPoints: style.pointRadiusPoints * (isForward ? 1.6 : emphasised ? 1.25 : 1), strokeColor: [1, 1, 1, 1], strokeWidthPoints: isForward ? 2 : 1.5 },
      });
    }
    // Named by what is drawn: the map keeps a prepared layer on disk under
    // its source's identity, never by its data, so a count of the changes
    // would name other shapes in the next session and draw the kept ones.
    const identity = `viewpoints-${contentHash(JSON.stringify([polygons, points]))}`;
    this.layers.register(viewpointViewsLayerID, { identity, polygons });
    this.layers.register(viewpointPointsLayerID, { identity, points });
    this.layers.upsert([
      { id: viewpointViewsLayerID, source: viewpointViewsLayerID, zoomRange: { lowerBound: style.viewsMinimumZoom, upperBound: 30 } },
      { id: viewpointPointsLayerID, source: viewpointPointsLayerID, zoomRange: { lowerBound: style.pointsMinimumZoom, upperBound: 30 } },
    ]);
    this.drawn = true;
    this.unsubscribe ??= this.subscribe((event) => this.tapped(event));
  }

  private tapped(event: ImmersiveMapLayerTapEvent): void {
    if (event.layer.id !== viewpointViewsLayerID && event.layer.id !== viewpointPointsLayerID) return;
    const viewpoint = this.current.find((v) => v.id === event.shapeID);
    if (viewpoint !== undefined) this.onTap?.({ viewpoint, coordinate: event.coordinate, screenPoint: event.screenPoint });
  }
}

function withAlpha(color: Rgba, alpha: number): Rgba {
  return [color[0], color[1], color[2], alpha];
}

/** A short name of a text by its content (FNV-1a over its UTF-16 units, twice, 64 bits in all): the same text is the same name in every session. */
function contentHash(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b) + a;
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}
