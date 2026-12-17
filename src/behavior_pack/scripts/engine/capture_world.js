// Film Camera — engine/capture_world.js: area B's glue between the game objects and core/capture_plan.js (spec §6).
// No @minecraft/server import: the Dimension, the Player and the entities come in as arguments, the world clock through
// the CaptureEnv (engine/capture_env.js), so node:test drives everything here with fakes (tests/unit/engine_capture*.test.mjs).
//
//  * dimensionAdapter(dim, env)   the CaptureWorld core/capture_plan.js casts its rays through (F21–F24): rays, light,
//                                 chunk probes, map colours and block names; a ray's excludeTypes keeps only the ids
//                                 this server knows (an id from a newer vanilla-data must never fail a whole re-cast).
//  * entitySnap(e)                one entity as the shutter sees it (getAABB, type, body yaw, name key, colour, chest
//                                 armour, fire).
//  * cameraEntities(…, view)      the entities of a picture: the nearest ENTITY_MAX IN VIEW (engine/entities.js — the
//                                 engine's `closest` cut counts every direction, so the query is wide and the picture's
//                                 cone picks; a crowd beside or behind the photographer never hides a mob in the frame).
//  * readSnapshot(ctx, env, p, s) EVERY read of the shutter tick (spec §6 step 2, §4): pose, FOV, clock, weather, biome,
//                                 underwater eye, build height, entities → { base (header fields), params (createCapture,
//                                 with the v0.2 capture rules CAPTURE_RULES) }.
//  * frameHeader(base, res, x)    the frame header v1 (spec §6), trimmed to 1 KB by core/codec.js fitHeader.
//  * createFrameEncoder(h, words) the v0.2 store record {"v":1,"h":…,"px":"R1:…"} (with "n" past one property) built a
//                                 few hundred plane bytes per step (so the capture job's last steps stay small units of
//                                 the shared slice, docs/engine-plan.md §8); byte-identical to core/codec.js
//                                 encodeStoreFrame (core/codec.js createStoreFrameEncoder, unit-tested).
//  * headerOf(record)             a stored frame's header without parsing its payload (the rewind's t0): a whole record,
//                                 the joined parts of one, or its part 0 alone (the header is always in part 0).
//  * weather: WX_PROPERTY (world DP filmcam:wx, kept by after.weatherChange, F22), weatherWord(), weatherOfEvent()
//    (the overworld's event, whatever case its dimension id has), readWeather().

import { FRAME_SIZES, createStoreFrameEncoder, fitHeader } from "../core/codec.js";
import { REACH_MAX } from "../core/reach.js";
import { forwardFromRotation } from "../core/raymath.js";
import { visibleEntities, SPECTATOR } from "./entities.js";
import { zoomCode, zoomFov } from "../core/zoom.js";
import { MODES, ZOOMS } from "../core/item_data.js";

/**
 * The capture size, 4:3 (v0.2: docs/v0.2-PLAN.md "Defaults", the owner's resolution question — 80×60 / 120×90 / 160×120
 * — is pending; one constant to flip). Used once core/codec.js stores that size (FRAME_SIZES; area Q adds 120×90 and
 * 160×120 with the multi-part store record); a build without it captures the codec's first size (80×60), never a
 * frame it can't store.
 */
export const CAPTURE_SIZE = Object.freeze({ w: 160, h: 120 });
const SIZES = /** @type {readonly { w: number, h: number }[]} */ (FRAME_SIZES);
const SIZE = SIZES.find((s) => s.w === CAPTURE_SIZE.w && s.h === CAPTURE_SIZE.h) ?? SIZES[0];
export const CAPTURE_W = SIZE.w;
export const CAPTURE_H = SIZE.h;
/** Entities the capture snapshots: the nearest 64 in the picture's view within 96 blocks (spec §6 step 2; v0.2: in view). */
export const ENTITY_RADIUS = 96;
export const ENTITY_MAX = 64;
/** The albedo palette version written into every header (ALBEDO_V1). */
export const HEADER_PAL = 1;
/** World dynamic property with the overworld weather ("clear" | "rain" | "thunder"), kept by after.weatherChange. */
export const WX_PROPERTY = "filmcam:wx";
/** Plane bytes the store-record encoder takes per step (R1: 4·w·h in all; ≈ 0.1–0.2 ms a step on emulated BDS). */
export const ENCODE_POSITIONS = 480;
/**
 * The v0.2 capture rules (docs/v0.2-PLAN.md "Defaults while the owner decides": on; each flag off = the v0.1 result,
 * bit-exact): plantPass — thin plants (short and tall grass, ferns, flowers, saplings, crops, vines) are see-through
 * where their texel columns are empty, and never drawn within a block of the lens; mobModels — the ~20 most common mobs
 * as simple box models (core/mobmodels.js), turned by their body yaw, instead of one box (a mob under 4 picture rows
 * tall stays a box: core/capture_plan.js MODEL_MIN_ROWS); adaptive — at ADAPTIVE_MIN_W
 * pixels wide and more, a half-resolution grid first, the pixels between equal grid neighbours copied (entities always
 * traced in full).
 */
export const CAPTURE_RULES = Object.freeze({ plantPass: true, mobModels: true, adaptive: true });
/** Adaptive sampling only from this picture width on (the spike measured it at 120×90 and 160×120). */
export const ADAPTIVE_MIN_W = 120;
/** The per-frame code's mode letter (spec §1 m: mode p|n|t + zoom 1|h|2|4|8). */
export const MODE_LETTER = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({ plain: "p", night: "n", thermal: "t" }));

const WATER_IDS = new Set(["minecraft:water", "minecraft:flowing_water"]);
const PLAYER = "minecraft:player";

/**
 * @typedef {import("../core/raymath.js").Vec3} Vec3
 * @typedef {import("../core/capture_plan.js").CaptureWorld} CaptureWorld
 * @typedef {import("../core/capture_plan.js").CaptureParams} CaptureParams
 * @typedef {import("../core/capture_plan.js").CaptureResult} CaptureResult
 * @typedef {import("../core/capture_plan.js").EntitySnap} EntitySnap
 * @typedef {import("./capture_env.js").CaptureEnv} CaptureEnv
 * @typedef {import("./registry.js").ShotRequest} ShotRequest
 * @typedef {"clear" | "rain" | "thunder"} Weather
 */
/**
 * The header fields read at the shutter (everything but the counters the capture produces).
 * @typedef {{
 *   w: number, h: number, mode: string, zoom: number, vfov: number, tele: number, dim: string, biome: string,
 *   tod: number, day: number, moon: number, wx: Weather, uw: number, eye: number[], yaw: number, pitch: number,
 *   by: string, byId: string, at: number, tick: number, av: string,
 * }} HeaderBase
 */

/** @param {number} v @param {number} [k] */
const round = (v, k = 100) => Math.round(v * k) / k;
/** @param {unknown} v @returns {v is number} */
const finite = (v) => typeof v === "number" && Number.isFinite(v);
/** @param {unknown} v @returns {v is Vec3} */
const isVec = (v) => !!v && typeof v === "object" && finite(/** @type {any} */ (v).x) && finite(/** @type {any} */ (v).y) && finite(/** @type {any} */ (v).z);

// ── weather ────────────────────────────────────────────────────────────────────

/**
 * The stored weather word of a WeatherType value ("Clear" | "Rain" | "Thunder"); anything else is "clear".
 * @param {unknown} v
 * @returns {Weather}
 */
export function weatherWord(v) {
    const s = typeof v === "string" ? v.toLowerCase() : "";
    return s === "rain" || s === "thunder" ? s : "clear";
}

/**
 * The weather word a weatherChange event carries for the OVERWORLD, or null for another dimension's event. The id is
 * compared without case: BDS 1.26.66.1 names the dimension "overworld" in the event of a /weather command (and of
 * Dimension.setWeather) but "Overworld", with a capital O, in the event of a change the weather cycle makes by itself —
 * the rain that starts and stops in every survival world (E2E 'capture: the weather'). An event that names no
 * dimension is taken for the overworld's.
 * @param {any} ev a WeatherChangeAfterEvent
 * @returns {Weather | null}
 */
export function weatherOfEvent(ev) {
    const d = ev?.dimension;
    if (typeof d === "string" && !d.toLowerCase().endsWith("overworld")) return null;
    return weatherWord(ev?.newWeather);
}

/**
 * The weather the world DP holds (unknown = clear, spec §6 step 2; corrected by the first weatherChange).
 * @param {{ get(key: string): unknown } | undefined} kv
 * @returns {Weather}
 */
export function readWeather(kv) {
    try {
        return weatherWord(kv?.get(WX_PROPERTY));
    } catch {
        return "clear";
    }
}

// ── the Dimension adapter (core/capture_plan.js CaptureWorld) ─────────────────

/** Block type ids this server knows (filled lazily by the adapters' excludeTypes filter). @type {Map<string, boolean>} */
const knownTypes = new Map();

/**
 * The ids of `list` this server knows (the same array when all of them are known).
 * @param {readonly string[]} list
 * @param {CaptureEnv | undefined} env
 * @returns {string[]}
 */
export function knownBlockTypes(list, env) {
    /** @type {string[] | null} */
    let out = null;
    for (let i = 0; i < list.length; i++) {
        const id = list[i];
        let ok = knownTypes.get(id);
        if (ok === undefined) {
            ok = env?.blockTypeExists ? env.blockTypeExists(id) === true : true;
            knownTypes.set(id, ok);
        }
        if (!ok && out === null) out = list.slice(0, i);
        else if (ok && out !== null) out.push(id);
    }
    return out ?? /** @type {string[]} */ (list);
}

/**
 * The CaptureWorld over a Dimension (F21–F24): getBlockFromRay (may throw for a hit in a not-ticking chunk: the core
 * catches it and counts a haze pixel), isChunkLoaded, the two light levels, the hit block's map_color (tinted blocks
 * only) and its localizationKey (the header's top list).
 * @param {any} dim a Dimension
 * @param {CaptureEnv} [env]
 * @returns {CaptureWorld}
 */
export function dimensionAdapter(dim, env) {
    return {
        getBlockFromRay(location, direction, options) {
            const o = options.excludeTypes ? { ...options, excludeTypes: knownBlockTypes(options.excludeTypes, env) } : options;
            return dim.getBlockFromRay(location, direction, o);
        },
        isChunkLoaded: (location) => dim.isChunkLoaded(location),
        getLightLevel: (location) => dim.getLightLevel(location),
        getSkyLightLevel: (location) => dim.getSkyLightLevel(location),
        mapColor: (hit) => /** @type {any} */ (hit.block).getComponent("minecraft:map_color")?.tintedColor,
        blockName: (hit) => /** @type {any} */ (hit.block).localizationKey,
    };
}

// ── entities ───────────────────────────────────────────────────────────────────

/**
 * One entity as the capture sees it (spec §6 step 2): its box (getAABB), type, body yaw (getRotation().y: what a mob's
 * model is turned by — its head may look up to ~75° away; a player's is the look yaw), name key, the minecraft:color
 * value (sheep, shulkers …), for players the name and the chest armour, whether it burns. null when it can't be read (it
 * vanished, or has no box).
 * @param {any} e an Entity
 * @returns {EntitySnap | null}
 */
export function entitySnap(e) {
    try {
        const typeId = String(e.typeId);
        const box = e.getAABB();
        if (!box || !isVec(box.center) || !isVec(box.extent)) return null;
        /** @type {EntitySnap} */
        const s = {
            typeId,
            center: { x: box.center.x, y: box.center.y, z: box.center.z },
            extent: { x: Math.abs(box.extent.x), y: Math.abs(box.extent.y), z: Math.abs(box.extent.z) },
            id: String(e.id),
        };
        try {
            const yaw = e.getRotation()?.y;
            if (finite(yaw)) s.yaw = yaw;
        } catch { /* no yaw: the model stays off for it (one box) */ }
        try {
            const k = e.localizationKey;
            if (typeof k === "string" && k) s.localizationKey = k;
        } catch { /* a key is optional */ }
        if (typeId === PLAYER) {
            try {
                s.name = String(e.name);
            } catch { /* optional */ }
            try {
                const chest = e.getComponent("minecraft:equippable")?.getEquipment(/** @type {any} */ ("Chest"));
                if (chest?.typeId) s.armor = String(chest.typeId);
            } catch { /* optional */ }
        } else {
            try {
                const c = e.getComponent("minecraft:color");
                if (c && Number.isInteger(c.value)) s.color = c.value;
            } catch { /* optional */ }
        }
        try {
            s.onFire = e.getComponent("minecraft:onfire") !== undefined;
        } catch { /* optional */ }
        return s;
    } catch {
        return null;
    }
}

export { SPECTATOR };

/**
 * The entities a camera can see near `origin` (spec §6 visibleEntities): no spectators, no item / orb / projectile /
 * cloud / lightning types (`hiddenTypes`), not `self`, not invisible, the nearest n — with a `view` (the picture: its
 * direction, FOV and aspect) the nearest n IN VIEW, so a crowd beside or behind the photographer never pushes a mob in
 * the frame out of the list (v0.2). The query itself is engine/entities.js visibleEntities, the one ctx.visibleEntities
 * runs too (B had its own copy while the shared query still passed excludeGameModes: [Spectator], which drops EVERY
 * non-player entity — F45): a wide `closest`, one location read each, the picture's cone, then the full reads;
 * spectators are filtered in JavaScript, never by the engine query.
 * @param {any} dim
 * @param {Vec3} origin
 * @param {number} radius
 * @param {number} n
 * @param {any} self
 * @param {readonly string[]} hiddenTypes
 * @param {import("./entities.js").EntityView} [view]
 * @returns {any[]}
 */
export function cameraEntities(dim, origin, radius, n, self, hiddenTypes, view) {
    return visibleEntities(dim, origin, radius, n, { self: self ?? undefined, hiddenTypes, view });
}

// ── the shutter tick ───────────────────────────────────────────────────────────

/**
 * The FOV a shot was taken with: the ShotRequest's vfov when it is sane, else zoomFov(zoom).
 * @param {ShotRequest} shot
 * @param {number} zoom
 */
export function shotFov(shot, zoom) {
    const v = shot?.vfov;
    return finite(v) && v > 1 && v < 179 ? v : zoomFov(zoom);
}

/**
 * The per-frame code (spec §1 m) of a mode and zoom, e.g. "n2" = Night view 2×.
 * @param {string} mode
 * @param {number} zoom
 */
export function shotCode(mode, zoom) {
    return (MODE_LETTER[mode] ?? "p") + (zoomCode(zoom) ?? "1");
}

/** @param {any} block */
function isWaterAt(block) {
    try {
        if (!block) return false;
        if (WATER_IDS.has(block.typeId)) return true;
        return block.isWaterlogged === true;
    } catch {
        return false;
    }
}

/**
 * Every read of the shutter tick (spec §6 step 2; §4: the pose of the shutter tick): the job's start() only runs
 * createCapture on what this returns, however late it starts. Entities: cameraEntities with the picture's view (the
 * ctx.visibleEntities query; spectators filtered in JavaScript, F45).
 * @param {{ now(): number, version: string, kv: { get(key: string): unknown } }} ctx
 * @param {CaptureEnv} env
 * @param {any} player
 * @param {ShotRequest} shot
 * @returns {{ base: HeaderBase, params: CaptureParams, dim: any, head: Vec3 }}
 */
export function readSnapshot(ctx, env, player, shot) {
    const dim = player.dimension;
    const h = player.getHeadLocation();
    const head = { x: h.x, y: h.y, z: h.z };
    const origin = isVec(shot?.origin) ? { x: shot.origin.x, y: shot.origin.y, z: shot.origin.z } : head;
    const rot = player.getRotation();
    const yaw = finite(rot?.y) ? rot.y : 0, pitch = finite(rot?.x) ? rot.x : 0;
    const mode = MODES.includes(/** @type {any} */ (shot?.mode)) ? shot.mode : "plain";
    const zoom = ZOOMS.includes(shot?.zoom) ? shot.zoom : 1;
    const vfov = shotFov(shot, zoom);
    /** @param {() => number} f @param {number} d */
    const clock = (f, d) => {
        try {
            const v = f();
            return finite(v) ? v : d;
        } catch {
            return d;
        }
    };
    let biome = "";
    try {
        biome = String(dim.getBiome(head)?.id ?? "");
    } catch { /* unknown biome: the caption shows none */ }
    let eyeBlock;
    try {
        eyeBlock = dim.getBlock(head);
    } catch { /* unloaded: dry */ }
    const uw = isWaterAt(eyeBlock);
    let waterTint;
    if (uw) {
        try {
            waterTint = eyeBlock.getComponent("minecraft:map_color")?.tintedColor;
        } catch { /* the table's water colour */ }
    }
    let heightRange;
    try {
        const r = dim.heightRange;
        if (r && finite(r.min) && finite(r.max)) heightRange = { min: r.min, max: r.max };
    } catch { /* no sky rule above the build height */ }
    /** @type {EntitySnap[]} */
    const entities = [];
    // the picture's own view (the pose and FOV of this tick, the capture's aspect): its entities are the nearest IN it
    const view = { dir: forwardFromRotation(yaw, pitch), vfov, aspect: CAPTURE_W / CAPTURE_H };
    for (const e of cameraEntities(dim, origin, ENTITY_RADIUS, ENTITY_MAX, player, env.hiddenEntityTypes ?? [], view)) {
        const s = entitySnap(e);
        if (s) entities.push(s);
    }
    const tick = ctx.now();
    /** @type {HeaderBase} */
    const base = {
        w: CAPTURE_W, h: CAPTURE_H, mode, zoom, vfov: round(vfov), tele: shot?.tele ? 1 : 0, dim: String(dim.id), biome,
        tod: clock(env.timeOfDay, 6000), day: clock(env.day, 0), moon: clock(env.moonPhase, 0), wx: readWeather(ctx.kv),
        uw: uw ? 1 : 0, eye: [round(origin.x), round(origin.y), round(origin.z)], yaw: round(yaw), pitch: round(pitch),
        by: String(player.name), byId: String(player.id), at: clock(env.absoluteTime, tick), tick, av: String(ctx.version),
    };
    /** @type {CaptureParams} */
    const params = {
        origin, yaw, pitch, w: CAPTURE_W, h: CAPTURE_H, vfov, maxReach: REACH_MAX, uw, entities,
        plantPass: CAPTURE_RULES.plantPass, mobModels: CAPTURE_RULES.mobModels, adaptive: CAPTURE_RULES.adaptive && CAPTURE_W >= ADAPTIVE_MIN_W,
    };
    if (heightRange) params.heightRange = heightRange;
    if (waterTint) params.waterTint = waterTint;
    return { base, params, dim, head };
}

// ── the header and the store record ────────────────────────────────────────────

/**
 * The frame header v1 (spec §6): the shutter's fields, the capture's counters (top, mobs, who), the shortest reach a
 * ray had (96 = all of the scene within loaded chunks) and the capture's wall time; lists trimmed to 1 KB (fitHeader).
 * @param {HeaderBase} base
 * @param {{ top: [string, number][], mobs: [string, number][], who: [string, number][] }} counters
 * @param {{ reach: number, ms: number }} extra
 * @returns {Record<string, any>}
 */
export function frameHeader(base, counters, extra) {
    return fitHeader({
        v: 1, w: base.w, h: base.h, pal: HEADER_PAL, mode: base.mode, zoom: base.zoom, vfov: base.vfov, tele: base.tele,
        dim: base.dim, biome: base.biome, tod: base.tod, day: base.day, moon: base.moon, wx: base.wx, uw: base.uw,
        eye: base.eye, yaw: base.yaw, pitch: base.pitch, by: base.by, byId: base.byId, at: base.at, tick: base.tick,
        reach: finite(extra.reach) ? round(Math.max(0, Math.min(REACH_MAX, extra.reach)), 10) : REACH_MAX,
        top: counters.top, mobs: counters.mobs, who: counters.who,
        ms: finite(extra.ms) ? Math.max(0, Math.round(extra.ms)) : 0, av: base.av,
    });
}

/**
 * The store record of a frame, built ENCODE_POSITIONS plane bytes per step() (core/codec.js createStoreFrameEncoder): the
 * v0.2 R1 record {"v":1,"h":header,"px":"R1:…"} — with "n" when it needs more than one property (film_store writes its
 * parts) — exactly what core/codec.js encodeStoreFrame(header, words) returns. The header is validated at once
 * (RangeError: v1, an allowed size, ≤ 1 KB), the words too (RangeError: w·h uint32 words; a Uint32Array isn't re-checked).
 * @param {Record<string, any>} header
 * @param {ArrayLike<number>} words
 * @param {number} [positionsPerStep]
 * @returns {{ step(): boolean, readonly done: boolean, record(): string | undefined, readonly steps: number }}
 */
export function createFrameEncoder(header, words, positionsPerStep = ENCODE_POSITIONS) {
    const enc = createStoreFrameEncoder(header, words);
    const per = Math.max(1, Math.floor(positionsPerStep) || ENCODE_POSITIONS);
    return {
        step: () => enc.step(per),
        get done() {
            return enc.done;
        },
        record: () => enc.record(),
        get steps() {
            return enc.steps;
        },
    };
}

/** The start of a store record up to its header: v0.1 / single-part {"v":1,"h":…, a multi-part record {"v":1,"n":N,"h":…. */
const RECORD_HEAD_RE = /^\{"v":1,(?:"n":[1-9],)?"h":/;

/**
 * A stored frame record's header, read from the JSON text before the payload (no parse of the payload), or null. Works on
 * a whole record, the joined parts of one, or part 0 alone (the header always lies in part 0).
 * @param {unknown} record
 * @returns {Record<string, any> | null}
 */
export function headerOf(record) {
    if (typeof record !== "string") return null;
    const m = RECORD_HEAD_RE.exec(record.slice(0, 20));
    if (!m) return null;
    const k = record.indexOf(',"px":"', m[0].length);
    if (k < 0) return null;
    try {
        const h = JSON.parse(record.slice(m[0].length, k));
        return h && typeof h === "object" && !Array.isArray(h) ? h : null;
    } catch {
        return null;
    }
}
