// World settings registry — pure (no Minecraft imports), unit-tested in tests/unit/settings.test.mjs.
// Spec §11 (Settings registry), decisions 15 and 17; the Prank Chest settings.js pattern.
//
// The engine keeps one mutable values object and stores it in the world dynamic property SETTINGS_PROPERTY:
//   {"v":1, …only the values that differ from the defaults…, …unknown keys kept…}
// Unreadable JSON → the defaults and one log line (parseStored(...).ok === false). Every entry point (the
// Camera Handbook's buttons, /filmcam:set) goes through the same validator as the loader (validValue), and the
// command's enum words are matched case-insensitively here because the engine does not enforce enum values
// (F30: 'Unknown word: %s').
//
// Adding an option = one OPTIONS entry + its lang keys + a test. An option with `feature` is listed (book,
// command, status) only while that build feature ships; its stored value is still read and kept.

/** The world dynamic property that holds the settings. */
export const SETTINGS_PROPERTY = "filmcam:settings";
/** The current stored format. */
export const SETTINGS_VERSION = 1;

/** @typedef {{ telephoto: boolean }} Features */

/**
 * Build features that options may depend on (build constants, not settings). telephoto ships only if R4 and the
 * owner's feel test pass (P10); until then the registry hides the telephoto option.
 * @type {Readonly<Features>}
 */
export const FEATURES = Object.freeze({ telephoto: false });

/**
 * @typedef {{
 *   id: string,
 *   type: "bool" | "choice",
 *   def: boolean | string,
 *   values?: string[],
 *   label: string,
 *   icon?: string,
 *   hidden?: boolean,
 *   feature?: keyof Features,
 * }} Option
 *   values: the words of a choice, in cycling order; label: lang key with one %s (the value);
 *   hidden: never listed; feature: listed only while that build feature ships.
 */

/** @type {readonly Option[]} */
export const OPTIONS = Object.freeze(/** @type {Option[]} */ ([
    // decision 15: exact coordinates in snapshot captions, off by default (then dimension + biome only)
    { id: "captionCoords", type: "bool", def: false, label: "filmcam.settings.caption_coords", icon: "textures/items/paper" },
    // telephoto 4×/8× (spec §4); switching it off drops raised players at 4×/8× to 2×
    { id: "telephoto", type: "bool", def: true, label: "filmcam.settings.telephoto", icon: "textures/items/filmcam/camera", feature: "telephoto" },
    // the script time per tick the add-on's background work may take (core/queue.js; v0.2): normal — a capture job
    // (a frame finishing after the instant shutter) runs at 20 ms, backing off to 10 and then 5 ms after a slow tick
    // (the pacer), a development at 5 ms; light — captures at 5 ms, developments at 2.5 ms. The viewers' negatives follow
    // it too (engine/viewer_flow.js: 5 / 2.5 ms). Read when a job starts. v0.1: 5 / 2.5 ms for both job kinds.
    { id: "captureLoad", type: "choice", def: "normal", values: ["normal", "light"], label: "filmcam.settings.capture_load", icon: "textures/items/redstone_dust" },
]).map((o) => Object.freeze(o)));

/** Lang keys of the words shown for values ('On', 'Off', 'Normal', 'Light'). */
export const VALUE_KEYS = Object.freeze({
    on: "filmcam.settings.on",
    off: "filmcam.settings.off",
    normal: "filmcam.settings.normal",
    light: "filmcam.settings.light",
});

const BY_ID = new Map(OPTIONS.map((o) => [o.id, o]));

/**
 * @typedef {{ captionCoords: boolean, telephoto: boolean, captureLoad: "normal" | "light" } & Record<string, any>} SettingsValues
 */

/** @param {string} id */
export function optionById(id) {
    return BY_ID.get(id);
}

/** A fresh object with every default. @returns {SettingsValues} */
export function defaults() {
    /** @type {Record<string, any>} */
    const out = {};
    for (const o of OPTIONS) out[o.id] = o.def;
    return /** @type {SettingsValues} */ (out);
}

/**
 * A value made valid for `opt`, or undefined if it can't be used (the loader, the book and the command
 * all use this one check).
 * @param {Option} opt
 * @param {unknown} value
 * @returns {boolean | string | undefined}
 */
export function validValue(opt, value) {
    if (opt.type === "bool") return typeof value === "boolean" ? value : undefined;
    if (opt.type === "choice") return typeof value === "string" && (opt.values ?? []).includes(value) ? value : undefined;
    return undefined;
}

/**
 * true if the option is shown in the book, accepted by /filmcam:set and printed by /filmcam:status.
 * @param {Option} opt
 * @param {Readonly<Features>} [features]
 */
export function isListed(opt, features = FEATURES) {
    return !opt.hidden && (!opt.feature || features[opt.feature] === true);
}

/** @param {Readonly<Features>} [features] */
export function listedOptions(features = FEATURES) {
    return OPTIONS.filter((o) => isListed(o, features));
}

/**
 * Upgrades of older stored formats: MIGRATIONS[n] turns a parsed v n object into a v n+1 object. v1 is the
 * first format, so there is none yet. A migration must keep keys it doesn't know.
 * @type {Readonly<Record<number, (obj: Record<string, any>) => Record<string, any>>>}
 */
export const MIGRATIONS = Object.freeze({});

/**
 * Parse the stored JSON. Bad or missing values fall back to their defaults; unknown keys are kept in `extra`.
 * A missing "v" reads as v1. An older version is migrated step by step; a newer one (written by a later
 * add-on version, then downgraded) is read leniently: known keys validated, the rest kept.
 * @param {unknown} raw the dynamic property value (undefined = never saved)
 * @param {{ migrations?: Readonly<Record<number, (obj: Record<string, any>) => Record<string, any>>>, version?: number }} [opts]
 *   test seams: the migration table and the current version
 * @returns {{ values: SettingsValues, extra: Record<string, any>, ok: boolean, version: number, migrated: boolean, newer: boolean }}
 *   ok = false: raw was unreadable (log one line; the defaults are in effect)
 */
export function parseStored(raw, opts = {}) {
    const migrations = opts.migrations ?? MIGRATIONS;
    const current = opts.version ?? SETTINGS_VERSION;
    const values = defaults();
    /** @type {Record<string, any>} */
    const extra = {};
    const bad = { values, extra, ok: false, version: current, migrated: false, newer: false };
    if (raw === undefined || raw === null || raw === "") return { values, extra, ok: true, version: current, migrated: false, newer: false };
    if (typeof raw !== "string") return bad;
    let obj;
    try {
        obj = JSON.parse(raw);
    } catch {
        return bad;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return bad;
    let v = obj.v === undefined ? 1 : obj.v;
    if (!Number.isInteger(v) || v < 1) return bad;
    const stored = v;
    let migrated = false;
    try {
        while (v < current) {
            const m = migrations[v];
            if (typeof m !== "function") return bad;
            obj = m(obj);
            if (!obj || typeof obj !== "object" || Array.isArray(obj)) return bad;
            v += 1;
            migrated = true;
        }
    } catch {
        return bad;
    }
    for (const [k, val] of Object.entries(obj)) {
        if (k === "v" || k === "__proto__") continue;
        const opt = BY_ID.get(k);
        if (!opt) {
            extra[k] = val;
            continue;
        }
        const okVal = validValue(opt, val);
        if (okVal !== undefined) values[k] = okVal;
    }
    return { values, extra, ok: true, version: stored, migrated, newer: stored > current };
}

/**
 * The JSON to store: the current version, only the values that differ from the defaults, unknown keys kept.
 * Invalid values are never written (they read as the default anyway).
 * @param {Record<string, any>} values
 * @param {Record<string, any>} [extra]
 */
export function serializeSettings(values, extra = {}) {
    /** @type {Record<string, any>} */
    const out = { v: SETTINGS_VERSION };
    for (const [k, val] of Object.entries(extra)) if (!BY_ID.has(k) && k !== "v" && k !== "__proto__") out[k] = val;
    for (const o of OPTIONS) {
        const val = validValue(o, values[o.id]);
        if (val !== undefined && val !== o.def) out[o.id] = val;
    }
    return JSON.stringify(out);
}

// ── Labels (lang keys; text.js-style RawMessages) ─────────────────────────────

/**
 * The lang key of a value's word.
 * @param {Option} opt
 * @param {unknown} value
 * @returns {string}
 */
export function valueKey(opt, value) {
    const v = validValue(opt, value) ?? opt.def; // an invalid value shows the default, which is in effect
    if (opt.type === "bool") return v === true ? VALUE_KEYS.on : VALUE_KEYS.off;
    return /** @type {Record<string, string>} */ (VALUE_KEYS)[String(v)] ?? `filmcam.settings.${String(v)}`;
}

/**
 * 'Coordinates on snapshots: Off' — the book's value line and button label, and the chat confirmation.
 * @param {Option} opt
 * @param {unknown} value
 */
export function optionLine(opt, value) {
    return { translate: opt.label, with: { rawtext: [{ translate: valueKey(opt, value) }] } };
}

/** Every lang key this module produces (for the lang test). */
export function settingsLangKeys() {
    /** @type {Set<string>} */
    const keys = new Set(Object.values(VALUE_KEYS));
    for (const o of OPTIONS) {
        keys.add(o.label);
        if (o.type === "choice") for (const v of o.values ?? []) keys.add(valueKey(o, v));
    }
    return keys;
}

// ── Entry points: the book and /filmcam:set ───────────────────────────────────

/**
 * @typedef {{ ok: true, values: SettingsValues, opt: Option, value: boolean | string, changed: boolean }} ChangeOk
 * @typedef {{ ok: false, error: "setting" | "value", word: string }} ChangeErr
 */

/**
 * A listed option by its id, any letter case ('captioncoords', 'CaptureLoad').
 * @param {unknown} word
 * @param {Readonly<Features>} [features]
 */
export function matchSetting(word, features = FEATURES) {
    if (typeof word !== "string") return undefined;
    const w = word.trim().toLowerCase();
    return listedOptions(features).find((o) => o.id.toLowerCase() === w);
}

/**
 * The value a word sets for an option: on/off for a bool, a choice's own words; any letter case.
 * @param {Option} opt
 * @param {unknown} word
 * @returns {boolean | string | undefined}
 */
export function matchValue(opt, word) {
    if (typeof word !== "string") return undefined;
    const w = word.trim().toLowerCase();
    if (opt.type === "bool") return w === "on" ? true : w === "off" ? false : undefined;
    return validValue(opt, (opt.values ?? []).find((v) => v.toLowerCase() === w));
}

/** The setting words for the command's enum (the listed ids). @param {Readonly<Features>} [features] */
export function settingWords(features = FEATURES) {
    return listedOptions(features).map((o) => o.id);
}

/** The value words for the command's enum (on, off and every listed choice word). @param {Readonly<Features>} [features] */
export function valueWords(features = FEATURES) {
    const out = [];
    for (const o of listedOptions(features)) {
        const ws = o.type === "bool" ? ["on", "off"] : [...(o.values ?? [])];
        for (const w of ws) if (!out.includes(w)) out.push(w);
    }
    return out;
}

/**
 * Set one option to a validated value; returns new values (the input is not changed).
 * @param {Record<string, any>} values
 * @param {Option} opt
 * @param {boolean | string} value already valid for opt
 * @returns {ChangeOk}
 */
function withValue(values, opt, value) {
    const before = validValue(opt, values[opt.id]) ?? opt.def;
    const next = /** @type {SettingsValues} */ ({ ...values, [opt.id]: value });
    return { ok: true, values: next, opt, value, changed: before !== value };
}

/**
 * /filmcam:set <setting> <value>: both words validated like the loader ('Unknown word: %s' on failure).
 * @param {Record<string, any>} values
 * @param {unknown} settingWord
 * @param {unknown} valueWord
 * @param {Readonly<Features>} [features]
 * @returns {ChangeOk | ChangeErr}
 */
export function applyWords(values, settingWord, valueWord, features = FEATURES) {
    const opt = matchSetting(settingWord, features);
    if (!opt) return { ok: false, error: "setting", word: String(settingWord ?? "") };
    const value = matchValue(opt, valueWord);
    if (value === undefined) return { ok: false, error: "value", word: String(valueWord ?? "") };
    return withValue(values, opt, value);
}

/**
 * The book's toggle (bool) or cycle (choice) button for an option id.
 * @param {Record<string, any>} values
 * @param {string} id
 * @param {Readonly<Features>} [features]
 * @returns {ChangeOk | ChangeErr}
 */
export function stepOption(values, id, features = FEATURES) {
    const opt = optionById(id);
    if (!opt || !isListed(opt, features)) return { ok: false, error: "setting", word: String(id) };
    const cur = validValue(opt, values[opt.id]) ?? opt.def;
    if (opt.type === "bool") return withValue(values, opt, !cur);
    const vs = opt.values ?? [];
    const next = vs[(vs.indexOf(String(cur)) + 1) % vs.length];
    return withValue(values, opt, next);
}

/**
 * The book's compare-and-set write: set one listed option to an explicit value — the target the reader chose on the
 * page they SAW (stepOption over the shown values), never a step over whatever is stored by now (another operator may
 * have changed it meanwhile). Validated like the loader; setting the value it already has is ok with changed false.
 * @param {Record<string, any>} values the current values
 * @param {string} id
 * @param {unknown} value
 * @param {Readonly<Features>} [features]
 * @returns {ChangeOk | ChangeErr}
 */
export function setOption(values, id, value, features = FEATURES) {
    const opt = optionById(id);
    if (!opt || !isListed(opt, features)) return { ok: false, error: "setting", word: String(id) };
    const v = validValue(opt, value);
    if (v === undefined) return { ok: false, error: "value", word: String(value) };
    return withValue(values, opt, v);
}

/**
 * [Reset to defaults]: every listed option back to its default; unlisted options keep their value.
 * @param {Record<string, any>} values
 * @param {Readonly<Features>} [features]
 * @returns {SettingsValues}
 */
export function resetValues(values, features = FEATURES) {
    const d = defaults();
    /** @type {Record<string, any>} */
    const out = { ...values };
    for (const o of listedOptions(features)) out[o.id] = d[o.id];
    return /** @type {SettingsValues} */ (out);
}

// ── Effective values ──────────────────────────────────────────────────────────

/**
 * Telephoto 4×/8× is offered only if the build ships it and the world setting is on.
 * @param {Record<string, any>} values
 * @param {Readonly<Features>} [features]
 */
export function telephotoEnabled(values, features = FEATURES) {
    return features.telephoto === true && values.telephoto !== false;
}

/**
 * The command word of a value ('on', 'off', 'normal', 'light'): the console's answers. An invalid value shows the
 * default, which is in effect.
 * @param {Option} opt
 * @param {unknown} value
 */
export function valueWord(opt, value) {
    const v = validValue(opt, value) ?? opt.def;
    return opt.type === "bool" ? (v ? "on" : "off") : String(v);
}

/**
 * Plain English for the console and logs: "captionCoords=off captureLoad=normal".
 * @param {Record<string, any>} values
 * @param {Readonly<Features>} [features]
 */
export function settingsText(values, features = FEATURES) {
    return listedOptions(features).map((o) => `${o.id}=${valueWord(o, values[o.id])}`).join(" ");
}

/**
 * Did any listed option change between two value sets? (A save that changed nothing logs nothing.)
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 * @param {Readonly<Features>} [features]
 */
export function listedChanged(a, b, features = FEATURES) {
    return listedOptions(features).some((o) => (validValue(o, a?.[o.id]) ?? o.def) !== (validValue(o, b?.[o.id]) ?? o.def));
}
