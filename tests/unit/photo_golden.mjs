// What tests/unit/fixtures/photo_v03.json holds, and how it is made: shared by photo_golden.test.mjs and by whoever records it.
// The films of its 22 views were shot in recorded worlds that are not in the repository; everything else here follows from the films, so
// recordFixture(films) with the fixture's own films gives the fixture again.
//
// Until 0.3's formats are frozen the lead alone may record it anew, for a written decision about a format or the palette; from the freeze on nobody does
// (docs/v0.3-PLAN.md, section 7): what it holds is then in players' worlds.
import { createFakeWorld } from "./fakeworld.mjs";
import { createCapture, stepCapture, captureDone, captureResult } from "../../src/behavior_pack/scripts/core/photo/capture.js";
import { filmSteps, openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { developSteps } from "../../src/behavior_pack/scripts/core/photo/draw.js";
import { packSteps, openPictureSteps } from "../../src/behavior_pack/scripts/core/photo/picture_text.js";
import { settingOf } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { decodeStoreFrame, encodeFilmRecord, encodePhotoFrameRecord, encodeSnapshotP3, P3_ROOM, SNAPSHOT_IDS, utf8Bytes } from "../../src/behavior_pack/scripts/core/codec.js";

/** Runs a generator of steps to its end. @template T @param {Generator<undefined, T>} steps @returns {T} */
export function run(steps) { for (;;) { const q = steps.next(); if (q.done) return q.value; } }
/** FNV-1a over whole numbers, or over the UTF-16 units of a text. @param {ArrayLike<number> | string} list */
export function fnv(list) {
    let x = 2166136261;
    for (let i = 0; i < list.length; i++) x = Math.imul(x ^ (typeof list === "string" ? list.charCodeAt(i) : list[i]), 16777619) >>> 0;
    return x.toString(16).padStart(8, "0");
}

/** What a film decodes to, part by part, so that a failure names the part. @param {any} open openFilmSteps()'s answer */
export function partsOf(open) {
    const r = open.rec, json = (/** @type {any} */ v) => fnv(JSON.stringify(v));
    return { size: `${r.w}x${r.h}`, words: fnv(open.words), sid: fnv(r.sid), light: fnv(r.light), over: fnv(r.over), extra: fnv(r.extra ?? []), surfaces: json(r.surfaces), overs: json(r.overs), entities: json(r.entities), cells: json(open.cells), beasts: json(open.beasts) };
}
export const SIZES = Object.freeze([[240, 180], [160, 120], [120, 90]]);
/** A film's picture: { codes, w, h }. @param {{ h: any, px: string }} film @param {readonly number[]} size @param {"color" | "bw" | "night" | "ir" | "negative"} [process] */
export const pictureOf = (film, size, process = "color") => run(developSteps(film.px, film.h, process, /** @type {[number, number]} */ (size)));
/** The other processes, each at the two sizes it is made at: a snapshot's at the middle and the cheaper setting, a negative's and its next smaller one. */
export const OTHERS = Object.freeze({ bw: SIZES.slice(0, 2), night: SIZES.slice(0, 2), ir: SIZES.slice(0, 2), negative: SIZES.slice(1) });
/** The hashes of the other processes' pictures. @param {{ h: any, px: string }} film @returns {Record<string, string[]>} */
export const othersOf = (film) => Object.fromEntries(Object.entries(OTHERS).map(([p, sizes]) => [p, sizes.map((size) => fnv(pictureOf(film, size, /** @type {any} */ (p)).codes))]));

const plain = (/** @type {readonly number[]} */ [w, h], /** @type {(x: number, y: number) => number} */ of) => ({ w, h, codes: Uint16Array.from({ length: w * h }, (_, k) => of(k % w, Math.floor(k / w))) });
/** The stored pictures: of which film, or which made-up codes, how large, how much room its text had. The made-up ones hold what no film's picture does, whatever it looks like: as many colours as there may be, greys, the last code there is (a gap of thirteen bits). */
export const TEXTS = Object.freeze([
    { name: "240x180, as drawn", view: "c", size: SIZES[0], room: 11400 }, { name: "160x120", view: "c", size: SIZES[1], room: 11400 }, { name: "120x90", view: "c", size: SIZES[2], room: 11400 },
    { name: "made simpler by the ladder", view: "d", size: SIZES[0], /** what a snapshot with a long header leaves (codec.test keeps it in one) */ room: 11200 }, { name: "512 colours", codes: (/** @type {number} */ x, /** @type {number} */ y) => ((((x * y) >> 5) + 5 * (y >> 3)) & 511) * 8 + 3, size: SIZES[1], room: 11400 },
    { name: "greys, as black and white has them", codes: (/** @type {number} */ x, /** @type {number} */ y) => 4096 + ((((x * x) >> 7) + y * 3) & 255), size: SIZES[1], room: 11400 },
    { name: "one grey", codes: () => 4351, size: SIZES[0], room: 11400 }, { name: "one colour, the last code", codes: () => 5887, size: SIZES[0], room: 11400 },
]);

// ---- three more films, shot in made-up worlds, so that the capture itself is held by a test: the 22 views' worlds are not here ----
// "made": two mobs, one of them another add-on's, another add-on's block, and a little of everything, by day at the middle setting.
const v = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => ({ x, y, z });
function madeWorld() {
    const grass = { red: 0.573, green: 0.737, blue: 0.345 }, leaf = { red: 0.25, green: 0.361, blue: 0.098 };
    const w = createFakeWorld({
        lightFn: (c) => (c.z > 17 && c.x < -4 ? { L: 9, S: 4 } : { L: 15, S: 15 }),
        tints: { "minecraft:grass_block": grass, "minecraft:short_grass": grass, "minecraft:oak_leaves": leaf, "minecraft:water": { red: 0.118, green: 0.355, blue: 0.961 }, "otheraddon:lamp": { red: 0.9, green: 0.6, blue: 0.2 } },
    });
    w.fill(-24, 62, -2, 24, 62, 40, "dirt").fill(-24, 63, -2, 24, 63, 40, "grass_block").fill(-12, 64, 22, 12, 69, 22, "cobblestone").fill(-9, 64, 20, -9, 68, 20, "oak_log");
    w.fill(-11, 67, 18, -7, 69, 21, "oak_leaves").fill(4, 63, 8, 9, 63, 13, "water").fill(0, 64, 21, 3, 66, 21, "oak_planks").fill(-2, 65, 22, -1, 66, 22, "glass");
    w.set(3, 64, 9, "reeds").set(3, 65, 9, "reeds").set(-3, 64, 7, "short_grass").set(-1, 64, 6, "poppy").set(5, 64, 16, "otheraddon:lamp").set(6, 64, 16, "otheraddon:lamp").set(5, 65, 16, "furnace", { states: { "minecraft:cardinal_direction": "north" } });
    for (let x = -8; x <= -4; x++) w.set(x, 64, 14, "oak_fence", { states: { "minecraft:connection_east": x < -4, "minecraft:connection_west": x > -8, "minecraft:connection_north": false, "minecraft:connection_south": false } });
    const at = (/** @type {any} */ l) => w.detail(l.x, l.y, l.z)?.states ?? {};
    return {
        ...w, blockState: (/** @type {any} */ hit, /** @type {string} */ name) => at(hit.block.location)[name],
        tintAt: (/** @type {any} */ l) => { const t = w.get(l.x, l.y, l.z) ?? "minecraft:air", c = w.tints[t]; return { typeId: t, tinted: typeof c === "function" ? c(l) : c }; },
    };
}
/** The world of the two others: its cells tell their light by where they stand, its neighbours can be asked for (blockAt), as the engine's adapter does. */
export function litWorld(/** @type {(c: { x: number, y: number, z: number }) => { L: number, S: number }} */ light, /** @type {Record<string, any>} */ tints) {
    const w = createFakeWorld({ tints, shapes: { "minecraft:smooth_stone_slab": { box: { min: v(0, 0, 0), max: v(1, 0.5, 1) }, passable: false } }, lightFn: (c) => { const t = w.get(c.x, c.y, c.z); return t === undefined || OPEN.has(t) ? light(c) : { L: 0, S: 0 }; } }), typeOf = (/** @type {any} */ l) => w.get(l.x, l.y, l.z) ?? "minecraft:air";
    return {
        world: w, adapter: {
            ...w, blockState: (/** @type {any} */ hit, /** @type {string} */ name) => (w.detail(hit.block.location.x, hit.block.location.y, hit.block.location.z)?.states ?? {})[name],
            blockAt: (/** @type {any} */ l) => ({ typeId: typeOf(l), getState: (/** @type {string} */ name) => (w.detail(l.x, l.y, l.z)?.states ?? {})[name] }),
            tintAt: (/** @type {any} */ l) => { const c = tints[typeOf(l)]; return { typeId: typeOf(l), tinted: typeof c === "function" ? c(l) : c }; },
        },
    };
}
const OPEN = new Set(["torch", "redstone_torch", "soul_torch", "poppy", "dandelion", "short_grass", "water", "oak_leaves", "oak_fence", "smooth_stone_slab"].map((t) => "minecraft:" + t));
/** Two biomes that run into each other from x = -8 to x = 8: from block to block less than a map colour tells. */
const biomes = (/** @type {number[]} */ a, /** @type {number[]} */ b) => (/** @type {any} */ c) => { const q = Math.min(1, Math.max(0, (c.x + 8) / 16)), [red, green, blue] = a.map((x, n) => x + (b[n] - x) * q); return { red, green, blue }; };
/** By night: a torch at the foot of a high wall and one at the foot of a slope of steps, so that their last levels hide under the sky's 4; a beam over the slope keeps the cells beside it from telling. */
function torchWorld() {
    const torches = [[-6, 64, 11], [7, 64, 9]], { world: w, adapter } = litWorld((c) => ({ L: Math.max(4, ...torches.map(([x, y, z]) => 14 - Math.abs(c.x - x) - Math.abs(c.y - y) - Math.abs(c.z - z))), S: 4 }), {});
    w.fill(-24, 63, -2, 24, 63, 40, "stone").fill(-14, 64, 12, 1, 80, 12, "cobblestone").set(-6, 64, 11, "torch").set(7, 64, 9, "torch");
    for (let n = 0; n < 11; n++) w.fill(3, 64, 10 + n, 13, 64 + n, 10 + n, "sandstone");
    w.fill(3, 70, 11, 13, 70, 11, "oak_planks");
    return adapter;
}
/**
 * By day: grass, leaves and deep water where two biomes meet, leaves before stone and before air, six kinds of thin things one behind another, a slab under a
 * stone (the cell over its top is closed: the light of the ray's own way counts), a fence 58 blocks away, and land that ends before the reach does.
 */
function pondWorld() {
    const { world: w, adapter } = litWorld(() => ({ L: 15, S: 15 }), {
        "minecraft:grass_block": biomes([0.573, 0.737, 0.345], [0.45, 0.68, 0.44]), "minecraft:oak_leaves": biomes([0.25, 0.361, 0.098], [0.17, 0.31, 0.15]), "minecraft:water": biomes([0.118, 0.355, 0.961], [0.05, 0.24, 0.7]),
    });
    w.fill(-24, 40, -2, 24, 62, 30, "stone").fill(-24, 63, -2, 24, 63, 30, "grass_block").fill(-9, 45, 4, -1, 63, 11, "water").fill(1, 45, 6, 4, 63, 11, "water").fill(14, 63, 58, 20, 63, 60, "grass_block").fill(14, 64, 58, 20, 66, 58, "oak_fence");
    w.fill(-3, 66, 4, -1, 67, 4, "oak_leaves").fill(-3, 66, 5, -2, 67, 5, "stone").fill(-2, 65, 12, 2, 67, 12, "oak_leaves").fill(5, 64, 14, 10, 67, 14, "cobblestone").set(2, 64, 3, "smooth_stone_slab").set(2, 65, 3, "stone");
    for (const [n, id] of ["poppy", "dandelion", "short_grass", "torch", "redstone_torch", "soul_torch"].entries()) w.set(0, 64, 7 + n, id);
    return adapter;
}
/** One made-up shot. @returns {{ view: string, h: Record<string, any>, px: string }} */
export function shot(/** @type {string} */ view, /** @type {any} */ world, /** @type {number} */ setting, /** @type {{ tod: number, yaw: number, pitch: number, reach: number, land?: number, wx?: string, entities?: any[] }} */ { tod, yaw, pitch, reach, land = 0, wx = "clear", entities = [] }) {
    const set = /** @type {NonNullable<ReturnType<typeof settingOf>>} */ (settingOf(setting)), [w, h] = set.rays;
    const sky = { dim: "minecraft:overworld", biome: "minecraft:plains", tod, wx, uw: 0 }, eye = [0.5, 65.62, 0.5], vfov = 60;
    const job = createCapture({
        origin: v(eye[0], eye[1], eye[2]), yaw, pitch, vfov, w, h, air: set.air, maxReach: reach, landReach: land, heightRange: { min: -64, max: 320 }, sky: { ...sky, yaw, pitch }, entities,
        plantPass: true, mobModels: true, adaptive: true, ownBlocks: true, biomeTints: true, materials: true,
    }, world);
    while (!captureDone(job)) stepCapture(job, 1);
    if (captureResult(job) !== captureResult(job)) throw new Error("a finished job has one result, however often it is asked for");
    const header = { v: 1, w, h, pal: 1, mode: "plain", zoom: 1, vfov, tele: 0, ...sky, day: 0, moon: 0, eye, yaw, pitch, by: "Photographer", byId: "-1", at: 0, tick: 0, reach, top: [], mobs: [], who: [], ms: 0, av: 1, set: set.id };
    return { view, h: header, px: run(filmSteps(header, captureResult(job))) };
}
/** The three, one at each setting. */
export const madeFilms = () => [
    shot("made", madeWorld(), 3, { tod: 6000, yaw: 4.25, pitch: 6.5, reach: 96, entities: [
        { typeId: "minecraft:cow", center: v(2.5, 64.65, 11.5), extent: v(0.45, 0.65, 0.45), yaw: 60 },
        { typeId: "otheraddon:beast", center: v(-3.25, 64.9, 10), extent: v(0.6, 0.9, 0.6), yaw: -30 },
    ] }),
    shot("torches", torchWorld(), 1, { tod: 18000, yaw: 1.5, pitch: -14.25, reach: 108 }),
    shot("pond", pondWorld(), 2, { tod: 6000, yaw: 2.75, pitch: 11.5, reach: 108 }),
];

/** The codes a stored picture is made from. @param {any} t one of TEXTS @param {{ view: string, h: any, px: string }[]} films */
export const textCodes = (t, films) => (t.codes ? plain(t.size, t.codes) : pictureOf(/** @type {any} */ (films.find((f) => f.view === t.view)), t.size));
/** The whole fixture from its films. @param {{ view: string, h: any, px: string }[]} films */
export function recordFixture(films) {
    const texts = TEXTS.map((t) => {
        const p = textCodes(t, films), s = run(packSteps(p.codes, p.w, p.h, t.room)), o = /** @type {any} */ (run(openPictureSteps(s.pic)));
        return { name: t.name, step: s.step, colours: new Set(o.codes).size, codes: fnv(o.codes), pic: s.pic };
    });
    return {
        films: films.map(({ view, h, px }) => ({ view, h, px, parts: partsOf(run(openFilmSteps(px, h))), pictures: SIZES.slice(0, 2).map((size) => fnv(pictureOf({ h, px }, size).codes)), others: othersOf({ h, px }) })),
        texts,
    };
}
/** The fixture as its file: a line a film, a line a picture. @param {ReturnType<typeof recordFixture>} fixture */
export const fixtureText = (fixture) => `{"films":[\n${fixture.films.map((f) => JSON.stringify(f)).join(",\n")}\n],"texts":[\n${fixture.texts.map((t) => JSON.stringify(t)).join(",\n")}\n]}\n`;

/**
 * fixtures/photo_v03_stored.json: what 0.3 leaves in a world, whole: a film's store record a setting, a snapshot's two values a process, one Photo Frame
 * record. photo_v03.json holds the texts alone; this one also holds the envelopes round them. The same rule: the lead alone may record it anew, until the freeze.
 * @param {{ view: string, h: any, px: string }[]} films photo_v03.json's
 */
export function recordStored(films) {
    const of = (/** @type {string} */ view) => /** @type {any} */ (films.find((f) => f.view === view)), frames = ["torches", "pond", "made"].map((view) => ({ view, json: encodeFilmRecord(of(view).h, of(view).px) }));
    const kept = decodeStoreFrame(frames[2].json); if (!kept.ok || kept.film === undefined) throw new Error("no film record");
    const { header, film } = kept, snapshots = /** @type {const} */ (["color", "bw", "night", "ir"]).map((p) => {
        const snap = /** @type {any} */ ({ v: 1, p, roll: "k3x9q2zp", fr: 3, dev: { by: "Photographer", byId: "-1", day: 42 }, h: header }), d = run(developSteps(film, header, p)), { pic } = run(packSteps(d.codes, d.w, d.h, P3_ROOM - utf8Bytes(JSON.stringify(snap))));
        return { p, ...encodeSnapshotP3(snap, pic), codes: fnv(/** @type {any} */ (run(openPictureSteps(pic))).codes) };
    });
    return { frames, snapshots, hung: encodePhotoFrameRecord({ id: SNAPSHOT_IDS.color, snap: JSON.parse(snapshots[0].snap), pic: snapshots[0].pic, name: "Мой пруд", by: "Photographer", byId: "-1" }) };
}
/** It as its file. @param {ReturnType<typeof recordStored>} stored */
export const storedText = (stored) => `{"frames":[\n${stored.frames.map((f) => JSON.stringify(f)).join(",\n")}\n],"snapshots":[\n${stored.snapshots.map((s) => JSON.stringify(s)).join(",\n")}\n],"hung":\n${JSON.stringify(stored.hung)}\n}\n`;
