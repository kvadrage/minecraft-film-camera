// E2E fixtures — items and world-store state for a simulated player, built with the SAME code the engine uses
// (core/codec.js, core/film_store.js, core/develop.js, core/darkroom.js, ctx.items.*), so areas C (viewer, darkroom)
// and D (frames) can test without area B's capture, and A/B start from known items. Owned by the foundation.
//
//   camera(sim, o)        a Film Camera (fresh, or with data: id, mode, zoom, film)
//   loadedCamera(sim, o)  a camera whose film holds `shot` frames written to the world film store → { roll, camId }
//   filmRolls(sim, n)     Film Rolls (stackable, no data)
//   exposedFilm(sim, o)   an Exposed Film whose frames are written to the store → { roll, slot, film }
//                         Both take the frames' form (v0.2 flow tests): o.w, o.h — another frame size (the store
//                         fixtures are 80×60; a v0.2 capture is 160×120); o.w1 — v0.1 records (the W1 codec: what a
//                         v0.1.2 beta world holds); o.records — these raw store records as they are (real captures: the
//                         only way to a v0.3 film, a fixture has none of its own).
//   snapshot(sim, o)      a developed snapshot (v0.2: the P2 picture of core/develop.js's true colour, as the darkroom
//                         makes it; o.p1: a v0.1 P1 snapshot; o.w, o.h: another picture size — 120×90, 160×120)
//                         → { slot, typeId, snap, pic, codes | indices }
//   SHOT                  what the shutter makes in this build: the form of its frame and of the picture developed from it
//   openFrame(raw)        a store record opened, an old frame's words or a v0.3 film's → { ok, header, words, … }
//   developedOf(raw, p)   the picture a snapshot of that record must hold (p "negative": what the viewer shows of it)
//   pictureOf(item)       the picture a snapshot item holds; checkSnapshot(item, raw): is it that record's development?
//   give(sim, id, n, s)   any vanilla item (darkroom ingredients)
//   cleanupFixtures()     deletes every roll the fixtures created (the harness runs it after each test)
import { ItemStack, system } from "@minecraft/server";
import { __internals as M } from "./main.js";
import { packPixel, hazeWord, depthCode, SKY_WORD, KIND_BLOCK, KIND_ENTITY, HEAT_AMBIENT, HEAT_ORGANIC, HEAT_BODY, FACE_UP, FACE_NS, FACE_EW, FLAG_FOLIAGE } from "./core/pixel.js";
import * as codec from "./core/codec.js";
import { developSteps } from "./core/photo/draw.js";
import { openFilmSteps } from "./core/photo/film.js";
import { openPictureSteps, packSteps } from "./core/photo/picture_text.js";
import { PHOTO_SETTING, settingOf } from "./core/photo/settings.js";
import { PHOTO_CORE } from "./engine/capture_world.js";
import { newRollId, commitStoreFrame, deleteRoll, FILM_CAP } from "./core/film_store.js";
import { develop } from "./core/develop.js";
import { snapshotSnap } from "./core/darkroom.js";
import { fovForZoom, zoomCode } from "./core/zoom.js";
import { newCamId } from "./core/viewfinder.js";

const { encodeStoreFrame, encodeStoreFrameW1, encodeSnapshot, encodeSnapshotP2, decodeSnapshot, decodeStoreFrame, utf8Bytes, SNAPSHOT_IDS, PROCESS_RANGES } = codec;
const W = 80, H = 60;
/** Map base colour ids (ALBEDO_V1 0–61 = tools/blockcolors/mapcolors.json). */
const ALB = { grass: 1, wool: 3, stone: 11, wood: 13 };
const MODE_LETTER = { plain: "p", night: "n", thermal: "t" };
const AS_SHOT_MODE = { color: "plain", bw: "plain", night: "night", ir: "thermal" };
/** Rolls created by the fixtures (deleted by cleanupFixtures). */
const created = new Set();

/**
 * A synthetic 80×60 landscape as raw pixel words (core/pixel.js): sky, a grass hill, a stone house with a wooden
 * roof, a sheep. `variant` shifts the house so frames differ.
 * @param {number} [variant]
 * @returns {Uint32Array}
 */
export function sceneWords(variant = 0) {
    const words = new Uint32Array(W * H);
    const horizon = 24;
    const hx0 = 28 + (variant % 4) * 4, hx1 = hx0 + 20, hy0 = 22, hy1 = 46;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = y * W + x;
            const hill = horizon + Math.round(2 * Math.sin(x / 9));
            if (y < hill) {
                words[i] = y > hill - 3 ? hazeWord(depthCode(80)) : SKY_WORD;
                continue;
            }
            let albedo = ALB.grass, face = FACE_UP, d = 4 + (56 * (H - y)) / (H - hill + 1), heat = HEAT_ORGANIC, flags = FLAG_FOLIAGE, kind = KIND_BLOCK;
            if (x >= hx0 && x < hx1 && y >= hy0 && y < hy1) {
                albedo = ALB.stone; face = x < (hx0 + hx1) / 2 ? FACE_NS : FACE_EW; d = 12; heat = HEAT_AMBIENT; flags = 0;
            }
            if (y < hy0 && y >= hy0 - 6 && x >= hx0 + (hy0 - y) && x < hx1 - (hy0 - y)) {
                albedo = ALB.wood; face = FACE_UP; d = 13; heat = HEAT_AMBIENT; flags = 0;
            }
            if (x >= 62 && x < 70 && y >= 40 && y < 46) {
                kind = KIND_ENTITY; albedo = ALB.wool; face = FACE_NS; d = 7; heat = HEAT_BODY; flags = 0;
            }
            words[i] = packPixel({ kind, albedo, L: 15, S: 15, heat, face, depth: depthCode(d), flags });
        }
    }
    return words;
}

/**
 * The scene at another picture size (v0.2: 120×90, 160×120): sceneWords() scaled, nearest neighbour.
 * @param {number} w @param {number} h @param {number} [variant]
 * @returns {Uint32Array}
 */
export function sceneWordsAt(w, h, variant = 0) {
    const src = sceneWords(variant);
    if (w === W && h === H) return src;
    const out = new Uint32Array(w * h);
    for (let y = 0; y < h; y++) {
        const row = Math.floor((y * H) / h) * W;
        for (let x = 0; x < w; x++) out[y * w + x] = src[row + Math.floor((x * W) / w)];
    }
    return out;
}

/**
 * A frame header v1 (spec §6) with realistic fields.
 * @param {{ mode?: string, zoom?: number, by?: string, byId?: string, tick?: number, eye?: number[], w?: number, h?: number }} [o]
 *   w, h: the picture size (default 80×60)
 */
export function header(o = {}) {
    const zoom = o.zoom ?? 1;
    const tick = o.tick ?? system.currentTick;
    return {
        v: 1, w: o.w ?? W, h: o.h ?? H, pal: 1, mode: o.mode ?? "plain", zoom, vfov: Math.round(fovForZoom(zoom) * 100) / 100, tele: 0,
        dim: "minecraft:overworld", biome: "minecraft:plains", tod: 6000, day: 5, moon: 0, wx: "clear", uw: 0,
        eye: o.eye ?? [40.5, -58.38, 40.5], yaw: 0, pitch: 0, by: o.by ?? "Fixture", byId: o.byId ?? "-1", at: tick, tick,
        reach: 96, top: [["tile.grass.name", 2400], ["tile.stone.stone.name", 480], ["tile.planks.oak.name", 120]],
        mobs: [["entity.sheep.name", 1]], who: [], ms: 1200, av: M.VERSION,
    };
}

/** @param {any} sim @param {ItemStack} stack @param {number} slot @param {boolean} select */
function put(sim, stack, slot, select) {
    sim.getComponent("minecraft:inventory").container.setItem(slot, stack);
    if (select) sim.selectedSlotIndex = slot;
}

/**
 * A Film Camera in `slot` (selected by default). fresh: no data at all (a /give camera); otherwise data with the given
 * id (default: a new one), mode, zoom and film (null = none).
 * @param {any} sim
 * @param {{ slot?: number, select?: boolean, fresh?: boolean, id?: string, mode?: "plain" | "night" | "thermal", zoom?: number, film?: any }} [o]
 */
export function camera(sim, o = {}) {
    const slot = o.slot ?? 0;
    const camId = o.fresh ? "" : o.id ?? newCamId(Math.random);
    const stack = o.fresh ? M.ctx.items.newCamera() : M.ctx.items.newCamera({ v: 1, id: camId, mode: o.mode ?? "plain", zoom: o.zoom ?? 1, film: o.film ?? null });
    put(sim, stack, slot, o.select !== false);
    return { slot, camId };
}

/**
 * Write `n` frames under a new roll into the world film store (as if shot by `sim`) → { roll, m }.
 * @param {any} sim @param {number} n @param {string[]} modes @param {number[]} zooms
 * @param {{ w?: number, h?: number, w1?: boolean, records?: string[] }} [f] the frames' form: another size; v0.1's W1
 *   records; or these raw store records as they are (n = records.length; modes / zooms only name the codes)
 */
function writeFrames(sim, n, modes, zooms, f = {}) {
    const store = M.ctx.store;
    const roll = newRollId(store, Math.random);
    const now = system.currentTick;
    const w = f.w ?? W, h = f.h ?? H;
    let m = "";
    for (let i = 0; i < n; i++) {
        const mode = modes[i % modes.length], zoom = zooms[i % zooms.length];
        const hd = header({ mode, zoom, by: sim.name, byId: sim.id, tick: now, w, h });
        const frame = f.records ? f.records[i] : f.w1 ? encodeStoreFrameW1(hd, sceneWordsAt(w, h, i)) : encodeStoreFrame(hd, sceneWordsAt(w, h, i));
        const r = commitStoreFrame(store, { roll, itemN: i, frame, by: sim.name, byId: sim.id, playerId: sim.id, playerName: sim.name, now });
        if (!r.ok) throw new Error(`fixture: the store refused frame ${i}: ${r.reason}`);
        m += MODE_LETTER[mode] + zoomCode(zoom);
    }
    created.add(roll);
    return { roll, m, now };
}

/**
 * A camera whose film holds `shot` frames already in the store.
 * @param {any} sim
 * @param {{ shot?: number, slot?: number, select?: boolean, modes?: string[], zooms?: number[], mode?: "plain" | "night" | "thermal",
 *   w?: number, h?: number, w1?: boolean, records?: string[] }} [o] w, h, w1, records: the frames' form (writeFrames)
 */
export function loadedCamera(sim, o = {}) {
    const shot = o.records ? o.records.length : o.shot ?? 2;
    const { roll, m } = writeFrames(sim, shot, o.modes ?? ["plain"], o.zooms ?? [1], o);
    const film = { roll, n: shot, cap: FILM_CAP, by: sim.name, byId: sim.id, m };
    const { slot, camId } = camera(sim, { slot: o.slot, select: o.select, mode: o.mode, film });
    return { roll, camId, slot };
}

/** Film Rolls (no data) into a slot. @param {any} sim @param {number} [n] @param {number} [slot] */
export function filmRolls(sim, n = 1, slot = 1) {
    put(sim, new ItemStack("filmcam:film", n), slot, false);
    return slot;
}

/**
 * An Exposed Film whose `frames` frames are in the store (modes / zooms cycle through the lists).
 * @param {any} sim
 * @param {{ frames?: number, modes?: string[], zooms?: number[], slot?: number, select?: boolean,
 *   w?: number, h?: number, w1?: boolean, records?: string[] }} [o] w, h, w1, records: the frames' form (writeFrames)
 */
export function exposedFilm(sim, o = {}) {
    const n = o.records ? o.records.length : o.frames ?? 3;
    const { roll, m, now } = writeFrames(sim, n, o.modes ?? ["plain", "night", "thermal"], o.zooms ?? [1, 1.5, 2], o);
    const film = { v: 1, roll, cap: FILM_CAP, shot: n, by: sim.name, byId: sim.id, t0: now, t1: now, fr: [...Array(n).keys()], m };
    const slot = o.slot ?? 0;
    put(sim, M.ctx.items.newExposedFilm(film), slot, o.select !== false);
    return { roll, slot, film };
}

/**
 * A developed snapshot (the real development of the fixture scene; the item as the darkroom makes it: a v0.2 P2
 * picture). o.p1: a v0.1 snapshot instead (a P1 picture of DISPLAY256 indices in the process's range: old data).
 * o.w, o.h: the picture size of a P2 snapshot (default 80×60; v0.2 captures are 160×120).
 * @param {any} sim
 * @param {{ process?: "bw" | "color" | "night" | "ir", slot?: number, select?: boolean, name?: string, roll?: string, fr?: number, p1?: boolean, w?: number, h?: number }} [o]
 */
export function snapshot(sim, o = {}) {
    const process = o.process ?? "color";
    const pw = o.p1 ? W : o.w ?? W, ph = o.p1 ? H : o.h ?? H;
    const h = header({ mode: AS_SHOT_MODE[process], by: sim.name, byId: sim.id, w: pw, h: ph });
    const snapObj = snapshotSnap({ process, roll: o.roll ?? newRollId(null, Math.random), i: o.fr ?? 0, header: h, by: sim.name, byId: sim.id, day: 5 });
    /** @type {Uint16Array | undefined} */
    let codes;
    /** @type {Uint8Array | undefined} */
    let indices;
    let snap, pic;
    if (o.p1) {
        const [lo, hi] = PROCESS_RANGES[process];
        indices = Uint8Array.from({ length: W * H }, (_, i) => lo + ((i >> 6) % (hi - lo + 1)));
        ({ snap, pic } = encodeSnapshot(snapObj, indices));
    } else {
        codes = develop(sceneWordsAt(pw, ph, o.fr ?? 0), h, process);
        ({ snap, pic } = encodeSnapshotP2(snapObj, codes));
    }
    const item = { typeId: SNAPSHOT_IDS[process], snap, pic, name: o.name };
    const slot = o.slot ?? 0;
    put(sim, M.ctx.items.newSnapshot(item), slot, o.select !== false);
    return { slot, typeId: item.typeId, snap, pic, snapObj, codes, indices };
}

// ── what a shot is, and what its development must be ─────────────────────────────

/**
 * The shutter's frame in this build — px: the first signs of its record's "px", w × h: the header's size — and the
 * picture developed from it: pw × ph under that width's marker, in the text form `format`. v0.3's film; 0.2.1's frame
 * where core/codec.js cannot store a film (engine/capture_area.js falls back to that core) or PHOTO_CORE says "plan".
 */
export const SHOT = Object.freeze(PHOTO_CORE === "photo" && "encodeFilmRecord" in codec
    ? { film: true, px: "F1:", w: PHOTO_SETTING.rays[0], h: PHOTO_SETTING.rays[1], pw: PHOTO_SETTING.picture[0], ph: PHOTO_SETTING.picture[1], format: "P3" }
    : { film: false, px: "R1:", w: 160, h: 120, pw: 160, ph: 120, format: "P2" });
/** A film's negative is drawn at this size (docs/v0.3-PLAN.md §5; engine/viewer_flow.js NEGATIVE_SIZE); an old frame's at its own. */
export const NEGATIVE_SIZE = Object.freeze(/** @type {[number, number]} */ ([160, 120]));

/** One of the new drawing's generators run to its end, `ms` of script a tick. @template T @param {Generator<any, T>} steps @returns {Promise<T>} */
export async function runSteps(steps, ms = 20) {
    for (;;) {
        const end = Date.now() + ms;
        do {
            const s = steps.next();
            if (s.done) return s.value;
        } while (Date.now() < end);
        await new Promise((r) => system.runTimeout(() => r(undefined), 1));
    }
}

/**
 * A store record opened: `words` are 0.2.1's pixel words of the frame, a film's too (core/photo/film.js derives them), and a
 * film brings `film`, what openFilmSteps gives (thin things, mobs). @param {unknown} raw
 * @returns {Promise<{ ok: boolean, reason?: string, header?: any, words?: Uint32Array, film?: any }>}
 */
export async function openFrame(raw) {
    const dec = /** @type {any} */ (decodeStoreFrame(raw));
    if (!dec.ok || dec.film === undefined) return dec;
    const film = await runSteps(openFilmSteps(dec.film, dec.header));
    return film ? { ok: true, header: dec.header, words: film.words, film } : { ok: false, reason: "film" };
}
/** The mobs a film lists (those with a drawn shape; any other mob, and every mob of an old frame, is in the words). @param {any} frame openFrame's */
export const listedMobs = (frame) => frame?.film?.beasts.length ?? 0;

/**
 * The development of a store record: an old frame's at its own size, a film's at its setting's — a negative of a film at
 * NEGATIVE_SIZE. @param {unknown} raw @param {string} [process] @returns {Promise<{ codes: Uint16Array, w: number, h: number, film: boolean } | null>}
 */
export async function developedOf(raw, process = "color") {
    const dec = /** @type {any} */ (decodeStoreFrame(raw));
    if (!dec.ok) return null;
    if (dec.film === undefined) return { codes: develop(dec.words, dec.header, /** @type {any} */ (process)), w: dec.header.w, h: dec.header.h, film: false };
    const p = await runSteps(developSteps(dec.film, dec.header, process, process === "negative" ? NEGATIVE_SIZE : undefined));
    return p && { ...p, film: true };
}

/** The picture a snapshot item holds. @param {{ snap: string, pic: string }} item @returns {Promise<{ codes: Uint16Array, w: number, h: number, format: string, snap: any } | null>} */
export async function pictureOf(item) {
    const d = /** @type {any} */ (decodeSnapshot(item.snap, item.pic));
    if (!d.ok) return null;
    if (d.format !== "P3") return { codes: d.codes, w: d.snap.h.w, h: d.snap.h.h, format: d.format, snap: d.snap };
    const p = await runSteps(openPictureSteps(d.pic));
    return p && { ...p, format: d.format, snap: d.snap };
}

/**
 * Is this snapshot item the development of the store record it was made from — an old frame's as a P2 picture of the
 * frame's size, a film's as the P3 text of the setting's picture in the room its own fields leave —, within the item's 12,000 bytes?
 * @param {{ typeId: string, snap: string, pic: string }} item @param {(fr: number) => unknown} rawOf the record of a frame's index @param {string} [process]
 */
export async function checkSnapshot(item, rawOf, process = "color") {
    const d = /** @type {any} */ (decodeSnapshot(item.snap, item.pic)), bytes = utf8Bytes(item.snap) + utf8Bytes(item.pic);
    if (!d.ok) return { fr: -1, ok: false, detail: d };
    const fr = d.snap.fr, want = await developedOf(rawOf(fr), process);
    let same = false, size = want && [want.w, want.h];
    if (want?.film) {
        same = d.format === "P3" && d.pic === (await runSteps(packSteps(want.codes, want.w, want.h, codec.P3_ROOM - utf8Bytes(item.snap)))).pic;
        size = [...settingOf(d.snap.h.set)?.picture ?? []];
    } else if (want) same = d.format === "P2" && d.snap.h.w === want.w && d.snap.h.h === want.h && d.codes.length === want.codes.length && d.codes.every((/** @type {number} */ c, /** @type {number} */ i) => c === want.codes[i]);
    return {
        fr, ok: same && !!want && size?.[0] === want.w && SNAPSHOT_IDS[/** @type {"color"} */ (d.snap.p)] === item.typeId && bytes <= 12000,
        detail: { fr, format: d.format, frame: [d.snap.h.w, d.snap.h.h], picture: size, bytes, same },
    };
}

/** Any item stack into a slot (darkroom ingredients, blocks). @param {any} sim @param {string} typeId @param {number} amount @param {number} slot */
export function give(sim, typeId, amount, slot) {
    put(sim, new ItemStack(typeId, amount), slot, false);
    return slot;
}

/** Fill every empty slot of the inventory with a junk stack (a full inventory, decision 14). @param {any} sim */
export function fillInventory(sim, typeId = "minecraft:dirt") {
    const c = sim.getComponent("minecraft:inventory").container;
    for (let i = 0; i < c.size; i++) if (!c.getItem(i)) c.setItem(i, new ItemStack(typeId, 64));
}

/** Delete every roll the fixtures created (records already developed or deleted are skipped). */
export function cleanupFixtures() {
    let store;
    try {
        store = M.ctx.store;
    } catch {
        return;
    }
    for (const roll of created) {
        try { deleteRoll(store, roll); } catch { /* gone */ }
    }
    created.clear();
}
