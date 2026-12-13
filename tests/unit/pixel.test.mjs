// src/behavior_pack/scripts/core/pixel.js — run: node --test tests/unit/pixel.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FIELDS, FIELD_NAMES, PIXEL_VERSION, SKY_WORD, DEPTH_MAX,
    KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY,
    HEAT_NONE, HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_BODY, HEAT_LIGHT, HEAT_HOT, HEAT_RESERVED,
    FACE_UP, FACE_NS, FACE_EW, FACE_DOWN,
    FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE,
    packPixel, unpackPixel, canonicalWord, hazeWord,
    kindOf, albedoOf, lightOf, skyLightOf, heatOf, faceOf, depthOf, flagsOf, hasFlag,
    depthCode, depthDistance, faceFromDirection, faceFromNormal,
} from "../../src/behavior_pack/scripts/core/pixel.js";

/** Deterministic PRNG (mulberry32). */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const maxOf = (name) => (1 << FIELDS[name].bits) - 1;
const zeroFields = (kind) => ({ kind, albedo: 0, L: 0, S: 0, heat: 0, face: 0, depth: 0, flags: 0 });
const OTHER = FIELD_NAMES.filter((n) => n !== "kind");

test("the v1 layout is frozen exactly as the spec table (§6) and covers all 32 bits once", () => {
    assert.equal(PIXEL_VERSION, 1);
    assert.deepEqual(
        Object.fromEntries(FIELD_NAMES.map((n) => [n, [FIELDS[n].shift + FIELDS[n].bits - 1, FIELDS[n].shift]])),
        { kind: [31, 30], albedo: [29, 22], L: [21, 18], S: [17, 14], heat: [13, 11], face: [10, 9], depth: [8, 4], flags: [3, 0] },
    );
    let all = 0;
    for (const n of FIELD_NAMES) {
        const mask = (maxOf(n) << FIELDS[n].shift) >>> 0;
        assert.equal((all & mask) >>> 0, 0, `${n} overlaps another field`);
        all = (all | mask) >>> 0;
    }
    assert.equal(all, 0xffffffff);
    assert.ok(Object.isFrozen(FIELDS) && FIELD_NAMES.every((n) => Object.isFrozen(FIELDS[n])));
    assert.throws(() => { FIELDS.kind.shift = 0; }, TypeError);
});

test("enumerations match the spec: kinds, heat classes, faces, flag bits", () => {
    assert.deepEqual([KIND_SKY, KIND_HAZE, KIND_BLOCK, KIND_ENTITY], [0, 1, 2, 3]);
    assert.deepEqual([HEAT_NONE, HEAT_COLD, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_BODY, HEAT_LIGHT, HEAT_HOT, HEAT_RESERVED], [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual([FACE_UP, FACE_NS, FACE_EW, FACE_DOWN], [0, 1, 2, 3]);
    assert.deepEqual([FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE], [1 << 0, 1 << 1, 1 << 2, 1 << 3]);
    assert.equal(SKY_WORD, 0);
    assert.equal(DEPTH_MAX, 31);
});

test("field boundaries: each field at 0 and at its maximum lands in its own bits only (block and entity words)", () => {
    for (const kind of [KIND_BLOCK, KIND_ENTITY]) {
        const base = (kind << 30) >>> 0;
        assert.equal(packPixel(zeroFields(kind)), base);
        assert.deepEqual(unpackPixel(base), zeroFields(kind));
        for (const n of OTHER) {
            const max = maxOf(n);
            // the field alone at its maximum
            const alone = packPixel({ ...zeroFields(kind), [n]: max });
            assert.equal(alone, (base | (max << FIELDS[n].shift)) >>> 0, `${n} max alone`);
            assert.deepEqual(unpackPixel(alone), { ...zeroFields(kind), [n]: max }, `${n} max alone unpacks`);
            // every other field at its maximum, this one at 0 and at 1: no bleed in either direction
            const others = Object.fromEntries(OTHER.map((m) => [m, m === n ? 0 : maxOf(m)]));
            const w0 = packPixel({ kind, ...others });
            assert.equal(unpackPixel(w0)[n], 0, `${n} stays 0 with all others at max`);
            assert.deepEqual(unpackPixel(w0), { kind, ...others });
            const w1 = packPixel({ kind, ...others, [n]: 1 });
            assert.equal(unpackPixel(w1)[n], 1);
            assert.equal((w1 - w0) >>> 0, (1 << FIELDS[n].shift) >>> 0, `${n} = 1 adds exactly its lowest bit`);
        }
    }
    const allMax = Object.fromEntries(FIELD_NAMES.map((n) => [n, maxOf(n)]));
    assert.equal(packPixel(allMax), 0xffffffff);
    assert.deepEqual(unpackPixel(0xffffffff), allMax);
});

test("words are unsigned: entity words sit at or above 2^31 and are never negative", () => {
    const w = packPixel({ kind: KIND_ENTITY, albedo: 200, L: 7, S: 3 });
    assert.ok(w >= 2 ** 31 && w <= 0xffffffff && Number.isInteger(w));
    assert.equal(kindOf(w), KIND_ENTITY);
    assert.equal(packPixel({ kind: KIND_BLOCK }), 2 ** 31);
});

test("every field rejects values outside its bit width, fractions, NaN and non-numbers", () => {
    for (const n of FIELD_NAMES) {
        const kind = n === "kind" ? undefined : KIND_BLOCK;
        for (const bad of [-1, maxOf(n) + 1, 0.5, NaN, Infinity, "1", null, true]) {
            assert.throws(() => packPixel({ kind, [n]: bad }), RangeError, `${n} = ${String(bad)}`);
        }
        assert.doesNotThrow(() => packPixel({ kind: kind ?? KIND_BLOCK, [n]: maxOf(n) }));
    }
    assert.throws(() => packPixel({}), RangeError, "kind is required");
    assert.throws(() => hazeWord(32), RangeError);
    assert.throws(() => depthDistance(-1), RangeError);
});

test("omitted fields default to 0", () => {
    assert.equal(packPixel({ kind: KIND_BLOCK, albedo: 5 }), packPixel({ ...zeroFields(KIND_BLOCK), albedo: 5 }));
});

test("sky words use kind only; haze words use kind + depth (other fields cleared)", () => {
    const busy = { albedo: 255, L: 15, S: 15, heat: 6, face: 3, depth: 17, flags: 15 };
    assert.equal(packPixel({ kind: KIND_SKY, ...busy }), SKY_WORD);
    assert.equal(packPixel({ kind: KIND_SKY }), 0);
    const haze = packPixel({ kind: KIND_HAZE, ...busy });
    assert.equal(haze, hazeWord(17));
    assert.deepEqual(unpackPixel(haze), { ...zeroFields(KIND_HAZE), depth: 17 });
    assert.equal(hazeWord(0), 1 << 30);
    assert.equal(hazeWord(31), ((1 << 30) | (31 << 4)) >>> 0);
    // range checks still apply to the ignored fields: a bad value is a bug even where it isn't stored
    assert.throws(() => packPixel({ kind: KIND_SKY, L: 16 }), RangeError);
});

test("canonicalWord clears what sky and haze don't use and leaves blocks and entities alone", () => {
    assert.equal(canonicalWord(0x3fffffff), SKY_WORD);
    assert.equal(canonicalWord(0x7fffffff), hazeWord(31));
    assert.equal(canonicalWord(((1 << 30) | (5 << 4) | 0x9)) >>> 0, hazeWord(5));
    const r = rng(7);
    for (let i = 0; i < 2000; i++) {
        const w = (Math.floor(r() * 2 ** 30) | ((2 + (i & 1)) << 30)) >>> 0;
        assert.equal(canonicalWord(w), w);
        const sky = Math.floor(r() * 2 ** 30);
        assert.equal(canonicalWord(sky), 0);
        assert.equal(canonicalWord(canonicalWord(w)), canonicalWord(w), "idempotent");
    }
});

test("round trips: random fields → word → fields, and random block/entity words → fields → word", () => {
    const r = rng(42);
    for (let i = 0; i < 20000; i++) {
        const f = { kind: 2 + (i & 1) };
        for (const n of OTHER) f[n] = Math.floor(r() * (maxOf(n) + 1));
        const w = packPixel(f);
        assert.deepEqual(unpackPixel(w), f);
        const raw = (Math.floor(r() * 2 ** 30) | ((2 + (i & 1)) << 30)) >>> 0;
        assert.equal(packPixel(unpackPixel(raw)), raw);
    }
});

test("field getters agree with unpackPixel on arbitrary words", () => {
    const r = rng(3);
    for (let i = 0; i < 5000; i++) {
        const w = Math.floor(r() * 2 ** 32);
        const u = unpackPixel(w);
        assert.deepEqual([kindOf(w), albedoOf(w), lightOf(w), skyLightOf(w), heatOf(w), faceOf(w), depthOf(w), flagsOf(w)],
            [u.kind, u.albedo, u.L, u.S, u.heat, u.face, u.depth, u.flags]);
        for (const fl of [FLAG_WATER, FLAG_GLASS, FLAG_EMISSIVE, FLAG_FOLIAGE]) assert.equal(hasFlag(w, fl), (u.flags & fl) !== 0);
    }
    const w = packPixel({ kind: KIND_BLOCK, flags: FLAG_FOLIAGE | FLAG_WATER });
    assert.ok(hasFlag(w, FLAG_FOLIAGE) && hasFlag(w, FLAG_WATER) && !hasFlag(w, FLAG_GLASS) && !hasFlag(w, FLAG_EMISSIVE));
});

test("depth code: dc = min(31, round(4.5·log2(1+d))), monotonic, capped; degenerate inputs", () => {
    assert.equal(depthCode(0), 0);
    assert.equal(depthCode(1), Math.round(4.5)); // 4.5 rounds half up to 5
    assert.equal(depthCode(1), 5);
    assert.equal(depthCode(3), 9); // 4.5·2
    assert.equal(depthCode(7), 14); // 13.5 → 14
    assert.equal(depthCode(15), 18);
    assert.equal(depthCode(63), 27);
    assert.equal(depthCode(96), 30, "the full 96-block reach is still below the cap");
    assert.equal(depthCode(200), 31);
    assert.equal(depthCode(1e9), 31);
    assert.equal(depthCode(Infinity), 31);
    for (const d of [-1, -0.001, NaN, -Infinity]) assert.equal(depthCode(d), 0, String(d));
    let prev = 0;
    for (let d = 0; d <= 256; d += 0.125) {
        const dc = depthCode(d);
        assert.ok(Number.isInteger(dc) && dc >= prev && dc <= DEPTH_MAX, `d=${d}`);
        assert.equal(dc, Math.min(31, Math.round(4.5 * Math.log2(1 + d))));
        prev = dc;
    }
});

test("depthDistance inverts depthCode at every code, and lies inside the code's bucket", () => {
    assert.equal(depthDistance(0), 0);
    for (let dc = 0; dc <= DEPTH_MAX; dc++) {
        const d = depthDistance(dc);
        assert.equal(depthCode(d), dc, `dc=${dc}`);
        if (dc > 0) assert.ok(d > depthDistance(dc - 1));
    }
    // a word stores the code: a haze word at the 96-block reach decodes to a distance within that code's bucket
    const w = hazeWord(depthCode(96));
    assert.equal(depthCode(depthDistance(depthOf(w))), 30);
});

test("faces from engine Direction names and from box normals", () => {
    assert.deepEqual(["Up", "Down", "North", "South", "East", "West"].map(faceFromDirection),
        [FACE_UP, FACE_DOWN, FACE_NS, FACE_NS, FACE_EW, FACE_EW]);
    for (const bad of ["up", "", "toString", "__proto__", undefined]) assert.throws(() => faceFromDirection(bad), RangeError);
    assert.equal(faceFromNormal(0, 1, 0), FACE_UP);
    assert.equal(faceFromNormal(0, -1, 0), FACE_DOWN);
    assert.equal(faceFromNormal(1, 0, 0), FACE_EW);
    assert.equal(faceFromNormal(-1, 0, 0), FACE_EW);
    assert.equal(faceFromNormal(0, 0, 1), FACE_NS);
    assert.equal(faceFromNormal(0, 0, -1), FACE_NS);
    assert.equal(faceFromNormal(0.6, -0.8, 0), FACE_DOWN);
    assert.equal(faceFromNormal(0.5, 0.5, 0.2), FACE_UP, "ties go to y");
    assert.equal(faceFromNormal(0.5, 0.1, 0.5), FACE_EW, "then x");
});
