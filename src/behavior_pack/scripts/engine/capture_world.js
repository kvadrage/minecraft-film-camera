// Film Camera — engine/capture_world.js: area B's glue between the game objects and the capture core (spec §6). Two cores can
// take a picture, PHOTO_CORE says which: core/photo/capture.js (v0.3's new drawing, docs/v0.3-PLAN.md) or core/capture_plan.js
// (0.2.1's, with far land).
// No @minecraft/server import: the Dimension, the Player and the entities come in as arguments, the world clock through
// the CaptureEnv (engine/capture_env.js), so node:test drives everything here with fakes (tests/unit/engine_capture*.test.mjs).
//
//  * dimensionAdapter(dim, env)   the CaptureWorld a core casts its rays through (F21–F24): rays, light,
//                                 chunk probes, map colours and block names; a ray's excludeTypes keeps only the ids
//                                 this server knows (an id from a newer vanilla-data must never fail a whole re-cast).
//  * entitySnap(e)                one entity as the shutter sees it (getAABB, type, body yaw, name key, colour, chest
//                                 armour, fire).
//  * cameraEntities(…, view)      the entities of a picture: the nearest ENTITY_MAX IN VIEW (engine/entities.js — the
//                                 engine's `closest` cut counts every direction, so the query is wide and the picture's
//                                 cone picks; a crowd beside or behind the photographer never hides a mob in the frame).
//  * farOutlook(ctx, env, player) the far land a picture in the player's direction would find now (the status page).
//  * readSnapshot(ctx, env, p, s) EVERY read of the shutter tick (spec §6 step 2, §4): pose, FOV, clock, weather, biome,
//                                 underwater eye, build height, entities → { base (header fields), params (createCapture;
//                                 maxReach: FAR_REACH where far land may be read, core/far_read.js farRefusal), far (why it
//                                 may not, or null) }. For the new core the pose is rounded HERE, once, to the header's 4
//                                 decimals: the rays go out from the very numbers the film is developed with.
//  * frameHeader(base, res, x)    the frame header v1 (spec §6), trimmed to 1 KB by core/codec.js fitHeader; `set`: the setting
//                                 the new core shot it with.
//  * filmRecordSteps(h, res, c)   the new core's store record {"v":1,"h":…,"px":"F1:…"} in small steps.
//  * createFrameEncoder(h, words) the v0.2 store record {"v":1,"h":…,"px":"R1:…"} (with "n" past one property) built a
//                                 few hundred plane bytes per step (so the capture job's last steps stay small units of
//                                 the shared slice, docs/engine-plan.md §8); byte-identical to core/codec.js
//                                 encodeStoreFrame (core/codec.js createStoreFrameEncoder, unit-tested).
//  * headerOf(record)             a stored frame's header without parsing its payload (the rewind's t0): a whole record,
//                                 the joined parts of one, or its part 0 alone (the header is always in part 0).
//  * weather: WX_PROPERTY (world DP filmcam:wx, kept by after.weatherChange, F22), weatherWord(), weatherOfEvent()
//    (the overworld's event, whatever case its dimension id has), readWeather(); skyWeather() / shutterWeather(): by day
//    the open sky's own light tells the weather, and the shutter believes it before the stored word — the engine fires no
//    weatherChange when a night's sleep ends the rain.

import { FRAME_SIZES, STORE_RECORD_MAX, createStoreFrameEncoder, fitHeader, utf8Bytes } from "../core/codec.js";
import { warmMaterials } from "../core/capture_plan.js";
import { warmCapture } from "../core/photo/capture.js";
import { filmSteps } from "../core/photo/film.js";
import { PHOTO_SETTING } from "../core/photo/settings.js";
import { warmSteps } from "../core/photo/tiles.js";
import { REACH_MAX, FAR_REACH, LAND_REACH } from "../core/reach.js";
import { farRefusal, asksForLand } from "../core/far_read.js";
import { farAhead } from "./far_reader.js";
import { forwardFromRotation } from "../core/raymath.js";
import { visibleEntities, SPECTATOR } from "./entities.js";
import { zoomCode, zoomFov } from "../core/zoom.js";
import { MODES, ZOOMS } from "../core/item_data.js";

/**
 * The core the shutter shoots with: "photo" — v0.3's (its size and its options: core/photo/settings.js PHOTO_SETTING; the film's
 * text is `F1:`) —, "plan" — 0.2.1's with far land (CAPTURE_SIZE, the rules below, `R1:`). The way back while the new one is
 * tried out: the readers of both formats stay, whatever this says. A frame is developed by what its own record holds.
 * @type {"photo" | "plan"}
 */
export const PHOTO_CORE = "photo";
/**
 * The old core's capture size, 4:3 (v0.2: docs/v0.2-PLAN.md "Defaults", the owner's resolution question — 80×60 / 120×90 / 160×120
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
/**
 * The times of day (ticks) at which the open sky's light tells the weather apart, and its lowest value for each
 * weather there (skyWeather). BDS 1.26.66.1 (review probes of 2026-12-17: every 500 ticks round the clock, every 50
 * around dawn and dusk; one run each, the weather settled for 125 ticks): from 0 to 12000 the sky light of the open sky
 * is 15 when clear, 12 in rain and 10 in a thunderstorm (9 within 50 ticks of both ends); after 12000 dusk darkens it
 * (clear: 14 at 12050, 12 at 12500, 9 at 13000), at night it is 4 in every weather, and dawn ends at 0. After a weather
 * change it moves by 1 about every 30 ticks (clear → rain: 15 → 12 in 90 ticks), so for a few seconds it reads the
 * weather the sky still shows.
 */
export const SKY_WX = Object.freeze({ from: 0, to: 12000, clear: 14, rain: 11, thunder: 8, settled: 15 });
/** Plane bytes the store-record encoder takes per step (R1: 4·w·h in all; ≈ 0.1–0.2 ms a step on emulated BDS). */
export const ENCODE_POSITIONS = 480;
/**
 * The v0.2 capture rules (docs/v0.2-PLAN.md "Defaults while the owner decides": on; each flag off = the v0.1 result,
 * bit-exact) — these and the flags after them are core/capture_plan.js's; the new core is always shot with all of them on, its
 * films are not compared with v0.1's: plantPass — thin plants (short and tall grass, ferns, flowers, saplings, crops, vines) are see-through
 * where their texel columns are empty, and never drawn within a block of the lens; mobModels — the ~20 most common mobs
 * as simple box models (core/mobmodels.js), turned by their body yaw, instead of one box (a mob under 4 picture rows
 * tall stays a box: core/capture_plan.js MODEL_MIN_ROWS); adaptive — at ADAPTIVE_MIN_W
 * pixels wide and more, a half-resolution grid first, the pixels between equal grid neighbours copied (entities always
 * traced in full).
 */
export const CAPTURE_RULES = Object.freeze({ plantPass: true, mobModels: true, adaptive: true });
/**
 * The add-on's own blocks in their own colours (core/capture_plan.js `ownBlocks`: the Darkroom Table — sides and top —
 * and the Photo Frame — by what hangs in it — from OWN_BLOCK_COLORS, an override beside the frozen vanilla table)
 * instead of an unknown id's map colour or mid-grey — and no 'block ids without a colour' log line for them. No owner
 * question hangs on it, so it is no CAPTURE_RULES entry; off = the v0.1 result, bit-exact, like those.
 */
export const CAPTURE_OWN_BLOCKS = true;
/**
 * The biome-tinted plants and leaves as the retail game shows them (core/capture_plan.js `biomeTints`, 2026-12-17: tall
 * grass, large ferns, bushes and sugar cane in the grass tint of their ground — the engine gives them no map_color —, birch
 * and spruce leaves in their map_color tint, a tinted leaf's east/west faces shaded like its north/south ones (LEAF_FACES:
 * the trees green on every face, the owner's decision of 2026-12-17), the grass-tinted sprites lit like the ground). A fix
 * of the colours, no owner question: no CAPTURE_RULES entry; off = the v0.1 result, bit-exact, like those.
 */
export const CAPTURE_BIOME_TINTS = true;
/**
 * The blocks, leaves, plants and water in the retail game's colours (core/capture_plan.js `materials`, 2026-12-18: the
 * calib-mat calibration) — the entries the game's textures come nearest as core/develop.js draws them: blocks a shared
 * map colour misses (MATERIAL_BLOCKS: terracotta, bricks, hay, the grass block's dirt-like sides …), sand's flatter sides,
 * flowers with their petals over their stems (PLANT_COLORS), every tinted leaf kind per face in the game's yellow-green
 * and green on every face (LEAF_TEXTURE, LEAF_SHADE), cherry and pale oak leaves, sugar cane, and water in the game's
 * own colour with the floor showing through a block or two (WATER_HSV, WATER_SURFACE_MIX). A fix of the colours, no owner
 * question: no CAPTURE_RULES entry; off = the 0.2.0 result, bit-exact, like those. It builds on biomeTints (the tinted
 * leaves and sugar cane follow the tints that rule reads).
 */
export const CAPTURE_MATERIALS = true;
/**
 * A struck face whose cell in front is closed takes the light of the cell the ray came through (core/capture_plan.js
 * `rayLight`): no black cells on doors beside a wall, on plants at the foot of a step and on the edges of ground and water. A fix,
 * no owner question: no CAPTURE_RULES entry; off = the 0.2.1 result, bit-exact, like those.
 */
export const CAPTURE_RAY_LIGHT = true;
/** Ticks after the capture area's install before what a photo needs once is built (out of the load's busy ticks). */
export const WARM_DELAY_TICKS = 20;
/** What the warm-up may take of a tick, in ms (one step more, as every slice). */
export const WARM_MS = 5;
/** What the first photo of a script instance would otherwise build inside its own steps: the capture's tables, then the pattern tiles a
 * development draws with (core/photo/tiles.js), a tile at a time. @returns {Generator<undefined, void>} */
function* photoWarmth() {
    warmCapture();
    yield;
    yield* warmSteps();
}
/**
 * Builds the tables of the core in use WARM_DELAY_TICKS after the capture area's install (engine/capture_engine.js), so that no capture
 * builds one inside a pixel's step (a slice cannot split a pixel) and the first development is no slower than the others. The new core's
 * take about a tenth of a second in all on a slow host: WARM_MS a tick, and none of it in a tick the work queue has a job for. A photo
 * before the end is the same photo — it builds what it needs itself.
 * @param {{ later(ticks: number, fn: () => void, tag?: string): unknown, runInterval(fn: () => void, ticks: number, tag?: string): number,
 *   clearRun(id: number): void, clock(): number, error(where: string, err: unknown): void, queue: { jobs(): readonly unknown[] } }} ctx
 * @param {"photo" | "plan"} [core]
 */
export function scheduleWarmup(ctx, core = PHOTO_CORE) {
    ctx.later(WARM_DELAY_TICKS, () => {
        if (core === "plan") {
            if (CAPTURE_MATERIALS) warmMaterials();
            return;
        }
        const steps = photoWarmth();
        const id = ctx.runInterval(() => {
            if (ctx.queue.jobs().length > 0) return;
            const t0 = ctx.clock();
            try {
                do {
                    if (steps.next().done) {
                        ctx.clearRun(id);
                        return;
                    }
                } while (ctx.clock() - t0 < WARM_MS);
            } catch (e) {
                ctx.clearRun(id); // an interval that throws is never taken off by the engine (F34)
                ctx.error("B warm", e);
            }
        }, 1, "B warm");
    }, "B warm");
}
/** Adaptive sampling only from this picture width on (the spike measured it at 120×90 and 160×120). */
export const ADAPTIVE_MIN_W = 120;
/** The per-frame code's mode letter (spec §1 m: mode p|n|t + zoom 1|h|2|4|8). */
export const MODE_LETTER = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({ plain: "p", night: "n", thermal: "t" }));

const WATER_IDS = new Set(["minecraft:water", "minecraft:flowing_water"]);
const PLAYER = "minecraft:player";

/**
 * @typedef {import("../core/raymath.js").Vec3} Vec3
 * @typedef {import("../core/photo/capture.js").CaptureWorld} CaptureWorld
 * @typedef {import("../core/capture_plan.js").CaptureParams & { air?: any, landReach?: number }} CaptureParams  both cores'; air, landReach: the new core's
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
 *   by: string, byId: string, at: number, tick: number, av: string, set?: number,
 * }} HeaderBase
 *   set: the photo setting of a frame the new core shoots (core/photo/settings.js); without it the old core does.
 */

/** @param {number} v @param {number} [k] */
const round = (v, k = 100) => Math.round(v * k) / k;
/** The new core's pose in the header: 4 decimals (docs/v0.3-PLAN.md section 2), a tenth of a millimetre. */
const POSE_DECIMALS = 1e4;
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

/**
 * The weather the open sky's light shows at a time of day, or null when the light cannot tell: outside the day
 * (SKY_WX.from … to), without a reading, or a light below every weather's (the read was no open sky).
 * @param {unknown} tod world.getTimeOfDay()
 * @param {unknown} light the sky light level of the open sky (0 … 15)
 * @returns {Weather | null}
 */
export function skyWeather(tod, light) {
    if (!finite(tod) || !finite(light) || tod < SKY_WX.from || tod > SKY_WX.to) return null;
    if (light >= SKY_WX.clear) return "clear";
    if (light >= SKY_WX.rain) return "rain";
    return light >= SKY_WX.thunder ? "thunder" : null;
}

/**
 * The sky light of the open sky over `at` in the overworld, or null: the brightest of the world's top layer and the
 * layer above it (BDS 1.26.66.1: a read above the build height returns the open sky's light; a block at the very top
 * reads 0 inside it). Other dimensions have no sky light (0) and no weather: null.
 * @param {any} dim a Dimension
 * @param {Vec3} at
 * @param {{ min: number, max: number } | undefined} heightRange
 * @returns {number | null}
 */
export function openSkyLight(dim, at, heightRange) {
    let id = "";
    try {
        id = String(dim.id);
    } catch { /* no id: no sky */ }
    if (!heightRange || !id.toLowerCase().endsWith("overworld")) return null;
    /** @type {number | null} */
    let best = null;
    for (const y of [heightRange.max - 1, heightRange.max]) {
        try {
            const v = dim.getSkyLightLevel({ x: at.x, y, z: at.z });
            if (finite(v) && (best === null || v > best)) best = v;
        } catch { /* no reading there */ }
    }
    return best;
}

/**
 * The weather of a shutter tick: what the open sky shows when it can tell (skyWeather: the overworld, by day), else the
 * stored word. The stored word comes from after.weatherChange, and the engine fires none when the players sleep through
 * the rain: the night is skipped, the sky is clear, the word still says "rain" (BDS 1.26.66.1, 3 of 3 probes: rain and
 * thunder, daylight cycle on and off) — until the next change of the weather, which can be days away. So a clear sky by
 * day also puts "clear" back into the world DP (the one write of the shutter tick's reads: the next night's pictures
 * read the word) — only at the full light of a settled clear sky (SKY_WX.settled: a rain that has just begun leaves the
 * sky at 15 for its first 30 ticks, a wrong word then is the risk taken; at 14 it is fading one way or the other). Rain
 * or thunder seen in the sky go into the header only: just after a rain's end the sky is still dark for a few seconds,
 * and a word written then would be wrong all night.
 * @param {{ kv?: { get(key: string): unknown, set?(key: string, value: any): unknown } }} ctx
 * @param {unknown} tod world.getTimeOfDay(), or null when it could not be read
 * @param {number | null} light openSkyLight()
 * @returns {Weather}
 */
export function shutterWeather(ctx, tod, light) {
    const stored = readWeather(ctx.kv);
    const sky = skyWeather(tod, light);
    if (!sky) return stored;
    if (sky === "clear" && stored !== "clear" && /** @type {number} */ (light) >= SKY_WX.settled) {
        try {
            ctx.kv?.set?.(WX_PROPERTY, "clear");
        } catch { /* the header is right all the same */ }
    }
    return sky;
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
 * only), its localizationKey (the header's top list), one of its states (once per cell: which way a stair, a log or a
 * fence gate looks, the Photo Frame's filmcam:pic) and the block at a cell with its map_color (tintAt: the ground
 * under a tall grass, once per plant cell; getBlock may throw in an unloaded chunk — the core catches it).
 * blockAt: the block of a cell beside a struck one (does the fence go on there, is there air behind a leaf's hole). Air is an
 * answer like any block; undefined = not known (land that does not tick, outside the build height, a refused read).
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
        blockState: (hit, name) => /** @type {any} */ (hit.block).permutation.getState(name),
        tintAt: (location) => {
            const b = dim.getBlock(location);
            return b ? { typeId: String(b.typeId), tinted: b.getComponent("minecraft:map_color")?.tintedColor } : undefined;
        },
        blockAt: (location) => {
            try {
                const b = dim.getBlock(location);
                return b ? { typeId: String(b.typeId), getState: (name) => b.permutation.getState(name) } : undefined;
            } catch {
                return undefined;
            }
        },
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
 * The weather is shutterWeather's: the sky's own by day, else the stored word.
 * Whether the picture may look for far land is decided here too (`far`: why not, or null); reading it is the job's.
 * @param {{ now(): number, version: string, kv: { get(key: string): unknown, set?(key: string, value: any): unknown }, settings?: { get(): any } }} ctx
 * @param {CaptureEnv} env
 * @param {any} player
 * @param {ShotRequest} shot
 * @param {"photo" | "plan"} [core] the core the picture is for: its size, and how fine the pose is
 * @returns {{ base: HeaderBase, params: CaptureParams, dim: any, head: Vec3, far: import("../core/far_read.js").FarRefusal | null }}
 */
export function readSnapshot(ctx, env, player, shot, core = PHOTO_CORE) {
    const photo = core === "photo";
    const [W, H] = photo ? PHOTO_SETTING.rays : [CAPTURE_W, CAPTURE_H];
    // the new film's hit points are computed again from the header when it is developed: the rays take the header's own numbers
    const kept = photo ? (/** @type {number} */ v) => round(v, POSE_DECIMALS) : (/** @type {number} */ v) => v;
    const dim = player.dimension;
    const h = player.getHeadLocation();
    const head = { x: h.x, y: h.y, z: h.z };
    const from = isVec(shot?.origin) ? shot.origin : head;
    const origin = { x: kept(from.x), y: kept(from.y), z: kept(from.z) };
    const rot = player.getRotation();
    const yaw = finite(rot?.y) ? kept(rot.y) : 0, pitch = finite(rot?.x) ? kept(rot.x) : 0;
    const mode = MODES.includes(/** @type {any} */ (shot?.mode)) ? shot.mode : "plain";
    const zoom = ZOOMS.includes(shot?.zoom) ? shot.zoom : 1;
    const vfov = kept(shotFov(shot, zoom));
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
    const view = { dir: forwardFromRotation(yaw, pitch), vfov, aspect: W / H };
    for (const e of cameraEntities(dim, origin, ENTITY_RADIUS, ENTITY_MAX, player, env.hiddenEntityTypes ?? [], view)) {
        const s = entitySnap(e);
        if (s) entities.push(s);
    }
    const tick = ctx.now();
    const tod = clock(env.timeOfDay, Number.NaN); // NaN: the time could not be read (the header then says noon)
    const written = photo ? (/** @type {number} */ v) => v : round;
    /** @type {HeaderBase} */
    const base = {
        w: W, h: H, mode, zoom, vfov: written(vfov), tele: shot?.tele ? 1 : 0, dim: String(dim.id), biome,
        tod: finite(tod) ? tod : 6000, day: clock(env.day, 0), moon: clock(env.moonPhase, 0),
        wx: shutterWeather(ctx, tod, openSkyLight(dim, origin, heightRange)),
        uw: uw ? 1 : 0, eye: [written(origin.x), written(origin.y), written(origin.z)], yaw: written(yaw), pitch: written(pitch),
        by: String(player.name), byId: String(player.id), at: clock(env.absoluteTime, tick), tick, av: String(ctx.version),
    };
    if (photo) base.set = PHOTO_SETTING.id;
    const far = farRefusal({ dim: base.dim, wx: base.wx, uw, captureLoad: ctx.settings?.get().captureLoad });
    const rules = photo ? { plantPass: true, mobModels: true, adaptive: true, ownBlocks: true, biomeTints: true, materials: true, air: PHOTO_SETTING.air } : {
        plantPass: CAPTURE_RULES.plantPass, mobModels: CAPTURE_RULES.mobModels, adaptive: CAPTURE_RULES.adaptive && CAPTURE_W >= ADAPTIVE_MIN_W,
        ownBlocks: CAPTURE_OWN_BLOCKS, biomeTints: CAPTURE_BIOME_TINTS, materials: CAPTURE_MATERIALS,
        rayLight: CAPTURE_RAY_LIGHT,
    };
    /** @type {CaptureParams} */
    const params = { origin, yaw, pitch, w: W, h: H, vfov, maxReach: far ? REACH_MAX : FAR_REACH, uw, entities, ...rules };
    if (photo && asksForLand({ dim: base.dim, uw, captureLoad: ctx.settings?.get().captureLoad })) params.landReach = LAND_REACH;
    if (heightRange) params.heightRange = heightRange;
    if (waterTint) params.waterTint = waterTint;
    // the header's fields the frame's light and haze come from: the old core keeps its leaf picks green in them, the new one asks
    // where the light stands
    params.sky = { dim: base.dim, biome: base.biome, tod: base.tod, wx: base.wx, uw: base.uw, yaw: base.yaw, pitch: base.pitch };
    return { base, params, dim, head, far };
}

/**
 * What a picture in the player's direction would find now: how many blocks of land that way are in the host's memory (level,
 * at most FAR_REACH; the chunk test alone, no copy), or why it would not look. For the status page.
 * @param {{ kv: { get(key: string): unknown }, settings?: { get(): any } }} ctx @param {CaptureEnv} env @param {any} player
 * @returns {number | import("../core/far_read.js").FarRefusal}
 */
export function farOutlook(ctx, env, player) {
    const dim = player.dimension, eye = player.getHeadLocation(), height = dim.heightRange;
    let eyeBlock;
    try {
        eyeBlock = dim.getBlock(eye);
    } catch { /* unloaded: dry */ }
    const wx = skyWeather(env.timeOfDay(), openSkyLight(dim, eye, height)) ?? readWeather(ctx.kv);
    return farRefusal({ dim: String(dim.id), wx, uw: isWaterAt(eyeBlock), captureLoad: ctx.settings?.get().captureLoad })
        ?? farAhead(dimensionAdapter(dim, env), height, eye, player.getRotation().y);
}

// ── the header and the store record ────────────────────────────────────────────

/**
 * The frame header v1 (spec §6): the shutter's fields, the capture's counters (top, mobs, who), the shortest reach a
 * ray had (108, or 96 where far land is not read = all of the scene within reach was there) and the capture's wall time; lists trimmed to 1 KB (fitHeader).
 * @param {HeaderBase} base
 * @param {{ top: [string, number][], mobs: [string, number][], who: [string, number][] }} counters
 * @param {{ reach: number, ms: number }} extra
 * @returns {Record<string, any>}
 */
export function frameHeader(base, counters, extra) {
    return fitHeader({
        v: 1, w: base.w, h: base.h, ...(base.set === undefined ? {} : { set: base.set }), pal: HEADER_PAL, mode: base.mode, zoom: base.zoom, vfov: base.vfov, tele: base.tele,
        dim: base.dim, biome: base.biome, tod: base.tod, day: base.day, moon: base.moon, wx: base.wx, uw: base.uw,
        eye: base.eye, yaw: base.yaw, pitch: base.pitch, by: base.by, byId: base.byId, at: base.at, tick: base.tick,
        reach: finite(extra.reach) ? round(Math.max(0, Math.min(FAR_REACH, extra.reach)), 10) : REACH_MAX,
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

/** What a store record holds beside its header and its payload: {"v":1,"n":9,"h": , ,"px":" and "} . */
const RECORD_SIGNS = 26;
/**
 * The store record of a photo the new core shot, in small steps: the film's text (core/photo/film.js filmSteps: the farthest thin things
 * go until it fits the four parts a frame may take), then the record. Throws a RangeError where even the surfaces do not fit: such a
 * frame is lost like any other the job cannot finish.
 * @param {Record<string, any>} header frameHeader()'s: every field is final, the text is checked against them
 * @param {{ rec: any }} result core/photo/capture.js captureResult's
 * @param {(header: Record<string, any>, px: string) => string} encodeFilmRecord core/codec.js's
 * @param {(header: Record<string, any>, result: { rec: any }, room: number) => Generator<undefined, string | null>} [text] tests only
 * @returns {Generator<undefined, string>}
 */
export function* filmRecordSteps(header, result, encodeFilmRecord, text = filmSteps) {
    const room = STORE_RECORD_MAX - utf8Bytes(JSON.stringify(header)) - RECORD_SIGNS;
    const px = yield* text(header, result, room);
    if (px === null) throw new RangeError(`the photo needs more than the ${room} bytes a frame may take`);
    return encodeFilmRecord(header, px);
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
