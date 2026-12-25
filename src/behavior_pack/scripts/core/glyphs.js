// Glyph pictures for the photo viewers (spec §9; v0.2: docs/v0.2-PLAN.md "P — the picture") — pure (no Minecraft
// imports). Tests: tests/unit/glyphs.test.mjs.
//
// Font pages of the add-on RP (font/glyph_<page>.png; tools/assets/sheets.py draws them):
//  * true colour (v0.2) — U+E200 + a TC code (core/develop.js): pages E2–F1 hold the 4096 rgb444 colours on the
//    perceptual levels, page F2 the 256 greys (U+F200 = U+E200 + 4096): a developed picture and a P2 snapshot;
//  * the added colours (v0.3) — U+E200 + a code of core/photo/palette.js: pages F3, F4, F6, F7 and F8, 1,280 colours of
//    a P3 picture. Codes 4864–5119 would be page F5 and are no codes (palette.js never gives one, tcChar refuses it);
//  * v0.1 — page F5, U+F500 + a DISPLAY256 index: the P1 pictures of v0.1 snapshots (their v0.1 simple tier, page F6,
//    is retired: they are drawn like this, "fine"; since v0.3 that page number holds added colours).
// Every glyph is a 9×10 ink square in a 16×16 cell. Geometry (F10, retail 1.26.70.3): 1 sheet texel ≈ 1 GUI px; line
// pitch 10 texels; a 1-texel gap after every glyph: advance = trimmed opaque width + 1 = 10. A picture is h lines of w
// glyphs, shown by the server_form picture labels at the scale of its width (PICTURE_SCALES): every picture is
// 192 GUI px wide (80 × 10 × 0.24 = 120 × 10 × 0.16 = 160 × 10 × 0.12 = 240 × 10 × 0.08), inside the ~200 GUI px form body (a longer
// line would wrap with a hyphen). Ink fills the whole 10-texel pitch, and content taller than a line is covered by the
// next one, so nothing may sit above or below a picture row on its line. The 1-texel gaps are closed by a second label
// shifted by half an advance (stage-2 render spike; ui_codes.js / tools/assets/ui.py).
// No '§' ever appears inside a picture: every glyph is in U+E200–U+F8FF, and rows are joined with a
// bare "\n" (a colour code would carry across lines, and '§' + a glyph would be eaten as a formatting code).
// The trailing line: a picture text ends with "\n " (a last line holding one space), as the R3 render probe
// (spikes/stage0/render, op view) does, so the last picture row is never the last line of the label — a body's final
// line can be cut at the label's bottom edge and a bare trailing "\n" may be trimmed.

import { CODE_COUNT } from "./photo/palette.js";

/** U+E200 + TC code: the true-colour pages E2–F1, the grey page F2 (core/develop.js TC_GLYPH_BASE) and v0.3's added pages. */
export const TC_BASE = 0xe200;
/** How many true-colour glyphs v0.2 has (core/develop.js TC_COUNT): the codes from here on are v0.3's added colours. */
export const TC_GLYPHS = 4352;
/** U+F500 + DISPLAY256 index: v0.1's P1 pictures. */
export const FINE_BASE = 0xf500;
/** The code that would be the first glyph of page F5: it and the 255 after it are no codes. */
const P1_PAGE = FINE_BASE - TC_BASE;
/** Whether a whole number is a code with a glyph of its own. @param {number} c */
const isCode = (c) => c >= 0 && c < CODE_COUNT && (c < P1_PAGE || c > P1_PAGE + 255);
/** F10: advance = trimmed ink width + 1 (every picture glyph is 9 wide). */
export const FINE_ADVANCE = 10;
/** F10: line pitch in texels (= GUI px at scale 1). */
export const LINE_PITCH = 10;
/**
 * The picture label's font_scale_factor by the picture's width (the RP ui/server_form.json has one label pair per
 * entry): each picture 192 GUI px wide, ≈ 960×720 screen px on a phone (render spike: 12 / 8 / 6 px per pixel, 4 at 240).
 * @type {Readonly<Record<number, number>>}
 */
export const PICTURE_SCALES = Object.freeze({ 80: 0.24, 96: 0.2, 120: 0.16, 160: 0.12, 240: 0.08 });
/** The scale of an 80-wide picture (v0.1's only one). */
export const FINE_SCALE = PICTURE_SCALES[80];
/** A picture's width on screen in GUI px (w × advance × its scale). */
export const PICTURE_WIDTH = 192;
/** The usable width of an ActionForm body in GUI px (F10: ~200; §9 measures ~201×167). */
export const BODY_WIDTH = 200;
/** Appended after the last picture row (see above). */
export const TRAILING_LINE = "\n ";

/**
 * The label scale for a picture `w` glyphs wide, or undefined when no label pair draws that width.
 * @param {number} w
 * @returns {number | undefined}
 */
export function pictureScale(w) {
    return Object.prototype.hasOwnProperty.call(PICTURE_SCALES, w) ? PICTURE_SCALES[w] : undefined;
}

/**
 * The glyph of a DISPLAY256 index (a v0.1 P1 picture).
 * @param {number} idx 0–255
 * @returns {string}
 */
export function fineChar(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx > 255) throw new RangeError(`fine glyph: index ${String(idx)}`);
    return String.fromCharCode(FINE_BASE + idx);
}

/**
 * The glyph of a TC code (a true-colour picture).
 * @param {number} code 0 … CODE_COUNT − 1 without page F5's 4864–5119
 * @returns {string}
 */
export function tcChar(code) {
    if (!Number.isInteger(code) || !isCode(code)) throw new RangeError(`true-colour glyph: code ${String(code)}`);
    return String.fromCharCode(TC_BASE + code);
}

/**
 * Lines of glyphs from row-major values: `perLine` glyphs per line, glyph = base + value.
 * @param {ArrayLike<number>} values
 * @param {number} perLine
 * @param {number} base FINE_BASE or TC_BASE
 * @param {(v: number) => boolean} known whether a whole number has a glyph
 * @returns {string[]}
 */
function rowsOf(values, perLine, base, known) {
    if (!Number.isInteger(perLine) || perLine <= 0) throw new RangeError(`glyph rows: ${String(perLine)} per line`);
    if (!values || values.length % perLine !== 0) throw new RangeError(`glyph rows: ${values ? values.length : 0} values is not whole lines of ${perLine}`);
    /** @type {string[]} */
    const out = [];
    const codes = new Array(perLine);
    for (let o = 0; o < values.length; o += perLine) {
        for (let x = 0; x < perLine; x++) {
            const v = values[o + x];
            if (!Number.isInteger(v) || !known(v)) throw new RangeError(`glyph rows: value ${String(v)} at ${o + x}`);
            codes[x] = base + v;
        }
        out.push(String.fromCharCode(...codes));
    }
    return out;
}

/**
 * A v0.1 picture as lines: h lines of w glyphs U+F500 + index.
 * @param {ArrayLike<number>} indices w·h DISPLAY256 indices, row-major
 * @param {number} w @param {number} h
 * @returns {string[]}
 */
export function fineRows(indices, w, h) {
    if (!indices || indices.length !== w * h) throw new RangeError(`fine rows: ${indices ? indices.length : 0} indices, expected ${w}×${h}`);
    return rowsOf(indices, w, FINE_BASE, (v) => v >= 0 && v < 256);
}

/**
 * A true-colour picture as lines: h lines of w glyphs U+E200 + code.
 * @param {ArrayLike<number>} codes w·h TC codes, row-major
 * @param {number} w @param {number} h
 * @returns {string[]}
 */
export function tcRows(codes, w, h) {
    if (!codes || codes.length !== w * h) throw new RangeError(`true-colour rows: ${codes ? codes.length : 0} codes, expected ${w}×${h}`);
    return rowsOf(codes, w, TC_BASE, isCode);
}

/**
 * A picture body: the lines joined with "\n", then TRAILING_LINE.
 * @param {readonly string[]} rows
 * @returns {string}
 */
export function pictureText(rows) {
    return rows.join("\n") + TRAILING_LINE;
}

/** A v0.1 picture's body. @param {ArrayLike<number>} indices @param {number} w @param {number} h @returns {string} */
export function fineText(indices, w, h) {
    return pictureText(fineRows(indices, w, h));
}

/** A true-colour picture's body. @param {ArrayLike<number>} codes @param {number} w @param {number} h @returns {string} */
export function tcText(codes, w, h) {
    return pictureText(tcRows(codes, w, h));
}

/**
 * Advance of one glyph in sheet texels (F10): 10 on the picture pages (E2–F8), undefined for any other character
 * (the game's own font: not measured here).
 * @param {string} ch one character
 * @returns {number | undefined}
 */
export function glyphAdvance(ch) {
    return glyphValue(ch) ? FINE_ADVANCE : undefined;
}

/**
 * Width of a line of picture glyphs in GUI px: the sum of the advances × the label's font scale. Throws RangeError on
 * a character that isn't a picture glyph.
 * @param {string} line
 * @param {number} [scale] 1 for a plain body, the picture label's scale otherwise
 * @returns {number}
 */
export function lineWidth(line, scale = 1) {
    let w = 0;
    for (const ch of line) {
        const a = glyphAdvance(ch);
        if (a === undefined) throw new RangeError(`line width: U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()} is not a picture glyph`);
        w += a;
    }
    return w * scale;
}

/**
 * Height of a picture body in GUI px: lines × pitch × scale (the trailing line counts).
 * @param {string} text
 * @param {number} [scale]
 * @returns {number}
 */
export function textHeight(text, scale = 1) {
    return text.split("\n").length * LINE_PITCH * scale;
}

/**
 * The page and value of a picture glyph: "tc" (a TC code) or "fine" (a v0.1 DISPLAY256 index), or undefined.
 * @param {string} ch
 * @returns {{ page: "tc" | "fine", value: number } | undefined}
 */
export function glyphValue(ch) {
    const c = typeof ch === "string" ? ch.charCodeAt(0) : NaN;
    if (c >= FINE_BASE && c <= FINE_BASE + 255) return { page: "fine", value: c - FINE_BASE };
    if (isCode(c - TC_BASE)) return { page: "tc", value: c - TC_BASE };
    return undefined;
}

/**
 * Reads a picture body back into its values (tests and the forms renderer): the lines before the trailing line, each
 * glyph's value. Returns null when the text isn't one page family's glyphs in equal lines.
 * @param {string} text
 * @returns {{ page: "tc" | "fine", w: number, lines: number, values: Uint16Array } | null}
 */
export function parsePicture(text) {
    if (typeof text !== "string" || !text.endsWith(TRAILING_LINE)) return null;
    const rows = text.slice(0, text.length - TRAILING_LINE.length).split("\n");
    const w = rows[0].length;
    if (!w) return null;
    const first = glyphValue(rows[0][0]);
    if (!first) return null;
    const values = new Uint16Array(w * rows.length);
    for (let l = 0; l < rows.length; l++) {
        if (rows[l].length !== w) return null;
        for (let x = 0; x < w; x++) {
            const g = glyphValue(rows[l][x]);
            if (!g || g.page !== first.page) return null;
            values[l * w + x] = g.value;
        }
    }
    return { page: first.page, w, lines: rows.length, values };
}
