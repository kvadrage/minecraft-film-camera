// The finished picture as a snapshot keeps it ("P3"): half the bytes of 0.2.1's P2 (runs, copies of the row above and plain bytes: sixteen bits of text for a
// pixel that is neither), up to 512 colours. Here every pixel is told by a few yes-or-no answers: the colour to its left? the one above? beside that? one that
// has stood under this upper colour before? else which one. Each answer costs what it is worth: a binary range coder with a probability per question that
// learns as it goes. The writer and the reader run the very same model, only the answers come from the picture or from the bytes.
//   "P3:" Z signs        Z the picture's size (SIZES); 13 bits in two of 91 signs; docs/v0.3-PLAN.md, section 2
//   the stream           how many colours, their codes, the rows, a check over the pixels' codes (FNV-1a, folded to sixteen bits)
// The coder's whole numbers stay below 2^30, the check's within 32 bits: no JIT is needed, every engine gives the same bytes, and the work can be cut after
// any row. A picture has ONE text: the reader takes no other end than the writer's (endOpen, textSteps).
// The order of a picture's colours follows the codes' colours, so those must never change once a picture has been stored - as with the font pages themselves.
//
// A picture that does not fit is made simpler where the eye loses least (packSteps): a pixel takes the colour of a neighbour when that differs from its own by
// no more than the step's limit (CIELAB) and by no more than the step's share of the contrast that stands around it anyway - a sky, a haze, a plain wall stay as
// they are, a busy pattern loses some of its tones. Pure, no Minecraft imports.
import { CODE_COUNT, codeRgb, lab } from "./palette.js";

export const PICTURE_PREFIX = "P3:", COLOURS_MAX = 512;
/** The sizes a picture may have, by their sign. Append only. @type {Readonly<Record<string, readonly [number, number]>>} */
export const SIZES = Object.freeze({ 1: [240, 180], 2: [160, 120], 3: [120, 90] });
/** The signs before the stream. */
const HEAD = PICTURE_PREFIX.length + 1;
const LIST = 8, HITS = 6 * 64 * 8, FOLLOW = HITS, TREE = FOLLOW + 32, GAPS = TREE + 1024, CONTEXTS = GAPS + 16;
/** How far an answer moves its probability, by how often the question was put before (2048ths). */
const RATE = Int16Array.from({ length: 16 }, (_, n) => Math.floor(20480 / (10 * n + 16)));

// ── the range coder ──
/**
 * The coder of ONE job, writing (input null) or reading `input`: its numbers and its probabilities are this object's own, so any number of pictures may be under
 * way at once and the work can be cut anywhere. step(question, answer): the answer, told or found. gap: the way to the next code of the palette (1 or more), how
 * many bits it has, then those bits. end: closes the stream. whole: the reader stands where that writer ended.
 * @param {Uint8Array | null} input
 */
function createCoder(input) {
    const chance = new Uint16Array(CONTEXTS).fill(16384), asked = new Uint8Array(CONTEXTS), writing = input === null;
    let low = 0, range = 16777215, bytes = input ?? new Uint8Array(4096), at = 0, code = 0;
    function shift() {
        if (low >= 16777216) { let k = at - 1; while (bytes[k] === 255) bytes[k--] = 0; bytes[k]++; low -= 16777216; }
        if (at === bytes.length) { const more = new Uint8Array(2 * at); more.set(bytes); bytes = more; }
        bytes[at++] = low >>> 16; low = (low & 65535) << 8;
    }
    const next = () => { code = (code << 8) | (at < bytes.length ? bytes[at] : 0); at++; };
    function write(/** @type {number} */ ctx, /** @type {boolean} */ bit) {
        const p = chance[ctx], n = asked[ctx], bound = ((range >>> 8) * (p >> 3)) >>> 4;
        if (bit) { range = bound; chance[ctx] = p + (((32768 - p) * RATE[n]) >> 11); } else { low += bound; range -= bound; chance[ctx] = p - ((p * RATE[n]) >> 11); }
        if (n < 15) asked[ctx] = n + 1;
        while (range < 65536) { shift(); range <<= 8; }
        return bit;
    }
    function read(/** @type {number} */ ctx) {
        const p = chance[ctx], n = asked[ctx], bound = ((range >>> 8) * (p >> 3)) >>> 4; let bit = true;
        if (code < bound) { range = bound; chance[ctx] = p + (((32768 - p) * RATE[n]) >> 11); } else { bit = false; code -= bound; range -= bound; chance[ctx] = p - ((p * RATE[n]) >> 11); }
        if (n < 15) asked[ctx] = n + 1;
        while (range < 65536) { next(); range <<= 8; }
        return bit;
    }
    /** `bits` plain bits, no model. */
    function plain(/** @type {number} */ value, /** @type {number} */ bits) {
        let v = 0;
        for (let b = bits - 1; b >= 0; b--) {
            const half = range >>> 1; let bit;
            if (writing) { bit = (value >> b) & 1; if (bit) range = half; else { low += half; range -= half; } while (range < 65536) { shift(); range <<= 8; } }
            else { if (code < half) { bit = 1; range = half; } else { bit = 0; code -= half; range -= half; } while (range < 65536) { next(); range <<= 8; } }
            v = (v << 1) | bit;
        }
        return v;
    }
    const step = writing ? write : /** @type {typeof write} */ (read);
    if (!writing) for (let n = 0; n < 3; n++) next();
    return {
        writing, step, plain,
        gap(/** @type {number} */ d) { let n = 0; while (step(GAPS + Math.min(n, 15), d >> (n + 1) > 0) && n < 13) n++; return (1 << n) | plain(d & ((1 << n) - 1), n); },
        /** The first number of the interval that ends in sixteen zero bits: one byte tells it. */
        end() { low = (low + 65535) & ~65535; shift(); return { data: bytes, length: at }; },
        /** The reader is two bytes ahead of the end, and of the numbers the interval holds the stream's is the first that end() takes. */
        whole: () => at === bytes.length + 2 && code < 65536,
    };
}

// ── the model: which colour a pixel has ──
/** A picture under way, with its own coder. rows: three rows with a margin (two pixels before, one after) that holds `none`, no colour. */
function state(coder, w, h, count) {
    const none = count, W = w + 3, rows = [new Uint16Array(W).fill(none), new Uint16Array(W).fill(none), new Uint16Array(W).fill(none)]; let bits = 0; while ((1 << bits) < count) bits++;
    return { coder, w, h, count, none, rows, list: new Uint16Array((count + 1) * LIST), many: new Uint8Array(count + 1), bits, hist: 0, sum: 2166136261 | 0, row: 0 };
}
/** One row: tells the colours of `line`, or finds them. The questions are the same either way. place: writing, a code's place in the palette; reading, the code at a place. */
function codeRow(P, line, from) {
    const { w, none, list, many, bits, count, place } = P, { step, writing } = P.coder, [cur, up, over] = P.rows; let hist = P.hist, sum = P.sum;
    let WW = none, W = none, NW = none, N = up[2];
    for (let x = 0; x < w; x++) {
        const c = writing ? place[line[from + x]] : -1, NE = up[x + 3], NN = over[x + 2]; let v = -1;
        const like = ((W === N ? 1 : 0) | (N === NW ? 2 : 0) | (W === NW ? 4 : 0) | (N === NE ? 8 : 0) | (W === WW ? 16 : 0) | (N === NN ? 32 : 0)) << 3 | (hist & 7);
        if (W !== none && step(like, c === W)) { v = W; hist <<= 1; }
        else {
            hist = (hist << 1) | 1;
            if (N !== none && N !== W && step(512 + like, c === N)) v = N;
            else if (NW !== none && NW !== W && NW !== N && step(1024 + like, c === NW)) v = NW;
            else if (NE !== none && NE !== W && NE !== N && NE !== NW && step(1536 + like, c === NE)) v = NE;
            else if (WW !== none && WW !== W && WW !== N && WW !== NW && WW !== NE && step(2048 + like, c === WW)) v = WW;
            else if (NN !== none && NN !== W && NN !== N && NN !== NW && NN !== NE && NN !== WW && step(2560 + like, c === NN)) v = NN;
            else {
                const base = N * LIST, m = many[N], size = m >> 1 > 3 ? 3 : m >> 1; let put = 0;
                for (let k = 0; k < m; k++) {
                    const q = list[base + k]; if (q === W || q === N || q === NW || q === NE || q === WW || q === NN) continue;
                    if (step(FOLLOW + put * 4 + size, c === q)) { v = q; break; }
                    put++;
                }
                if (v < 0) { let node = 1; for (let b = bits - 1; b >= 0; b--) node = node * 2 + (step(TREE + node, ((c >> b) & 1) === 1) ? 1 : 0); v = node - (1 << bits); if (v >= count) return false; }
                let k = 0; while (k < m && list[base + k] !== v) k++;   // to the front of this upper colour's list
                if (k === m) { if (m < LIST) many[N] = m + 1; else k = LIST - 1; }
                for (; k > 0; k--) list[base + k] = list[base + k - 1]; list[base] = v;
            }
        }
        cur[x + 2] = v; if (!writing) line[from + x] = place[v]; sum = Math.imul(sum ^ line[from + x], 16777619); WW = W; W = v; NW = N; N = NE;
    }
    P.hist = hist & 255; P.sum = sum; P.rows = [over, cur, up]; P.row++; return true;
}
/** The check as it is stored. (A plain sum times 31 stood here first: it does not see a one-colour picture's code move by 64.) */
const folded = (sum) => (sum ^ (sum >>> 16)) & 65535;
/** Dark to light, by whole numbers. */
function ordered(set) { const y = new Map(set.map((c) => { const [r, g, b] = codeRgb(c); return [c, 299 * r + 587 * g + 114 * b]; })); return set.sort((a, b) => y.get(a) - y.get(b) || a - b); }

// ── text: 13 bits in two characters of 91 (base64: 12) ──
export const SIGNS = "!#$%&()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~";
const VALUE = new Int16Array(128).fill(-1); for (let n = 0; n < 91; n++) VALUE[SIGNS.charCodeAt(n)] = n;
/** How many signs so many bytes take: a last sign alone holds up to six bits. */
const signsOf = (bytes) => { const pairs = Math.floor((bytes * 8) / 13), rest = bytes * 8 - pairs * 13; return 2 * pairs + (rest === 0 ? 0 : rest <= 6 ? 1 : 2); };
/** The text of data[from .. length); parts that begin at a multiple of 13 bytes join to the whole. */
function toText(data, length, from = 0) {
    const out = []; let have = 0, bits = 0;
    for (let n = from; n < length; n++) { have = (have << 8) | data[n]; bits += 8; if (bits >= 13) { bits -= 13; const v = have >> bits; have &= (1 << bits) - 1; out.push(SIGNS[(v / 91) | 0] + SIGNS[v % 91]); } }
    if (bits > 0) { const v = have << (13 - bits); out.push(bits <= 6 ? SIGNS[v >> 7] : SIGNS[(v / 91) | 0] + SIGNS[v % 91]); }
    return out.join("");
}
/** The bytes of a text of signs, `most` signs (an even number) a step; null: it is none, or not as toText writes them (a sign too many, bits left over). @returns {Generator<undefined, Uint8Array | null>} */
function* textSteps(text, most = 3000) {
    const out = new Uint8Array(Math.ceil((text.length * 13) / 16) + 1); let have = 0, bits = 0, n = 0;
    for (let k = 0; k < text.length; k += 2) {
        if (k > 0 && k % most === 0) yield;
        const a = text.charCodeAt(k), p = a < 128 ? VALUE[a] : -1; if (p < 0) return null;
        if (k + 1 < text.length) { const b = text.charCodeAt(k + 1), q = b < 128 ? VALUE[b] : -1; if (q < 0 || p * 91 + q > 8191) return null; have = (have << 13) | (p * 91 + q); bits += 13; } else { if (p > 63) return null; have = (have << 6) | p; bits += 6; }
        while (bits >= 8) { bits -= 8; out[n++] = have >> bits; have &= (1 << bits) - 1; }
    }
    return have === 0 && signsOf(n) === text.length ? out.subarray(0, n) : null;
}

// ── the two ways ──
/** Begins to pack w x h codes of at most COLOURS_MAX colours. colours: each of them once. */
function startPack(codes, w, h, colours) {
    const set = ordered([...colours]), coder = createCoder(null);
    const P = state(coder, w, h, set.length); P.codes = codes; P.place = new Uint16Array(CODE_COUNT); set.forEach((c, n) => { P.place[c] = n; });
    coder.plain(set.length - 1, 9); let last = -1; for (const c of [...set].sort((a, b) => a - b)) { coder.gap(c - last); last = c; } return P;
}
function packRows(P, rows) { for (; rows > 0 && P.row < P.h; rows--) codeRow(P, P.codes, P.row * P.w); return P.row < P.h; }
/** Ends it: P.data[0 .. P.length) are the bytes. @returns {number} how long the text is */
function closePack(P) {
    P.coder.plain(folded(P.sum), 16); const { data, length } = P.coder.end(); P.data = data; P.length = length;
    return HEAD + signsOf(length);
}
/** Begins to read the stream of a w x h picture. null: it is none. @param {Uint8Array} data @returns {any} */
function startOpen(data, w, h) {
    if (data.length < 3) return null;
    const coder = createCoder(data), count = coder.plain(0, 9) + 1, set = []; let last = -1;
    try { for (let n = 0; n < count; n++) { last += coder.gap(0); codeRgb(last); set.push(last); } } catch { return null; }
    const P = state(coder, w, h, count); P.place = Uint16Array.from(ordered(set)); P.codes = new Uint16Array(w * h); P.bad = false; return P;
}
function openRows(P, rows) { for (; rows > 0 && P.row < P.h && !P.bad; rows--) P.bad = !codeRow(P, P.codes, P.row * P.w); return P.row < P.h && !P.bad; }
/** The codes, or null: damaged (a check of sixteen bits), or not the end the writer makes. */
function endOpen(P) { return !P.bad && P.coder.plain(0, 16) === folded(P.sum) && P.coder.whole() ? P.codes : null; }

// ── the ladder ──
/** How much of the contrast around a pixel it may give up; the last steps take more. */
const SHARE = 0.8;
/** The steps: how far a colour may go, which part of the bytes that saves on a patterned picture (mean of the exam's; to begin near the right step), and the
 * share. Past 20 a wider limit alone saves next to nothing (a wood of near leaves: 1 %), a larger share does. */
const FIT = [[3, 0.06, SHARE], [3.5, 0.11, SHARE], [4, 0.15, SHARE], [5, 0.21, SHARE], [6, 0.26, SHARE], [7.5, 0.31, SHARE], [10, 0.38, SHARE], [14, 0.46, SHARE], [20, 0.55, SHARE],
    [20, 0.6, 0.9], [20, 0.7, 1], [1000, 0.8, 1]];
/** The last resort when even that is too long: cells of so many pixels in one colour. 80x60 cells of 512 colours fit whatever the picture is. No film of the
 * fixture needs it, in any process. */
const CELLS = [2, 3];

// CIELAB of the codes, looked up once each
const LAB = new Float64Array(3 * CODE_COUNT), known = new Uint8Array(CODE_COUNT), t = [0, 0, 0];
function know(c) { if (known[c] === 0) { const [r, g, b] = codeRgb(c); lab(r, g, b, t); LAB[3 * c] = t[0]; LAB[3 * c + 1] = t[1]; LAB[3 * c + 2] = t[2]; known[c] = 1; } }
/** Squared distance of two known codes. */
function apart(a, b) { const l = LAB[3 * a] - LAB[3 * b], m = LAB[3 * a + 1] - LAB[3 * b + 1], n = LAB[3 * a + 2] - LAB[3 * b + 2]; return l * l + m * m + n * n; }

/** One row of a simpler picture: out from codes; the row above in `out` is done. */
function settleRow(codes, out, w, h, y, limit, part) {
    const max = limit * limit, share = part * part;
    for (let x = 0, k = y * w; x < w; x++, k++) {
        const c = codes[k], left = x > 0 ? out[k - 1] : -1, up = y > 0 ? out[k - w] : -1; out[k] = c;
        if (left === c || up === c) continue;
        const upLeft = x > 0 && y > 0 ? out[k - w - 1] : -1, upRight = x < w - 1 && y > 0 ? out[k - w + 1] : -1; if (upLeft === c || upRight === c) continue;
        let most = 0, d = 0, best = -1;
        if (x > 0 && codes[k - 1] !== c && (d = apart(codes[k - 1], c)) > most) most = d;
        if (x < w - 1 && codes[k + 1] !== c && (d = apart(codes[k + 1], c)) > most) most = d;
        if (y > 0 && codes[k - w] !== c && (d = apart(codes[k - w], c)) > most) most = d;
        if (y < h - 1 && codes[k + w] !== c && (d = apart(codes[k + w], c)) > most) most = d;
        let near = most * share; if (near > max) near = max;
        if (left >= 0 && (d = apart(left, c)) <= near) { near = d; best = left; }
        if (up >= 0 && (d = apart(up, c)) <= near) { near = d; best = up; }
        if (upLeft >= 0 && (d = apart(upLeft, c)) <= near) { near = d; best = upLeft; }
        if (upRight >= 0 && (d = apart(upRight, c)) <= near) { near = d; best = upRight; }
        if (best >= 0) out[k] = best;
    }
}

/** The cells whose first row is y: each in the one of its own colours that lies nearest to its mean, so no colour is added. */
function cellRow(codes, out, w, h, y, n) {
    const y1 = Math.min(h, y + n);
    for (let x = 0; x < w; x += n) {
        const x1 = Math.min(w, x + n), m = (x1 - x) * (y1 - y); let l = 0, a = 0, b = 0, near = Infinity, best = 0;
        for (let j = y; j < y1; j++) for (let i = x; i < x1; i++) { const c = 3 * codes[j * w + i]; l += LAB[c]; a += LAB[c + 1]; b += LAB[c + 2]; }
        l /= m; a /= m; b /= m;
        for (let j = y; j < y1; j++) for (let i = x; i < x1; i++) { const c = codes[j * w + i], d = (LAB[3 * c] - l) ** 2 + (LAB[3 * c + 1] - a) ** 2 + (LAB[3 * c + 2] - b) ** 2; if (d < near) { near = d; best = c; } }
        for (let j = y; j < y1; j++) for (let i = x; i < x1; i++) out[j * w + i] = best;
    }
}

const COUNT_ROWS = 6, RARE = 3, PACK_PIXELS = 480, SETTLE_ROWS = 2, TEXT_BYTES = 13 * 120;
/** Begins to store w x h codes in at most `max` bytes. */
function startStore(codes, w, h, max) { return { head: headOf(w, h), w, h, max, codes, own: null, seen: null, count: new Uint16Array(CODE_COUNT), set: [], left: [], y: 0, does: "count", rare: null, to: null, step: 0, full: 0, text: "", colours: 0, pack: null }; }
/** One small piece of the work. @returns {boolean} whether there is more */
function stepStore(J) {
    const { w, h, codes } = J;
    if (J.does === "count") {
        const { count, set } = J, end = Math.min(codes.length, (J.y + COUNT_ROWS) * w); for (let k = J.y * w; k < end; k++) { const c = codes[k]; if (count[c]++ === 0) { set.push(c); know(c); } }
        if ((J.y += COUNT_ROWS) < h) return true;
        J.colours = set.length; J.own = J.seen = codes; if (set.length <= COLOURS_MAX) { J.does = "begin"; return true; }
        set.sort((a, b) => count[b] - count[a] || a - b); J.rare = set.slice(COLOURS_MAX); J.set = set.slice(0, COLOURS_MAX); J.to = new Uint16Array(CODE_COUNT); for (const c of J.set) J.to[c] = c; J.y = 0; J.does = "rare"; return true;
    }
    if (J.does === "rare") {   // the rarest colours beyond the palette's room become their nearest kept neighbour
        for (let n = 0; n < RARE && J.y < J.rare.length; n++) { const c = J.rare[J.y++]; let near = Infinity, at = 0; for (const k of J.set) { const d = apart(c, k); if (d < near) { near = d; at = k; } } J.to[c] = at; }
        if (J.y === J.rare.length) { J.own = new Uint16Array(codes.length); J.y = 0; J.does = "recolour"; } return true;
    }
    if (J.does === "recolour") {
        const end = Math.min(codes.length, (J.y + COUNT_ROWS) * w); for (let k = J.y * w; k < end; k++) J.own[k] = J.to[codes[k]];
        if ((J.y += COUNT_ROWS) >= h) { J.seen = J.own; J.does = "begin"; } return true;
    }
    if (J.does === "begin") { J.pack = startPack(J.seen, w, h, J.step === 0 ? J.set : J.left); J.does = "pack"; return true; }
    if (J.does === "pack") { if (!packRows(J.pack, Math.max(1, (PACK_PIXELS / w) | 0))) J.does = "end"; return true; }
    if (J.does === "end") {
        const length = closePack(J.pack); if (J.step === 0) J.full = length;
        if (length <= J.max || J.step === FIT.length + CELLS.length) { J.text = J.head; J.y = 0; J.does = "text"; return true; }
        J.pack = null; const need = 1 - J.max / J.full; if (J.step === 0) while (J.step < FIT.length - 1 && FIT[J.step][1] < need) J.step++;   // the first try: the step that saves enough as a rule
        J.step++; J.seen = new Uint16Array(codes.length); J.left = []; J.count.fill(0); J.y = 0; J.does = "settle"; return true;
    }
    if (J.does === "text") { const end = Math.min(J.pack.length, J.y + TEXT_BYTES); J.text += toText(J.pack.data, end, J.y); J.y = end; if (end < J.pack.length) return true; J.pack = null; return false; }
    const from = J.y;
    if (J.step > FIT.length) { const n = CELLS[J.step - FIT.length - 1]; cellRow(J.own, J.seen, w, h, J.y, n); J.y = Math.min(h, J.y + n); }
    else for (let n = 0; n < SETTLE_ROWS && J.y < h; n++) settleRow(J.own, J.seen, w, h, J.y++, FIT[J.step - 1][0], FIT[J.step - 1][2]);
    for (let k = from * w; k < J.y * w; k++) { const c = J.seen[k]; if (J.count[c]++ === 0) J.left.push(c); }   // the colours that are left, for the next packing
    if (J.y === h) J.does = "begin"; return true;
}

// ── what others call ──
/** The signs before the stream. Throws for a size that has none. */
function headOf(/** @type {number} */ w, /** @type {number} */ h) {
    for (const [z, s] of Object.entries(SIZES)) if (s[0] === w && s[1] === h) return PICTURE_PREFIX + z;
    throw new RangeError("P3: " + w + "x" + h);
}
/**
 * A finished picture as text, in small steps.
 * @param {Uint16Array} codes w x h @param {number} w @param {number} h @param {number} room the bytes the text may take (every sign is one)
 * @returns {Generator<undefined, { pic: string, step: number, colours: number }>} step: how much simpler it was made (0: not at all; FIT, then CELLS) - after
 *   the last one the text is what it is, longer than a room no real caption leaves -; colours: how many the picture had
 */
export function* packSteps(codes, w, h, room) {
    const J = startStore(codes, w, h, room); while (stepStore(J)) yield;
    return { pic: J.text, step: J.step, colours: J.colours };
}
/** Rows of a stored picture a step reads. */
const OPEN_ROWS = 2;
/** A stored picture, in small steps. null: damaged (a foreign sign, no such size, a code without a glyph, a check that differs, another end than the
 * writer's). Never throws.
 * @param {any} pic @returns {Generator<undefined, { codes: Uint16Array, w: number, h: number } | null>} */
export function* openPictureSteps(pic) {
    if (typeof pic !== "string" || !pic.startsWith(PICTURE_PREFIX) || !Object.hasOwn(SIZES, pic.charAt(HEAD - 1))) return null;
    const [w, h] = SIZES[pic.charAt(HEAD - 1)], data = yield* textSteps(pic.slice(HEAD)); if (data === null) return null;
    const O = startOpen(data, w, h); if (O === null) return null;
    while (openRows(O, OPEN_ROWS)) yield;
    const codes = endOpen(O); return codes === null ? null : { codes, w, h };
}
