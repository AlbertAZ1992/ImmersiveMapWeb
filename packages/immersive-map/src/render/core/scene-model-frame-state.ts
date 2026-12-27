// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * What the models tell the rest of a frame, a port of the Swift
 * `SceneModelFrameState`: the ids of the models
 * the frame draws, whose buildings it leaves out, and what the models cast
 * into the shadow map. It lives in Render because both the models and the
 * buildings read it, and neither reaches into the other.
 */

/**
 * The models' part of one frame. The scene models' subsystem starts it
 * over each frame and the model tiles' subsystem adds to it. The buildings
 * read it once every subsystem has updated.
 */
export class SceneModelFrameState {
  /** A scene model is animating: the frames keep coming. */
  hasActiveAnimations = false;
  /** At least one model survived the light's culling this frame: it opens the shadow gate with the buildings. */
  hasShadowCasters = false;
  /** At least one of those casters can move between frames (the app's scene models): the shadow map renders again every frame while one is in it. */
  hasMovingShadowCasters = false;
  /**
   * The models and road objects standing in for buildings this frame. A
   * building that names one is left out of the world pass of the same frame
   * and casts for it, by its faces turned away from the light alone, so the
   * model is not in its own building's shadow. A model is here only once it
   * is loaded and shown, so there is never a frame with neither.
   */
  drawnModelIDs: ReadonlySet<string> = new Set();
  /**
   * The ones of `drawnModelIDs` whose buildings cast no shadow either: the
   * models the app has hidden, since it stands a model of its own there,
   * and the road objects, whose tile's shadow mesh casts in their place.
   */
  hiddenDrawnModelIDs: ReadonlySet<string> = new Set();
  /** At least one model draws in the world pass this frame. */
  hasDrawnModels = false;
  /** Whether a model tile is still rising out of the ground. */
  isRising = false;

  /** Starts a frame over. */
  reset(): void {
    this.hasActiveAnimations = false;
    this.hasShadowCasters = false;
    this.hasMovingShadowCasters = false;
    this.drawnModelIDs = new Set();
    this.hiddenDrawnModelIDs = new Set();
    this.hasDrawnModels = false;
    this.isRising = false;
  }
}
