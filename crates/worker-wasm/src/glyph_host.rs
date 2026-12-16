// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

//! The worker's canvas as the host of the core's system glyphs
//! (`system_glyphs::SystemGlyphSource`, the web's `CoreTextGlyphSource`):
//! the map's text in every script the system has a font for.
//!
//! A browser draws text with the system's fonts and tells how wide it is,
//! but names no glyph of a font. The core cuts a line into the pieces such
//! a host draws whole, and the canvas (`CanvasGlyphHost`, the worker's
//! TypeScript) measures each piece and says where its picture lies.
//! Nothing is drawn here: the pictures are drawn when a tile first shows
//! them (`glyphDistanceField`), into the atlas the main thread keeps.
//!
//! The pieces of more than one character are numbered in the list of the
//! tile being parsed (`Numbering::PerTile`), which goes with the tile
//! across the worker's boundary and into the cache of prepared tiles: a
//! number of the source's own list would mean nothing in another worker
//! or after a reload. The main thread reads the keys back
//! (`labels/glyphs/system-glyph-atlas.ts`).

use wasm_bindgen::prelude::*;

pub use system_glyphs::{DISTANCE_RANGE, EM_TEXELS, Numbering};

#[wasm_bindgen]
extern "C" {
    /// The worker's canvas (`worker/system-glyph-canvas.ts`).
    #[wasm_bindgen(js_name = GlyphHost)]
    pub type CanvasGlyphHost;

    /// A piece's advance and the box of its picture from its place on the
    /// baseline, y up, in pixels at the atlas's em: advance, left, bottom,
    /// right, top. The box is whole pixels and has the picture's margin.
    /// It is empty for a piece that draws nothing.
    #[wasm_bindgen(method)]
    fn measure(this: &CanvasGlyphHost, text: &str, bold: bool) -> Vec<f32>;

    /// The starts of the words of a text, as UTF-16 offsets.
    #[wasm_bindgen(method, js_name = wordStarts)]
    fn word_starts(this: &CanvasGlyphHost, text: &str) -> Vec<u32>;

    /// The height of a line in ems.
    #[wasm_bindgen(method, js_name = lineHeight)]
    fn line_height(this: &CanvasGlyphHost, bold: bool) -> f32;

    /// What tells this system's fonts from another's.
    #[wasm_bindgen(method, getter)]
    fn identity(this: &CanvasGlyphHost) -> String;
}

/// The canvas as the core's source holds it. A worker has one thread, so
/// the JavaScript object never leaves it.
pub struct Host(pub CanvasGlyphHost);
// SAFETY: a Wasm module of a worker runs on that worker's one thread.
unsafe impl Send for Host {}
unsafe impl Sync for Host {}

impl system_glyphs::GlyphHost for Host {
    fn measure(&self, text: &str, bold: bool) -> [f32; 5] {
        // A measure that is not five numbers draws nothing.
        self.0.measure(text, bold).try_into().unwrap_or([f32::NAN; 5])
    }

    fn word_starts(&self, text: &str) -> Vec<u32> {
        self.0.word_starts(text)
    }

    fn line_height(&self, bold: bool) -> f32 {
        self.0.line_height(bold)
    }

    fn identity(&self) -> String {
        self.0.identity()
    }
}

/// The system's glyphs as the worker's parser sets the names with them.
pub type SystemGlyphSource = system_glyphs::SystemGlyphSource<Host>;
