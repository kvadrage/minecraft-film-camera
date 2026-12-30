// Damaged film and picture texts, from the goldens' own films: the readers of 0.3 never throw, never run on, and answer null. A world property or an item
// can hold anything: a newer version's text, half a write, a hand's edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { run, fnv } from "./photo_golden.mjs";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { packSteps, openPictureSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";

/** @type {{ films: { view: string, h: any, px: string }[], texts: { name: string, pic: string }[] }} */
const FIXTURE = JSON.parse(fs.readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));
const FILMS = ["k", "c", "plants", "made"].map((v) => /** @type {any} */ (FIXTURE.films.find((f) => f.view === v)));
const SIGNS = "!#$%&()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~";
let seed = 7; const rnd = (/** @type {number} */ n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
/** A text cut short, with one other sign, or with some signs gone. */
function damaged(/** @type {string} */ s, /** @type {number} */ i) {
    const k = rnd(s.length);
    return i % 3 === 0 ? s.slice(0, k) : i % 3 === 1 ? s.slice(0, k) + SIGNS[rnd(SIGNS.length)] + s.slice(k + 1) : s.slice(0, k) + s.slice(k + 1 + rnd(9));
}
/** Runs to the end, but never for ever. @param {Generator<undefined, any>} steps */
function bounded(steps) { for (let n = 0; n < 20000; n++) { const q = steps.next(); if (q.done) return q.value; } throw new Error("a reader that runs on"); }
/** The film's own check, as the plan writes it: FNV-1a in base 36 over what the picture takes from the header, "~" and the body. */
function check(/** @type {any} */ h, /** @type {string} */ body) {
    const s = [h.w, h.h, h.set, ...h.eye, h.yaw, h.pitch, h.vfov, h.dim, h.biome, h.tod, h.wx, h.moon, h.uw, h.reach].join(",") + "~" + body; let x = 2166136261;
    for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619) >>> 0;
    return x.toString(36);
}

test("damage: a film with anything wrong in it reads null", () => {
    for (const { view, h, px } of FILMS) for (let i = 0; i < 150; i++) { const bad = damaged(px, i); if (bad !== px) assert.equal(bounded(openFilmSteps(bad, h)), null, `${view} #${i}`); }
});

test("damage: a damaged film whose check was made right again (a writer's fault): no throw, no endless run, and what does decode has the film's size and is drawn", () => {
    for (const { view, h, px } of FILMS) {
        const body = px.slice(3, px.lastIndexOf("~")); assert.equal(px, `F1:${body}~${check(h, body)}`, "the check is what the plan says");
        for (let i = 0; i < 150; i++) { const bad = damaged(body, i), o = bounded(openFilmSteps(`F1:${bad}~${check(h, bad)}`, h)); if (o === null) continue; assert.deepEqual([o.rec.w, o.rec.h, o.words.length], [h.w, h.h, h.w * h.h], `${view} #${i}`);
            assert.ok(o.rec.surfaces.every((/** @type {any} */ s) => s.kind <= 2 && s.dir <= 5), `${view} #${i}: only what a film has a place for`); assert.ok(bounded(developSteps(`F1:${bad}~${check(h, bad)}`, h, "color", [120, 90])), `${view} #${i}: drawn`); }
    }
});

/** A film's S and T taken apart, changed by hand and put together under a right check. */
function remade(/** @type {any} */ film, /** @type {(s: any, t: any) => void} */ change) {
    const body = film.px.slice(3, film.px.lastIndexOf("~")), [S, T] = body.split("~"), cut = (/** @type {string} */ x) => { const k = x.lastIndexOf("|"); return [JSON.parse(x.slice(0, k).replace(/'/g, '"')), x.slice(k)]; };
    const [s, s2] = cut(S), [t, t2] = cut(T); change(s, t); const bad = JSON.stringify(s).replace(/"/g, "'") + s2 + "~" + JSON.stringify(t).replace(/"/g, "'") + t2;
    return `F1:${bad}~${check(film.h, bad)}`;
}
const MADE = FILMS[3];

test("damage: a mob no picture can hold is damage; one that can be is drawn, whatever it is called", () => {
    const col = ["name", "x", "y", "z", "width", "height", "length", "yaw", "light", "colour", "albedo"], far = 256 * 32, large = 64 * 32;
    assert.equal(remade(MADE, () => {}), MADE.px, "taken apart and put together");
    /** @type {[number, any[], any[]][]} column, what it may hold, what it may not */
    const RANGES = [[0, [0, 1], [-1, 2, 0.5]], ...[1, 2, 3].map((c) => /** @type {[number, any[], any[]]} */ ([c, [-far, 0, far], [-far - 1, far + 1, 1e300, -1e300, 0.5]])), ...[4, 5, 6].map((c) => /** @type {[number, any[], any[]]} */ ([c, [1, large], [0, -1, large + 1, 65536, 1e300]])), [7, [-359, 359], [360, -360, 0.5]], [8, [0, 255], [-1, 256]], [9, [-1, 255], [-2, 256]], [10, [0, 255], [-1, 256]]];
    for (const [c, good, bad] of RANGES) {
        for (const v of good) assert.ok(bounded(developSteps(remade(MADE, (_s, t) => { t.m[1][c] = v; }), MADE.h, "color", [120, 90])), `${col[c]} ${v}`);
        for (const v of [...bad, null, "3"]) assert.equal(bounded(openFilmSteps(remade(MADE, (_s, t) => { t.m[1][c] = v; }), MADE.h)), null, `${col[c]} ${v}`);
    }
    for (const n of ["constructor", "__proto__", "toString", "other:constructor", "", "x".repeat(2000)]) for (const [what, change] of Object.entries({
        mob: (/** @type {any} */ _s, /** @type {any} */ t) => { t.m[0] = [n, n]; }, block: (/** @type {any} */ s) => { s.t = [n]; }, thing: (/** @type {any} */ _s, /** @type {any} */ t) => { t.t[3] = n; },
    })) assert.ok(bounded(developSteps(remade(MADE, change), MADE.h, "color", [120, 90])), `a ${what} called ${n.slice(0, 20)}`);
});

test("damage: a list longer than any picture's is refused before it is read: a few signs do not buy megabytes", () => {
    const h = MADE.h, n = h.w * h.h;
    for (const n3 of [[65535, 0, 0], [17, n + 1, 0], [17, 2, 18], [65535, 65535, 65535], [17, 2], [17, 2, 3, 0], [17, 2, 3, 1], [-1, 2, 3], [17, 2.5, 3], ["17", 2, 3]]) {
        const steps = openFilmSteps(remade(MADE, (s) => { s.n = n3; }), h); let count = 0, q = steps.next(); for (; !q.done; q = steps.next()) count++;
        assert.equal(q.value, null, String(n3)); assert.ok(count < 200, `${n3}: ${count} steps`);
    }
});

test("damage: a film under another header reads null: one digit of the pose, the light, the weather, another setting, one this version does not know, another size, no eye", () => {
    const { h, px } = FILMS[0]; assert.notEqual(run(openFilmSteps(px, h)), null);
    for (const other of [{ yaw: h.yaw + 0.0001 }, { pitch: h.pitch - 0.0001 }, { vfov: h.vfov + 1 }, { eye: [h.eye[0], h.eye[1], h.eye[2] + 0.0001] }, { eye: undefined }, { tod: h.tod + 1 }, { wx: "rain" }, { wx: undefined }, { dim: "minecraft:nether" }, { biome: "minecraft:warped_forest" }, { moon: h.moon + 1 }, { uw: 1 }, { reach: h.reach + 1 }, { set: 2 }, { set: 9 }, { set: undefined }, { w: 160, h: 120 }])
        assert.equal(bounded(openFilmSteps(px, { ...h, ...other })), null, JSON.stringify(other));
    for (const bad of [{ ...h, set: 9 }, null, undefined, {}, 5, "x"]) assert.equal(bounded(developSteps(px, /** @type {any} */ (bad), "color")), null, "and is not drawn");
});

test("damage: every field of a header is either under the check or without a say in the picture", () => {
    // A field the drawing starts to read must join the check (film.js posed): a header damaged there would else give another picture and say nothing.
    const CHECKED = ["w", "h", "set", "eye", "yaw", "pitch", "vfov", "dim", "biome", "tod", "wx", "moon", "uw", "reach"];
    const FREE = { v: 2, pal: 9, mode: "bw", zoom: 2, tele: 40, day: 77, by: "Another", byId: "7", at: 5, tick: 1, top: [], mobs: [["minecraft:cow", 3]], who: ["Another"], ms: 9, av: "9.9.9" };
    for (const { h, px, view, pictures } of [FILMS[0], FIXTURE.films[FIXTURE.films.length - 2]]) {
        assert.deepEqual(Object.keys(h).sort(), [...CHECKED, ...Object.keys(FREE)].sort(), view);
        for (const f of CHECKED) for (const v of [undefined, "?"]) assert.ok(run(openFilmSteps(px, { ...h, [f]: v })) === null, `${view}: ${f} ${v}`);
        const o = run(developSteps(px, { ...h, ...FREE }, "color", [160, 120])); assert.ok(o); assert.equal(fnv(o.codes), pictures[1], view);
    }
});

test("damage: every sign at a picture's end counts: one or two more, the last ones changed, one gone", () => {
    for (const { name, pic } of FIXTURE.texts) {
        for (const s of SIGNS) for (const [what, bad] of [["one more", pic + s], ["two more", pic + s + "!"], ["two more", pic + "!" + s], ...[1, 2, 3].map((k) => [`the last but ${k - 1}`, pic.slice(0, pic.length - k) + s + pic.slice(pic.length - k + 1)])])
            if (bad !== pic) assert.equal(bounded(openPictureSteps(bad)), null, `${name}: ${what}, ${s}`);
        assert.equal(bounded(openPictureSteps(pic.slice(0, -1))), null, name);
    }
});

test("damage: a plain picture with one other sign is no other plain picture", () => {
    // The check that stood here first (times 31, sixteen bits) did not see a one-colour picture's code move by 64: 38 of the changes below were read as another colour.
    const [w, h] = [120, 90], flat = (/** @type {number} */ c) => new Uint16Array(w * h).fill(c), half = Uint16Array.from({ length: w * h }, (_, k) => (k < (w * h) / 2 ? 4000 : 4100));
    for (const codes of [flat(1234), flat(4095), flat(5887), half]) {
        const { pic } = run(packSteps(codes, w, h, 1e6)), own = fnv(codes); assert.ok(pic.length < 40);
        for (let k = 3; k < pic.length; k++) for (const s of SIGNS) if (s !== pic[k]) { const o = bounded(openPictureSteps(pic.slice(0, k) + s + pic.slice(k + 1))); assert.equal(o, null, o === null ? "" : `sign ${k} as ${s}: ${fnv(o.codes) === own ? "the same picture" : "another picture"}`); }
    }
});

test("damage: a stored picture with anything wrong in it reads null", () => {
    for (const { name, pic } of FIXTURE.texts) for (let i = 0; i < 150; i++) { const bad = damaged(pic, i); if (bad !== pic) assert.equal(bounded(openPictureSteps(bad)), null, `${name} #${i}`); }
    for (const z of ["0", "2", "3", "4", "~"]) assert.equal(bounded(openPictureSteps("P3:" + z + FIXTURE.texts[0].pic.slice(4))), null, `size sign ${z}`);
});

test("damage: what is no text of ours at all", () => {
    for (const x of ["", "F1:", "F1:~~", "F1:|~~", "P3:", "P3:1", "P3:9!!", "P2:abc", "F2:x", null, undefined, 5, {}, [], "F1:" + "A".repeat(100000) + "~~x", "P3:1" + "~".repeat(100000)]) {
        assert.equal(bounded(openFilmSteps(x, FILMS[0].h)), null); assert.equal(bounded(openPictureSteps(/** @type {any} */ (x))), null);
    }
    for (const h of [null, undefined, {}, 5, "x"]) assert.equal(bounded(openFilmSteps(FILMS[0].px, h)), null);
});
