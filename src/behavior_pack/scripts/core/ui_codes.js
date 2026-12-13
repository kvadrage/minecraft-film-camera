// Title codes for the optional JSON UI layers — pure (no Minecraft imports), unit-tested in
// tests/unit/ui_codes.test.mjs. Spec §2 (viewfinder overlay) and §9 (fine viewer).
//
// A code is a run of formatting codes ("§f§c§1"): the game renders nothing for it, so a client without our
// RP sees an empty title, and our RP's bindings compare the title text with these strings:
//  * hud_screen.json: filmcam_vf has one child per mode, visible while #hud_title_text_string equals its
//    code; a second modification hides the dark title box while the title starts with CODE_PREFIX
//    (stage-0 frame docs/stage0/01 shows that box behind a codes-only title).
//  * server_form.json: the picture label is visible while the form title starts with FINE_MARKER
//    ("('%.6s' * #title_text) = '§f§c§p'"); the main label gets the inverse binding.
// Hiding the overlay: setTitle(TITLE_CLEAR) — `title @s clear` and setTitle('') leave the binding on the last
// text (F4, F27), so the overlay would stay.
// The RP JSON files must use exactly these strings: a later unit test compares them (uiCodeLiterals).

/** Every code starts with this; the title-box hide checks it ('%.4s'). */
export const CODE_PREFIX = "§f§c";

/** Viewfinder overlay code per live mode (spec §2, raise step 7). */
export const VF_CODE = Object.freeze({
    plain: "§f§c§1",
    night: "§f§c§2",
    thermal: "§f§c§3",
});

/** The live modes in overlay order. */
export const VF_MODES = Object.freeze(/** @type {("plain" | "night" | "thermal")[]} */ (["plain", "night", "thermal"]));

/** Fine-viewer marker: an ActionForm title that starts with it shows the scaled picture label (spec §9). */
export const FINE_MARKER = "§f§c§p";

/**
 * R3 fallback (a build constant): if the client counts '§' differently in '%.Ns', the fine-viewer title is
 * exactly FINE_MARKER (an equality check in the JSON) and the caption moves to Details.
 */
export const FINE_TITLE_EXACT = false;

/** The title that hides the overlay: a reset code that renders nothing and starts with no code of ours. */
export const TITLE_CLEAR = "§r";

/** setTitle options of the overlay code (re-sent every VF_TITLE_RESEND_TICKS while raised). */
export const VF_TITLE_OPTIONS = Object.freeze({ fadeInDuration: 0, stayDuration: 12000, fadeOutDuration: 0 });
/** setTitle options of TITLE_CLEAR (restore step 4). */
export const TITLE_CLEAR_OPTIONS = Object.freeze({ fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 });
export const VF_TITLE_RESEND_TICKS = 100;

/** JSON UI bindings the codes are compared with. */
export const HUD_TITLE_BINDING = "#hud_title_text_string";
export const FORM_TITLE_BINDING = "#title_text";

/** Every code the RP must know (overlay codes first, then the fine marker). */
export const ALL_CODES = Object.freeze([VF_CODE.plain, VF_CODE.night, VF_CODE.thermal, FINE_MARKER]);

/**
 * Bedrock formatting-code characters: colours 0-9 a-f, the material colours g h i j m n p q s t u v,
 * k (obfuscated), l (bold), o (italic), r (reset) — every letter a…v. A string made only of these renders nothing.
 */
const FORMAT_CHARS = new Set([..."0123456789abcdefghijklmnopqrstuv"]);

/**
 * true if `s` is one or more "§x" pairs with valid format characters (a codes-only title renders nothing).
 * @param {string} s
 */
export function codesOnly(s) {
    if (typeof s !== "string" || s.length === 0 || s.length % 2 !== 0) return false;
    for (let i = 0; i < s.length; i += 2) {
        if (s[i] !== "§" || !FORMAT_CHARS.has(s[i + 1])) return false;
    }
    return true;
}

/**
 * The overlay code of a live mode, or undefined for an unknown mode.
 * @param {string} mode
 * @returns {string | undefined}
 */
export function vfCode(mode) {
    return Object.prototype.hasOwnProperty.call(VF_CODE, mode) ? VF_CODE[/** @type {keyof typeof VF_CODE} */ (mode)] : undefined;
}

/**
 * The live mode an overlay code shows, or undefined.
 * @param {string} code
 * @returns {"plain" | "night" | "thermal" | undefined}
 */
export function modeOfCode(code) {
    return VF_MODES.find((m) => VF_CODE[m] === code);
}

/**
 * The setTitle call of the overlay for a mode: { text, options } (undefined for an unknown mode).
 * @param {string} mode
 * @returns {{ text: string, options: typeof VF_TITLE_OPTIONS } | undefined}
 */
export function vfTitle(mode) {
    const text = vfCode(mode);
    return text === undefined ? undefined : { text, options: VF_TITLE_OPTIONS };
}

/** The setTitle call that hides the overlay. */
export function clearTitle() {
    return { text: TITLE_CLEAR, options: TITLE_CLEAR_OPTIONS };
}

/**
 * true if a title text starts with one of our codes (the title-box hide binding is the inverse).
 * @param {unknown} text
 */
export function isOurTitle(text) {
    return typeof text === "string" && text.startsWith(CODE_PREFIX);
}

/**
 * The fine viewer's ActionForm title: FINE_MARKER followed by the caption, or exactly FINE_MARKER in the R3
 * fallback (the caption then moves to Details).
 * @param {any} [caption] a string or RawMessage
 * @param {boolean} [exact] default FINE_TITLE_EXACT
 * @returns {string | { rawtext: any[] }}
 */
export function fineTitle(caption, exact = FINE_TITLE_EXACT) {
    if (exact || caption === undefined || caption === null || caption === "") return FINE_MARKER;
    return { rawtext: [{ text: FINE_MARKER }, typeof caption === "string" ? { text: caption } : caption] };
}

/**
 * true if a resolved form title is a fine-viewer title (prefix check, or equality in the R3 fallback).
 * @param {unknown} text
 * @param {boolean} [exact] default FINE_TITLE_EXACT
 */
export function isFineTitle(text, exact = FINE_TITLE_EXACT) {
    if (typeof text !== "string") return false;
    return exact ? text === FINE_MARKER : text.startsWith(FINE_MARKER);
}

/**
 * A JSON UI equality expression: (#binding = 'code').
 * @param {string} binding
 * @param {string} code
 */
export function equalsExpr(binding, code) {
    return `(${binding} = '${code}')`;
}

/**
 * A JSON UI prefix expression: (('%.Ns' * #binding) = 'code') with N = code.length in UTF-16 units ('§' is
 * one unit; R3 checks that the client counts it the same way).
 * @param {string} binding
 * @param {string} code
 */
export function prefixExpr(binding, code) {
    return `(('%.${code.length}s' * ${binding}) = '${code}')`;
}

/**
 * Every quoted '§…' code literal in a JSON UI file's text (for the test that compares the RP with this module).
 * @param {string} jsonText
 * @returns {Set<string>}
 */
export function uiCodeLiterals(jsonText) {
    const out = new Set();
    for (const m of String(jsonText).matchAll(/'((?:§.)+)'/g)) out.add(m[1]);
    return out;
}
