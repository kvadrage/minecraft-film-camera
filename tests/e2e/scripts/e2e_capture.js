// E2E tests of the capture and the film (spec §6, §7, §14; P4; v0.2 docs/v0.2-PLAN.md S: the instant shutter, 3 pending
// captures per player, the frame reserved on the film at the shutter, the sound, the rewind that waits). Every test name
// starts with "capture: "; everything is built in ZONES.capture (x 0..31, z 32..63, inside the ticking area) and removed
// again — except the unloaded-edge test's wall, x 0..31 at z 100 straight south of the zone (in its photographer's own
// ticking circle, removed while the photographer still stands). The tests call ENGINE.capture.shutter / ENGINE.film.*
// exactly as the viewfinder's reducer and camera menu do, with a ShotRequest of the pose (spec §4: the FOV of the zoom,
// tele false). Since 0.3 a shot is a film of the new drawing (engine/capture_world.js PHOTO_CORE; e2e_photo.js): the tests
// that judge pixel words by 0.2.1's rules run on its core (onPlan: CAPTURE_W×CAPTURE_H words, today's far land and shutter
// around it), all others read whichever form the shutter stores (e2e_fixtures.js openFrame).
import { world, system, ItemStack, Direction, GameMode } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, cmd, Y, ZONES, spawnSim, captureStart, captureEnd, proveCapture, captured,
    actionbarWith, CAPTURE, scriptedStart, scriptedEnd, drive, confirmYes, confirmNo, proveChat, chatWith, CHAT, forms as recordedForms,
    persist, hasKey, chats, engineErrorCount, engineErrorsSince,
} from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, exposedFilm, fillInventory, give, openFrame, listedMobs } from "./e2e_fixtures.js";
import { __captureTest } from "./engine/capture_engine.js";
import { __filmTest } from "./engine/film_engine.js";
import { SHUTTER_SOUND, WINDER_SOUND, WINDER_DELAY_TICKS, SHUTTER_NEAR_VOLUME, CLICK_HOLD_TICKS } from "./engine/capture_area.js";
import { WX_PROPERTY, headerOf, dimensionAdapter, cameraEntities, entitySnap, readSnapshot, weatherOfEvent, openSkyLight, skyWeather, CAPTURE_W, CAPTURE_H, ENTITY_MAX, ENTITY_RADIUS } from "./engine/capture_world.js";
import { CAMERA_QUERY_MAX, BOX_REACH, LARGE_TYPES } from "./engine/entities.js";
import { MC_ENV } from "./engine/capture_env.js";
import { createFarLand } from "./engine/far_reader.js";
import { decodeStoreFrame, encodeStoreFrame, encodeStoreFrameW1, storeRecordParts, utf8Bytes } from "./core/codec.js";
import { castSteps, runCapture, createCapture, stepCapture, captureDone, captureResult, OWN_BLOCK_COLORS, MID_GREY, nearestGeneral, GROUND_TINTED, TINTED_LEAVES, LEAF_FACES, PLAINS_GRASS_TINT,
    MATERIAL_BLOCKS, PLANT_COLORS, LEAF_COLORS, LEAF_TEXTURE, LEAF_SHADE, REEDS_TEXTURE, nearestMaterial, GREEN_LEAVES } from "./core/capture_plan.js";
import { develop, codeColor } from "./core/develop.js";
import { ALBEDO_V1, nearestAlbedo, ALBEDO_TINT_START, ALBEDO_TINT_COUNT } from "./data/albedo_v1.js";
import * as V01 from "./e2e_capture_plan_v01.js";
import {
    rollInfo, frameKey, rollKey, storedFrames, readFrame, deleteRoll, commitStoreFrame, newRollId, FILM_STORE_MAX,
    FILM_SHARE_MAX, ORPHAN_AGE, storeStatus,
} from "./core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, ITEM_FILM, parseCam, parseFilmData } from "./core/item_data.js";
import { kindOf, albedoOf, heatOf, depthOf, faceOf, hasFlag, depthCode, packPixel, unpackPixel, KIND_BLOCK, KIND_ENTITY, KIND_HAZE, KIND_SKY, FLAG_GLASS, FLAG_WATER, FLAG_EMISSIVE, FLAG_FOLIAGE, HEAT_HOT, FACE_UP, FACE_NS, FACE_EW } from "./core/pixel.js";
import { blockColor } from "./data/block_colors_v1.js";
import { zoomFov } from "./core/zoom.js";
import { viewHalfAngle } from "./core/entity_view.js";
import { basisFromRotation, forwardFromRotation, rayCamera, rayDir, rayBox, rayExitCell, faceExitT, hitDistance } from "./core/raymath.js";

const Z = ZONES.capture;
const FLOOR = Y - 1;
/** The ShotRequest A's reducer hands over (spec §4, engine-plan §4). */
const shot = (o = {}) => ({ tick: system.currentTick, mode: o.mode ?? "plain", zoom: o.zoom ?? 1, vfov: zoomFov(o.zoom ?? 1), tele: false });
const items = () => M.ctx.items;
const camAt = (sim, slot = 0) => items().readCam(items().slot(sim, slot));
const invFind = (sim, typeId) => items().findIndex(sim, typeId);
const filmOf = (sim) => {
    const i = invFind(sim, ITEM_EXPOSED);
    return i < 0 ? null : { slot: i, film: items().readFilm(items().slot(sim, i)), raw: items().readDP(items().slot(sim, i), FILM_DP) };
};
/** Wait until the queue is empty and the player's 10-tick relock (one-job kinds; the eject reads isBusy) is over. */
async function settled(sim, timeout = 900) {
    const ok = await waitFor(() => M.ctx.queue.status().size === 0, timeout, 1);
    await sleep(11);
    return !!ok && !M.ctx.queue.isBusy(sim.id);
}
/** Shoot and wait for the job's end. */
async function shoot(sim, o = {}, timeout = 900) {
    M.ENGINE.capture.shutter(sim, shot(o));
    return settled(sim, timeout);
}
/**
 * The capture of a shutter's own params, all at once and read as the queue's job reads it: with the land that is in memory
 * without ticking (0.3, engine/far_reader.js), its copies deleted at the end.
 */
function captureLikeShutter(params, adapter) {
    const land = createFarLand({ dim, base: adapter, eye: params.origin, height: params.heightRange ?? dim.heightRange, structures: MC_ENV.structures(), name: "again" });
    try {
        while (land.preparing) land.prepare();
        return runCapture(params, land.adapter);
    } finally {
        land.close();
    }
}
/** A test whose shots 0.2.1's core takes (the capture area's tests-only useCore), the core of before given back at its end. */
const onPlan = (fn) => async () => {
    const area = __captureTest.area(), was = area.useCore("plan");
    try { await fn(); } finally { area.useCore(was); }
};
/** Rolls created by a test (deleted in its finally; the harness deletes leftovers too). */
function dropRolls(...rolls) {
    for (const r of rolls) {
        try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
}
/** fill with a block (script-run commands bypass cheats). */
const fill = (x0, y0, z0, x1, y1, z1, id) => cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${id}`);
/**
 * A photographer looking down at the floor (pitch 45: every ray hits the grass within ~10 blocks, inside the ticking
 * area — a hit in a non-ticking chunk beyond it would throw, F23 / the kit fact).
 */
async function photographer(name, x, z, yaw = 0, mode = GameMode.Survival, pitch = 45) {
    const sim = spawnSim(name, x, z, yaw, mode);
    sim.teleport({ x: x + 0.5, y: Y, z: z + 0.5 }, { dimension: dim, rotation: { x: pitch, y: yaw } });
    await sleep(10);
    return sim;
}

/**
 * A mob that is never a baby. dim.spawnEntity gives a BABY 5 % of the time for cows, sheep, pigs, chickens and
 * villagers (the vanilla minecraft:entity_spawned event: weight 95 adult / 5 baby; BDS 1.26.66.1 data) — half the box,
 * a quarter of the pixels, under MODEL_MIN_ROWS sooner — so a mob whose box, pixels or model a check reads is grown up:
 * now, and once more after the entity's own spawn event has surely run (read it ≥ 3 ticks later).
 */
function grownUp(e) {
    const grow = () => { try { if (e.isValid) e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* not ageable */ } };
    grow();
    system.runTimeout(grow, 2);
    return e;
}
/** A mob that stays where it is (slowness 255). */
function pinned(e, ticks = 2400) {
    try { e.addEffect("slowness", ticks, { amplifier: 255, showParticles: false }); } catch { /* */ }
    return e;
}

// ── the stage scene ────────────────────────────────────────────────────────────
test("capture: a shot of the stage scene — wool, glass, water, lava, glowstone, a barrier, a torch and a sheep in front of a wall — decodes as expected, no ray throws, TPS ≥ 19; v0.2: the shot is taken at once (the camera counts it, the shutter sound to the photographer, the winder 9 ticks later), the frame exposes in slices of the 20-ms budget, nothing via dimension.playSound, no 'Exposing…' line", onPlan(async () => {
    // the photographer at (16, 36) looks south at a wall 12 blocks away; the wall fills the whole 4:3 frame, so no ray
    // can reach beyond z 48 (outside the ticking area a hit would throw, F23)
    const W0 = { x: 4, z: 48 };
    let sheep;
    let roll;
    captureStart();
    const sounds = [];
    const realSoundAt = M.ctx.soundAt;
    try {
        fill(W0.x, Y, W0.z, 28, Y + 13, W0.z, "stone");
        fill(16, Y, 44, 16, Y + 1, 44, "white_wool");
        fill(10, Y, 42, 12, Y + 2, 42, "glass");
        cmd(`setblock 18 ${Y + 1} 41 barrier`);
        fill(19, FLOOR, 39, 21, FLOOR, 41, "water");
        fill(12, FLOOR, 39, 13, FLOOR, 40, "lava");
        cmd(`setblock 14 ${Y} 45 glowstone`);
        cmd(`setblock 15 ${Y} 40 torch`);
        sheep = grownUp(dim.spawnEntity("minecraft:sheep", { x: 20.5, y: Y, z: 45.5 })); // its pixels are checked: never a lamb
        sheep.addEffect("slowness", 600, { amplifier: 255, showParticles: false });
        const sim = spawnSim("filmcam_stage", 16, 36, 0);
        await sleep(20);
        check("the harness observes the photographer's actionbar and sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        M.ctx.soundAt = (d, loc, id, o) => { sounds.push({ dim: d.id, loc, id, o }); return realSoundAt(d, loc, id, o); };
        check("ctx.visibleEntities sees the sheep (no engine excludeGameModes filter: it would drop every mob, F45) and not the photographer",
            M.ctx.visibleEntities(dim, sim.getHeadLocation(), 96, 64, { self: sim }).some((e) => e.id === sheep.id) &&
            !M.ctx.visibleEntities(dim, sim.getHeadLocation(), 96, 64, { self: sim }).some((e) => e.id === sim.id),
            M.ctx.visibleEntities(dim, sim.getHeadLocation(), 96, 64, { self: sim }).map((e) => e.typeId));
        check("the sheep is an adult (extent.y 0.65; a lamb's box is half that)", sheep.getAABB().extent.y > 0.6, sheep.getAABB().extent);
        const from = CAPTURE.calls.length;
        const t0 = system.currentTick, ms0 = Date.now();
        M.ENGINE.capture.shutter(sim, shot());
        const job = M.ctx.queue.jobOf(sim.id);
        check("the shutter queued one capture job reserving one store frame, the frame index reserved on the film (i 0)", job?.kind === "capture" && job.reserve === 1 && typeof job.data?.roll === "string" && job.data.i === 0, job && { kind: job.kind, reserve: job.reserve, i: job.data?.i });
        roll = job?.data?.roll;
        const camAtShutter = camAt(sim);
        check("v0.2: the camera counts the frame in the shutter tick (n 1, m 'p1'), before it is exposed", camAtShutter?.film?.roll === roll && camAtShutter.film.n === 1 && camAtShutter.film.m === "p1" && !readFrame(M.ctx.store, roll, 0), camAtShutter);
        const mineAt0 = captured(from, sim.name, "sound").filter((c) => c.value === SHUTTER_SOUND);
        check("v0.2: the photographer hears the shutter in the shutter tick (player.playSound, volume 1, pitch 0.97–1.03, at the player)", mineAt0.length === 1 && mineAt0[0].tick === t0 &&
            mineAt0[0].options?.volume === 1 && mineAt0[0].options.pitch >= 0.97 && mineAt0[0].options.pitch <= 1.03 && mineAt0[0].options.location === undefined, mineAt0);
        await waitFor(() => M.ctx.queue.status().size === 0, 900, 1);
        const jobEnd = system.currentTick;
        await sleep(Math.max(0, 60 - (jobEnd - t0))); // TPS over a 3-s window around the capture
        const ticks = system.currentTick - t0, ms = Date.now() - ms0;
        const tps = ticks / Math.max(0.001, ms / 1000);
        const last = __captureTest.area()?.last;
        info("capture timing", { jobTicks: last?.ticks, windowTicks: ticks, ms, tps: Math.round(tps * 10) / 10, captureMs: last?.ms, rays: last?.stats?.casts, hops: last?.stats?.hops, lightReads: last?.stats?.lightReads, queue: M.ctx.queue.status().stats.capture, captureRayMs: M.ctx.queue.status().captureRayMs });
        check("TPS stayed ≥ 19 over the capture (system.currentTick against Date.now, a window of ≥ 60 ticks)", tps >= 19, { ticks, ms, tps });
        check("the frame exposed in slices: several ticks, never all in one (it would freeze every player)", (last?.ticks ?? 0) >= 2, last?.ticks);
        check("no ray threw (every ray stayed in ticking chunks; F23)", last?.stats?.throws === 0 && last?.outcome === "stored", last && { outcome: last.outcome, throws: last.stats?.throws, hopLimit: last.stats?.hopLimit });
        const cam = camAt(sim);
        check("the camera still counts the frame (n 1, m 'p1') and keeps its id", cam?.film?.roll === roll && cam.film.n === 1 && cam.film.m === "p1", cam);
        const rec = readFrame(M.ctx.store, roll, 0);
        const dec = decodeStoreFrame(rec);
        check(`the store holds frame 0 under the roll and it decodes (${CAPTURE_W}×${CAPTURE_H})`, dec.ok === true && dec.header.w === CAPTURE_W && dec.header.h === CAPTURE_H && dec.words.length === CAPTURE_W * CAPTURE_H, dec.ok === true ? "ok" : dec);
        if (dec.ok !== true) return;
        const h = dec.header, words = dec.words;
        check("the header: the photographer, plain 1×, the overworld, the eye, the weather, the version", h.by === sim.name && h.byId === sim.id && h.mode === "plain" &&
            h.zoom === 1 && h.dim === "minecraft:overworld" && Math.abs(h.eye[0] - 16.5) < 0.01 && h.eye[1] > Y + 1.4 && h.eye[1] < Y + 1.7 && typeof h.wx === "string" && h.av === M.VERSION,
            { by: h.by, mode: h.mode, dim: h.dim, eye: h.eye, wx: h.wx, biome: h.biome, reach: h.reach, av: h.av });
        const centre = words[Math.floor(h.h / 2) * h.w + Math.floor(h.w / 2)];
        // the wool's albedo: the table's (8), or since 0.2.1 the materials rule's entry for a wool side (MATERIAL_BLOCKS: the
        // shutter's capture params carry the rule)
        const wool = blockColor("minecraft:white_wool"), woolSide = MATERIAL_BLOCKS.white_wool?.[1] ?? wool?.albedo;
        check("the centre pixel is the wool block (kind block, the wool's albedo — the materials rule's entry for its side)", kindOf(centre) === KIND_BLOCK && albedoOf(centre) === woolSide, { kind: kindOf(centre), albedo: albedoOf(centre), wool: wool?.albedo, woolSide });
        const count = (pred) => { let n = 0; for (const w of words) if (pred(w)) n++; return n; };
        const glass = count((w) => hasFlag(w, FLAG_GLASS)), water = count((w) => hasFlag(w, FLAG_WATER));
        // each light source by its own albedo (glowstone 2, torch 30, lava 4: distinct), so one can't stand in for another
        const emissive = (w) => kindOf(w) === KIND_BLOCK && hasFlag(w, FLAG_EMISSIVE);
        const albGlow = blockColor("minecraft:glowstone")?.albedo, albTorch = blockColor("minecraft:torch")?.albedo, albLava = blockColor("minecraft:lava")?.albedo;
        const lava = count((w) => emissive(w) && heatOf(w) === HEAT_HOT && albedoOf(w) === albLava);
        const glowPx = count((w) => emissive(w) && albedoOf(w) === albGlow);
        const torchPx = count((w) => emissive(w) && albedoOf(w) === albTorch);
        const allEmissive = count(emissive);
        const topOf = (key) => (h.top ?? []).find(([k]) => k === key)?.[1] ?? 0;
        const sheepPx = count((w) => kindOf(w) === KIND_ENTITY);
        check("pixels seen through the glass carry the glass flag", glass > 0, glass);
        check("the pool's pixels carry the water flag", water > 0, water);
        check("the lava reads hot and emissive with its own albedo (every lava pixel of the header's top list)", lava > 0 && lava === topOf("tile.lava.name"), { lava, top: topOf("tile.lava.name") });
        check("the glowstone reads emissive with its own albedo (≥ 80 % of its pixels in the header's top list)", topOf("tile.glowstone.name") > 0 && glowPx >= 0.8 * topOf("tile.glowstone.name"),
            { glowPx, top: topOf("tile.glowstone.name"), albGlow });
        check("the torch reads emissive with its own albedo", torchPx > 0, { torchPx, albTorch });
        check("every emissive block pixel is the lava, the glowstone or the torch", allEmissive === lava + glowPx + torchPx, { allEmissive, lava, glowPx, torchPx });
        check("the sheep shows as entity pixels and is counted in the header's mobs", sheepPx > 0 && (h.mobs ?? []).some(([k, n]) => k === "entity.sheep.name" && n === 1), { sheepPx, mobs: h.mobs });
        check("the barrier is invisible: never counted in the header's blocks", !(h.top ?? []).some(([k]) => /barrier/.test(k)), h.top);
        check("the header's top list names the wall and the wool", (h.top ?? []).some(([k]) => /stone/.test(k)) && (h.top ?? []).some(([k]) => /wool/.test(k)), h.top);
        info("an unloaded edge: the shortest reach of a ray (108 = every chunk column within 108 blocks in memory; reach() stops 0.01 before one that is not)", h.reach);
        check("v0.2: the shutter never goes through dimension.playSound (the photographer would hear it twice)", sounds.length === 0, sounds);
        const winders = captured(from, sim.name, "sound").filter((c) => c.value === WINDER_SOUND);
        check(`v0.2: the winder ${WINDER_DELAY_TICKS} ticks after the shutter, to the photographer (volume 0.7)`, winders.length === 1 && winders[0].tick - t0 >= WINDER_DELAY_TICKS &&
            winders[0].tick - t0 <= WINDER_DELAY_TICKS + 2 && winders[0].options?.volume === 0.7, winders.map((c) => ({ tick: c.tick - t0, options: c.options })));
        const loadedAt = actionbarWith(from, sim.name, "filmcam.msg.film.loaded")[0]?.tick;
        /** The {translate: key} node of a RawMessage, wherever it sits. @param {any} m @param {string} key @returns {any} */
        const node = (m, key) => (m?.translate === key ? m : (m?.rawtext ?? []).map((x) => node(x, key)).find(Boolean));
        const loadedArg = node(actionbarWith(from, sim.name, "filmcam.msg.film.loaded")[0]?.value, "filmcam.msg.film.loaded")?.with?.rawtext?.[0]?.text;
        check("'Click! Film loaded ∙ frames left: 11' with its sound in the shutter tick (the roll's first shot took frame 1; v0.2 texts round), in place of 'Click! Frames left: 11'",
            loadedAt === t0 && loadedArg === "11" && captured(from, sim.name, "sound").some((c) => c.value === "crossbow.loading.end") && actionbarWith(from, sim.name, "filmcam.msg.shot.done").length === 0,
            captured(from, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 80)));
        check("v0.2: no 'Exposing… N%' line, ever", actionbarWith(from, sim.name, "filmcam.msg.shot.exposing").length === 0);
        const raw = items().readDP(items().slot(sim, 0), CAM_DP);
        check("the camera's item data stays small (≤ 300 B, spec §14)", typeof raw === "string" && utf8Bytes(raw) <= 300, raw);
        check("the roll record: next 1, held by the photographer", rollInfo(M.ctx.store, roll)?.next === 1 && rollInfo(M.ctx.store, roll)?.hold === sim.id, rollInfo(M.ctx.store, roll));
    } finally {
        M.ctx.soundAt = realSoundAt;
        captureEnd();
        try { sheep?.remove(); } catch { /* gone */ }
        fill(4, Y, 36, 28, Y + 13, 48, "air");
        fill(10, FLOOR, 39, 21, FLOOR, 41, "grass_block");
        dropRolls(roll);
    }
}), { nocheats: true });

// ── F49: BlockRaycastHit.faceLocation, and depths that never use it ────────────────
// The retail walk (BDS 1.26.70.3, 2026-12-13) found faceLocation is NOT the typings' offset from the block's corner: for
// solid blocks it is the fractional part of the hit point (0 instead of 1 along the normal of an East, Up or South face),
// (0,0,0) for liquids — so block.location + faceLocation put Up/East/South hits a block too far and a water hit at the
// cell's corner. The probe records what this build returns: every face of a floating stone block, a face inside a cell
// (an oak slab's top, a torch's side) and the slab's side at a NEGATIVE y (the flat floor is at y −61: x − floor(x) and a
// truncating fraction differ there), water and lava. The capture takes a hit's distance from the ray's entry into the
// hit cell, or for a face strictly inside the cell from faceLocation's component along the face normal checked against
// the ray (core/raymath.js hitDistance); the floor-and-pond test below checks the resulting depths.
const F49 = Object.freeze({ x: 24, z: 56 });
/** The fractional part toward −∞ (x − floor(x)). */
const frac = (v) => v - Math.floor(v);
/** Rounded to 1/1000 for the log. */
const r3 = (v) => Math.round(v * 1000) / 1000;
test("capture: F49 probe — what BlockRaycastHit.faceLocation holds on this build (every face of a solid block, faces inside a cell, a negative y, water, lava); every hit names the block and the face the ray entered", async () => {
    const S = { x: F49.x, y: Y + 3, z: F49.z }; // a floating stone block
    const SLAB = { x: F49.x - 4, y: Y, z: F49.z }; // a bottom oak slab on the floor: its top face at y + 0.5, inside the cell
    const TORCH = { x: F49.x - 6, y: Y, z: F49.z + 2 }; // a standing torch: its side faces inside the cell
    const WATER = { x: F49.x - 2, y: FLOOR, z: F49.z - 4 }; // a water source in the floor
    const LAVA = { x: F49.x + 2, y: FLOOR, z: F49.z - 4 }; // a lava source in the floor
    const rows = [];
    try {
        cmd(`setblock ${S.x} ${S.y} ${S.z} stone`);
        cmd(`setblock ${SLAB.x} ${SLAB.y} ${SLAB.z} oak_slab`);
        cmd(`setblock ${TORCH.x} ${TORCH.y} ${TORCH.z} torch`);
        cmd(`setblock ${WATER.x} ${WATER.y} ${WATER.z} water`);
        cmd(`setblock ${LAVA.x} ${LAVA.y} ${LAVA.z} lava`);
        await sleep(5);
        /**
         * One cast at `cell`. want: the face the ray should strike and, where the face's plane is known, its axis and world
         * coordinate (for the true hit point); without a plane (the torch) only "on the ray" is judged.
         */
        const probe = (label, cell, from, dir, want, liquids = false) => {
            const len = Math.hypot(dir.x, dir.y, dir.z);
            const d = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
            let h, err;
            try { h = dim.getBlockFromRay(from, d, { maxDistance: 8, includeLiquidBlocks: liquids, includePassableBlocks: true }); } catch (e) { err = String(e).slice(0, 120); }
            const loc = h?.block?.location;
            const fl = h ? { x: h.faceLocation.x, y: h.faceLocation.y, z: h.faceLocation.z } : undefined;
            const row = { label, type: h?.block?.typeId ?? err ?? "miss", at: loc, face: h?.face, wantFace: want.face, fl: fl && { x: r3(fl.x), y: r3(fl.y), z: r3(fl.z) } };
            if (fl && loc) {
                // is block.location + faceLocation on the ray? (true for the typings' value and, inside the cell, for the fraction)
                const P = { x: loc.x + fl.x, y: loc.y + fl.y, z: loc.z + fl.z };
                const tP = (P.x - from.x) * d.x + (P.y - from.y) * d.y + (P.z - from.z) * d.z;
                row.onRay = Math.hypot(from.x + d.x * tP - P.x, from.y + d.y * tP - P.y, from.z + d.z * tP - P.z) < 2e-3;
            }
            if (want.axis && fl) {
                const t = (want.at - from[want.axis]) / d[want.axis];
                const p = { x: from.x + d.x * t, y: from.y + d.y * t, z: from.z + d.z * t };
                const eq = (a, b) => Math.abs(a.x - b.x) < 2e-3 && Math.abs(a.y - b.y) < 2e-3 && Math.abs(a.z - b.z) < 2e-3;
                const corner = { x: p.x - cell.x, y: p.y - cell.y, z: p.z - cell.z }; // the typings' value
                const fraction = { x: frac(p.x), y: frac(p.y), z: frac(p.z) }; // F49's
                row.corner = { x: r3(corner.x), y: r3(corner.y), z: r3(corner.z) };
                row.reads = eq(fl, corner) && eq(fl, fraction) ? "both" : eq(fl, corner) ? "corner" : eq(fl, fraction) ? "fraction" : eq(fl, { x: 0, y: 0, z: 0 }) ? "zero" : "other";
            }
            rows.push(row);
            return row;
        };
        const solid = [
            probe("stone Up", S, { x: S.x + 0.3, y: S.y + 3, z: S.z + 0.7 }, { x: 0.02, y: -1, z: -0.03 }, { face: "Up", axis: "y", at: S.y + 1 }),
            probe("stone Down", S, { x: S.x + 0.3, y: S.y - 2, z: S.z + 0.7 }, { x: 0.02, y: 1, z: -0.03 }, { face: "Down", axis: "y", at: S.y }),
            probe("stone East", S, { x: S.x + 3, y: S.y + 0.4, z: S.z + 0.6 }, { x: -1, y: 0.03, z: -0.02 }, { face: "East", axis: "x", at: S.x + 1 }),
            probe("stone West", S, { x: S.x - 2, y: S.y + 0.4, z: S.z + 0.6 }, { x: 1, y: 0.03, z: -0.02 }, { face: "West", axis: "x", at: S.x }),
            probe("stone South", S, { x: S.x + 0.4, y: S.y + 0.6, z: S.z + 3 }, { x: 0.03, y: -0.02, z: -1 }, { face: "South", axis: "z", at: S.z + 1 }),
            probe("stone North", S, { x: S.x + 0.4, y: S.y + 0.6, z: S.z - 2 }, { x: 0.03, y: -0.02, z: 1 }, { face: "North", axis: "z", at: S.z }),
            probe("slab top (inside the cell, y −59.5)", SLAB, { x: SLAB.x + 0.3, y: SLAB.y + 3, z: SLAB.z + 0.6 }, { x: 0.02, y: -1, z: 0.03 }, { face: "Up", axis: "y", at: SLAB.y + 0.5 }),
            probe("slab West (y −59.75)", SLAB, { x: SLAB.x - 2, y: SLAB.y + 0.25, z: SLAB.z + 0.6 }, { x: 1, y: 0, z: 0.02 }, { face: "West", axis: "x", at: SLAB.x }),
            probe("torch West (inside the cell, y −59.7)", TORCH, { x: TORCH.x - 2, y: TORCH.y + 0.3, z: TORCH.z + 0.5 }, { x: 1, y: 0, z: 0 }, { face: "West" }),
        ];
        const liquid = [
            probe("water Up (steep)", WATER, { x: WATER.x + 0.3, y: Y + 2, z: WATER.z + 0.6 }, { x: 0.01, y: -1, z: 0.02 }, { face: "Up", axis: "y", at: Y }, true),
            probe("water Up (slanted)", WATER, { x: WATER.x - 0.5, y: Y + 1, z: WATER.z }, { x: 0.6, y: -1, z: 0.5 }, { face: "Up", axis: "y", at: Y }, true),
            probe("lava Up", LAVA, { x: LAVA.x + 0.3, y: Y + 2, z: LAVA.z + 0.6 }, { x: 0.01, y: -1, z: 0.02 }, { face: "Up", axis: "y", at: Y }, true),
        ];
        for (const r of rows) info(`F49 ${r.label}`, r);
        const types = { S: "minecraft:stone", SLAB: "minecraft:oak_slab", TORCH: "minecraft:torch", WATER: "minecraft:water", LAVA: "minecraft:lava" };
        const sameCell = (a, b) => !!a && a.x === b.x && a.y === b.y && a.z === b.z;
        const cellOf = [S, S, S, S, S, S, SLAB, SLAB, TORCH, WATER, WATER, LAVA];
        const typeOf = [types.S, types.S, types.S, types.S, types.S, types.S, types.SLAB, types.SLAB, types.TORCH, types.WATER, types.WATER, types.LAVA];
        const wrong = rows.filter((r, k) => r.type !== typeOf[k] || !sameCell(r.at, cellOf[k]) || r.face !== r.wantFace);
        check("every cast hits the probed block, in its cell, on the face the ray entered (solid faces, a slab, a torch, water, lava)", wrong.length === 0, wrong);
        const summary = Object.fromEntries(rows.map((r) => [r.label, `${r.reads ?? "-"}${r.onRay === undefined ? "" : r.onRay ? " (on the ray)" : " (off the ray)"}`]));
        info("F49 summary: faceLocation reads 'corner' (the typings: hit point − block corner), 'fraction' (hit point − floor(hit point)), 'zero' or 'other'", summary);
        const byLabel = (l) => rows.find((r) => r.label === l);
        // F49 as found on 1.26.70.3: the fraction everywhere on solid faces (it equals the corner value on West/Down/North
        // faces and inside the cell), 0 along the normal of Up/East/South faces; (0,0,0) for liquids
        const upper = ["stone Up", "stone East", "stone South"].map(byLabel);
        const lower = ["stone West", "stone Down", "stone North", "slab top (inside the cell, y −59.5)", "slab West (y −59.75)"].map(byLabel);
        check("F49 on this build: Up/East/South faces read the fraction (0 along the normal), West/Down/North faces and the faces inside a cell read the hit point − floor(hit point) (= the corner offset there, also at a negative y), the torch's hit lies on the ray; liquids read (0,0,0)",
            upper.every((r) => r?.reads === "fraction") && lower.every((r) => r?.reads === "both") && byLabel("torch West (inside the cell, y −59.7)")?.onRay === true &&
            liquid.every((r) => r.reads === "zero"), summary);
        info("solid and liquid rows (for the fact)", { solid: solid.map((r) => [r.label, r.fl, r.corner ?? null]), liquid: liquid.map((r) => [r.label, r.fl, r.corner]) });
    } finally {
        cmd(`setblock ${S.x} ${S.y} ${S.z} air`);
        cmd(`setblock ${SLAB.x} ${SLAB.y} ${SLAB.z} air`);
        cmd(`setblock ${TORCH.x} ${TORCH.y} ${TORCH.z} air`);
        cmd(`setblock ${WATER.x} ${WATER.y} ${WATER.z} grass_block`);
        cmd(`setblock ${LAVA.x} ${LAVA.y} ${LAVA.z} grass_block`);
    }
}, { nocheats: true });

test("capture: depths from the ray, never block.location + faceLocation (F49) — every pixel of a flat floor has the depth of the floor plane along its ray (face Up), and a 1-deep pond shows its bottom (the water flag, the bottom's depth)", onPlan(async () => {
    // the photographer at (16, 38) looks south, pitch 45: at 1× every ray meets the floor within ~6 blocks (z ≤ 45); the
    // pond (x 12..17, z 41..45) replaces the grass, its bottom is the dirt one block lower (the dirt block at y −62, its top face at y −61)
    const POND = Object.freeze({ x0: 12, x1: 17, z0: 41, z1: 45 });
    let roll;
    try {
        fill(POND.x0, FLOOR, POND.z0, POND.x1, FLOOR, POND.z1, "water");
        const sim = await photographer("filmcam_floor", 16, 38, 0, GameMode.Survival, 45);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        // a simulated player's teleport pitch does not stick (it reads 0 a few ticks later, 1.26.66.1): make it look at a
        // point 10 blocks ahead and 10 below its eye (pitch 45), and read back what the shutter will read
        const eye0 = sim.getHeadLocation();
        try { sim.lookAtLocation({ x: eye0.x, y: eye0.y - 10, z: eye0.z + 10 }); } catch (e) { info("lookAtLocation failed", String(e)); }
        await sleep(5);
        const o = sim.getHeadLocation(), rot = sim.getRotation(); // what the shutter reads in this tick
        check("the photographer looks south and down at ~45° (every ray meets the floor inside the zone)", Math.abs(rot.x - 45) < 1.5 && Math.abs(rot.y) < 1.5, rot);
        M.ENGINE.capture.shutter(sim, shot());
        roll = M.ctx.queue.jobOf(sim.id)?.data?.roll;
        await settled(sim);
        const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, 0));
        check("the frame was stored and decodes", dec.ok === true, dec.ok === true ? "ok" : dec);
        if (dec.ok !== true) return;
        // the frame's own size (80×60 in v0.1, CAPTURE_W×CAPTURE_H now): every pixel is judged by its own ray
        const W = dec.header.w, H = dec.header.h, scale = (W * H) / (80 * 60);
        const camR = rayCamera(basisFromRotation(rot.y, rot.x), W, H, zoomFov(1));
        const inPond = (x, z) => x >= POND.x0 && x < POND.x1 + 1 && z >= POND.z0 && z < POND.z1 + 1;
        let floor = 0, pond = 0, edge = 0, up = 0;
        const floorBad = [], pondBad = [];
        for (let j = 0; j < H; j++) {
            for (let i = 0; i < W; i++) {
                const d = rayDir(camR, i, j), w = dec.words[j * W + i];
                const tTop = (Y - o.y) / d.y; // the floor plane: the grass tops and the pond's surface
                if (!(tTop > 0) || tTop > 12) { up++; continue; } // a ray at or above the horizon (only if the pitch failed)
                if (!inPond(o.x + d.x * tTop, o.z + d.z * tTop)) {
                    floor++;
                    const want = depthCode(tTop);
                    if (kindOf(w) !== KIND_BLOCK || faceOf(w) !== FACE_UP || depthOf(w) !== want || hasFlag(w, FLAG_WATER)) {
                        floorBad.push({ i, j, kind: kindOf(w), face: faceOf(w), depth: depthOf(w), want, water: hasFlag(w, FLAG_WATER) });
                    }
                    continue;
                }
                const tBot = (Y - 1 - o.y) / d.y; // the pond's bottom: the dirt's top face
                if (!inPond(o.x + d.x * tBot, o.z + d.z * tBot)) { edge++; continue; } // leaves through a side: not judged
                pond++;
                const want = depthCode(tBot);
                if (kindOf(w) !== KIND_BLOCK || !hasFlag(w, FLAG_WATER) || depthOf(w) !== want) {
                    pondBad.push({ i, j, kind: kindOf(w), water: hasFlag(w, FLAG_WATER), depth: depthOf(w), want, surface: depthCode(tTop) });
                }
            }
        }
        info("floor and pond pixels", { w: W, h: H, floor, pond, edge, up, eye: { x: r3(o.x), y: r3(o.y), z: r3(o.z) }, rot, top: dec.header.top });
        check(`the frame has the capture's size (${CAPTURE_W}×${CAPTURE_H}); the pixels below are read at that size`, W === CAPTURE_W && H === CAPTURE_H, { W, H });
        check("every floor pixel: a block word, face Up, at depthCode(the distance to the floor plane along its ray), no water flag", floor >= 3000 * scale && up === 0 && floorBad.length === 0,
            { floor, up, bad: floorBad.length, first: floorBad.slice(0, 6) });
        check("every pond pixel whose ray reaches the bottom inside the pond: the water flag and the BOTTOM's depth (not the water itself)", pond >= 40 * scale && pondBad.length === 0,
            { pond, edge, bad: pondBad.length, first: pondBad.slice(0, 6) });
    } finally {
        fill(POND.x0, FLOOR, POND.z0, POND.x1, FLOOR, POND.z1, "grass_block");
        dropRolls(roll);
    }
}), { nocheats: true });

// ── F49: plants hit from outside, from every side ───────────────────────────────
// A plant's hit lies inside its cell, where faceLocation (the fraction of the hit point, F49) IS the offset from the
// corner: the hit point is block.location + faceLocation, and core hitDistance must give its distance along the ray. The
// face the engine names is checked too (the F23 probe saw tall grass hits named "North" whatever the side).
test("capture: F49 plants probe — plants (tall grass, flowers, a sapling, a fern, a sunflower, short grass) hit from eight sides: for every hit inside the plant's cell core hitDistance is the distance to the hit point (block.location + faceLocation), whatever face the engine names", async () => {
    const BASE = { x: 2, z: 58 }; // a row along x at z 58, on the floor (x 2 … 20, every 3 blocks)
    const kinds = [["tall_grass", true], ["poppy"], ["dandelion"], ["oak_sapling"], ["fern"], ["sunflower", true], ["short_grass"]];
    const cells = kinds.map(([id, two], k) => ({ id, two: two === true, c: { x: BASE.x + 3 * k, y: Y, z: BASE.z } }));
    const norm = (v) => { const l = Math.hypot(v.x, v.y, v.z); return { x: v.x / l, y: v.y / l, z: v.z / l }; };
    const rows = [];
    try {
        for (const { id, two, c } of cells) {
            cmd(`setblock ${c.x} ${c.y} ${c.z} ${id}${two ? ' ["upper_block_bit"=false]' : ""}`);
            if (two) cmd(`setblock ${c.x} ${c.y + 1} ${c.z} ${id} ["upper_block_bit"=true]`);
        }
        await sleep(5);
        const placed = Object.fromEntries(cells.map(({ id, c }) => { try { return [id, dim.getBlock(c)?.typeId ?? "none"]; } catch (e) { return [id, String(e).slice(0, 60)]; } }));
        info("F49 plants placed", placed);
        // eight horizontal directions (slightly down), aimed at a few points of the plant's cell from 2.5 blocks away
        const dirs = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]].map(([x, z]) => norm({ x, y: -0.15, z }));
        const aims = [[0.5, 0.3, 0.5], [0.42, 0.45, 0.57], [0.6, 0.2, 0.38]];
        for (const { id, c } of cells) {
            for (const d of dirs) {
                for (const a of aims) {
                    const aim = { x: c.x + a[0], y: c.y + a[1], z: c.z + a[2] };
                    const o = { x: aim.x - d.x * 2.5, y: aim.y - d.y * 2.5, z: aim.z - d.z * 2.5 };
                    let h;
                    try { h = dim.getBlockFromRay(o, d, { maxDistance: 6, includeLiquidBlocks: false, includePassableBlocks: true }); } catch { /* none */ }
                    const loc = h?.block?.location;
                    if (!h || !loc || loc.x !== c.x || loc.y !== c.y || loc.z !== c.z) { rows.push({ id, d, hit: h ? `${h.block.typeId}@${loc?.x},${loc?.y},${loc?.z}` : "miss" }); continue; }
                    const fl = h.faceLocation;
                    const P = { x: loc.x + fl.x, y: loc.y + fl.y, z: loc.z + fl.z }; // the hit point (inside the cell)
                    const tP = (P.x - o.x) * d.x + (P.y - o.y) * d.y + (P.z - o.z) * d.z;
                    const off = Math.hypot(o.x + d.x * tP - P.x, o.y + d.y * tP - P.y, o.z + d.z * tP - P.z);
                    const t = hitDistance(o, d, loc, h.face, fl, 0);
                    rows.push({ id, d: { x: r3(d.x), z: r3(d.z) }, face: h.face, fl: { x: r3(fl.x), y: r3(fl.y), z: r3(fl.z) }, onRay: off < 0.01, tHit: r3(tP), tCore: r3(t) });
                }
            }
        }
        const hits = rows.filter((r) => r.face !== undefined);
        const faces = {};
        for (const r of hits) (faces[r.id] ??= {})[r.face] = ((faces[r.id] ??= {})[r.face] ?? 0) + 1;
        info("F49 plants: the faces the engine names per plant (counts)", faces);
        info("F49 plants: misses or hits elsewhere", rows.filter((r) => r.face === undefined).length);
        const offRay = hits.filter((r) => !r.onRay);
        const wrong = hits.filter((r) => r.onRay && Math.abs(r.tCore - r.tHit) > 0.02);
        info("F49 plants: rows where core hitDistance differs from the hit point's distance", wrong.slice(0, 24));
        // a shape that reaches past its cell (short grass is offset per position) puts a hit outside it: not judged here
        info("F49 plants: hits off the ray at block.location + faceLocation (outside the cell: not judged)", { n: offRay.length, first: offRay.slice(0, 6) });
        check("core hitDistance is the distance to the hit point for every plant hit inside its cell, whatever face the engine names (a mob in front of the plant's shape must win over it)",
            hits.length - offRay.length >= 60 && wrong.length === 0, { hits: hits.length, onRay: hits.length - offRay.length, wrong: wrong.length, first: wrong.slice(0, 6) });
    } finally {
        for (const { two, c } of cells) {
            if (two) cmd(`setblock ${c.x} ${c.y + 1} ${c.z} air`);
            cmd(`setblock ${c.x} ${c.y} ${c.z} air`);
        }
    }
}, { nocheats: true });

// ── F23: a ray that starts inside a block ───────────────────────────────────────
// The capture re-casts from the exit point when the ray's own start cell comes back "at its exit face" (F23, stage 1:
// oak leaves, +z only, face South). Since F49 the core tells that case by the hit FACE (core faceExitT ≈ rayExitCell's
// t), never by faceLocation — so the face is checked here on every side and across edges. A photographer's eye can also
// stand in a passable block (tall grass, a cobweb): what the engine returns for a ray starting inside one is logged
// with the core's verdict, and how much of a picture taken from inside it shows that block.
test("capture: F23 probe — a ray starting inside leaves gets them back at the face it leaves through, on every side and across edges (the core's exit rule holds), and a capture from inside them never shows them; plants and a cobweb the ray starts in (logged)", async () => {
    const LEAF = { x: F49.x + 3, y: Y + 3, z: F49.z + 4 }; // floating persistent oak leaves
    const WEB = { x: F49.x + 6, y: Y + 3, z: F49.z + 4 }; // a floating cobweb
    const GRASS = { x: F49.x + 3, y: Y, z: F49.z + 6 }; // short grass on the floor
    const TALL = { x: F49.x + 6, y: Y, z: F49.z + 6 }; // tall grass, two cells
    const TALL_UP = { x: TALL.x, y: TALL.y + 1, z: TALL.z };
    const norm = (v) => { const l = Math.hypot(v.x, v.y, v.z); return { x: v.x / l, y: v.y / l, z: v.z / l }; };
    const v3 = (a) => ({ x: a[0], y: a[1], z: a[2] });
    const r3v = (p) => ({ x: r3(p.x), y: r3(p.y), z: r3(p.z) });
    try {
        cmd(`setblock ${LEAF.x} ${LEAF.y} ${LEAF.z} oak_leaves ["persistent_bit"=true]`);
        cmd(`setblock ${WEB.x} ${WEB.y} ${WEB.z} web`);
        cmd(`setblock ${GRASS.x} ${GRASS.y} ${GRASS.z} short_grass`);
        cmd(`setblock ${TALL.x} ${TALL.y} ${TALL.z} tall_grass ["upper_block_bit"=false]`);
        cmd(`setblock ${TALL_UP.x} ${TALL_UP.y} ${TALL_UP.z} tall_grass ["upper_block_bit"=true]`);
        await sleep(5);
        const placed = Object.fromEntries([["leaves", LEAF], ["web", WEB], ["short grass", GRASS], ["tall grass", TALL], ["tall grass upper", TALL_UP]]
            .map(([k, c]) => { try { return [k, dim.getBlock(c)?.typeId ?? "none"]; } catch (e) { return [k, String(e).slice(0, 80)]; } }));
        info("F23 probe blocks", placed);
        // the six sides (each slightly off the axis), two edges and a corner-ish diagonal
        const dirs = [[0.03, 1, 0.02], [0.02, -1, 0.03], [1, 0.03, -0.02], [-1, 0.02, 0.03], [0.03, -0.02, 1], [-0.02, 0.03, -1], [1, 0, 1], [0, -1, -1], [0.7, -1, -0.5]].map((a) => norm(v3(a)));
        /** One cast from inside `cell` (at offset `off`) and the core's verdict on it (core/capture_plan.js tracePixel). */
        const cast = (label, cell, off, d) => {
            const o = { x: cell.x + off[0], y: cell.y + off[1], z: cell.z + off[2] };
            let h, err;
            try { h = dim.getBlockFromRay(o, d, { maxDistance: 4, includeLiquidBlocks: true, includePassableBlocks: true }); } catch (e) { err = String(e).slice(0, 120); }
            const loc = h?.block?.location;
            const own = !!loc && loc.x === cell.x && loc.y === cell.y && loc.z === cell.z;
            const ex = rayExitCell(o, d, cell);
            const tf = own ? faceExitT(o, d, cell, h.face) : null;
            const verdict = !h ? "miss" : !own ? "beyond" : ex && tf !== null && Math.abs(tf - ex.t) <= 1e-4 ? "exit re-cast"
                : `a hit at ${r3(hitDistance(o, d, cell, h.face, h.faceLocation, 0))}`;
            return { label, d: r3v(d), type: h?.block?.typeId ?? err ?? "miss", at: loc, face: h?.face, exitFace: ex?.face, fl: h ? r3v(h.faceLocation) : undefined, verdict };
        };
        const leaves = [];
        for (const off of [[0.37, 0.41, 0.43], [0.62, 0.55, 0.29]]) for (const d of dirs) leaves.push(cast("leaves", LEAF, off, d));
        const badLeaves = leaves.filter((r) => r.verdict !== "exit re-cast");
        info("F23 leaves rows", leaves.map((r) => `${JSON.stringify(r.d)} → ${r.type} ${r.face} (exit ${r.exitFace}) fl ${JSON.stringify(r.fl)}: ${r.verdict}`));
        check("from inside the leaves every ray gets them back at a face it leaves through (the face rayExitCell names, or across an edge one that leaves at the same t): the core's exit re-cast holds on every side", placed.leaves === "minecraft:oak_leaves" && badLeaves.length === 0, badLeaves);
        const others = [];
        for (const [label, cell, offs] of [["web", WEB, [[0.37, 0.41, 0.43]]], ["short grass", GRASS, [[0.5, 0.2, 0.5], [0.42, 0.08, 0.57]]], ["tall grass upper", TALL_UP, [[0.5, 0.3, 0.5]]], ["tall grass", TALL, [[0.5, 0.6, 0.5]]]]) {
            for (const off of offs) for (const d of dirs) others.push(cast(label, cell, off, d));
        }
        info("F23 plants and the cobweb from inside (logged)", others.map((r) => `${r.label} ${JSON.stringify(r.d)} → ${r.type}${r.at ? ` @${r.at.x},${r.at.y},${r.at.z}` : ""} ${r.face ?? ""} (exit ${r.exitFace}) fl ${JSON.stringify(r.fl)}: ${r.verdict}`));
        // pictures from inside: how much of each shows the block the eye is in (the core's real trace over this dimension)
        const adapter = dimensionAdapter(dim, MC_ENV);
        const keyOf = (c) => { try { return dim.getBlock(c)?.localizationKey; } catch { return undefined; } };
        const shots = {};
        for (const [label, cell, off] of [["leaves", LEAF, [0.37, 0.41, 0.43]], ["web", WEB, [0.37, 0.41, 0.43]], ["short grass", GRASS, [0.5, 0.2, 0.5]], ["tall grass upper", TALL_UP, [0.5, 0.3, 0.5]]]) {
            const key = keyOf(cell);
            const per = [];
            for (const [yaw, pitch] of [[0, 0], [90, 45], [200, -40]]) {
                const res = runCapture({ origin: { x: cell.x + off[0], y: cell.y + off[1], z: cell.z + off[2] }, yaw, pitch, w: 16, h: 12, vfov: 60, maxReach: 8 }, adapter);
                per.push({ yaw, pitch, own: res.top.find(([k]) => k === key)?.[1] ?? 0, top: res.top, hops: res.stats.hops, throws: res.stats.throws });
            }
            shots[label] = { key, per };
        }
        info("F23 pictures from inside (own = pixels showing the block the eye is in, of 192)", shots);
        // a photographer standing in the tall grass (eye 1.62 above the feet, off the centre) and sneaking (≈ 1.27): how
        // much of a level picture each way the grass covers (logged: the core paints a passable shape the ray hits)
        const tallKey = keyOf(TALL);
        const stand = {};
        for (const [label, h] of [["standing 1.62", 1.62], ["sneaking 1.27", 1.27]]) {
            stand[label] = [0, 90, 180, 270].map((yaw) => {
                const res = runCapture({ origin: { x: TALL.x + 0.31, y: TALL.y + h, z: TALL.z + 0.62 }, yaw, pitch: 0, w: 16, h: 12, vfov: 60, maxReach: 8 }, adapter);
                return { yaw, grass: res.top.find(([k]) => k === tallKey)?.[1] ?? 0, hops: res.stats.hops };
            });
        }
        info("F23 an eye in tall grass (grass = pixels of the tall grass, of 192)", stand);
        check("a picture from inside the leaves (three directions) never shows them: every ray is re-cast from where it leaves them", shots.leaves.per.every((p) => p.own === 0), shots.leaves);
    } finally {
        for (const c of [LEAF, WEB, GRASS, TALL_UP, TALL]) cmd(`setblock ${c.x} ${c.y} ${c.z} air`);
    }
}, { nocheats: true });

// ── the add-on's own blocks in a photo (v0.2, 2026-12-17) ─────────────────────────────────────────────────────────
// filmcam:darkroom_table and filmcam:photo_frame are in no vanilla colour table: a photo drew them as "unknown ids" and
// logged 'photo: block ids without a colour …'. The ownBlocks rule (core/capture_plan.js OWN_BLOCK_COLORS, switched on
// by engine/capture_world.js CAPTURE_OWN_BLOCKS) gives them the colours of their own textures. First the probe the rule
// rests on: what a ray does with the Photo Frame — a thin plate on a wall with its own geometry, no collision box and a
// 14 × 14 × 1 selection box — and what the engine reports as the two blocks' map colour.
// Measured on BDS 1.26.66.1 (2026-12-17, this test's first run): the frame is hit by its real plate — a ray at its front
// stops at 15/16 of the cell (face North), one through the cell's corner (outside the 14 × 14) or across the cell's
// middle passes it, a grazing ray hits the plate's edge at 1/16; with includePassableBlocks off it is not hit at all.
// And the engine DOES report a custom block's minecraft:map_color (color = tintedColor = the JSON's #7A2A2A / #8B6A3E,
// tintMethod None), so with the rule off the table was drawn in entry 50 and the frame in entry 13 — not mid-grey.
test("capture: the add-on's own blocks in a photo (v0.2) — a ray probe of the Photo Frame (is it hit, by which shape, with and without passable blocks) and of the blocks' map colour; then a real shot of a Darkroom Table and two Photo Frames on walls: their pixels carry the override's albedos (the table's sides and top apart, each frame by its look), none is mid-grey, the header counts them, and no 'block ids without a colour' line is logged", onPlan(async () => {
    const TABLE = "filmcam:darkroom_table", FRAME = "filmcam:photo_frame";
    const WOOL = "minecraft:white_wool";
    const T = { x: 16, y: Y, z: 44 };               // the table, 8 blocks south of the photographer
    const PILLAR = { x: 13, z: 41 };                // a wool pillar with a frame on its north face
    const F = { x: PILLAR.x, y: Y + 1, z: PILLAR.z - 1 };
    const F2 = { x: 20, y: Y + 2, z: 47 };          // a second frame on the back wall
    let roll;
    const logged = [];
    const realLog = M.ctx.log;
    try {
        fill(4, Y, 48, 28, Y + 13, 48, "white_wool");
        fill(PILLAR.x, Y, PILLAR.z, PILLAR.x, Y + 2, PILLAR.z, "white_wool");
        cmd(`setblock ${T.x} ${T.y} ${T.z} ${TABLE}`);
        cmd(`setblock ${F.x} ${F.y} ${F.z} ${FRAME} ["minecraft:block_face"="north","filmcam:pic"=2]`);
        cmd(`setblock ${F2.x} ${F2.y} ${F2.z} ${FRAME} ["minecraft:block_face"="north","filmcam:pic"=0]`);
        await sleep(20); // the light of the new blocks settles
        const fb = dim.getBlock(F);
        check("the scene stands: the table, and two frames on the north faces of their walls", dim.getBlock(T)?.typeId === TABLE && fb?.typeId === FRAME && fb.permutation.getState("minecraft:block_face") === "north" &&
            dim.getBlock(F2)?.typeId === FRAME, { table: dim.getBlock(T)?.typeId, frame: fb?.typeId, face: fb?.permutation.getState("minecraft:block_face") });

        // ── the probe: rays at the frame (its plate lies against the wall: z from F.z + 15/16 to F.z + 1) ──
        const cast = (from, dir, o = {}) => {
            try {
                const hit = dim.getBlockFromRay(from, dir, { maxDistance: 8, includeLiquidBlocks: true, includePassableBlocks: true, ...o });
                if (!hit) return { miss: true };
                const loc = hit.block.location;
                const t = hitDistance(from, dir, loc, hit.face, hit.faceLocation, 0);
                return { typeId: hit.block.typeId, face: hit.face, cell: [loc.x, loc.y, loc.z], faceLocation: [r3(hit.faceLocation.x), r3(hit.faceLocation.y), r3(hit.faceLocation.z)],
                    point: [r3(from.x + dir.x * t), r3(from.y + dir.y * t), r3(from.z + dir.z * t)], t: r3(t) };
            } catch (e) { return { threw: String(e) }; }
        };
        const SOUTH = { x: 0, y: 0, z: 1 }, EAST = { x: 1, y: 0, z: 0 }, DOWN = { x: 0, y: -1, z: 0 };
        const probe = {
            frontCentre: cast({ x: F.x + 0.5, y: F.y + 0.5, z: F.z - 3.5 }, SOUTH),
            frontNoPassable: cast({ x: F.x + 0.5, y: F.y + 0.5, z: F.z - 3.5 }, SOUTH, { includePassableBlocks: false }),
            frontNearEdge: cast({ x: F.x + 0.1, y: F.y + 0.1, z: F.z - 3.5 }, SOUTH),     // inside the 14 × 14 plate (1/16 … 15/16)
            frontCorner: cast({ x: F.x + 0.02, y: F.y + 0.02, z: F.z - 3.5 }, SOUTH),     // inside the cell, outside the plate
            sideMidCell: cast({ x: F.x - 2.5, y: F.y + 0.5, z: F.z + 0.5 }, EAST),        // across the cell's middle: in front of the plate
            sideThroughPlate: cast({ x: F.x - 2.5, y: F.y + 0.5, z: F.z + 0.97 }, EAST),  // through the plate's 1/16
            fromAboveMidCell: cast({ x: F.x + 0.5, y: F.y + 3.5, z: F.z + 0.5 }, DOWN),
            fromAboveThroughPlate: cast({ x: F.x + 0.5, y: F.y + 3.5, z: F.z + 0.97 }, DOWN),
            excluded: cast({ x: F.x + 0.5, y: F.y + 0.5, z: F.z - 3.5 }, SOUTH, { excludeTypes: [FRAME] }),
            tableFront: cast({ x: T.x + 0.5, y: T.y + 0.5, z: T.z - 3.5 }, SOUTH),
        };
        info("PROBE the Photo Frame under getBlockFromRay (BDS, this build): what each ray hit", probe);
        const mapColorOf = (pos) => {
            try {
                const c = dim.getBlock(pos)?.getComponent("minecraft:map_color");
                return c ? { color: c.color && [r3(c.color.red), r3(c.color.green), r3(c.color.blue)], tinted: c.tintedColor && [r3(c.tintedColor.red), r3(c.tintedColor.green), r3(c.tintedColor.blue)], tint: c.tintMethod } : null;
            } catch (e) { return { threw: String(e) }; }
        };
        info("PROBE minecraft:map_color of the add-on's blocks (their JSON sets #7A2A2A and #8B6A3E), and their localizationKey", {
            table: mapColorOf(T), frame: mapColorOf(F), tableKey: dim.getBlock(T)?.localizationKey, frameKey: fb?.localizationKey,
        });
        check("a ray at the frame's front hits the Photo Frame itself (north face) on its plate, 1/16 before the wall — not the wall behind it", probe.frontCentre.typeId === FRAME && probe.frontCentre.face === "North" &&
            Math.abs(probe.frontCentre.point[2] - (F.z + 15 / 16)) < 0.002, probe.frontCentre);
        check("…by its real shape, the 14 × 14 × 1 plate: hit near the plate's edge and through its 1/16 from the side and from above; passed in the cell's corner and across the cell's middle",
            probe.frontNearEdge.typeId === FRAME && probe.sideThroughPlate.typeId === FRAME && probe.sideThroughPlate.face === "West" && Math.abs(probe.sideThroughPlate.point[0] - (F.x + 1 / 16)) < 0.002 &&
            probe.fromAboveThroughPlate.typeId === FRAME && probe.frontCorner.typeId === WOOL && probe.sideMidCell.typeId !== FRAME && probe.fromAboveMidCell.typeId !== FRAME,
            { nearEdge: probe.frontNearEdge.typeId, side: probe.sideThroughPlate, above: probe.fromAboveThroughPlate.typeId, corner: probe.frontCorner.typeId, mid: probe.sideMidCell });
        check("…only as a passable block (it has no collision box): with includePassableBlocks off the ray goes through to the wall — the capture always casts with it on", probe.frontNoPassable.typeId === WOOL, probe.frontNoPassable);
        const mc = { table: mapColorOf(T), frame: mapColorOf(F) };
        check("the engine reports the custom blocks' minecraft:map_color (the JSON's #7A2A2A and #8B6A3E): with the rule off they were drawn in that colour, not mid-grey",
            Math.abs((mc.table?.tinted?.[0] ?? 0) - 0x7a / 255) < 0.01 && Math.abs((mc.frame?.tinted?.[0] ?? 0) - 0x8b / 255) < 0.01, mc);
        check("…and with the frame's type excluded it reaches the wall (the capture's re-cast works on it)", probe.excluded.typeId === WOOL, probe.excluded);
        check("a ray at the table hits it as a full block", probe.tableFront.typeId === TABLE && probe.tableFront.face === "North" && Math.abs(probe.tableFront.t - 3.5) < 0.01, probe.tableFront);

        // ── what the rule changes, on the same rays: off (v0.1), then on ──
        const adapter = dimensionAdapter(dim, MC_ENV);
        const small = { origin: { x: 16.5, y: Y + 1.62, z: 36.5 }, yaw: 0, pitch: 8, w: 80, h: 60, vfov: 60, maxReach: 96, heightRange: { min: -64, max: 320 } };
        const off = runCapture(small, adapter), on = runCapture({ ...small, ownBlocks: true }, adapter);
        const albedosAt = (res, other) => { const out = {}; for (let k = 0; k < res.words.length; k++) if (res.words[k] !== other.words[k]) { const a = albedoOf(res.words[k]); out[a] = (out[a] ?? 0) + 1; } return out; };
        check("off (v0.1): the table is drawn in the nearest entry to its map colour and the frames in theirs — never mid-grey on this engine", albedosAt(off, on)[nearestGeneral([0x7a, 0x2a, 0x2a])] > 0 &&
            albedosAt(off, on)[nearestGeneral([0x8b, 0x6a, 0x3e])] > 0 && !(MID_GREY in albedosAt(off, on)), albedosAt(off, on));
        info("the rule off (v0.1) and on, 80×60, the same pose: the pixels that differ, by albedo, and the ids each lists as unknown", { off: albedosAt(off, on), on: albedosAt(on, off), unknownOff: off.stats.unknown, unknownOn: on.stats.unknown });
        check("off: the two blocks are unknown ids (what logged 'block ids without a colour'); on: no unknown id is left", off.stats.unknown.includes(TABLE) && on.stats.unknown.length === 0, { off: off.stats.unknown, on: on.stats.unknown });
        const ownAlbedos = [OWN_BLOCK_COLORS[TABLE].albedo, OWN_BLOCK_COLORS[TABLE].top, ...OWN_BLOCK_COLORS[FRAME].byState];
        check("…the rule casts the same rays and changes only pixels of those blocks", on.stats.casts === off.stats.casts && Object.keys(albedosAt(on, off)).every((a) => ownAlbedos.includes(Number(a))), { casts: [on.stats.casts, off.stats.casts], on: albedosAt(on, off) });

        // ── the real shot ──
        const sim = spawnSim("filmcam_own", 16, 36, 0);
        sim.teleport({ x: 16.5, y: Y, z: 36.5 }, { dimension: dim, rotation: { x: 8, y: 0 } });
        await sleep(20);
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        try { M.ctx.log = (m) => { logged.push(String(m)); return realLog(m); }; } catch (e) { info("ctx.log could not be observed", String(e)); }
        M.ENGINE.capture.shutter(sim, shot());
        roll = M.ctx.queue.jobOf(sim.id)?.data?.roll;
        await waitFor(() => M.ctx.queue.status().size === 0, 900, 1);
        await sleep(5);
        const last = __captureTest.area()?.last;
        const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, 0));
        check(`the frame is stored and decodes (${CAPTURE_W}×${CAPTURE_H}); no ray threw`, dec.ok === true && last?.outcome === "stored" && last.stats?.throws === 0, dec.ok === true ? { outcome: last?.outcome, throws: last?.stats?.throws } : dec);
        if (dec.ok !== true) return;
        const words = dec.words, h = dec.header;
        const count = (pred) => { let n = 0; for (const w of words) if (pred(w)) n++; return n; };
        const block = (a) => (w) => kindOf(w) === KIND_BLOCK && albedoOf(w) === a;
        const own = { table: OWN_BLOCK_COLORS[TABLE], frame: OWN_BLOCK_COLORS[FRAME] };
        const side = count(block(own.table.albedo)), top = count(block(own.table.top));
        // the near frame holds a colour picture (pic 2), the far one is empty (pic 0): each has its own look's tone
        const colourPx = count(block(own.frame.byState[2])), emptyPx = count(block(own.frame.byState[0]));
        const topOf = (key) => (h.top ?? []).find(([k]) => k === key)?.[1] ?? 0;
        const tableKey = dim.getBlock(T)?.localizationKey, frameKey = fb?.localizationKey;
        info("the shot: pixels of the table's sides (albedo 26), its top (65), the frame with a colour picture (80), the empty frame (21), mid-grey (11), and the header's top list",
            { side, top, colourPx, emptyPx, midGrey: count(block(MID_GREY)), headerTop: h.top, wool: blockColor(WOOL)?.albedo });
        check("the Darkroom Table is in the picture in its own colours: its side (albedo 26, the bench's wood) and its top (65, the trays), every pixel the header counts for it", side > 60 && top > 10 &&
            side + top === topOf(tableKey), { side, top, header: topOf(tableKey), tableKey });
        check("the Photo Frames are in the picture, each in the tone of its look — the one with a colour picture (pic 2: albedo 80) and the empty one (pic 0: 21) — every pixel the header counts for them",
            colourPx > 150 && emptyPx > 20 && colourPx + emptyPx === topOf(frameKey), { colourPx, emptyPx, header: topOf(frameKey), frameKey });
        check("not one mid-grey pixel is left (the scene has no stone: mid-grey was what an unknown id got)", count(block(MID_GREY)) === 0, count(block(MID_GREY)));
        check("the job met no unknown id, and no 'block ids without a colour' line was logged", Array.isArray(last?.stats?.unknown) && last.stats.unknown.length === 0 &&
            !logged.some((m) => /without a colour/.test(m)), { unknown: last?.stats?.unknown, logged: logged.filter((m) => /photo:/.test(m)) });
    } finally {
        try { M.ctx.log = realLog; } catch { /* was never replaced */ }
        fill(4, Y, 36, 28, Y + 13, 48, "air");
        dropRolls(roll);
        await sleep(3);
        for (const e of dim.getEntities({ type: "minecraft:item", location: { x: 16, y: Y, z: 42 }, maxDistance: 16 })) { try { e.remove(); } catch { /* gone */ } }
    }
}), { nocheats: true });

// ── the tinted plants: what minecraft:map_color says (v0.2 picture fix, 2026-12-17) ────────────────────────────────
// The retail walk found tall grass, large ferns, bushes and sugar cane drawn untinted (the PLANT map colour) while the
// game tints them like the grass. Before an override: which of the plants and leaves the engine gives a map_color at
// all, its color, its tintedColor (the biome tint applied) and its tint method, here on the suite's grass.
test("capture: map_color probe — the tinted blocks and plants (grass, short and tall grass, ferns, bush, sugar cane, every kind of leaves, vines, water, a lily pad): which have the component, its color, tintedColor and tint method, the biome", async () => {
    const X0 = 2, Z0 = 34;
    const kinds = [
        ["grass_block"], ["short_grass"], ["fern"], ["tall_grass", 2], ["large_fern", 2], ["bush"], ["reeds"], ["vine"],
        ['oak_leaves ["persistent_bit"=true]'], ['birch_leaves ["persistent_bit"=true]'], ['spruce_leaves ["persistent_bit"=true]'],
        ['jungle_leaves ["persistent_bit"=true]'], ['acacia_leaves ["persistent_bit"=true]'], ['dark_oak_leaves ["persistent_bit"=true]'],
        ['mangrove_leaves ["persistent_bit"=true]'], ['azalea_leaves ["persistent_bit"=true]'], ['cherry_leaves ["persistent_bit"=true]'],
        ["waterlily"], ["water"], ["poppy"], ["oak_sapling"], ["melon_stem"], ["firefly_bush"], ["tall_dry_grass"],
    ];
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const out = {};
    const cells = [];
    try {
        kinds.forEach(([spec, tall], k) => {
            const x = X0 + (k % 12) * 2, z = Z0 + Math.floor(k / 12) * 3;
            const id = spec.split(" ")[0];
            if (id === "grass_block") return cells.push([id, { x, y: FLOOR, z }]);
            if (id === "waterlily") { cmd(`setblock ${x} ${FLOOR} ${z} water`); cmd(`setblock ${x} ${Y} ${z} waterlily`); cells.push([id, { x, y: Y, z }]); cells.push(["water", { x, y: FLOOR, z }]); return; }
            if (id === "water") return;
            if (tall) {
                cmd(`setblock ${x} ${Y} ${z} ${id} ["upper_block_bit"=false]`);
                cmd(`setblock ${x} ${Y + 1} ${z} ${id} ["upper_block_bit"=true]`);
                cells.push([id, { x, y: Y, z }], [id + " (upper)", { x, y: Y + 1, z }]);
                return;
            }
            if (id === "vine") { cmd(`setblock ${x} ${Y} ${z + 1} stone`); cmd(`setblock ${x} ${Y} ${z} vine ["vine_direction_bits"=1]`); }
            else cmd(`setblock ${x} ${Y} ${z} ${spec}`);
            cells.push([id, { x, y: Y, z }]);
        });
        await sleep(2);
        for (const [label, pos] of cells) {
            try {
                const b = dim.getBlock(pos);
                const c = b?.getComponent("minecraft:map_color");
                out[label] = {
                    typeId: b?.typeId,
                    has: !!c,
                    color: c?.color ? [r3(c.color.red), r3(c.color.green), r3(c.color.blue)] : null,
                    tinted: c?.tintedColor ? [r3(c.tintedColor.red), r3(c.tintedColor.green), r3(c.tintedColor.blue)] : null,
                    method: c ? (() => { try { return String(c.tintMethod); } catch (e) { return `threw ${e}`; } })() : null,
                };
            } catch (e) { out[label] = { threw: String(e) }; }
        }
        let biome = "";
        try { biome = dim.getBiome({ x: X0, y: Y, z: Z0 })?.id ?? ""; } catch (e) { biome = String(e); }
        info("PROBE minecraft:map_color of the tinted blocks and plants (color / tintedColor 0..1, the tint method) — biome " + biome, out);
        check("the probe placed every block it reads", cells.every(([label, pos]) => { try { return dim.getBlock(pos)?.typeId === "minecraft:" + label.split(" ")[0]; } catch { return false; } }),
            cells.map(([label, pos]) => [label, (() => { try { return dim.getBlock(pos)?.typeId; } catch { return "?"; } })()]));
        check("the grass block has a map_color with a tint (what a photo's grass colour has come from since v0.1)", out.grass_block?.has === true && Array.isArray(out.grass_block?.tinted), out.grass_block);
        // what core/capture_plan.js biomeTints rests on: the plants below never report the grass tint — BDS 1.26.66.1 gives
        // them no map_color, 1.26.70.3 the untinted PLANT colour (0, 0.486, 0) with tint method None — so the rule takes
        // the ground's and never their own
        const plants = ["tall_grass", "tall_grass (upper)", "large_fern", "large_fern (upper)", "bush", "reeds"];
        check("short grass and ferns report the grass block's tint; tall grass (both halves), large ferns, bushes and sugar cane no grass tint (no map_color, or one with tint method None) — the biomeTints rule gives them the ground's",
            ["short_grass", "fern"].every((k) => JSON.stringify(out[k]?.tinted) === JSON.stringify(out.grass_block?.tinted)) &&
            plants.every((k) => out[k]?.has === false || (out[k]?.method === "None" && JSON.stringify(out[k]?.tinted) !== JSON.stringify(out.grass_block?.tinted))),
            Object.fromEntries(plants.map((k) => [k, out[k]?.has ? { tinted: out[k].tinted, method: out[k].method } : null])));
        check("every kind of leaves the table holds for tinted (oak, jungle, acacia, dark oak, mangrove) and birch and spruce leaves (TINTED_LEAVES) report a tint", ["oak_leaves", "jungle_leaves", "acacia_leaves", "dark_oak_leaves", "mangrove_leaves", ...TINTED_LEAVES].every((k) => Array.isArray(out[k]?.tinted)),
            Object.fromEntries(["oak_leaves", ...TINTED_LEAVES].map((k) => [k, out[k]?.tinted ?? null])));
    } finally {
        for (const [, pos] of cells.reverse()) cmd(`setblock ${pos.x} ${pos.y} ${pos.z} ${pos.y === FLOOR ? "grass" : "air"}`);
        fill(X0, Y, Z0, X0 + 24, Y + 1, Z0 + 6, "air");
        fill(X0, FLOOR, Z0, X0 + 24, FLOOR, Z0 + 6, "grass");
    }
}, { nocheats: true });

// The biomeTints rule on this engine (2026-12-17): the plants without a map_color in the grass tint of their ground, birch
// and spruce leaves in theirs, a tinted leaf's east/west faces shaded like north/south, the grass sprites lit like the
// ground — the same rays, only those pixels; and the real shutter's frame carries it (engine/capture_world.js
// CAPTURE_BIOME_TINTS).
test("capture: biomeTints on this engine — tall grass, a large fern, a bush and sugar cane take the grass block's map_color tint, birch leaves their own map_color tint, the oak's and the birch's west faces the north/south face code, the grass sprites face Up; the rule off is v0.1 (PLANT, unread); the same rays; a real shutter's frame has it", onPlan(async () => {
    const X = 4, Z = 44;
    const row = ["tall_grass", "large_fern", "bush", "reeds", "short_grass", "fern", "birch_leaves", "oak_leaves", "poppy"];
    // a small pond in front of the row: water in the floor over a grass block (the walk's pond had grass under its water)
    const pond = [];
    for (let x = X + 7; x <= X + 9; x++) for (let z = Z - 5; z <= Z - 4; z++) pond.push({ x, z });
    const under = [];
    let roll;
    try {
        // the real shutter's frame is cast over ticks and compared with captures made after it: the weather may not change
        // meanwhile (a natural thunderstorm moves every outdoor pixel's light, see settledClearSky)
        const sky = await settledClearSky({ x: X + 8, y: Y, z: Z });
        check("a settled clear sky first: `weather clear`, the open sky's light still for 80 ticks", sky.ok === true, sky);
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
        row.forEach((id, k) => {
            const x = X + 2 * k;
            if (id === "tall_grass" || id === "large_fern") {
                cmd(`setblock ${x} ${Y} ${Z} ${id} ["upper_block_bit"=false]`);
                cmd(`setblock ${x} ${Y + 1} ${Z} ${id} ["upper_block_bit"=true]`);
            } else if (id.endsWith("_leaves")) cmd(`setblock ${x} ${Y} ${Z} ${id} ["persistent_bit"=true]`);
            else cmd(`setblock ${x} ${Y} ${Z} ${id}`);
        });
        for (const c of pond) {
            under.push([c, dim.getBlock({ x: c.x, y: FLOOR - 1, z: c.z })?.typeId ?? "minecraft:dirt"]);
            cmd(`setblock ${c.x} ${FLOOR - 1} ${c.z} grass`);
            cmd(`setblock ${c.x} ${FLOOR} ${c.z} water`);
        }
        await sleep(20);
        const tintOf = (pos) => { const c = dim.getBlock(pos)?.getComponent("minecraft:map_color")?.tintedColor; return c ? [c.red * 255, c.green * 255, c.blue * 255] : null; };
        const ground = tintOf({ x: X, y: FLOOR, z: Z });
        const tintEntry = (c, k = 1) => nearestAlbedo(Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k), ALBEDO_TINT_START, ALBEDO_TINT_START + ALBEDO_TINT_COUNT - 1);
        const adapter = dimensionAdapter(dim, MC_ENV);
        // the eye 11 blocks north of the row, looking south at it: both captures in this tick (nothing changes between)
        const p = { origin: { x: X + 8.4, y: Y + 1.62, z: Z - 11.3 }, yaw: 0, pitch: 8, w: 160, h: 120, vfov: 60, maxReach: 24, heightRange: { min: -64, max: 320 } };
        const off = runCapture(p, adapter), on = runCapture({ ...p, biomeTints: true }, adapter);
        const keyOf = Object.fromEntries(row.map((id, k) => [id, (() => { try { return dim.getBlock({ x: X + 2 * k, y: Y, z: Z })?.localizationKey; } catch { return undefined; } })()]));
        // which pixel shows what: the ray's cell from the depth is too coarse — ask the engine once per pixel of the 'on' picture
        const cam = rayCamera(basisFromRotation(p.yaw, p.pitch), p.w, p.h, p.vfov);
        const byId = {};
        for (let k = 0; k < on.words.length; k++) {
            const d = rayDir(cam, k % p.w, Math.floor(k / p.w));
            let id, face;
            try {
                const hit = dim.getBlockFromRay(p.origin, d, { maxDistance: 30, includeLiquidBlocks: true, includePassableBlocks: true });
                id = hit?.block.typeId;
                face = hit?.face;
            } catch { id = undefined; }
            const bare = id?.slice(10);
            if (!bare || !row.includes(bare) || kindOf(on.words[k]) !== KIND_BLOCK) continue;
            const e = (byId[bare] ??= { px: 0, off: {}, on: {}, faceUp: 0, ew: 0, ewOff: {}, ewOn: {} });
            e.px++;
            e.off[albedoOf(off.words[k])] = (e.off[albedoOf(off.words[k])] ?? 0) + 1;
            e.on[albedoOf(on.words[k])] = (e.on[albedoOf(on.words[k])] ?? 0) + 1;
            if (faceOf(on.words[k]) === FACE_UP) e.faceUp++;
            // the face codes of the pixels the engine says strike an east or west face (the leaves' west faces here)
            if (face === "East" || face === "West") {
                e.ew++;
                e.ewOff[faceOf(off.words[k])] = (e.ewOff[faceOf(off.words[k])] ?? 0) + 1;
                e.ewOn[faceOf(on.words[k])] = (e.ewOn[faceOf(on.words[k])] ?? 0) + 1;
            }
        }
        info("biomeTints on BDS: per block, its pixels' albedos with the rule off and on (the ground's tint, the leaves' readings)", { ground: ground?.map(Math.round), byId, keyOf });
        const want = tintEntry(ground ?? PLAINS_GRASS_TINT);
        const mainly = (o, a) => (o[a] ?? 0) >= 0.9 * Object.values(o).reduce((x, y) => x + y, 0);
        for (const id of GROUND_TINTED) {
            const e = byId[id];
            check(`${id}: off the PLANT map colour (7), on the grass block's tint entry (${want}), lit like the ground (face Up)`, !!e && e.px > 20 && mainly(e.off, 7) && mainly(e.on, want) && e.faceUp >= 0.9 * e.px, e);
        }
        for (const id of ["short_grass", "fern"]) {
            const e = byId[id];
            check(`${id}: its own tint entry either way, face Up with the rule`, !!e && mainly(e.off, want) && mainly(e.on, want) && e.faceUp >= 0.9 * e.px, e);
        }
        const birch = tintOf({ x: X + 12, y: Y, z: Z }), oak = tintOf({ x: X + 14, y: Y, z: Z });
        check("birch leaves: off PLANT (unread), on the entry of their own map_color tint", !!birch && mainly(byId.birch_leaves?.off ?? {}, 7) && mainly(byId.birch_leaves?.on ?? {}, tintEntry(birch)), { birch, e: byId.birch_leaves });
        check("oak leaves: their tint's entry either way (v0.1's)", !!oak && mainly(byId.oak_leaves?.off ?? {}, tintEntry(oak)) && mainly(byId.oak_leaves?.on ?? {}, tintEntry(oak)), { oak, e: byId.oak_leaves });
        // the trees green on every face (the owner, 2026-12-17): a tinted leaf's east/west faces shaded like north/south
        for (const id of ["birch_leaves", "oak_leaves"]) {
            const e = byId[id];
            check(`${id} struck on a west face (the engine's hit face): with the rule the north/south face code (LEAF_FACES), off the east/west one`,
                !!e && e.ew >= 10 && mainly(e.ewOn, LEAF_FACES[FACE_EW]) && LEAF_FACES[FACE_EW] === FACE_NS && mainly(e.ewOff, FACE_EW), e && { ew: e.ew, on: e.ewOn, off: e.ewOff });
        }
        check("the poppy is untouched", !!byId.poppy && JSON.stringify(byId.poppy.off) === JSON.stringify(byId.poppy.on), byId.poppy);
        // the pond's grass seen through its water: the tint darkened (TINT_TEXTURE) before the water is mixed in — develop
        // leaves a word with the water flag as it is — so darker than v0.1's mix of the tint itself
        const luma = (a) => 0.299 * ALBEDO_V1[a][0] + 0.587 * ALBEDO_V1[a][1] + 0.114 * ALBEDO_V1[a][2];
        let wet = 0, darker = 0, lighter = 0;
        for (let k = 0; k < on.words.length; k++) {
            const w = off.words[k];
            if (kindOf(w) !== KIND_BLOCK || !hasFlag(w, FLAG_WATER) || !hasFlag(w, FLAG_FOLIAGE)) continue;
            wet++;
            const a = luma(albedoOf(on.words[k])), b = luma(albedoOf(w));
            if (a < b) darker++;
            else if (a > b) lighter++;
        }
        check("the pond's grass under its water: darker with the rule (the tint × TINT_TEXTURE, then the water) — never lighter, darker on most pixels (the nearest colour of the deepest views may be the same)", wet > 30 && lighter === 0 && darker >= 0.8 * wet, { wet, darker, lighter });
        let other = 0;
        for (let k = 0; k < on.words.length; k++) if (on.words[k] !== off.words[k] && !(kindOf(off.words[k]) === KIND_BLOCK && hasFlag(off.words[k], FLAG_FOLIAGE))) other++;
        check("the same rays and header counters; only foliage pixels change", on.stats.casts === off.stats.casts && JSON.stringify(on.top) === JSON.stringify(off.top) && other === 0, { casts: [on.stats.casts, off.stats.casts], other });
        // the real shutter: CAPTURE_BIOME_TINTS goes into every shot — its frame is, pixel for pixel (entities aside), the
        // capture of the same pose with every rule the engine passes, and not the one without biomeTints
        const sim = spawnSim("filmcam_tints", X + 8, Z - 11, 0);
        sim.teleport({ x: p.origin.x, y: Y, z: p.origin.z }, { dimension: dim, rotation: { x: p.pitch, y: 0 } });
        await sleep(20);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        M.ENGINE.capture.shutter(sim, shot());
        const job = M.ctx.queue.jobOf(sim.id)?.data;
        roll = job?.roll;
        const params = job?.params;
        await settled(sim);
        const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, 0));
        check("the shutter's capture params carry biomeTints (engine/capture_world.js readSnapshot)", params?.biomeTints === true, params && { biomeTints: params.biomeTints, ownBlocks: params.ownBlocks, plantPass: params.plantPass });
        const withRule = captureLikeShutter({ ...params, biomeTints: true }, adapter), without = captureLikeShutter({ ...params, biomeTints: false }, adapter);
        const differ = (a, b) => { let n = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) n++; return n; };
        const vsRule = dec.ok === true ? differ(dec.words, withRule.words) : -1, vsNone = dec.ok === true ? differ(dec.words, without.words) : -1;
        check("a real shutter's frame is, pixel for pixel, the capture of its own params with biomeTints — not the one without it (the plants' pixels apart)", vsRule === 0 && vsNone > 50, { vsRule, vsNone, ok: dec.ok });
        const lightAtEnd = openSkyLight(dim, { x: X + 8, y: Y, z: Z }, dim.heightRange);
        check("…and the sky's light was the same from the first capture to the last", lightAtEnd === sky.light, { light: sky.light, lightAtEnd });
    } finally {
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
        for (const [c, id] of under) cmd(`setblock ${c.x} ${FLOOR - 1} ${c.z} ${id.replace("minecraft:", "")}`);
        dropRolls(roll);
    }
}), { nocheats: true });

// The materials rule on this engine (2026-12-18, v0.2.1: the retail calibration of blocks, leaves, plants and water): a
// row of blocks MATERIAL_BLOCKS names, a grass block's side, flowers with a head over a stem (a double one too), tinted
// and untinted leaves, sugar cane by a pond — each pixel the entry the rule gives what the engine says it shows; the rule
// off is 0.2.0; the same rays; and a real shutter's frame has it (engine/capture_world.js CAPTURE_MATERIALS).
test("capture: materials on this engine — blocks of MATERIAL_BLOCKS take their entries by the face struck (off: the table's), the grass block's side its dirt-like entry, a poppy and a lilac a head over a stem, tinted leaves the green pick of THIS engine's map_color tint per face, cherry and pale oak LEAF_COLORS, azalea per face the green pick of its own face (GREEN_LEAVES), sugar cane its ground's tint × REEDS_TEXTURE, a pond's floor mixed under the surface with the surface's face code and light; the same rays and counters; a real shutter's frame has it", onPlan(async () => {
    const X = 3, Z = 48;
    const blocks = ["brick_block", "hay_block", "hardened_clay", "white_wool", "iron_block", "diorite"];
    const leaves = ["oak_leaves", "birch_leaves", "cherry_leaves", "pale_oak_leaves", "azalea_leaves"];
    const under = [];
    let roll;
    try {
        const sky = await settledClearSky({ x: X + 10, y: Y, z: Z });
        check("a settled clear sky first: `weather clear`, the open sky's light still for 80 ticks", sky.ok === true, sky);
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
        // the row: each block two high at z 50, leaves on top of it (persistent)
        blocks.forEach((id, k) => fill(X + 2 * k, Y, Z + 2, X + 2 * k, Y + 1, Z + 2, id));
        leaves.forEach((id, k) => cmd(`setblock ${X + 2 * k} ${Y + 2} ${Z + 2} ${id} ["persistent_bit"=true]`));
        // a grass block standing on the floor (its north side in view), flowers, a lilac
        cmd(`setblock ${X + 13} ${Y} ${Z} grass`);
        cmd(`setblock ${X + 1} ${Y} ${Z - 2} poppy`);
        cmd(`setblock ${X + 3} ${Y} ${Z - 2} allium`);
        cmd(`setblock ${X + 5} ${Y} ${Z - 2} lilac ["upper_block_bit"=false]`);
        cmd(`setblock ${X + 5} ${Y + 1} ${Z - 2} lilac ["upper_block_bit"=true]`);
        // a pond one deep over a stone floor, sugar cane on the grass beside it
        for (let x = X + 8; x <= X + 11; x++) for (let z = Z - 6; z <= Z - 4; z++) {
            under.push([{ x, z }, dim.getBlock({ x, y: FLOOR - 1, z })?.typeId ?? "minecraft:dirt"]);
            cmd(`setblock ${x} ${FLOOR - 1} ${z} stone`);
            cmd(`setblock ${x} ${FLOOR} ${z} water`);
        }
        cmd(`setblock ${X + 12} ${Y} ${Z - 5} reeds`);
        cmd(`setblock ${X + 12} ${Y + 1} ${Z - 5} reeds`);
        await sleep(20);
        const tintOf = (pos) => { const c = dim.getBlock(pos)?.getComponent("minecraft:map_color")?.tintedColor; return c ? [c.red * 255, c.green * 255, c.blue * 255] : null; };
        const adapter = dimensionAdapter(dim, MC_ENV);
        const p = { origin: { x: X + 7.4, y: Y + 2.62, z: Z - 10.3 }, yaw: 0, pitch: 12, w: 160, h: 120, vfov: 60, maxReach: 24, heightRange: { min: -64, max: 320 },
            plantPass: false, ownBlocks: true, biomeTints: true };
        const off = runCapture(p, adapter), on = runCapture({ ...p, materials: true }, adapter);
        check("the same rays and header counters with the rule on and off", on.stats.casts === off.stats.casts && JSON.stringify(on.top) === JSON.stringify(off.top), { casts: [on.stats.casts, off.stats.casts] });
        // which pixel shows what: the engine's own ray per pixel (its block, its face, the cast's hit point)
        const cam = rayCamera(basisFromRotation(p.yaw, p.pitch), p.w, p.h, p.vfov);
        const seen = {}, wet = [];
        const names = new Set([...blocks, ...leaves, "grass_block", "poppy", "allium", "lilac", "reeds", "water"]);
        for (let k = 0; k < on.words.length; k++) {
            const d = rayDir(cam, k % p.w, Math.floor(k / p.w));
            // the getters of a hit in a chunk that is not ticking throw (F46): read them inside the try
            let id, face;
            try {
                const hit = dim.getBlockFromRay(p.origin, d, { maxDistance: 24, includeLiquidBlocks: true, includePassableBlocks: true });
                id = hit?.block.typeId?.slice(10);
                face = hit?.face;
            } catch { id = undefined; }
            if (!id || !names.has(id) || kindOf(on.words[k]) !== KIND_BLOCK) continue;
            const hit = { face };
            const e = (seen[id] ??= { px: 0, on: {}, off: {}, faces: {}, lit: {} });
            e.px++;
            const a = unpackPixel(on.words[k]), b = unpackPixel(off.words[k]);
            const key = `${hit.face}:${a.albedo}/${a.face}`;
            e.on[key] = (e.on[key] ?? 0) + 1;
            // a tinted leaf's pick follows the light its word stores
            if (id.endsWith("_leaves")) { const lk = `${key}@${a.L}/${a.S}`; e.lit[lk] = (e.lit[lk] ?? 0) + 1; }
            e.off[`${hit.face}:${b.albedo}/${b.face}`] = (e.off[`${hit.face}:${b.albedo}/${b.face}`] ?? 0) + 1;
            if (id === "water") wet.push([a.face, a.L, a.flags]);
            if (id === "lilac" || id === "poppy" || id === "allium") e.faces[a.albedo] = (e.faces[a.albedo] ?? 0) + 1;
        }
        info("materials on BDS: per block the engine's face struck : the word's albedo / face code, on and off", seen);
        const slotOf = (/** @type {string} */ f) => (f === "Up" ? 0 : f === "Down" ? 2 : 1);
        const only = (/** @type {Record<string, number>} */ o, /** @type {(face: string, albedo: number, code: number) => boolean} */ ok) =>
            Object.entries(o).every(([key, n]) => { const [face, rest] = key.split(":"); const [a, c] = rest.split("/").map(Number); return ok(face, a, c) || n <= 2; });
        for (const id of blocks) {
            const e = seen[id], m = MATERIAL_BLOCKS[id], table = blockColor(`minecraft:${id}`);
            check(`${id}: on, the entry of MATERIAL_BLOCKS by the face struck; off, the table's (0.2.0)`, !!e && e.px > 30 &&
                only(e.on, (f, a) => a === (m[slotOf(f)] ?? table.albedo)) && only(e.off, (f, a) => a === (f === "Up" && table.top !== undefined ? table.top : table.albedo)), e);
        }
        const g = seen.grass_block;
        check("the grass block: its north side the dirt-like side's entry (34), its top the tint as before", !!g && only(g.on, (f, a) => (f === "Up" ? true : a === MATERIAL_BLOCKS.grass_block[1])) && Object.keys(g.on).some((k) => k.startsWith("North:34")), g);
        for (const id of ["poppy", "lilac"]) {
            const e = seen[id], P = PLANT_COLORS[id];
            check(`${id}: its pixels the head's or the stem's entry (both shown), off the PLANT colour (7)`, !!e && e.px > 20 && (e.faces[P.head[0]] ?? 0) > 0 && (e.faces[P.stem[0]] ?? 0) > 0 &&
                Object.keys(e.faces).every((a) => Number(a) === P.head[0] || Number(a) === P.stem[0]) && only(e.off, (f, a) => a === 7), e);
        }
        const groundTint = tintOf({ x: X + 12, y: FLOOR, z: Z - 5 });
        const cane = nearestMaterial((groundTint ?? PLAINS_GRASS_TINT).map((c, k) => c * REEDS_TEXTURE[k]), FLAG_FOLIAGE);
        check("sugar cane: the pick of its ground's tint × REEDS_TEXTURE, with its face code", !!seen.reeds && only(seen.reeds.on, (f, a, c) => a === cane[0] && c === cane[1]), { cane, e: seen.reeds });
        for (const id of ["oak_leaves", "birch_leaves"]) {
            const tint = tintOf({ x: X + 2 * leaves.indexOf(id), y: Y + 2, z: Z + 2 });
            // the pick green at the light the word stores (L << 4 | S), nearest this engine's tint × LEAF_TEXTURE × LEAF_SHADE
            const pick = (/** @type {string} */ f, /** @type {number} */ L, /** @type {number} */ S) => nearestMaterial(tint.map((c, k) => c * LEAF_TEXTURE[id][k] * LEAF_SHADE[f === "Up" ? 0 : f === "Down" ? 3 : f === "North" || f === "South" ? 1 : 2]), FLAG_FOLIAGE, (L << 4) | S);
            const okLit = !!seen[id] && Object.entries(seen[id].lit).every(([key, n]) => {
                const [face, rest] = key.split(":"), [ac, ls] = rest.split("@"), [a, c] = ac.split("/").map(Number), [L, S] = ls.split("/").map(Number);
                const q = pick(face, L, S);
                return (a === q[0] && c === q[1]) || n <= 2;
            });
            check(`${id}: per face struck the pick green at its word's light, of this engine's tint (${tint?.map(Math.round)})`, !!tint && !!seen[id] && seen[id].px > 20 && okLit, seen[id]);
        }
        for (const id of ["cherry_leaves", "pale_oak_leaves"]) {
            const L = LEAF_COLORS[id];
            check(`${id}: LEAF_COLORS by the face struck`, !!seen[id] && seen[id].px > 20 && only(seen[id].on, (f, a, c) => { const q = L[f === "Up" ? 0 : f === "Down" ? 3 : f === "North" || f === "South" ? 1 : 2]; return a === q[0] && c === q[1]; }), seen[id]);
        }
        // the azalea (no tint): per face struck the pick green at its word's light nearest the game's face (GREEN_LEAVES)
        const azaleaOk = !!seen.azalea_leaves && Object.entries(seen.azalea_leaves.lit).every(([key, n]) => {
            const [face, rest] = key.split(":"), [ac, ls] = rest.split("@"), [a, c] = ac.split("/").map(Number), [L, S] = ls.split("/").map(Number);
            const q = nearestMaterial(GREEN_LEAVES.azalea_leaves[face === "Up" ? 0 : face === "Down" ? 3 : face === "North" || face === "South" ? 1 : 2], FLAG_FOLIAGE, (L << 4) | S);
            return (a === q[0] && c === q[1]) || n <= 2;
        });
        check("azalea leaves: per face struck the pick green at its word's light nearest its own face (GREEN_LEAVES); off the PLANT green (7)", azaleaOk && seen.azalea_leaves.px > 20 && only(seen.azalea_leaves.off, (f, a) => a === 7), seen.azalea_leaves);
        const surfaceL = dim.getLightLevel({ x: X + 9, y: Y, z: Z - 5 });
        check("the pond: its floor under the surface — the water flag, the surface's face code (Up) and the light above the surface", wet.length > 30 && wet.every(([f, L, fl]) => f === FACE_UP && L === surfaceL && (fl & FLAG_WATER)), { n: wet.length, surfaceL, first: wet.slice(0, 5) });
        // the real shutter: CAPTURE_MATERIALS goes into every shot
        const sim = spawnSim("filmcam_materials", X + 7, Z - 10, 0);
        sim.teleport({ x: p.origin.x, y: Y, z: p.origin.z }, { dimension: dim, rotation: { x: p.pitch, y: 0 } });
        await sleep(20);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        M.ENGINE.capture.shutter(sim, shot());
        const job = M.ctx.queue.jobOf(sim.id)?.data;
        roll = job?.roll;
        const params = job?.params;
        await settled(sim);
        const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, 0));
        check("the shutter's capture params carry materials (engine/capture_world.js readSnapshot)", params?.materials === true && params?.biomeTints === true, params && { materials: params.materials, biomeTints: params.biomeTints });
        const withRule = captureLikeShutter({ ...params, materials: true }, adapter), without = captureLikeShutter({ ...params, materials: false }, adapter);
        const differ = (a, b) => { let n = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) n++; return n; };
        const vsRule = dec.ok === true ? differ(dec.words, withRule.words) : -1, vsNone = dec.ok === true ? differ(dec.words, without.words) : -1;
        check("a real shutter's frame is, pixel for pixel, the capture of its own params with materials — not the one without it", vsRule === 0 && vsNone > 200, { vsRule, vsNone, ok: dec.ok });
        const lightAtEnd = openSkyLight(dim, { x: X + 10, y: Y, z: Z }, dim.heightRange);
        check("…and the sky's light was the same from the first capture to the last", lightAtEnd === sky.light, { light: sky.light, lightAtEnd });
    } finally {
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
        for (const [c, id] of under) cmd(`setblock ${c.x} ${FLOOR - 1} ${c.z} ${id.replace("minecraft:", "")}`);
        dropRolls(roll);
    }
}), { nocheats: true });

// The owner's decision (2026-12-17): the trees read GREEN on every face. Every leaf kind the biomeTints rule tints, with
// THIS engine's map_color (the unit tests take the probe's plains readings), struck on its top, its north face and its
// west face, developed with the light the capture stores set to full daylight, settled rain and dusk (sky light 15, 12,
// 9; tests/unit/capture_rules.test.mjs LEAF_LIGHTS): on the 16 levels the green level at least one above the red and the
// blue. Each leaf floats alone (persistent) and is shot from the north-west above, so no other block is in its picture.
test("capture: every leaf kind the biomeTints rule tints reads green on this engine — oak, jungle, acacia, dark oak, mangrove, birch and spruce leaves with this engine's map_color, struck on the top, north and west faces, developed at full light, in rain and at dusk (the light the capture stores set to 15, 12, 9): the green level at least one above the red and the blue on the 16 levels; the west faces carry the north/south face code; azalea and cherry leaves (no tint) are the same words with the rule — and with the materials rule (v0.2.1) every tinted kind still green on every face, cherry pink, azalea green on every face at the light its word stores (GREEN_LEAVES)", async () => {
    const X0 = 3, ZL = 46;
    const kinds = ["oak_leaves", "jungle_leaves", "acacia_leaves", "dark_oak_leaves", "mangrove_leaves", "birch_leaves", "spruce_leaves", "azalea_leaves", "cherry_leaves"];
    const TINTED = new Set(kinds.slice(0, 7));
    const LIGHTS = [["day", 15, { tod: 1300, wx: "clear" }], ["rain", 12, { tod: 1300, wx: "rain" }], ["dusk", 9, { tod: 13000, wx: "clear" }]];
    // the materials rule picks per light: its words are captured with the light the capture reads set to each of these
    // (night: sky light 4 in every weather, F61; the shade inside a crown by day; a thunderstorm) and developed as stored
    const MAT_LIGHTS = [...LIGHTS, ["thunder", 10, { tod: 1300, wx: "thunder" }], ["shade", 11, { tod: 1300, wx: "clear" }], ["night", 4, { tod: 18000, wx: "clear" }]];
    const at = (k) => ({ x: X0 + 3 * k, y: Y + 1, z: ZL });
    const lvl = (c) => [c >> 8, (c >> 4) & 15, c & 15];
    const green = (c) => lvl(c)[1] >= lvl(c)[0] + 1 && lvl(c)[1] >= lvl(c)[2] + 1;
    // the biomeTints words (0.2.0's path) in the light develop had when the rule was made (develop's integer light alone:
    // today's develop gives the game's dusk light, where the birch's top and bottom lose their green on that path —
    // tests/unit/capture_rules.test.mjs); the materials rule's words below in their frame's own light
    const developed = (w, L, h) => develop([packPixel({ ...unpackPixel(w), L, S: L })], { w: 1, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, ...h }, "color", { dayLight: false })[0];
    try {
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
        kinds.forEach((id, k) => { const b = at(k); cmd(`setblock ${b.x} ${b.y} ${b.z} ${id} ["persistent_bit"=true]`); });
        await sleep(10);
        const adapter = dimensionAdapter(dim, MC_ENV);
        const seen = {};
        for (const [k, id] of kinds.entries()) {
            const b = at(k);
            const origin = { x: b.x - 2.1, y: b.y + 2.9, z: b.z - 2.3 };
            const d = { x: b.x + 0.5 - origin.x, y: b.y + 0.5 - origin.y, z: b.z + 0.5 - origin.z };
            const yaw = (Math.atan2(-d.x, d.z) * 180) / Math.PI, pitch = (-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI;
            const p = { origin, yaw, pitch, w: 32, h: 24, vfov: 30, maxReach: 16, heightRange: { min: -64, max: 320 } };
            const on = runCapture({ ...p, biomeTints: true }, adapter), off = runCapture(p, adapter);
            const mat = runCapture({ ...p, biomeTints: true, materials: true }, adapter);
            // the same picture with the light every read gives set to each condition's (the engine's own reads otherwise), in
            // that condition's frame (params.sky: the shutter passes the header's, the picks stay green in its light)
            const lit = MAT_LIGHTS.map(([c, L, h]) => [c, L, h, runCapture({ ...p, biomeTints: true, materials: true, sky: { dim: "minecraft:overworld", ...h } }, { ...adapter, getLightLevel: () => L, getSkyLightLevel: () => L }).words]);
            const cam = rayCamera(basisFromRotation(yaw, pitch), p.w, p.h, p.vfov);
            const e = { tint: null, px: 0, same: 0, matSame: 0, faces: {} };
            try { const c = dim.getBlock(b)?.getComponent("minecraft:map_color")?.tintedColor; e.tint = c ? [c.red, c.green, c.blue].map((v) => Math.round(v * 1000) / 1000) : null; } catch { /* none */ }
            for (let q = 0; q < on.words.length; q++) {
                let hit;
                try { hit = dim.getBlockFromRay(origin, rayDir(cam, q % p.w, Math.floor(q / p.w)), { maxDistance: 12, includeLiquidBlocks: false, includePassableBlocks: true }); } catch { hit = undefined; }
                if (hit?.block.typeId !== `minecraft:${id}` || kindOf(on.words[q]) !== KIND_BLOCK) continue;
                e.px++;
                if (on.words[q] === off.words[q]) e.same++;
                if (mat.words[q] === off.words[q]) e.matSame++;
                const cls = hit.face === "Up" ? "up" : hit.face === "North" || hit.face === "South" ? "N/S" : hit.face === "East" || hit.face === "West" ? "E/W" : "down";
                const f = (e.faces[cls] ??= { px: 0, words: new Set(), matWords: new Set(), litWords: new Map(), on: {}, off: {} });
                f.px++;
                f.words.add(on.words[q]);
                f.matWords.add(mat.words[q]);
                for (const [c, L, h, words] of lit) (f.litWords.get(c) ?? f.litWords.set(c, { L, h, words: new Set() }).get(c)).words.add(words[q]);
                f.on[faceOf(on.words[q])] = (f.on[faceOf(on.words[q])] ?? 0) + 1;
                f.off[faceOf(off.words[q])] = (f.off[faceOf(off.words[q])] ?? 0) + 1;
            }
            seen[id] = e;
        }
        const mainly = (o, a) => (o[a] ?? 0) >= 0.9 * Object.values(o).reduce((x, y) => x + y, 0);
        const colours = {};
        for (const id of kinds) {
            const e = seen[id];
            colours[id] = { tint: e.tint };
            for (const [cls, f] of Object.entries(e.faces)) {
                const albedos = [...new Set([...f.words].map(albedoOf))];
                colours[id][cls] = { px: f.px, albedos, faces: f.on, ...Object.fromEntries(LIGHTS.map(([c, L, h]) => [c, [...new Set([...f.words].map((w) => codeColor(developed(w, L, h)).join(",")))]])) };
            }
        }
        info("leaves on this engine: per kind its map_color tint, and per face struck its pixels, albedos, face codes and developed colours (day / rain / dusk)", colours);
        for (const id of kinds) {
            const e = seen[id];
            const faces = ["up", "N/S", "E/W"].map((c) => e.faces[c]);
            if (!TINTED.has(id)) {
                check(`${id} (no tint): the same words with the rule — its own colour, the face struck`, e.px > 60 && e.same === e.px, { px: e.px, same: e.same });
                // the materials rule: cherry kept pink (LEAF_COLORS); azalea per face the pick green at its word's light
                if (id === "azalea_leaves") {
                    const badAz = [], litAz = [];
                    for (const [cls, f] of Object.entries(e.faces)) for (const [c, { L, h, words }] of f.litWords) for (const w of words) {
                        const px = unpackPixel(w), code = develop([w], { w: 1, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, ...h }, "color")[0];
                        if (px.L !== L || px.S !== L || !green(code)) badAz.push(`${cls} ${c} L ${px.L}/${px.S} (${codeColor(code)})`);
                        litAz.push(`${cls} ${c} ${px.albedo}/${px.face} (${codeColor(code)})`);
                    }
                    check("azalea leaves with the materials rule: green on every face struck at the light its word stores — day, rain, dusk, thunder, the shade, the night — and not the PLANT green of 0.2.0", badAz.length === 0 && litAz.length >= 18 && e.matSame < e.px, { badAz, matSame: e.matSame, px: e.px, litAz: [...new Set(litAz)] });
                } else {
                    const notPink = [];
                    // in today's light (the frame's: develop.js dayLight)
                    const now = (w, L, h) => develop([packPixel({ ...unpackPixel(w), L, S: L })], { w: 1, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, ...h }, "color")[0];
                    for (const [cls, f] of Object.entries(e.faces)) for (const [c, L, h] of LIGHTS) for (const w of f.matWords) {
                        const lv = lvl(now(w, L, h));
                        if (!(lv[0] >= lv[1] + 1 && lv[2] >= lv[1])) notPink.push(`${cls} ${c} (${codeColor(now(w, L, h))})`);
                    }
                    check("cherry leaves with the materials rule: pink on every face, at full light, in rain and at dusk (red a level over green, blue not below it)", notPink.length === 0 && e.matSame < e.px, { notPink, matSame: e.matSame, px: e.px });
                }
                continue;
            }
            check(`${id}: its top, north and west faces in the picture (${faces.map((f) => f?.px ?? 0).join(" / ")} px), a tint read from this engine; struck on the west face it carries the north/south face code with the rule (LEAF_FACES), the east/west one without; top and north as struck`,
                !!e.tint && faces.every((f) => f && f.px >= 12) && mainly(e.faces["E/W"].on, FACE_NS) && mainly(e.faces["E/W"].off, FACE_EW) && mainly(e.faces["N/S"].on, FACE_NS) && mainly(e.faces.up.on, FACE_UP),
                { tint: e.tint, faces: Object.fromEntries(Object.entries(e.faces).map(([c, f]) => [c, { px: f.px, on: f.on, off: f.off }])) });
            const bad = [];
            for (const [cls, f] of Object.entries(e.faces)) for (const [c, L, h] of LIGHTS) for (const w of f.words) {
                const code = developed(w, L, h);
                if (!green(code)) bad.push(`${cls} ${c} (${codeColor(code)})`);
            }
            check(`${id}: green on every face struck at full light, in rain and at dusk (the green level at least one above the red and the blue)`, bad.length === 0, { bad, colours: colours[id] });
            // the materials rule (v0.2.1): the leaves in the game's yellow-green per face — green on every face at the light
            // each word stores (its pick follows the light): day, rain, dusk, a thunderstorm, the shade, the night
            const badMat = [], litSeen = [];
            for (const [cls, f] of Object.entries(e.faces)) for (const [c, { L, h, words }] of f.litWords) for (const w of words) {
                const px = unpackPixel(w), code = develop([w], { w: 1, h: 1, dim: "minecraft:overworld", yaw: 0, pitch: 0, vfov: 60, ...h }, "color")[0];
                if (px.L !== L || px.S !== L || !green(code)) badMat.push(`${cls} ${c} L ${px.L}/${px.S} (${codeColor(code)})`);
                litSeen.push(`${cls} ${c} ${px.albedo}/${px.face} (${codeColor(code)})`);
            }
            check(`${id} with the materials rule: green on every face struck at the light its word stores — day, rain, dusk, thunder, the shade, the night — and not the biomeTints words`, badMat.length === 0 && litSeen.length >= 18 && e.matSame < e.px, { badMat, matSame: e.matSame, px: e.px, litSeen: [...new Set(litSeen)] });
        }
    } finally {
        fill(0, Y, 40, 31, Y + 4, 52, "air");
        fill(0, FLOOR, 40, 31, FLOOR, 52, "grass");
    }
}, { nocheats: true });

// ── v0.2 capture core and raw store (area Q, docs/v0.2-PLAN.md) ──────────────────
// The optimized core against the v0.1 core kept verbatim (e2e_capture_plan_v01.js) on THIS engine; the three capture
// rules and what each costs on its own (the skeptic of the stage-2 spike: the mob models' cost was never isolated); the
// v0.2 store records (R1, parts over 27,000 B) in the real world properties. All in ZONES.capture, removed again.
const Q = Object.freeze({ x0: 2, x1: 29, wallZ: 60 });
/** Two capture jobs stepped in lockstep, `per` pixels each per tick: both read every pixel's blocks in the same tick. */
async function lockstep(pairs, per = 300) {
    let ms = pairs.map(() => 0);
    for (;;) {
        let open = false;
        for (let k = 0; k < pairs.length; k++) {
            const [mod, job] = pairs[k];
            if (mod.captureDone(job)) continue;
            open = true;
            const t0 = Date.now();
            mod.stepCapture(job, per);
            ms[k] += Date.now() - t0;
        }
        if (!open) return ms;
        await sleep(1);
    }
}
/** One capture sliced over ticks (≈ `budget` ms of script per tick) → { result, ms (script), ticks }. */
async function sliced(params, adapter, budget = 20) {
    const job = createCapture(params, adapter);
    let ms = 0, ticks = 0;
    while (!captureDone(job)) {
        const t0 = Date.now();
        do stepCapture(job, 16); while (!captureDone(job) && Date.now() - t0 < budget);
        ms += Date.now() - t0;
        ticks++;
        await sleep(1);
    }
    return { result: captureResult(job), ms, ticks, job };
}
/**
 * The v0.2 scene: a floor, a back wall, glass, water, lava, a pane and bars, leaves, plants, a torch, our table. It must
 * stand still while it is photographed several times: no plant on the water or within two blocks of the lava (a plant
 * without its ground pops at the next block update; lava sets fire to what grows beside it).
 */
function buildQScene() {
    fill(Q.x0, Y, Q.wallZ, Q.x1, Y + 14, Q.wallZ, "stone");
    fill(Q.x0, FLOOR, 36, Q.x1, FLOOR, Q.wallZ, "grass");
    fill(8, Y, 50, 11, Y + 2, 50, "glass");
    fill(18, FLOOR, 46, 21, FLOOR, 49, "water");
    fill(5, FLOOR, 44, 6, FLOOR, 45, "lava");
    cmd(`setblock 13 ${Y} 52 glass_pane`);
    cmd(`setblock 14 ${Y} 52 iron_bars`);
    fill(23, Y + 2, 53, 25, Y + 4, 55, 'oak_leaves ["persistent_bit"=true]');
    cmd(`setblock 24 ${Y} 54 oak_log`);
    cmd(`setblock 24 ${Y + 1} 54 oak_log`);
    cmd(`setblock 15 ${Y} 47 torch`);
    cmd(`setblock 12 ${Y} 56 filmcam:darkroom_table`);
    cmd(`setblock 16 ${Y + 2} 49 barrier`);
    // a meadow: short grass, tall grass, ferns, flowers across the middle
    for (let x = Q.x0; x <= Q.x1; x++) {
        for (let z = 38; z <= 46; z++) {
            if ((x >= 18 && x <= 21 && z >= 46) || (x >= 3 && x <= 8 && z >= 42)) continue; // the water; the lava and around it
            const hsh = (x * 31 + z * 17) % 7;
            if (hsh === 0) cmd(`setblock ${x} ${Y} ${z} short_grass`);
            else if (hsh === 1) cmd(`setblock ${x} ${Y} ${z} poppy`);
            else if (hsh === 2) cmd(`setblock ${x} ${Y} ${z} fern`);
            else if (hsh === 3 && z % 2 === 0) { cmd(`setblock ${x} ${Y} ${z} tall_grass ["upper_block_bit"=false]`); cmd(`setblock ${x} ${Y + 1} ${z} tall_grass ["upper_block_bit"=true]`); }
        }
    }
}
function clearQScene() {
    fill(Q.x0, Y, 36, Q.x1, Y + 14, Q.wallZ, "air");
    fill(Q.x0, FLOOR, 36, Q.x1, FLOOR, Q.wallZ, "grass");
}
/**
 * A clear sky that stays so for the tests that compare pictures captured in different ticks. The suite keeps the world's
 * own weather cycle (F60; the weather tests need it), and in one full run a thunderstorm began during 'capture: v0.2
 * rules on this engine': the open sky's light — and so the light of every outdoor pixel — fell while the five
 * configurations were cast (one picture's light byte 221 → 170), so mob models changed 2 pixels that were no mob's and
 * adaptive 17,330. `weather clear` gives 6,000–18,000 clear ticks before the cycle may change the weather again (F60) —
 * the tests take seconds — and the open sky's light at the world's top is then waited for until it holds still for
 * 80 ticks (after a change it moves by 1 about every 30 ticks, F61: from a thunderstorm ~150 ticks), at whatever time
 * of day the suite stands. A second `weather clear` if the first came within ~100 ticks of a change the engine still
 * fades (F60). Returns what it saw.
 * @param {{ x: number, y: number, z: number }} at
 */
export async function settledClearSky(at) {
    const t0 = system.currentTick;
    const light = () => openSkyLight(dim, at, dim.heightRange);
    const steady = async () => {
        let last = light(), same = 0;
        for (let k = 0; k < 12 && same < 2; k++) {
            await sleep(40);
            const now = light();
            same = now === last ? same + 1 : 0;
            last = now;
        }
        return same >= 2;
    };
    cmd("weather clear");
    let ok = await steady();
    if (!ok) {
        cmd("weather clear");
        ok = await steady();
    }
    return { ok, light: light(), ticks: system.currentTick - t0 };
}
/** Synthetic entities (deterministic: the capture only sees snapshots) — vanilla boxes, turned. */
const Q_MOBS = [
    ["minecraft:cow", 7.5, 43.5, 0.45, 0.7, 30], ["minecraft:pig", 10.5, 41.5, 0.45, 0.45, -60], ["minecraft:sheep", 13.5, 44.5, 0.45, 0.65, 100],
    ["minecraft:chicken", 15.5, 40.5, 0.2, 0.35, 10], ["minecraft:zombie", 18.5, 45.5, 0.3, 0.975, 180], ["minecraft:skeleton", 21.5, 43.5, 0.3, 0.995, 200],
    ["minecraft:creeper", 24.5, 41.5, 0.3, 0.85, 160], ["minecraft:spider", 9.5, 48.5, 0.7, 0.45, 75], ["minecraft:villager_v2", 12.5, 51.5, 0.3, 0.975, 190],
    ["minecraft:wolf", 17.5, 50.5, 0.3, 0.425, -100], ["minecraft:horse", 22.5, 49.5, 0.7, 0.8, 120], ["minecraft:iron_golem", 26.5, 54.5, 0.7, 1.45, 170],
].map(([typeId, x, z, ex, ey, yaw]) => ({ typeId, center: { x, y: Y + ey, z }, extent: { x: ex, y: ey, z: ex }, yaw, color: 5 }));
const Q_POSES = [
    { label: "level", origin: { x: 16.37, y: Y + 1.62, z: 34.41 }, yaw: 0, pitch: 4 },
    { label: "down at the meadow", origin: { x: 14.6, y: Y + 3.1, z: 35.2 }, yaw: 12, pitch: 32 },
    { label: "across, through the glass", origin: { x: 3.4, y: Y + 1.6, z: 47.3 }, yaw: -80, pitch: 2 },
    { label: "from the corner", origin: { x: 28.6, y: Y + 1.7, z: 36.6 }, yaw: 35, pitch: 8 },
];

test("capture: v0.2 core — bit-exact with the v0.1 core on this engine (every rule off): four poses at 80×60 and 160×120, reach 16 (every column loaded: O1 on), an unreadable wall (throwing getters); words, header counters and stats identical", async () => {
    try {
        buildQScene();
        await sleep(5);
        const adapter = dimensionAdapter(dim, MC_ENV);
        const real = [];
        try {
            // adults (their boxes go into every pose's snapshot: the same picture and timings in every run)
            real.push(grownUp(dim.spawnEntity("minecraft:cow", { x: 11.5, y: Y, z: 44.5 })), grownUp(dim.spawnEntity("minecraft:pig", { x: 19.5, y: Y, z: 42.5 })));
            for (const e of real) e.addEffect("slowness", 600, { amplifier: 255, showParticles: false });
        } catch (e) { info("v0.2 core: no real mobs", String(e)); }
        await sleep(4);
        const snaps = [...cameraEntities(dim, Q_POSES[0].origin, 96, 64, null, MC_ENV.hiddenEntityTypes).map(entitySnap).filter(Boolean), ...Q_MOBS];
        info("v0.2 core: real entities snapshotted (type, body yaw)", snaps.filter((s) => s.id).map((s) => [s.typeId, s.yaw]));
        check("the real mobs carry a finite body yaw from getRotation() (what a model turns by)", real.length === 0 || snaps.filter((s) => s.id).every((s) => Number.isFinite(s.yaw)), snaps.filter((s) => s.id).map((s) => s.yaw));
        const runs = [];
        const compare = async (label, params, adp = adapter) => {
            const jobs = [V01.createCapture(params, adp), createCapture(params, adp)];
            const ms = await lockstep([[V01, jobs[0]], [{ captureDone, stepCapture }, jobs[1]]]);
            const a = V01.captureResult(jobs[0]), b = captureResult(jobs[1]);
            let diff = 0;
            for (let i = 0; i < a.words.length; i++) if (a.words[i] !== b.words[i]) diff++;
            const same = diff === 0 && JSON.stringify([a.top, a.mobs, a.who, a.stats]) === JSON.stringify([b.top, b.mobs, b.who, b.stats]);
            runs.push({ label, w: params.w, diff, same, v01ms: ms[0], v02ms: ms[1], casts: a.stats.casts, throws: a.stats.throws, entities: a.stats.entities, allLoaded: jobs[1].allLoaded });
            if (!same) info(`v0.2 core MISMATCH ${label} ${params.w}×${params.h}`, { diff, a: [a.top, a.mobs, a.stats], b: [b.top, b.mobs, b.stats] });
            return { a, b, job: jobs[1] };
        };
        for (const p of Q_POSES) {
            for (const [w, h] of [[80, 60], [160, 120]]) await compare(p.label, { ...p, w, h, vfov: 60, maxReach: 96, entities: snaps, heightRange: { min: -64, max: 320 } });
        }
        const o1 = await compare("reach 16", { ...Q_POSES[0], w: 80, h: 60, vfov: 60, maxReach: 16, entities: snaps });
        // the wall's blocks unreadable, as in a chunk loaded but not ticking (getters throw)
        const stale = {
            ...adapter,
            getBlockFromRay(l, d, o) {
                const hh = adapter.getBlockFromRay(l, d, o);
                if (!hh || hh.block.location.z < Q.wallZ) return hh;
                const boom = () => { throw new Error("LocationInUnloadedChunkError: not in a chunk currently loaded and ticking"); };
                return { face: hh.face, faceLocation: hh.faceLocation, block: { get typeId() { return boom(); }, get location() { return boom(); }, getComponent: boom } };
            },
        };
        const st = await compare("unreadable wall", { ...Q_POSES[0], w: 80, h: 60, vfov: 60, maxReach: 96, entities: snaps }, stale);
        info("v0.2 core vs v0.1 on BDS (script ms in lockstep, same rays)", runs);
        check("every capture is bit-identical: words, top / mobs / who and stats", runs.every((r) => r.same), runs.filter((r) => !r.same));
        check("…the scenes hit entities, glass, water and plants (the paths ran)", runs.some((r) => r.entities > 100), runs.map((r) => r.entities));
        check("…at reach 16 every column within reach is loaded: O1 ran", o1.job.allLoaded === true, { allLoaded: o1.job.allLoaded });
        check("…the unreadable wall: throws counted in both cores alike", st.a.stats.throws > 100, { throws: st.a.stats.throws });
        const v01 = runs.filter((r) => r.w === 160).reduce((s, r) => s + r.v01ms, 0), v02 = runs.filter((r) => r.w === 160).reduce((s, r) => s + r.v02ms, 0);
        info("v0.2 core: script time at 160×120 over the four poses (v0.1 core → v0.2 core)", { v01ms: v01, v02ms: v02, saved: `${Math.round(100 - (100 * v02) / Math.max(1, v01))} %` });
    } finally {
        for (const e of dim.getEntities({ location: { x: 16, y: Y, z: 48 }, maxDistance: 20, excludeTypes: ["minecraft:player"] })) { try { e.remove(); } catch { /* gone */ } }
        clearQScene();
    }
}, { nocheats: true });

test("capture: v0.2 rules on this engine — mob models change only entity pixels (same rays), see-through plants open the meadow, adaptive halves the rays (entities traced); the colour rules (biomeTints, materials) cast the same rays; the script cost of each rule on its own at 160×120", async () => {
    try {
        // the weather may not change while the configurations are cast (they read the world in different ticks)
        const sky = await settledClearSky(Q_POSES[1].origin);
        check("a settled clear sky first: `weather clear`, the open sky's light still for 80 ticks", sky.ok === true, sky);
        const lightAtStart = sky.light;
        buildQScene();
        await sleep(20); // the light of the new blocks settles
        const adapter = dimensionAdapter(dim, MC_ENV);
        const pose = Q_POSES[1];
        const base = { ...pose, w: 160, h: 120, vfov: 60, maxReach: 96, entities: Q_MOBS, heightRange: { min: -64, max: 320 } };
        const configs = { off: {}, mobModels: { mobModels: true }, plantPass: { plantPass: true }, adaptive: { adaptive: true }, all: { mobModels: true, plantPass: true, adaptive: true },
            biomeTints: { biomeTints: true }, materials: { biomeTints: true, materials: true } };
        const names = Object.keys(configs);
        // the pictures: every configuration in lockstep, so each reads the world in the same ticks (off and mobModels and
        // plantPass even pixel by pixel) — a block or a light level that changes between two captures can't pass for a rule
        const jobs = names.map((name) => createCapture({ ...base, ...configs[name] }, adapter));
        await lockstep(jobs.map((job) => [{ captureDone, stepCapture }, job]), 120);
        const res = Object.fromEntries(names.map((name, k) => [name, captureResult(jobs[k])]));
        const off = res.off, mm = res.mobModels, pp = res.plantPass, ad = res.adaptive, all = res.all;
        // the cost: each configuration on its own, sliced like the engine's job (20 ms a tick), three rounds interleaved
        /** @type {Record<string, number[]>} */
        const ms = Object.fromEntries(names.map((name) => [name, []]));
        let again = null;
        for (let round = 0; round < 3; round++) {
            for (const name of names) {
                const r = await sliced({ ...base, ...configs[name] }, adapter, 20);
                ms[name].push(r.ms);
                if (name === "off") again = r.result;
            }
        }
        const med = (a) => [...a].sort((x, y) => x - y)[1];
        const table = Object.fromEntries(names.map((k) => [k, { ms: ms[k], median: med(ms[k]), casts: res[k].stats.casts, entities: res[k].stats.entities, copied: res[k].stats.copied ?? 0 }]));
        const pct = (k) => Math.round((100 * (table[k].median - table.off.median)) / Math.max(1, table.off.median));
        info("v0.2 rules: script ms per 160×120 capture (3 runs, median) and rays", table);
        info("v0.2 rules: cost of each rule on its own vs off (median script ms)", { mobModels: `${pct("mobModels")} %`, plantPass: `${pct("plantPass")} %`, adaptive: `${pct("adaptive")} %`, all: `${pct("all")} %`, biomeTints: `${pct("biomeTints")} %`, materials: `${pct("materials")} % (with biomeTints)`, entitiesInView: off.mobs.reduce((s, [, n]) => s + n, 0) + off.who.length, entityPixels: [off.stats.entities, mm.stats.entities] });
        check("the colour rules cast the same rays as off (biomeTints, materials on top of it)", res.biomeTints.stats.casts === off.stats.casts && res.materials.stats.casts === off.stats.casts, { casts: [off.stats.casts, res.biomeTints.stats.casts, res.materials.stats.casts] });
        const recHeader = { v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, by: "q", byId: "q", tick: 1, top: [], mobs: [], who: [] };
        info("v0.2 rules: the store record of each picture (R1, UTF-8 bytes; W1 would be 102,403 + the header)", Object.fromEntries(names.map((k) => [k, utf8Bytes(encodeStoreFrame(recHeader, res[k].words))])));
        // did the scene stand still? (the first capture against the last 'off' of the timing rounds, seconds later)
        const moved = [];
        for (let k = 0; k < off.words.length && again; k++) if (off.words[k] !== again.words[k]) moved.push(k);
        info("v0.2 rules: the scene between the first and the last capture (words that changed with every rule off)", {
            changed: moved.length,
            sample: moved.slice(0, 6).map((k) => ({ px: [k % 160, Math.floor(k / 160)], was: [kindOf(off.words[k]), albedoOf(off.words[k]), depthOf(off.words[k]), (off.words[k] >>> 14) & 255], now: [kindOf(again.words[k]), albedoOf(again.words[k]), depthOf(again.words[k]), (again.words[k] >>> 14) & 255] })),
        });
        let mmOther = 0, mmChanged = 0;
        for (let k = 0; k < off.words.length; k++) {
            if (off.words[k] === mm.words[k]) continue;
            mmChanged++;
            if (kindOf(off.words[k]) !== KIND_ENTITY && kindOf(mm.words[k]) !== KIND_ENTITY) mmOther++;
        }
        check("mob models: the same rays as off, only pixels with an entity in one of the two pictures change", mm.stats.casts === off.stats.casts && mmOther === 0 && mmChanged > 0, { casts: [mm.stats.casts, off.stats.casts], mmOther, mmChanged });
        check("…every modelled mob still shows", mm.mobs.reduce((s, [, n]) => s + n, 0) >= off.mobs.reduce((s, [, n]) => s + n, 0) - 1, { off: off.mobs, models: mm.mobs });
        const plant = (r) => r.top.filter(([k]) => /tallgrass|red_flower|double_plant|fern/.test(k)).reduce((s, [, n]) => s + n, 0);
        let ppOther = 0;
        for (let k = 0; k < off.words.length; k++) {
            if (off.words[k] !== pp.words[k] && !(kindOf(off.words[k]) === KIND_BLOCK && hasFlag(off.words[k], FLAG_FOLIAGE))) ppOther++;
        }
        check("see-through plants: more rays, fewer plant pixels (the meadow opens); only pixels that showed foliage change", pp.stats.casts > off.stats.casts && plant(pp) < 0.8 * plant(off) && ppOther === 0,
            { casts: [pp.stats.casts, off.stats.casts], plants: [plant(pp), plant(off)], ppOther, top: pp.top });
        let adDiff = 0, adEnt = 0;
        for (let k = 0; k < off.words.length; k++) {
            if (ad.words[k] === off.words[k]) continue;
            adDiff++;
            if (kindOf(off.words[k]) === KIND_ENTITY || kindOf(ad.words[k]) === KIND_ENTITY) adEnt++;
        }
        check("adaptive: ≤ 70 % of the rays, ≤ 1 % of the pixels differ, no entity pixel differs, every copy counted", ad.stats.casts <= 0.7 * off.stats.casts && adDiff <= 0.01 * off.words.length && adEnt === 0 &&
            ad.stats.sky + ad.stats.haze + ad.stats.blocks + ad.stats.entities === off.words.length, { casts: [ad.stats.casts, off.stats.casts], adDiff, adEnt, copied: ad.stats.copied });
        check("all three: consistent counters", all.stats.sky + all.stats.haze + all.stats.blocks + all.stats.entities === all.words.length && all.stats.pixels === all.words.length, all.stats);
        const lightAtEnd = openSkyLight(dim, Q_POSES[1].origin, dim.heightRange);
        check("…and the sky's light was the same from the first configuration to the last (the comparisons above compared like with like)", lightAtEnd === lightAtStart, { lightAtStart, lightAtEnd });
        // the photographer standing IN tall grass (F50: the engine hits its shape from inside): with the rule the plant at
        // the lens is never drawn, whatever its texel columns say
        const T = { x: 27, y: Y, z: 56 };
        cmd(`setblock ${T.x} ${T.y} ${T.z} tall_grass ["upper_block_bit"=false]`);
        cmd(`setblock ${T.x} ${T.y + 1} ${T.z} tall_grass ["upper_block_bit"=true]`);
        await sleep(5);
        const tallKey = (() => { try { return dim.getBlock(T)?.localizationKey; } catch { return undefined; } })();
        const inGrass = [0, 90, -90].map((yaw) => {
            const p = { origin: { x: T.x + 0.31, y: T.y + 1.62, z: T.z + 0.62 }, yaw, pitch: 0, w: 32, h: 24, vfov: 60, maxReach: 12 };
            const a = runCapture(p, adapter), b = runCapture({ ...p, plantPass: true }, adapter);
            const px = (r) => r.top.find(([k]) => k === tallKey)?.[1] ?? 0;
            return { yaw, off: px(a), on: px(b), hopLimit: b.stats.hopLimit, top: b.top.slice(0, 3) };
        });
        check("see-through plants: an eye inside tall grass — off, the grass covers part of the picture; on, not one pixel of it (and no ray runs out of casts)",
            typeof tallKey === "string" && inGrass.some((r) => r.off > 50) && inGrass.every((r) => r.on === 0 && r.hopLimit === 0), { tallKey, inGrass });
    } finally {
        clearQScene();
    }
}, { nocheats: true });

test("capture: v0.2 store — a 160×120 noise frame is four world properties (each ≤ 27,000 B: BDS takes them), readFrame joins them byte-exact, a reload rebuilds the index with the parts, deleteRoll removes all four; a v0.1 W1 record still reads; the byte budget counts both", async () => {
    const store = () => M.ctx.store;
    const roll = newRollId(store(), Math.random);
    try {
        const words = Uint32Array.from({ length: 19200 }, () => Math.floor(Math.random() * 2 ** 32));
        const header = { v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, by: "Тест", byId: "q", tick: system.currentTick, top: [], mobs: [], who: [] };
        const rec = encodeStoreFrame(header, words);
        const w1 = encodeStoreFrameW1({ ...header, w: 80, h: 60 }, words.subarray(0, 4800));
        const before = storeStatus(store(), system.currentTick).budgetBytes;
        const r0 = commitStoreFrame(store(), { roll, itemN: 0, frame: rec, by: "Тест", byId: "q", playerId: "", playerName: "", now: system.currentTick });
        const r1 = commitStoreFrame(store(), { roll, itemN: 1, frame: w1, by: "Тест", byId: "q", playerId: "", playerName: "", now: system.currentTick });
        check("both commits stored", r0.ok === true && r1.ok === true, { r0, r1 });
        const keys = M.ctx.kv.ids().filter((k) => k.startsWith(`filmcam:fr|${roll}|0`));
        const sizes = keys.map((k) => utf8Bytes(String(M.ctx.kv.get(k))));
        check("frame 0 is four properties, each ≤ 27,000 B, as the world stored them", keys.length === 4 && sizes.every((b) => b <= 27000) && sizes.reduce((s, b) => s + b, 0) === utf8Bytes(rec), { keys, sizes, record: utf8Bytes(rec) });
        const back = readFrame(store(), roll, 0);
        const dec = decodeStoreFrame(back);
        check("readFrame joins them byte-exact and the record decodes (R1, 160×120)", back === rec && dec.ok === true && dec.words.every((x, i) => x === words[i]), dec.ok ? "ok" : dec);
        const decW1 = decodeStoreFrame(readFrame(store(), roll, 1));
        check("the v0.1 W1 record beside it still decodes", decW1.ok === true && decW1.words.every((x, i) => x === words[i]), decW1.ok ? "ok" : decW1);
        const added = storeStatus(store(), system.currentTick).budgetBytes - before;
        check("the byte budget counts both exactly (F36: key + value + 2 per property)", added === keys.reduce((s, k) => s + utf8Bytes(k) + utf8Bytes(String(M.ctx.kv.get(k))) + 2, 0) + utf8Bytes(frameKey(roll, 1)) + utf8Bytes(w1) + 2, { added });
        M.inject.reloadWorldStore();
        const e = rollInfo(store(), roll);
        check("after a reload: the index has both frames, frame 0 with four parts; readFrame still joins it", !!e && e.frames.has(0) && e.frames.has(1) && e.parts?.get(0) === 4 && readFrame(store(), roll, 0) === rec, e && { frames: [...e.frames], parts: [...(e.parts ?? [])] });
        deleteRoll(store(), roll);
        check("deleteRoll removes every key of the roll (all four parts)", M.ctx.kv.ids().filter((k) => k.includes(roll)).length === 0, M.ctx.kv.ids().filter((k) => k.includes(roll)));
    } finally {
        dropRolls(roll);
    }
}, { nocheats: true });

persist("capture: a four-part v0.2 frame survives a restart (the index rebuilt from its part keys, the parts joined byte-exact)", {
    async a() {
        const roll = newRollId(M.ctx.store, Math.random);
        const words = Uint32Array.from({ length: 19200 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0));
        const rec = encodeStoreFrame({ v: 1, w: 160, h: 120, pal: 1, mode: "plain", zoom: 1, by: "q", byId: "q", tick: 1, top: [], mobs: [], who: [] }, words);
        const r = commitStoreFrame(M.ctx.store, { roll, itemN: 0, frame: rec, by: "q", byId: "q", playerId: "", playerName: "", now: system.currentTick });
        check("phase A: a four-part frame stored", r.ok === true && storeRecordParts(rec).length === 4, r);
        M.ctx.kv.set("filmcam_test:capture_q", JSON.stringify({ roll, bytes: rec.length }));
    },
    async b() {
        const saved = JSON.parse(String(M.ctx.kv.get("filmcam_test:capture_q") ?? "null"));
        const e = saved ? rollInfo(M.ctx.store, saved.roll) : undefined;
        const rec = saved ? readFrame(M.ctx.store, saved.roll, 0) : undefined;
        check("phase B: the frame is in the rebuilt index with its four parts, joined byte-exact, decodes", !!e && e.parts?.get(0) === 4 && typeof rec === "string" && rec.length === saved.bytes && decodeStoreFrame(rec).ok === true, e && { parts: [...(e.parts ?? [])] });
        if (saved) dropRolls(saved.roll);
        M.ctx.kv.set("filmcam_test:capture_q", undefined);
    },
});

// ── an unloaded edge, and the ray-throw path ────────────────────────────────────
// BDS ticks the chunks within a chunk distance² ≤ 17 of each player's chunk (and the ticking areas); isChunkLoaded() is
// true exactly there, so reach() stops every capture ray 0.01 before a column outside (shot A: the real edge, south of
// the zone beyond the photographer's circle). Chunks outside can still be in memory, LOADED BUT NOT TICKING, and a ray at
// a block there comes back with a block whose typeId / location getters throw LocationInUnloadedChunkError (probes of
// this world, 2026-12-13; a cast may also throw, F23). The capture meets that only through a stale isChunkLoaded() (the
// S16 kit note: true while a chunk a player just entered doesn't tick yet), and until core/capture_plan.js read those
// getters inside the cast's try such a hit killed the whole capture job (a ctx.error, the frame lost; an exploratory run
// of this test with real dead chunks). Which chunks are dead in a BDS world depends on its history (a removed sim or
// ticking area unloads its chunks at once), so shots B and C make that state deterministic: a stone wall at z 100 in the
// photographer's own ticking circle (built and removed directly), and a test-only Dimension that hands the capture every
// hit from z 96 on with unreadable getters — the real rays, light and slice, the engine's error text.
const EDGE = Object.freeze({ x0: 0, x1: 31, z: 100, stale: 96, y1: Y + 39 });
/**
 * The real Dimension, but every block hit at z ≥ zStale comes back unreadable, as BDS returns a block in a chunk that is
 * loaded but not ticking (its getters throw).
 */
const staleBeyond = (d, zStale) => ({
    id: d.id,
    getBlockFromRay(l, dir, o) {
        const h = d.getBlockFromRay(l, dir, o);
        if (!h || h.block.location.z < zStale) return h;
        const at = h.block.location;
        const fail = () => { throw new Error(`LocationInUnloadedChunkError: Trying to access location (${at.x}.0, ${at.y}.0, ${at.z}.0) which is not in a chunk currently loaded and ticking.`); };
        return { face: h.face, faceLocation: h.faceLocation, block: { get typeId() { return fail(); }, get location() { return fail(); }, get localizationKey() { return fail(); }, getComponent: fail } };
    },
    isChunkLoaded: (l) => d.isChunkLoaded(l),
    getLightLevel: (l) => d.getLightLevel(l),
    getSkyLightLevel: (l) => d.getSkyLightLevel(l),
});
test("capture: an unloaded edge — reach() keeps every ray out of the columns isChunkLoaded() calls unloaded (no throw, haze at the edge); hits in a chunk that is loaded but not ticking (unreadable blocks) are counted throws and haze words — no ctx.error, TPS ≥ 19, the job within its ticks for the frame's size (never lost to the watchdog), also at captureLoad light", onPlan(async () => {
    let roll;
    const shots = [];
    try {
        const sim = await photographer("filmcam_edge", 16, 36, 0, GameMode.Survival, 0);
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        await sleep(20); // the photographer's own ticking circle settles
        /** Shoot; `stale` swaps the job's Dimension before start() reads it (the shutter tick's reads stay real). */
        const take = async (label, stale) => {
            const e0 = engineErrorCount();
            const q0 = M.ctx.queue.status().stats.capture;
            const t0 = system.currentTick, ms0 = Date.now();
            M.ENGINE.capture.shutter(sim, shot());
            const job = M.ctx.queue.jobOf(sim.id);
            roll = roll ?? job?.data?.roll;
            if (stale && job) job.data.dim = staleBeyond(job.data.dim, EDGE.stale);
            const ended = await waitFor(() => M.ctx.queue.status().size === 0, 900, 1);
            const ticks = system.currentTick - t0, ms = Date.now() - ms0;
            const q1 = M.ctx.queue.status().stats.capture;
            const last = __captureTest.area()?.last;
            const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, shots.length));
            const s = {
                label, ended: !!ended, ticks, ms, tps: Math.round((ticks / Math.max(0.001, ms / 1000)) * 10) / 10, outcome: last?.outcome, jobTicks: last?.ticks,
                cpuMs: Math.round((q1.ms - q0.ms) * 10) / 10, rays: q1.rays - q0.rays, throws: last?.stats?.throws, haze: last?.stats?.haze, sky: last?.stats?.sky,
                blocks: last?.stats?.blocks, reach: dec.ok ? dec.header.reach : undefined, errors: engineErrorsSince(e0), words: dec.ok ? dec.words : null,
                w: dec.ok ? dec.header.w : 0, h: dec.ok ? dec.header.h : 0,
            };
            shots.push(s);
            info(`edge shot ${label}`, { ...s, words: undefined, usPerRay: s.rays ? Math.round((s.cpuMs * 1000) / s.rays) : undefined });
            await sleep(11);
            return s;
        };
        // a pixel by its place in an 80×60 frame (x, y), at the same place in a frame of any size
        const at = (s, x, y) => s.words?.[Math.floor(((y + 0.5) / 60) * s.h) * s.w + Math.floor(((x + 0.5) / 80) * s.w)];
        // A: the real edge — chunk row 7 (z ≥ 112) is 5 rows from the photographer's chunk and outside the ticking areas
        const a = await take("real edge", false);
        check("the real shot: stored, no ray threw (reach() kept every ray out of the unloaded columns), the edge shortened the reach",
            a.outcome === "stored" && a.throws === 0 && a.reach < 96 && a.errors.length === 0, { outcome: a.outcome, throws: a.throws, reach: a.reach, errors: a.errors });
        // the sky rule (integration 2026-12-13): a clean miss above the horizon (dir.y > SKY_MIN_DY) is sky at any reach;
        // at the horizon a clean miss stays haze (unknown country) at the depth of the edge
        check("…beyond the edge: sky above the horizon (a clean miss at any reach), haze at the depth of the edge at the horizon",
            kindOf(at(a, 40, 15)) === KIND_SKY && kindOf(at(a, 40, 29)) === KIND_HAZE && depthOf(at(a, 40, 29)) < depthCode(96), { p40_15: at(a, 40, 15), p40_29: at(a, 40, 29) });
        fill(EDGE.x0, Y, EDGE.z, EDGE.x1, EDGE.y1, EDGE.z, "stone");
        let wallHit = "";
        try { wallHit = dim.getBlockFromRay(sim.getHeadLocation(), { x: 0, y: 0.3, z: 1 }, { maxDistance: 96 })?.block?.typeId ?? "undefined"; } catch (e) { wallHit = String(e).slice(0, 100); }
        check("the wall stands at z 100 in the photographer's ticking circle (readable for the real engine)", wallHit === "minecraft:stone", wallHit);
        // the engine counts getBlockFromRay's maxDistance in cell steps, not blocks: a wall block 67.7 blocks out on a diagonal
        // (|Δx| + |Δy| + |Δz| = 96.5) is missed with maxDistance 70 and hit with castSteps(70) — what the capture now passes
        const eye = sim.getHeadLocation();
        const to = { x: EDGE.x0 + 2.5 - eye.x, y: -39.5 - eye.y, z: EDGE.z - eye.z };
        const len = Math.hypot(to.x, to.y, to.z);
        const dirW = { x: to.x / len, y: to.y / len, z: to.z / len };
        const cast = (md) => { try { const h = dim.getBlockFromRay(eye, dirW, { maxDistance: md, includeLiquidBlocks: true, includePassableBlocks: true }); return h ? `${h.block.typeId} z ${h.block.location.z}` : "undefined"; } catch (e) { return String(e).slice(0, 80); } };
        const by70 = cast(70), bySteps = cast(castSteps(eye, dirW, 70));
        check("getBlockFromRay's maxDistance counts cell steps: a wall block 67.7 blocks out on a diagonal is missed with 70, hit with castSteps(70)",
            len < 70 && by70 === "undefined" && bySteps === `minecraft:stone z ${EDGE.z}`, { euclid: Math.round(len * 10) / 10, by70, steps: castSteps(eye, dirW, 70), bySteps });
        // B: the wall's blocks unreadable, as in a chunk that is loaded but not ticking
        const b = await take("unreadable wall", true);
        let haze = 0;
        for (const w of b.words ?? []) if (kindOf(w) === KIND_HAZE) haze++;
        check("the shot at the unreadable wall: stored, each unreadable hit counted as a throw, no ctx.error", b.outcome === "stored" && b.throws > 300 && b.errors.length === 0, { throws: b.throws, errors: b.errors });
        check("…every throw became a haze word (haze ≥ throws), the wall's pixels haze (never sky) at the depth an unknown-country pixel has there", haze >= b.throws &&
            kindOf(at(b, 40, 15)) === KIND_HAZE && depthOf(at(b, 40, 15)) < depthCode(96) && kindOf(at(b, 40, 29)) === KIND_HAZE && depthOf(at(b, 40, 29)) === depthOf(at(a, 40, 29)),
            { haze, throws: b.throws, p40_15: at(b, 40, 15), p40_29: at(b, 40, 29), a40_29: at(a, 40, 29) });
        // the ticks a frame may take scale with its pixels: an 80×60 frame took 12 ticks at the 20-ms budget and 86–94 at
        // the 5-ms one on emulated BDS (2026-12-13), so 160×120 needs up to ~380 — more than the watchdog's 400 ticks
        // on a slower host, which is why the watchdog releases only a job that stopped working (core/queue.js)
        const tickLimit = Math.ceil((200 * CAPTURE_W * CAPTURE_H) / (80 * 60));
        check(`…TPS stayed ≥ 19 and the job ended within ${tickLimit} ticks (200 per 80×60 pixels)`, b.ended && b.tps >= 19 && b.jobTicks <= tickLimit, { tps: b.tps, jobTicks: b.jobTicks, cpuMs: b.cpuMs });
        // C: the same at captureLoad light (a capture's RAY_MS 5: the longest a capture can take)
        M.ctx.settings.save({ ...M.ctx.settings.get(), captureLoad: "light" });
        const c = await take("unreadable wall, captureLoad light", true);
        check(`captureLoad light: throws counted, stored (not lost to the watchdog), TPS ≥ 19, ≤ ${tickLimit} ticks, no ctx.error`, c.outcome === "stored" && c.throws === b.throws && c.tps >= 19 &&
            c.jobTicks <= tickLimit && c.errors.length === 0, { throws: c.throws, tps: c.tps, jobTicks: c.jobTicks, errors: c.errors });
        check("the camera counted the three frames", camAt(sim)?.film?.n === 3, camAt(sim));
    } finally {
        try { M.ctx.settings.save({ ...M.ctx.settings.get(), captureLoad: "normal" }); } catch { /* the harness resets too */ }
        fill(EDGE.x0, Y, EDGE.z, EDGE.x1, EDGE.y1, EDGE.z, "air");
        dropRolls(roll);
    }
}), { nocheats: true });

// ── film loading ─────────────────────────────────────────────────────────────────
test("capture: film loading — no Film Roll → 'No film …' and nothing queued; the first shot takes one roll (a new roll id) and reserves frame 0; v0.2: two more shots at once are taken too ('Click! Frames left: 10', 9), a fourth while three expose → 'Camera busy'; the three commit in order; creative loads without consuming", async () => {
    captureStart();
    const rolls = [];
    try {
        const sim = await photographer("filmcam_load", 4, 34, 0);
        proveCapture(sim);
        camera(sim, { slot: 0 });
        let from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(2);
        check("no Film Roll: 'No film: put a Film Roll in your inventory', nothing queued, no film", actionbarWith(from, sim.name, "filmcam.msg.film.none").length === 1 &&
            M.ctx.queue.status().size === 0 && camAt(sim)?.film === null, captured(from, sim.name, "actionbar").map((c) => c.value));
        filmRolls(sim, 2, 5);
        from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        const cam = camAt(sim);
        rolls.push(cam?.film?.roll);
        check("the first shot loads a roll: a new 8-character roll id, frame 0 reserved (n 1), cap 12, one Film Roll used", /^[0-9a-z]{8}$/.test(cam?.film?.roll ?? "") && cam.film.n === 1 && cam.film.cap === 12 &&
            items().slot(sim, 5)?.amount === 1, { cam, rolls: items().slot(sim, 5)?.amount });
        const f2 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot({ mode: "night" }));
        M.ENGINE.capture.shutter(sim, shot({ zoom: 2 }));
        const dones = actionbarWith(f2, sim.name, "filmcam.msg.shot.done");
        check("v0.2: two more shots right away are taken at once — 'Click! Frames left: 10' and 9, the camera counts 3, three jobs", dones.length === 2 && camAt(sim)?.film?.n === 3 &&
            camAt(sim).film.m === "p1n1p2" && M.ctx.queue.jobsOf(sim.id).length === 3, { dones: dones.map((c) => JSON.stringify(c.value).slice(0, 90)), cam: camAt(sim), jobs: M.ctx.queue.jobsOf(sim.id).length });
        const f3 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        check("a fourth while three frames expose → 'Camera busy, try again'; nothing reserved", actionbarWith(f3, sim.name, "filmcam.msg.shot.busy").length === 1 &&
            camAt(sim)?.film?.n === 3 && M.ctx.queue.jobsOf(sim.id).length === 3, camAt(sim));
        await settled(sim);
        const roll0 = cam?.film?.roll;
        const modes = [0, 1, 2].map((i) => headerOf(readFrame(M.ctx.store, roll0, i))?.mode ?? "?");
        check("the three frames were committed in shutter order (plain, night, plain 2×)", camAt(sim)?.film?.n === 3 && rollInfo(M.ctx.store, roll0)?.frames.size === 3 &&
            JSON.stringify(modes) === JSON.stringify(["plain", "night", "plain"]) && headerOf(readFrame(M.ctx.store, roll0, 2))?.zoom === 2, { modes, cam: camAt(sim) });
        const crea = await photographer("filmcam_load_c", 8, 34, 0, GameMode.Creative);
        camera(crea, { slot: 0 });
        filmRolls(crea, 1, 3);
        M.ENGINE.capture.shutter(crea, shot());
        rolls.push(camAt(crea)?.film?.roll);
        check("creative: the roll loads without being consumed", !!camAt(crea)?.film && items().slot(crea, 3)?.amount === 1 && items().typeOf(items().slot(crea, 3)) === ITEM_FILM, items().slot(crea, 3)?.amount);
        await settled(crea);
    } finally {
        captureEnd();
        dropRolls(...rolls);
    }
}, { nocheats: true });

// ── a whole roll ─────────────────────────────────────────────────────────────────
test("capture: 12 shots fill the roll — 12 store records under the roll, then the rewind: an Exposed Film naming the roll (fr 0…11), the camera empty; item data < 1 KB", async () => {
    let roll;
    scriptedStart();
    try {
        const sim = await photographer("filmcam_roll", 26, 34, 0);
        proveChat(sim);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 4);
        const chatFrom = 0;
        const times = [];
        for (let k = 0; k < 12; k++) {
            const t0 = system.currentTick;
            const ok = await shoot(sim, { mode: ["plain", "night", "thermal"][k % 3], zoom: [1, 1.5, 2][k % 3] });
            times.push(system.currentTick - t0);
            if (k === 0) roll = camAt(sim)?.film?.roll;
            if (!ok) { check(`shot ${k + 1} finished`, false, M.ctx.queue.status()); return; }
        }
        info("ticks per shot (incl. the 11-tick relock wait)", times);
        const e = rollInfo(M.ctx.store, roll);
        check("12 records under the roll", e?.frames.size === 12 && [...Array(12).keys()].every((i) => typeof readFrame(M.ctx.store, roll, i) === "string"), e && [...e.frames]);
        const got = filmOf(sim);
        check("an Exposed Film naming the roll, shot 12, fr 0…11, the codes per frame", got?.film?.roll === roll && got.film.shot === 12 && JSON.stringify(got.film.fr) === JSON.stringify([...Array(12).keys()]) &&
            got.film.m === "p1nht2".repeat(4), got?.film);
        check("the camera is empty again (film null)", camAt(sim)?.film === null, camAt(sim));
        check("the film's data < 1 KB (≤ 400 B, spec §14)", typeof got?.raw === "string" && utf8Bytes(got.raw) <= 400, got?.raw?.length);
        const h0 = headerOf(readFrame(M.ctx.store, roll, 0));
        check("t0 = the first frame's shutter tick", got?.film?.t0 === h0?.tick && got.film.t1 >= got.film.t0, { t0: got?.film?.t0, h0: h0?.tick });
        check("'Film finished: develop it at a Darkroom Table' in the chat", !CHAT.ok || chatWith(chatFrom, sim.name, "filmcam.msg.film.finished").length === 1, CHAT.ok);
        check("one Film Roll for the whole roll (none left, none loaded again)", invFind(sim, ITEM_FILM) < 0);
    } finally {
        scriptedEnd();
        dropRolls(roll);
    }
});

// ── v0.2: the sound and the roll's last frames ───────────────────────────────────
test("capture: the shutter sound (v0.2) — the photographer hears it (player.playSound, volume 1, pitch 0.97–1.03) and the winder 9 ticks later; a player 8 blocks away hears it at the photographer's head (0.6, the same pitch) and no winder; one 24 blocks away hears nothing; no winder after the roll's last frame", async () => {
    let roll;
    captureStart();
    try {
        const sim = await photographer("filmcam_snd", 4, 48, 0);
        const near = await photographer("filmcam_snd_n", 12, 48, 0);
        const far = await photographer("filmcam_snd_f", 28, 48, 0);
        check("the harness observes the photographer's sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        ({ roll } = loadedCamera(sim, { shot: 10, slot: 0 }));
        const from = CAPTURE.calls.length;
        const t0 = system.currentTick;
        const head = sim.getHeadLocation();
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(WINDER_DELAY_TICKS + 3);
        const of = (p, id) => captured(from, p.name, "sound").filter((c) => c.value === id);
        const mine = of(sim, SHUTTER_SOUND), heard = of(near, SHUTTER_SOUND);
        check("the photographer: one shutter in the shutter tick, volume 1, pitch 0.97–1.03, at the player", mine.length === 1 && mine[0].tick === t0 && mine[0].options?.volume === 1 &&
            mine[0].options.pitch >= 0.97 && mine[0].options.pitch <= 1.03 && mine[0].options.location === undefined, mine.map((c) => c.options));
        const loc = heard[0]?.options?.location;
        check("8 blocks away: the same shutter at the photographer's head, volume 0.6, the same pitch", heard.length === 1 && heard[0].tick === t0 && heard[0].options.volume === SHUTTER_NEAR_VOLUME &&
            heard[0].options.pitch === mine[0]?.options?.pitch && !!loc && Math.abs(loc.x - head.x) < 0.01 && Math.abs(loc.y - head.y) < 0.01 && Math.abs(loc.z - head.z) < 0.01, heard.map((c) => c.options));
        check("24 blocks away: nothing", captured(from, far.name, "sound").length === 0, captured(from, far.name, "sound"));
        const w = of(sim, WINDER_SOUND);
        check(`the winder ${WINDER_DELAY_TICKS} ticks later, the photographer only (0.7)`, w.length === 1 && w[0].tick - t0 >= WINDER_DELAY_TICKS && w[0].tick - t0 <= WINDER_DELAY_TICKS + 2 &&
            w[0].options?.volume === 0.7 && of(near, WINDER_SOUND).length === 0, w.map((c) => ({ dt: c.tick - t0, options: c.options })));
        await settled(sim);
        // the roll's last frame (index 11): its shutter, no winder
        const f2 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        check("the roll's last frame is reserved (n 12)", camAt(sim)?.film?.n === 12, camAt(sim));
        await sleep(WINDER_DELAY_TICKS + 3);
        const last = captured(f2, sim.name, "sound");
        check("…its shutter, and no winder after the roll's last frame", last.filter((c) => c.value === SHUTTER_SOUND).length === 1 && last.filter((c) => c.value === WINDER_SOUND).length === 0,
            last.map((c) => c.value));
        await settled(sim);
    } finally {
        captureEnd();
        dropRolls(roll);
    }
}, { nocheats: true });

test("capture: the roll's last frames (v0.2) — three shutters at once fill the roll (n 12, 'Click! Frames left: 2 … 0'), a fourth is 'Camera busy'; the rewind waits for every pending capture: the Exposed Film (fr 0…11) comes only after the last frame is stored", async () => {
    let roll;
    captureStart();
    try {
        const sim = await photographer("filmcam_last3", 26, 40, 0);
        proveCapture(sim);
        ({ roll } = loadedCamera(sim, { shot: 9, slot: 0 }));
        const from = CAPTURE.calls.length;
        for (let k = 0; k < 3; k++) M.ENGINE.capture.shutter(sim, shot());
        check("three shots at once: n 12, three 'Click!' lines, three jobs", camAt(sim)?.film?.n === 12 && actionbarWith(from, sim.name, "filmcam.msg.shot.done").length === 3 &&
            M.ctx.queue.jobsOf(sim.id).length === 3, { cam: camAt(sim), jobs: M.ctx.queue.jobsOf(sim.id).length });
        const f2 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        check("a fourth: 'Camera busy, try again' (the full roll is still exposing), no Exposed Film yet", actionbarWith(f2, sim.name, "filmcam.msg.shot.busy").length === 1 && !filmOf(sim) &&
            camAt(sim)?.film?.roll === roll);
        M.ENGINE.film.rewindRetry(sim);
        check("rewindRetry (every press, every lower) waits too", camAt(sim)?.film?.roll === roll && !filmOf(sim));
        let lastAt = -1, filmAt = -1;
        await waitFor(() => {
            if (lastAt < 0 && typeof readFrame(M.ctx.store, roll, 11) === "string") lastAt = system.currentTick;
            if (filmAt < 0 && filmOf(sim)) filmAt = system.currentTick;
            return filmAt >= 0;
        }, 900, 1);
        const got = filmOf(sim);
        check("the Exposed Film after the last frame was stored, with the whole roll (fr 0…11); the camera empty", lastAt > 0 && filmAt >= lastAt && got?.film?.roll === roll &&
            JSON.stringify(got.film.fr) === JSON.stringify([...Array(12).keys()]) && camAt(sim)?.film === null, { lastAt, filmAt, film: got?.film });
        check("all twelve frames in the store", [...Array(12).keys()].every((i) => typeof readFrame(M.ctx.store, roll, i) === "string"));
    } finally {
        captureEnd();
        dropRolls(roll);
    }
}, { nocheats: true });

// ── a full inventory ────────────────────────────────────────────────────────────
test("capture: a full inventory keeps the full roll in the camera — 'Film finished: make room …', the next shot is refused with the hint, and the rewind happens once a slot frees (the 40-tick retry)", async () => {
    let roll;
    captureStart();
    try {
        const sim = await photographer("filmcam_full", 4, 40, 0);
        proveCapture(sim);
        ({ roll } = loadedCamera(sim, { shot: 11, slot: 0 }));
        fillInventory(sim);
        let from = CAPTURE.calls.length;
        await shoot(sim);
        check("frame 12 committed: the camera keeps the full roll (n 12)", camAt(sim)?.film?.n === 12 && rollInfo(M.ctx.store, roll)?.frames.size === 12, camAt(sim));
        check("'Film finished: make room for the Exposed Film' (random.click 0.6)", actionbarWith(from, sim.name, "filmcam.msg.film.make_room").length >= 1 &&
            captured(from, sim.name, "sound").some((c) => c.value === "random.click" && c.options?.pitch === 0.6), captured(from, sim.name, "actionbar").map((c) => c.value));
        check("no Exposed Film appeared and nothing was dropped", invFind(sim, ITEM_EXPOSED) < 0 && dim.getEntities({ type: "minecraft:item", location: sim.location, maxDistance: 6 }).length === 0);
        from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(2);
        check("the next shot is refused with the hint and queues nothing", actionbarWith(from, sim.name, "filmcam.msg.film.make_room").length === 1 && M.ctx.queue.status().size === 0);
        items().slot(sim, 20)?.setItem(undefined); // a slot frees
        const t = await waitFor(() => camAt(sim)?.film === null, 60, 1);
        check("the pending rewind runs within 40 ticks once a slot is free", !!t && filmOf(sim)?.film?.roll === roll && filmOf(sim)?.slot === 20, { cam: camAt(sim), film: filmOf(sim)?.film });
    } finally {
        captureEnd();
        dropRolls(roll);
    }
});

// ── the spawn scan ───────────────────────────────────────────────────────────────
test("capture: the spawn scan — a player who joins holding a full roll is rewound 2 ticks after the spawn, with no press; with no room the spawn puts them in the pending set and the 40-tick retry rewinds once a slot frees", async () => {
    // after.playerSpawn for a new simulated player fires later in the tick it is spawned (probe 2026-12-13): items given
    // in that tick are what the spawn handlers see, as for a real player joining with them. This listener runs after
    // the engine's own (subscribed at startup) and records whether B's spawn scan put the player in the pending set.
    const seen = new Map();
    const onSpawn = (ev) => {
        try {
            if (ev.player.name.startsWith("filmcam_spawn")) seen.set(ev.player.name, { tick: system.currentTick, initial: ev.initialSpawn, pending: !!__filmTest.area()?.pending.has(ev.player.id) });
        } catch { /* gone */ }
    };
    world.afterEvents.playerSpawn.subscribe(onSpawn);
    try {
        // room: the spawn handler's own rewind, 2 ticks later
        const a = spawnSim("filmcam_spawn_a", 4, 46, 0);
        const ra = loadedCamera(a, { shot: 12, slot: 0 }).roll;
        const tA = await waitFor(() => (camAt(a)?.film === null ? system.currentTick : 0), 30, 1);
        const evA = seen.get(a.name);
        check("the spawn event saw the full camera: B's spawn scan put the player in the pending set", evA?.pending === true && evA.initial === true, evA);
        check("…and rewound it 2 ticks after the spawn, without any press: an Exposed Film naming the roll (shot 12)", !!tA && !!evA && tA - evA.tick >= 1 && tA - evA.tick <= 4 &&
            filmOf(a)?.film?.roll === ra && filmOf(a)?.film?.shot === 12, { tA, ev: evA?.tick, film: filmOf(a)?.film });
        // no room: pending from the spawn, the camera keeps the roll, the periodic retry rewinds once a slot frees
        const b = spawnSim("filmcam_spawn_b", 8, 46, 0);
        const rb = loadedCamera(b, { shot: 12, slot: 0 }).roll;
        fillInventory(b);
        await sleep(8);
        const evB = seen.get(b.name);
        check("no room: the spawn put the player in the pending set; the camera keeps the full roll; nothing given or dropped", evB?.pending === true && camAt(b)?.film?.n === 12 &&
            !filmOf(b) && __filmTest.area()?.pending.has(b.id) === true && dim.getEntities({ type: "minecraft:item", location: b.location, maxDistance: 6 }).length === 0, { evB, cam: camAt(b) });
        items().slot(b, 20)?.setItem(undefined);
        const tB = await waitFor(() => camAt(b)?.film === null, 50, 1);
        check("a slot frees → the 40-tick pending retry rewinds it (no press): the Exposed Film in the freed slot", !!tB && filmOf(b)?.film?.roll === rb && filmOf(b)?.slot === 20, { cam: camAt(b), film: filmOf(b) });
    } finally {
        world.afterEvents.playerSpawn.unsubscribe(onSpawn);
    }
});

// ── eject ────────────────────────────────────────────────────────────────────────
test("capture: eject — an unshot roll: Cancel keeps it, Eject gives the Film Roll back; a roll with frames: 'Unshot frames are lost: 9', Eject rewinds; during a job: 'Camera busy', no form, nothing lost", async () => {
    const rolls = [];
    scriptedStart();
    captureStart();
    try {
        const sim = await photographer("filmcam_eject", 10, 40, 0);
        proveCapture(sim);
        proveChat(sim);
        const unshot = newRollId(M.ctx.store, Math.random);
        camera(sim, { slot: 0, film: { roll: unshot, n: 0, cap: 12, by: sim.name, byId: sim.id, m: "" } });
        let r = await drive(() => M.ENGINE.film.eject(sim), [confirmNo]);
        const f0 = r.shown[0];
        check("the confirmation: 'Eject the film? The Film Roll comes back.' with [Cancel] [Eject]", r.shown.length === 1 && f0.kind === "message" && hasKey(f0.body, "filmcam.msg.eject.body_empty") &&
            hasKey(f0.b1, "filmcam.msg.eject.no") && hasKey(f0.b2, "filmcam.msg.eject.yes") && r.errors.length === 0, { shown: r.shown.length, errors: r.errors });
        check("Cancel: the film stays", camAt(sim)?.film?.roll === unshot);
        const from = CAPTURE.calls.length;
        r = await drive(() => M.ENGINE.film.eject(sim), [confirmYes]);
        check("Eject: the camera is empty, the Film Roll is back, 'Film ejected …'", camAt(sim)?.film === null && invFind(sim, ITEM_FILM) >= 0 &&
            actionbarWith(from, sim.name, "filmcam.film.ejected").length === 1, { cam: camAt(sim), roll: invFind(sim, ITEM_FILM) });
        items().slot(sim, invFind(sim, ITEM_FILM))?.setItem(undefined);
        const { roll } = loadedCamera(sim, { shot: 3, slot: 0 });
        rolls.push(roll);
        const chatEj = chats.length;
        r = await drive(() => M.ENGINE.film.eject(sim), [confirmYes]);
        const body = r.shown[0]?.body;
        check("a roll with 3 frames: 'Eject the film? Unshot frames are lost: 9'", hasKey(body, "filmcam.msg.eject.body") && JSON.stringify(body).includes('"9"'), body);
        check("Eject rewinds: an Exposed Film naming the roll (fr 0…2), the camera empty", filmOf(sim)?.film?.roll === roll && JSON.stringify(filmOf(sim)?.film?.fr) === "[0,1,2]" && camAt(sim)?.film === null, filmOf(sim)?.film);
        check("…with 'Film ejected: develop it at a Darkroom Table' in the chat (not 'Film finished', which a full roll's rewind says)", !CHAT.ok ||
            (chatWith(chatEj, sim.name, "filmcam.film.ejected_shot").length === 1 && chatWith(chatEj, sim.name, "filmcam.msg.film.finished").length === 0), { chatOk: CHAT.ok });
        // during a job
        filmRolls(sim, 1, 6);
        M.ENGINE.capture.shutter(sim, shot());
        const busyRoll = camAt(sim)?.film?.roll;
        rolls.push(busyRoll);
        const f2 = CAPTURE.calls.length, n2 = recordedForms.length;
        M.ENGINE.film.eject(sim);
        await sleep(2);
        check("eject during a job → 'Camera busy, try again', no form", actionbarWith(f2, sim.name, "filmcam.msg.shot.busy").length === 1 && recordedForms.length === n2);
        await settled(sim);
        check("…and the frame of that job was not lost", camAt(sim)?.film?.roll === busyRoll && camAt(sim)?.film?.n === 1 && rollInfo(M.ctx.store, busyRoll)?.frames.size === 1, camAt(sim));
    } finally {
        captureEnd();
        scriptedEnd();
        dropRolls(...rolls);
    }
}, { nocheats: true });

test("capture: eject with a full inventory — a roll with frames and an unshot roll both answer 'Make room in your inventory' (random.click 0.6); nothing moves, nothing drops", async () => {
    scriptedStart();
    captureStart();
    try {
        const sim = await photographer("filmcam_ejfull", 24, 46, 0);
        proveCapture(sim);
        const { roll } = loadedCamera(sim, { shot: 3, slot: 0 });
        fillInventory(sim);
        let from = CAPTURE.calls.length;
        let r = await drive(() => M.ENGINE.film.eject(sim), [confirmYes]);
        check("a roll with 3 frames: the confirmation, then 'Make room in your inventory' with its sound", r.shown.length === 1 && hasKey(r.shown[0].body, "filmcam.msg.eject.body") &&
            actionbarWith(from, sim.name, "filmcam.msg.inv.full").length === 1 && captured(from, sim.name, "sound").some((c) => c.value === "random.click" && c.options?.pitch === 0.6),
            { shown: r.shown.length, actionbar: captured(from, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 80)) });
        check("…the camera keeps the roll (n 3), no Exposed Film, nothing dropped", camAt(sim)?.film?.roll === roll && camAt(sim).film.n === 3 && invFind(sim, ITEM_EXPOSED) < 0 &&
            dim.getEntities({ type: "minecraft:item", location: sim.location, maxDistance: 6 }).length === 0, camAt(sim));
        const unshot = newRollId(M.ctx.store, Math.random);
        camera(sim, { slot: 0, film: { roll: unshot, n: 0, cap: 12, by: sim.name, byId: sim.id, m: "" } });
        from = CAPTURE.calls.length;
        r = await drive(() => M.ENGINE.film.eject(sim), [confirmYes]);
        check("an unshot roll: 'Make room in your inventory'; the film stays loaded and no Film Roll appears or drops", hasKey(r.shown[0]?.body, "filmcam.msg.eject.body_empty") &&
            actionbarWith(from, sim.name, "filmcam.msg.inv.full").length === 1 && camAt(sim)?.film?.roll === unshot && invFind(sim, ITEM_FILM) < 0 &&
            dim.getEntities({ type: "minecraft:item", location: sim.location, maxDistance: 6 }).length === 0, camAt(sim));
    } finally {
        captureEnd();
        scriptedEnd();
    }
}, { nocheats: true });

// ── the commit (v0.2: the frame is reserved on the film at the shutter) ─────────
test("capture: the commit needs neither the camera nor the player (v0.2) — the camera off the inventory while the frame exposes: stored anyway, no parking, nothing lost; back in another slot it shows the frame; a changed film keeps the frame under the roll of the shot; a photographer who leaves right after the shot gets the frame all the same", async () => {
    const rolls = [];
    scriptedStart();
    try {
        const sim = await photographer("filmcam_commit", 16, 56, 180);
        proveChat(sim);
        camera(sim, { slot: 0 });
        filmRolls(sim, 3, 8);
        const inv = sim.getComponent("minecraft:inventory").container;
        const chat0 = chats.length;
        M.ENGINE.capture.shutter(sim, shot());
        const roll = camAt(sim)?.film?.roll;
        rolls.push(roll);
        const held = inv.getItem(0);
        inv.setItem(0, undefined); // the camera leaves the inventory (the cursor, a chest)
        let parked = false;
        await waitFor(() => { parked = parked || M.ctx.queue.status().parked > 0; return M.ctx.queue.status().size === 0; }, 600, 1);
        check("the frame is stored while the camera is away — the job never parks, nothing is lost", !parked && typeof readFrame(M.ctx.store, roll, 0) === "string" && __captureTest.area()?.last?.outcome === "stored" &&
            (!CHAT.ok || chatWith(chat0, sim.name, "filmcam.msg.shot.lost_camera").length === 0), { parked, last: __captureTest.area()?.last?.outcome });
        inv.setItem(4, held); // back, in another slot
        check("…and the camera, back in another slot, counts it (reserved at the shutter)", items().readCam(items().slot(sim, 4))?.film?.n === 1, items().readCam(items().slot(sim, 4)));
        // the film changes while a frame exposes (an eject and another roll): the frame stays the roll's of the shot
        sim.selectedSlotIndex = 4;
        await sleep(2);
        M.ENGINE.capture.shutter(sim, shot());
        const other = newRollId(M.ctx.store, Math.random);
        items().updateCam(items().slot(sim, 4), (c) => ({ ...c, film: { roll: other, n: 0, cap: 12, by: sim.name, byId: sim.id, m: "" } }));
        await settled(sim);
        check("a changed film: the frame is stored under the roll of the shot (frame 1), the new roll untouched, nothing lost", typeof readFrame(M.ctx.store, roll, 1) === "string" &&
            !rollInfo(M.ctx.store, other) && items().readCam(items().slot(sim, 4))?.film?.n === 0 && (!CHAT.ok || chatWith(chat0, sim.name, "filmcam.msg.shot.lost_film").length === 0));
        // a photographer who leaves right after the shot: the capture goes on (keepOnLeave) and commits
        const gone = await photographer("filmcam_commit_b", 20, 56, 180);
        camera(gone, { slot: 0 });
        filmRolls(gone, 1, 8);
        M.ENGINE.capture.shutter(gone, shot());
        const rollB = camAt(gone)?.film?.roll;
        rolls.push(rollB);
        const id = gone.id;
        gone.remove();
        await sleep(3);
        check("the leaver's capture is still queued after the leave", M.ctx.queue.jobsOf(id).length === 1 || typeof readFrame(M.ctx.store, rollB, 0) === "string", M.ctx.queue.status());
        await waitFor(() => M.ctx.queue.status().size === 0, 600, 1);
        check("…and its frame is stored under the leaver's roll, held by them (never pruned while offline)", typeof readFrame(M.ctx.store, rollB, 0) === "string" && rollInfo(M.ctx.store, rollB)?.hold === id,
            rollInfo(M.ctx.store, rollB));
    } finally {
        scriptedEnd();
        dropRolls(...rolls);
    }
});

// ── the watchdog ───────────────────────────────────────────────────────────────
test("capture: a job the watchdog releases (400 ticks) loses its frame with 'The frame was lost: try again' (random.click 0.6) — nothing stored, the frame reserved at the shutter given back (n 0), the next shot works", async () => {
    let roll;
    scriptedStart();
    captureStart();
    try {
        const sim = await photographer("filmcam_watchdog", 20, 46, 0);
        proveChat(sim);
        proveCapture(sim);
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        const errs0 = M.ctx.queue.status().stats.capture.errors;
        const chat0 = chats.length, cap0 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        const job = M.ctx.queue.jobOf(sim.id);
        roll = job?.data?.roll;
        check("the frame is reserved on the film at the shutter (n 1)", camAt(sim)?.film?.n === 1, camAt(sim));
        // a test-only stall (the holdUntil seam): wait() holds the active job (the queue skips its steps) until the
        // 400-tick watchdog. The other release path, a throw in a step, is a ctx.error by design (it fails any E2E test),
        // so it is unit-tested only.
        if (job) job.data.holdUntil = Number.POSITIVE_INFINITY;
        const t0 = system.currentTick;
        await waitFor(() => M.ctx.queue.status().size === 0, 520, 5);
        await sleep(3);
        const waited = system.currentTick - t0;
        const last = __captureTest.area()?.last;
        check("the watchdog released the job after 400 ticks (reason 'watchdog', counted in the queue's capture errors)", waited >= 400 && last?.outcome === "watchdog" &&
            M.ctx.queue.status().stats.capture.errors === errs0 + 1, { waited, outcome: last?.outcome, errors: M.ctx.queue.status().stats.capture.errors - errs0 });
        check("'The frame was lost: try again' in the photographer's chat, with random.click 0.6", (!CHAT.ok || chatWith(chat0, sim.name, "filmcam.capture.lost").length === 1) &&
            (!CAPTURE.ok || captured(cap0, sim.name, "sound").some((c) => c.value === "random.click" && c.options?.pitch === 0.6)), { chat: CHAT.ok, capture: CAPTURE.ok });
        check("nothing stored for the lost frame, the reserved frame given back (the film stays loaded, n 0)", camAt(sim)?.film?.roll === roll && camAt(sim).film.n === 0 && !rollInfo(M.ctx.store, roll), camAt(sim));
        const ok = await shoot(sim);
        check("the next shot works (n 1, stored under the same roll)", ok && camAt(sim)?.film?.n === 1 && rollInfo(M.ctx.store, roll)?.frames.size === 1, camAt(sim));
    } finally {
        captureEnd();
        scriptedEnd();
        dropRolls(roll);
    }
});

test("capture: copies — two cameras naming one roll allocate i = max(n, roll.next) (the skipped index reads '--'); the commit takes the camera holding the job's roll even when a same-id copy with another roll is selected; a roll a copy filled marks the camera full and, with no room, the next shot is refused up front", async () => {
    let roll;
    const other = "copyb001";
    scriptedStart();
    captureStart();
    try {
        const sim = await photographer("filmcam_copy", 22, 56, 180);
        proveChat(sim);
        proveCapture(sim);
        ({ roll } = loadedCamera(sim, { shot: 2, slot: 0 }));
        const inv = sim.getComponent("minecraft:inventory").container;
        inv.setItem(2, inv.getItem(0)); // a /clone copy of the camera (same id, same roll)
        await shoot(sim);
        check("camera A: frame 2 (n 3)", camAt(sim, 0)?.film?.n === 3, camAt(sim, 0));
        // the copy (n still 2): findCamera prefers the selected slot, so select it
        sim.selectedSlotIndex = 2;
        await sleep(2);
        await shoot(sim);
        const b = camAt(sim, 2);
        check("the copy took index 3 = roll.next (n 4) and marks index 2 '--'", b?.film?.n === 4 && b.film.m === "p1p1--p1", b);
        check("the store holds frames 0…3 under the one roll", JSON.stringify([...(rollInfo(M.ctx.store, roll)?.frames ?? [])].sort()) === "[0,1,2,3]");
        // the copy gets another roll (an eject and a new film); A shoots, then the copy is selected before the commit
        items().updateCam(items().slot(sim, 2), (c) => ({ ...c, film: { roll: other, n: 0, cap: 12, by: sim.name, byId: sim.id, m: "" } }));
        sim.selectedSlotIndex = 0;
        await sleep(2);
        const chat0 = chats.length;
        M.ENGINE.capture.shutter(sim, shot());
        sim.selectedSlotIndex = 2;
        await settled(sim);
        check("…the frame goes into A (index 4 = roll.next, n 5), not lost to the selected copy with the other roll", camAt(sim, 0)?.film?.n === 5 && camAt(sim, 0).film.m === "p1p1p1--p1" &&
            camAt(sim, 2)?.film?.roll === other && camAt(sim, 2).film.n === 0 && (!CHAT.ok || chatWith(chat0, sim.name, "filmcam.msg.shot.lost_film").length === 0), { a: camAt(sim, 0), copy: camAt(sim, 2) });
        // a copy filled the roll meanwhile (the index says next = 12) and the inventory is full
        rollInfo(M.ctx.store, roll).next = 12;
        fillInventory(sim);
        sim.selectedSlotIndex = 0;
        await sleep(2);
        const chat1 = chats.length;
        let from = CAPTURE.calls.length;
        await shoot(sim);
        check("…a roll a copy filled: the frame is lost and A is marked full (n 12, its codes kept), 'Film finished: make room …'", camAt(sim, 0)?.film?.n === 12 && camAt(sim, 0).film.m === "p1p1p1--p1" &&
            (!CHAT.ok || chatWith(chat1, sim.name, "filmcam.msg.shot.lost_film").length === 1) && actionbarWith(from, sim.name, "filmcam.msg.film.make_room").length >= 1, camAt(sim, 0));
        from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(2);
        check("…the next shot is refused up front with the hint: no capture job runs", actionbarWith(from, sim.name, "filmcam.msg.film.make_room").length === 1 && M.ctx.queue.status().size === 0);
        items().slot(sim, 30)?.setItem(undefined);
        const t = await waitFor(() => camAt(sim, 0)?.film === null, 60, 1);
        check("…and a freed slot rewinds the whole roll (fr 0…11) via the pending set", !!t && filmOf(sim)?.film?.roll === roll && filmOf(sim)?.film?.fr.length === 12, filmOf(sim)?.film);
    } finally {
        captureEnd();
        scriptedEnd();
        dropRolls(roll);
    }
});

// ── the store's caps and the automatic prune ─────────────────────────────────────
test("capture: the store caps — at the world cap the shutter refuses with the hint and consumes nothing; over the photographer's share too; the automatic prune deletes the oldest unseen orphan and the shot goes on", async () => {
    const fakes = ["fill0001", "fill0002", "mine0001"];
    let orphan, shotRoll;
    captureStart();
    try {
        const sim = await photographer("filmcam_cap", 28, 56, 180);
        proveCapture(sim);
        camera(sim, { slot: 0 });
        filmRolls(sim, 3, 1);
        const now = system.currentTick;
        // in memory only: the index says the store is full of rolls held by an offline player (never pruned)
        M.ctx.store.rolls.set("fill0001", { by: "Offline", byId: "x1", next: 12, seen: now, hold: "offline-1", holdName: "Offline", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: now });
        let from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(2);
        check("at the cap: 'The world's film store is full …' (random.click 0.6), nothing queued or consumed", actionbarWith(from, sim.name, "filmcam.msg.store.full").length === 1 &&
            M.ctx.queue.status().size === 0 && camAt(sim)?.film === null && items().slot(sim, 1)?.amount === 3, captured(from, sim.name, "actionbar").map((c) => c.value));
        M.ctx.store.rolls.delete("fill0001");
        M.ctx.store.rolls.set("mine0001", { by: sim.name, byId: sim.id, next: 12, seen: now, hold: sim.id, holdName: sim.name, frames: new Set([...Array(FILM_SHARE_MAX).keys()]), wroteSeen: now });
        from = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        await sleep(2);
        check("over the share: 'You have too much undeveloped film …'", actionbarWith(from, sim.name, "filmcam.msg.store.share").length === 1 && M.ctx.queue.status().size === 0);
        M.ctx.store.rolls.delete("mine0001");
        // a real orphan (records in the world, hold "", unseen for more than 4 h) beside the rest of the cap
        orphan = newRollId(M.ctx.store, Math.random);
        for (let i = 0; i < 12; i++) {
            const frame = encodeStoreFrame({ v: 1, w: 80, h: 60, pal: 1, mode: "plain", zoom: 1, by: "Gone", byId: "g", tick: i, top: [], mobs: [], who: [] }, new Uint32Array(4800));
            commitStoreFrame(M.ctx.store, { roll: orphan, itemN: i, frame, by: "Gone", byId: "g", playerId: "", playerName: "", now });
        }
        Object.assign(rollInfo(M.ctx.store, orphan), { hold: "", holdName: "", seen: now - ORPHAN_AGE - 200 });
        M.ctx.store.rolls.set("fill0002", { by: "Offline", byId: "x1", next: 12, seen: now, hold: "offline-1", holdName: "Offline", frames: new Set([...Array(FILM_STORE_MAX - 12).keys()]), wroteSeen: now });
        check("the index is at the cap again", storedFrames(M.ctx.store) === FILM_STORE_MAX, storedFrames(M.ctx.store));
        M.ENGINE.capture.shutter(sim, shot());
        shotRoll = camAt(sim)?.film?.roll;
        check("the automatic prune deleted the orphan (its records too) and the shot was queued", !rollInfo(M.ctx.store, orphan) && M.ctx.kv.get(frameKey(orphan, 0)) === undefined &&
            M.ctx.kv.get(rollKey(orphan)) === undefined && !!M.ctx.queue.jobOf(sim.id), { orphan: !!rollInfo(M.ctx.store, orphan), queued: !!M.ctx.queue.jobOf(sim.id) });
        await settled(sim);
        check("…and the frame was stored", camAt(sim)?.film?.n === 1, camAt(sim));
    } finally {
        captureEnd();
        for (const r of fakes) M.ctx.store.rolls.delete(r);
        dropRolls(orphan, shotRoll);
        M.inject.reloadWorldStore();
    }
});

// ── sightings and /filmcam:prune ─────────────────────────────────────────────────
test("capture: sightings — the sweep stamps the holder; a film gone by /clear leaves an orphan that the prune lists and deletes; a chest a player opens and item entities near players are seen", async () => {
    const rolls = [];
    const chestPos = { x: 6, y: Y, z: 60 };
    let drop, dropB;
    try {
        const sim = spawnSim("filmcam_sight", 6, 56, 0);
        await sleep(10);
        const a = exposedFilm(sim, { frames: 2, slot: 3 });
        rolls.push(a.roll);
        Object.assign(rollInfo(M.ctx.store, a.roll), { hold: "", holdName: "" });
        const held = await waitFor(() => rollInfo(M.ctx.store, a.roll)?.hold === sim.id, 200, 2);
        check("the round-robin sweep stamps the film's holder", !!held, rollInfo(M.ctx.store, a.roll));
        cmd(`clear "${sim.name}" filmcam:exposed_film`);
        const gone = await waitFor(() => rollInfo(M.ctx.store, a.roll)?.hold === "", 200, 2);
        check("after /clear the sweep sets hold '' (an orphan; seen unchanged)", !!gone, rollInfo(M.ctx.store, a.roll));
        rollInfo(M.ctx.store, a.roll).seen = system.currentTick - ORPHAN_AGE - 100;
        const dry = M.ENGINE.film.prune(null);
        check("/filmcam:prune (dry run) lists the orphan", dry.ok === true && dry.dryRun === true && dry.rolls.some((r) => r.roll === a.roll && r.frames === 2), dry);
        check("…and deletes nothing", !!rollInfo(M.ctx.store, a.roll));
        const real = M.ENGINE.film.prune(4);
        check("/filmcam:prune 4 deletes it with its records", real.ok === true && real.dryRun === false && !rollInfo(M.ctx.store, a.roll) && M.ctx.kv.get(frameKey(a.roll, 1)) === undefined, real);
        // a chest a player opens (F42: simulated players fire blockContainerOpened for chests)
        const b = exposedFilm(sim, { frames: 1, slot: 4 });
        rolls.push(b.roll);
        dim.setBlockType(chestPos, "minecraft:chest");
        const chestInv = dim.getBlock(chestPos).getComponent("minecraft:inventory").container;
        chestInv.setItem(0, sim.getComponent("minecraft:inventory").container.getItem(4));
        sim.getComponent("minecraft:inventory").container.setItem(4, undefined);
        Object.assign(rollInfo(M.ctx.store, b.roll), { hold: "", holdName: "", seen: 5 });
        const opener = spawnSim("filmcam_sight_o", chestPos.x, chestPos.z - 2, 0);
        opener.teleport({ x: chestPos.x + 0.5, y: Y, z: chestPos.z - 1.5 }, { dimension: dim, rotation: { x: 30, y: 0 } });
        await sleep(10);
        let opened = false;
        try { opened = opener.interactWithBlock(chestPos, Direction.North); } catch (e) { info("interactWithBlock", String(e)); }
        const seenB = await waitFor(() => rollInfo(M.ctx.store, b.roll)?.seen > 5, 20, 1);
        check("a chest a player opens: the film inside is seen (seen = now, hold '')", !!seenB && rollInfo(M.ctx.store, b.roll)?.hold === "", { opened, rec: rollInfo(M.ctx.store, b.roll) });
        // item entities near a player (every 200 ticks): a film, and a bundle holding a film (F41)
        const c = exposedFilm(sim, { frames: 1, slot: 5 });
        rolls.push(c.roll);
        const stack = sim.getComponent("minecraft:inventory").container.getItem(5);
        sim.getComponent("minecraft:inventory").container.setItem(5, undefined);
        Object.assign(rollInfo(M.ctx.store, c.roll), { hold: "", holdName: "", seen: 5 });
        const bf = exposedFilm(sim, { frames: 1, slot: 7 });
        rolls.push(bf.roll);
        const filmE = sim.getComponent("minecraft:inventory").container.getItem(7);
        sim.getComponent("minecraft:inventory").container.setItem(7, undefined);
        const bundle = new ItemStack("minecraft:bundle", 1);
        const bundleInv = bundle.getComponent("minecraft:inventory"); // held while its container is used (F41: never chain)
        const bundleC = bundleInv.container;
        bundleC.addItem(filmE);
        Object.assign(rollInfo(M.ctx.store, bf.roll), { hold: "", holdName: "", seen: 5 });
        drop = dim.spawnItem(stack, { x: 12.5, y: Y + 0.2, z: 56.5 }); // 6 blocks away: never picked up
        dropB = dim.spawnItem(bundle, { x: 12.5, y: Y + 0.2, z: 58.5 });
        const seenC = await waitFor(() => rollInfo(M.ctx.store, c.roll)?.seen > 5 && rollInfo(M.ctx.store, bf.roll)?.seen > 5, 220, 4);
        check("an item entity near a player is seen within 200 ticks (hold '')", rollInfo(M.ctx.store, c.roll)?.seen > 5 && rollInfo(M.ctx.store, c.roll)?.hold === "", rollInfo(M.ctx.store, c.roll));
        check("…and so is a film inside a bundle lying on the ground", !!seenC && rollInfo(M.ctx.store, bf.roll)?.hold === "", rollInfo(M.ctx.store, bf.roll));
        // a dead player's drops are seen where they fell, 1 tick after entityDie (F42: the drops exist by then)
        const victim = spawnSim("filmcam_sight_d", 20, 60, 0);
        await sleep(10);
        const d = exposedFilm(victim, { frames: 1, slot: 0 });
        rolls.push(d.roll);
        Object.assign(rollInfo(M.ctx.store, d.roll), { hold: "", holdName: "", seen: 5 });
        const t0 = system.currentTick;
        victim.kill();
        const seenD = await waitFor(() => rollInfo(M.ctx.store, d.roll)?.seen >= t0, 10, 1);
        check("a dead player's dropped film is seen 1 tick after the death (hold '')", !!seenD && rollInfo(M.ctx.store, d.roll)?.hold === "" &&
            rollInfo(M.ctx.store, d.roll)?.seen - t0 <= 3, { rec: rollInfo(M.ctx.store, d.roll), t0 });
    } finally {
        try { drop?.remove(); } catch { /* picked up or gone */ }
        try { dropB?.remove(); } catch { /* picked up or gone */ }
        try { dim.setBlockType(chestPos, "minecraft:air"); } catch { /* */ }
        for (const e of dim.getEntities({ type: "minecraft:item", location: { x: 14, y: Y, z: 58 }, maxDistance: 12 })) try { e.remove(); } catch { /* */ }
        dropRolls(...rolls);
    }
});

test("capture: sightings beyond the 36 slots (F41) — a film in the player's ender chest, in a bundle in the inventory, or in a bundle in the ender chest keeps hold = the player; taken out of all of them, hold ''", async () => {
    let sim;
    try {
        sim = spawnSim("filmcam_ender", 12, 46, 0);
        await sleep(5);
        const inv = sim.getComponent("minecraft:inventory").container;
        const enderComp = sim.getComponent("minecraft:ender_inventory");
        const ender = enderComp.container;
        const held = (roll) => rollInfo(M.ctx.store, roll)?.hold === sim.id;
        const loose = (roll) => Object.assign(rollInfo(M.ctx.store, roll), { hold: "", holdName: "" });
        // a film in the ender chest (getItem / setItem: a ContainerSlot throws there on 1.26.66.1, F41)
        const a = exposedFilm(sim, { frames: 1, slot: 3 });
        ender.setItem(4, inv.getItem(3));
        inv.setItem(3, undefined);
        loose(a.roll);
        const inEnder = await waitFor(() => held(a.roll), 100, 2);
        check("a film in the player's ender chest: the sweep stamps hold = the player (never an orphan while they are offline)", !!inEnder, rollInfo(M.ctx.store, a.roll));
        // a film inside a bundle in the inventory (the bundle, its component and its container held while used)
        const b = exposedFilm(sim, { frames: 1, slot: 5 });
        const filmB = inv.getItem(5);
        const bundle = new ItemStack("minecraft:bundle", 1);
        const bundleInv = bundle.getComponent("minecraft:inventory");
        const bundleC = bundleInv.container;
        const left = bundleC.addItem(filmB);
        inv.setItem(5, undefined);
        inv.setItem(6, bundle);
        loose(b.roll);
        const inBundle = await waitFor(() => held(b.roll), 100, 2);
        check("a film in a bundle in the inventory: hold = the player", !!inBundle && left === undefined, { left: left?.typeId, rec: rollInfo(M.ctx.store, b.roll) });
        // the bundle moves into the ender chest: still the player's
        ender.setItem(9, inv.getItem(6));
        inv.setItem(6, undefined);
        loose(b.roll);
        const inEnderBundle = await waitFor(() => held(b.roll), 100, 2);
        check("…the same bundle in the ender chest: still hold = the player", !!inEnderBundle, rollInfo(M.ctx.store, b.roll));
        // out of both: the next sweep finds neither (hold '', seen unchanged)
        ender.setItem(4, undefined);
        ender.setItem(9, undefined);
        const seenA = rollInfo(M.ctx.store, a.roll)?.seen;
        const gone = await waitFor(() => rollInfo(M.ctx.store, a.roll)?.hold === "" && rollInfo(M.ctx.store, b.roll)?.hold === "", 100, 2);
        check("taken out of the ender chest and the bundle: hold '' with seen unchanged", !!gone && rollInfo(M.ctx.store, a.roll)?.seen === seenA, { a: rollInfo(M.ctx.store, a.roll), b: rollInfo(M.ctx.store, b.roll) });
    } finally {
        try {
            const ender = sim?.getComponent("minecraft:ender_inventory")?.container;
            for (let i = 0; i < (ender?.size ?? 0); i++) ender.setItem(i, undefined);
        } catch { /* the sim is gone */ }
    }
});

// ── v0.2: the picture's entities are the nearest IN VIEW ─────────────────────────
// The engine's entity query cuts with `closest: k` in EVERY direction. The v0.1 query asked for the 2 × 64 nearest
// around the photographer, so from 128 entities on (a pen, a herd, a village beside or behind) a mob in the frame was
// never read: no entity pixels, not in the header's mob list. engine/entities.js asks wide (CAMERA_QUERY_MAX), reads one
// location each and keeps the nearest inside the picture's cone (core/entity_view.js).
const CROWD = Object.freeze({ x0: 2, x1: 30, z0: 32, z1: 35, wallZ: 60, sim: { x: 16, z: 37 }, cowZ: 55.5, n: 150 });
test(`capture: a crowd beside the photographer (v0.2) — ${CROWD.n} chickens in a pen beside and behind, every one nearer than a cow 18 blocks ahead: the engine's closest-128 cut never returns the cow, the picture's query does; a real shutter picture has the cow in its header's mob list and entity pixels where the cow stands, no chicken; ctx.visibleEntities with the view agrees; the cost of the shutter tick's reads in the crowd — beside, and AROUND the photographer (the query's worst case), where the picture with the query's entities is, pixel for pixel, the picture with every entity`, onPlan(async () => {
    const mobs = [];
    let roll;
    const addChickens = async (n) => {
        for (let i = 0; i < n; i++) {
            const k = mobs.length;
            // two rows inside the pen (z 33.3 / 34.4), x 3.3 … 29.7
            mobs.push(pinned(dim.spawnEntity("minecraft:chicken", { x: 3.3 + ((k * 0.37) % 26.4), y: Y, z: k % 2 ? 33.3 : 34.4 }), 6000));
            if (i % 50 === 49) await sleep(1);
        }
    };
    try {
        // the pen: glass, two blocks high (no ray of a picture taken looking south meets it); a wall closes the view
        fill(CROWD.x0, Y, CROWD.z0, CROWD.x1, Y + 1, CROWD.z0, "glass");
        fill(CROWD.x0, Y, CROWD.z1, CROWD.x1, Y + 1, CROWD.z1, "glass");
        fill(CROWD.x0, Y, CROWD.z0, CROWD.x0, Y + 1, CROWD.z1, "glass");
        fill(CROWD.x1, Y, CROWD.z0, CROWD.x1, Y + 1, CROWD.z1, "glass");
        fill(0, Y, CROWD.wallZ, 31, Y + 14, CROWD.wallZ, "stone");
        const sim = await photographer("filmcam_crowd", CROWD.sim.x, CROWD.sim.z, 0, GameMode.Survival, 0);
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        const cow = pinned(grownUp(dim.spawnEntity("minecraft:cow", { x: CROWD.sim.x + 0.5, y: Y, z: CROWD.cowZ })), 6000);
        mobs.push(cow);
        await addChickens(CROWD.n);
        await sleep(20);
        const eye = sim.getHeadLocation(), rot = sim.getRotation();
        const hidden = MC_ENV.hiddenEntityTypes;
        const dist = (e) => { const l = e.location; return Math.hypot(l.x - eye.x, l.y - eye.y, l.z - eye.z); };
        const chickens = mobs.filter((e) => e.isValid && e.typeId === "minecraft:chicken");
        const cowDist = dist(cow);
        check(`the scene: ${CROWD.n} chickens, all behind the photographer (z < the eye's − 2) and nearer than the cow; the cow an adult ${Math.round(cowDist)} blocks ahead; the photographer looks south, level`,
            chickens.length === CROWD.n && chickens.every((e) => e.location.z < eye.z - 2 && dist(e) < cowDist) && cow.getAABB().extent.y > 0.6 && Math.abs(rot.x) < 1.5 && Math.abs(rot.y) < 1.5,
            { chickens: chickens.length, nearest: Math.min(...chickens.map(dist)), farthest: Math.max(...chickens.map(dist)), maxZ: Math.max(...chickens.map((e) => e.location.z)), eyeZ: eye.z, cowDist, cowBox: cow.getAABB().extent, rot });
        // the engine fact behind the bug: `closest` counts every direction
        const cut = dim.getEntities({ location: eye, maxDistance: ENTITY_RADIUS, excludeTypes: [...hidden], closest: 2 * ENTITY_MAX });
        check(`the engine's cut: getEntities({ closest: ${2 * ENTITY_MAX} }) around the eye returns ${2 * ENTITY_MAX} entities and not the cow (what the v0.1 snapshot read)`,
            cut.length === 2 * ENTITY_MAX && !cut.some((e) => e.id === cow.id), { n: cut.length, types: [...new Set(cut.map((e) => e.typeId))] });
        const wide = dim.getEntities({ location: eye, maxDistance: ENTITY_RADIUS, excludeTypes: [...hidden], closest: CAMERA_QUERY_MAX });
        check(`…the wide cut (closest: ${CAMERA_QUERY_MAX}) returns the cow among all of them`, wide.some((e) => e.id === cow.id) && wide.length >= CROWD.n + 2, wide.length);
        const view = { dir: forwardFromRotation(rot.y, rot.x), vfov: zoomFov(1), aspect: CAPTURE_W / CAPTURE_H };
        const inView = cameraEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, sim, hidden, view);
        check("cameraEntities with the picture's view: the cow, and only it (nothing else is in the picture)", inView.length === 1 && inView[0].id === cow.id, inView.map((e) => e.typeId));
        const around = cameraEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, sim, hidden);
        check(`…without a view it is the nearest ${ENTITY_MAX} around the eye: chickens, no cow, never the photographer`, around.length === ENTITY_MAX && around.every((e) => e.typeId === "minecraft:chicken"), [...new Set(around.map((e) => e.typeId))]);
        const viaCtx = M.ctx.visibleEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, { self: sim, view });
        const viaCtx24 = M.ctx.visibleEntities(dim, eye, 64, 24, { self: sim, view: { dir: view.dir, vfov: view.vfov } });
        check("ctx.visibleEntities with the view: the cow too (n 64 within 96 blocks; n 24 within 64 blocks, the default 4:3 aspect)", viaCtx.length === 1 && viaCtx[0].id === cow.id && viaCtx24.length === 1 && viaCtx24[0].id === cow.id,
            { n64: viaCtx.map((e) => e.typeId), n24: viaCtx24.map((e) => e.typeId) });
        check("…and without one the nearest n around, the photographer left out", M.ctx.visibleEntities(dim, eye, ENTITY_RADIUS, 5, { self: sim }).every((e) => e.typeId === "minecraft:chicken") &&
            M.ctx.visibleEntities(dim, eye, ENTITY_RADIUS, 5, { self: sim }).length === 5);
        // the real shutter
        const e0 = engineErrorCount();
        const ms0 = Date.now();
        M.ENGINE.capture.shutter(sim, shot());
        const shutterMs = Date.now() - ms0;
        const job = M.ctx.queue.jobOf(sim.id);
        roll = job?.data?.roll;
        check("the shutter's snapshot (job.data.params.entities) holds the cow and nothing else", job?.data?.params?.entities?.length === 1 && job.data.params.entities[0].id === cow.id && job.data.params.entities[0].typeId === "minecraft:cow",
            job?.data?.params?.entities?.map((e) => e.typeId));
        await settled(sim);
        const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, 0));
        check("the frame was stored and decodes, no engine error", dec.ok === true && engineErrorsSince(e0).length === 0, dec.ok === true ? "ok" : { dec, errors: engineErrorsSince(e0) });
        if (dec.ok !== true) return;
        const h = dec.header, W = h.w, H = h.h;
        check("the header's mob list: the cow, once — no chicken", (h.mobs ?? []).length === 1 && h.mobs[0][0] === "entity.cow.name" && h.mobs[0][1] === 1, h.mobs);
        // entity pixels where the cow stands: every entity pixel's ray meets the cow's box (0.5 block of slack: the model
        // is turned and its long side passes the square box), and the pixel aimed at the box centre is an entity pixel
        const box = cow.getAABB();
        const slack = 0.5;
        const min = { x: box.center.x - box.extent.x - slack, y: box.center.y - box.extent.y - slack, z: box.center.z - box.extent.z - slack };
        const max = { x: box.center.x + box.extent.x + slack, y: box.center.y + box.extent.y + slack, z: box.center.z + box.extent.z + slack };
        const camR = rayCamera(basisFromRotation(h.yaw, h.pitch), W, H, h.vfov);
        const o = { x: h.eye[0], y: h.eye[1], z: h.eye[2] };
        const to = { x: box.center.x - o.x, y: box.center.y - o.y, z: box.center.z - o.z };
        const toLen = Math.hypot(to.x, to.y, to.z);
        let ent = 0, outside = 0, best = -2, bestKind = -1, bestAt = null;
        for (let j = 0; j < H; j++) {
            for (let i = 0; i < W; i++) {
                const w = dec.words[j * W + i], d = rayDir(camR, i, j);
                const cos = (d.x * to.x + d.y * to.y + d.z * to.z) / toLen;
                if (cos > best) { best = cos; bestKind = kindOf(w); bestAt = [i, j]; }
                if (kindOf(w) !== KIND_ENTITY) continue;
                ent++;
                if (!rayBox(o, d, min, max)) outside++;
            }
        }
        // the cow's box is 1.3 high: at 18 blocks about 1.3 · H / (2 · 18 · tan 30°) rows
        const rows = (2 * box.extent.y * H) / (2 * toLen * Math.tan((h.vfov * Math.PI) / 360));
        info("the cow in the picture", { mobs: h.mobs, entityPixels: ent, outsideTheBox: outside, centrePixel: bestAt, rows: Math.round(rows * 10) / 10, cowDist: Math.round(toLen * 10) / 10, shutterMs });
        check("entity pixels where the cow stands: the pixel aimed at its box centre is an entity pixel, every entity pixel's ray meets its box, and there are many (≥ a fifth of rows²)",
            bestKind === KIND_ENTITY && ent >= (rows * rows) / 5 && outside === 0, { bestKind, bestAt, ent, outside, rows });
        // the cost of the shutter tick's reads (Date.now: 1-ms steps, so the mean of many calls)
        const timeIt = (fn, reps) => { const t0 = Date.now(); let r; for (let i = 0; i < reps; i++) r = fn(); return { us: Math.round(((Date.now() - t0) * 1000) / reps), r }; };
        const oldSnapshot = () => { // the v0.1 query and its 64 full reads
            const found = dim.getEntities({ location: eye, maxDistance: ENTITY_RADIUS, excludeTypes: [...hidden], closest: 2 * ENTITY_MAX });
            const out = [];
            for (const e of found) {
                if (!e.isValid || e.id === sim.id) continue;
                if (e.typeId === "minecraft:player" && String(e.getGameMode()) === "Spectator") continue;
                if (e.getEffect("invisibility") !== undefined) continue;
                const l = e.location;
                out.push({ e, d: (l.x - eye.x) ** 2 + (l.y - eye.y) ** 2 + (l.z - eye.z) ** 2 });
            }
            out.sort((p, q) => p.d - q.d);
            return out.slice(0, ENTITY_MAX).map((x) => entitySnap(x.e)).filter(Boolean);
        };
        const cost = async (label) => {
            const n = mobs.filter((e) => e.isValid).length;
            const query = timeIt(() => dim.getEntities({ location: eye, maxDistance: ENTITY_RADIUS, excludeTypes: [...hidden], closest: CAMERA_QUERY_MAX }).length, 30);
            await sleep(1);
            const newRead = timeIt(() => cameraEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, sim, hidden, view).map(entitySnap).length, 30);
            await sleep(1);
            const oldRead = timeIt(() => oldSnapshot().length, 30);
            await sleep(1);
            const snap = timeIt(() => readSnapshot(M.ctx, MC_ENV, sim, shot(), "plan").params.entities.length, 30);
            await sleep(1);
            const r = { mobs: n, returned: query.r, wideQueryUs: query.us, entitiesNewUs: newRead.us, entitiesNew: newRead.r, entitiesOldUs: oldRead.us, entitiesOld: oldRead.r, readSnapshotUs: snap.us, snapshotEntities: snap.r };
            info(`the shutter tick's entity reads, ${label} (µs, the mean of 30 calls; emulated BDS)`, r);
            return r;
        };
        const c1 = await cost(`${CROWD.n} chickens beside, the cow in view`);
        await addChickens(500 - CROWD.n);
        await sleep(10);
        const c2 = await cost("500 chickens beside, the cow in view");
        check("the wider query's cost: all of the shutter tick's reads (readSnapshot) take under 20 ms even with 500 mobs beside the photographer, and the snapshot is still the cow alone",
            c1.readSnapshotUs < 20000 && c2.readSnapshotUs < 20000 && c1.snapshotEntities === 1 && c2.snapshotEntities === 1 && c2.returned >= 500, { c1: c1.readSnapshotUs, c2: c2.readSnapshotUs, n: [c1.snapshotEntities, c2.snapshotEntities] });
        // the query's worst case: a crowd AROUND the photographer — every neighbour within BOX_REACH of the eye passes
        // the location test and gets a box read, in view or not. 120 more chickens in a disc of 6.5 blocks around the
        // eye (not in the pen's glass: z ≥ 36.4; the pen itself is the crowd behind), and grown mobs with models at the
        // frame's edges (their long sides pass their square boxes)
        const AROUND = 120;
        for (let k = 0, placed = 0; placed < AROUND; k++) {
            const a = k * 2.39996, r = 1.2 + 5.3 * Math.sqrt((k * 0.61803) % 1);
            const z = eye.z + Math.cos(a) * r;
            if (z < CROWD.z1 + 1.4) continue;
            mobs.push(pinned(dim.spawnEntity("minecraft:chicken", { x: eye.x + Math.sin(a) * r, y: Y, z }), 6000));
            if (++placed % 40 === 0) await sleep(1);
        }
        for (const [type, deg, d] of [["minecraft:horse", 40, 4], ["minecraft:iron_golem", 46, 6], ["minecraft:llama", -39, 5], ["minecraft:pig", 56, 3], ["minecraft:sheep", -60, 4]]) {
            const a = (deg * Math.PI) / 180;
            try { mobs.push(pinned(grownUp(dim.spawnEntity(type, { x: eye.x - Math.sin(a) * d, y: Y, z: eye.z + Math.cos(a) * d })), 6000)); } catch (e) { info(`no ${type} at the frame's edge`, String(e)); }
        }
        await sleep(20);
        const near = mobs.filter((e) => e.isValid && dist(e) <= BOX_REACH).length;
        const c3 = await cost(`500 chickens beside, ${AROUND} around (${near} mobs within ${BOX_REACH} blocks of the eye), mobs at the frame's edges`);
        check(`the cost with the crowd AROUND the photographer: readSnapshot under 20 ms, its snapshot the nearest in view (more than the cow, at most ${ENTITY_MAX}) — v0.1 read 64 of whatever stood nearest`,
            c3.readSnapshotUs < 20000 && c3.snapshotEntities > 10 && c3.snapshotEntities <= ENTITY_MAX && near >= 40 && c3.returned >= 500 + AROUND, { us: c3.readSnapshotUs, old: c3.entitiesOldUs, entities: c3.snapshotEntities, near, returned: c3.returned });
        // nothing in a picture is lost to the query: a capture with the view query's entities against a capture with
        // EVERY entity around (both snapshots in one tick; 80×60, mob models on), the photographer turned all the way round
        const adapter = dimensionAdapter(dim, MC_ENV);
        const eq = { poses: 0, differ: 0, pixels: 0, entityPixels: 0, inView: [Infinity, 0], all: 0, worst: [] };
        for (const pitch of [0, 35]) {
            for (let yaw = -180; yaw < 180; yaw += 30) {
                const v = { dir: forwardFromRotation(yaw, pitch), vfov: zoomFov(1), aspect: 4 / 3 };
                const A = cameraEntities(dim, eye, ENTITY_RADIUS, 5000, sim, hidden, v).map(entitySnap).filter(Boolean);
                const B = cameraEntities(dim, eye, ENTITY_RADIUS, 5000, sim, hidden).map(entitySnap).filter(Boolean);
                const p = { origin: eye, yaw, pitch, w: 80, h: 60, vfov: v.vfov, maxReach: 96, uw: false, plantPass: true, mobModels: true, adaptive: false };
                const ra = runCapture({ ...p, entities: A }, adapter), rb = runCapture({ ...p, entities: B }, adapter);
                let d = 0;
                for (let i = 0; i < ra.words.length; i++) if (ra.words[i] !== rb.words[i]) d++;
                eq.poses++; eq.all = B.length; eq.entityPixels += rb.stats.entities;
                eq.inView = [Math.min(eq.inView[0], A.length), Math.max(eq.inView[1], A.length)];
                if (d) { eq.differ++; eq.pixels += d; if (eq.worst.length < 4) eq.worst.push({ yaw, pitch, d, a: A.length, b: B.length }); }
                await sleep(1);
            }
        }
        info("the picture with the view query's entities against the picture with every entity around", eq);
        check("in 24 poses (every 30°, level and 35° down) the picture with the view query's entities is, pixel for pixel, the picture with every entity around — the query drops nothing a picture shows",
            eq.poses === 24 && eq.differ === 0 && eq.all >= 500 + AROUND && eq.inView[0] > 0 && eq.inView[0] < eq.all / 4 && eq.entityPixels > 5000, eq);
    } finally {
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        for (const e of dim.getEntities({ location: { x: 16, y: Y, z: 34 }, maxDistance: 20, type: "minecraft:item" })) try { e.remove(); } catch { /* eggs */ }
        fill(CROWD.x0, Y, CROWD.z0, CROWD.x1, Y + 1, CROWD.z1, "air");
        fill(0, Y, CROWD.wallZ, 31, Y + 14, CROWD.wallZ, "air");
        dropRolls(roll);
    }
}), { nocheats: true });

// The ender dragon's box (13 × 4 × 13) reaches 10 blocks from its feet — twice BOX_REACH, the margin the query's location
// test gives every other mob. With that margin alone a dragon beside the photographer was dropped while a part of its box
// was in the picture; engine/entities.js LARGE_TYPES asks for it by type and gives it its own reach.
test("capture: an ender dragon beside the photographer (v0.2) — its feet are far outside the picture's cone, a part of its 13 × 4 × 13 box is in the picture: the picture's query returns it, once (by type, with its own reach), the shutter's snapshot holds it, and a capture of that snapshot has its pixels and names it; the dragon lives for one tick", async () => {
    let dragon, r;
    const sim = await photographer("filmcam_dragon", 16, 37, 0, GameMode.Survival, 0);
    const eye = sim.getHeadLocation(), rot = sim.getRotation();
    const hidden = MC_ENV.hiddenEntityTypes;
    const view = { dir: forwardFromRotation(rot.y, rot.x), vfov: zoomFov(1), aspect: CAPTURE_W / CAPTURE_H };
    try {
        // spawned, read and removed in ONE tick: it never flies, breaks a block or attacks anything
        dragon = dim.spawnEntity("minecraft:ender_dragon", { x: eye.x + 13, y: Y, z: eye.z + 4 });
        const box = dragon.getAABB(), loc = dragon.location, id = dragon.id;
        const count = (list) => list.filter((e) => e.id === id).length;
        const snap = readSnapshot(M.ctx, MC_ENV, sim, shot(), "plan");
        const res = runCapture({ ...snap.params, w: 80, h: 60, adaptive: false }, dimensionAdapter(dim, MC_ENV));
        r = {
            box, loc,
            inView: count(cameraEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, sim, hidden, view)),
            viaCtx: count(M.ctx.visibleEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, { self: sim, view })),
            around: count(cameraEntities(dim, eye, ENTITY_RADIUS, ENTITY_MAX, sim, hidden)),
            byType: dim.getEntities({ type: "minecraft:ender_dragon", location: eye, maxDistance: ENTITY_RADIUS }).length,
            snapshot: snap.params.entities.map((e) => e.typeId), mobs: res.mobs, entityPixels: res.stats.entities, total: res.words.length,
        };
    } catch (e) {
        r = { error: String(e) };
    } finally {
        try { dragon?.remove(); } catch { /* */ }
    }
    info("the dragon beside the photographer", r);
    if (!check("an ender dragon can be spawned, read and removed in one tick", !r.error && !!r.box && dragon?.isValid === false, r.error ?? "ok")) return;
    const to = { x: r.loc.x - eye.x, y: r.loc.y - eye.y, z: r.loc.z - eye.z };
    const d = Math.hypot(to.x, to.y, to.z);
    const deg = (a) => Math.round((a * 1800) / Math.PI) / 10;
    const off = Math.acos((to.x * view.dir.x + to.y * view.dir.y + to.z * view.dir.z) / d), half = viewHalfAngle(view.vfov, view.aspect);
    const reach = LARGE_TYPES.find((t) => t.type === "minecraft:ender_dragon")?.reach ?? 0;
    check("the dragon's box as the engine gives it: 13 × 4 × 13, its centre 2 above its feet — the far top corner 10.02 blocks from the feet, inside its reach in LARGE_TYPES",
        Math.abs(r.box.extent.x - 6.5) < 0.01 && Math.abs(r.box.extent.y - 2) < 0.01 && Math.abs(r.box.extent.z - 6.5) < 0.01 && Math.abs(r.box.center.y - r.loc.y - 2) < 0.01 &&
        reach >= Math.hypot(r.box.extent.x, 2 * r.box.extent.y, r.box.extent.z) && reach > BOX_REACH, { box: r.box, loc: r.loc, reach });
    check(`the scene: its feet are ${deg(off)}° off the view axis — outside the picture's cone (${deg(half)}°) even with BOX_REACH around them (+${deg(Math.asin(BOX_REACH / d))}° at ${Math.round(d * 10) / 10} blocks), inside it with the dragon's own reach`,
        off > half + Math.asin(BOX_REACH / d) + 0.05 && off < half + Math.asin(Math.min(1, reach / d)), { off: deg(off), half: deg(half), d });
    check("the picture's query returns the dragon, once: cameraEntities and ctx.visibleEntities with the view, and the shutter's snapshot (readSnapshot) holds it",
        r.inView === 1 && r.viaCtx === 1 && r.snapshot.filter((t) => t === "minecraft:ender_dragon").length === 1, { inView: r.inView, viaCtx: r.viaCtx, snapshot: r.snapshot });
    check("…and without a view it is returned once too (the one wide query); a query by type finds it", r.around === 1 && r.byType === 1, { around: r.around, byType: r.byType });
    check("a capture of that snapshot shows it: entity pixels at the picture's edge, and the mob list names it once",
        r.entityPixels >= 20 && r.entityPixels < r.total / 2 && r.mobs.some(([k, n]) => /ender_dragon/.test(k) && n === 1), { entityPixels: r.entityPixels, mobs: r.mobs });
}, { nocheats: true });

// ── odd places, and photographers who go away while their frames expose ──────────
/** How many pixels of each kind a frame has. */
function kindCounts(words) {
    const c = { sky: 0, haze: 0, block: 0, entity: 0 };
    for (const w of words) {
        const k = kindOf(w);
        if (k === KIND_SKY) c.sky++;
        else if (k === KIND_HAZE) c.haze++;
        else if (k === KIND_BLOCK) c.block++;
        else if (k === KIND_ENTITY) c.entity++;
    }
    return c;
}
const topPx = (header, key) => (header.top ?? []).find(([k]) => k === key)?.[1] ?? 0;

test("capture: above the build limit and below the world (creative flight) — the shutter works where the world's own reads throw: at y 330, just above the limit and under the bedrock every frame is stored with no ray thrown and no engine error; a level picture is sky above the horizon and haze below (nothing within reach); looking down from above the limit shows the blocks at the world's top, looking up from under the world the bedrock's underside; the biome is empty and the eye dry there", async () => {
    const TOP = Object.freeze({ x0: 8, x1: 24, z0: 36, z1: 52, y: 319 });
    let roll;
    try {
        const hr = dim.heightRange;
        check("the overworld's build height: −64 … 320 (max exclusive)", hr.min === -64 && hr.max === 320, hr);
        fill(TOP.x0, TOP.y, TOP.z0, TOP.x1, TOP.y, TOP.z1, "gold_block");
        const sim = spawnSim("filmcam_high", 16, 40, 0, GameMode.Creative);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        await sleep(10);
        if (!check("SimulatedPlayer.fly() exists", typeof sim.fly === "function")) return;
        const gold = blockColor("minecraft:gold_block")?.albedo, bedrock = blockColor("minecraft:bedrock")?.albedo;
        let n = 0;
        /** Fly to `feet`, look along `look` (a point 20 blocks away), shoot, and read the frame. */
        const take = async (label, feet, look) => {
            const e0 = engineErrorCount();
            sim.teleport(feet, { dimension: dim, rotation: { x: 0, y: 0 } });
            sim.fly();
            await sleep(6);
            const eye0 = sim.getHeadLocation();
            try { sim.lookAtLocation({ x: eye0.x + look.x * 20, y: eye0.y + look.y * 20, z: eye0.z + look.z * 20 }); } catch (e) { info("lookAtLocation failed", String(e)); }
            await sleep(6);
            const at = sim.location, rot = sim.getRotation(), eye = sim.getHeadLocation();
            const reads = {};
            for (const [k, f] of [["getBlock", () => String(dim.getBlock(eye)?.typeId)], ["getBiome", () => String(dim.getBiome(eye)?.id)], ["isChunkLoaded", () => dim.isChunkLoaded(eye)]]) {
                try { reads[k] = f(); } catch (e) { reads[k] = "THROWS " + String(e).split(":")[0]; }
            }
            M.ENGINE.capture.shutter(sim, shot());
            const job = M.ctx.queue.jobOf(sim.id);
            roll = roll ?? job?.data?.roll;
            const ok = await settled(sim, 1200);
            const last = __captureTest.area()?.last;
            const dec = await openFrame(readFrame(M.ctx.store, roll, n));
            n++;
            const W = dec.ok ? dec.header.w : 1, H = dec.ok ? dec.header.h : 1;
            const px = (fx, fy) => (dec.ok ? dec.words[Math.min(H - 1, Math.floor(fy * H)) * W + Math.min(W - 1, Math.floor(fx * W))] : 0);
            const r = {
                label, ok: !!ok && dec.ok === true && last?.outcome === "stored", flying: sim.isFlying, y: Math.round(at.y * 10) / 10, pitch: Math.round(rot.x), reads,
                throws: last?.stats?.throws, lightErrors: last?.stats?.lightErrors, kinds: dec.ok ? kindCounts(dec.words) : null, total: W * H,
                header: dec.ok ? { eye: dec.header.eye, biome: dec.header.biome, uw: dec.header.uw, reach: dec.header.reach, top: dec.header.top, dim: dec.header.dim } : null,
                top: px(0.5, 0.02), centre: px(0.5, 0.5), bottom: px(0.5, 0.98), errors: engineErrorsSince(e0),
            };
            info(`shot ${label}`, { ...r, top: kindOf(r.top), centre: kindOf(r.centre), bottom: kindOf(r.bottom) });
            return r;
        };
        const fine = (r) => r.ok && r.flying === true && r.throws === 0 && r.errors.length === 0;
        const LEVEL = { x: 0, y: 0, z: 1 }, DOWN60 = { x: 0, y: -Math.sin(Math.PI / 3), z: 0.5 }, UP60 = { x: 0, y: Math.sin(Math.PI / 3), z: 0.5 };
        // 1: far above the build limit, level
        const a = await take("at y 330, level", { x: 16.5, y: 330, z: 40.5 }, LEVEL);
        check("y 330, level: stored, no ray threw, no engine error; the world's reads at the eye throw there (getBlock, getBiome) and are caught: an empty biome, a dry eye",
            fine(a) && a.y > 329 && Math.abs(a.pitch) <= 1 && String(a.reads.getBlock).startsWith("THROWS") && String(a.reads.getBiome).startsWith("THROWS") && a.header.biome === "" && a.header.uw === 0 && a.header.eye[1] > 330, a);
        check("…the picture: sky above the horizon, haze below it (the ground is 390 blocks down, out of reach), no block, no entity",
            kindOf(a.top) === KIND_SKY && kindOf(a.bottom) === KIND_HAZE && a.kinds.block === 0 && a.kinds.entity === 0 && a.kinds.sky > 0.4 * a.total && a.kinds.haze > 0.4 * a.total && a.kinds.sky + a.kinds.haze === a.total, a.kinds);
        // 2: just above the limit, looking down at the top layer of the world
        const b = await take("at y 322, looking 60° down at gold blocks at y 319", { x: 16.5, y: 322, z: 40.5 }, DOWN60);
        check("y 322 looking down: stored, no throw; rays that start above the build limit meet the blocks at the world's top — the centre pixel is the gold, the header's top list counts it",
            fine(b) && b.pitch >= 58 && b.pitch <= 62 && kindOf(b.centre) === KIND_BLOCK && albedoOf(b.centre) === gold && topPx(b.header, "tile.gold_block.name") > 0.2 * b.total && b.kinds.sky === 0,
            { ...b.kinds, pitch: b.pitch, gold: topPx(b.header, "tile.gold_block.name"), centre: [kindOf(b.centre), albedoOf(b.centre), gold], lightErrors: b.lightErrors });
        // 3: far above, looking up
        const c = await take("at y 330, looking 60° up", { x: 16.5, y: 330, z: 40.5 }, UP60);
        check("y 330 looking up: every pixel is sky", fine(c) && c.pitch <= -58 && c.kinds.sky === c.total, { ...c.kinds, pitch: c.pitch });
        // 4: under the world (the flat world's bedrock is its bottom layer, y −64)
        const d = await take("at y −70, looking 60° up at the bedrock", { x: 16.5, y: -70, z: 40.5 }, UP60);
        check("y −70 looking up: stored, no throw; the bedrock's underside — the centre pixel is bedrock, the header's top list names it",
            fine(d) && d.y < -69 && d.pitch <= -58 && kindOf(d.centre) === KIND_BLOCK && albedoOf(d.centre) === bedrock && topPx(d.header, "tile.bedrock.name") > 0.5 * d.total && d.header.biome === "",
            { ...d.kinds, pitch: d.pitch, bedrock: topPx(d.header, "tile.bedrock.name"), centre: [kindOf(d.centre), albedoOf(d.centre), bedrock], lightErrors: d.lightErrors, y: d.y });
        const e = await take("at y −70, level", { x: 16.5, y: -70, z: 40.5 }, LEVEL);
        check("y −70, level: the bedrock above the horizon, haze below it (the void), no throw", fine(e) && kindOf(e.top) === KIND_BLOCK && kindOf(e.bottom) === KIND_HAZE && e.kinds.block > 0.3 * e.total && e.kinds.haze > 0.4 * e.total, e.kinds);
        const f = await take("at y −200, level", { x: 16.5, y: -200, z: 40.5 }, LEVEL);
        check("y −200 (the bedrock out of reach), level: stored, no throw, no block — haze below the horizon and, by the clean-miss rule, sky above it", fine(f) && f.kinds.block === 0 && kindOf(f.bottom) === KIND_HAZE && f.kinds.sky + f.kinds.haze === f.total, f.kinds);
        check("the camera counted the six frames", camAt(sim)?.film?.n === 6, camAt(sim));
    } finally {
        fill(TOP.x0, TOP.y, TOP.z0, TOP.x1, TOP.y, TOP.z1, "air");
        dropRolls(roll);
    }
}, { nocheats: true });

const AWAY = Object.freeze({ sim: { x: 16, z: 36 }, cowZ: 44.5, wallZ: 56, gold: { x0: 11, x1: 21, z: 50, y1: Y + 5 } });
test("capture: the photographer goes away while three frames expose (the scene's chunks stay loaded) — teleported 500 blocks away in the shutter tick, then into the Nether: all three frames are stored each time, with the pose, the dimension and the mobs of the shutter tick (the cow stood there then; it is removed before the rays are cast) and with the blocks as they are when their rays are cast (a wall built a tick after the shutter is in the frames); no engine error, nothing is said to the photographer", async () => {
    let roll, cow;
    scriptedStart();
    try {
        fill(0, Y, AWAY.wallZ, 31, Y + 14, AWAY.wallZ, "stone");
        const sim = await photographer("filmcam_away", AWAY.sim.x, AWAY.sim.z, 0, GameMode.Survival, 0);
        check("the harness sees the photographer's chat", proveChat(sim), CHAT);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        cow = pinned(grownUp(dim.spawnEntity("minecraft:cow", { x: AWAY.sim.x + 0.5, y: Y, z: AWAY.cowZ })));
        await sleep(20);
        const eye = sim.getHeadLocation();
        const goldKey = "tile.gold_block.name";
        /** Three shutters in one tick, `away()` in the same tick, `after()` one tick later; then the frames n0 … n0 + 2. */
        const three = async (label, away, after) => {
            const e0 = engineErrorCount(), ch0 = chats.length;
            const n0 = camAt(sim)?.film?.n ?? 0;
            for (let k = 0; k < 3; k++) M.ENGINE.capture.shutter(sim, shot());
            const jobs = M.ctx.queue.jobsOf(String(sim.id));
            roll = roll ?? jobs[0]?.data?.roll;
            const pending = jobs.length, snapMobs = jobs.map((j) => (j.data?.params?.entities ?? []).map((s) => s.typeId));
            away();
            await sleep(1);
            await after();
            const done = await waitFor(() => M.ctx.queue.status().size === 0, 2400, 1);
            await sleep(12);
            const frames = [];
            for (let k = 0; k < 3; k++) {
                const dec = await openFrame(readFrame(M.ctx.store, roll, n0 + k));
                frames.push(dec.ok ? { ok: true, ...kindCounts(dec.words), listed: listedMobs(dec), eye: dec.header.eye, dim: dec.header.dim, mobs: dec.header.mobs, gold: topPx(dec.header, goldKey), reach: dec.header.reach, total: dec.words.length } : { ok: false });
            }
            const r = { label, pending, snapMobs, done: !!done, frames, cam: camAt(sim)?.film?.n, errors: engineErrorsSince(e0), said: chats.slice(ch0).filter((c) => c.player === sim.name).map((c) => JSON.stringify(c.message).slice(0, 90)), now: { dim: sim.dimension.id, x: Math.round(sim.location.x) } };
            info(`three frames, ${label}`, r);
            return r;
        };
        const sameEye = (f) => Math.abs(f.eye[0] - eye.x) < 0.02 && Math.abs(f.eye[1] - eye.y) < 0.02 && Math.abs(f.eye[2] - eye.z) < 0.02;
        const cowIn = (f) => f.ok && f.entity + f.listed > 0 && (f.mobs ?? []).some(([k, c]) => k === "entity.cow.name" && c === 1);
        // 1: 500 blocks away in the shutter tick; a tick later the cow is gone and a gold wall stands behind its place
        const a = await three("teleported 500 blocks away",
            () => sim.teleport({ x: 516.5, y: Y, z: 36.5 }, { dimension: dim }),
            async () => { try { cow.remove(); } catch { /* */ } fill(AWAY.gold.x0, Y, AWAY.gold.z, AWAY.gold.x1, AWAY.gold.y1, AWAY.gold.z, "gold_block"); });
        check("three captures were pending at the shutter, each with the cow in its snapshot; the photographer is 500 blocks away, the cow removed", a.pending === 3 && a.snapMobs.every((m) => m.length === 1 && m[0] === "minecraft:cow") && a.now.x > 500 && !cow.isValid, a);
        check("all three frames are stored (the film counts 3), no engine error, nothing said to the photographer", a.done && a.frames.every((f) => f.ok) && a.cam === 3 && a.errors.length === 0 && a.said.length === 0, { cam: a.cam, errors: a.errors, said: a.said });
        check("each frame has the pose and the dimension of the shutter tick, and the cow of the shutter tick (in the picture, in the header's mob list) although it is gone",
            a.frames.every((f) => f.ok && sameEye(f) && f.dim === "minecraft:overworld" && cowIn(f)), a.frames);
        check("…and the blocks as they are when their rays are cast: the gold wall built a tick after the shutter is in the second and third frame (and in most of the first)",
            a.frames[1].gold > 0.01 * a.frames[1].total && a.frames[2].gold === a.frames[1].gold && a.frames[0].gold > 0 && a.frames[0].gold <= a.frames[1].gold, a.frames.map((f) => f.gold));
        // 2: back, three more, into the Nether in the shutter tick
        sim.teleport({ x: AWAY.sim.x + 0.5, y: Y, z: AWAY.sim.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        await sleep(20);
        const b = await three("into the Nether", () => sim.teleport({ x: 16.5, y: 128, z: 36.5 }, { dimension: world.getDimension("nether") }), async () => {});
        check("into the Nether with three frames pending: all stored (the film counts 6), no engine error, nothing said; the photographer is in the Nether",
            b.pending === 3 && b.done && b.frames.every((f) => f.ok) && b.cam === 6 && b.errors.length === 0 && b.said.length === 0 && b.now.dim === "minecraft:nether", b);
        check("…each frame is the overworld scene of the shutter tick (its eye, dimension minecraft:overworld, the gold wall, no mob)",
            b.frames.every((f) => f.ok && sameEye(f) && f.dim === "minecraft:overworld" && f.gold > a.frames[1].gold && f.gold === b.frames[0].gold && f.entity === 0 && (f.mobs ?? []).length === 0), b.frames);
        sim.teleport({ x: AWAY.sim.x + 0.5, y: Y, z: AWAY.sim.z + 0.5 }, { dimension: dim });
        await sleep(10);
    } finally {
        scriptedEnd();
        try { cow?.remove(); } catch { /* */ }
        fill(AWAY.gold.x0, Y, AWAY.gold.z, AWAY.gold.x1, AWAY.gold.y1, AWAY.gold.z, "air");
        fill(0, Y, AWAY.wallZ, 31, Y + 14, AWAY.wallZ, "air");
        dropRolls(roll);
    }
}, { nocheats: true });

/** A ticking area far from every zone, added for one test and removed in it: removing it unloads its chunks a tick later. */
const FAR = Object.freeze({ x0: 192, z0: 192, x1: 223, z1: 223, name: "e2e_far", sim: { x: 208, z: 196 }, wallZ: 220 });
test("capture: frames whose scene is gone — shot outside the suite's ticking areas; the photographer is taken away and the chunks unload (a) in the shutter tick: each of the three frames is stored as haze alone (reach 0, not a ray cast); (b) while the first frame exposes: it keeps what it had and the rest is haze, the two behind it are haze alone. Nothing throws, no job hangs, the film counts every frame, and the photographer is told nothing (today's behaviour: a grey frame, not a lost one)", async () => {
    let roll;
    const addArea = async () => {
        cmd(`tickingarea add ${FAR.x0} -64 ${FAR.z0} ${FAR.x1} -40 ${FAR.z1} ${FAR.name} true`);
        return !!await waitFor(() => { try { return dim.getBlock({ x: 208, y: FLOOR, z: 208 })?.typeId === "minecraft:grass_block" && dim.isChunkLoaded({ x: FAR.x0 + 1, y: Y, z: FAR.z1 - 1 }) && dim.isChunkLoaded({ x: FAR.x1 - 1, y: Y, z: FAR.z0 + 1 }); } catch { return false; } }, 600, 5);
    };
    const loaded = () => { try { return dim.isChunkLoaded({ x: FAR.sim.x, y: Y, z: FAR.sim.z }) === true; } catch { return false; } };
    const home = { x: 16.5, y: Y, z: 40.5 };
    scriptedStart();
    try {
        if (!check("a ticking area far from the zones (x 192…223, z 192…223) loads", await addArea())) return;
        const sim = spawnSim("filmcam_gone", FAR.sim.x, FAR.sim.z, 0);
        sim.teleport({ x: FAR.sim.x + 0.5, y: Y, z: FAR.sim.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        check("the harness sees the photographer's chat", proveChat(sim), CHAT);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        fill(FAR.x0, Y, FAR.wallZ, FAR.x1, Y + 14, FAR.wallZ, "stone");
        await sleep(30);
        /** k shutters in one tick; once the first shot has done `share` of its pixels (a server's speed does not matter then) the photographer goes home and the area is removed; the frames. */
        const shoot = async (label, k, leave, share = 0) => {
            const e0 = engineErrorCount(), ch0 = chats.length, lost0 = __captureTest.area()?.stats().lost;
            const n0 = camAt(sim)?.film?.n ?? 0;
            for (let i = 0; i < k; i++) M.ENGINE.capture.shutter(sim, shot());
            roll = roll ?? M.ctx.queue.jobsOf(String(sim.id))[0]?.data?.roll;
            const pending = M.ctx.queue.jobsOf(String(sim.id)).length;
            if (share) {
                const first = M.ctx.queue.jobsOf(String(sim.id))[0]?.data, done = () => (first?.cj ? first.cj.next / first.cj.total : 0);
                await waitFor(() => done() >= share, 200, 1);
                info(`${label}: of its pixels were done`, done());
            }
            if (leave) {
                sim.teleport(home, { dimension: dim });
                cmd(`tickingarea remove ${FAR.name}`);
            }
            await sleep(1);
            const unloaded = !loaded();
            const done = await waitFor(() => M.ctx.queue.status().size === 0, 2400, 1);
            await sleep(12);
            const frames = [];
            for (let i = 0; i < k; i++) {
                const dec = await openFrame(readFrame(M.ctx.store, roll, n0 + i));
                frames.push(dec.ok ? { ok: true, ...kindCounts(dec.words), reach: dec.header.reach, total: dec.words.length, stone: topPx(dec.header, "tile.stone.stone.name") } : { ok: false });
            }
            const r = { label, pending, unloaded, done: !!done, frames, cam: camAt(sim)?.film?.n, lost: (__captureTest.area()?.stats().lost ?? 0) - (lost0 ?? 0), errors: engineErrorsSince(e0),
                said: chats.slice(ch0).filter((c) => c.player === sim.name).map((c) => JSON.stringify(c.message).slice(0, 90)) };
            info(`frames, ${label}`, r);
            return r;
        };
        const quiet = (r) => r.done && r.errors.length === 0 && r.said.length === 0 && r.lost === 0 && r.frames.every((f) => f.ok);
        const hazeOnly = (f) => f.ok && f.haze === f.total && f.reach === 0;
        // the control: the scene is there, the frame is a picture of it
        const c = await shoot("the control (nobody leaves)", 1, false);
        check("the control: with the area loaded the frame shows the wall and the ground (blocks, hardly any haze)", quiet(c) && !c.unloaded && c.frames[0].block > 0.8 * c.frames[0].total && c.frames[0].stone > 0.3 * c.frames[0].total, c);
        // (a) gone in the shutter tick
        const a = await shoot("(a) away and unloaded in the shutter tick", 3, true);
        check("(a) three frames pending, the scene's chunks unloaded a tick after the shutter: no error, no job hangs, nothing said, none counted lost — all three are stored and the film counts them (4)",
            a.pending === 3 && a.unloaded && quiet(a) && a.cam === 4, { ...a, frames: undefined });
        check("…and each is haze alone: every pixel haze, reach 0 (a uniform grey frame)", a.frames.every(hazeOnly), a.frames);
        // (b) gone while the first frame exposes
        if (!check("the area loads again", await addArea())) return;
        sim.teleport({ x: FAR.sim.x + 0.5, y: Y, z: FAR.sim.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        await sleep(40);
        const b = await shoot("(b) away and unloaded once a little of the first shot is done", 3, true, 0.06);   // the first quarter is the grid; the rest mostly copies it
        check("(b) unloaded while the first frame exposes: no error, no job hangs, nothing said, all three stored (the film counts 7)", b.pending === 3 && b.unloaded && quiet(b) && b.cam === 7, { ...b, frames: undefined });
        check("…the first frame keeps the part exposed before (blocks) and the rest is haze or sky (more of both than the control); the two behind it are haze alone",
            b.frames[0].block > 0.01 * b.frames[0].total && b.frames[0].block < c.frames[0].block && b.frames[0].haze + b.frames[0].sky > c.frames[0].haze + c.frames[0].sky + 0.05 * c.frames[0].total &&
            hazeOnly(b.frames[1]) && hazeOnly(b.frames[2]), { control: c.frames[0], frames: b.frames });
    } finally {
        scriptedEnd();
        // the wall goes while its chunks are loaded; then the area for good
        try {
            await addArea();
            fill(FAR.x0, Y, FAR.wallZ, FAR.x1, Y + 14, FAR.wallZ, "air");
            await sleep(5);
        } finally {
            cmd(`tickingarea remove ${FAR.name}`);
        }
        dropRolls(roll);
    }
}, { nocheats: true });

// ── the weather from the sky ─────────────────────────────────────────────────────
// after.weatherChange is all the engine tells a script about the weather, and it does not always tell: when the players
// sleep through the rain the night is skipped and the sky is clear, with NO event (BDS 1.26.66.1, probed 2026-12-17:
// rain and thunder, daylight cycle on and off) — the stored word would say "rain" on every sunny day until the weather
// changes again. By day the open sky's own light tells the weather (15 clear, 12 rain, 10 thunder at the world's top),
// so the shutter reads it there and believes it before the stored word (engine/capture_world.js shutterWeather).
const SKY = Object.freeze({ sim: { x: 16, z: 40 }, bed: { x: 16, z: 42 }, settle: 125 });
test("capture: the weather of a picture comes from the sky by day (v0.2) — settled, the open sky's light at the world's top is 15 when clear, 12 in rain and 10 in a thunderstorm at noon, 4 at midnight; a shutter believes it before the stored word: a stale 'rain' gives a 'clear' header and filmcam:wx is 'clear' again, a rain and a thunderstorm the stored word knows nothing of give 'rain' and 'thunder' headers and are not written; at night the stored word stands; and a real night's sleep through the rain: the morning's picture is 'clear' and so is the word", async () => {
    const seen = [];
    const onWx = (ev) => { try { seen.push({ tick: system.currentTick, dim: String(ev.dimension), prev: String(ev.previousWeather), next: String(ev.newWeather) }); } catch { /* */ } };
    const tod0 = world.getTimeOfDay();
    let cycle0 = false, subscribed = false, roll;
    try { cycle0 = world.gameRules.doDayLightCycle === true; } catch { /* the suite runs with it off */ }
    const word = () => M.ctx.kv.get(WX_PROPERTY);
    const setWord = (w) => M.ctx.kv.set(WX_PROPERTY, w);
    try {
        world.afterEvents.weatherChange.subscribe(onWx);
        subscribed = true;
        const sim = await photographer("filmcam_sky", SKY.sim.x, SKY.sim.z, 0, GameMode.Survival, 20);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        const light = () => openSkyLight(dim, sim.getHeadLocation(), dim.heightRange);
        const snapWx = () => readSnapshot(M.ctx, MC_ENV, sim, shot()).base.wx;
        /** A real shutter; the stored frame's header weather. */
        let frames = 0;
        const shootWx = async () => {
            M.ENGINE.capture.shutter(sim, shot());
            roll = roll ?? M.ctx.queue.jobOf(sim.id)?.data?.roll;
            const after = word();
            await settled(sim);
            const dec = decodeStoreFrame(readFrame(M.ctx.store, roll, frames++));
            return { wx: dec.ok === true ? dec.header.wx : `not stored: ${JSON.stringify(dec).slice(0, 80)}`, wordAfterTheShutter: after };
        };
        // noon, a settled clear sky
        cmd("time set 6000");
        cmd("weather clear");
        await sleep(SKY.settle);
        const clear = { light: light(), tod: world.getTimeOfDay() };
        check("a settled clear sky at noon: the open sky's light at the world's top is 15 — skyWeather: clear", clear.light === 15 && clear.tod === 6000 && skyWeather(clear.tod, clear.light) === "clear", clear);
        // the word a slept-through rain leaves behind: the header is clear, and the word again
        setWord("rain");
        const stale = await shootWx();
        check("the stored word says 'rain' under a clear sky (what a night's sleep through the rain leaves): the picture's header says 'clear', and filmcam:wx is 'clear' from the shutter tick on",
            stale.wx === "clear" && stale.wordAfterTheShutter === "clear" && word() === "clear", { ...stale, word: word() });
        // rain: the sky shows it, whatever the word says
        cmd("weather rain");
        await sleep(SKY.settle);
        const rain = { light: light(), word: word() };
        check("settled rain at noon: the sky's light is 12 — skyWeather: rain (and the event put 'rain' into filmcam:wx)", rain.light === 12 && skyWeather(6000, rain.light) === "rain" && rain.word === "rain", rain);
        setWord("clear");
        const hidden = await shootWx();
        check("a rain the stored word knows nothing of (an event the engine never fired): the picture's header says 'rain'; the word is left as it is",
            hidden.wx === "rain" && hidden.wordAfterTheShutter === "clear" && word() === "clear", { ...hidden, word: word() });
        cmd("weather thunder");
        await sleep(SKY.settle);
        const thunder = { light: light(), word: word() };
        check("a settled thunderstorm at noon: the sky's light is 10 — skyWeather: thunder", thunder.light === 10 && skyWeather(6000, thunder.light) === "thunder" && thunder.word === "thunder", thunder);
        setWord("clear");
        check("…and the shutter's snapshot says 'thunder' whatever the word", snapWx() === "thunder" && word() === "clear", { wx: snapWx(), word: word() });
        // midnight: the sky's light is the same in every weather, the stored word stands
        cmd("time set 18000");
        await sleep(3);
        const night = { light: light(), tod: world.getTimeOfDay(), clearWord: snapWx() };
        setWord("thunder");
        night.thunderWord = snapWx();
        check("midnight in the thunderstorm: the sky's light is 4 (skyWeather: no word), so the snapshot takes the stored word — 'clear' while it says clear, 'thunder' once it says thunder",
            night.light === 4 && night.tod === 18000 && skyWeather(night.tod, night.light) === null && night.clearWord === "clear" && night.thunderWord === "thunder", night);
        // a real night: the photographer sleeps through the rain
        cmd("weather clear");
        cmd("gamerule dodaylightcycle true");
        await sleep(SKY.settle);
        cmd("time set 13000");
        cmd("weather rain");
        await sleep(SKY.settle);
        const before = { word: word(), light: light(), tod: world.getTimeOfDay() };
        sim.getComponent("minecraft:inventory").container.setItem(2, new ItemStack("minecraft:bed", 1));
        sim.selectedSlotIndex = 2;
        await sleep(4);
        let placed, used;
        try { placed = sim.useItemInSlotOnBlock(2, { x: SKY.bed.x, y: FLOOR, z: SKY.bed.z }, Direction.Up); } catch (e) { placed = String(e); }
        await sleep(8);
        const bedZ = [SKY.bed.z, SKY.bed.z + 1].find((z) => { try { return dim.getBlock({ x: SKY.bed.x, y: Y, z })?.typeId === "minecraft:bed"; } catch { return false; } });
        const n0 = seen.length;
        try { used = bedZ === undefined ? "no bed" : sim.interactWithBlock({ x: SKY.bed.x, y: Y, z: bedZ }); } catch (e) { used = String(e); }
        await sleep(10);
        const asleep = sim.isSleeping === true;
        const morning = await waitFor(() => world.getTimeOfDay() < 1000 && sim.isSleeping !== true, 200, 2);
        await sleep(20);
        const events = seen.slice(n0);
        const woke = { placed, used, asleep, tod: world.getTimeOfDay(), light: light(), word: word(), events };
        info("the night's sleep through the rain (BDS 1.26.66.1: no weatherChange event at all, so the word still says 'rain' in the morning)", { before, ...woke });
        check("the photographer slept through the rainy night: in bed at 13000 with 'rain' stored, the morning comes (time of day under 1000) and the sky is clear — its light is 15",
            before.word === "rain" && before.tod >= 13000 && asleep && !!morning && woke.tod < 1000 && woke.light === 15, { before, ...woke });
        sim.teleport({ x: SKY.sim.x + 0.5, y: Y, z: SKY.sim.z + 0.5 }, { dimension: dim, rotation: { x: 20, y: 0 } });
        sim.selectedSlotIndex = 0;
        await sleep(10);
        const dawn = await shootWx();
        check("the morning's picture: its header says 'clear', and filmcam:wx is 'clear' from that shutter on — whether or not the engine fired an event for the night",
            dawn.wx === "clear" && dawn.wordAfterTheShutter === "clear" && word() === "clear", { ...dawn, word: word(), eventsInTheNight: events.length });
    } finally {
        if (subscribed) try { world.afterEvents.weatherChange.unsubscribe(onWx); } catch { /* */ }
        for (const z of [SKY.bed.z - 1, SKY.bed.z, SKY.bed.z + 1, SKY.bed.z + 2]) try { if (dim.getBlock({ x: SKY.bed.x, y: Y, z })?.typeId === "minecraft:bed") dim.setBlockType({ x: SKY.bed.x, y: Y, z }, "minecraft:air"); } catch { /* */ }
        await sleep(2);
        for (const e of dim.getEntities({ location: { x: SKY.bed.x, y: Y, z: SKY.bed.z }, maxDistance: 8, type: "minecraft:item" })) try { e.remove(); } catch { /* the bed's drop */ }
        cmd(`gamerule dodaylightcycle ${cycle0 ? "true" : "false"}`);
        cmd(`time set ${tod0}`);
        cmd("weather clear");
        await sleep(2);
        try { setWord("clear"); } catch { /* */ }
        dropRolls(roll);
    }
}, { nocheats: true });

// ── weather ─────────────────────────────────────────────────────────────────────
// What BDS 1.26.66.1 does (probed 2026-12-17 with a raw subscription logging every event of a full run):
//  * a /weather command (and Dimension.setWeather) fires before- and after.weatherChange INSIDE the command, in its
//    tick, with dimension "overworld"; a change the weather cycle makes by itself (a rain that ends when its time is
//    up) fires them with dimension "Overworld" — a capital O;
//  * the engine compares the new weather with the one its rain and lightning LEVELS still imply, and those move 0.01 a
//    tick: for up to 100 ticks after a change the "previous weather" is the old one, and a command for the weather
//    the fading levels still show fires NO event at all (`weather thunder` within 100 ticks of the `weather clear`
//    that ended a thunderstorm; `weather rain` 5 ticks after a clear from rain). That was this test's flake: it began
//    with `weather clear` and went on 5 ticks later, so it failed whenever the suite reached it during a thunderstorm
//    — the world's own cycle starts one 6,000–18,000 ticks after the last `weather clear`, about the length of a full
//    run — and passed in every short, filtered run.
// So: every step starts from a SETTLED sky (WX_SETTLE_TICKS after the last change), and the checks read the event the
// engine really fired.
const WX_SETTLE_TICKS = 120;
test("capture: the weather — a weather change is kept in the world DP filmcam:wx (the frame header's wx): rain, thunder and clear by command, each from a settled sky, in the command's own tick; the weather cycle's own change arrives as dimension \"Overworld\" and weatherOfEvent reads it", async () => {
    /** @type {{ tick: number, dim: string, prev: string, next: string, word: string | null }[]} */
    const seen = [];
    const onWx = (ev) => { try { seen.push({ tick: system.currentTick, dim: String(ev.dimension), prev: String(ev.previousWeather), next: String(ev.newWeather), word: weatherOfEvent(ev) }); } catch { /* */ } };
    const wx = () => M.ctx.kv.get(WX_PROPERTY);
    let subscribed = false;
    try {
        world.afterEvents.weatherChange.subscribe(onWx);
        subscribed = true;
        /** One /weather command: the events it fired within 2 ticks (tick 0 = the command's own) and the DP after them. */
        const command = async (c) => {
            const n = seen.length, t = system.currentTick;
            cmd(c);
            await sleep(2);
            return { c, events: seen.slice(n).map((e) => ({ ...e, tick: e.tick - t })), wx: wx() };
        };
        const changed = (r, prev, next) => r.events.length === 1 && r.events[0].tick === 0 && r.events[0].prev === prev && r.events[0].next === next && r.events[0].dim === "overworld" && r.wx === next.toLowerCase();
        // a settled clear sky, whatever the world's own cycle was doing (its levels need 100 ticks to fade)
        const first = await command("weather clear");
        await sleep(WX_SETTLE_TICKS);
        info("the start: `weather clear` (an event only if the world's own weather was not clear)", first);
        const rain = await command("weather rain");
        check("weather rain from a settled clear sky: one event in the command's tick (Clear → Rain, dimension \"overworld\"), filmcam:wx 'rain'", changed(rain, "Clear", "Rain"), rain);
        await sleep(WX_SETTLE_TICKS);
        const thunder = await command("weather thunder");
        check("weather thunder from settled rain: Rain → Thunder, filmcam:wx 'thunder'", changed(thunder, "Rain", "Thunder"), thunder);
        await sleep(WX_SETTLE_TICKS);
        const clear = await command("weather clear");
        check("weather clear from a settled thunderstorm: Thunder → Clear, filmcam:wx 'clear'", changed(clear, "Thunder", "Clear"), clear);
        // the engine's lag, logged (not judged: another build may differ): thunder again while the lightning still fades
        await sleep(20);
        const lag = await command("weather thunder");
        info("`weather thunder` 22 ticks after the clear that ended a thunderstorm (BDS 1.26.66.1: no event at all, so filmcam:wx keeps 'clear' in a thunderstorm — two weather changes within 100 ticks; known)", lag);
        await command("weather clear");
        await sleep(WX_SETTLE_TICKS);
        // the weather cycle's own change: a 5-tick rain ends by itself
        const n0 = seen.length, t0 = system.currentTick;
        cmd("weather rain 5");
        const ended = await waitFor(() => seen.slice(n0).find((e) => e.next === "Clear"), 100, 1);
        const own = seen.slice(n0).map((e) => ({ ...e, tick: e.tick - t0 }));
        check("a rain of 5 ticks: Clear → Rain by the command (\"overworld\"), then the cycle's own Rain → Clear 5 ticks later — its dimension id is \"Overworld\" (any case of \"overworld\")",
            own.length === 2 && own[0].next === "Rain" && own[0].dim === "overworld" && own[0].tick === 0 && !!ended && own[1].prev === "Rain" && own[1].tick >= 4 && own[1].tick <= 8 && /^overworld$/i.test(own[1].dim), own);
        check("…and weatherOfEvent reads the cycle's own event as the overworld's: 'clear'", own.length === 2 && own[1].word === "clear" && own[0].word === "rain", own.map((e) => [e.dim, e.word]));
        check("…and the add-on keeps it: filmcam:wx is 'clear' after the weather cycle's own change (engine/capture_area.js onWeather)", wx() === "clear", { wx: wx(), dimension: own[1]?.dim });
        // the cycle's own START: when a clear time is up it begins a thunderstorm (both timers end together)
        const n1 = seen.length, t1 = system.currentTick;
        cmd("weather clear 40");
        const storm = await waitFor(() => seen.slice(n1).find((e) => e.next !== "Clear"), 120, 1);
        await sleep(2);
        check("the weather that begins by itself when a clear time is up (40 ticks) reaches filmcam:wx: the header of a photo taken then says so",
            !!storm && /^overworld$/i.test(storm.dim) && storm.tick - t1 >= 38 && storm.tick - t1 <= 44 && wx() === storm.next.toLowerCase() && wx() !== "clear", { storm, wx: wx() });
    } finally {
        if (subscribed) try { world.afterEvents.weatherChange.unsubscribe(onWx); } catch { /* */ }
        cmd("weather clear");
        await sleep(2);
        try { M.ctx.kv.set(WX_PROPERTY, "clear"); } catch { /* */ } // the sky is clear: never leave a stale word behind
    }
}, { nocheats: true });

// ── persistence ─────────────────────────────────────────────────────────────────
const PERSIST_KEY = "filmcam_test:capture";
persist("capture: a captured frame and its roll survive a restart (the store index is rebuilt from the world)", {
    async a() {
        const sim = await photographer("filmcam_persist", 12, 52, 180);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        M.ENGINE.capture.shutter(sim, shot());
        const roll = camAt(sim)?.film?.roll;
        await settled(sim);
        const rec = readFrame(M.ctx.store, roll, 0);
        check("phase A: a frame was captured and stored", typeof rec === "string" && camAt(sim)?.film?.n === 1, roll);
        M.ctx.kv.set(PERSIST_KEY, JSON.stringify({ roll, bytes: rec?.length ?? 0 }));
    },
    async b() {
        const saved = JSON.parse(String(M.ctx.kv.get(PERSIST_KEY) ?? "null"));
        const e = saved ? rollInfo(M.ctx.store, saved.roll) : undefined;
        const rec = saved ? readFrame(M.ctx.store, saved.roll, 0) : undefined;
        check("phase B: the roll is in the rebuilt index with its frame", !!e && e.frames.has(0) && e.next === 1, e && { next: e.next, frames: [...e.frames] });
        check("…and the frame record is byte-exact and decodes", typeof rec === "string" && rec.length === saved?.bytes && decodeStoreFrame(rec).ok === true);
        if (saved) dropRolls(saved.roll);
        M.ctx.kv.set(PERSIST_KEY, undefined);
    },
});
