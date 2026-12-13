// src/behavior_pack/scripts/core/ui_codes.js — run: node --test tests/unit/ui_codes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CODE_PREFIX, VF_CODE, VF_MODES, FINE_MARKER, TITLE_CLEAR, ALL_CODES, VF_TITLE_OPTIONS, TITLE_CLEAR_OPTIONS,
    VF_TITLE_RESEND_TICKS, HUD_TITLE_BINDING, FORM_TITLE_BINDING, FINE_TITLE_EXACT,
    codesOnly, vfCode, modeOfCode, vfTitle, clearTitle, isOurTitle, fineTitle, isFineTitle, equalsExpr, prefixExpr,
    uiCodeLiterals,
} from "../../src/behavior_pack/scripts/core/ui_codes.js";

test("the codes are exactly the spec's (§2 raise step 7, §9 fine tier)", () => {
    assert.deepEqual({ ...VF_CODE }, { plain: "§f§c§1", night: "§f§c§2", thermal: "§f§c§3" });
    assert.equal(FINE_MARKER, "§f§c§p");
    assert.equal(CODE_PREFIX, "§f§c");
    assert.equal(TITLE_CLEAR, "§r");
    assert.deepEqual([...VF_MODES], ["plain", "night", "thermal"]);
    assert.deepEqual([...ALL_CODES], ["§f§c§1", "§f§c§2", "§f§c§3", "§f§c§p"]);
    assert.equal(FINE_TITLE_EXACT, false, "the prefix form ships until R3 says otherwise");
});

test("every code renders nothing, starts with the prefix and is unique; none is a prefix of another", () => {
    for (const c of ALL_CODES) {
        assert.ok(codesOnly(c), `${c} is codes only`);
        assert.ok(c.startsWith(CODE_PREFIX), c);
        assert.ok(isOurTitle(c), c);
    }
    assert.equal(new Set(ALL_CODES).size, ALL_CODES.length);
    for (const a of ALL_CODES) for (const b of ALL_CODES) if (a !== b) assert.ok(!b.startsWith(a), `${a} prefixes ${b}`);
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

test("fineTitle: marker first, a reset, then the caption; exact mode is the marker alone", () => {
    assert.deepEqual(fineTitle("Frame 3/12"), { rawtext: [{ text: "§f§c§p§r" }, { text: "Frame 3/12" }] });
    const raw = { translate: "filmcam.viewer.title", with: { rawtext: [{ text: "3" }] } };
    assert.deepEqual(fineTitle(raw), { rawtext: [{ text: "§f§c§p§r" }, raw] });
    assert.equal(fineTitle(raw, true), "§f§c§p");
    assert.equal(fineTitle(undefined), "§f§c§p");
    assert.equal(fineTitle(""), "§f§c§p");
});

test("fineTitle: the reset keeps the caption out of the marker's gold, and the prefix test still sees the marker (R3)", () => {
    const resolved = fineTitle("Frame 3/12").rawtext.map((p) => p.text).join("");
    assert.equal(resolved, "§f§c§p§rFrame 3/12");
    assert.ok(isFineTitle(resolved), "isFineTitle: the marker is still the prefix");
    // what '%.Ns' sees on retail (UTF-8 bytes, R3): the first 9 bytes are exactly the marker
    const firstBytes = (s, n) => Buffer.from(s, "utf8").subarray(0, n).toString("utf8");
    assert.equal(firstBytes(resolved, 9), FINE_MARKER, "'%.9s' half of prefixExpr matches");
    assert.notEqual(firstBytes(resolved, 6), FINE_MARKER, "'%.6s' (bytes) never matches the full marker");
    // the caption starts right after a reset: the last code before it is §r, not the marker's §p
    const codes = resolved.slice(0, resolved.indexOf("F")).match(/§./g);
    assert.equal(codes?.at(-1), "§r");
});

test("isFineTitle: prefix check by default, equality in the R3 fallback", () => {
    assert.ok(isFineTitle("§f§c§pFrame 3/12"));
    assert.ok(isFineTitle("§f§c§p"));
    assert.ok(!isFineTitle("§f§c§1"));
    assert.ok(!isFineTitle("Frame §f§c§p"));
    assert.ok(isFineTitle("§f§c§p", true));
    assert.ok(!isFineTitle("§f§c§pFrame", true));
    assert.ok(!isFineTitle(42));
});

test("JSON UI expressions match the stage-0 spike's working bindings", () => {
    assert.equal(HUD_TITLE_BINDING, "#hud_title_text_string");
    assert.equal(FORM_TITLE_BINDING, "#title_text");
    assert.equal(equalsExpr(HUD_TITLE_BINDING, VF_CODE.plain), "(#hud_title_text_string = '§f§c§1')");
    // R3 (retail 1.26.70.3): '%.Ns' counts UTF-8 bytes, so the '%.9s' slice matches; the character slice is kept
    assert.equal(prefixExpr(FORM_TITLE_BINDING, FINE_MARKER), "((('%.6s' * #title_text) = '§f§c§p') or (('%.9s' * #title_text) = '§f§c§p'))");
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
