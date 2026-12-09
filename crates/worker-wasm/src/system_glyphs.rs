// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

//! The glyphs of the system's fonts as a browser gives them (the web's
//! `CoreTextGlyphSource`): the map's text in every script the system has a
//! font for.
//!
//! A browser draws text with the system's fonts and tells how wide it is,
//! but names no glyph of a font. So a glyph here is a piece of text the
//! worker's canvas draws whole: a character with its marks, or a whole
//! word of a script whose letters join, which the browser shapes as it
//! draws it. Those are the units of a line already (`ShapedGlyph::unit`),
//! so a road name bends between them as it does in the Swift engine.
//!
//! The canvas is the host's (`GlyphHost`, the worker's TypeScript): it
//! measures a piece and says where its picture lies. Nothing is drawn
//! here: the pictures are drawn when a tile first shows them
//! (`glyphDistanceField`), into the atlas the main thread keeps.
//!
//! A piece of one character is named by the character, under its weight's
//! face (0 bold, 1 thin). A longer one is named by its place in the list
//! of the tile being parsed (`take_tile_texts`), which goes with the tile,
//! under the faces after those (2 bold, 3 thin). The main thread reads the
//! keys back (`labels/glyphs/system-glyph-atlas.ts`).

use std::collections::HashMap;
use std::sync::Mutex;

use map_style::adaptation::GlyphCoverage;
use map_style::style::LabelFontWeight;
use text_layout::glyph_source::scripts;
use text_layout::{GlyphAtlasGeometry, GlyphKey, GlyphLineMetrics, GlyphPicture, GlyphSource, ShapedGlyph};
use unicode_bidi::{BidiInfo, Level};
use unicode_segmentation::UnicodeSegmentation;
use wasm_bindgen::prelude::*;

/// Atlas texels per em: the size the canvas sets its font at.
pub const EM_TEXELS: f32 = 48.0;
/// The width of the distance field's range in texels. Half of it lies
/// outside a glyph, which is how wide a halo can be drawn: a sixth of the
/// text's size.
pub const DISTANCE_RANGE: f32 = 16.0;

/// The faces of the pieces of more than one character, after the two of
/// the single characters (the weight's own number).
const TEXT_FACE: u32 = 2;

#[wasm_bindgen]
extern "C" {
    /// The worker's canvas (`worker/system-glyphs.ts`).
    pub type GlyphHost;

    /// A piece's advance and the box of its picture from its place on the
    /// baseline, y up, in pixels at the atlas's em: advance, left, bottom,
    /// right, top. The box is whole pixels and has the picture's margin.
    /// It is empty for a piece that draws nothing.
    #[wasm_bindgen(method)]
    fn measure(this: &GlyphHost, text: &str, bold: bool) -> Vec<f32>;

    /// The starts of the words of a text, as UTF-16 offsets.
    #[wasm_bindgen(method, js_name = wordStarts)]
    fn word_starts(this: &GlyphHost, text: &str) -> Vec<u32>;

    /// The height of a line in ems.
    #[wasm_bindgen(method, js_name = lineHeight)]
    fn line_height(this: &GlyphHost, bold: bool) -> f32;

    /// What tells this system's fonts from another's.
    #[wasm_bindgen(method, getter)]
    fn identity(this: &GlyphHost) -> String;
}

/// The host as the layout holds it. A worker has one thread, so the
/// JavaScript object never leaves it.
struct Host(GlyphHost);
// SAFETY: a Wasm module of a worker runs on that worker's one thread.
unsafe impl Send for Host {}
unsafe impl Sync for Host {}

#[derive(Clone, Copy)]
struct Measured {
    advance: f32,
    picture: Option<GlyphPicture>,
}

#[derive(Default)]
struct State {
    measured: [HashMap<String, Measured>; 2],
    /// The same for the plain letters (`is_plain`), by their code point: most of a map's text.
    plain: [Vec<Option<Measured>>; 2],
    tile_texts: Vec<String>,
    tile_text_numbers: HashMap<String, u32>,
}

pub struct SystemGlyphSource {
    host: Host,
    identity: String,
    line_heights: [f32; 2],
    state: Mutex<State>,
}

/// The end of the code points of the plain letters.
const PLAIN_END: u32 = 0x530;

/// Whether a character is a piece by itself wherever it stands, and reads
/// from the left: Latin and Cyrillic with their digits and punctuation,
/// but not the marks that join the letter before them.
fn is_plain(c: char) -> bool {
    let c = c as u32;
    (0x20..0x300).contains(&c) && c != 0xad || (0x400..PLAIN_END).contains(&c) && !(0x483..=0x489).contains(&c)
}

fn weight_number(weight: LabelFontWeight) -> usize {
    match weight {
        LabelFontWeight::Bold => 0,
        LabelFontWeight::Thin => 1,
    }
}

/// Whether a character reads from the right, roughly: enough to know a
/// line needs its order worked out.
fn reads_from_the_right(c: char) -> bool {
    matches!(c as u32, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF | 0x10800..=0x10FFF | 0x1E800..=0x1EFFF)
}

impl SystemGlyphSource {
    pub fn new(host: GlyphHost) -> SystemGlyphSource {
        let identity = host.identity();
        let line_heights = [host.line_height(true), host.line_height(false)].map(|height| if height.is_finite() && height > 0.0 { height } else { 1.2 });
        SystemGlyphSource { host: Host(host), identity, line_heights, state: Mutex::new(State::default()) }
    }

    /// Forgets the pieces the last tile named: the next tile's list starts empty.
    pub fn begin_tile(&self) {
        let mut state = self.state.lock().expect("one thread");
        state.tile_texts.clear();
        state.tile_text_numbers.clear();
    }

    /// The pieces of more than one character the tile's glyphs name, by their number.
    pub fn take_tile_texts(&self) -> Vec<String> {
        let mut state = self.state.lock().expect("one thread");
        state.tile_text_numbers.clear();
        std::mem::take(&mut state.tile_texts)
    }

    /// A plain letter's measure, kept by its code point.
    fn measured_plain(&self, state: &mut State, letter: char, weight: LabelFontWeight) -> Measured {
        let table = &mut state.plain[weight_number(weight)];
        if table.is_empty() {
            table.resize(PLAIN_END as usize, None);
        }
        if let Some(known) = table[letter as usize] {
            return known;
        }
        let measured = self.measure(letter.encode_utf8(&mut [0; 4]), weight);
        state.plain[weight_number(weight)][letter as usize] = Some(measured);
        measured
    }

    fn measured(&self, state: &mut State, text: &str, weight: LabelFontWeight) -> Measured {
        if let Some(known) = state.measured[weight_number(weight)].get(text) {
            return *known;
        }
        let measured = self.measure(text, weight);
        state.measured[weight_number(weight)].insert(text.to_owned(), measured);
        measured
    }

    fn measure(&self, text: &str, weight: LabelFontWeight) -> Measured {
        let values = self.host.0.measure(text, weight == LabelFontWeight::Bold);
        match values[..] {
            [advance, left, bottom, right, top] => {
                let picture = (right > left && top > bottom).then_some(GlyphPicture {
                    plane: [left / EM_TEXELS, bottom / EM_TEXELS, right / EM_TEXELS, top / EM_TEXELS],
                    texels: [right - left, top - bottom],
                    atlas_uv: None,
                });
                Measured { advance: advance / EM_TEXELS, picture }
            }
            _ => Measured { advance: 0.25, picture: None },
        }
    }

    fn key(state: &mut State, text: &str, weight: LabelFontWeight) -> GlyphKey {
        let face = weight_number(weight) as u32;
        let mut characters = text.chars();
        if let (Some(only), None) = (characters.next(), characters.next()) {
            return GlyphKey::new(face, only as u32);
        }
        let number = match state.tile_text_numbers.get(text) {
            Some(number) => *number,
            None => {
                let number = state.tile_texts.len() as u32;
                state.tile_texts.push(text.to_owned());
                state.tile_text_numbers.insert(text.to_owned(), number);
                number
            }
        };
        GlyphKey::new(TEXT_FACE + face, number)
    }
}

/// The pieces of a line in the order of the text, with where each starts
/// (in bytes) and whether any of them joins its letters: a character with
/// its marks, or the whole run of characters of a script that joins them.
fn pieces(line: &str) -> (Vec<(usize, String)>, bool) {
    let mut pieces: Vec<(usize, String)> = Vec::new();
    let mut previous_joins = false;
    let mut any_joins = false;
    for (start, cluster) in line.grapheme_indices(true) {
        let joins = cluster.chars().any(scripts::joins_letters);
        match pieces.last_mut() {
            Some((_, piece)) if joins && previous_joins => piece.push_str(cluster),
            _ => pieces.push((start, cluster.to_owned())),
        }
        previous_joins = joins;
        any_joins = any_joins || joins;
    }
    (pieces, any_joins)
}

/// The order the pieces stand in from the left of the line, each with
/// whether it reads from the right: the order of the text, but for the
/// runs that read from the right.
fn visual_order(line: &str, pieces: &[(usize, String)]) -> Vec<(usize, bool)> {
    if !line.chars().any(reads_from_the_right) {
        return (0..pieces.len()).map(|index| (index, false)).collect();
    }
    let info = BidiInfo::new(line, None);
    let levels: Vec<Level> = pieces.iter().map(|(start, _)| info.levels[*start]).collect();
    BidiInfo::reorder_visual(&levels).into_iter().map(|index| (index, levels[index].is_rtl())).collect()
}

/// The pairs of brackets, each of which is drawn as the other in a run
/// that reads from the right: it opens toward the text it holds.
const MIRRORED: [(char, char); 10] =
    [('(', ')'), ('[', ']'), ('{', '}'), ('<', '>'), ('«', '»'), ('‹', '›'), ('⟨', '⟩'), ('（', '）'), ('［', '］'), ('《', '》')];

/// The character a bracket is drawn as in a run that reads from the right.
fn mirrored(c: char) -> Option<char> {
    MIRRORED.iter().find_map(|&(open, close)| if c == open { Some(close) } else if c == close { Some(open) } else { None })
}

impl GlyphSource for SystemGlyphSource {
    fn shape(&self, text: &str, weight: LabelFontWeight, letter_spacing: f32, glyphs: &mut Vec<ShapedGlyph>) {
        let line: std::borrow::Cow<'_, str> = if text.contains('\n') { text.replace('\n', "").into() } else { text.into() };
        if line.is_empty() {
            return;
        }
        // Latin and Cyrillic, most of a map's text: every letter is a piece, in the order written.
        if line.chars().all(is_plain) {
            let mut state = self.state.lock().expect("one thread");
            let face = weight_number(weight) as u32;
            let mut x = 0.0f32;
            for (unit, letter) in line.chars().enumerate() {
                let measured = self.measured_plain(&mut state, letter, weight);
                let key = if measured.picture.is_some() { GlyphKey::new(face, letter as u32) } else { GlyphKey::default() };
                glyphs.push(ShapedGlyph { key, position: [x, 0.0], advance: measured.advance, picture: measured.picture, unit: unit as i32 });
                x += measured.advance + letter_spacing;
            }
            return;
        }
        let (pieces, any_joins) = pieces(&line);
        // Room between the letters of a script that joins them would take the word apart.
        let letter_spacing = if any_joins { 0.0 } else { letter_spacing };
        let mut state = self.state.lock().expect("one thread");
        let mut x = 0.0f32;
        let mut mirror = [0u8; 4];
        for (unit, (index, from_the_right)) in visual_order(&line, &pieces).into_iter().enumerate() {
            let mut piece = pieces[index].1.as_str();
            // A piece is drawn alone, so the canvas does not turn a bracket to its run.
            if from_the_right {
                let mut characters = piece.chars();
                if let (Some(only), None) = (characters.next(), characters.next())
                    && let Some(other) = mirrored(only)
                {
                    piece = other.encode_utf8(&mut mirror);
                }
            }
            let measured = self.measured(&mut state, piece, weight);
            let key = match measured.picture {
                Some(_) => Self::key(&mut state, piece, weight),
                None => GlyphKey::default(),
            };
            glyphs.push(ShapedGlyph { key, position: [x, 0.0], advance: measured.advance, picture: measured.picture, unit: unit as i32 });
            x += measured.advance + letter_spacing;
        }
    }

    /// The starts of the words of a script written without spaces, as the
    /// browser's segmenter finds them.
    fn extra_line_breaks(&self, text: &str) -> Vec<usize> {
        if !text.chars().any(scripts::writes_without_spaces) {
            return Vec::new();
        }
        let starts: std::collections::HashSet<u32> = self.host.0.word_starts(text).into_iter().filter(|&start| start > 0).collect();
        if starts.is_empty() {
            return Vec::new();
        }
        // The layout counts in characters.
        let mut breaks = Vec::new();
        let mut utf16_offset = 0u32;
        let mut previous: Option<char> = None;
        for (offset, c) in text.chars().enumerate() {
            if starts.contains(&utf16_offset)
                && let Some(previous) = previous
                && (scripts::writes_without_spaces(previous) || scripts::writes_without_spaces(c))
            {
                breaks.push(offset);
            }
            utf16_offset += c.len_utf16() as u32;
            previous = Some(c);
        }
        breaks
    }

    fn line_metrics(&self, weight: LabelFontWeight) -> GlyphLineMetrics {
        GlyphLineMetrics { em_size: 1.0, line_height: self.line_heights[weight_number(weight)] }
    }

    fn atlas_geometry(&self, _: LabelFontWeight) -> GlyphAtlasGeometry {
        GlyphAtlasGeometry { em_texels: EM_TEXELS, distance_range: DISTANCE_RANGE }
    }

    fn glyph_coverage(&self) -> GlyphCoverage {
        GlyphCoverage::everything()
    }

    /// A system's fonts change with the system and the browser.
    fn prepared_tile_identity(&self) -> String {
        format!("system-{}-{EM_TEXELS}-{DISTANCE_RANGE}", self.identity)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(line: &str) -> Vec<String> {
        pieces(line).0.into_iter().map(|(_, piece)| piece).collect()
    }

    #[test]
    fn a_piece_is_a_character_with_its_marks_or_a_word_that_joins() {
        assert_eq!(texts("ab"), ["a", "b"]);
        assert_eq!(texts("e\u{301}x"), ["e\u{301}", "x"]);
        assert_eq!(texts("北京"), ["北", "京"]);
        assert_eq!(texts("a سلام b"), ["a", " ", "سلام", " ", "b"]);
        assert_eq!(texts("नमस्ते दिल्ली"), ["नमस्ते", " ", "दिल्ली"]);
        assert!(pieces("سلام").1 && !pieces("abc").1);
    }

    #[test]
    fn the_runs_that_read_from_the_right_stand_from_the_right() {
        let order = |line: &str| -> Vec<String> {
            let (pieces, _) = pieces(line);
            visual_order(line, &pieces).into_iter().map(|(index, _)| pieces[index].1.clone()).collect()
        };
        assert_eq!(order("abc"), ["a", "b", "c"]);
        // Two words of Arabic: the second stands to the left of the first.
        assert_eq!(order("شارع الملك"), ["الملك", " ", "شارع"]);
        // Hebrew letters do not join: each is a piece, and they run from the right.
        assert_eq!(order("אבג"), ["ג", "ב", "א"]);
        // A Latin word in a line of Arabic keeps its own order.
        assert_eq!(order("شارع AB"), ["A", "B", " ", "شارع"]);
    }

    #[test]
    fn a_bracket_in_a_run_from_the_right_is_its_pair() {
        assert_eq!(mirrored('('), Some(')'));
        assert_eq!(mirrored('»'), Some('«'));
        assert_eq!(mirrored('a'), None);
        // The brackets round Hebrew letters read from the right, the ones round Latin do not.
        let turned = |line: &str| -> Vec<bool> {
            let (pieces, _) = pieces(line);
            visual_order(line, &pieces).into_iter().filter(|(index, _)| pieces[*index].1 == "(").map(|(_, from_the_right)| from_the_right).collect()
        };
        assert_eq!(turned("אב (גד)"), [true]);
        assert_eq!(turned("ab (cd)"), [false]);
    }
}
