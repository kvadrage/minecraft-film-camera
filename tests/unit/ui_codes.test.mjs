// src/behavior_pack/scripts/core/ui_codes.js — run: node --test tests/unit/ui_codes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CODE_PREFIX, VF_CODE, VF_MODES, FINE_MARKER, TITLE_CLEAR, ALL_CODES, VF_TITLE_OPTIONS, TITLE_CLEAR_OPTIONS,
    VF_TITLE_RESEND_TICKS, HUD_TITLE_BINDING, FORM_TITLE_BINDING, FINE_TITLE_EXACT, PICTURE_MARKERS,
    codesOnly, vfCode, modeOfCode, vfTitle, clearTitle, isOurTitle, fineTitle, isFineTitle, equalsExpr, prefixExpr,
    uiCodeLiterals, pictureMarker, pictureWidthOfTitle,
} from "../../src/behavior_pack/scripts/core/ui_codes.js";
import { PICTURE_SCALES } from "../../src/behavior_pack/scripts/core/glyphs.js";

test("the codes are exactly the spec's (§2 raise step 7, §9 fine tier)", () => {
    assert.deepEqual({ ...VF_CODE }, { plain: "§f§c§1", night: "§f§c§2", thermal: "§f§c§3" });
    assert.equal(FINE_MARKER, "§f§c§p");
    assert.equal(CODE_PREFIX, "§f§c");
    assert.equal(TITLE_CLEAR, "§r");
    assert.deepEqual([...VF_MODES], ["plain", "night", "thermal"]);
    assert.deepEqual({ ...PICTURE_MARKERS }, { 80: "§f§c§p§0", 96: "§f§c§p§1", 120: "§f§c§p§2", 160: "§f§c§p§3", 240: "§f§c§p§4" });
    assert.deepEqual([...ALL_CODES], ["§f§c§1", "§f§c§2", "§f§c§3", "§f§c§p", "§f§c§p§0", "§f§c§p§1", "§f§c§p§2", "§f§c§p§3", "§f§c§p§4"]);
    assert.equal(FINE_TITLE_EXACT, false, "the prefix form ships until R3 says otherwise");
    assert.deepEqual(Object.keys(PICTURE_MARKERS), Object.keys(PICTURE_SCALES), "one marker per picture scale");
});

test("every code renders nothing, starts with the prefix and is unique; only FINE_MARKER prefixes others (the picture markers)", () => {
    for (const c of ALL_CODES) {
        assert.ok(codesOnly(c), `${c} is codes only`);
        assert.ok(c.startsWith(CODE_PREFIX), c);
        assert.ok(isOurTitle(c), c);
    }
    assert.equal(new Set(ALL_CODES).size, ALL_CODES.length);
    const pictures = Object.values(PICTURE_MARKERS);
    for (const a of ALL_CODES) {
        for (const b of ALL_CODES) {
            if (a === b) continue;
            if (a === FINE_MARKER && pictures.includes(b)) assert.ok(b.startsWith(a), `${b} starts with FINE_MARKER (the body label hides for every picture)`);
            else assert.ok(!b.startsWith(a), `${a} prefixes ${b}`);
        }
    }
    // a picture marker is 12 UTF-8 bytes: the '%.12s' half of prefixExpr matches it, never the VF codes
    for (const m of pictures) assert.equal(Buffer.byteLength(m, "utf8"), 12, m);
});

test("pictureMarker / pictureWidthOfTitle: one marker per picture width, read back from a resolved title", () => {
    for (const [w, m] of Object.entries(PICTURE_MARKERS)) {
        assert.equal(pictureMarker(Number(w)), m);
        assert.equal(pictureWidthOfTitle(`${m}§rFrame 1/12`), Number(w));
    }
    assert.equal(pictureMarker(100), undefined);
    assert.equal(pictureMarker(/** @type {any} */ ("toString")), undefined);
    assert.equal(pictureWidthOfTitle("§f§c§pFrame"), undefined, "the bare FINE_MARKER is no picture width");
    assert.equal(pictureWidthOfTitle(undefined), undefined);
});

test("the clear title hides the overlay: codes only, never empty (F4), not one of ours", () => {
    assert.ok(codesOnly(TITLE_CLEAR));
    assert.notEqual(TITLE_CLEAR, "", "setTitle('') leaves the binding on the last code");
    assert.ok(!isOurTitle(TITLE_CLEAR));
    assert.equal(modeOfCode(TITLE_CLEAR), undefined);
    assert.deepEqual(clearTitle(), { text: "§r", options: { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 } });
});

test("codesOnly rejects text, odd lengths, unknown format characters and non-strings", () => {
    for (const bad of ["", "§", "§f§", "§w", "§f x", "f§c", "Film", "§f§c§1 ", "§z", undefined, null, 5]) {
        assert.equal(codesOnly(/** @type {any} */ (bad)), false, JSON.stringify(bad));
    }
    for (const ok of ["§r", "§0", "§v", "§k§l§o", "§u§q"]) assert.ok(codesOnly(ok), ok);
});

test("vfCode / modeOfCode round trip; unknown modes and inherited keys give undefined", () => {
    for (const m of VF_MODES) {
        assert.equal(modeOfCode(/** @type {string} */ (vfCode(m))), m);
    }
    assert.equal(vfCode("telephoto"), undefined);
    assert.equal(vfCode("toString"), undefined);
    assert.equal(vfCode("constructor"), undefined);
    assert.equal(modeOfCode(FINE_MARKER), undefined);
    assert.equal(modeOfCode("§f§c§4"), undefined);
});

test("vfTitle carries the code with the spec's durations; the re-send cadence is 100 ticks", () => {
    assert.deepEqual(vfTitle("night"), { text: "§f§c§2", options: { fadeInDuration: 0, stayDuration: 12000, fadeOutDuration: 0 } });
    assert.equal(vfTitle("nope"), undefined);
    assert.equal(VF_TITLE_RESEND_TICKS, 100);
    assert.ok(VF_TITLE_OPTIONS.stayDuration > VF_TITLE_RESEND_TICKS, "the title never runs out between re-sends");
    assert.ok(Number.isInteger(VF_TITLE_OPTIONS.stayDuration) && Number.isInteger(TITLE_CLEAR_OPTIONS.stayDuration), "F27: int32 durations");
    assert.ok(Object.isFrozen(VF_CODE) && Object.isFrozen(VF_TITLE_OPTIONS));
});

test("isOurTitle only for strings that start with the prefix", () => {
    assert.ok(isOurTitle("§f§c§2"));
    assert.ok(isOurTitle("§f§c§pFrame 1/12"));
    assert.ok(!isOurTitle("§fFilm"));
    assert.ok(!isOurTitle("Film Camera"));
    assert.ok(!isOurTitle(undefined));
    assert.ok(!isOurTitle({ text: "§f§c§1" }));
});

test("fineTitle: the picture width's marker first, a reset, then the caption; exact mode is the marker alone", () => {
    assert.deepEqual(fineTitle("Frame 3/12"), { rawtext: [{ text: "§f§c§p§0§r" }, { text: "Frame 3/12" }] }, "80 wide by default");
    const raw = { translate: "filmcam.viewer.title", with: { rawtext: [{ text: "3" }] } };
    assert.deepEqual(fineTitle(raw, false, 160), { rawtext: [{ text: "§f§c§p§3§r" }, raw] });
    assert.deepEqual(fineTitle(raw, false, 240), { rawtext: [{ text: "§f§c§p§4§r" }, raw] });
    assert.deepEqual(fineTitle(raw, false, 120), { rawtext: [{ text: "§f§c§p§2§r" }, raw] });
    assert.equal(fineTitle(raw, true, 160), "§f§c§p§3");
    assert.equal(fineTitle(undefined), "§f§c§p§0");
    assert.equal(fineTitle("", false, 96), "§f§c§p§1");
    assert.throws(() => fineTitle("x", false, 100), RangeError, "no label pair for that width");
});

test("fineTitle: the reset keeps the caption out of the marker's colour, and both prefix tests still see their markers (R3)", () => {
    const firstBytes = (s, n) => Buffer.from(s, "utf8").subarray(0, n).toString("utf8");
    for (const [w, m] of Object.entries(PICTURE_MARKERS)) {
        const resolved = fineTitle("Frame 3/12", false, Number(w)).rawtext.map((p) => p.text).join("");
        assert.equal(resolved, `${m}§rFrame 3/12`);
        assert.ok(isFineTitle(resolved), "isFineTitle: FINE_MARKER is the prefix");
        // what '%.Ns' sees on retail (UTF-8 bytes, R3): the first 12 bytes are the width's marker, the first 9 FINE_MARKER
        assert.equal(firstBytes(resolved, 12), m, "'%.12s' half of the width's prefixExpr matches");
        assert.equal(firstBytes(resolved, 9), FINE_MARKER, "'%.9s': the body label hides");
        for (const other of Object.values(PICTURE_MARKERS)) if (other !== m) assert.notEqual(firstBytes(resolved, 12), other, "no other width's label shows");
        // the caption starts right after a reset: the last code before it is §r, not the marker's
        const codes = resolved.slice(0, resolved.indexOf("F")).match(/§./g);
        assert.equal(codes?.at(-1), "§r");
    }
});

test("isFineTitle: the FINE_MARKER prefix by default, equality with a picture marker in the R3 fallback", () => {
    assert.ok(isFineTitle("§f§c§p§3Frame 3/12"));
    assert.ok(isFineTitle("§f§c§p"));
    assert.ok(!isFineTitle("§f§c§1"));
    assert.ok(!isFineTitle("Frame §f§c§p"));
    assert.ok(isFineTitle("§f§c§p§0", true));
    assert.ok(!isFineTitle("§f§c§p", true));
    assert.ok(!isFineTitle("§f§c§p§0Frame", true));
    assert.ok(!isFineTitle(42));
});

test("JSON UI expressions match the stage-0 spike's working bindings", () => {
    assert.equal(HUD_TITLE_BINDING, "#hud_title_text_string");
    assert.equal(FORM_TITLE_BINDING, "#title_text");
    assert.equal(equalsExpr(HUD_TITLE_BINDING, VF_CODE.plain), "(#hud_title_text_string = '§f§c§1')");
    // R3 (retail 1.26.70.3): '%.Ns' counts UTF-8 bytes, so the '%.9s' slice matches; the character slice is kept
    assert.equal(prefixExpr(FORM_TITLE_BINDING, FINE_MARKER), "((('%.6s' * #title_text) = '§f§c§p') or (('%.9s' * #title_text) = '§f§c§p'))");
    assert.equal(prefixExpr(FORM_TITLE_BINDING, PICTURE_MARKERS[160]), "((('%.8s' * #title_text) = '§f§c§p§3') or (('%.12s' * #title_text) = '§f§c§p§3'))");
    assert.equal(prefixExpr(FORM_TITLE_BINDING, CODE_PREFIX), "((('%.4s' * #title_text) = '§f§c') or (('%.6s' * #title_text) = '§f§c'))");
    assert.equal(prefixExpr(HUD_TITLE_BINDING, CODE_PREFIX), "((('%.4s' * #hud_title_text_string) = '§f§c') or (('%.6s' * #hud_title_text_string) = '§f§c'))");
    assert.equal(prefixExpr("#t", "ab"), "(('%.2s' * #t) = 'ab')", "an ASCII code needs one slice");
});

test("uiCodeLiterals finds every quoted code in a JSON UI text (for the RP check)", () => {
    const json = JSON.stringify({
        a: { bindings: [{ source_property_name: equalsExpr(HUD_TITLE_BINDING, VF_CODE.night) }] },
        b: { bindings: [{ source_property_name: `(not ${prefixExpr(HUD_TITLE_BINDING, CODE_PREFIX)})` }] },
        c: { bindings: [{ source_property_name: prefixExpr(FORM_TITLE_BINDING, FINE_MARKER) }] },
        d: { text: "plain text with no code", color: "§x is not quoted" },
    });
    assert.deepEqual([...uiCodeLiterals(json)].sort(), ["§f§c", "§f§c§2", "§f§c§p"].sort());
    assert.deepEqual([...uiCodeLiterals("")], []);
});
