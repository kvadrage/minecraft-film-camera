// core/photo/picture_text.js (0.3's stored picture, "P3:") and core/photo/palette.js (its colours): the writer's ladder on the hardest pictures there are,
// jobs that take turns, the codes no picture may hold. The texts themselves are held by photo_golden.test.mjs, damage by photo_damage.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { run, fnv, pictureOf, SIZES } from "./photo_golden.mjs";
import { packSteps, openPictureSteps, COLOURS_MAX, PICTURE_PREFIX, SIGNS } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { CODE_COUNT, EXTRA_COUNT, codeOf, codeRgb, extraCode, greenCodeOf, lab, toneBeside } from "../../src/behavior_pack/scripts/core/photo/palette.js";
import { P3_TEXTS, F1_FILMS, fnv as fnvE2E } from "../e2e/scripts/e2e_photo_texts.js";
import { tcChar } from "../../src/behavior_pack/scripts/core/glyphs.js";
import { P3_ROOM, utf8Bytes } from "../../src/behavior_pack/scripts/core/codec.js";
import { snapshotSnap } from "../../src/behavior_pack/scripts/core/darkroom.js";

const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const FILMS = Object.fromEntries(FIXTURE.films.map((/** @type {any} */ f) => [f.view, f]));
/** Has the code a glyph? As the viewers' own table says. */
const GLYPHS = Array.from({ length: 65536 }, (_, c) => { try { return tcChar(c).length === 1; } catch { return false; } }), isCode = (/** @type {number} */ c) => GLYPHS[c] === true;
/** Room a snapshot with long Cyrillic names leaves, and one with short names. */
const ROOMS = [10200, 11400];
/** mulberry32 */
function rng(/** @type {number} */ seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The picture's own pixels in disorder: its colours, and nothing a neighbour could tell. */
function shuffled(/** @type {Uint16Array} */ codes, /** @type {number} */ seed) {
    const out = codes.slice(), r = rng(seed);
    for (let i = out.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)), c = out[i]; out[i] = out[k]; out[k] = c; }
    return out;
}

test("picture text: whatever the picture, the ladder ends inside the room, and what it wrote opens to a picture of that size with codes that have a glyph", () => {
    const seen = new Set();
    for (const view of ["d", "n", "forest", "rain", "torches"]) for (const [s, size] of SIZES.entries()) {
        const p = pictureOf(FILMS[view], size);
        for (const [k, codes] of [p.codes, shuffled(p.codes, 1 + s)].entries()) for (const room of ROOMS) {
            const q = run(packSteps(codes, p.w, p.h, room)), what = `${view} ${size.join("x")}${k ? " in disorder" : ""}, room ${room}`;
            assert.ok(q.pic.length <= room, `${what}: ${q.pic.length}`); assert.ok(q.pic.startsWith(PICTURE_PREFIX + (s + 1)), what); assert.equal(q.colours, new Set(codes).size, what);
            const o = run(openPictureSteps(q.pic)); assert.ok(o, what); assert.deepEqual([o.w, o.h], size, what); assert.ok(o.codes.every(isCode), what); assert.ok(new Set(o.codes).size <= COLOURS_MAX, what);
            if (q.step === 0 && q.colours <= COLOURS_MAX) assert.deepEqual(o.codes, codes, `${what}: exact`); else assert.notDeepEqual(o.codes, codes, `${what}: said to be simpler`);
            seen.add(q.step);
        }
    }
    assert.ok(seen.has(0) && seen.size >= 4, `the ladder's steps taken: ${[...seen].sort((a, b) => a - b).join()}`);
});

test("picture text: no film's picture is cut into cells, in no process, with the room real names leave it", () => {
    // a snapshot's record with long names; "a" (grass and dirt all over) is the hardest: 20.9 KB as drawn
    const who = { by: "Photographer12", byId: "-4294967291" }, by = { by: "Developer1234", byId: "-4294967290" }, last = /** @type {string[]} */ ([]);
    for (const f of FIXTURE.films) for (const process of /** @type {const} */ (["color", "bw", "night", "ir"])) {
        const room = P3_ROOM - utf8Bytes(JSON.stringify(snapshotSnap(/** @type {any} */ ({ process, roll: "k3f9x2ab7c", i: 11, header: { ...f.h, ...who }, ...by, day: 125 }))));
        const p = pictureOf(f, SIZES[0], process), q = run(packSteps(p.codes, p.w, p.h, room)), o = /** @type {any} */ (run(openPictureSteps(q.pic))).codes;
        assert.ok(q.pic.length <= room, `${f.view} ${process}: ${q.pic.length} of ${room}`); if (q.step > 8) last.push(`${f.view} ${process}`);
        // cells: every 2x2 of one colour
        let whole = 0; for (let y = 0; y < p.h; y += 2) for (let x = 0; x < p.w; x += 2) { const k = y * p.w + x; if (o[k] === o[k + 1] && o[k] === o[k + p.w] && o[k] === o[k + p.w + 1]) whole++; }
        if (q.step > 0) assert.ok(whole < (p.w * p.h) / 4, `${f.view} ${process}: step ${q.step} is cells`);
    }
    assert.deepEqual(last, [], "none needs the ladder's last steps");
});

test("picture text: noise of every code there is, at every size, fits too", () => {
    const r = rng(9), list = []; for (let c = 0; c < CODE_COUNT; c++) if (isCode(c)) list.push(c);
    for (const [w, h] of SIZES) {
        const q = run(packSteps(Uint16Array.from({ length: w * h }, () => list[Math.floor(r() * list.length)]), w, h, ROOMS[0]));
        assert.ok(q.pic.length <= ROOMS[0], `${w}x${h}: ${q.pic.length}`); assert.ok(run(openPictureSteps(q.pic)), `${w}x${h}`);
    }
});

test("picture text: a text that fills its room to the sign is left as drawn; one sign less room and it is made simpler, and fits", () => {
    for (const t of FIXTURE.texts.slice(0, 3)) {
        const p = /** @type {any} */ (run(openPictureSteps(t.pic)));
        assert.deepEqual(run(packSteps(p.codes, p.w, p.h, t.pic.length)), { pic: t.pic, step: 0, colours: t.colours }, t.name);
        const q = run(packSteps(p.codes, p.w, p.h, t.pic.length - 1)); assert.ok(q.step > 0 && q.pic.length < t.pic.length, `${t.name}: step ${q.step}, ${q.pic.length} signs`);
    }
});

test("picture text: jobs that take turns give what each gives alone, packing and opening alike", () => {
    // the darkroom packs one player's picture while the viewers open another's, a few steps of each a tick
    const pics = ["c", "d", "n", "street"].map((view, i) => pictureOf(FILMS[view], SIZES[i % 3])), texts = FIXTURE.texts.map((/** @type {any} */ t) => t.pic);
    const make = () => [...pics.map((p) => packSteps(p.codes, p.w, p.h, 6000)), ...texts.map((/** @type {string} */ t) => openPictureSteps(t))], brief = (/** @type {any} */ v) => (v.pic === undefined ? [v.w, v.h, fnv(v.codes)] : v);
    const alone = make().map((g) => brief(run(/** @type {any} */ (g)))), r = rng(3), jobs = make().map((g, i) => ({ g, i })), out = /** @type {any[]} */ ([]);
    while (jobs.length) { const j = Math.floor(r() * jobs.length); for (let n = 1 + Math.floor(r() * 4); n > 0; n--) { const q = jobs[j].g.next(); if (q.done) { out[jobs[j].i] = brief(q.value); jobs.splice(j, 1); break; } } }
    assert.deepEqual(out, alone);
    // one given up half way (its viewer was closed) leaves nothing behind
    const left = openPictureSteps(texts[0]); for (let n = 0; n < 40; n++) left.next(); left.return(null);
    assert.deepEqual(brief(run(openPictureSteps(texts[0]))), alone[pics.length]);
});

test("picture text: a text says its own size: the same signs under another size sign are no picture", () => {
    for (const t of FIXTURE.texts) for (const z of ["1", "2", "3"]) if (z !== t.pic[3]) assert.equal(run(openPictureSteps(PICTURE_PREFIX + z + t.pic.slice(4))), null, `${t.name} as ${z}`);
    for (const z of SIGNS) if (!"123".includes(z)) assert.equal(run(openPictureSteps(PICTURE_PREFIX + z + FIXTURE.texts[0].pic.slice(4))), null, z);
    for (const [w, h] of [[80, 60], [180, 240], [240, 120], [0, 0]]) assert.throws(() => run(packSteps(new Uint16Array(w * h), w, h, 11400)), RangeError, `${w}x${h}`);
});

test("palette: codes 4864-5119 (page F5, 0.1's own pictures) are never given and are no colour; every other code below 5,888 has one", () => {
    for (let c = 0; c < CODE_COUNT; c++) {
        const f5 = c >= 4864 && c < 5120; assert.equal(isCode(c), !f5, String(c));
        if (f5) assert.throws(() => codeRgb(c), RangeError, String(c)); else for (const v of codeRgb(c)) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, String(c));
    }
    for (const c of [-1, CODE_COUNT, 1.5, NaN]) assert.equal(isCode(c), false, String(c));
    for (let n = 0; n < EXTRA_COUNT; n++) assert.ok(isCode(extraCode(n)) && extraCode(n) >= 4352, String(n));
    const given = new Set(); // a grid of all colours, each by its light too: what the drawing can ask for
    for (let r = 0; r <= 255; r += 5) for (let g = 0; g <= 255; g += 5) for (let b = 0; b <= 255; b += 5) for (const f of [codeOf, greenCodeOf]) { const c = f([r / 255, g / 255, b / 255]); if (!isCode(c)) assert.fail(`${r},${g},${b}: ${c}`); given.add(c); }
    const pages = new Set([...given].map((c) => c >> 8)); for (const page of [17, 18, 20, 21, 22]) assert.ok(pages.has(page), `page ${page} of the added colours is used`); assert.ok(!pages.has(19));
    for (const f of FIXTURE.films) assert.ok(pictureOf(f, SIZES[1]).codes.every(isCode), f.view);
});

test("palette: a colour of the palette is its own code's", () => {
    // a code's exact colour asks for the code back, or for another of the same colour (greys are on two pages); this holds the order of the added colours
    for (let n = 0; n < EXTRA_COUNT; n += 1) { const rgb = codeRgb(extraCode(n)), c = codeOf(rgb.map((v) => v / 255)); assert.deepEqual(codeRgb(c), rgb, `added colour ${n}: ${c}`); }
});

test("palette: the tone beside a code is a step of the table itself: lighter or darker as asked, seen and still soft, of the code's own colour (not beside its line of hue, not much greyer, not much richer, the far side of grey counted as greyer), and the nearest such; where the table has none, the code", () => {
    /** @type {{ c: number, l: number[] }[]} */
    const all = []; for (let c = 0; c < CODE_COUNT; c++) if (isCode(c)) { const rgb = codeRgb(c); all.push({ c, l: lab(rgb[0], rgb[1], rgb[2]) }); }
    const by = new Map(all.map((o) => [o.c, o]));
    /** How far a tone stands from a code (lightness, and the hue's distance a quarter as much, squared), or -1 where it may not be its mark: across the code's line of hue 1.5 at most, along it 2 greyer to 3 richer. */
    const fits = (/** @type {{ l: number[] }} */ o, /** @type {{ l: number[] } | undefined} */ t, /** @type {boolean} */ up) => {
        if (t === undefined) return -1; const light = (t.l[0] - o.l[0]) * (up ? 1 : -1), x = t.l[1] - o.l[1], y = t.l[2] - o.l[2], C = Math.hypot(o.l[1], o.l[2]), far = Math.sqrt(light * light + 0.25 * (x * x + y * y));
        const along = C > 0 ? (o.l[1] * x + o.l[2] * y) / C : 0, across = C > 0 ? Math.abs(o.l[1] * y - o.l[2] * x) / C : Math.hypot(x, y);
        return light >= 0.8 && far >= 2 && far < 4 && across <= 1.5 && along >= -2 && along <= 3 ? far : -1;
    };
    let some = 0, none = 0;
    for (const [n, o] of all.entries()) for (const up of [false, true]) {
        const t = toneBeside(o.c, up), far = fits(o, by.get(t), up); assert.equal(toneBeside(o.c, up), t);
        if (t === o.c) none++; else { some++; assert.ok(far > 0, `${o.c} ${up ? "up" : "down"}: ${t} is no tone beside it`); }
        if (n % 5 !== 0) continue;   // against the whole table: the cells it looks through hold every tone that fits
        let best = Infinity; for (const q of all) { const d = fits(o, q, up); if (d > 0 && d < best) best = d; }
        if (best === Infinity) assert.equal(t, o.c, `${o.c} ${up ? "up" : "down"}: the table has none`); else assert.ok(Math.abs(far - best) < 1e-9, `${o.c} ${up ? "up" : "down"}: ${t} at ${far}, the nearest at ${best}`);
    }
    assert.ok(some > 1500 && none > 8000, `${some} tones, ${none} times none: the table's codes lie far apart`);
    const tone = (/** @type {number[]} */ rgb, /** @type {boolean} */ up) => { const own = codeOf(rgb.map((v) => v / 255)), t = toneBeside(own, up); return t === own ? null : codeRgb(t); }, tones = (/** @type {number[]} */ rgb) => [tone(rgb, false), tone(rgb, true)];
    // a pond's sand floor has nothing within reach (the greyer (108, 133, 147) under it is dirt on it); a river's earth a tone either way
    assert.deepEqual(tones([99, 139, 160]), [null, null]); assert.deepEqual(tones([35, 81, 119]), [[23, 76, 115], [42, 86, 121]]);
    // a pond's earth: the nearest darker and lighter codes are 3.1 and 3.5 richer, petrol specks; the tone is the next one of its own colour, or none
    assert.deepEqual(tones([57, 89, 110]), [[49, 81, 99], null]); assert.deepEqual(tones([40, 83, 107]), [[39, 76, 98], [46, 90, 117]]);
    // a swamp's grey-green gravel has a reddish grey 0.9 darker on its line of hue, on the far side of grey; clay under a pond a teal 4 richer either way
    assert.deepEqual(tones([70, 76, 73]), [null, null]); assert.deepEqual(tones([44, 94, 127]), [null, null]);
});

test("tests/e2e/scripts/e2e_photo_texts.js holds exactly this fixture's texts and films (one source, two copies)", () => {
    assert.deepEqual(P3_TEXTS, FIXTURE.texts.slice(0, 3)); assert.deepEqual(P3_TEXTS.map((t) => t.pic[3]), ["1", "2", "3"], "one of each size");
    assert.deepEqual(F1_FILMS, F1_FILMS.map(({ view }) => ({ view, h: FILMS[view].h, px: FILMS[view].px }))); assert.equal(F1_FILMS.length, 2);
    assert.equal(fnvE2E([1, 4351, 5887]), fnv([1, 4351, 5887]));
});
