// Glyph pictures for the photo viewers (spec §9) — pure (no Minecraft imports). Tests: tests/unit/glyphs.test.mjs.
//
// Two rare font pages of the add-on RP (font/glyph_F5.png, glyph_F6.png; tools/make-assets.py draws them from the
// palettes):
//  * fine   — page F5: one glyph per pixel, U+F500 + DISPLAY256 index; a 9×10 ink square in a 16×16 cell;
//             w glyphs per line (80 for 80×60), h lines; shown in the server_form label at font_scale_factor 0.24;
//  * simple — page F6: one glyph per two pixels stacked, U+F600 + (top·16 + bottom) PAL16 indices; a 4×10 ink
//             (two 4×5 pixels); 36 glyphs per line, ceil(27/2) = 14 lines, in a plain form body (no JSON UI).
// Geometry (F10, retail 1.26.70.3): 1 sheet texel ≈ 1 GUI px; line pitch 10 texels; a 1-texel gap after every
// glyph: advance = trimmed opaque width + 1 → F5 advance 10, F6 advance 5. A line therefore spans
// glyphs × advance × scale: fine 80 × 10 × 0.24 = 192 GUI px, simple 36 × 5 = 180 GUI px — inside the ~200 GUI px
// form body (a longer line would wrap with a hyphen). Ink fills the whole 10-texel pitch, and content taller than a
// line is covered by the next one, so nothing may sit above or below a picture row on its line.
// No '§' ever appears inside a picture: every glyph is in U+F500–U+F6FF, and rows are joined with a bare "\n"
// (a colour code would carry across lines, and '§' + a glyph would be eaten as a formatting code).
// The trailing line: a picture text ends with "\n " (a last line holding one space), as the R3 render probe
// (spikes/stage0/render, op view) does, so the last picture row is never the last line of the label — a body's
// final line can be cut at the label's bottom edge and a bare trailing "\n" may be trimmed. R3 confirms it on
// retail; set TRAILING_LINE to "" if it shows the line is not needed.

export const FINE_BASE = 0xf500;
export const SIMPLE_BASE = 0xf600;
/** F10: advance = trimmed ink width + 1. */
export const FINE_ADVANCE = 10;
export const SIMPLE_ADVANCE = 5;
/** F10: line pitch in texels (= GUI px at scale 1). */
export const LINE_PITCH = 10;
/** The fine picture label's font_scale_factor (RP ui/server_form.json modification, §9). */
export const FINE_SCALE = 0.24;
/** The usable width of an ActionForm body in GUI px (F10: ~200; §9 measures ~201×167). */
export const BODY_WIDTH = 200;
/** Appended after the last picture row (see above). */
export const TRAILING_LINE = "\n ";

/**
 * The fine glyph of a DISPLAY256 index.
 * @param {number} idx 0–255
 * @returns {string}
 */
export function fineChar(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx > 255) throw new RangeError(`fine glyph: index ${String(idx)}`);
    return String.fromCharCode(FINE_BASE + idx);
}

/**
 * The simple glyph of a PAL16 pair byte (top·16 + bottom).
 * @param {number} pair 0–255
 * @returns {string}
 */
export function simpleChar(pair) {
    if (!Number.isInteger(pair) || pair < 0 || pair > 255) throw new RangeError(`simple glyph: pair ${String(pair)}`);
    return String.fromCharCode(SIMPLE_BASE + pair);
}

/**
 * Lines of glyphs from row-major bytes: `perLine` glyphs per line.
 * @param {ArrayLike<number>} bytes
 * @param {number} perLine
 * @param {number} base FINE_BASE or SIMPLE_BASE
 * @returns {string[]}
 */
function rowsOf(bytes, perLine, base) {
    if (!Number.isInteger(perLine) || perLine <= 0) throw new RangeError(`glyph rows: ${String(perLine)} per line`);
    if (!bytes || bytes.length % perLine !== 0) throw new RangeError(`glyph rows: ${bytes ? bytes.length : 0} bytes is not whole lines of ${perLine}`);
    /** @type {string[]} */
    const out = [];
    const codes = new Array(perLine);
    for (let o = 0; o < bytes.length; o += perLine) {
        for (let x = 0; x < perLine; x++) {
            const v = bytes[o + x];
            if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError(`glyph rows: byte ${String(v)} at ${o + x}`);
            codes[x] = base + v;
        }
        out.push(String.fromCharCode(...codes));
    }
    return out;
}

/**
 * The fine picture as lines: h lines of w glyphs U+F500 + index.
 * @param {ArrayLike<number>} indices w·h DISPLAY256 indices, row-major
 * @param {number} w @param {number} h
 * @returns {string[]}
 */
export function fineRows(indices, w, h) {
    if (!indices || indices.length !== w * h) throw new RangeError(`fine rows: ${indices ? indices.length : 0} indices, expected ${w}×${h}`);
    return rowsOf(indices, w, FINE_BASE);
}

/**
 * The simple picture as lines: one line per pair row, w glyphs U+F600 + pair.
 * @param {ArrayLike<number>} pairs w·lines pair bytes (develop.js pal16Pairs)
 * @param {number} w glyphs per line (36)
 * @returns {string[]}
 */
export function simpleRows(pairs, w) {
    return rowsOf(pairs, w, SIMPLE_BASE);
}

/**
 * A picture body: the lines joined with "\n", then TRAILING_LINE.
 * @param {readonly string[]} rows
 * @returns {string}
 */
export function pictureText(rows) {
    return rows.join("\n") + TRAILING_LINE;
}

/** The fine picture body. @param {ArrayLike<number>} indices @param {number} w @param {number} h @returns {string} */
export function fineText(indices, w, h) {
    return pictureText(fineRows(indices, w, h));
}

/** The simple picture body. @param {ArrayLike<number>} pairs @param {number} w @returns {string} */
export function simpleText(pairs, w) {
    return pictureText(simpleRows(pairs, w));
}

/**
 * Advance of one glyph in sheet texels (F10): 10 on page F5, 5 on page F6, undefined for any other character
 * (the game's own font: not measured here).
 * @param {string} ch one character
 * @returns {number | undefined}
 */
export function glyphAdvance(ch) {
    const c = ch.charCodeAt(0);
    if (c >= FINE_BASE && c <= FINE_BASE + 255) return FINE_ADVANCE;
    if (c >= SIMPLE_BASE && c <= SIMPLE_BASE + 255) return SIMPLE_ADVANCE;
    return undefined;
}

/**
 * Width of a line of picture glyphs in GUI px: the sum of the advances × the label's font scale. Throws RangeError on
 * a character that isn't a picture glyph.
 * @param {string} line
 * @param {number} [scale] 1 for a plain body, FINE_SCALE for the fine label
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
 * The DISPLAY256 index (fine) or pair byte (simple) of a picture glyph, or undefined.
 * @param {string} ch
 * @returns {{ page: "fine" | "simple", value: number } | undefined}
 */
export function glyphValue(ch) {
    const c = ch.charCodeAt(0);
    if (c >= FINE_BASE && c <= FINE_BASE + 255) return { page: "fine", value: c - FINE_BASE };
    if (c >= SIMPLE_BASE && c <= SIMPLE_BASE + 255) return { page: "simple", value: c - SIMPLE_BASE };
    return undefined;
}

/**
 * Reads a picture body back into its bytes (tests and the forms renderer): the lines before the trailing line,
 * each glyph's value. Returns null when the text isn't one page's glyphs in equal lines.
 * @param {string} text
 * @returns {{ page: "fine" | "simple", w: number, lines: number, bytes: Uint8Array } | null}
 */
export function parsePicture(text) {
    if (typeof text !== "string" || !text.endsWith(TRAILING_LINE)) return null;
    const rows = text.slice(0, text.length - TRAILING_LINE.length).split("\n");
    const w = rows[0].length;
    if (!w) return null;
    const first = glyphValue(rows[0][0]);
    if (!first) return null;
    const bytes = new Uint8Array(w * rows.length);
    for (let l = 0; l < rows.length; l++) {
        if (rows[l].length !== w) return null;
        for (let x = 0; x < w; x++) {
            const g = glyphValue(rows[l][x]);
            if (!g || g.page !== first.page) return null;
            bytes[l * w + x] = g.value;
        }
    }
    return { page: first.page, w, lines: rows.length, bytes };
}
