// src/behavior_pack/scripts/text.js — run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { tr, cat, lines, BULLET, ARROW, NBSP, isPixelGlyph, durationParts, durationRaw, durationText, NS } from "../../src/behavior_pack/scripts/text.js";

test("RawMessage helpers", () => {
    assert.deepEqual(tr("a"), { translate: "a" });
    assert.deepEqual(tr("a", "x", { translate: "b" }), { translate: "a", with: { rawtext: [{ text: "x" }, { translate: "b" }] } });
    assert.deepEqual(cat("a", undefined, "", { text: "b" }), { rawtext: [{ text: "a" }, { text: "b" }] });
});

test("lines(): every line break resets the formatting (a colour code keeps going across \\n in a form body)", () => {
    assert.deepEqual(lines("§aok", "next"), { rawtext: [{ text: "§aok" }, { text: "§r\n" }, { text: "next" }] });
    assert.deepEqual(lines("a", undefined, "b").rawtext.length, 3);
});

test("bullets and arrows stay in the pixel font; the known fallback glyphs don't", () => {
    for (const g of [BULLET, ARROW, NBSP, "—", "…", "«", "»", "Ж", "é"]) assert.ok([...g].every(isPixelGlyph), JSON.stringify(g));
    for (const g of ["•", "→", "✔", "✓", "▪", "►"]) assert.ok(!isPixelGlyph(g), g);
    assert.equal(BULLET, "∙ ");
    assert.equal(ARROW, "»");
});

test("durations: parts, plain text, RawMessage with a no-break space and unit keys", () => {
    assert.deepEqual(durationParts(30), [["2", "s"]]);
    assert.deepEqual(durationParts(1000), [["50", "s"]]);
    assert.deepEqual(durationParts(1800), [["1", "min"], ["30", "s"]]);
    assert.deepEqual(durationParts(72000 + 1200), [["1", "h"], ["1", "min"]]);
    assert.equal(durationText(1800), "1 min 30 s");
    assert.deepEqual(durationRaw(1800), { rawtext: [
        { text: `1${NBSP}` }, { translate: `${NS}.unit.min` }, { text: ` 30${NBSP}` }, { translate: `${NS}.unit.s` }] });
});

test("durations: whole seconds only — the server can't know the reader's language, so no decimal point («0.4 с назад», battery 2026-12-13)", () => {
    assert.deepEqual(durationParts(8), [["0", "s"]], "0.4 s");
    assert.deepEqual(durationParts(10), [["1", "s"]], "0.5 s rounds up");
    assert.deepEqual(durationParts(199), [["10", "s"]], "9.95 s");
    assert.deepEqual(durationParts(250), [["13", "s"]], "12.5 s");
    assert.deepEqual(durationParts(1190), [["1", "min"]], "59.5 s rounds to a minute, never '60 s'");
    assert.deepEqual(durationRaw(8), { rawtext: [{ text: `0${NBSP}` }, { translate: `${NS}.unit.s` }] });
    assert.equal(durationText(30), "2 s");
    for (let t = 0; t <= 80000; t += t < 1300 ? 1 : 97) {
        for (const [n] of durationParts(t)) assert.match(n, /^\d+$/, `${t} ticks: "${n}"`);
    }
    // a broken reading is never a made-up decimal either
    for (const bad of [-5, Number.NaN]) assert.deepEqual(durationParts(bad), [["0", "s"]], String(bad));
});
