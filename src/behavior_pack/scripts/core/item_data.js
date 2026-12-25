// Item data formats — pure (no Minecraft imports), unit-tested in tests/unit/item_data.test.mjs. Spec §1, §7, §9;
// decisions 14 and 21. The ONE place that defines what our items carry, so every engine area reads and writes the
// same shapes (the camera's property is written by the viewfinder AND the capture/film areas, the exposed film's by
// the film AND the darkroom areas, snapshots by the darkroom AND the photo frames):
//
//   filmcam:cam   camera        {"v":1,"id":<8 base36 | "">,"mode":"plain|night|thermal","zoom":1,
//                                "film":null|{"roll":<8 base36>,"n":0..cap,"cap":12,"by":name,"byId":id,"m":<2 chars per shot frame>,
//                                "dev"?:[developed frame indices]}}
//                                ≤ CAM_DATA_MAX bytes (spec §14: camera ≤ 300 B; v0.2: 340 B with dev)
//   filmcam:film  exposed film  {"v":1,"roll","cap","shot","by","byId","t0","t1","fr":[indices not developed yet],"m",
//                                "dev"?:[indices developed in the camera]}
//                                ≤ FILM_DATA_MAX bytes (spec §14: exposed film ≤ 400 B)
//   filmcam:snap + filmcam:pic  snapshot (codec.encodeSnapshotP2, 0.3: encodeSnapshotP3 / decodeSnapshot; the two
//                                together ≤ 18,000 bytes with a P3 picture, 12,000 with P2, 8,000 with P1)
// dev (v0.2, owner 2026-12-13: a film still in the camera can be developed at the Darkroom Table and STAYS in the
// camera): the frames already developed — sorted, each once, below cap; absent when empty (a camera or film without it
// is byte-identical to v0.1). Every camera writer round-trips it (read-modify-write keeps the film object whole:
// { ...c, film: { ...c.film, n, m } }); the darkroom adds to it; the rewind carries it to the Exposed Film, whose fr
// never lists a dev frame (parseFilm drops them). The viewers show a dev frame as 'Developed'; nothing charges it again.
//
// Rules every writer follows:
//  * Read-modify-write: parse → change only your fields → serialize. Nobody rewrites the whole object from memory
//    (the viewfinder writes id/mode/zoom, the film area writes film; ctx.items.updateCam does exactly this).
//  * A camera with no property yet (a fresh /give) reads as the defaults: id "" (the first raise draws one), plain, 1×,
//    no film. A property that is present but unreadable (bad JSON, another version) reads as null: leave it alone —
//    overwriting it could drop a roll reference (an orphan roll in the world store).
//  * Lore is derived from the data and rewritten with it (never stored anywhere else): the camera 'Film: 3/12 ∙ Night
//    view' / 'No film ∙ Plain view' (the camera menu's own keys), the exposed film 'Frames: 9 ∙ Alex', the snapshot
//    'process ∙ mode ∙ zoom' + 'photographer ∙ Day: N ∙ part of day' (core/caption.js snapshotLore).
//  * Names are capped at NAME_MAX code points so a strange name can never push a record over its byte cap.

import { tr } from "../text.js";
import { modeName, snapshotLore } from "./caption.js";
import { SNAPSHOT_P3_MAX, SNAPSHOT_IDS, snapshotMax, utf8Bytes } from "./codec.js";
import { parseFilm } from "./darkroom.js";
import { FILM_CAP, isRollId } from "./film_store.js";

export const CAM_DP = "filmcam:cam";
export const FILM_DP = "filmcam:film";
export const SNAP_DP = "filmcam:snap";
export const PIC_DP = "filmcam:pic";
/**
 * UTF-8 byte caps per property (spec §14 item data sizes; v0.2: the camera's 300 B grew by the dev list, ≤ 34 B for 12
 * frames — the worst case, a 32-code-point name of 4-byte characters, is ≈ 325 B); the snapshot pair uses the codec's
 * cap of its picture format (snapshotMax); a single property by the largest of them.
 */
export const CAM_DATA_MAX = 340;
export const FILM_DATA_MAX = 400;
export const DP_MAX = Object.freeze({ [CAM_DP]: CAM_DATA_MAX, [FILM_DP]: FILM_DATA_MAX, [SNAP_DP]: SNAPSHOT_P3_MAX, [PIC_DP]: SNAPSHOT_P3_MAX });
/** Player names stored on items keep at most this many code points (film_store.HOLD_NAME_MAX is the same). */
export const NAME_MAX = 32;
export const MODES = Object.freeze(/** @type {Mode[]} */ (["plain", "night", "thermal"]));
/** The zoom values a camera may store (telephoto 4/8 only if P10 ships). */
export const ZOOMS = Object.freeze([1, 1.5, 2, 4, 8]);

export const ITEM_CAMERA = "filmcam:camera";
export const ITEM_FILM = "filmcam:film";
export const ITEM_EXPOSED = "filmcam:exposed_film";
export const ITEM_HANDBOOK = "filmcam:handbook";

/** Lore keys (the camera reuses the camera menu's lines, spec §13 menu.film / menu.nofilm). */
export const LORE_KEYS = Object.freeze({
    camFilm: "filmcam.msg.menu.film",   // Film: %s/%s ∙ %s
    camNoFilm: "filmcam.msg.menu.nofilm", // No film ∙ %s
    film: "filmcam.lore.film",           // Frames: %s ∙ %s
});

/**
 * @typedef {"plain" | "night" | "thermal"} Mode
 * @typedef {{ roll: string, n: number, cap: number, by: string, byId: string, m: string, dev?: number[] }} CamFilm
 *   dev: the frames developed while the film was in the camera (v0.2; absent = none)
 * @typedef {{ v: 1, id: string, mode: Mode, zoom: number, film: CamFilm | null }} CamData
 *   id "" = no id yet (the viewfinder writes one at the first raise).
 * @typedef {{ v: 1, roll: string, cap: number, shot: number, by: string, byId: string, t0: number, t1: number, fr: number[], m: string, dev?: number[] }} FilmData
 *   t0 / t1: the ticks of the roll's first and last shot (kept, never read by the darkroom); dev: the frames developed
 *   in the camera (v0.2, carried at the rewind; absent = none).
 * @typedef {{ typeId: string, snap: string, pic: string, name?: string }} SnapshotItem  frames.snapshotItem() shape
 */

const hasOwn = (/** @type {object} */ o, /** @type {PropertyKey} */ k) => Object.prototype.hasOwnProperty.call(o, k);
/** @param {unknown} x @returns {x is Record<string, any>} */
const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
/** @param {unknown} s */
const str = (s) => (typeof s === "string" ? s : "");

/**
 * A name cut to NAME_MAX code points.
 * @param {unknown} name
 * @returns {string}
 */
export function capName(name) {
    const s = str(name);
    const cps = Array.from(s);
    return cps.length > NAME_MAX ? cps.slice(0, NAME_MAX).join("") : s;
}

/** @param {unknown} raw @returns {{ present: boolean, obj: Record<string, any> | null }} */
function parseJson(raw) {
    if (raw === undefined || raw === null || raw === "") return { present: false, obj: null };
    let o = raw;
    if (typeof raw === "string") {
        try {
            o = JSON.parse(raw);
        } catch {
            return { present: true, obj: null };
        }
    }
    return { present: true, obj: isObject(o) ? o : null };
}

/**
 * A dev list as stored: the integer indices in [0, cap), each once, sorted; anything else (not an array, junk entries)
 * is dropped — a dev mark is no roll reference, so a damaged one is never a reason to refuse the whole value.
 * @param {unknown} raw
 * @param {number} cap
 * @returns {number[]}
 */
export function devList(raw, cap) {
    if (!Array.isArray(raw)) return [];
    const out = new Set();
    for (const i of raw) if (Number.isInteger(i) && i >= 0 && i < cap) out.add(i);
    return [...out].sort((a, b) => a - b);
}

/**
 * A camera film's shot frames that are not developed yet: 0 … n − 1 without dev.
 * @param {CamFilm} film
 * @returns {number[]}
 */
export function camUndeveloped(film) {
    const dev = new Set(devList(film.dev, film.cap));
    const out = [];
    for (let i = 0; i < film.n; i++) if (!dev.has(i)) out.push(i);
    return out;
}

/**
 * A copy of a camera film with more frames marked developed (dev ∪ indices, the dev rule; dev left out when empty).
 * @param {CamFilm} film
 * @param {Iterable<number>} indices
 * @returns {CamFilm}
 */
export function withDev(film, indices) {
    const dev = devList([...devList(film.dev, film.cap), ...indices], film.cap);
    const out = { ...film };
    delete out.dev;
    return dev.length ? { ...out, dev } : out;
}

/** The defaults of a camera that has no property yet. @returns {CamData} */
export function freshCam() {
    return { v: 1, id: "", mode: "plain", zoom: 1, film: null };
}

/**
 * The camera's filmcam:cam, validated: the defaults when there is none, null when it is present but unreadable
 * (bad JSON, not v1). A broken film part (bad roll id) reads as no film only if it is absent; a present but broken
 * film makes the whole value unreadable (never drop a roll reference silently).
 * @param {unknown} raw the property value (JSON string) or an already parsed object
 * @returns {CamData | null}
 */
export function parseCam(raw) {
    const { present, obj } = parseJson(raw);
    if (!present) return freshCam();
    if (!obj || obj.v !== 1) return null;
    const id = typeof obj.id === "string" && /^[0-9a-z]{8}$/.test(obj.id) ? obj.id : "";
    const mode = MODES.includes(obj.mode) ? /** @type {Mode} */ (obj.mode) : "plain";
    const zoom = ZOOMS.includes(obj.zoom) ? obj.zoom : 1;
    /** @type {CamFilm | null} */
    let film = null;
    if (obj.film !== undefined && obj.film !== null) {
        const f = obj.film;
        if (!isObject(f) || !isRollId(f.roll)) return null;
        const cap = Number.isInteger(f.cap) && f.cap >= 1 && f.cap <= FILM_CAP ? f.cap : FILM_CAP;
        const n = Number.isInteger(f.n) && f.n >= 0 ? Math.min(f.n, cap) : 0;
        film = { roll: f.roll, n, cap, by: capName(f.by), byId: str(f.byId), m: str(f.m).slice(0, 2 * cap) };
        const dev = devList(f.dev, cap);
        if (dev.length) film.dev = dev;
    }
    return { v: 1, id, mode, zoom, film };
}

/**
 * The JSON to store as filmcam:cam. Throws RangeError over CAM_DATA_MAX bytes (a bug: never written).
 * @param {CamData} cam
 * @returns {string}
 */
export function serializeCam(cam) {
    const f = cam.film;
    const dev = f ? devList(f.dev, f.cap) : [];
    const out = {
        v: 1, id: str(cam.id), mode: MODES.includes(cam.mode) ? cam.mode : "plain", zoom: ZOOMS.includes(cam.zoom) ? cam.zoom : 1,
        film: f ? { roll: f.roll, n: f.n, cap: f.cap, by: capName(f.by), byId: str(f.byId), m: str(f.m), ...(dev.length ? { dev } : {}) } : null,
    };
    if (f && !isRollId(f.roll)) throw new RangeError(`camera data: bad roll id ${JSON.stringify(f.roll)}`);
    const json = JSON.stringify(out);
    const bytes = utf8Bytes(json);
    if (bytes > CAM_DATA_MAX) throw new RangeError(`camera data: ${bytes} bytes, more than ${CAM_DATA_MAX}`);
    return json;
}

/**
 * The shot frames of the held camera's film (0 without a film or data): the press router's filmShot (decision 16).
 * A camera whose data is present but unreadable (a later version's, or broken: parseCam → null) counts as holding a
 * frame: its film may have some, and "none" would let it into a vanilla item frame, a decorated pot, a shelf or an
 * armor stand, where the sweep can't see the roll (it would look orphaned and could be pruned at the cap).
 * @param {unknown} raw
 */
export function camFilmShot(raw) {
    const c = parseCam(raw);
    if (c === null) return 1;
    return c.film ? c.film.n : 0;
}

/**
 * The camera's lore: 'Film: 3/12 ∙ Night view' or 'No film ∙ Plain view'.
 * @param {CamData} cam
 * @returns {any[]} RawMessage lines for setLore
 */
export function camLore(cam) {
    const f = cam.film;
    return f ? [tr(LORE_KEYS.camFilm, String(f.n), String(f.cap), modeName(cam.mode))] : [tr(LORE_KEYS.camNoFilm, modeName(cam.mode))];
}

/**
 * The exposed film's filmcam:film, validated (core/darkroom.js parseFilm + t0/t1), or null when missing or unreadable.
 * @param {unknown} raw
 * @returns {FilmData | null}
 */
export function parseFilmData(raw) {
    const { obj } = parseJson(raw);
    if (!obj) return null;
    const f = parseFilm(obj);
    if (!f) return null;
    const tick = (/** @type {unknown} */ t) => (typeof t === "number" && Number.isFinite(t) ? Math.floor(t) : 0);
    return { ...f, by: capName(f.by), t0: tick(obj.t0), t1: tick(obj.t1) };
}

/**
 * The JSON to store as filmcam:film. Throws RangeError on a bad roll id or over FILM_DATA_MAX bytes.
 * @param {FilmData} film
 * @returns {string}
 */
export function serializeFilm(film) {
    if (!isRollId(film.roll)) throw new RangeError(`film data: bad roll id ${JSON.stringify(film.roll)}`);
    const dev = devList(film.dev, film.cap);
    const out = {
        v: 1, roll: film.roll, cap: film.cap, shot: film.shot, by: capName(film.by), byId: str(film.byId),
        t0: film.t0, t1: film.t1, fr: film.fr.filter((i) => !dev.includes(i)), m: str(film.m), ...(dev.length ? { dev } : {}),
    };
    const json = JSON.stringify(out);
    const bytes = utf8Bytes(json);
    if (bytes > FILM_DATA_MAX) throw new RangeError(`film data: ${bytes} bytes, more than ${FILM_DATA_MAX}`);
    return json;
}

/**
 * The exposed film's lore: 'Frames: 9 ∙ Alex' (frames still to develop ∙ photographer).
 * @param {FilmData} film
 * @returns {any[]}
 */
export function filmLore(film) {
    return [tr(LORE_KEYS.film, String(film.fr.length), film.by || "—")];
}

/**
 * Checks a snapshot item's two properties before they are written: a known snapshot id that matches snap.p, and
 * snap + pic within the cap of the picture's format (codec.snapshotMax: 18,000 bytes for P3, 12,000 for P2, 8,000 for v0.1's P1).
 * Returns the parsed snap (for the lore) or throws RangeError. It does not decode the picture (codec.decodeSnapshot
 * does, a P3 is opened by the viewer; the darkroom and the frames call it where it matters).
 * @param {SnapshotItem} item
 * @returns {Record<string, any>} the parsed snap
 */
export function checkSnapshotItem(item) {
    let snap;
    try {
        snap = JSON.parse(item.snap);
    } catch {
        throw new RangeError("snapshot item: snap is not JSON");
    }
    if (!isObject(snap) || snap.v !== 1 || typeof snap.p !== "string" || !hasOwn(SNAPSHOT_IDS, snap.p)) throw new RangeError("snapshot item: bad snap");
    if (item.typeId !== SNAPSHOT_IDS[snap.p]) throw new RangeError(`snapshot item: id ${item.typeId} doesn't match process ${snap.p}`);
    if (typeof item.pic !== "string") throw new RangeError("snapshot item: no pic");
    const bytes = utf8Bytes(item.snap) + utf8Bytes(item.pic);
    const max = snapshotMax(item.pic);
    if (bytes > max) throw new RangeError(`snapshot item: ${bytes} bytes, more than ${max}`);
    if (item.name !== undefined && (typeof item.name !== "string" || item.name.length > 255)) throw new RangeError("snapshot item: name over 255 characters");
    return snap;
}

/**
 * A snapshot's lore from its snap (spec §1: process ∙ mode ∙ zoom; photographer ∙ day).
 * @param {Record<string, any>} snap
 * @returns {any[]}
 */
export function snapLore(snap) {
    return snapshotLore(isObject(snap.h) ? snap.h : {}, snap.p);
}

/**
 * The byte cap of one of our item properties (undefined for a key we don't own).
 * @param {string} key
 * @returns {number | undefined}
 */
export function dpMax(key) {
    return hasOwn(DP_MAX, key) ? /** @type {Record<string, number>} */ (DP_MAX)[key] : undefined;
}
