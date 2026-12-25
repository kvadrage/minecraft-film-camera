// Codecs for frames and pictures — pure (no Minecraft imports), FROZEN formats (spec §6, §7, §9).
// Tests: tests/unit/codec.test.mjs.
//
// W1  raw frame payload (v0.1): "W1:" + base64url(the raw pixel words of core/pixel.js, big-endian, no padding).
//     Always 25,603 chars for 80×60 (22,019 for 96×43). Lives only in world film-store records (§7). Still read forever.
// R1  raw frame payload (v0.2, the planar raw codec of §6 / stage-1b S14, spikes/stage2/capture): "R1:" + base64url(the
//     P1 token streams (below) of the four byte planes of the raw words, the most significant byte first: plane p holds
//     (word >>> (24 − 8p)) & 255 of every pixel row-major, its tokens never reach into the next plane). 7–15 % of W1 on
//     real captures; worst case (noise, all literals) 4·(n + ceil(n/128)) bytes, W1 + 0.8 %. v0.1 refused it by name.
// P1  developed picture (v0.1): "P1:" + base64url(a token stream over the w×h DISPLAY256 index bytes, row-major, one
//     plane):
//       0x00–0x7F  literal: (t+1) bytes follow                        1…128 bytes
//       0x80–0xBF  repeat the next byte (t−0x7D) times                3…66
//       0xC0–0xFF  copy (t−0xBD) bytes from the row above (pos − w)   3…66, never on row 0
//     Tokens run on across row ends. Worst case (all literals): n + ceil(n/128) bytes = 4,838 B → 6,454 chars (80×60).
//     Still read (and drawn: glyph page F5) forever; v0.2 writes P2.
// P2  developed picture (v0.2, true colour): "P2:" + base64url(bytes):
//       byte 0              palette count − 1 (1…256 entries)
//       2 bytes per entry   a TC code (core/develop.js: 0–4095 rgb444, 4096–4351 grey), big-endian, < TC_COUNT
//       the rest            the P1 token stream over the w×h palette indices (each < count), row-major
//     The palette holds the picture's own colours (real captures: 46–67 of them); an encoder that meets more than 256
//     keeps the 256 most frequent and maps the others to the nearest of them (RGB distance). Sizes (stage-2 capture
//     spike, 12-bit without dither): 1.0–1.7 KB at 80×60, 1.6–2.4 KB at 120×90, 2.2–3.2 KB at 160×120 (4.3–5.9 KB
//     with the see-through plants); fitP2() reduces the palette (then the resolution) of the rare picture over its cap.
// F1  a film of the new drawing (0.3): "F1:" + the text core/photo/film.js writes and reads — what every pixel IS, not
//     what colour it has. This module only carries it: decodeStoreFrame gives it back undecoded (`film`), since opening it
//     takes tens of ms and belongs in steps (openFilmSteps, developSteps). ASCII without '"' and '\', so no escaping.
// P3  developed picture (0.3): "P3:" + a size sign (P3_SIZES: 1 240×180, 2 160×120, 3 120×90 — the picture's OWN size; the
//     snapshot's header stays the film's, 120×90 or 160×120) + signs of a 91-sign alphabet (P3_SIGNS: 13 bits in two of
//     them), the stream core/photo/picture_text.js packs and opens. This module checks prefix, size sign and signs only
//     (p3Error) and gives the text back undecoded (`pic`); whether the stream is whole is found when it is opened in steps
//     (openPictureSteps: null = damaged). This module imports nothing of core/photo/ (film.js and thin.js import it): the
//     prefixes, size signs and alphabet stand here a second time, and codec.test.mjs compares them with core/photo's.
// Records: store frame {"v":1,"h":header,"px":"W1:…" | "R1:…" | "F1:…"} ≤ 27,000 B, one property (§7: v0.1 writes W1,
//          v0.2 R1, 0.3 F1 — the "R1:" prefix v0.1 reserved for exactly this, so the envelope stays version 1). A record larger than one
//          property declares its part count — {"v":1,"n":N,"h":header,"px":…}, N = 2…STORE_PARTS_MAX — and the
//          store keeps it as N parts of ≤ 27,000 B cut at character boundaries (storeRecordParts): part 0 under
//          filmcam:fr|<roll>|<i>, part k under filmcam:fr|<roll>|<i>|<k> (core/film_store.js), written and deleted
//          together; readers join the parts (film_store readFrame) and decodeStoreFrame checks N against them.
//          Snapshot snap JSON + pic ≤ 8,000 B with a P1 picture (§1), ≤ 12,000 B with P2, ≤ 18,000 B with P3; Photo
//          Frame record ≤ 8,000 B with P1 (§10), ≤ 12,288 B with P2, ≤ 18,432 B with P3 (room for the hanger's names around
//          any such snapshot); frame header JSON ≤ 1 KB (1,024 B) (§6). Sizes are UTF-8 bytes (F17): names may be Cyrillic.
// Encoders assert (throw RangeError: a bug, never written). Decoders validate everything and return
// {ok:false, reason} — they never throw, so damaged data falls back to the text tier ('This snapshot is damaged').
// Every shipped format needs a reader forever: never change one — a new format gets a new prefix.

import { TC_COUNT, TC_GREY, codeColor } from "./develop.js";

export const W1_PREFIX = "W1:";
export const R1_PREFIX = "R1:";
export const P1_PREFIX = "P1:";
export const P2_PREFIX = "P2:";
export const F1_PREFIX = "F1:";
export const P3_PREFIX = "P3:";

/**
 * The capture sizes that can be written and read: v0.1's 80×60 (and 96×43 if R2 shows a horizontal FOV), v0.2's 120×90
 * and 160×120 (docs/v0.2-PLAN.md Q). The first entry stays 80×60 (engine/capture_world.js CAPTURE_W/H reads it until
 * the capture size is set there).
 */
export const FRAME_SIZES = Object.freeze([
    Object.freeze({ w: 80, h: 60 }), Object.freeze({ w: 96, h: 43 }), Object.freeze({ w: 120, h: 90 }), Object.freeze({ w: 160, h: 120 }),
]);

/**
 * The picture sizes a snapshot may carry: v0.1's capture sizes and the v0.2 ones (docs/v0.2-PLAN.md: 120×90 and
 * 160×120; the default capture is 160×120). P2 pictures and snapshot headers are checked against this list; the raw
 * frame sizes are FRAME_SIZES (area Q adds the v0.2 sizes there).
 */
export const PICTURE_SIZES = Object.freeze([
    Object.freeze({ w: 80, h: 60 }), Object.freeze({ w: 96, h: 43 }), Object.freeze({ w: 120, h: 90 }), Object.freeze({ w: 160, h: 120 }),
]);
/**
 * The sizes a P1 picture can have: v0.1's two capture sizes, FROZEN with the format. P1 is v0.1's picture and never
 * grows with the raw frame sizes (FRAME_SIZES gains 120×90 and 160×120 in v0.2): a larger picture is a P2 picture.
 */
export const P1_SIZES = Object.freeze([Object.freeze({ w: 80, h: 60 }), Object.freeze({ w: 96, h: 43 })]);

export const HEADER_MAX = 1024;
/** One store property: a single-part record, or one part of a larger one (≤ PROPERTY_MAX, F36). */
export const STORE_FRAME_MAX = 27000;
/** A store record spans at most this many properties (R1's worst case at 160×120 is ≈ 104.3 KB: 4 parts). */
export const STORE_PARTS_MAX = 4;
/** The largest store record (all parts). */
export const STORE_RECORD_MAX = STORE_PARTS_MAX * STORE_FRAME_MAX;
export const SNAPSHOT_DATA_MAX = 8000;
export const PHOTO_FRAME_RECORD_MAX = 8000;
/** snap JSON + a P2 picture: the hard cap of what is written and carried (item_data checkSnapshotItem); fitP2() and, for P3,
 *  picture_text packSteps() make a picture simpler until it fits (F19: item data rides in every inventory packet, so a
 *  snapshot stays small). */
export const SNAPSHOT_P2_MAX = 12000;
/** snap JSON + a P3 picture: the hard cap of what is written and carried. A 240x180 picture of a busy scene takes 13 to 17 KB as
 *  it was drawn; in 12,000 bytes a tenth of its pixels gave way, first the steps of hills and the courses of walls. */
export const SNAPSHOT_P3_MAX = 18000;
/** What a NEW 0.3 snapshot may take, snap JSON and P3 picture together: the darkroom packs the picture into P3_ROOM less the
 *  JSON's UTF-8 bytes. Lowering it (snapshots too heavy to carry) touches no reader: the hard cap stays SNAPSHOT_P3_MAX. */
export const P3_ROOM = 18000;
/** A Photo Frame record carrying a P2 picture (P3: the next): every such snapshot fits with its hanger's names (≤ 288 B of keys,
 *  id, by and byId); a name tag that doesn't fit is shortened (core/frames.js encodeHangRecord). */
export const PHOTO_FRAME_RECORD_P2_MAX = 12288;
export const PHOTO_FRAME_RECORD_P3_MAX = 18432;
/** The sizes a P3 picture may have, by its size sign (picture_text.js SIZES; append only).
 *  @type {Readonly<Record<string, Readonly<{ w: number, h: number }>>>} */
export const P3_SIZES = Object.freeze({
    1: Object.freeze({ w: 240, h: 180 }), 2: Object.freeze({ w: 160, h: 120 }), 3: Object.freeze({ w: 120, h: 90 }),
});
/** The 91 signs of a P3 stream (picture_text.js SIGNS): printable ASCII without the space, '"', "'" and '\'. */
export const P3_SIGNS = "!#$%&()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~";
/** A P2 palette holds at most this many colours. */
export const P2_PALETTE_MAX = 256;
/** F17: a dynamic property string holds at most 32,767 UTF-8 bytes. */
export const PROPERTY_MAX = 32767;

/** DISPLAY256 index range per process (§9: 0–127 COLOR128, 128–159 GREY32, 160–191 NIGHT32, 192–223 IRONBOW32,
 *  224–255 AMBER32). @type {Readonly<Record<string, readonly [number, number]>>} */
export const PROCESS_RANGES = Object.freeze({
    color: Object.freeze(/** @type {[number, number]} */ ([0, 127])),
    bw: Object.freeze(/** @type {[number, number]} */ ([128, 159])),
    night: Object.freeze(/** @type {[number, number]} */ ([160, 191])),
    ir: Object.freeze(/** @type {[number, number]} */ ([192, 223])),
    negative: Object.freeze(/** @type {[number, number]} */ ([224, 255])),
});

/** The processes a snapshot can carry and their item ids (decision 12). @type {Readonly<Record<string, string>>} */
export const SNAPSHOT_IDS = Object.freeze({
    bw: "filmcam:snapshot_bw",
    color: "filmcam:snapshot_color",
    night: "filmcam:snapshot_night",
    ir: "filmcam:snapshot_ir",
});

/**
 * @typedef {Record<string, any>} Header   frame header v1 {v, w, h, pal, mode, zoom, …} (§6)
 * @typedef {Record<string, any>} Snap     snapshot data {v, p, roll, fr, dev, h} (§1)
 * @typedef {{ ok: false, reason: string }} Failure
 */

const hasOwn = (/** @type {object} */ o, /** @type {PropertyKey} */ k) => Object.prototype.hasOwnProperty.call(o, k);

/** @param {string} reason @returns {Failure} */
const fail = (reason) => ({ ok: false, reason });

/** A short printable form of any value for a reason string. @param {unknown} x @returns {string} */
function show(x) {
    let s;
    try {
        s = typeof x === "string" ? JSON.stringify(x) : String(x);
    } catch {
        s = typeof x;
    }
    return s.length > 24 ? s.slice(0, 24) + "…" : s;
}

/** @param {unknown} x @returns {x is Record<string, any>} */
const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * @param {unknown} w
 * @param {unknown} h
 * @returns {boolean}
 */
export function isFrameSize(w, h) {
    return FRAME_SIZES.some((s) => s.w === w && s.h === h);
}

/**
 * @param {unknown} w
 * @param {unknown} h
 * @returns {boolean}
 */
export function isPictureSize(w, h) {
    return PICTURE_SIZES.some((s) => s.w === w && s.h === h);
}

/**
 * @param {unknown} w
 * @param {unknown} h
 * @returns {boolean}
 */
export function isP1Size(w, h) {
    return P1_SIZES.some((s) => s.w === w && s.h === h);
}

/**
 * UTF-8 length of a string (a lone surrogate counts 3 bytes, as its replacement character would).
 * @param {string} s
 * @returns {number}
 */
export function utf8Bytes(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) n += 1;
        else if (c < 0x800) n += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
            n += 4;
            i++;
        } else n += 3;
    }
    return n;
}

// ── base64url (RFC 4648 §5, no padding) ────────────────────────────────────────────────────────────────────────────
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const ENC = new Uint8Array(64);
const DEC = new Int8Array(128).fill(-1);
for (let i = 0; i < 64; i++) {
    ENC[i] = ALPHABET.charCodeAt(i);
    DEC[ALPHABET.charCodeAt(i)] = i;
}

/** Characters of the unpadded base64url form of n bytes. @param {number} n @returns {number} */
export function base64urlChars(n) {
    return Math.floor(n / 3) * 4 + (n % 3 ? (n % 3) + 1 : 0);
}

/**
 * @param {ArrayLike<number>} bytes values 0–255
 * @returns {string}
 */
export function base64urlEncode(bytes) {
    const n = bytes.length;
    const out = new Uint8Array(base64urlChars(n));
    let o = 0;
    let i = 0;
    for (; i + 2 < n; i += 3) {
        const v = ((bytes[i] & 255) << 16) | ((bytes[i + 1] & 255) << 8) | (bytes[i + 2] & 255);
        out[o++] = ENC[v >> 18];
        out[o++] = ENC[(v >> 12) & 63];
        out[o++] = ENC[(v >> 6) & 63];
        out[o++] = ENC[v & 63];
    }
    if (n - i === 1) {
        const v = bytes[i] & 255;
        out[o++] = ENC[v >> 2];
        out[o++] = ENC[(v & 3) << 4];
    } else if (n - i === 2) {
        const v = ((bytes[i] & 255) << 8) | (bytes[i + 1] & 255);
        out[o++] = ENC[v >> 10];
        out[o++] = ENC[(v >> 4) & 63];
        out[o++] = ENC[(v & 15) << 2];
    }
    let s = "";
    for (let k = 0; k < out.length; k += 4096) s += String.fromCharCode(...out.subarray(k, k + 4096));
    return s;
}

/** @param {string} s @param {number} i @returns {number} 0–63, or −1 */
function sextet(s, i) {
    const c = s.charCodeAt(i);
    return c < 128 ? DEC[c] : -1;
}

/**
 * Strict decoder: only the url alphabet, no padding, no length ≡ 1 (mod 4), zero trailing bits.
 * @param {unknown} s
 * @returns {Uint8Array | null} null when s is not canonical unpadded base64url
 */
export function base64urlDecode(s) {
    if (typeof s !== "string") return null;
    const rem = s.length & 3;
    if (rem === 1) return null;
    const full = s.length - rem;
    const out = new Uint8Array((full >> 2) * 3 + (rem ? rem - 1 : 0));
    let o = 0;
    for (let i = 0; i < full; i += 4) {
        const a = sextet(s, i), b = sextet(s, i + 1), c = sextet(s, i + 2), d = sextet(s, i + 3);
        if ((a | b | c | d) < 0) return null;
        const v = (a << 18) | (b << 12) | (c << 6) | d;
        out[o++] = v >> 16;
        out[o++] = (v >> 8) & 255;
        out[o++] = v & 255;
    }
    if (rem === 2) {
        const a = sextet(s, full), b = sextet(s, full + 1);
        if ((a | b) < 0 || b & 15) return null;
        out[o++] = (a << 2) | (b >> 4);
    } else if (rem === 3) {
        const a = sextet(s, full), b = sextet(s, full + 1), c = sextet(s, full + 2);
        if ((a | b | c) < 0 || c & 3) return null;
        const v = (a << 10) | (b << 4) | (c >> 2);
        out[o++] = v >> 8;
        out[o++] = v & 255;
    }
    return out;
}

/**
 * Why a payload doesn't start with the expected prefix, or null when it does.
 * @param {string} s
 * @param {string} want
 * @returns {string | null}
 */
function prefixError(s, want) {
    const pre = s.slice(0, 3);
    if (pre === want) return null;
    const tag = want.slice(0, 2);
    if (pre === R1_PREFIX) return `${tag}: the R1 format is reserved and can't be read by v0.1`;
    return `${tag}: unknown format ${show(pre)}`;
}

/**
 * Runs a decoder body; anything it throws becomes a failure (decoders never throw).
 * @template T
 * @param {string} tag
 * @param {() => T} body
 * @returns {T | Failure}
 */
function guarded(tag, body) {
    try {
        return body();
    } catch (e) {
        return fail(`${tag}: internal error ${show(e instanceof Error ? e.message : e)}`);
    }
}

// ── W1: raw frame payload ──────────────────────────────────────────────────────────────────────────────────────────

/** Exact W1 payload length for a frame size (25,603 for 80×60). @param {number} w @param {number} h @returns {number} */
export function w1Chars(w, h) {
    return W1_PREFIX.length + base64urlChars(4 * w * h);
}

/**
 * @param {ArrayLike<number>} words w·h unsigned 32-bit pixel words (core/pixel.js)
 * @param {number} w
 * @param {number} h
 * @returns {string}
 */
export function encodeW1(words, w, h) {
    if (!isFrameSize(w, h)) throw new RangeError(`W1: unsupported size ${show(w)}×${show(h)}`);
    const n = w * h;
    if (!words || words.length !== n) throw new RangeError(`W1: ${words ? words.length : 0} words, expected ${n}`);
    const bytes = new Uint8Array(4 * n);
    for (let i = 0; i < n; i++) {
        const x = words[i];
        if (!Number.isInteger(x) || x < 0 || x > 0xffffffff) throw new RangeError(`W1: word ${i} = ${show(x)} is not a uint32`);
        bytes[4 * i] = x >>> 24;
        bytes[4 * i + 1] = (x >>> 16) & 255;
        bytes[4 * i + 2] = (x >>> 8) & 255;
        bytes[4 * i + 3] = x & 255;
    }
    return W1_PREFIX + base64urlEncode(bytes);
}

/**
 * @param {unknown} payload
 * @param {unknown} w
 * @param {unknown} h
 * @returns {{ ok: true, words: Uint32Array } | Failure}
 */
export function decodeW1(payload, w, h) {
    return guarded("W1", () => {
        if (typeof payload !== "string") return fail("W1: no payload string");
        if (payload.slice(0, 3) === R1_PREFIX) return fail("W1: an R1 payload (decodeR1 reads it)");
        const pre = prefixError(payload, W1_PREFIX);
        if (pre) return fail(pre);
        if (typeof w !== "number" || typeof h !== "number" || !isFrameSize(w, h)) return fail(`W1: unsupported size ${show(w)}×${show(h)}`);
        const want = w1Chars(w, h);
        if (payload.length !== want) return fail(`W1: length ${payload.length}, expected ${want}`);
        const bytes = base64urlDecode(payload.slice(W1_PREFIX.length));
        const n = w * h;
        if (!bytes || bytes.length !== 4 * n) return fail("W1: not base64url");
        const words = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
            words[i] = ((bytes[4 * i] << 24) | (bytes[4 * i + 1] << 16) | (bytes[4 * i + 2] << 8) | bytes[4 * i + 3]) >>> 0;
        }
        return { ok: /** @type {const} */ (true), words };
    });
}

// ── P1: developed picture ──────────────────────────────────────────────────────────────────────────────────────────
const LIT_MAX = 128;
const RUN_MIN = 3;
const RUN_MAX = 66;
const REPEAT_BASE = 0x7d; // token = REPEAT_BASE + count (0x80…0xBF)
const COPY_BASE = 0xbd; // token = COPY_BASE + count (0xC0…0xFF)

/** Worst-case P1 token bytes (all literals) for w×h. @param {number} w @param {number} h @returns {number} */
export function p1MaxBytes(w, h) {
    const n = w * h;
    return n + Math.ceil(n / LIT_MAX);
}

/** Worst-case P1 payload length (6,454 for 80×60, 5,551 for 96×43). @param {number} w @param {number} h @returns {number} */
export function p1MaxChars(w, h) {
    return P1_PREFIX.length + base64urlChars(p1MaxBytes(w, h));
}

/**
 * The P1 token stream of row-major bytes, greedy: at each position the longer of a repeat and a copy from the row
 * above (a copy on a tie: one byte instead of two) if it covers ≥ 3 bytes, else a literal byte. Every token covers at
 * least as many bytes as it costs plus one, so the stream never exceeds the all-literal bound.
 * @param {ArrayLike<number>} bytes values 0–255
 * @param {number} w row length (≥ 1)
 * @returns {Uint8Array}
 */
export function encodeP1Tokens(bytes, w) {
    const n = bytes.length;
    /** @type {number[]} */
    const out = [];
    let litStart = 0;
    let litLen = 0;
    const flush = () => {
        if (!litLen) return;
        out.push(litLen - 1);
        for (let k = 0; k < litLen; k++) out.push(bytes[litStart + k]);
        litLen = 0;
    };
    let pos = 0;
    while (pos < n) {
        const v = bytes[pos];
        let run = 1;
        while (run < RUN_MAX && pos + run < n && bytes[pos + run] === v) run++;
        let copy = 0;
        if (pos >= w) while (copy < RUN_MAX && pos + copy < n && bytes[pos + copy] === bytes[pos + copy - w]) copy++;
        if (copy >= RUN_MIN && copy >= run) {
            flush();
            out.push(COPY_BASE + copy);
            pos += copy;
        } else if (run >= RUN_MIN) {
            flush();
            out.push(REPEAT_BASE + run, v);
            pos += run;
        } else {
            if (!litLen) litStart = pos;
            litLen++;
            pos++;
            if (litLen === LIT_MAX) flush();
        }
    }
    flush();
    return Uint8Array.from(out);
}

/**
 * Expands a P1 token stream into exactly n bytes, each within [lo, hi]; never copies on row 0.
 * @param {ArrayLike<number>} tokens
 * @param {number} w row length (≥ 1)
 * @param {number} n pixel count
 * @param {number} [lo] lowest allowed value (default 0)
 * @param {number} [hi] highest allowed value (default 255)
 * @returns {{ ok: true, bytes: Uint8Array } | Failure}
 */
export function decodeP1Tokens(tokens, w, n, lo = 0, hi = 255) {
    const out = new Uint8Array(n);
    let pos = 0;
    let i = 0;
    const len = tokens.length;
    while (i < len) {
        const t = tokens[i++];
        if (t < 0x80) {
            const count = t + 1;
            if (i + count > len) return fail(`P1: the stream ends inside a literal at pixel ${pos}`);
            if (pos + count > n) return fail(`P1: more than ${n} pixels`);
            for (let k = 0; k < count; k++) {
                const v = tokens[i++];
                if (v < lo || v > hi) return fail(`P1: index ${v} at pixel ${pos} is outside ${lo}–${hi}`);
                out[pos++] = v;
            }
        } else if (t < 0xc0) {
            const count = t - REPEAT_BASE;
            if (i >= len) return fail(`P1: the stream ends inside a repeat at pixel ${pos}`);
            const v = tokens[i++];
            if (v < lo || v > hi) return fail(`P1: index ${v} at pixel ${pos} is outside ${lo}–${hi}`);
            if (pos + count > n) return fail(`P1: more than ${n} pixels`);
            out.fill(v, pos, pos + count);
            pos += count;
        } else {
            const count = t - COPY_BASE;
            if (pos < w) return fail(`P1: a copy on row 0 at pixel ${pos}`);
            if (pos + count > n) return fail(`P1: more than ${n} pixels`);
            for (let k = 0; k < count; k++, pos++) out[pos] = out[pos - w];
        }
    }
    if (pos !== n) return fail(`P1: ${pos} pixels, expected ${n}`);
    return { ok: true, bytes: out };
}

/**
 * @param {unknown} process
 * @returns {readonly [number, number] | null}
 */
function rangeOf(process) {
    if (process === undefined) return [0, 255];
    return typeof process === "string" && hasOwn(PROCESS_RANGES, process) ? PROCESS_RANGES[process] : null;
}

/**
 * @param {ArrayLike<number>} indices w·h DISPLAY256 indices, row-major
 * @param {number} w
 * @param {number} h
 * @param {string} [process] when given, every index must lie in that process's DISPLAY256 range
 * @returns {string}
 */
export function encodeP1(indices, w, h, process) {
    if (!isP1Size(w, h)) throw new RangeError(`P1: unsupported size ${show(w)}×${show(h)}`);
    const range = rangeOf(process);
    if (!range) throw new RangeError(`P1: unknown process ${show(process)}`);
    const n = w * h;
    if (!indices || indices.length !== n) throw new RangeError(`P1: ${indices ? indices.length : 0} indices, expected ${n}`);
    for (let i = 0; i < n; i++) {
        const v = indices[i];
        if (!Number.isInteger(v) || v < range[0] || v > range[1]) {
            throw new RangeError(`P1: index ${show(v)} at pixel ${i} is outside ${range[0]}–${range[1]}`);
        }
    }
    const tokens = encodeP1Tokens(indices, w);
    if (tokens.length > p1MaxBytes(w, h)) throw new RangeError(`P1: ${tokens.length} bytes exceed the worst case`);
    return P1_PREFIX + base64urlEncode(tokens);
}

/**
 * @param {unknown} payload
 * @param {unknown} w
 * @param {unknown} h
 * @param {string} [process] when given, every index must lie in that process's DISPLAY256 range
 * @returns {{ ok: true, indices: Uint8Array } | Failure}
 */
export function decodeP1(payload, w, h, process) {
    return guarded("P1", () => {
        if (typeof payload !== "string") return fail("P1: no payload string");
        const pre = prefixError(payload, P1_PREFIX);
        if (pre) return fail(pre);
        if (typeof w !== "number" || typeof h !== "number" || !isP1Size(w, h)) return fail(`P1: unsupported size ${show(w)}×${show(h)}`);
        const range = rangeOf(process);
        if (!range) return fail(`P1: unknown process ${show(process)}`);
        const tokens = base64urlDecode(payload.slice(P1_PREFIX.length));
        if (!tokens) return fail("P1: not base64url");
        const r = decodeP1Tokens(tokens, w, w * h, range[0], range[1]);
        return r.ok === true ? { ok: /** @type {const} */ (true), indices: r.bytes } : r;
    });
}

// ── R1: raw frame payload (v0.2) ───────────────────────────────────────────────────────────────────────────────────

/** Worst-case R1 token bytes (four all-literal planes) for w×h: 19,352 for 80×60, 77,400 for 160×120. */
export function r1MaxBytes(w, h) {
    return 4 * p1MaxBytes(w, h);
}

/** Worst-case R1 payload length (25,806 for 80×60, 103,203 for 160×120). @param {number} w @param {number} h */
export function r1MaxChars(w, h) {
    return R1_PREFIX.length + base64urlChars(r1MaxBytes(w, h));
}

/**
 * @typedef {{ step(positions?: number): boolean, readonly done: boolean, payload(): string | undefined,
 *   readonly tokenBytes: number }} R1Encoder
 */

/**
 * A resumable R1 encoder (the capture job encodes its frame a few hundred pixels per step): each step(positions) runs the
 * P1 tokenizer over up to `positions` more plane bytes (≥ 1; the four planes one after the other) and turns the whole
 * 3-byte groups of tokens made so far into base64url; step() → true once the payload is complete. The tokens are exactly
 * encodeP1Tokens' over each plane (same greedy choices, tests/unit/codec.test.mjs), so the payload never depends on the
 * step sizes. Throws RangeError on an unsupported size, a word count that isn't w·h or a word that isn't a uint32 (a
 * Uint32Array is not re-checked).
 * @param {ArrayLike<number>} words w·h raw pixel words
 * @param {number} w
 * @param {number} h
 * @returns {R1Encoder}
 */
export function createR1Encoder(words, w, h) {
    if (!isFrameSize(w, h)) throw new RangeError(`R1: unsupported size ${show(w)}×${show(h)}`);
    const n = w * h;
    if (!words || words.length !== n) throw new RangeError(`R1: ${words ? words.length : 0} words, expected ${n}`);
    if (!(words instanceof Uint32Array)) {
        for (let i = 0; i < n; i++) {
            const x = words[i];
            if (!Number.isInteger(x) || x < 0 || x > 0xffffffff) throw new RangeError(`R1: word ${i} = ${show(x)} is not a uint32`);
        }
    }
    let buf = new Uint8Array(Math.max(256, n >> 1));
    let len = 0, b64 = 0, plane = 0, sh = 24, pos = 0, litStart = 0, litLen = 0;
    /** @type {string[]} */
    const chunks = [];
    /** @type {string | undefined} */
    let payload;
    /** @param {number} v */
    const put = (v) => {
        if (len === buf.length) {
            const grown = new Uint8Array(buf.length * 2);
            grown.set(buf);
            buf = grown;
        }
        buf[len++] = v;
    };
    /** @param {number} i */
    const val = (i) => (words[i] >>> sh) & 255;
    const flush = () => {
        if (!litLen) return;
        put(litLen - 1);
        for (let k = 0; k < litLen; k++) put(val(litStart + k));
        litLen = 0;
    };
    return {
        step(positions = Infinity) {
            if (payload !== undefined) return true;
            let left = positions > 0 ? positions : 1; // NaN, 0 or less: one position (the job always moves on)
            while (plane < 4 && left > 0) {
                const p0 = pos;
                while (pos < n && pos - p0 < left) {
                    // encodeP1Tokens' greedy choice at pos, over this plane's bytes
                    const v = val(pos);
                    let run = 1;
                    while (run < RUN_MAX && pos + run < n && val(pos + run) === v) run++;
                    let copy = 0;
                    if (pos >= w) while (copy < RUN_MAX && pos + copy < n && val(pos + copy) === val(pos + copy - w)) copy++;
                    if (copy >= RUN_MIN && copy >= run) {
                        flush();
                        put(COPY_BASE + copy);
                        pos += copy;
                    } else if (run >= RUN_MIN) {
                        flush();
                        put(REPEAT_BASE + run);
                        put(v);
                        pos += run;
                    } else {
                        if (!litLen) litStart = pos;
                        litLen++;
                        pos++;
                        if (litLen === LIT_MAX) flush();
                    }
                }
                left -= pos - p0;
                if (pos >= n) {
                    flush();
                    plane++;
                    sh -= 8;
                    pos = 0;
                }
            }
            const upto = b64 + Math.floor((len - b64) / 3) * 3;
            if (upto > b64) {
                chunks.push(base64urlEncode(buf.subarray(b64, upto)));
                b64 = upto;
            }
            if (plane < 4) return false;
            if (b64 < len) chunks.push(base64urlEncode(buf.subarray(b64, len)));
            b64 = len;
            payload = R1_PREFIX + chunks.join("");
            return true;
        },
        get done() {
            return payload !== undefined;
        },
        payload: () => payload,
        get tokenBytes() {
            return len;
        },
    };
}

/**
 * The R1 payload of a frame (createR1Encoder run to the end).
 * @param {ArrayLike<number>} words
 * @param {number} w
 * @param {number} h
 * @returns {string}
 */
export function encodeR1(words, w, h) {
    const e = createR1Encoder(words, w, h);
    while (!e.step(Infinity));
    return /** @type {string} */ (e.payload());
}

/**
 * Strict: the "R1:" prefix, an allowed size, canonical base64url, four planes of exactly w·h bytes each (no token runs
 * past its plane, no copy on a plane's row 0) and nothing after the fourth.
 * @param {unknown} payload
 * @param {unknown} w
 * @param {unknown} h
 * @returns {{ ok: true, words: Uint32Array } | Failure}
 */
export function decodeR1(payload, w, h) {
    return guarded("R1", () => {
        if (typeof payload !== "string") return fail("R1: no payload string");
        const pre = payload.slice(0, 3);
        if (pre !== R1_PREFIX) return fail(`R1: unknown format ${show(pre)}`);
        if (typeof w !== "number" || typeof h !== "number" || !isFrameSize(w, h)) return fail(`R1: unsupported size ${show(w)}×${show(h)}`);
        const max = r1MaxChars(w, h);
        if (payload.length > max) return fail(`R1: length ${payload.length}, more than ${max}`);
        const tk = base64urlDecode(payload.slice(R1_PREFIX.length));
        if (!tk) return fail("R1: not base64url");
        const n = w * h;
        const words = new Uint32Array(n);
        const bytes = new Uint8Array(n);
        const len = tk.length;
        let i = 0;
        for (let p = 0; p < 4; p++) {
            let pos = 0;
            while (pos < n) {
                if (i >= len) return fail(`R1: the stream ends in plane ${p} at pixel ${pos}`);
                const t = tk[i++];
                if (t < 0x80) {
                    const count = t + 1;
                    if (i + count > len) return fail(`R1: the stream ends inside a literal (plane ${p}, pixel ${pos})`);
                    if (pos + count > n) return fail(`R1: plane ${p} runs past ${n} pixels`);
                    for (let k = 0; k < count; k++) bytes[pos++] = tk[i++];
                } else if (t < 0xc0) {
                    const count = t - REPEAT_BASE;
                    if (i >= len) return fail(`R1: the stream ends inside a repeat (plane ${p}, pixel ${pos})`);
                    if (pos + count > n) return fail(`R1: plane ${p} runs past ${n} pixels`);
                    bytes.fill(tk[i++], pos, pos + count);
                    pos += count;
                } else {
                    const count = t - COPY_BASE;
                    if (pos < w) return fail(`R1: a copy on row 0 (plane ${p}, pixel ${pos})`);
                    if (pos + count > n) return fail(`R1: plane ${p} runs past ${n} pixels`);
                    for (let k = 0; k < count; k++, pos++) bytes[pos] = bytes[pos - w];
                }
            }
            const sh = 24 - 8 * p;
            for (let q = 0; q < n; q++) words[q] = words[q] | (bytes[q] << sh);
        }
        if (i !== len) return fail(`R1: ${len - i} bytes after the fourth plane`);
        return { ok: /** @type {const} */ (true), words };
    });
}

// ── P2: developed picture, true colour (v0.2) ──────────────────────────────────────────────────────────────────────

/**
 * The palette of a picture: its distinct TC codes, the most frequent first (ties: the lower code), at most
 * P2_PALETTE_MAX; with more, the others are drawn with the nearest kept colour (squared RGB distance of codeColor; ties:
 * the earlier entry) — the only lossy case.
 * @param {ArrayLike<number>} codes TC codes (asserted)
 * @returns {{ palette: number[], index: Uint8Array, distinct: number }}
 */
export function p2Palette(codes) {
    const n = codes.length;
    const count = new Uint32Array(TC_COUNT);
    for (let i = 0; i < n; i++) {
        const c = codes[i];
        if (!Number.isInteger(c) || c < 0 || c >= TC_COUNT) throw new RangeError(`P2: code ${show(c)} at pixel ${i} is not a TC code`);
        count[c]++;
    }
    /** @type {number[]} */
    const used = [];
    for (let c = 0; c < TC_COUNT; c++) if (count[c]) used.push(c);
    used.sort((a, b) => count[b] - count[a] || a - b);
    const palette = used.slice(0, P2_PALETTE_MAX);
    const slot = new Int16Array(TC_COUNT).fill(-1);
    palette.forEach((c, k) => { slot[c] = k; });
    // the kept colours' RGB once (only a picture over the palette needs them): codeColor() per pair was most of the
    // time of a worst-case encode
    const rgb = used.length > P2_PALETTE_MAX ? palette.map((c) => codeColor(c)) : [];
    for (let u = P2_PALETTE_MAX; u < used.length; u++) {
        const [r, g, b] = codeColor(used[u]);
        let best = 0, bestD = Infinity;
        for (let k = 0; k < rgb.length; k++) {
            const q = rgb[k];
            const d = (q[0] - r) ** 2 + (q[1] - g) ** 2 + (q[2] - b) ** 2;
            if (d < bestD) { bestD = d; best = k; }
        }
        slot[used[u]] = best;
    }
    const index = new Uint8Array(n);
    for (let i = 0; i < n; i++) index[i] = slot[codes[i]];
    return { palette, index, distinct: used.length };
}

/**
 * "P2:" + base64url(count − 1, the palette as big-endian 16-bit TC codes, the P1 tokens over the indices). Exact for a
 * picture of ≤ 256 colours (p2Palette). Throws RangeError on a size that isn't a PICTURE_SIZES entry, a wrong count or a
 * value that isn't a TC code.
 * @param {ArrayLike<number>} codes w·h TC codes, row-major
 * @param {number} w
 * @param {number} h
 * @returns {string}
 */
export function encodeP2(codes, w, h) {
    if (!isPictureSize(w, h)) throw new RangeError(`P2: unsupported size ${show(w)}×${show(h)}`);
    const n = w * h;
    if (!codes || codes.length !== n) throw new RangeError(`P2: ${codes ? codes.length : 0} codes, expected ${n}`);
    const { palette, index } = p2Palette(codes);
    const tokens = encodeP1Tokens(index, w);
    const bytes = new Uint8Array(1 + 2 * palette.length + tokens.length);
    bytes[0] = palette.length - 1;
    palette.forEach((c, k) => {
        bytes[1 + 2 * k] = c >>> 8;
        bytes[2 + 2 * k] = c & 255;
    });
    bytes.set(tokens, 1 + 2 * palette.length);
    return P2_PREFIX + base64urlEncode(bytes);
}

/**
 * @param {unknown} payload
 * @param {unknown} w
 * @param {unknown} h
 * @param {string} [process] when given, a snapshot process: "bw" pictures hold greys only, the others colours only
 * @returns {{ ok: true, codes: Uint16Array, palette: number[] } | Failure}
 */
export function decodeP2(payload, w, h, process) {
    return guarded("P2", () => {
        if (typeof payload !== "string") return fail("P2: no payload string");
        const pre = prefixError(payload, P2_PREFIX);
        if (pre) return fail(pre);
        if (typeof w !== "number" || typeof h !== "number" || !isPictureSize(w, h)) return fail(`P2: unsupported size ${show(w)}×${show(h)}`);
        if (process !== undefined && !(typeof process === "string" && hasOwn(SNAPSHOT_IDS, process))) return fail(`P2: unknown process ${show(process)}`);
        const bytes = base64urlDecode(payload.slice(P2_PREFIX.length));
        if (!bytes) return fail("P2: not base64url");
        if (bytes.length < 3) return fail("P2: no palette");
        const count = bytes[0] + 1;
        if (bytes.length < 1 + 2 * count) return fail(`P2: the palette of ${count} colours is cut short`);
        /** @type {number[]} */
        const palette = [];
        for (let k = 0; k < count; k++) {
            const c = (bytes[1 + 2 * k] << 8) | bytes[2 + 2 * k];
            if (c >= TC_COUNT) return fail(`P2: palette entry ${k} = ${c} is not a TC code`);
            if (process !== undefined && (process === "bw") !== (c >= TC_GREY)) return fail(`P2: palette entry ${k} = ${c} doesn't belong to a ${process} picture`);
            palette.push(c);
        }
        const n = w * h;
        const r = decodeP1Tokens(bytes.subarray(1 + 2 * count), w, n, 0, count - 1);
        if (r.ok !== true) return fail(`P2: ${r.reason.replace(/^P1: /, "")}`);
        const codes = new Uint16Array(n);
        for (let i = 0; i < n; i++) codes[i] = palette[r.bytes[i]];
        return { ok: /** @type {const} */ (true), codes, palette };
    });
}

/**
 * A TC code with fewer levels: an rgb444 channel on `levels` of its 16 levels (both ends kept: black and white stay),
 * a grey on levels² of its 256 (16 → 256, 8 → 64, 4 → 16).
 * @param {number} c
 * @param {number} levels 2…16
 * @returns {number}
 */
export function coarsenCode(c, levels) {
    if (levels >= 16) return c;
    if (c >= TC_GREY) {
        const m = levels * levels - 1;
        return TC_GREY + Math.round(Math.round(((c - TC_GREY) * m) / 255) * (255 / m));
    }
    const q = (/** @type {number} */ k) => Math.round(Math.round((k * (levels - 1)) / 15) * (15 / (levels - 1)));
    return (q(c >> 8) << 8) | (q((c >> 4) & 15) << 4) | q(c & 15);
}

/**
 * The reduction ladder of fitP2: levels per colour channel (greys: levels²) and the block size (each b×b block drawn in
 * its top-left pixel's colour). The last step always fits a 160×120 picture into 12,000 bytes whatever its content:
 * every 4th row is 40 runs of 4 (repeat tokens, ≤ 2 bytes each), the 3 rows below it 3 copy tokens each — ≤ 2,670 bytes
 * of tokens + ≤ 129 of palette (64 colours or 16 greys) ≈ 3.7 K chars.
 */
export const P2_LADDER = Object.freeze([
    Object.freeze({ levels: 16, block: 1 }), Object.freeze({ levels: 8, block: 1 }), Object.freeze({ levels: 4, block: 1 }),
    Object.freeze({ levels: 4, block: 2 }), Object.freeze({ levels: 4, block: 4 }),
]);

/**
 * The codes of one ladder step.
 * @param {ArrayLike<number>} codes @param {number} w @param {number} h @param {{ levels: number, block: number }} step
 * @returns {ArrayLike<number>}
 */
export function reduceCodes(codes, w, h, step) {
    if (step.levels >= 16 && step.block <= 1) return codes;
    const out = new Uint16Array(w * h);
    const b = Math.max(1, step.block | 0);
    for (let y = 0; y < h; y++) {
        const sy = y - (y % b);
        for (let x = 0; x < w; x++) out[y * w + x] = coarsenCode(codes[sy * w + x - (x % b)], step.levels);
    }
    return out;
}

/**
 * The P2 picture of at most maxChars characters: the exact picture, else the first ladder step that fits (palette
 * reduction, then blocks). Throws RangeError (a bug) when not even the last step fits.
 * @param {ArrayLike<number>} codes w·h TC codes
 * @param {number} w
 * @param {number} h
 * @param {number} maxChars the room for the payload ("P2:" included)
 * @returns {{ pic: string, step: number }} step: the P2_LADDER index used (0 = exact)
 */
export function fitP2(codes, w, h, maxChars) {
    for (let k = 0; k < P2_LADDER.length; k++) {
        const pic = encodeP2(reduceCodes(codes, w, h, P2_LADDER[k]), w, h);
        if (pic.length <= maxChars) return { pic, step: k };
    }
    throw new RangeError(`P2: no reduction of a ${w}×${h} picture fits ${maxChars} chars`);
}

// ── P3 and F1 as this module sees them (0.3): prefix, size sign, signs ─────────────────────────────────────────────

const P3_SIGN = new Uint8Array(128);
for (let i = 0; i < P3_SIGNS.length; i++) P3_SIGN[P3_SIGNS.charCodeAt(i)] = 1;

/**
 * The size a P3 text says it has (its size sign, P3_SIZES), or null: no P3, or a sign this version does not know.
 * @param {unknown} pic
 * @returns {Readonly<{ w: number, h: number }> | null}
 */
export function p3Size(pic) {
    if (typeof pic !== "string" || pic.slice(0, 3) !== P3_PREFIX) return null;
    const z = pic.charAt(P3_PREFIX.length);
    return hasOwn(P3_SIZES, z) ? P3_SIZES[z] : null;
}

/**
 * Why a text is not a P3 picture as far as one can tell without opening it — another prefix, an unknown size sign, no
 * stream, a sign outside the alphabet —, or null. The stream's own check is openPictureSteps' (core/photo/picture_text.js).
 * @param {unknown} pic
 * @returns {string | null}
 */
function p3Error(pic) {
    if (typeof pic !== "string") return "P3: no payload string";
    const pre = prefixError(pic, P3_PREFIX);
    if (pre) return pre;
    if (p3Size(pic) === null) return `P3: unknown size sign ${show(pic.charAt(P3_PREFIX.length))}`;
    if (pic.length <= P3_PREFIX.length + 1) return "P3: no picture after the size sign";
    for (let i = P3_PREFIX.length + 1; i < pic.length; i++) {
        const c = pic.charCodeAt(i);
        if (c > 127 || P3_SIGN[c] === 0) return `P3: a foreign sign at ${i}`;
    }
    return null;
}

/** Why a text cannot stand in a store record as a film: another prefix, or a sign a JSON string would escape; or null. @param {unknown} px */
function filmTextError(px) {
    if (typeof px !== "string") return "F1: no payload string";
    const pre = prefixError(px, F1_PREFIX);
    if (pre) return pre;
    const bad = /[^ !#-[\]-~]/.exec(px); // printable ASCII but '"' and '\': storeRecordJson counts a sign as a byte and quotes none
    return bad ? `F1: a sign that cannot stand in a record at ${bad.index}` : null;
}

/**
 * The format of a picture payload by its prefix, or null.
 * @param {unknown} pic
 * @returns {"P1" | "P2" | "P3" | null}
 */
export function pictureFormat(pic) {
    if (typeof pic !== "string") return null;
    const pre = pic.slice(0, 3);
    return pre === P1_PREFIX ? "P1" : pre === P2_PREFIX ? "P2" : pre === P3_PREFIX ? "P3" : null;
}

/** The cap that goes with a picture's format; what is no picture gets P1's. @param {unknown} pic @param {number} p3 @param {number} p2 @param {number} p1 */
const capOf = (pic, p3, p2, p1) => {
    const f = pictureFormat(pic);
    return f === "P3" ? p3 : f === "P2" ? p2 : p1;
};

/** The snapshot cap for a picture: 18,000 bytes with P3, 12,000 with P2, else v0.1's 8,000. @param {unknown} pic */
export function snapshotMax(pic) {
    return capOf(pic, SNAPSHOT_P3_MAX, SNAPSHOT_P2_MAX, SNAPSHOT_DATA_MAX);
}

/** The Photo Frame record cap for a picture: 18,432 bytes with P3, 12,288 with P2, else v0.1's 8,000. @param {unknown} pic */
export function photoFrameRecordMax(pic) {
    return capOf(pic, PHOTO_FRAME_RECORD_P3_MAX, PHOTO_FRAME_RECORD_P2_MAX, PHOTO_FRAME_RECORD_MAX);
}

/**
 * A P1 or P2 snapshot picture, validated against the snap's size and process. A P3 is a Failure here, whole or not: it is
 * opened in steps (core/photo/picture_text.js openPictureSteps), never at once.
 * @param {unknown} pic
 * @param {number} w @param {number} h
 * @param {string} process
 * @returns {{ ok: true, format: "P1", indices: Uint8Array } | { ok: true, format: "P2", codes: Uint16Array } | Failure}
 */
export function decodePicture(pic, w, h, process) {
    const format = pictureFormat(pic);
    if (format === "P3") return fail("P3: a picture that is opened in steps (openPictureSteps), not decoded here");
    if (format === "P2") {
        const r = decodeP2(pic, w, h, process);
        return r.ok === true ? { ok: /** @type {const} */ (true), format: /** @type {const} */ ("P2"), codes: r.codes } : r;
    }
    const r = decodeP1(pic, w, h, process);
    return r.ok === true ? { ok: /** @type {const} */ (true), format: /** @type {const} */ ("P1"), indices: r.indices } : r;
}

// ── Frame header (§6) ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Why a header is not one v0.1 writes (v 1, an allowed w×h, JSON ≤ HEADER_MAX bytes), or null.
 * @param {unknown} h
 * @returns {string | null}
 */
function headerError(h) {
    if (!isObject(h)) return "header: not an object";
    if (h.v !== 1) return `header: version ${show(h.v)}, expected 1`;
    if (!isFrameSize(h.w, h.h)) return `header: unsupported size ${show(h.w)}×${show(h.h)}`;
    const bytes = utf8Bytes(JSON.stringify(h));
    if (bytes > HEADER_MAX) return `header: ${bytes} bytes, more than ${HEADER_MAX}`;
    return null;
}

/** The header lists fitHeader() trims, in tie order. */
const HEADER_LISTS = Object.freeze(["who", "mobs", "top"]);

/**
 * A copy of the header whose list fields (who, mobs, top: they dominate the size, §6) lose their last entries — from
 * the longest list first — until the JSON fits HEADER_MAX. A header that already fits comes back equal. If the other
 * fields alone are too long, the result still doesn't fit and encodeHeader() throws.
 * @param {Header} h
 * @returns {Header}
 */
export function fitHeader(h) {
    /** @type {Header} */
    const out = { ...h };
    for (const k of HEADER_LISTS) if (Array.isArray(out[k])) out[k] = out[k].slice();
    while (utf8Bytes(JSON.stringify(out)) > HEADER_MAX) {
        /** @type {string | null} */
        let longest = null;
        for (const k of HEADER_LISTS) {
            if (Array.isArray(out[k]) && out[k].length && (longest === null || out[k].length > out[longest].length)) longest = k;
        }
        if (longest === null) break;
        out[longest].pop();
    }
    return out;
}

/**
 * Header JSON for a record; throws RangeError unless v is 1, w×h is allowed and the JSON is ≤ 1 KB.
 * @param {Header} h
 * @returns {string}
 */
export function encodeHeader(h) {
    const err = headerError(h);
    if (err) throw new RangeError(err);
    return JSON.stringify(h);
}

/**
 * @param {unknown} x header JSON or an already parsed header object
 * @returns {{ ok: true, header: Header } | Failure}
 */
export function decodeHeader(x) {
    return guarded("header", () => {
        let h = x;
        if (typeof x === "string") {
            if (utf8Bytes(x) > HEADER_MAX) return fail(`header: more than ${HEADER_MAX} bytes`);
            h = JSON.parse(x);
        }
        const err = headerError(h);
        return err ? fail(err) : { ok: /** @type {const} */ (true), header: /** @type {Header} */ (h) };
    });
}

// ── Store frame record filmcam:fr|<roll>|<i> (§6, §7; v0.2 parts) ───────────────────────────────────────────────────

/** The record's part count as part 0 declares it: {"v":1,"n":N,… (N 2…9); any other record is one part. */
const PART_COUNT_RE = /^\{"v":1,"n":([1-9]),/;

/**
 * How many properties a store record spans, read from the start of its part 0 (or of the whole record): the declared
 * "n", 1 for a record without it (every v0.1 record), 0 for a non-string. Never throws.
 * @param {unknown} part0
 * @returns {number}
 */
export function storeRecordPartCount(part0) {
    if (typeof part0 !== "string") return 0;
    const m = PART_COUNT_RE.exec(part0.slice(0, 16));
    return m ? Number(m[1]) : 1;
}

/**
 * The parts a store record is kept in: as many whole characters per part as fit in STORE_FRAME_MAX UTF-8 bytes (a
 * surrogate pair is one character, so no part ends inside one), in order; one part for a record that fits. Joining them
 * gives the record back. No limit on the count here (the encoders and the store assert STORE_PARTS_MAX).
 * @param {string} record
 * @returns {string[]}
 */
export function storeRecordParts(record) {
    const len = record.length;
    const bytes = utf8Bytes(record);
    if (bytes <= STORE_FRAME_MAX) return [record];
    /** @type {string[]} */
    const parts = [];
    if (bytes === len) { // all ASCII (the payloads always are): one byte per character
        for (let i = 0; i < len; i += STORE_FRAME_MAX) parts.push(record.slice(i, i + STORE_FRAME_MAX));
        return parts;
    }
    let start = 0, used = 0;
    for (let i = 0; i < len; i++) {
        const c = record.charCodeAt(i);
        let size = c < 0x80 ? 1 : c < 0x800 ? 2 : 3, units = 1;
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < len && (record.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
            size = 4;
            units = 2;
        }
        if (used + size > STORE_FRAME_MAX) {
            parts.push(record.slice(start, i));
            start = i;
            used = 0;
        }
        used += size;
        i += units - 1;
    }
    parts.push(record.slice(start));
    return parts;
}

/**
 * The record of a header's JSON and a raw payload, exactly as the encoders write it: {"v":1,"h":…,"px":"…"} when that
 * fits one property, else {"v":1,"n":N,"h":…,"px":"…"} with N its part count (a one-digit N never changes the length, so
 * N is the count of the record that carries it). Throws RangeError past STORE_PARTS_MAX parts.
 * @param {string} hJson encodeHeader(header)
 * @param {string} px an ASCII payload without '"' and '\\' ("W1:…", "R1:…" or "F1:…")
 * @returns {string}
 */
export function storeRecordJson(hJson, px) {
    if (utf8Bytes(hJson) + px.length + 20 <= STORE_FRAME_MAX) return `{"v":1,"h":${hJson},"px":"${px}"}`;
    const n = storeRecordParts(`{"v":1,"n":9,"h":${hJson},"px":"${px}"}`).length;
    if (n > STORE_PARTS_MAX) throw new RangeError(`store frame: ${n} parts, more than ${STORE_PARTS_MAX}`);
    return `{"v":1,"n":${n},"h":${hJson},"px":"${px}"}`;
}

/**
 * @typedef {{ step(positions?: number): boolean, readonly done: boolean, record(): string | undefined,
 *   readonly steps: number }} StoreFrameEncoder
 */

/**
 * A resumable store-record encoder (v0.2, R1): the header is validated at once (RangeError: v1, an allowed size,
 * ≤ 1 KB) and so are the words (createR1Encoder), then each step(positions) encodes up to that many more plane bytes;
 * the step that finishes the payload builds the record (storeRecordJson). The record equals encodeStoreFrame's.
 * @param {Header} header
 * @param {ArrayLike<number>} words
 * @returns {StoreFrameEncoder}
 */
export function createStoreFrameEncoder(header, words) {
    const hJson = encodeHeader(header);
    const r1 = createR1Encoder(words, header.w, header.h);
    /** @type {string | undefined} */
    let record;
    let steps = 0;
    return {
        step(positions = Infinity) {
            if (record !== undefined) return true;
            steps++;
            if (!r1.step(positions)) return false;
            record = storeRecordJson(hJson, /** @type {string} */ (r1.payload()));
            return true;
        },
        get done() {
            return record !== undefined;
        },
        record: () => record,
        get steps() {
            return steps;
        },
    };
}

/**
 * The v0.2 store record of a frame: {"v":1,"h":header,"px":"R1:…"}, with "n" when it needs more than one property
 * (storeRecordJson). Throws RangeError on a bad header or words.
 * @param {Header} header
 * @param {ArrayLike<number>} words
 * @returns {string}
 */
export function encodeStoreFrame(header, words) {
    const e = createStoreFrameEncoder(header, words);
    while (!e.step(Infinity));
    return /** @type {string} */ (e.record());
}

/**
 * The v0.1 store record {"v":1,"h":header,"px":"W1:…"} (kept for the tests and tools that make v0.1 data; v0.2 writes
 * R1). Throws RangeError on a bad header or words, or a record over 27,000 bytes (W1 is one property: 80×60, 96×43).
 * @param {Header} header
 * @param {ArrayLike<number>} words
 * @returns {string}
 */
export function encodeStoreFrameW1(header, words) {
    encodeHeader(header);
    const rec = JSON.stringify({ v: 1, h: header, px: encodeW1(words, header.w, header.h) });
    const bytes = utf8Bytes(rec);
    if (bytes > STORE_FRAME_MAX) throw new RangeError(`store frame: ${bytes} bytes, more than ${STORE_FRAME_MAX}`);
    return rec;
}

/**
 * The 0.3 store record of a film: {"v":1,"h":header,"px":"F1:…"}, with "n" when it needs more than one property. The
 * header's lists are shortened until it fits (fitHeader: `who`, `mobs`, `top` — captions, none of them in the film's own
 * check); every other field is written as given, and the film text must have been made for exactly those values (filmSteps).
 * Throws RangeError on a bad header, a text that is no film, or a record over STORE_PARTS_MAX parts.
 * @param {Header} header w, h, set and the pose with their final decimals
 * @param {string} px filmSteps()' text
 * @returns {string}
 */
export function encodeFilmRecord(header, px) {
    const err = filmTextError(px);
    if (err) throw new RangeError(err);
    return storeRecordJson(encodeHeader(fitHeader(header)), px);
}

/**
 * A store record → its header and words: v0.1 (W1) and v0.2 (R1) records, one property or the joined parts of a larger
 * one (film_store readFrame joins them), or the parts as an array in order — or its header and `film`, the text of a 0.3
 * record (F1) as it is stored: undecoded, for opening it takes tens of ms and belongs in steps (developSteps: null = a damaged
 * film, found only then — the caller adds it to the damage log). The declared part count must match the record: a record
 * missing a part, or a part 0 alone, is refused with a reason (never thrown).
 * @param {unknown} input the property value (or the joined parts), or the parts
 * @returns {{ ok: true, header: Header, words: Uint32Array, film?: undefined } | { ok: true, header: Header, film: string, words?: undefined } | Failure}
 */
export function decodeStoreFrame(input) {
    return guarded("frame", () => {
        let json = input;
        let given = 0;
        if (Array.isArray(input)) {
            if (!input.length || input.some((p) => typeof p !== "string")) return fail("frame: the parts must be strings");
            given = input.length;
            json = input.join("");
        }
        if (typeof json !== "string") return fail("frame: no record string");
        let rec;
        try {
            rec = JSON.parse(json);
        } catch (e) {
            const n = storeRecordPartCount(json);
            if (n > 1 && storeRecordParts(json).length < n) return fail(`frame: ${storeRecordParts(json).length} of ${n} parts (the parts must be joined: film_store readFrame)`);
            throw e;
        }
        if (!isObject(rec)) return fail("frame: not an object");
        if (rec.v !== 1) return fail(`frame: version ${show(rec.v)}, expected 1`);
        const n = rec.n === undefined ? 1 : rec.n;
        if (!Number.isInteger(n) || n < 1 || n > STORE_PARTS_MAX) return fail(`frame: part count ${show(rec.n)}`);
        const have = given || storeRecordParts(json).length;
        if (have !== n || (given && storeRecordParts(json).length !== n)) return fail(`frame: ${n} part${n === 1 ? "" : "s"} declared, ${have} present`);
        const err = headerError(rec.h);
        if (err) return fail(err);
        if (typeof rec.px === "string" && rec.px.slice(0, 3) === F1_PREFIX) return { ok: /** @type {const} */ (true), header: /** @type {Header} */ (rec.h), film: rec.px };
        const px = typeof rec.px === "string" && rec.px.slice(0, 3) === R1_PREFIX ? decodeR1(rec.px, rec.h.w, rec.h.h) : decodeW1(rec.px, rec.h.w, rec.h.h);
        return px.ok === true ? { ok: /** @type {const} */ (true), header: /** @type {Header} */ (rec.h), words: px.words } : px;
    });
}

/**
 * The format of a stored frame by its payload's prefix ("W1", "R1", "F1"), or null: a record that is no JSON object, or a
 * payload this version does not know (/filmcam:inspect: nothing is decoded).
 * @param {unknown} record a store record, its parts joined
 * @returns {"W1" | "R1" | "F1" | null}
 */
export function frameFormat(record) {
    try {
        const px = JSON.parse(String(record))?.px, pre = typeof px === "string" ? px.slice(0, 3) : "";
        return pre === F1_PREFIX ? "F1" : pre === R1_PREFIX ? "R1" : pre === W1_PREFIX ? "W1" : null;
    } catch {
        return null;
    }
}

// ── Snapshot item data: filmcam:snap + filmcam:pic (§1, §9) ───────────────────────────────────────────────────────

/**
 * Why a snapshot's header is not one a picture can carry (headerError with PICTURE_SIZES: a v0.2 snapshot is 160×120
 * while v0.1 store frames are 80×60), or null.
 * @param {unknown} h
 * @returns {string | null}
 */
function pictureHeaderError(h) {
    if (!isObject(h)) return "header: not an object";
    if (h.v !== 1) return `header: version ${show(h.v)}, expected 1`;
    if (!isPictureSize(h.w, h.h)) return `header: unsupported size ${show(h.w)}×${show(h.h)}`;
    const bytes = utf8Bytes(JSON.stringify(h));
    if (bytes > HEADER_MAX) return `header: ${bytes} bytes, more than ${HEADER_MAX}`;
    return null;
}

/**
 * A snapshot's header from its JSON or object: a v1 header of a PICTURE_SIZES size, ≤ 1 KB. decodeHeader() is for raw
 * frames (FRAME_SIZES); a picture may be a size no raw frame of this build has, and a damaged snapshot still shows
 * the caption card of the header it carries (viewer_flow.js).
 * @param {unknown} x header JSON or an already parsed header object
 * @returns {{ ok: true, header: Header } | Failure}
 */
export function decodePictureHeader(x) {
    return guarded("header", () => {
        let h = x;
        if (typeof x === "string") {
            if (utf8Bytes(x) > HEADER_MAX) return fail(`header: more than ${HEADER_MAX} bytes`);
            h = JSON.parse(x);
        }
        const err = pictureHeaderError(h);
        return err ? fail(err) : { ok: /** @type {const} */ (true), header: /** @type {Header} */ (h) };
    });
}

/**
 * @param {unknown} s
 * @returns {string | null}
 */
function snapError(s) {
    if (!isObject(s)) return "snapshot: not an object";
    if (s.v !== 1) return `snapshot: version ${show(s.v)}, expected 1`;
    if (typeof s.p !== "string" || !hasOwn(SNAPSHOT_IDS, s.p)) return `snapshot: unknown process ${show(s.p)}`;
    return pictureHeaderError(s.h);
}

/**
 * The two property values of a v0.1 snapshot (a P1 picture; kept for the tests and fixtures of old data — the darkroom
 * writes P2 with encodeSnapshotP2). Throws RangeError on a bad snap or header, an index outside the process's range,
 * or snap + pic over 8,000 bytes (asserted before writing, §1).
 * @param {Snap} snap {v:1, p, roll, fr, dev, h}
 * @param {ArrayLike<number>} indices the developed picture, h.w·h.h DISPLAY256 indices
 * @returns {{ snap: string, pic: string }}
 */
export function encodeSnapshot(snap, indices) {
    const err = snapError(snap);
    if (err) throw new RangeError(err);
    const pic = encodeP1(indices, snap.h.w, snap.h.h, snap.p);
    const json = JSON.stringify(snap);
    const bytes = utf8Bytes(json) + pic.length;
    if (bytes > SNAPSHOT_DATA_MAX) throw new RangeError(`snapshot: ${bytes} bytes, more than ${SNAPSHOT_DATA_MAX}`);
    return { snap: json, pic };
}

/**
 * The two property values of a v0.2 snapshot: the P2 picture of the developed TC codes (core/develop.js), fitted into
 * SNAPSHOT_P2_MAX with the snap (fitP2: the exact picture, else a reduced one). Throws RangeError on a bad snap or
 * header (a v1 header of a PICTURE_SIZES size, ≤ 1 KB), codes of the wrong count or kind (greys for "bw", colours for
 * the other processes), or a snap too long to leave room for any picture.
 * @param {Snap} snap {v:1, p, roll, fr, dev, h}
 * @param {ArrayLike<number>} codes the developed picture, h.w·h.h TC codes
 * @returns {{ snap: string, pic: string, step: number }} step: the P2_LADDER step used (0 = exact)
 */
export function encodeSnapshotP2(snap, codes) {
    const err = snapError(snap);
    if (err) throw new RangeError(err);
    const w = snap.h.w, h = snap.h.h;
    if (!codes || codes.length !== w * h) throw new RangeError(`snapshot: ${codes ? codes.length : 0} codes, expected ${w * h}`);
    const grey = snap.p === "bw";
    for (let i = 0; i < codes.length; i++) {
        const c = codes[i];
        if (!Number.isInteger(c) || c < 0 || c >= TC_COUNT || (c >= TC_GREY) !== grey) {
            throw new RangeError(`snapshot: code ${show(c)} at pixel ${i} doesn't belong to a ${snap.p} picture`);
        }
    }
    const json = JSON.stringify(snap);
    const room = SNAPSHOT_P2_MAX - utf8Bytes(json);
    const { pic, step } = fitP2(codes, w, h, room);
    return { snap: json, pic, step };
}

/**
 * The two property values of a 0.3 snapshot: the snap and the P3 text packSteps() made of the picture, checked, not
 * decoded. Throws RangeError on a bad snap or header, a text that is no P3 (prefix, size sign, signs), or snap + pic over
 * 18,000 bytes (UTF-8: a name in the header may be Cyrillic).
 * @param {Snap} snap {v:1, p, roll, fr, dev, h}
 * @param {string} pic "P3:…"
 * @returns {{ snap: string, pic: string }}
 */
export function encodeSnapshotP3(snap, pic) {
    const err = snapError(snap) ?? p3Error(pic);
    if (err) throw new RangeError(err);
    const json = JSON.stringify(snap);
    const bytes = utf8Bytes(json) + pic.length;
    if (bytes > SNAPSHOT_P3_MAX) throw new RangeError(`snapshot: ${bytes} bytes, more than ${SNAPSHOT_P3_MAX}`);
    return { snap: json, pic };
}

/**
 * Validates both properties: v1 snap with a known process, a v1 header of a picture size, then the picture by its
 * prefix — P1 (v0.1: exactly w×h DISPLAY256 indices inside the process's range), P2 (v0.2: exactly w×h TC codes of
 * the process's kind) or P3 (0.3: prefix, size sign and signs; `pic` comes back undecoded, openPictureSteps opens it and
 * gives null for a damaged one; its size is its own, p3Size, not the header's). The byte caps are the encoders' (asserted
 * before writing), not checked here.
 * @param {unknown} snapJson the filmcam:snap value
 * @param {unknown} pic the filmcam:pic value
 * @returns {{ ok: true, snap: Snap, format: "P1", indices: Uint8Array } | { ok: true, snap: Snap, format: "P2", codes: Uint16Array } |
 *   { ok: true, snap: Snap, format: "P3", pic: string } | Failure}
 */
export function decodeSnapshot(snapJson, pic) {
    return guarded("snapshot", () => {
        if (typeof snapJson !== "string") return fail("snapshot: no data string");
        const snap = JSON.parse(snapJson);
        const err = snapError(snap);
        if (err) return fail(err);
        if (pictureFormat(pic) === "P3") {
            const bad = p3Error(pic);
            return bad ? fail(bad) : { ok: /** @type {const} */ (true), snap: /** @type {Snap} */ (snap), format: /** @type {const} */ ("P3"), pic: /** @type {string} */ (pic) };
        }
        const r = decodePicture(pic, snap.h.w, snap.h.h, snap.p);
        if (r.ok !== true) return r;
        return r.format === "P2"
            ? { ok: /** @type {const} */ (true), snap: /** @type {Snap} */ (snap), format: r.format, codes: r.codes }
            : { ok: /** @type {const} */ (true), snap: /** @type {Snap} */ (snap), format: r.format, indices: r.indices };
    });
}

// ── Photo Frame record filmcam:pf|<dim>|x|y|z (§10) ───────────────────────────────────────────────────────────────

/**
 * {"v":1,"id","snap":{…},"pic":"P1:…" | "P2:…" | "P3:…","name"?,"by","byId"}; throws RangeError on a bad snap, an id that
 * isn't the snap's process, a P1 or P2 pic that doesn't decode (the full decode of its format against the snap's size and
 * process, ≈ 1 ms), a P3 whose prefix, size sign or signs are wrong (opening one takes tens of ms and this runs up to
 * three times for a long name: a P3 with a damaged stream is hung like any other, kept, and shown as damaged) — the
 * encoder never writes a record decodePhotoFrameRecord() rejects —, or a record over its format's cap (8,000 bytes with P1,
 * 12,288 with P2, 18,432 with P3). name is left out when undefined.
 * @param {{ id: string, snap: Snap, pic: string, name?: string, by: string, byId: string }} rec
 * @returns {string}
 */
export function encodePhotoFrameRecord(rec) {
    const err = snapError(rec.snap);
    if (err) throw new RangeError(err);
    if (rec.id !== SNAPSHOT_IDS[rec.snap.p]) throw new RangeError(`photo frame: id ${show(rec.id)} doesn't match process ${rec.snap.p}`);
    const format = pictureFormat(rec.pic);
    if (format === null) throw new RangeError("photo frame: pic is not a P1, P2 or P3 payload");
    if (format === "P3") {
        const bad = p3Error(rec.pic);
        if (bad) throw new RangeError(`photo frame: ${bad}`);
    } else {
        const pic = decodePicture(rec.pic, rec.snap.h.w, rec.snap.h.h, rec.snap.p);
        if (pic.ok !== true) throw new RangeError(`photo frame: ${pic.reason}`);
    }
    const json = JSON.stringify({ v: 1, id: rec.id, snap: rec.snap, pic: rec.pic, name: rec.name, by: rec.by, byId: rec.byId });
    const bytes = utf8Bytes(json);
    const max = photoFrameRecordMax(rec.pic);
    if (bytes > max) throw new RangeError(`photo frame: ${bytes} bytes, more than ${max}`);
    return json;
}

/**
 * A P3 picture comes back undecoded (`pic`), as from decodeSnapshot.
 * @param {unknown} json the property value
 * @returns {{ ok: true, record: Record<string, any>, format: "P1", indices: Uint8Array } |
 *   { ok: true, record: Record<string, any>, format: "P2", codes: Uint16Array } |
 *   { ok: true, record: Record<string, any>, format: "P3", pic: string } | Failure}
 */
export function decodePhotoFrameRecord(json) {
    return guarded("photo frame", () => {
        if (typeof json !== "string") return fail("photo frame: no record string");
        const rec = JSON.parse(json);
        if (!isObject(rec)) return fail("photo frame: not an object");
        if (rec.v !== 1) return fail(`photo frame: version ${show(rec.v)}, expected 1`);
        const err = snapError(rec.snap);
        if (err) return fail(err);
        if (rec.id !== SNAPSHOT_IDS[rec.snap.p]) return fail(`photo frame: id ${show(rec.id)} doesn't match process ${rec.snap.p}`);
        if (pictureFormat(rec.pic) === "P3") {
            const bad = p3Error(rec.pic);
            return bad ? fail(bad) : { ok: /** @type {const} */ (true), record: rec, format: /** @type {const} */ ("P3"), pic: /** @type {string} */ (rec.pic) };
        }
        const r = decodePicture(rec.pic, rec.snap.h.w, rec.snap.h.h, rec.snap.p);
        if (r.ok !== true) return r;
        return r.format === "P2"
            ? { ok: /** @type {const} */ (true), record: rec, format: r.format, codes: r.codes }
            : { ok: /** @type {const} */ (true), record: rec, format: r.format, indices: r.indices };
    });
}
