// src/behavior_pack/scripts/core/settings.js — run: node --test tests/unit/settings.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    SETTINGS_PROPERTY, SETTINGS_VERSION, FEATURES, OPTIONS, VALUE_KEYS, MIGRATIONS,
    optionById, defaults, validValue, isListed, listedOptions, parseStored, serializeSettings, valueKey, optionLine,
    settingsLangKeys, matchSetting, matchValue, settingWords, valueWords, applyWords, stepOption, resetValues,
    telephotoEnabled, settingsText, setOption, valueWord, listedChanged,
} from "../../src/behavior_pack/scripts/core/settings.js";

import { readFileSync } from "node:fs";
import { rayBudgetMs, captureBudgetMs, CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT, RAY_MS_BY_LOAD } from "../../src/behavior_pack/scripts/core/queue.js";

const TELE = Object.freeze({ telephoto: true });
const NO_TELE = Object.freeze({ telephoto: false });
const opt = (id) => /** @type {any} */ (optionById(id));

test("the registry is the spec's three options with their defaults (§11, decision 15)", () => {
    assert.equal(SETTINGS_PROPERTY, "filmcam:settings");
    assert.equal(SETTINGS_VERSION, 1);
    assert.deepEqual(OPTIONS.map((o) => [o.id, o.type, o.def]), [
        ["captionCoords", "bool", false],
        ["telephoto", "bool", true],
        ["captureLoad", "choice", "normal"],
    ]);
    assert.deepEqual(opt("captureLoad").values, ["normal", "light"]);
    assert.deepEqual(defaults(), { captionCoords: false, telephoto: true, captureLoad: "normal" });
    assert.notEqual(defaults(), defaults(), "a fresh object each time");
    assert.equal(FEATURES.telephoto, false, "telephoto is not shipped until P10");
    assert.ok(Object.isFrozen(OPTIONS) && OPTIONS.every((o) => Object.isFrozen(o)));
});

test("every option has a lang label with one value, lower-case keys the lang test can find, and an icon", () => {
    for (const o of OPTIONS) {
        assert.match(o.label, /^filmcam\.settings\.[a-z0-9_]+$/, o.id);
        assert.equal(typeof o.icon, "string");
        assert.ok(o.def === validValue(o, o.def), `${o.id}: the default is valid`);
    }
    for (const k of Object.values(VALUE_KEYS)) assert.match(k, /^filmcam\.settings\.[a-z0-9_]+$/);
    assert.deepEqual([...settingsLangKeys()].sort(), [
        "filmcam.settings.caption_coords", "filmcam.settings.capture_load", "filmcam.settings.light", "filmcam.settings.normal",
        "filmcam.settings.off", "filmcam.settings.on", "filmcam.settings.telephoto",
    ]);
});

test("telephoto is a registry flag: listed only when the build ships it", () => {
    assert.deepEqual(listedOptions(NO_TELE).map((o) => o.id), ["captionCoords", "captureLoad"]);
    assert.deepEqual(listedOptions(TELE).map((o) => o.id), ["captionCoords", "telephoto", "captureLoad"]);
    assert.deepEqual(listedOptions().map((o) => o.id), ["captionCoords", "captureLoad"], "the build default");
    assert.equal(isListed(opt("telephoto"), NO_TELE), false);
    assert.equal(isListed(opt("captionCoords"), NO_TELE), true);
    assert.equal(isListed({ ...opt("captionCoords"), hidden: true }, TELE), false);
});

test("validValue: booleans only for bools, a listed word only for choices", () => {
    const b = opt("captionCoords"), c = opt("captureLoad");
    assert.equal(validValue(b, true), true);
    assert.equal(validValue(b, false), false);
    for (const bad of ["true", 1, 0, null, undefined, "on", {}]) assert.equal(validValue(b, bad), undefined, JSON.stringify(bad));
    assert.equal(validValue(c, "light"), "light");
    for (const bad of ["Light", "heavy", "", 1, true, null, "toString"]) assert.equal(validValue(c, bad), undefined, JSON.stringify(bad));
});

test("parseStored: nothing saved → defaults, ok", () => {
    for (const raw of [undefined, null, ""]) {
        const r = parseStored(raw);
        assert.deepEqual(r.values, defaults());
        assert.deepEqual(r.extra, {});
        assert.equal(r.ok, true);
    }
});

test("parseStored: unreadable → defaults and ok = false (one log line)", () => {
    for (const raw of ["{", "[1,2]", "42", "null", '"text"', "true", 5, true, { v: 1 }, '{"v":0}', '{"v":-1}', '{"v":1.5}', '{"v":"1"}']) {
        const r = parseStored(raw);
        assert.equal(r.ok, false, JSON.stringify(raw));
        assert.deepEqual(r.values, defaults());
    }
});

test("parseStored: valid values read, invalid ones fall back per option, unknown keys kept", () => {
    const r = parseStored(JSON.stringify({ v: 1, captionCoords: true, captureLoad: "heavy", telephoto: "no", future: { x: 1 }, n: 3 }));
    assert.equal(r.ok, true);
    assert.deepEqual(r.values, { captionCoords: true, telephoto: true, captureLoad: "normal" });
    assert.deepEqual(r.extra, { future: { x: 1 }, n: 3 });
    assert.equal(r.version, 1);
    assert.equal(r.migrated, false);
    assert.equal(r.newer, false);
});

test("parseStored: a missing v reads as v1", () => {
    const r = parseStored('{"captureLoad":"light"}');
    assert.equal(r.ok, true);
    assert.equal(r.values.captureLoad, "light");
    assert.equal(r.version, 1);
});

test("parseStored: a telephoto value is kept even while telephoto isn't shipped (it is still a known option)", () => {
    const r = parseStored('{"v":1,"telephoto":false}');
    assert.equal(r.values.telephoto, false);
    assert.equal(serializeSettings(r.values, r.extra), '{"v":1,"telephoto":false}');
});

test("parseStored: a __proto__ key can't pollute anything", () => {
    const r = parseStored('{"v":1,"__proto__":{"captionCoords":true,"polluted":1},"captionCoords":false}');
    assert.equal(r.ok, true);
    assert.equal(r.values.captionCoords, false);
    assert.equal(/** @type {any} */ ({}).polluted, undefined);
    assert.equal(Object.getPrototypeOf(r.extra), Object.prototype);
    assert.equal(/** @type {any} */ (r.extra).polluted, undefined);
    assert.equal(serializeSettings(r.values, r.extra), '{"v":1}');
});

test("serializeSettings: v1, only non-defaults, unknown keys kept, invalid values never written", () => {
    assert.equal(serializeSettings(defaults()), '{"v":1}');
    assert.equal(serializeSettings({ ...defaults(), captionCoords: true, captureLoad: "light" }), '{"v":1,"captionCoords":true,"captureLoad":"light"}');
    assert.equal(serializeSettings({ captionCoords: "yes", captureLoad: "heavy", telephoto: 0 }), '{"v":1}');
    assert.equal(serializeSettings(defaults(), { zzz: [1], v: 9, captionCoords: true }), '{"v":1,"zzz":[1]}', "extra can't override known keys or v");
});

test("round trip: parse(serialize(x)) == x for every combination, and unknown keys survive", () => {
    for (const captionCoords of [false, true]) for (const telephoto of [false, true]) for (const captureLoad of ["normal", "light"]) {
        const values = { captionCoords, telephoto, captureLoad };
        const r = parseStored(serializeSettings(values, { later: "x" }));
        assert.deepEqual(r.values, values);
        assert.deepEqual(r.extra, { later: "x" });
        assert.equal(serializeSettings(r.values, r.extra), serializeSettings(values, { later: "x" }), "stable");
    }
});

test("migration hooks: older versions are upgraded step by step; a missing or throwing step → defaults", () => {
    assert.deepEqual(Object.keys(MIGRATIONS), [], "v1 is the first format");
    const migrations = {
        1: (o) => ({ ...o, v: 2, captionCoords: o.coords === "yes", coords: undefined }),
        2: (o) => ({ ...o, v: 3, captureLoad: o.slow ? "light" : "normal", slow: undefined }),
    };
    const r = parseStored('{"v":1,"coords":"yes","slow":true,"keep":1}', { migrations, version: 3 });
    assert.equal(r.ok, true);
    assert.equal(r.migrated, true);
    assert.equal(r.version, 1, "the stored version is reported");
    assert.deepEqual(r.values, { captionCoords: true, telephoto: true, captureLoad: "light" });
    assert.deepEqual(r.extra, { coords: undefined, slow: undefined, keep: 1 });
    const r2 = parseStored('{"v":2,"slow":true}', { migrations, version: 3 });
    assert.equal(r2.values.captureLoad, "light");
    assert.equal(r2.values.captionCoords, false, "only the steps from v2 on ran");
    assert.equal(parseStored('{"v":1}', { migrations: { 1: migrations[1] }, version: 3 }).ok, false, "a missing step");
    assert.equal(parseStored('{"v":1}', { migrations: { 1: () => { throw new Error("x"); } }, version: 2 }).ok, false);
    assert.equal(parseStored('{"v":1}', { migrations: { 1: () => /** @type {any} */ (null) }, version: 2 }).ok, false);
});

test("a newer stored version is read leniently: known keys validated, the rest kept", () => {
    const r = parseStored('{"v":7,"captionCoords":true,"captureLoad":"ultra","newThing":1}');
    assert.equal(r.ok, true);
    assert.equal(r.newer, true);
    assert.equal(r.version, 7);
    assert.deepEqual(r.values, { captionCoords: true, telephoto: true, captureLoad: "normal" });
    assert.deepEqual(r.extra, { newThing: 1 });
});

test("labels: 'Coordinates on snapshots: Off' style lines with lang keys only", () => {
    assert.equal(valueKey(opt("captionCoords"), true), "filmcam.settings.on");
    assert.equal(valueKey(opt("captionCoords"), false), "filmcam.settings.off");
    assert.equal(valueKey(opt("captionCoords"), "junk"), "filmcam.settings.off");
    assert.equal(valueKey(opt("telephoto"), "junk"), "filmcam.settings.on", "an invalid bool shows its default (telephoto: on)");
    assert.equal(valueKey(opt("telephoto"), false), "filmcam.settings.off");
    assert.equal(valueKey(opt("captureLoad"), "light"), "filmcam.settings.light");
    assert.equal(valueKey(opt("captureLoad"), "junk"), "filmcam.settings.normal", "an invalid value shows the default");
    assert.deepEqual(optionLine(opt("captionCoords"), false), {
        translate: "filmcam.settings.caption_coords",
        with: { rawtext: [{ translate: "filmcam.settings.off" }] },
    });
});

test("command words: setting ids and value words matched case-insensitively; unshipped telephoto is an unknown word", () => {
    assert.equal(matchSetting("captioncoords", NO_TELE)?.id, "captionCoords");
    assert.equal(matchSetting("CAPTURELOAD", NO_TELE)?.id, "captureLoad");
    assert.equal(matchSetting(" captureLoad ", NO_TELE)?.id, "captureLoad");
    assert.equal(matchSetting("telephoto", NO_TELE), undefined);
    assert.equal(matchSetting("telephoto", TELE)?.id, "telephoto");
    for (const bad of ["", "coords", "debug", "toString", undefined, 3]) assert.equal(matchSetting(bad, TELE), undefined, String(bad));
    assert.equal(matchValue(opt("captionCoords"), "ON"), true);
    assert.equal(matchValue(opt("captionCoords"), "Off"), false);
    assert.equal(matchValue(opt("captionCoords"), "true"), undefined, "on | off only (spec §11)");
    assert.equal(matchValue(opt("captionCoords"), "light"), undefined);
    assert.equal(matchValue(opt("captureLoad"), "LIGHT"), "light");
    assert.equal(matchValue(opt("captureLoad"), "on"), undefined);
    assert.equal(matchValue(opt("captureLoad"), undefined), undefined);
    assert.deepEqual(settingWords(NO_TELE), ["captionCoords", "captureLoad"]);
    assert.deepEqual(settingWords(TELE), ["captionCoords", "telephoto", "captureLoad"]);
    assert.deepEqual(valueWords(TELE), ["on", "off", "normal", "light"]);
});

test("applyWords: /filmcam:set validates both words like the loader and never mutates its input", () => {
    const v0 = defaults();
    const r = applyWords(v0, "CaptionCoords", "on", NO_TELE);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.values.captionCoords, true);
    assert.equal(r.changed, true);
    assert.equal(r.opt.id, "captionCoords");
    assert.equal(v0.captionCoords, false, "input untouched");
    const same = applyWords(r.values, "captioncoords", "ON", NO_TELE);
    assert.equal(same.ok && same.changed, false, "setting the current value is no change");
    assert.deepEqual(applyWords(v0, "zoom", "on", NO_TELE), { ok: false, error: "setting", word: "zoom" });
    assert.deepEqual(applyWords(v0, "telephoto", "off", NO_TELE), { ok: false, error: "setting", word: "telephoto" });
    assert.deepEqual(applyWords(v0, "captureLoad", "heavy", NO_TELE), { ok: false, error: "value", word: "heavy" });
    assert.deepEqual(applyWords(v0, "captureLoad", undefined, NO_TELE), { ok: false, error: "value", word: "" });
    const t = applyWords(v0, "telephoto", "off", TELE);
    assert.equal(t.ok && t.values.telephoto, false);
    // whatever the entry point wrote serializes and loads back the same
    if (t.ok) assert.deepEqual(parseStored(serializeSettings(t.values)).values, t.values);
});

test("stepOption: the book's toggle for bools and cycle for choices; unlisted options refused", () => {
    let v = defaults();
    const a = stepOption(v, "captionCoords", NO_TELE);
    assert.equal(a.ok && a.values.captionCoords, true);
    const b = stepOption(a.ok ? a.values : v, "captionCoords", NO_TELE);
    assert.equal(b.ok && b.values.captionCoords, false);
    const c1 = stepOption(v, "captureLoad", NO_TELE);
    assert.equal(c1.ok && c1.values.captureLoad, "light");
    const c2 = stepOption(c1.ok ? c1.values : v, "captureLoad", NO_TELE);
    assert.equal(c2.ok && c2.values.captureLoad, "normal", "cycles back");
    const junk = stepOption({ ...v, captureLoad: "junk" }, "captureLoad", NO_TELE);
    assert.equal(junk.ok && junk.values.captureLoad, "light", "an invalid stored value counts as the default");
    assert.deepEqual(stepOption(v, "telephoto", NO_TELE), { ok: false, error: "setting", word: "telephoto" });
    assert.equal(stepOption(v, "telephoto", TELE).ok, true);
    assert.deepEqual(stepOption(v, "nope", TELE), { ok: false, error: "setting", word: "nope" });
    assert.equal(v.captionCoords, false, "input untouched");
});

test("resetValues: listed options back to their defaults; an unlisted option keeps its value", () => {
    const v = { captionCoords: true, telephoto: false, captureLoad: "light" };
    assert.deepEqual(resetValues(v, NO_TELE), { captionCoords: false, telephoto: false, captureLoad: "normal" });
    assert.deepEqual(resetValues(v, TELE), defaults());
    assert.equal(v.captionCoords, true, "input untouched");
});

test("telephotoEnabled needs the shipped build and the setting", () => {
    assert.equal(telephotoEnabled(defaults(), NO_TELE), false);
    assert.equal(telephotoEnabled(defaults(), TELE), true);
    assert.equal(telephotoEnabled({ ...defaults(), telephoto: false }, TELE), false);
    assert.equal(telephotoEnabled(defaults()), false, "build default");
});

test("settingsText: plain English for the console, listed options only", () => {
    assert.equal(settingsText(defaults(), NO_TELE), "captionCoords=off captureLoad=normal");
    assert.equal(settingsText({ captionCoords: true, telephoto: false, captureLoad: "light" }, TELE), "captionCoords=on telephoto=off captureLoad=light");
    assert.equal(settingsText({ captureLoad: 5 }, NO_TELE), "captionCoords=off captureLoad=normal");
});

test("setOption: the book's compare-and-set target, validated like the loader; the input is never changed", () => {
    const cur = Object.freeze({ ...defaults() });
    const on = setOption(cur, "captionCoords", true, NO_TELE);
    assert.ok(on.ok && on.changed && on.values.captionCoords === true && on.value === true, JSON.stringify(on));
    assert.equal(cur.captionCoords, false, "input untouched");
    const same = setOption({ ...cur, captionCoords: true }, "captionCoords", true, NO_TELE);
    assert.ok(same.ok && !same.changed, "already that value: ok, nothing to write");
    assert.deepEqual(setOption(cur, "captionCoords", "on", NO_TELE), { ok: false, error: "value", word: "on" }, "a word is not a value");
    assert.deepEqual(setOption(cur, "captureLoad", "heavy", NO_TELE), { ok: false, error: "value", word: "heavy" });
    assert.equal(setOption(cur, "captureLoad", "light", NO_TELE).ok, true);
    assert.deepEqual(setOption(cur, "telephoto", false, NO_TELE), { ok: false, error: "setting", word: "telephoto" }, "unshipped telephoto is refused");
    assert.equal(setOption(cur, "telephoto", false, TELE).ok, true);
    assert.deepEqual(setOption(cur, "nope", true, NO_TELE), { ok: false, error: "setting", word: "nope" });
    // the race the compare-and-set exists for: the page showed Off, someone switched it On meanwhile → the button means "On"
    const target = stepOption(cur, "captionCoords", NO_TELE);
    assert.ok(target.ok && target.value === true);
    const raced = setOption({ ...cur, captionCoords: true }, "captionCoords", target.ok ? target.value : undefined, NO_TELE);
    assert.ok(raced.ok && raced.values.captionCoords === true && !raced.changed, "never flipped back to Off");
});

test("valueWord and listedChanged: console words, and whether a save changed anything listed", () => {
    assert.equal(valueWord(opt("captionCoords"), true), "on");
    assert.equal(valueWord(opt("captionCoords"), "yes"), "off", "invalid → the default, which is in effect");
    assert.equal(valueWord(opt("captureLoad"), "light"), "light");
    assert.equal(valueWord(opt("captureLoad"), 7), "normal");
    assert.equal(listedChanged(defaults(), { ...defaults() }, NO_TELE), false);
    assert.equal(listedChanged(defaults(), { ...defaults(), captureLoad: "light" }, NO_TELE), true);
    assert.equal(listedChanged(defaults(), { ...defaults(), telephoto: false }, NO_TELE), false, "an unlisted option doesn't count");
    assert.equal(listedChanged(defaults(), { ...defaults(), telephoto: false }, TELE), true);
    assert.equal(listedChanged(defaults(), { captionCoords: "junk" }, NO_TELE), false, "junk reads as the default");
});

test("v0.2 captureLoad: its words are the loads the work queue knows — normal: captures 20 → 10 → 5 ms per tick (the pacer), developments 5; light: captures 5, developments 2.5 — and the option's comment says exactly these numbers", () => {
    const c = opt("captureLoad");
    assert.deepEqual(Object.keys(RAY_MS_BY_LOAD).sort(), [...c.values].sort(), "a development budget for every word of the option");
    assert.deepEqual(CAPTURE_RAY_MS.map((_, level) => captureBudgetMs("normal", level)), [20, 10, 5], "normal: the pacer's levels");
    assert.deepEqual(CAPTURE_RAY_MS.map((_, level) => captureBudgetMs("light", level)), [5, 5, 5], "light: 5 ms whatever the pacer says");
    assert.equal(CAPTURE_RAY_MS_LIGHT, 5);
    assert.deepEqual([rayBudgetMs("normal"), rayBudgetMs("light")], [5, 2.5]);
    // 'Light: … the game stays smoother': light never gives the background work more time per tick than normal
    for (let level = 0; level < CAPTURE_RAY_MS.length; level++) assert.ok(captureBudgetMs("light", level) <= captureBudgetMs("normal", level), `level ${level}`);
    assert.ok(rayBudgetMs("light") < rayBudgetMs("normal"));
    // the comment over the option (it said '5 ms (normal) or 2.5 ms (light)' for both job kinds until v0.2) names the queue's numbers
    const src = readFileSync(new URL("../../src/behavior_pack/scripts/core/settings.js", import.meta.url), "utf8").split("\n");
    const at = src.findIndex((l) => l.includes('id: "captureLoad"'));
    let from = at;
    while (from > 0 && src[from - 1].trim().startsWith("//")) from--;
    const comment = src.slice(from, at).join(" ");
    assert.ok(at > 0 && from < at, "the option has a comment");
    assert.match(comment, new RegExp(`capture job.*${CAPTURE_RAY_MS[0]} ms.*${CAPTURE_RAY_MS[1]}.*${CAPTURE_RAY_MS[2]} ms`), comment);
    assert.match(comment, new RegExp(`development at ${RAY_MS_BY_LOAD.normal} ms.*light.*captures at ${CAPTURE_RAY_MS_LIGHT} ms.*developments at ${RAY_MS_BY_LOAD.light} ms`), comment);
});
