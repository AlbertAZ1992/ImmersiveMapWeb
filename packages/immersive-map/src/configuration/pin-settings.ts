// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import type { Rgba } from "./color.ts";
import { PinShape } from "./pin-shape.ts";

/** The side of a pin's picture in the atlas, in pixels. */
export type PinSize = 64 | 128 | 256 | 512 | 1024 | 2048;

/** Every pin size, smallest first. */
export const pinSizes: readonly PinSize[] = Object.freeze([64, 128, 256, 512, 1024, 2048]);

export interface PinSettings {
  /** The side of a pin's picture in the atlas, in pixels. 64 in the day's file. */
  readonly size: PinSize;
  /** 1.7 in the day's file. */
  readonly sizeScale: number;
  /** 0.55 in the day's file. */
  readonly compressedScale: number;
  /** 4096 in the day's file. */
  readonly atlasSizePx: number;
  /** 1 in the day's file. */
  readonly atlasPagesMax: number;
  /**
   * The shape of the frame every pin is drawn in: a built-in one
   * (`PinShape.bubble`, `PinShape.circle`, `PinShape.roundedRectangle(...)`),
   * one of the app's own, from a picture of it (`PinShape.mask(...)`) or from
   * a path (`PinShape.path(...)`), or no frame at all (`PinShape.picture()`).
   * The bubble in the day's file.
   */
  readonly shape: PinShape;
  /** The width of the frame's outline, in pixels. Zero draws no outline. 3 in the day's file. */
  readonly borderWidthPx: number;
  /** The color of the frame's outline. A pin's own `borderColor` takes its place for that pin. Black in the day's file. */
  readonly borderColor: Rgba;
  /**
   * The color of the frame under and around the picture. It shows in the
   * band between the outline and the picture, and through the transparent
   * parts of a picture. White in the day's file.
   */
  readonly fillColor: Rgba;
  /**
   * How far the picture is set in from the frame's edge, as a part of the
   * pin's size. The picture never reaches into the outline. Zero lays the
   * picture right up to the outline. 0.06 in the day's file.
   */
  readonly contentInset: number;
  /**
   * The color of the beam, the cone of light that runs from a pin pushed off
   * its place to the point on the map it belongs to. The beam is densest at
   * the pin and dissolves toward the point, and the alpha sets how dense it
   * is at the pin.
   */
  readonly beamColor: Rgba;
  /** 0 in the day's file. */
  readonly collisionPaddingPx: number;
  /** 5 in the day's file. */
  readonly groupingThreshold: number;
  /** 220 in the day's file. */
  readonly maxOffsetPx: number;
  /** 10 in the day's file. */
  readonly collisionIterations: number;
  /** 0.25 in the day's file. */
  readonly springK: number;
  /** 0.35 in the day's file. */
  readonly smoothing: number;
  /**
   * Whether pins that would overlap push each other apart. A pin pushed off
   * its place stays tied to it by a beam, like a pin on a rubber band, and
   * comes back when there is room. Off, every pin stands exactly on its
   * coordinate and pins may cover each other. On in the day's file. Turn it off for
   * pins whose exact place matters more than being seen whole.
   */
  readonly spreadsApart: boolean;
}
