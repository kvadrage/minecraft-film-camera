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
    assert.deepEqual(durationParts(30), [["1.5", "s"]]);
    assert.deepEqual(durationParts(1000), [["50", "s"]]);
    assert.deepEqual(durationParts(1800), [["1", "min"], ["30", "s"]]);
    assert.deepEqual(durationParts(72000 + 1200), [["1", "h"], ["1", "min"]]);
    assert.equal(durationText(1800), "1 min 30 s");
    assert.deepEqual(durationRaw(1800), { rawtext: [
        { text: `1${NBSP}` }, { translate: `${NS}.unit.min` }, { text: ` 30${NBSP}` }, { translate: `${NS}.unit.s` }] });
});
