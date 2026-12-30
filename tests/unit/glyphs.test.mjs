// src/behavior_pack/scripts/core/glyphs.js — run: node --test tests/unit/glyphs.test.mjs
// Spec §9 (fine: one glyph per pixel, w per line, no § inside), F10 (advance = trimmed width + 1, pitch 10), §14 (line
// widths inside the body, no §), the trailing line; v0.2 (docs/v0.2-PLAN.md "P"): true-colour glyphs U+E200 + TC code
// (pages E2–F2), v0.1 pictures on page F5, a label scale per picture width (every picture 192 GUI px wide); v0.3
// (docs/v0.3-PLAN.md, area D): the added colours on pages F3, F4, F6, F7, F8 and the 240-wide picture.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    TC_BASE, TC_GLYPHS, FINE_BASE, FINE_ADVANCE, LINE_PITCH, FINE_SCALE, PICTURE_SCALES, PICTURE_WIDTH, BODY_WIDTH,
    TRAILING_LINE, pictureScale, fineChar, tcChar, fineRows, tcRows, fineText, tcText, pictureText, glyphAdvance,
    lineWidth, textHeight, glyphValue, parsePicture,
} from "../../src/behavior_pack/scripts/core/glyphs.js";
import { develop, TC_COUNT, TC_GLYPH_BASE } from "../../src/behavior_pack/scripts/core/develop.js";
import { packPixel, KIND_BLOCK } from "../../src/behavior_pack/scripts/core/pixel.js";
import { PICTURE_SIZES, FRAME_SIZES, P3_SIZES } from "../../src/behavior_pack/scripts/core/codec.js";
import { pictureMarker } from "../../src/behavior_pack/scripts/core/ui_codes.js";
import { CODE_COUNT, EXTRA_COUNT, codeRgb, extraCode } from "../../src/behavior_pack/scripts/core/photo/palette.js";

/** Every DISPLAY256 index, repeated over an 80×60 picture. */
const allIndices = (w = 80, h = 60) => Uint8Array.from({ length: w * h }, (_, i) => (i * 37 + (i >> 8)) & 255);
/** TC codes over every page (colours and greys), w×h. */
const allCodes = (w = 160, h = 120) => Uint16Array.from({ length: w * h }, (_, i) => (i * 97 + (i >> 5)) % TC_COUNT);
/** A body has ~167 GUI px of height before it scrolls (§9: ~201×167). */
const BODY_HEIGHT = 167;

test("pages and geometry: true colour at U+E200 + code (E2–F2), v0.1 pictures at U+F500; advance 10, pitch 10", () => {
    assert.equal(TC_BASE, 0xe200);
    assert.equal(TC_BASE, TC_GLYPH_BASE);
    assert.equal(TC_GLYPHS, TC_COUNT);
    assert.equal(FINE_BASE, 0xf500);
    assert.ok(TC_BASE + TC_GLYPHS <= FINE_BASE, "the true-colour pages end before F5");
    assert.equal(FINE_ADVANCE, 9 + 1, "a 9-texel ink square + the 1-texel gap");
    assert.equal(LINE_PITCH, 10);
    assert.equal(fineChar(0), "");
    assert.equal(fineChar(255), "");
    assert.equal(tcChar(0), "");
    assert.equal(tcChar(0xfff), "");
    assert.equal(tcChar(4096), "", "grey 0");
    assert.equal(tcChar(TC_COUNT - 1), "", "grey 255");
    for (const bad of [-1, 256, 1.5, NaN, "3"]) assert.throws(() => fineChar(/** @type {any} */ (bad)), RangeError);
    for (const bad of [-1, CODE_COUNT, 4864, 5119, 1.5, NaN, "3"]) assert.throws(() => tcChar(/** @type {any} */ (bad)), RangeError);
});

test("the added colours (v0.3): U+E200 + code on pages F3, F4, F6, F7, F8, each read back; page F5 is v0.1's alone and no code", () => {
    assert.equal(CODE_COUNT, 0xf900 - 0xe200, "the last page is F8: the client's own pages begin at F9");
    const added = Array.from({ length: EXTRA_COUNT }, (_, n) => extraCode(n));
    assert.deepEqual([...new Set(added.map((c) => tcChar(c).charCodeAt(0) >> 8))], [0xf3, 0xf4, 0xf6, 0xf7, 0xf8]);
    for (const c of added) assert.deepEqual(glyphValue(tcChar(c)), { page: "tc", value: c });
    // a number has a glyph exactly when the palette has a colour for it
    for (let c = 0; c < CODE_COUNT + 300; c++) {
        let known = true;
        try { codeRgb(c); } catch { known = false; }
        const ch = String.fromCharCode(0xe200 + c), g = glyphValue(ch);
        if (known && c < CODE_COUNT) {
            assert.equal(tcChar(c), ch);
            assert.equal(g?.page, "tc", `${c}`);
        } else {
            assert.throws(() => tcChar(c), RangeError, `${c}`);
            assert.deepEqual(g, c >= 4864 && c < 5120 ? { page: "fine", value: c - 4864 } : undefined, `${c}`);
        }
    }
    assert.throws(() => tcRows(Uint16Array.from([5120, 4864]), 2, 1), RangeError, "a picture never draws from page F5");
});

test("a 240×180 picture of every code: 180 lines of 240 glyphs, 192 GUI px wide, read back exactly", () => {
    const known = Array.from({ length: CODE_COUNT }, (_, c) => c).filter((c) => c < 4864 || c >= 5120);
    const codes = Uint16Array.from({ length: 240 * 180 }, (_, i) => known[(i * 97 + (i >> 6)) % known.length]);
    assert.equal(new Set(codes).size, known.length);
    const text = tcText(codes, 240, 180), back = parsePicture(text);
    assert.ok(back);
    assert.deepEqual([back.page, back.w, back.lines], ["tc", 240, 180]);
    assert.deepEqual(back.values, codes);
    assert.equal(Buffer.byteLength(text, "utf8"), 3 * 240 * 180 + 179 + 2, "129,781 B: a form body takes up to 1 MiB (F31)");
    assert.ok(Math.abs(lineWidth(text.split("\n")[0], pictureScale(240)) - 192) < 1e-9);
    assert.ok(textHeight(text, /** @type {number} */ (pictureScale(240))) <= BODY_HEIGHT);
});

test("a label scale per picture width: 80 → 0.24, 96 → 0.2, 120 → 0.16, 160 → 0.12, 240 → 0.08 — every picture 192 GUI px wide", () => {
    assert.deepEqual({ ...PICTURE_SCALES }, { 80: 0.24, 96: 0.2, 120: 0.16, 160: 0.12, 240: 0.08 });
    assert.equal(FINE_SCALE, 0.24);
    assert.equal(PICTURE_WIDTH, 192);
    for (const [w, k] of Object.entries(PICTURE_SCALES)) {
        assert.equal(pictureScale(Number(w)), k);
        assert.ok(Math.abs(Number(w) * FINE_ADVANCE * k - PICTURE_WIDTH) < 1e-9, `${w}`);
    }
    assert.ok(PICTURE_WIDTH <= BODY_WIDTH, "no line wraps (a wrapped line gets a hyphen, F10)");
    assert.equal(pictureScale(100), undefined);
    assert.equal(pictureScale(/** @type {any} */ ("toString")), undefined);
});

test("every size the codec lets a picture or a raw frame have can be drawn: its width has a label scale and a picture marker", () => {
    // a size added to codec.js (FRAME_SIZES is area Q's list, PICTURE_SIZES this area's) without a label pair would
    // show its pictures as the caption card only (viewer_pages.js pictureText): add the width to PICTURE_SCALES,
    // ui_codes.js PICTURE_MARKERS and tools/assets/ui.py together
    for (const { w, h } of [...PICTURE_SIZES, ...FRAME_SIZES, ...Object.values(P3_SIZES)]) {
        assert.equal(typeof pictureScale(w), "number", `${w}×${h}: no label scale`);
        assert.equal(typeof pictureMarker(w), "string", `${w}×${h}: no picture marker`);
        assert.ok(textHeight(tcText(new Uint16Array(w * h), w, h), /** @type {number} */ (pictureScale(w))) <= BODY_HEIGHT, `${w}×${h} fits the body's height`);
    }
});

test("true-colour rows: h lines of w glyphs U+E200 + code, read back exactly, at every v0.2 size", () => {
    for (const [w, h] of [[80, 60], [120, 90], [160, 120]]) {
        const codes = allCodes(w, h);
        const rows = tcRows(codes, w, h);
        assert.equal(rows.length, h);
        for (let y = 0; y < h; y += 7) {
            assert.equal(rows[y].length, w);
            for (let x = 0; x < w; x++) assert.equal(rows[y].charCodeAt(x), 0xe200 + codes[y * w + x]);
        }
        const back = parsePicture(tcText(codes, w, h));
        assert.ok(back);
        assert.deepEqual([back.page, back.w, back.lines], ["tc", w, h]);
        assert.deepEqual(back.values, codes);
        for (const r of rows) assert.ok(Math.abs(lineWidth(r, PICTURE_SCALES[w]) - 192) < 1e-9, `${w}: 192 GUI px`);
    }
});

test("v0.1 rows (P1 pictures): 60 lines of 80 glyphs U+F500 + index, read back exactly", () => {
    const idx = allIndices();
    const rows = fineRows(idx, 80, 60);
    assert.equal(rows.length, 60);
    for (let y = 0; y < 60; y++) {
        assert.equal(rows[y].length, 80);
        for (let x = 0; x < 80; x++) assert.equal(rows[y].charCodeAt(x), 0xf500 + idx[y * 80 + x]);
    }
    const back = parsePicture(fineText(idx, 80, 60));
    assert.ok(back);
    assert.deepEqual([back.page, back.w, back.lines], ["fine", 80, 60]);
    assert.deepEqual(back.values, Uint16Array.from(idx));
    assert.equal(fineRows(allIndices(96, 43), 96, 43).length, 43);
    for (const r of rows) assert.ok(Math.abs(lineWidth(r, FINE_SCALE) - 192) < 1e-9);
});

test("no § (or any formatting or control character) inside a picture, on any page", () => {
    for (const t of [fineText(allIndices(), 80, 60), tcText(allCodes(), 160, 120)]) {
        assert.ok(!t.includes("§"));
        for (const ch of t) {
            const c = ch.charCodeAt(0);
            assert.ok(ch === "\n" || ch === " " || (c >= 0xe200 && c <= 0xf2ff) || (c >= 0xf500 && c <= 0xf5ff), `U+${c.toString(16)}`);
        }
    }
});

test("advances and widths: every picture glyph advances 10; mixed pages add up; anything else is not a picture glyph", () => {
    assert.equal(lineWidth(""), 0);
    assert.equal(lineWidth(""), 30);
    assert.equal(lineWidth("", 0.12), 2.4);
    assert.throws(() => lineWidth("§"), RangeError);
    assert.throws(() => lineWidth("a"), RangeError);
    assert.equal(lineWidth("\uf600"), 10, "page F6 (v0.1's simple tier, retired) holds added colours since v0.3");
    assert.throws(() => lineWidth("\uf900"), RangeError, "a page of the client's own font");
    assert.equal(glyphAdvance("a"), undefined);
    assert.equal(glyphAdvance(""), undefined, "vanilla PUA page E0");
    assert.equal(glyphAdvance("\uf300"), 10, "an added colour");
    assert.equal(glyphAdvance(""), undefined);
    assert.equal(glyphAdvance(""), 10);
});

test("heights: 61 lines × 10 × the scale — 146 GUI px for 80×60 at 0.24, 145 for 120×90 at 0.16, 145 for 160×120 at 0.12, 145 for 240×180 at 0.08", () => {
    const fine = fineText(allIndices(), 80, 60);
    assert.ok(Math.abs(textHeight(fine, FINE_SCALE) - 146.4) < 1e-9);
    assert.ok(Math.abs(textHeight(tcText(allCodes(120, 90), 120, 90), 0.16) - 145.6) < 1e-9);
    assert.ok(Math.abs(textHeight(tcText(allCodes(), 160, 120), 0.12) - 145.2) < 1e-9);
    const large = tcText(allCodes(240, 180), 240, 180);
    assert.ok(Math.abs(textHeight(large, 0.08) - 144.8) < 1e-9);
    for (const [t, k] of [[fine, 0.24], [tcText(allCodes(), 160, 120), 0.12], [large, 0.08]]) assert.ok(textHeight(t, k) <= BODY_HEIGHT);
});

test("the trailing line: every picture ends with one line holding a space, right after the last row; no empty lines inside", () => {
    assert.equal(TRAILING_LINE, "\n ");
    for (const t of [fineText(allIndices(), 80, 60), tcText(allCodes(), 160, 120)]) {
        const ls = t.split("\n");
        assert.equal(ls[ls.length - 1], " ");
        assert.ok(ls.slice(0, -1).every((l) => l.length > 0 && !l.includes(" ")), "rows are never empty and hold no spaces");
        assert.ok(!t.startsWith("\n"));
    }
    assert.equal(pictureText(["", ""]), "\n\n ");
});

test("a developed picture (core/develop.js TC codes) becomes its glyph body and reads back as the same codes", () => {
    const words = new Uint32Array(160 * 120);
    for (let i = 0; i < words.length; i++) words[i] = packPixel({ kind: KIND_BLOCK, albedo: (i >> 4) % 62, L: 15, S: 15 });
    for (const p of ["color", "bw", "negative"]) {
        const codes = develop(words, { w: 160, h: 120 }, p);
        const back = parsePicture(tcText(codes, 160, 120));
        assert.ok(back);
        assert.deepEqual(back.values, codes, p);
    }
});

test("glyphValue and parsePicture reject what isn't one page family's glyphs in equal lines", () => {
    assert.deepEqual(glyphValue(""), { page: "fine", value: 0xab });
    assert.deepEqual(glyphValue(""), { page: "tc", value: 0x112 });
    assert.deepEqual(glyphValue(""), { page: "tc", value: TC_COUNT - 1 });
    assert.deepEqual(glyphValue("\uf612"), { page: "tc", value: 5120 + 0x12 });
    assert.equal(glyphValue("\uf900"), undefined);
    assert.equal(parsePicture("\uf300\uf500\n "), null, "page F5 beside an added colour: mixed families");
    assert.equal(glyphValue("x"), undefined);
    assert.equal(glyphValue(/** @type {any} */ (5)), undefined);
    assert.equal(parsePicture("\n"), null, "no trailing line");
    assert.equal(parsePicture("\n\n "), null, "ragged lines");
    assert.equal(parsePicture("\n "), null, "mixed page families");
    assert.equal(parsePicture("x\n "), null);
    assert.equal(parsePicture("\n "), null);
    assert.equal(parsePicture(/** @type {any} */ (42)), null);
    assert.deepEqual(parsePicture("\n ")?.values, Uint16Array.from([0, 255]));
});

test("rows refuse partial lines, bad sizes and out-of-range values", () => {
    assert.throws(() => fineRows(new Uint8Array(10), 80, 60), RangeError);
    assert.throws(() => tcRows(new Uint16Array(10), 160, 120), RangeError);
    assert.throws(() => tcRows(Uint16Array.from([0, CODE_COUNT]), 2, 1), RangeError);
    assert.throws(() => tcRows([0, 1.5], 2, 1), RangeError);
    assert.throws(() => fineRows([0, 256], 2, 1), RangeError);
    assert.throws(() => tcRows([], 0, 0), RangeError, "zero glyphs per line");
});
