// E2E — the viewers' picture glyphs in logs and form reports. Shared by the harness (in the test pack: every
// tests/e2e/scripts/*.js is copied flat into scripts/) and tests/e2e/render_forms.mjs (node). No imports.
//
// A picture body (spec §9, core/glyphs.js) is rows of glyphs from our font pages: true colour = U+E200 + a colour
// code (v0.2's pages E2–F2, and since v0.3 the added colours on F3, F4 and F6–F8: a negative, 160 per row and 120 rows,
// ~57 KB of UTF-8, or a snapshot, up to 240 by 180, ~130 KB), fine (v0.1 P1 snapshots) = U+F500 + a DISPLAY256 index
// (80 per row, 60 rows). Logged whole, one picture form would make a FILMCAM_E2E line of 15–130 KB, and the pixel-font
// check of render_forms would reject every glyph. So each run of consecutive lines made only of picture glyphs becomes
// ONE placeholder line
//     [picture tc 160x120 #1a2b3c4d]      (page family, longest row × rows, FNV-1a hash of the run)
// in the logged copy; the in-memory form record keeps the real body for the tests. A line that mixes picture glyphs
// with other text is left alone (render_forms then reports the glyphs: they belong in pure picture rows only).

/** The picture pages: E200–F8FF, true colour but for v0.1's page in their middle, fine F500–F5FF. */
export const TC_FIRST = 0xe200;
export const TC_LAST = 0xf8ff;
export const PICTURE_FIRST = 0xf500;
export const PICTURE_LAST = 0xf5ff;
const ANY_PICTURE = /[\ue200-\uf8ff]/;
const PICTURE_LINE = /^[\ue200-\uf8ff]+$/;
/** A placeholder line written by collapsePictureText. */
export const PLACEHOLDER = /^\[picture (tc|fine|mixed) (\d+)x(\d+) #([0-9a-f]{8})\]$/;

/** @param {string} ch one character */
export function isPictureChar(ch) {
    const c = ch.codePointAt(0) ?? 0;
    return c >= TC_FIRST && c <= TC_LAST;
}

/** FNV-1a over UTF-16 code units → 8 hex digits (a stable digest, not a security hash). @param {string} s */
export function hash32(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
}

/**
 * The text with every run of pure picture lines replaced by one placeholder line (other lines unchanged).
 * @param {string} s
 * @returns {string}
 */
export function collapsePictureText(s) {
    if (typeof s !== "string" || !ANY_PICTURE.test(s)) return s;
    const lines = s.split("\n");
    const out = [];
    for (let i = 0; i < lines.length;) {
        if (!PICTURE_LINE.test(lines[i])) {
            out.push(lines[i]);
            i += 1;
            continue;
        }
        let j = i, w = 0, tc = false, fine = false;
        while (j < lines.length && PICTURE_LINE.test(lines[j])) {
            const l = lines[j];
            w = Math.max(w, l.length);
            for (let k = 0; k < l.length; k++) {
                const c = l.charCodeAt(k);
                if (c >= PICTURE_FIRST && c <= PICTURE_LAST) fine = true;
                else tc = true;
            }
            j += 1;
        }
        const kind = fine && tc ? "mixed" : tc ? "tc" : "fine";
        out.push(`[picture ${kind} ${w}x${j - i} #${hash32(lines.slice(i, j).join("\n"))}]`);
        i = j;
    }
    return out.join("\n");
}

/**
 * A copy of any loggable value (a RawMessage, a form record, a check detail) with every string collapsed. Plain
 * objects and arrays are copied; other objects (engine objects, Maps, typed arrays) are returned as they are, and a
 * value already seen maps to the same copy (cycles stay cycles, so JSON.stringify behaves as before).
 * @template T
 * @param {T} value
 * @param {Map<object, any>} [memo]
 * @returns {T}
 */
export function digestPictures(value, memo = new Map()) {
    if (typeof value === "string") return /** @type {any} */ (collapsePictureText(value));
    if (!value || typeof value !== "object") return value;
    if (memo.has(value)) return memo.get(value);
    if (Array.isArray(value)) {
        /** @type {any[]} */
        const out = [];
        memo.set(value, out);
        // by index: arrays the engine hands out (e.g. BlockStateType.validValues on BDS 1.26.66.1) pass Array.isArray
        // but are not iterable ("value is not iterable" with for…of)
        const n = value.length;
        for (let i = 0; i < n; i++) out.push(digestPictures(value[i], memo));
        return /** @type {any} */ (out);
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    /** @type {Record<string, any>} */
    const out = {};
    memo.set(value, out);
    for (const [k, v] of Object.entries(value)) out[k] = digestPictures(v, memo);
    return /** @type {any} */ (out);
}
