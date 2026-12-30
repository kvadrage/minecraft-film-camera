// The goldens of 0.3's photo (docs/v0.3-PLAN.md, section 7, step 0): fixtures/photo_v03.json holds the films of the prototype's 22 views at the
// middle setting and three of made-up worlds (one a setting), what each decodes to and draws, and eight stored pictures. A cleaning that moves one is a mistake: old films
// and snapshots would become other pictures without a single error. A round trip alone does not see that, so the texts are made again too.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { run, fnv, partsOf, pictureOf, othersOf, madeFilms, textCodes, recordFixture, fixtureText, recordStored, storedText, OTHERS, SIZES, TEXTS } from "./photo_golden.mjs";
import { filmSteps, openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { packSteps, openPictureSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { decodePhotoFrameRecord, decodeSnapshot, decodeStoreFrame, utf8Bytes } from "../../src/behavior_pack/scripts/core/codec.js";

const FILE = new URL("./fixtures/photo_v03.json", import.meta.url), TEXT = fs.readFileSync(FILE, "utf8");
/** @type {ReturnType<typeof recordFixture>} */
const FIXTURE = JSON.parse(TEXT);

test("golden: the fixture is whole: 22 views and three made-up ones, no player in it, headers within their cap", () => {
    assert.equal(FIXTURE.films.map((f) => f.view).join(" "), "f m n g h k j l a e i c d b forest street blocks cave shore sunset rain plants made torches pond"); const of = { torches: 1, pond: 2 };
    assert.equal(FIXTURE.texts.length, TEXTS.length);
    for (const { view, h } of FIXTURE.films) { assert.deepEqual([h.by, h.byId, h.at, h.who, h.set, [h.w, h.h]], ["Photographer", "-1", 0, [], of[view] ?? 3, settingOf(of[view] ?? 3)?.rays], view); assert.ok(utf8Bytes(JSON.stringify(h)) <= 1024, view); }
});

test("golden: every film decodes to the recorded parts, and those parts written again are the same text", () => {
    for (const { view, h, px, parts } of FIXTURE.films) {
        const o = run(openFilmSteps(px, h)); assert.ok(o, view); assert.deepEqual(partsOf(o), parts, view);
        assert.equal(run(filmSteps(h, { rec: { ...o.rec, shapes: { cells: o.cells }, entities: o.beasts } })), px, `${view}: the film's writer`);
    }
});

test("golden: a shot of the made-up world is the recorded film: another add-on's block and mob, a cow, a fence's states, thin plants, water, glass", () => {
    const film = madeFilms()[0], want = FIXTURE.films[FIXTURE.films.length - 3], o = run(openFilmSteps(film.px, film.h));
    assert.equal(film.px, want.px); assert.deepEqual(film.h, want.h);
    assert.ok(o); assert.deepEqual(o.beasts.map((b) => b.type), ["minecraft:cow", "otheraddon:beast"]);
    const types = new Set(o.rec.surfaces.map((/** @type {any} */ s) => s.type)); for (const t of ["otheraddon:lamp", "minecraft:water", "minecraft:oak_log", "minecraft:furnace"]) assert.ok(types.has(t), t);
    assert.ok(o.rec.overs.length > 1); assert.deepEqual([...new Set(o.cells.map((c) => c.type.replace("minecraft:", "")))].sort(), ["glass", "oak_fence", "poppy", "reeds", "short_grass"]);
});

test("golden: a shot by torchlight at the finest setting and one of a pond at the cheaper are the recorded films", () => {
    // What each holds is in photo_golden.mjs; taken out of the capture one at a time, every one of these moves a film: the torch's light looked for under the
    // sky's (down a wall, down a slope), a corner's levels by night, a surface a biome tint, the water's own colour, the far haze's word, the light of the
    // ray's way, holes in leaves only before air, twelve casts a pixel, water to 24 blocks, thin things to 96.
    for (const [i, film] of madeFilms().slice(1).entries()) { const want = FIXTURE.films[FIXTURE.films.length - 2 + i]; assert.equal(film.view, want.view); assert.equal(film.px, want.px, film.view); assert.deepEqual(film.h, want.h, film.view); }
});

test("golden: the colour picture of every film, at 240x180 and at 160x120", () => {
    for (const f of FIXTURE.films) assert.deepEqual(SIZES.slice(0, 2).map((size) => { const p = pictureOf(f, size); assert.deepEqual([p.w, p.h], size); return fnv(p.codes); }), f.pictures, f.view);
});

test("golden: black and white, night, infrared and the negative of every film, each at its two sizes", () => {
    assert.deepEqual(Object.entries(OTHERS).map(([p, sizes]) => [p, ...sizes.map((s) => s.join("x"))].join(" ")), ["bw 240x180 160x120", "night 240x180 160x120", "ir 240x180 160x120", "negative 160x120 120x90"]);
    for (const f of FIXTURE.films) assert.deepEqual(othersOf(f), f.others, f.view);
});

test("golden: the stored pictures: each opens to the recorded codes, packs again to the same text, and comes out of its film or its made-up codes", () => {
    for (const [i, t] of FIXTURE.texts.entries()) {
        const want = TEXTS[i], o = run(openPictureSteps(t.pic)); assert.ok(o, t.name); assert.equal(t.name, want.name);
        assert.deepEqual([o.w, o.h], want.size, t.name); assert.equal(fnv(o.codes), t.codes, t.name); assert.equal(new Set(o.codes).size, t.colours, t.name);
        const again = run(packSteps(o.codes, o.w, o.h, 1e6)); assert.equal(again.pic, t.pic, `${t.name}: the picture's writer`); assert.equal(again.step, 0);
        const p = textCodes(want, FIXTURE.films), s = run(packSteps(p.codes, p.w, p.h, want.room)); assert.equal(s.pic, t.pic, `${t.name}: from its codes`); assert.equal(s.step, t.step); assert.ok(t.pic.length <= want.room);
    }
    assert.ok(FIXTURE.texts[3].step > 0, "one was made simpler"); assert.equal(FIXTURE.texts[4].colours, 512); assert.deepEqual(FIXTURE.texts.slice(5).map((t) => t.colours), [256, 1, 1]);
});

test("golden: the fixture recorded from its own films is the file, byte for byte", () => {
    assert.equal(fixtureText(recordFixture(FIXTURE.films.map(({ view, h, px }) => ({ view, h, px })))), TEXT);
});

test("golden: what 0.3 leaves in a world is read as it was written: film records, snapshots of every process, a hung one", () => {
    const text = fs.readFileSync(new URL("./fixtures/photo_v03_stored.json", import.meta.url), "utf8"), /** @type {ReturnType<typeof recordStored>} */ stored = JSON.parse(text);
    assert.deepEqual([stored.frames.map((f) => f.view), stored.snapshots.map((s) => s.p)], [["torches", "pond", "made"], ["color", "bw", "night", "ir"]]);
    for (const { view, json } of stored.frames) {
        const d = decodeStoreFrame(json), golden = /** @type {any} */ (FIXTURE.films.find((f) => f.view === view)); assert.ok(d.ok && d.film !== undefined, view); assert.equal(d.film, golden.px, view);
        assert.deepEqual(partsOf(run(openFilmSteps(d.film, d.header))), golden.parts, view); assert.deepEqual([d.header.set, d.header.yaw, d.header.tod], [golden.h.set, golden.h.yaw, golden.h.tod], view);
    }
    for (const { p, snap, pic, codes } of stored.snapshots) {
        const d = decodeSnapshot(snap, pic); assert.ok(d.ok && d.format === "P3", p); assert.deepEqual([d.snap.p, d.snap.roll, d.snap.fr], [p, "k3x9q2zp", 3]); assert.equal(fnv(/** @type {any} */ (run(openPictureSteps(d.pic))).codes), codes, p);
    }
    const hung = decodePhotoFrameRecord(stored.hung); assert.ok(hung.ok && hung.format === "P3"); assert.deepEqual([hung.pic, hung.record.name, hung.record.by], [stored.snapshots[0].pic, "Мой пруд", "Photographer"]);
    // and written again it is the same file
    assert.equal(storedText(recordStored(FIXTURE.films)), text);
});
