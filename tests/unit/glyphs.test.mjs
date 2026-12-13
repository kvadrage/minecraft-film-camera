// src/behavior_pack/scripts/core/glyphs.js — run: node --test tests/unit/glyphs.test.mjs
// Spec §9 (fine: U+F500+idx, 80 per line, no § inside; simple: U+F600+pair, 36 per line), F10 (advance = trimmed
// width + 1, pitch 10), §14 (line widths 192 / 180 GUI px, no §), the trailing line.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FINE_BASE, SIMPLE_BASE, FINE_ADVANCE, SIMPLE_ADVANCE, LINE_PITCH, FINE_SCALE, BODY_WIDTH, TRAILING_LINE,
    fineChar, simpleChar, fineRows, simpleRows, fineText, simpleText, pictureText, glyphAdvance, lineWidth, textHeight,
    glyphValue, parsePicture,
} from "../../src/behavior_pack/scripts/core/glyphs.js";
import { simpleTier, pal16Pairs, develop } from "../../src/behavior_pack/scripts/core/develop.js";
import { packPixel, KIND_BLOCK } from "../../src/behavior_pack/scripts/core/pixel.js";

/** Every DISPLAY256 index, repeated over an 80×60 picture. */
const allIndices = (w = 80, h = 60) => Uint8Array.from({ length: w * h }, (_, i) => (i * 37 + (i >> 8)) & 255);
/** A body has ~167 GUI px of height before it scrolls (§9: ~201×167). */
const BODY_HEIGHT = 167;

test("pages and geometry constants: F5 fine at U+F500, F6 simple at U+F600; advances 10 and 5; pitch 10; scale 0.24", () => {
    assert.equal(FINE_BASE, 0xf500);
    assert.equal(SIMPLE_BASE, 0xf600);
    assert.equal(FINE_ADVANCE, 9 + 1, "a 9-texel ink square + the 1-texel gap");
    assert.equal(SIMPLE_ADVANCE, 4 + 1, "a 4-texel ink + the gap");
    assert.equal(LINE_PITCH, 10);
    assert.equal(FINE_SCALE, 0.24);
    assert.equal(fineChar(0), "");
    assert.equal(fineChar(255), "");
    assert.equal(simpleChar(0), "");
    assert.equal(simpleChar(0x4f), "");
    for (const bad of [-1, 256, 1.5, NaN, "3"]) {
        assert.throws(() => fineChar(/** @type {any} */ (bad)), RangeError);
        assert.throws(() => simpleChar(/** @type {any} */ (bad)), RangeError);
    }
});

test("fine rows: 60 lines of 80 glyphs U+F500 + index, read back exactly", () => {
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
    assert.deepEqual(back.bytes, idx);
    assert.equal(fineRows(allIndices(96, 43), 96, 43).length, 43);
});

test("no § (or any formatting or control character) inside a picture, in any tier", () => {
    const fine = fineText(allIndices(), 80, 60);
    const pairs = Uint8Array.from({ length: 36 * 14 }, (_, i) => i & 255);
    const simple = simpleText(pairs, 36);
    for (const t of [fine, simple]) {
        assert.ok(!t.includes("§"));
        for (const ch of t) {
            const c = ch.charCodeAt(0);
            assert.ok(ch === "\n" || ch === " " || (c >= 0xf500 && c <= 0xf6ff), `U+${c.toString(16)}`);
        }
    }
});

test("line widths under the F10 advance rule: fine 80 × 10 × 0.24 = 192 GUI px, simple 36 × 5 = 180 GUI px, both inside the body", () => {
    const fine = fineRows(allIndices(), 80, 60);
    for (const r of fine) assert.ok(Math.abs(lineWidth(r, FINE_SCALE) - 192) < 1e-9);
    const simple = simpleRows(Uint8Array.from({ length: 36 * 14 }, (_, i) => (i * 11) & 255), 36);
    assert.equal(simple.length, 14);
    for (const r of simple) assert.equal(lineWidth(r), 180);
    assert.ok(192 <= BODY_WIDTH && 180 <= BODY_WIDTH, "no line wraps (a wrapped line gets a hyphen, F10)");
    assert.equal(lineWidth(""), 0);
    assert.equal(lineWidth(""), 15, "mixed pages add up");
    assert.throws(() => lineWidth("§"), RangeError);
    assert.throws(() => lineWidth("a"), RangeError);
    assert.equal(glyphAdvance("a"), undefined);
    assert.equal(glyphAdvance(""), undefined);
    assert.equal(glyphAdvance(""), undefined);
});

test("heights: fine 61 lines × 10 × 0.24 ≈ 146 GUI px, simple 15 × 10 = 150 GUI px, under the body's ~167", () => {
    const fine = fineText(allIndices(), 80, 60);
    assert.ok(Math.abs(textHeight(fine, FINE_SCALE) - 146.4) < 1e-9);
    const simple = simpleText(new Uint8Array(36 * 14), 36);
    assert.equal(textHeight(simple), 150);
    assert.ok(textHeight(fine, FINE_SCALE) <= BODY_HEIGHT && textHeight(simple) <= BODY_HEIGHT);
});

test("the trailing line: every picture ends with one line holding a space, right after the last row; no empty lines inside", () => {
    assert.equal(TRAILING_LINE, "\n ");
    for (const t of [fineText(allIndices(), 80, 60), simpleText(new Uint8Array(36 * 14), 36)]) {
        const ls = t.split("\n");
        assert.equal(ls[ls.length - 1], " ");
        assert.ok(ls.slice(0, -1).every((l) => l.length > 0 && !l.includes(" ")), "rows are never empty and hold no spaces");
        assert.ok(!t.startsWith("\n"));
    }
    assert.equal(pictureText(["", ""]), "\n\n ");
});

test("simple rows from the develop pipeline: 36×27 → 14 lines of 36 pair glyphs", () => {
    const words = new Uint32Array(80 * 60);
    for (let i = 0; i < words.length; i++) words[i] = packPixel({ kind: KIND_BLOCK, albedo: (i >> 4) % 62, L: 15, S: 15 });
    const pic = develop(words, { w: 80, h: 60 }, "color");
    const st = simpleTier(pic, 80, 60, "color");
    const text = simpleText(pal16Pairs(st.pal, st.w, st.h), st.w);
    const back = parsePicture(text);
    assert.ok(back);
    assert.deepEqual([back.page, back.w, back.lines], ["simple", 36, 14]);
    for (let l = 0; l < 14; l++) for (let x = 0; x < 36; x++) {
        const v = back.bytes[l * 36 + x];
        assert.equal(v >> 4, st.pal[2 * l * 36 + x], "top half");
        // row 27 doesn't exist: the last line repeats row 26 (develop.js pal16Pairs, retail R3: no black stripe)
        assert.equal(v & 15, 2 * l + 1 < 27 ? st.pal[(2 * l + 1) * 36 + x] : st.pal[2 * l * 36 + x], "bottom half");
    }
});

test("glyphValue and parsePicture reject what isn't one page's glyphs in equal lines", () => {
    assert.deepEqual(glyphValue(""), { page: "fine", value: 0xab });
    assert.deepEqual(glyphValue(""), { page: "simple", value: 0x12 });
    assert.equal(glyphValue("x"), undefined);
    assert.equal(parsePicture("\n"), null, "no trailing line");
    assert.equal(parsePicture("\n\n "), null, "ragged lines");
    assert.equal(parsePicture("\n "), null, "mixed pages");
    assert.equal(parsePicture("x\n "), null);
    assert.equal(parsePicture("\n "), null);
    assert.equal(parsePicture(/** @type {any} */ (42)), null);
    assert.deepEqual(parsePicture("\n ")?.bytes, Uint8Array.from([0, 255]));
});

test("rows refuse partial lines, bad sizes and non-byte values", () => {
    assert.throws(() => fineRows(new Uint8Array(10), 80, 60), RangeError);
    assert.throws(() => simpleRows(new Uint8Array(35), 36), RangeError);
    assert.throws(() => simpleRows(new Uint8Array(36), 0), RangeError);
    assert.throws(() => simpleRows([1, 2, 300], 3), RangeError);
    assert.throws(() => simpleRows([1, 2.5, 3], 3), RangeError);
    assert.deepEqual(simpleRows([], 36), []);
});
