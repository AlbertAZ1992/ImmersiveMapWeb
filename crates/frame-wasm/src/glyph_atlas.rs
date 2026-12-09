// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

//! The atlas of the glyphs drawn as the map shows them, as the main thread
//! keeps it: which glyph lies where and who holds it
//! (`text_layout::glyph_atlas`), and the step that moves a tile's vertices
//! to their glyphs' places (`text_layout::placement`). The texture and the
//! pictures are the TypeScript's (`labels/glyphs/system-glyph-atlas.ts`).
//!
//! A glyph is known here by a string of the host's: its weight and its text.

use text_layout::glyph_atlas::{GlyphAtlasBook as Book, Hold, Placed};
use wasm_bindgen::prelude::*;

/// A glyph still to be drawn.
const ABSENT: i32 = -1;
/// A glyph that draws nothing, or one that was in already.
const NOTHING: i32 = -2;

/// A cell's corner in one number: x in the low 16 bits, y above them.
fn corner(x: u32, y: u32) -> i32 {
    (y << 16 | x) as i32
}

#[wasm_bindgen]
pub struct GlyphAtlasBook {
    inner: Book<String>,
}

#[wasm_bindgen]
impl GlyphAtlasBook {
    /// `side` is the side of the atlas's texture in texels, at most 32768.
    #[wasm_bindgen(constructor)]
    pub fn new(side: u32) -> GlyphAtlasBook {
        GlyphAtlasBook { inner: Book::new(side.min(1 << 15)) }
    }

    #[wasm_bindgen(getter)]
    pub fn side(&self) -> u32 {
        self.inner.side()
    }

    /// The glyphs that have a picture in the atlas.
    #[wasm_bindgen(getter, js_name = glyphCount)]
    pub fn glyph_count(&self) -> u32 {
        self.inner.glyph_count() as u32
    }

    /// One more hold of a glyph: where its picture starts (x in the low 16
    /// bits, y above them), -1 for a glyph still to be drawn, -2 for one
    /// that draws nothing, which is not held.
    pub fn hold(&mut self, key: &str) -> i32 {
        match self.inner.hold(&key.to_owned()) {
            Hold::Held([x, y]) => corner(x as u32, y as u32),
            Hold::Blank => NOTHING,
            Hold::Absent => ABSENT,
        }
    }

    /// Gives back one hold of a glyph.
    pub fn release(&mut self, key: &str) {
        self.inner.release(&key.to_owned());
    }

    /// Takes a picture just drawn in, held by nothing yet, zero by zero
    /// for a glyph with nothing to draw: where its pixels go (as `hold`
    /// answers), -2 when there is nothing to write, -1 when the atlas has
    /// no room for it now.
    pub fn place(&mut self, key: &str, width: u32, height: u32) -> i32 {
        match self.inner.place(key.to_owned(), width, height) {
            Placed::Cell(cell) => corner(cell.x, cell.y),
            Placed::Nothing => NOTHING,
            Placed::NoRoom => ABSENT,
        }
    }
}

/// The glyphs the label vertices name (32 bytes a vertex), each once, in the order they first come.
#[wasm_bindgen(js_name = glyphKeys)]
pub fn glyph_keys(vertices: &[u8]) -> Vec<u32> {
    text_layout::placement::glyph_keys(vertices)
}

/// Moves the vertices' uv to their glyphs' places in an atlas of `side`
/// texels: `keys` are the glyphs and `corners` where each one's picture
/// starts (as `GlyphAtlasBook.hold` answers), a negative number for a
/// glyph the atlas does not show.
#[wasm_bindgen(js_name = placeGlyphs)]
pub fn place_glyphs(vertices: &mut [u8], side: u32, keys: &[u32], corners: &[i32]) {
    let places: std::collections::HashMap<u32, i32> = keys.iter().copied().zip(corners.iter().copied()).collect();
    text_layout::placement::place(vertices, side as f32, |key| match places.get(&key) {
        Some(&corner) if corner >= 0 => Some([(corner & 0xFFFF) as f32, (corner >> 16) as f32]),
        _ => None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_glyph_is_drawn_once_and_held_from_its_corner() {
        let mut book = GlyphAtlasBook::new(256);
        assert_eq!(book.hold("b:a"), ABSENT);
        let placed = book.place("b:a", 40, 50);
        assert_eq!((placed & 0xFFFF, placed >> 16), (0, 4));
        assert_eq!(book.place("b:a", 40, 50), NOTHING);
        assert_eq!(book.hold("b:a"), placed);
        assert_eq!(book.place("b: ", 0, 0), NOTHING);
        assert_eq!(book.hold("b: "), NOTHING);
        assert_eq!(book.glyph_count(), 1);
    }

    #[test]
    fn the_vertices_move_to_the_corners_given() {
        // One vertex of glyph 7, its uv (10, 20) in its own picture.
        let mut vertex = [0u8; 32];
        vertex[8..12].copy_from_slice(&10.0f32.to_le_bytes());
        vertex[12..16].copy_from_slice(&20.0f32.to_le_bytes());
        vertex[20..24].copy_from_slice(&7u32.to_le_bytes());
        assert_eq!(glyph_keys(&vertex), vec![7]);
        place_glyphs(&mut vertex, 1024, &[7], &[corner(502, 236)]);
        assert_eq!(f32::from_le_bytes(vertex[8..12].try_into().unwrap()), 0.5);
        assert_eq!(f32::from_le_bytes(vertex[12..16].try_into().unwrap()), 0.25);
    }
}
