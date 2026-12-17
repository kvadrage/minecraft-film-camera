// Codecs for frames and pictures — pure (no Minecraft imports), FROZEN formats (spec §6, §7, §9).
// Tests: tests/unit/codec.test.mjs.
//
// W1  raw frame payload (v0.1): "W1:" + base64url(the raw pixel words of core/pixel.js, big-endian, no padding).
//     Always 25,603 chars for 80×60 (22,019 for 96×43). Lives only in world film-store records (§7). Still read forever.
// R1  raw frame payload (v0.2, the planar raw codec of §6 / stage-1b S14, spikes/stage2/capture): "R1:" + base64url(the
//     P1 token streams (below) of the four byte planes of the raw words, the most significant byte first: plane p holds
//     (word >>> (24 − 8p)) & 255 of every pixel row-major, its tokens never reach into the next plane). 7–15 % of W1 on
//     real captures; worst case (noise, all literals) 4·(n + ceil(n/128)) bytes, W1 + 0.8 %. v0.1 refused it by name.
// P1  developed picture: "P1:" + base64url(a token stream over the w×h DISPLAY256 index bytes, row-major, one plane):
//       0x00–0x7F  literal: (t+1) bytes follow                        1…128 bytes
//       0x80–0xBF  repeat the next byte (t−0x7D) times                3…66
//       0xC0–0xFF  copy (t−0xBD) bytes from the row above (pos − w)   3…66, never on row 0
//     Tokens run on across row ends. Worst case (all literals): n + ceil(n/128) bytes = 4,838 B → 6,454 chars (80×60).
// Records: store frame {"v":1,"h":header,"px":"W1:…" | "R1:…"} ≤ 27,000 B, one property (§7: v0.1 writes W1, v0.2 R1 —
//          the "R1:" prefix v0.1 reserved for exactly this, so the envelope stays version 1). A v0.2 record larger than one
//          property declares its part count — {"v":1,"n":N,"h":header,"px":"R1:…"}, N = 2…STORE_PARTS_MAX — and the
//          store keeps it as N parts of ≤ 27,000 B cut at character boundaries (storeRecordParts): part 0 under
//          filmcam:fr|<roll>|<i>, part k under filmcam:fr|<roll>|<i>|<k> (core/film_store.js), written and deleted
//          together; readers join the parts (film_store readFrame) and decodeStoreFrame checks N against them.
//          Snapshot snap JSON + pic ≤ 8,000 B (§1); Photo Frame record ≤ 8,000 B (§10); frame header JSON ≤ 1 KB
//          (1,024 B) (§6). Sizes are UTF-8 bytes (F17).
// Encoders assert (throw RangeError: a bug, never written). Decoders validate everything and return
// {ok:false, reason} — they never throw, so damaged data falls back to the text tier ('This snapshot is damaged').
// Every shipped format needs a reader forever: never change one — a new format gets a new prefix.

export const W1_PREFIX = "W1:";
export const R1_PREFIX = "R1:";
export const P1_PREFIX = "P1:";

/**
 * The capture sizes that can be written and read: v0.1's 80×60 (and 96×43 if R2 shows a horizontal FOV), v0.2's 120×90
 * and 160×120 (docs/v0.2-PLAN.md Q). The first entry stays 80×60 (engine/capture_world.js CAPTURE_W/H reads it until
 * the capture size is set there).
 */
export const FRAME_SIZES = Object.freeze([
    Object.freeze({ w: 80, h: 60 }), Object.freeze({ w: 96, h: 43 }), Object.freeze({ w: 120, h: 90 }), Object.freeze({ w: 160, h: 120 }),
]);

export const HEADER_MAX = 1024;
/** One store property: a single-part record, or one part of a larger one (≤ PROPERTY_MAX, F36). */
export const STORE_FRAME_MAX = 27000;
/** A store record spans at most this many properties (R1's worst case at 160×120 is ≈ 104.3 KB: 4 parts). */
export const STORE_PARTS_MAX = 4;
/** The largest store record (all parts). */
export const STORE_RECORD_MAX = STORE_PARTS_MAX * STORE_FRAME_MAX;
export const SNAPSHOT_DATA_MAX = 8000;
export const PHOTO_FRAME_RECORD_MAX = 8000;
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
    if (!isFrameSize(w, h)) throw new RangeError(`P1: unsupported size ${show(w)}×${show(h)}`);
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
        if (typeof w !== "number" || typeof h !== "number" || !isFrameSize(w, h)) return fail(`P1: unsupported size ${show(w)}×${show(h)}`);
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
 * @param {string} px an ASCII payload ("W1:…" or "R1:…")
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
 * A store record → its header and words: v0.1 (W1) and v0.2 (R1) records, one property or the joined parts of a larger
 * one (film_store readFrame joins them), or the parts as an array in order. The declared part count must match the
 * record: a record missing a part, or a part 0 alone, is refused with a reason (never thrown).
 * @param {unknown} input the property value (or the joined parts), or the parts
 * @returns {{ ok: true, header: Header, words: Uint32Array } | Failure}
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
        const px = typeof rec.px === "string" && rec.px.slice(0, 3) === R1_PREFIX ? decodeR1(rec.px, rec.h.w, rec.h.h) : decodeW1(rec.px, rec.h.w, rec.h.h);
        return px.ok === true ? { ok: /** @type {const} */ (true), header: /** @type {Header} */ (rec.h), words: px.words } : px;
    });
}

// ── Snapshot item data: filmcam:snap + filmcam:pic (§1, §9) ───────────────────────────────────────────────────────

/**
 * @param {unknown} s
 * @returns {string | null}
 */
function snapError(s) {
    if (!isObject(s)) return "snapshot: not an object";
    if (s.v !== 1) return `snapshot: version ${show(s.v)}, expected 1`;
    if (typeof s.p !== "string" || !hasOwn(SNAPSHOT_IDS, s.p)) return `snapshot: unknown process ${show(s.p)}`;
    return headerError(s.h);
}

/**
 * The two property values of a snapshot. Throws RangeError on a bad snap or header, an index outside the process's
 * range, or snap + pic over 8,000 bytes (asserted before writing, §1).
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
 * Validates both properties: v1 snap with a known process, a v1 header of an allowed size, a P1 picture of exactly
 * w×h indices inside the process's range.
 * @param {unknown} snapJson the filmcam:snap value
 * @param {unknown} pic the filmcam:pic value
 * @returns {{ ok: true, snap: Snap, indices: Uint8Array } | Failure}
 */
export function decodeSnapshot(snapJson, pic) {
    return guarded("snapshot", () => {
        if (typeof snapJson !== "string") return fail("snapshot: no data string");
        const snap = JSON.parse(snapJson);
        const err = snapError(snap);
        if (err) return fail(err);
        const r = decodeP1(pic, snap.h.w, snap.h.h, snap.p);
        return r.ok === true ? { ok: /** @type {const} */ (true), snap: /** @type {Snap} */ (snap), indices: r.indices } : r;
    });
}

// ── Photo Frame record filmcam:pf|<dim>|x|y|z (§10) ───────────────────────────────────────────────────────────────

/**
 * {"v":1,"id","snap":{…},"pic":"P1:…","name"?,"by","byId"}; throws RangeError on a bad snap, an id that isn't the
 * snap's process, a pic that doesn't decode (the full P1 decode against the snap's size and process range, ≈ 1 ms:
 * the encoder never writes a record decodePhotoFrameRecord() rejects), or a record over 8,000 bytes. name is left
 * out when undefined.
 * @param {{ id: string, snap: Snap, pic: string, name?: string, by: string, byId: string }} rec
 * @returns {string}
 */
export function encodePhotoFrameRecord(rec) {
    const err = snapError(rec.snap);
    if (err) throw new RangeError(err);
    if (rec.id !== SNAPSHOT_IDS[rec.snap.p]) throw new RangeError(`photo frame: id ${show(rec.id)} doesn't match process ${rec.snap.p}`);
    if (typeof rec.pic !== "string" || rec.pic.slice(0, 3) !== P1_PREFIX) throw new RangeError("photo frame: pic is not a P1 payload");
    const pic = decodeP1(rec.pic, rec.snap.h.w, rec.snap.h.h, rec.snap.p);
    if (pic.ok !== true) throw new RangeError(`photo frame: ${pic.reason}`);
    const json = JSON.stringify({ v: 1, id: rec.id, snap: rec.snap, pic: rec.pic, name: rec.name, by: rec.by, byId: rec.byId });
    const bytes = utf8Bytes(json);
    if (bytes > PHOTO_FRAME_RECORD_MAX) throw new RangeError(`photo frame: ${bytes} bytes, more than ${PHOTO_FRAME_RECORD_MAX}`);
    return json;
}

/**
 * @param {unknown} json the property value
 * @returns {{ ok: true, record: Record<string, any>, indices: Uint8Array } | Failure}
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
        const r = decodeP1(rec.pic, rec.snap.h.w, rec.snap.h.h, rec.snap.p);
        return r.ok === true ? { ok: /** @type {const} */ (true), record: rec, indices: r.indices } : r;
    });
}
