// Text helpers — pure (no Minecraft imports), unit-tested in tests/unit/text.test.mjs.
//
// Rules verified on the retail client (Prank Chest, Android 1.26.70.3, 2026-12-12; skill
// bedrock-addon-pipeline, references/pipeline.md §5):
//  * all UI text is a RawMessage with lang keys from the resource pack (tr / cat / lines);
//  * a colour code keeps going across "\n" inside one form body → lines() joins with "§r\n";
//  * only glyphs the pixel font has: one other character turns the WHOLE text element (form body,
//    button label, chat line) into a thin fallback font → bullets "∙ ", arrows "»", never "•", "→", "✔";
//  * a number and its unit are joined by a no-break space (U+00A0): the game never wraps between them;
//  * never put colour codes into button labels (light grey buttons, green while pressed).

export const NS = "filmcam";

/** @param {any} x */
const asRaw = (x) => (typeof x === "string" ? { text: x } : x);

/** { translate: key } or { translate: key, with: { rawtext: [...] } } */
export function tr(key, ...args) {
    return args.length ? { translate: key, with: { rawtext: args.map(asRaw) } } : { translate: key };
}
export const txt = (text) => ({ text });

/** Concatenate RawMessages / strings (empty parts are dropped). */
export function cat(...parts) {
    return { rawtext: parts.filter((p) => p !== undefined && p !== null && p !== "").map(asRaw) };
}

/** Lines joined with newlines; every break resets the formatting ("§r\n"). */
export function lines(...parts) {
    const out = [];
    parts.filter(Boolean).forEach((p, i) => {
        if (i) out.push({ text: "§r\n" });
        out.push(asRaw(p));
    });
    return { rawtext: out };
}

// ── Glyphs the game's pixel font has ───────────────────────────────────────────
// Tested in the retail game's chat (1.26.70.3): ASCII, Latin-1 (incl. U+00A0, «», ·), Cyrillic and the
// characters below stay pixel; "•", "→", "✔", "✓", "▪", "►" switch the element to the fallback font.
// ("·" stays pixel but looks like a short dash at a line start — a bad separator.)
export const BULLET = "∙ ";
export const ARROW = "»";
export const NBSP = " ";
export const PIXEL_EXTRA = new Set(["—", "…", "×", "≤", "∙", "■", "«", "»", "·"]);
/** @param {string} ch one character */
export function isPixelGlyph(ch) {
    const c = ch.codePointAt(0) ?? 0;
    return c < 0x7f || (c >= 0xa0 && c <= 0xff) || (c >= 0x400 && c <= 0x4ff) || PIXEL_EXTRA.has(ch);
}

// ── Durations ──────────────────────────────────────────────────────────────────
export const TICKS_PER_SECOND = 20;

/**
 * [[number, unit], …] — "2 s", "2 min 30 s", "1 h 5 min" (hours show h + min only). Whole seconds only: the server
 * doesn't know the reader's language, so a decimal point would reach Russian pages too («0.4 с назад», battery
 * 2026-12-13); 0.4 s reads "0 s", 59.5 s "1 min".
 * @param {number} ticks
 * @returns {[string, "h" | "min" | "s"][]}
 */
export function durationParts(ticks) {
    const secs = Math.round(Math.max(0, ticks) / TICKS_PER_SECOND);
    if (secs < 60) return [[String(secs), "s"]];
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
    /** @type {[string, "h" | "min" | "s"][]} */
    const out = [];
    if (h) out.push([String(h), "h"]);
    if (m) out.push([String(m), "min"]);
    if (s && !h) out.push([String(s), "s"]);
    if (!out.length) out.push(["0", "s"]);
    return out;
}

/**
 * The same as a RawMessage with unit lang keys: { rawtext: [{text:"1 "},{translate:"<ns>.unit.min"},…] }.
 * The server doesn't know the reader's locale: numbers stay language-neutral (whole, no decimal separator), units
 * are lang keys.
 * @param {number} ticks
 */
export function durationRaw(ticks) {
    const rawtext = [];
    durationParts(ticks).forEach(([n, unit], i) => {
        rawtext.push({ text: `${i ? " " : ""}${n}${NBSP}` }, { translate: `${NS}.unit.${unit}` });
    });
    return { rawtext };
}

/** Plain English text (server console, logs): "1 min 30 s". */
export function durationText(ticks) {
    return durationParts(ticks).map(([n, u]) => `${n} ${u}`).join(" ");
}
