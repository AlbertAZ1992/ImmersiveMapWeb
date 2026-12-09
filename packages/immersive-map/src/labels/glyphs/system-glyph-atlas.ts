// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

/**
 * The atlas of the system's glyphs (the Swift `DynamicGlyphAtlas` with its
 * `GlyphAtlasPlacement`): one square texture of one channel, of one side
 * from its first glyph to its last, into which a glyph's picture is drawn
 * when a tile first shows it.
 *
 * A tile's vertices name their glyphs and carry each picture's own texels
 * (`labelVertexLayout`). Before the tile is uploaded its glyphs are held
 * here and its vertices moved to the pictures' places (`place`). A picture
 * the atlas lacks is drawn by a tile worker's canvas, and the tile waits
 * for it. The tile holds its glyphs until it goes (`release`): a glyph
 * nothing holds stays where it is, and is given up only when the atlas is
 * full.
 *
 * Which glyph lies where and who holds it is the core's bookkeeping
 * (`text_layout::glyph_atlas`, through the frame's Wasm module), as is the
 * step that moves the vertices.
 */

import type { PreparedTilePayload } from "../../worker/protocol.ts";
import { GlyphAtlasBook, glyphKeys, placeGlyphs } from "../../wasm/frame_wasm/frame_wasm.js";
import { readPreparedTileMeta } from "../../tile/store/map-tile.ts";
import { labelVertexLayout } from "../../tile/store/prepared-labels.ts";
import { readLabelSpans } from "../../tile/store/tile-gpu.ts";
import { type SystemGlyph, type SystemGlyphPicture, systemGlyphName, systemGlyphOfKey } from "./system-glyph.ts";

/**
 * The side of the atlas's texture, in texels: 16 MB of one channel, made
 * once and never resized, so the text's memory is the same from the first
 * glyph to the last. About three thousand pictures of an ideograph fit,
 * more of smaller letters.
 */
export const SYSTEM_GLYPH_ATLAS_SIDE = 4096;

/** How often a tile asks again for a glyph another tile's pictures pushed out before it was held. */
const MAXIMUM_ATTEMPTS = 3;

/** Draws the pictures of glyphs, in their order (`WorkerTilePipeline.drawGlyphs`). */
export type DrawSystemGlyphs = (glyphs: SystemGlyph[]) => Promise<SystemGlyphPicture[]>;

/** The glyphs a tile holds in the atlas, by their names: given back when the tile goes. */
export type SystemGlyphLease = readonly string[];

export class SystemGlyphAtlas {
  readonly texture: GPUTexture;
  private readonly book: GlyphAtlasBook;
  /** The glyphs a worker is drawing now, by name: a second tile that asks for one waits for the first's. */
  private readonly drawing = new Map<string, Promise<void>>();
  private destroyed = false;

  /** Draws the pictures the atlas lacks: the tile workers', set as they start. */
  draw: DrawSystemGlyphs = () => Promise.reject(new Error("no tile worker draws glyphs yet"));

  constructor(
    private readonly device: GPUDevice,
    side = SYSTEM_GLYPH_ATLAS_SIDE,
  ) {
    this.book = new GlyphAtlasBook(side);
    // Zeroed by the device: the corner a glyph the atlas cannot show is drawn from stays empty.
    this.texture = device.createTexture({
      label: "label glyph atlas",
      size: [this.book.side, this.book.side],
      format: "r8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  /** The glyphs that have a picture in the atlas. */
  get glyphCount(): number {
    return this.book.glyphCount;
  }

  /**
   * Holds the glyphs of a prepared tile's names and moves its vertices to
   * them, in the arena, before the tile is uploaded. A tile whose
   * metadata cannot be read is left as it is: the upload reports it.
   * @returns the tile's hold of its glyphs.
   */
  async place(prepared: PreparedTilePayload): Promise<SystemGlyphLease> {
    const meta = readPreparedTileMeta(prepared.meta);
    if (meta === undefined) return [];
    let labels;
    try {
      labels = readLabelSpans(meta);
    } catch {
      return [];
    }
    const texts = (prepared.meta as { glyphTexts?: unknown }).glyphTexts;
    const tileTexts: readonly string[] = Array.isArray(texts) ? (texts as string[]) : [];
    const stride = labelVertexLayout.stride;
    // The slots whose vertices are glyphs.
    const spans = [...labels.glyphRuns, labels.roadGlyphs, labels.surfaceGlyphs]
      .filter((span) => span.vertexCount > 0 && span.vertexOffset + span.vertexCount * stride <= prepared.arena.byteLength)
      .map((span) => new Uint8Array(prepared.arena, span.vertexOffset, span.vertexCount * stride));
    if (spans.length === 0) return [];

    // The glyphs the vertices name, each once.
    const names = new Map<number, string | undefined>();
    const glyphs = new Map<string, SystemGlyph>();
    for (const span of spans) {
      for (const key of glyphKeys(span)) {
        if (names.has(key)) continue;
        const glyph = systemGlyphOfKey(key, tileTexts);
        const name = glyph === undefined ? undefined : systemGlyphName(glyph);
        names.set(key, name);
        if (glyph !== undefined && name !== undefined) glyphs.set(name, glyph);
      }
    }

    // Each glyph held once, the ones not in yet drawn first.
    const corners = new Map<string, number>();
    let waiting = [...glyphs.keys()];
    for (let attempt = 0; attempt < MAXIMUM_ATTEMPTS && waiting.length > 0; attempt++) {
      const absent: string[] = [];
      for (const name of waiting) {
        const corner = this.book.hold(name);
        if (corner === ABSENT) absent.push(name);
        else if (corner >= 0) corners.set(name, corner);
      }
      waiting = absent;
      if (waiting.length === 0 || attempt + 1 === MAXIMUM_ATTEMPTS) break;
      await this.drawAll(waiting.map((name) => [name, glyphs.get(name)!]));
      if (this.destroyed) return [];
    }

    const keys = Uint32Array.from(names.keys());
    const keyCorners = Int32Array.from(keys, (key) => {
      const name = names.get(key);
      return name === undefined ? ABSENT : (corners.get(name) ?? ABSENT);
    });
    for (const span of spans) placeGlyphs(span, this.book.side, keys, keyCorners);
    return [...corners.keys()];
  }

  /** Gives back a tile's hold of its glyphs. */
  release(lease: SystemGlyphLease): void {
    if (this.destroyed) return;
    for (const name of lease) this.book.release(name);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.book.free();
    this.texture.destroy();
  }

  /** Has every glyph of `wanted` drawn and taken in: the ones another tile asked for already are waited for. */
  private async drawAll(wanted: readonly (readonly [string, SystemGlyph])[]): Promise<void> {
    const pending: Promise<void>[] = [];
    const mine: (readonly [string, SystemGlyph])[] = [];
    for (const entry of wanted) {
      const inFlight = this.drawing.get(entry[0]);
      if (inFlight !== undefined) pending.push(inFlight);
      else mine.push(entry);
    }
    if (mine.length > 0) {
      const drawn = this.draw(mine.map(([, glyph]) => glyph)).then(
        (pictures) => {
          if (this.destroyed) return;
          mine.forEach(([name], index) => this.take(name, pictures[index]));
        },
        // A picture that did not come is asked for again by the next tile that names the glyph.
        (error: unknown) => {
          if (this.destroyed || String(error).includes("the tile workers stopped")) return;
          console.error(`ImmersiveMap could not draw its text: ${String(error)}`);
        },
      );
      const settled = drawn.finally(() => {
        for (const [name] of mine) this.drawing.delete(name);
      });
      for (const [name] of mine) this.drawing.set(name, settled);
      pending.push(settled);
    }
    await Promise.all(pending);
  }

  /** Takes a picture just drawn into the atlas, held by nothing yet. */
  private take(name: string, picture: SystemGlyphPicture | undefined): void {
    const width = picture?.width ?? 0;
    const height = picture?.height ?? 0;
    const whole = picture !== undefined && width > 0 && height > 0 && picture.pixels.length === width * height;
    const corner = this.book.place(name, whole ? width : 0, whole ? height : 0);
    if (corner < 0 || !whole) return;
    this.device.queue.writeTexture(
      { texture: this.texture, origin: [corner & 0xffff, corner >>> 16] },
      picture.pixels,
      { bytesPerRow: width, rowsPerImage: height },
      [width, height],
    );
  }
}

/** `GlyphAtlasBook.hold`'s answer for a glyph still to be drawn. */
const ABSENT = -1;
