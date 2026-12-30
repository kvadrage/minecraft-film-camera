// A film of 0.3: what every pixel IS, not what colour it has. The picture is computed when the film is developed (picture.js: pose + pixel ray + plane -> the hit
// point -> the pattern), so a pattern costs no byte of the film. The text (docs/v0.3-PLAN.md, section 2):
//   "F1:" S "~" T "~" C
// S  surfaces and light: JSON of what is few (with ' for ") + "|" + base64url of one bit stream;  T  the thin things and the mobs (thin.js);
// C  the check over what the picture takes from the header and S "~" T, compared before anything is decoded.
// S holds block faces, sky and haze only. A record's fields for mobs struck by a ray (ent, mp), for a shape's own hits (part, cell) and for diagonals have no
// place in it: the capture makes none of them (thin things and mobs are listed in T and drawn at development), and what no writer writes no reader should take.
//
// S's stream comes from an adaptive binary range coder (every yes / no is coded by how often that question was answered yes so far). The questions:
//   surfaces' map   along a row: is it still the surface to the left? where the row above says "one surface here", one answer covers its whole stretch.
//                   If not: the one above, above right, above left, the one before the last change, a new one, or its number.
//   light, layers,  per stretch of one surface: is it all as this surface was last seen? If not, pixel by pixel.
//   corner light
//   the table       surfaces in the order they turn up, each against the last one of the same type and side.
// One piece of code asks the questions for both ways: the encoder puts the answers in, the decoder gets them out. Pure, no Minecraft imports.
//
// A stored film depends on this file's order of questions and rates, on blockIdsV1's order, PLANE_UNIT, the numbers of thin.js and families.js (tags) and the
// settings (ids, sizes, air options): append only, never reorder (photo_golden.test.mjs, photo_frozen.test.mjs).
import { base64urlEncode, base64urlDecode } from "../codec.js";
import { rayCamera, basisFromRotation } from "../raymath.js";
import { blockIdsV1 } from "../../data/block_colors_v1.js";
import { depthCode, hazeWord, SKY_WORD } from "../pixel.js";
import { createRecord, createPoint, wordOf, PLANE_UNIT } from "./surface.js";
import { settingOf } from "./settings.js";
import { bare, full } from "./looks.js";
import { encodeWithin, decodeSteps, settleMobs } from "./thin.js";

export const FILM_PREFIX = "F1:";
/** Every reader below stops with this at the first thing no writer writes; openFilmSteps makes null of it. */
const damaged = () => new Error("damaged film");

// ── the coder: 28-bit range, 16-bit chances that learn fast at first ──────────────────────────────────────────────

const RATE = Uint16Array.from({ length: 32 }, (_, n) => 65536 / (n + 1.6)), LAST_RATE = 30, CONTEXTS = 5120;
/** The bytes the decoder holds before it answers. */
const AHEAD = 4;
function chances() { return { P: new Uint16Array(CONTEXTS).fill(32768), N: new Uint8Array(CONTEXTS) }; }
/** @returns {{ bit(c: number, b: number): number, end(): Uint8Array }} puts answers in */
function encoder() {
    const { P, N } = chances(); let low = 0, range = 0x10000000, out = new Uint8Array(4096), n = 0;
    const carry = () => { let i = n - 1; while (out[i] === 255) out[i--] = 0; out[i]++; low -= 4294967296; };
    const shift = () => {
        if (low >= 4294967296) carry();
        if (n === out.length) { const o = new Uint8Array(2 * n); o.set(out); out = o; }
        out[n++] = Math.floor(low / 16777216); low = (low % 16777216) * 256;
    };
    return {
        bit(c, b) {
            const p = P[c], q = (range >>> 12) * ((p >>> 4) || 1), k = N[c];
            if (b) { range = q; P[c] = p + (((65535 - p) * RATE[k]) >>> 16); } else { low += q; range -= q; P[c] = p - ((p * RATE[k]) >>> 16); }
            if (k < LAST_RATE) N[c] = k + 1;
            while (range < 1048576) { shift(); range *= 256; }
            return b;
        },
        // zeros at the end are left out, AHEAD of them at most: so the reader knows how far past the end it may look
        end() { for (let i = 0; i < AHEAD; i++) shift(); for (let i = 0; i < AHEAD && n > 0 && out[n - 1] === 0; i++) n--; return out.slice(0, n); },
    };
}
/** @param {Uint8Array} src gets the same answers out again (what is asked of it is ignored) */
function decoder(src) {
    const { P, N } = chances(); let at = AHEAD, range = 0x10000000, code = ((src[0] ?? 0) << 24) | ((src[1] ?? 0) << 16) | ((src[2] ?? 0) << 8) | (src[3] ?? 0);
    return {
        bit(c, _b) {
            const p = P[c], q = (range >>> 12) * ((p >>> 4) || 1), k = N[c]; let b;
            if (code < q) { range = q; b = 1; P[c] = p + (((65535 - p) * RATE[k]) >>> 16); } else { code -= q; range -= q; b = 0; P[c] = p - ((p * RATE[k]) >>> 16); }
            if (k < LAST_RATE) N[c] = k + 1;
            while (range < 1048576) { if (at >= src.length + AHEAD) throw damaged(); range *= 256; code = (code << 8) | (at < src.length ? src[at] : 0); at++; }
            return b;
        },
        end: () => src,
    };
}

// ── numbers out of yes and no ────────────────────────────────────────────────────────────

/** A number of `bits` bits, high bit first; takes 2^bits contexts from c. */
function tree(z, c, bits, v) { let m = 1; for (let i = bits - 1; i >= 0; i--) m = (m << 1) | z.bit(c + m, (v >>> i) & 1); return m - (1 << bits); }
/** The longest number a count tells, in bits (its contexts: 20 for the length, 20 for the bits). */
const LONGEST = 20;
/** A number >= 0, small ones cheap: how many bits, then the bits; 40 contexts. */
function count(z, c, v) {
    let n = 0; const want = v + 1; while (z.bit(c + n, want >>> (n + 1) !== 0 ? 1 : 0)) if (++n >= LONGEST) throw damaged();
    let x = 1; for (let i = n - 1; i >= 0; i--) x = (x << 1) | z.bit(c + 20 + (i === n - 1 ? n : 0), (want >>> i) & 1);
    return x - 1;
}
const signed = (z, c, v) => { const q = count(z, c, v < 0 ? -2 * v - 1 : 2 * v); return q & 1 ? -((q + 1) >> 1) : q >> 1; };

// ── the maps ─────────────────────────────────────────────────────────────────────

/** The map of surfaces: numbers in the order they turn up. Fills m when decoding. @returns {Generator<undefined, number>} how many there are */
function* mapOf(z, m, w, h) {
    const SAME = 0, RUN = 64, PART = 80, PICK = 128, NUM = 192; let seen = 0;
    for (let y = 0; y < h; y++) {
        const o = y * w, up = o - w; let before = -1;
        for (let x = 0; x < w;) {
            const L = x > 0 ? m[o + x - 1] : y > 0 ? m[up] : -1, U = y > 0 ? m[up + x] : -2, UR = y > 0 && x < w - 1 ? m[up + x + 1] : U, UL = y > 0 && x > 0 ? m[up + x - 1] : U;
            let broken = false;
            if (L === U && U === UR && U === UL && x < w - 1) {
                // one surface all round: how far does it go? As far as the row above has it, mostly
                let e = x + 2; while (e < w && m[up + e] === L) e++;
                const n = e - x, bits = 32 - Math.clz32(n - 1); let k = 0; while (k < n && m[o + x + k] === L) k++;
                if (z.bit(RUN + bits, k === n ? 1 : 0)) { m.fill(L, o + x, o + e); x = e; continue; }
                k = 0; let v = 0; while (v < n && m[o + x + v] === L) v++;
                for (let i = bits - 1; i >= 0; i--) k |= z.bit(PART + (i === bits - 1 ? bits : 0), (v >>> i) & 1) << i;
                m.fill(L, o + x, o + x + k); x += k; broken = true;
            }
            const u = y > 0 ? m[up + x] : -2, r = y > 0 && x < w - 1 ? m[up + x + 1] : u, l = y > 0 && x > 0 ? m[up + x - 1] : u, a = x > 0 ? m[o + x - 1] : L, v = m[o + x];
            const c = (u === a ? 1 : 0) | (l === a ? 2 : 0) | (r === a ? 4 : 0) | (r === u ? 8 : 0) | (l === u ? 16 : 0) | (y > 1 && m[up - w + x] === u ? 32 : 0);
            if (a >= 0 && !broken && z.bit(SAME + c, v === a ? 1 : 0)) { m[o + x++] = a; continue; }
            const p = PICK + (r === u ? 8 : 0) + (l === u ? 16 : 0) + (l === a ? 32 : 0); let t = -1;
            if (u >= 0 && u !== a && z.bit(p, v === u ? 1 : 0)) t = u;
            else if (r >= 0 && r !== a && r !== u && z.bit(p + 1, v === r ? 1 : 0)) t = r;
            else if (l >= 0 && l !== a && l !== u && l !== r && z.bit(p + 2, v === l ? 1 : 0)) t = l;
            else if (before >= 0 && before !== a && before !== u && before !== r && before !== l && z.bit(p + 3, v === before ? 1 : 0)) t = before;
            else if (z.bit(p + 4, v === seen ? 1 : 0)) t = seen++;
            else t = seen - 1 - number(z, NUM, seen, seen - 1 - v);
            before = a; m[o + x++] = t;
        }
        yield;
    }
    return seen;
}
/** A number below n: how far back in the order of turning up. */
function number(z, c, n, v) { const k = count(z, c, v); if (k >= n) throw damaged(); return k; }

/** A plane of values that go with the surfaces (light, layers in front, corner light). @param {number} c its 256 contexts */
function* planeOver(z, d, m, w, h, seen, c) {
    const last = new Int32Array(seen).fill(-1), list = []; let back = 0;
    const value = (v) => {   // one of the values met so far, newest first, or a new one
        const i = list.indexOf(v); if (z.bit(c + 32, i < 0 ? 1 : 0)) { const q = (tree(z, c + 64, 4, v >>> 12) << 12) | (tree(z, c + 80, 4, (v >>> 8) & 15) << 8) | (tree(z, c + 96, 4, (v >>> 4) & 15) << 4) | tree(z, c + 112, 4, v & 15); list.unshift(q); return q; }
        const k = number(z, c + 128, list.length, i), q = list[k]; list.splice(k, 1); list.unshift(q); return q;
    };
    for (let y = 0; y < h; y++) { for (let x = 0, o = y * w; x < w;) {
        const s = m[o + x]; let e = x + 1; while (e < w && m[o + e] === s) e++;
        const over = y > 0 && m[o - w + x] === s, known = last[s] >= 0, g = over ? d[o - w + x] : known ? last[s] : back, n = e - x; let k = 0; while (k < n && d[o + x + k] === g) k++;
        if (z.bit(c + (over ? 0 : known ? 8 : 16) + Math.min(7, 32 - Math.clz32(n - 1)), k === n ? 1 : 0)) { d.fill(g, o + x, o + e); back = g; }
        else for (let i = x, a = g; i < e; i++) {
            const u = y > 0 && m[o - w + i] === s ? d[o - w + i] : -1, v = d[o + i];
            if (z.bit(c + 40 + (u < 0 ? 0 : u === a ? 1 : 2), v === a ? 1 : 0)) d[o + i] = a;
            else if (u >= 0 && u !== a && z.bit(c + 44, v === u ? 1 : 0)) a = d[o + i] = u;
            else a = d[o + i] = value(v);
            back = a;
        }
        last[s] = d[o + e - 1]; x = e;
    } yield; }
}

// ── the table of surfaces ────────────────────────────────────────────────────────────────

const IDS = blockIdsV1(), NUMBER = new Map(IDS.map((n, i) => [n, i + 1]));
/** A type's number: 0 none, 1 ... its place in blockIdsV1 + 1, FOREIGN + i the i-th name the film brings itself (every mob, other add-ons' blocks). Twelve bits. */
export const FOREIGN = 2048;
/** @param {string} t @param {string[]} more the film's own names so far; one that does not fit any more is stored as none */
const typeNumber = (t, more) => {
    const k = NUMBER.get(t); if (k !== undefined) return k; if (t === "") return 0;
    let i = more.indexOf(bare(t)); if (i < 0) { if (more.length >= FOREIGN) return 0; i = more.push(bare(t)) - 1; }
    return FOREIGN + i;
};
/** @param {number} k @param {readonly string[]} more @param {readonly string[]} ids the block table */
const typeName = (k, more, ids) => {
    if (k === 0) return "";
    const t = k < FOREIGN ? ids[k - 1] : more[k - FOREIGN]; if (t === undefined) throw damaged();
    return k < FOREIGN ? t : full(t);
};
/** The eye's cell along the axis of a face. */
const anchor = (dir, e) => (dir < 2 ? e[1] : dir < 4 ? e[2] : e[0]);

/** list: the surfaces in order (encoding) or empty (decoding: filled). */
function* table(z, list, n, e, more, tints, ids) {
    const B = 2048, kinds = new Map(), planes = new Map(), recent = []; let kind = 0, dir = 0;
    for (let i = 0; i < n; i++) {
        const s = list[i] ?? {}, k = tree(z, B + kind * 4, 2, s.kind), d = tree(z, B + 16 + dir * 8, 3, s.dir); if (k > 2 || d > 5) throw damaged(); kind = k; dir = d;
        // the type: one of those met, newest first, or a new one
        const tn = s.type === undefined ? 0 : typeNumber(s.type, more), at = recent.indexOf(tn); let t;
        if (z.bit(B + 150, at < 0 ? 1 : 0)) t = tree(z, B + 160, 4, tn >>> 8) * 256 + tree(z, B + 180, 8, tn & 255); else { const q = number(z, B + 440, recent.length, at); t = recent[q]; recent.splice(q, 1); } recent.unshift(t);
        const q = { kind: k, type: "", dir: d, plane: 0, part: 0, tag: 0, tint: null, albedo: 0, fc: 0, flags: 0, heat: 0, dc: 0, cell: null, ent: -1, mp: -1 }, key = t * 16 + d, p = kinds.get(key) ?? kinds.get(t * 16 + 15), c = B + 480 + (kinds.has(key) ? 0 : p ? 1 : 2) * 8, o = p ?? q;
        const field = (f, j, bits, base) => { q[f] = z.bit(c + j, s[f] === o[f] ? 1 : 0) ? o[f] : bits > 8 ? tree(z, base, bits - 8, s[f] >>> 8) * 256 + tree(z, base + 256, 8, s[f] & 255) : tree(z, base, bits, s[f]); };
        const ti = s.ti ?? 0, oi = o.ti ?? 0;
        q.ti = z.bit(c, ti === oi ? 1 : 0) ? oi : count(z, B + 520, ti);
        field("albedo", 1, 8, B + 600); field("fc", 2, 3, B + 860); field("flags", 3, 4, B + 870); field("tag", 4, 16, B + 1000);
        if (z.bit(c + 5, s.heat === o.heat && s.dc === o.dc ? 1 : 0)) { q.heat = o.heat; q.dc = o.dc; } else { q.heat = tree(z, B + 940, 3, s.heat); q.dc = tree(z, B + 950, 5, s.dc); }
        // the plane in 1/960 from the eye's cell: whole blocks against the last plane of that side, then the rest
        const zero = anchor(d, e), pl = s.plane === undefined ? 0 : Math.round((s.plane - zero) * PLANE_UNIT), whole = Math.floor(pl / PLANE_UNIT), rest = pl - whole * PLANE_UNIT, l = planes.get(d) ?? 0, ow = o.rest ?? 0;
        const W = l + signed(z, B + 1600 + d * 40, whole - l); planes.set(d, W);
        const R = z.bit(B + 1920 + (p ? 1 : 0), rest === ow ? 1 : 0) ? ow : tree(z, B + 1930, 2, rest >>> 8) * 256 + tree(z, B + 2060, 8, rest & 255);
        q.rest = R; q.plane = zero + W + R / PLANE_UNIT;
        if (q.ti > tints.length || q.fc > 3) throw damaged();   // (a face code has two bits, its place in the text three)
        q.type = typeName(t, more, ids); q.tint = q.ti ? tints[q.ti - 1].split(",").map(Number) : null;
        kinds.set(key, q); kinds.set(t * 16 + 15, q); if (list.length <= i) list.push(q);
        if ((i & 7) === 7) yield;
    }
    return list;
}

// ── what is few ─────────────────────────────────────────────────────────────────────

const FEW = 4608;
/** Of what is few a step takes this many: behind stained glass of many kinds there are thousands of different layers, and in one piece they took up to 57 ms. */
const FEW_STEP = 24;
/** Layers in front (glass, water, 0.2.1's mixed colour): [glass, water, albedo, fc, flags], each against the one before. */
function* layersOf(z, list, n) {
    let o = [0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
        const s = list[i] ?? [], f = (j, get) => (z.bit(FEW + j, s[j] === o[j] ? 1 : 0) ? o[j] : get(s[j]));
        o = [f(0, (v) => count(z, FEW + 8, v)), f(1, (v) => count(z, FEW + 48, v)), f(2, (v) => tree(z, FEW + 256, 8, v)), f(3, (v) => tree(z, FEW + 88, 3, v)), f(4, (v) => tree(z, FEW + 96, 4, v))];
        list[i] = o; if (i % FEW_STEP === FEW_STEP - 1) yield;
    }
    return list;
}
/** Biome tints "r,g,b", each against the one before. */
function* tintsOf(z, list, n) {
    let o = [128, 128, 128];
    for (let i = 0; i < n; i++) { if (i % FEW_STEP === FEW_STEP - 1) yield; const s = list[i] ? list[i].split(",").map(Number) : o; o = o.map((v, c) => v + signed(z, FEW + 112 + c * 40, s[c] - v)); list[i] = o.join(); }
    return list;
}
// ── both ways ────────────────────────────────────────────────────────────────────

const PLANES = 1024;
/** S of a film, in steps of a row or eight surfaces. @param {Record<string, any>} header @param {{ rec: any }} result */
function* surfaceSteps(header, result) {
    const r = result.rec, w = r.w, h = r.h, n = w * h, e = header.eye.map(Math.floor), to = new Int32Array(r.surfaces.length).fill(-1), m = new Uint16Array(n), order = [];
    for (let k = 0; k < n; k++) { const s = r.sid[k]; if (to[s] < 0) { to[s] = order.length; order.push(s); } m[k] = to[s]; if (k % 4096 === 4095) yield; }
    const seen = order.length, layers = [], number = (s) => { if (s > 0 && to[s] < 0) { to[s] = order.length; order.push(s); } return s > 0 ? to[s] + 1 : 0; };
    for (let i = 1; i < r.overs.length; i++) { const o = r.overs[i]; layers.push([number(o.glass), number(o.water), o.albedo, o.fc, o.flags]); if (i % 256 === 0) yield; }
    const more = [], tints = new Map(), list = [];   // tints: "r,g,b" -> its number, from 1
    for (const i of order) {
        const s = { ...r.surfaces[i], ti: 0 };
        if (s.tint) { s.tint = s.tint.map(Math.round); const q = s.tint.join(); let t = tints.get(q); if (t === undefined) tints.set(q, t = tints.size + 1); s.ti = t; }
        if (list.push(s) % 64 === 0) yield;
    }
    const z = encoder(), any = [false, false, false];
    for (const [i, d] of [r.light, r.over, r.extra].entries()) for (let k = 0; d && !any[i] && k < n;) { for (const to = Math.min(n, k + 4096); k < to && d[k] === 0; k++); any[i] = k < n && d[k] !== 0; yield; }
    yield* mapOf(z, m, w, h);
    for (const [i, d] of [r.light, r.over, r.extra].entries()) if (any[i]) yield* planeOver(z, new Uint16Array(d), m, w, h, seen, PLANES + i * 256);
    const names = [...tints.keys()]; yield* tintsOf(z, names.slice(), names.length); yield;
    yield* table(z, list, list.length, e, more, names, IDS);
    const some = [list.length, layers.length, tints.size]; yield;
    yield* layersOf(z, layers, some[1]);
    const bytes = z.end(); let str = JSON.stringify({ n: some, a: any.map(Number), ...(more.length ? { t: more } : {}) }).replace(/"/g, "'") + "|"; yield;
    for (let i = 0; i < bytes.length; i += 1536) { str += base64urlEncode(bytes.subarray(i, i + 1536)); yield; }   // whole threes: the pieces join without padding
    return str;
}

/** A list's length as a film may tell it: the surfaces' numbers have sixteen bits. (A list is told in a few bytes however long it is: hence the bounds below.) */
const few = (/** @type {any} */ v, most = 65535) => Number.isInteger(v) && v >= 0 && v <= most;
/** S read again, in steps. Throws on damage. @param {string} str @param {Record<string, any>} hd @param {readonly string[]} ids */
export function* openSurfaceSteps(str, hd, ids) {
    const cut = str.indexOf("|"); if (cut < 0) throw damaged();
    const src = new Uint8Array(Math.floor(((str.length - cut - 1) * 3) / 4));
    for (let i = cut + 1, at = 0; i < str.length; i += 2048) { const q = base64urlDecode(str.slice(i, i + 2048)); if (!q) throw damaged(); src.set(q, at); at += q.length; yield; }
    const j = JSON.parse(str.slice(0, cut).replace(/'/g, '"')), more = j.t ?? [];
    if (!Array.isArray(j.n) || j.n.length !== 3 || !Array.isArray(j.a) || j.a.length !== 3 || !j.a.every((v) => v === 0 || v === 1) || !Array.isArray(more) || more.length > FOREIGN || !more.every((t) => typeof t === "string")) throw damaged();
    const w = hd.w, h = hd.h, n = w * h, e = hd.eye.map(Math.floor), z = decoder(src), r = createRecord(w, h), m = r.sid;
    // a pixel has one layer entry at most, an entry names two surfaces at most, a tint is some surface's: no writer has more of any
    const [surfaces, layersCount, tintsCount] = j.n; if (!few(layersCount, n) || !few(tintsCount, surfaces)) throw damaged();
    const seen = yield* mapOf(z, m, w, h); if (seen > surfaces || !few(surfaces, seen + 2 * layersCount)) throw damaged();
    if (j.a[2]) r.extra = new Uint16Array(n);
    for (const [i, d] of [r.light, r.over, r.extra].entries()) if (j.a[i]) yield* planeOver(z, d, m, w, h, seen, PLANES + i * 256);
    const tints = yield* tintsOf(z, [], tintsCount); yield;
    // surface 0 is the sky's in a record; here the numbers start with the first surface seen, so all move up by one (row by row, below)
    r.surfaces = [r.surfaces[0], ...(yield* table(z, [], surfaces, e, more, tints, ids))]; yield;
    const layers = yield* layersOf(z, [], layersCount); yield;
    for (const [i, [glass, water, albedo, fc, flags]] of layers.entries()) { if (glass > surfaces || water > surfaces || fc > 3) throw damaged(); r.overs[i + 1] = { glass, water, albedo, fc, flags }; if (i % 512 === 511) yield; }
    const words = new Uint32Array(n), build = wordsOf(hd, r);
    for (let y = 0, k = 0; y < h; y++) { for (const end = k + w; k < end; k++) { m[k]++; if (r.over[k] > layersCount) throw damaged(); } build(words, y); yield; }
    return { words, rec: r };
}

/**
 * 0.2.1's pixel words of a record, a row at a time (surface.js wordOf does one pixel, with its whole hit point). A plain block face needs only the
 * distance: the plane's height over the eye by the ray's step along that axis.
 */
export function wordsOf(header, r) {
    const w = r.w, h = r.h, eye = header.eye, o = { x: eye[0], y: eye[1], z: eye[2] }, p = createPoint(), cam = rayCamera(basisFromRotation(header.yaw, header.pitch), w, h, header.vfov), { f, r: right, u, th, tv } = cam;
    const n = r.surfaces.length, axis = new Int8Array(n).fill(-2), up = new Float64Array(n), base = new Uint32Array(n);   // -2: not looked at yet, -1: the long way
    const look = (/** @type {number} */ i) => {
        const s = r.surfaces[i]; if (s.kind !== 2) return (axis[i] = -1);
        const a = s.dir < 2 ? 1 : s.dir < 4 ? 2 : 0; up[i] = s.plane - eye[a]; base[i] = ((2 << 30) | (s.albedo << 22) | (s.heat << 11) | (s.fc << 9) | s.flags) >>> 0;
        return (axis[i] = a);
    };
    return (words, y) => {
        const sy = (1 - ((y + 0.5) / h) * 2) * tv, X = f.x + u.x * sy, Y = f.y + u.y * sy, Z = f.z + u.z * sy;
        for (let i = 0, k = y * w; i < w; i++, k++) {
            const s = r.sid[k], a = axis[s] === -2 ? look(s) : axis[s];
            if (a >= 0) {
                const sx = (((i + 0.5) / w) * 2 - 1) * th, x = X + right.x * sx, yy = Y + right.y * sx, zz = Z + right.z * sx, t = (up[s] * Math.sqrt(x * x + yy * yy + zz * zz)) / (a === 1 ? yy : a === 2 ? zz : x);
                if (t > 0 && t < 1000) {
                    const v = r.over[k] ? r.overs[r.over[k]] : null, l = r.light[k] & 255, b = v === null ? base[s] : (2 << 30) | (v.albedo << 22) | (r.surfaces[s].heat << 11) | (v.fc << 9) | v.flags;
                    words[k] = b | (l << 14) | (depthCode(t) << 4); continue;
                }
            }
            const q = r.surfaces[s]; words[k] = q.kind < 2 && (r.over[k] === 0 || r.overs[r.over[k]].water === 0) ? (q.kind === 0 ? SKY_WORD : hazeWord(q.dc)) : wordOf(r, cam, o, k, p);   // sky and haze stay what they are behind a tinting glass
        }
    };
}

// ── the whole film ─────────────────────────────────────────────────────────────

/** Signs a step looks at for the check. */
const CHECKED = 1500;
/**
 * What the picture takes from the header, as it is written there: size and setting, pose, and what sky, light and haze come from (air.js, ../sky.js, ../develop.js).
 * A header damaged in one digit of these is found too. The caption's fields (who, top, mobs, day, mode ...) are not among them: codec.js fitHeader shortens the lists.
 */
const posed = (/** @type {Record<string, any>} */ h) => [h.w, h.h, h.set, h.eye[0], h.eye[1], h.eye[2], h.yaw, h.pitch, h.vfov, h.dim, h.biome, h.tod, h.wx, h.moon, h.uw, h.reach].join(",");
/** C: FNV-1a over the UTF-16 units of those fields, "~" and the body. @returns {Generator<undefined, string>} */
function* checkSteps(/** @type {Record<string, any>} */ header, /** @type {string} */ body) {
    let x = 2166136261;
    for (const text of [posed(header) + "~", body]) for (let i = 0; i < text.length;) { for (const end = Math.min(text.length, i + CHECKED); i < end; i++) x = Math.imul(x ^ text.charCodeAt(i), 16777619); yield; }
    return (x >>> 0).toString(36);
}
/** The two signs between the text's three parts, and the longest check there is (32 bits to the base 36). */
const JOINTS = 2, CHECK = 7;
/**
 * The film's text, in steps.
 * @param {Record<string, any>} header as it will be written: every field of posed() has its final value (eye, yaw, pitch, vfov with their four decimals)
 * @param {{ rec: any }} result captureResult()'s
 * @param {number} [room] signs the text may take (one byte each, none is escaped in JSON). Over it the farthest thin things and mobs are left out, as many as it
 *   takes; null: the surfaces alone do not fit
 * @returns {Generator<undefined, string | null>}
 */
export function* filmSteps(header, result, room = Infinity) {
    const S = yield* surfaceSteps(header, result), left = room - FILM_PREFIX.length - S.length - JOINTS - CHECK; if (left < 0) return null;
    const body = S + "~" + (yield* encodeWithin(result.rec.shapes.cells, header.eye, settleMobs(result.rec.entities), left));
    return FILM_PREFIX + body + "~" + (yield* checkSteps(header, body));
}
/**
 * The film read again, in steps: the record, 0.2.1's words of it, the thin things and the mobs, settled and placed. null: damaged, or shot with a setting
 * this version does not know. Never throws.
 * @param {any} px @param {any} header the store record's @param {readonly string[]} ids the block table (a test reads with a longer one)
 * @returns {Generator<undefined, { rec: any, words: Uint32Array, cells: any[], beasts: any[] } | null>}
 */
export function* openFilmSteps(px, header, ids = IDS) {
    try {
        const set = settingOf(header.set); if (set === undefined || header.w !== set.rays[0] || header.h !== set.rays[1]) return null;
        const end = typeof px === "string" && px.startsWith(FILM_PREFIX) ? px.lastIndexOf("~") : -1; if (end < 0) return null;
        const body = px.slice(FILM_PREFIX.length, end), cut = body.indexOf("~"); if (cut < 0 || (yield* checkSteps(header, body)) !== px.slice(end + 1)) return null;
        const { rec, words } = yield* openSurfaceSteps(body.slice(0, cut), header, ids), { cells, mobs } = yield* decodeSteps(body.slice(cut + 1), header.eye);
        return { rec, words, cells, beasts: mobs };
    } catch { return null; }
}
