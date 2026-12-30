// Raw pixel word v1 — pure (no Minecraft imports), FROZEN (spec §6). Tests: tests/unit/pixel.test.mjs.
//
// One unsigned 32-bit word per captured pixel; the W1 payload stores the words big-endian (core/codec.js).
//   bits 31–30 kind    0 sky, 1 haze, 2 block, 3 entity
//        29–22 albedo  index into ALBEDO_V1
//        21–18 L       getLightLevel: total light = max(block light, sky light), raw 0–15 (F21)
//        17–14 S       getSkyLightLevel, raw 0–15
//        13–11 heat    0 none, 1 cold, 2 ambient, 3 organic, 4 body, 5 light source, 6 hot, 7 reserved
//        10–9  face    0 up, 1 N/S, 2 E/W, 3 down
//         8–4  depth   dc = min(31, round(4.5·log2(1+d)))
//         3–0  flags   bit 3 foliage, 2 emissive, 1 seen through glass, 0 water path
// Sky words use kind only; haze words use kind + depth: packPixel() zeroes every other field for them.
// Every shipped word needs a reader forever: never change a shift or a width — a new layout is a new version.

export const PIXEL_VERSION = 1;

export const KIND_SKY = 0;
export const KIND_HAZE = 1;
export const KIND_BLOCK = 2;
export const KIND_ENTITY = 3;

export const HEAT_NONE = 0;
export const HEAT_COLD = 1;
export const HEAT_AMBIENT = 2;
export const HEAT_ORGANIC = 3;
export const HEAT_BODY = 4;
export const HEAT_LIGHT = 5;
export const HEAT_HOT = 6;
/** Reserved by the layout: the bits can hold it, nothing produces it. */
export const HEAT_RESERVED = 7;

export const FACE_UP = 0;
export const FACE_NS = 1;
export const FACE_EW = 2;
export const FACE_DOWN = 3;

export const FLAG_WATER = 1;
export const FLAG_GLASS = 2;
export const FLAG_EMISSIVE = 4;
export const FLAG_FOLIAGE = 8;

export const DEPTH_MAX = 31;
/** dc = round(DEPTH_SCALE·log2(1+d)) */
export const DEPTH_SCALE = 4.5;

/** The word: a sky pixel (kind 0, every other field 0). */
export const SKY_WORD = 0;

/**
 * @typedef {{ shift: number, bits: number }} FieldSpec
 * @typedef {"kind" | "albedo" | "L" | "S" | "heat" | "face" | "depth" | "flags"} FieldName
 * @typedef {{ kind: number, albedo: number, L: number, S: number, heat: number, face: number, depth: number,
 *             flags: number }} PixelFields
 * @typedef {{ kind: number, albedo?: number, L?: number, S?: number, heat?: number, face?: number, depth?: number,
 *             flags?: number }} PixelInput
 */

/** @type {Readonly<Record<FieldName, Readonly<FieldSpec>>>} */
export const FIELDS = Object.freeze({
    kind: Object.freeze({ shift: 30, bits: 2 }),
    albedo: Object.freeze({ shift: 22, bits: 8 }),
    L: Object.freeze({ shift: 18, bits: 4 }),
    S: Object.freeze({ shift: 14, bits: 4 }),
    heat: Object.freeze({ shift: 11, bits: 3 }),
    face: Object.freeze({ shift: 9, bits: 2 }),
    depth: Object.freeze({ shift: 4, bits: 5 }),
    flags: Object.freeze({ shift: 0, bits: 4 }),
});

/** @type {readonly FieldName[]} high bits first */
export const FIELD_NAMES = Object.freeze(/** @type {FieldName[]} */ (["kind", "albedo", "L", "S", "heat", "face", "depth", "flags"]));

/**
 * @param {unknown} v
 * @param {FieldName} name
 * @returns {number}
 */
function fieldValue(v, name) {
    const max = (1 << FIELDS[name].bits) - 1;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) {
        throw new RangeError(`pixel field ${name} = ${String(v)}: expected an integer 0–${max}`);
    }
    return v;
}

/**
 * Packs the fields into a word (an unsigned 32-bit integer). Throws RangeError on a value outside its field.
 * kind is required; omitted fields are 0. Sky keeps only kind, haze only kind + depth.
 * @param {PixelInput} p
 * @returns {number}
 */
export function packPixel(p) {
    const kind = fieldValue(p.kind, "kind");
    const albedo = fieldValue(p.albedo === undefined ? 0 : p.albedo, "albedo");
    const L = fieldValue(p.L === undefined ? 0 : p.L, "L");
    const S = fieldValue(p.S === undefined ? 0 : p.S, "S");
    const heat = fieldValue(p.heat === undefined ? 0 : p.heat, "heat");
    const face = fieldValue(p.face === undefined ? 0 : p.face, "face");
    const depth = fieldValue(p.depth === undefined ? 0 : p.depth, "depth");
    const flags = fieldValue(p.flags === undefined ? 0 : p.flags, "flags");
    if (kind === KIND_SKY) return SKY_WORD;
    if (kind === KIND_HAZE) return hazeWord(depth);
    return ((kind << 30) | (albedo << 22) | (L << 18) | (S << 14) | (heat << 11) | (face << 9) | (depth << 4) | flags) >>> 0;
}

/**
 * Every field of a word, read as stored (no normalisation).
 * @param {number} w
 * @returns {PixelFields}
 */
export function unpackPixel(w) {
    return {
        kind: kindOf(w),
        albedo: albedoOf(w),
        L: lightOf(w),
        S: skyLightOf(w),
        heat: heatOf(w),
        face: faceOf(w),
        depth: depthOf(w),
        flags: flagsOf(w),
    };
}

/** @param {number} w @returns {number} */
export const kindOf = (w) => w >>> 30;
/** @param {number} w @returns {number} */
export const albedoOf = (w) => (w >>> 22) & 0xff;
/** @param {number} w @returns {number} L, total light 0–15 */
export const lightOf = (w) => (w >>> 18) & 0xf;
/** @param {number} w @returns {number} S, sky light 0–15 */
export const skyLightOf = (w) => (w >>> 14) & 0xf;
/** @param {number} w @returns {number} */
export const heatOf = (w) => (w >>> 11) & 0x7;
/** @param {number} w @returns {number} */
export const faceOf = (w) => (w >>> 9) & 0x3;
/** @param {number} w @returns {number} the depth code dc */
export const depthOf = (w) => (w >>> 4) & 0x1f;
/** @param {number} w @returns {number} */
export const flagsOf = (w) => w & 0xf;
/** @param {number} w @param {number} flag one of FLAG_* @returns {boolean} */
export const hasFlag = (w, flag) => (w & flag) !== 0;

/**
 * A haze word: kind 1 + the depth code.
 * @param {number} dc depth code 0–31 (depthCode(distance))
 * @returns {number}
 */
export function hazeWord(dc) {
    return ((KIND_HAZE << 30) | (fieldValue(dc, "depth") << 4)) >>> 0;
}

/**
 * The word with the fields its kind doesn't use cleared (sky → 0, haze → kind + depth); blocks and entities as is.
 * @param {number} w
 * @returns {number}
 */
export function canonicalWord(w) {
    const kind = kindOf(w);
    if (kind === KIND_SKY) return SKY_WORD;
    if (kind === KIND_HAZE) return hazeWord(depthOf(w));
    return w >>> 0;
}

/**
 * Depth code of a distance in blocks: min(31, round(4.5·log2(1+d))). d ≤ 0 or NaN → 0; +Infinity → 31.
 * @param {number} d
 * @returns {number}
 */
export function depthCode(d) {
    if (!(d > 0)) return 0;
    return Math.min(DEPTH_MAX, Math.round(DEPTH_SCALE * Math.log2(1 + d)));
}

/**
 * The distance a depth code stands for (the inverse of depthCode at the code's centre): 2^(dc/4.5) − 1.
 * @param {number} dc 0–31
 * @returns {number}
 */
export function depthDistance(dc) {
    return Math.pow(2, fieldValue(dc, "depth") / DEPTH_SCALE) - 1;
}

/** @type {Readonly<Record<string, number>>} */
const FACE_BY_DIRECTION = Object.freeze({ Up: FACE_UP, Down: FACE_DOWN, North: FACE_NS, South: FACE_NS, East: FACE_EW, West: FACE_EW });

/**
 * Face code of a hit face named like the engine's Direction values ("Up", "Down", "North", "South", "East", "West").
 * @param {string} dir
 * @returns {number}
 */
export function faceFromDirection(dir) {
    if (!Object.prototype.hasOwnProperty.call(FACE_BY_DIRECTION, dir)) throw new RangeError(`unknown face direction ${String(dir)}`);
    return FACE_BY_DIRECTION[dir];
}

/**
 * Face code of an outward face normal by its dominant axis (entity box hits). Ties go to y, then x.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {number}
 */
export function faceFromNormal(x, y, z) {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    if (ay >= ax && ay >= az) return y < 0 ? FACE_DOWN : FACE_UP;
    return ax >= az ? FACE_EW : FACE_NS;
}
