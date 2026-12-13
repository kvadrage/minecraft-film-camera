// E2E tests of area B — capture and film (spec §6, §7, §14; P4). Owned by the capture-and-film agent (docs/engine-plan.md
// §9). Every test name starts with "capture: "; everything is built in ZONES.capture (x 0..31, z 32..63, inside the
// ticking area: rays never reach a non-ticking chunk) and removed again. The viewfinder (area A) is not in this
// branch: the tests call ENGINE.capture.shutter / ENGINE.film.* exactly as A's reducer and camera menu do, with a
// ShotRequest of the pose (spec §4: the FOV of the zoom, tele false).
import { system, ItemStack, Direction, GameMode } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, cmd, Y, ZONES, spawnSim, captureStart, captureEnd, proveCapture, captured,
    actionbarWith, CAPTURE, scriptedStart, scriptedEnd, drive, confirmYes, confirmNo, proveChat, chatWith, CHAT, forms as recordedForms,
    persist, hasKey,
} from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, exposedFilm, fillInventory, give } from "./e2e_fixtures.js";
import { __captureTest } from "./engine/capture_engine.js";
import { SHUTTER_SOUND } from "./engine/capture_area.js";
import { WX_PROPERTY, headerOf } from "./engine/capture_world.js";
import { decodeStoreFrame, encodeStoreFrame, utf8Bytes } from "./core/codec.js";
import {
    rollInfo, frameKey, rollKey, storedFrames, readFrame, deleteRoll, commitStoreFrame, newRollId, FILM_STORE_MAX,
    FILM_SHARE_MAX, ORPHAN_AGE,
} from "./core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, ITEM_FILM, parseCam, parseFilmData } from "./core/item_data.js";
import { kindOf, albedoOf, heatOf, hasFlag, KIND_BLOCK, KIND_ENTITY, FLAG_GLASS, FLAG_WATER, FLAG_EMISSIVE, HEAT_HOT } from "./core/pixel.js";
import { blockColor } from "./data/block_colors_v1.js";
import { zoomFov } from "./core/zoom.js";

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
/** Wait until the queue is empty and the player's 10-tick relock is over. */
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

// ── the stage scene ────────────────────────────────────────────────────────────
test("capture: a shot of the stage scene — wool, glass, water, lava, glowstone, a barrier, a torch and a sheep in front of a wall — decodes as expected, no ray throws, TPS ≥ 19", async () => {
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
        sheep = dim.spawnEntity("minecraft:sheep", { x: 20.5, y: Y, z: 45.5 });
        sheep.addEffect("slowness", 600, { amplifier: 255, showParticles: false });
        const sim = spawnSim("filmcam_stage", 16, 36, 0);
        await sleep(20);
        check("the harness observes the photographer's actionbar and sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        M.ctx.soundAt = (d, loc, id, o) => { sounds.push({ dim: d.id, loc, id, o }); return realSoundAt(d, loc, id, o); };
        info("ctx.visibleEntities sees (foundation: its excludeGameModes filter drops every mob on BDS; B queries without it)",
            M.ctx.visibleEntities(dim, sim.getHeadLocation(), 96, 64, { self: sim }).map((e) => e.typeId));
        const from = CAPTURE.calls.length;
        const t0 = system.currentTick, ms0 = Date.now();
        M.ENGINE.capture.shutter(sim, shot());
        const job = M.ctx.queue.jobOf(sim.id);
        check("the shutter queued one capture job reserving one store frame", job?.kind === "capture" && job.reserve === 1 && typeof job.data?.roll === "string", job && { kind: job.kind, reserve: job.reserve });
        roll = job?.data?.roll;
        await waitFor(() => M.ctx.queue.status().size === 0, 900, 1);
        const ticks = system.currentTick - t0, ms = Date.now() - ms0;
        const tps = ticks / Math.max(0.001, ms / 1000);
        const last = __captureTest.area()?.last;
        info("capture timing", { ticks, ms, tps: Math.round(tps * 10) / 10, captureMs: last?.ms, rays: last?.stats?.casts, hops: last?.stats?.hops, lightReads: last?.stats?.lightReads, queue: M.ctx.queue.status().stats.capture });
        check("TPS stayed ≥ 19 during the capture (system.currentTick against Date.now)", tps >= 19, { ticks, ms, tps });
        check("no ray threw (every ray stayed in ticking chunks; F23)", last?.stats?.throws === 0 && last?.outcome === "stored", last && { outcome: last.outcome, throws: last.stats?.throws, hopLimit: last.stats?.hopLimit });
        const cam = camAt(sim);
        check("the camera counts the frame (n 1, m 'p1') and keeps its id", cam?.film?.roll === roll && cam.film.n === 1 && cam.film.m === "p1", cam);
        const rec = readFrame(M.ctx.store, roll, 0);
        const dec = decodeStoreFrame(rec);
        check("the store holds frame 0 under the roll and it decodes (W1, 80×60)", dec.ok === true && dec.words.length === 4800, dec.ok === true ? "ok" : dec);
        if (dec.ok !== true) return;
        const h = dec.header, words = dec.words;
        check("the header: the photographer, plain 1×, the overworld, the eye, the weather, the version", h.by === sim.name && h.byId === sim.id && h.mode === "plain" &&
            h.zoom === 1 && h.dim === "minecraft:overworld" && Math.abs(h.eye[0] - 16.5) < 0.01 && h.eye[1] > Y + 1.4 && h.eye[1] < Y + 1.7 && typeof h.wx === "string" && h.av === M.VERSION,
            { by: h.by, mode: h.mode, dim: h.dim, eye: h.eye, wx: h.wx, biome: h.biome, reach: h.reach, av: h.av });
        const centre = words[30 * 80 + 40];
        const wool = blockColor("minecraft:white_wool");
        check("the centre pixel is the wool block (kind block, the wool's albedo)", kindOf(centre) === KIND_BLOCK && albedoOf(centre) === wool?.albedo, { kind: kindOf(centre), albedo: albedoOf(centre), wool: wool?.albedo });
        const count = (pred) => { let n = 0; for (const w of words) if (pred(w)) n++; return n; };
        const glass = count((w) => hasFlag(w, FLAG_GLASS)), water = count((w) => hasFlag(w, FLAG_WATER));
        const lava = count((w) => heatOf(w) === HEAT_HOT && hasFlag(w, FLAG_EMISSIVE) && kindOf(w) === KIND_BLOCK);
        const glow = count((w) => hasFlag(w, FLAG_EMISSIVE) && kindOf(w) === KIND_BLOCK);
        const sheepPx = count((w) => kindOf(w) === KIND_ENTITY);
        check("pixels seen through the glass carry the glass flag", glass > 0, glass);
        check("the pool's pixels carry the water flag", water > 0, water);
        check("the lava reads hot and emissive", lava > 0, lava);
        check("the glowstone (and lava) read emissive", glow > lava, { emissive: glow, lava });
        check("the sheep shows as entity pixels and is counted in the header's mobs", sheepPx > 0 && (h.mobs ?? []).some(([k, n]) => k === "entity.sheep.name" && n === 1), { sheepPx, mobs: h.mobs });
        check("the barrier is invisible: never counted in the header's blocks", !(h.top ?? []).some(([k]) => /barrier/.test(k)), h.top);
        check("the header's top list names the wall and the wool", (h.top ?? []).some(([k]) => /stone/.test(k)) && (h.top ?? []).some(([k]) => /wool/.test(k)), h.top);
        info("an unloaded edge: the shortest reach of a ray (96 = every chunk column within 96 blocks loaded; reach() stops 0.01 before an unloaded one)", h.reach);
        check("the public shutter sound played at the photographer's head (volume 0.7)", sounds.length === 1 && sounds[0].id === SHUTTER_SOUND && sounds[0].o?.volume === 0.7 &&
            Math.abs(sounds[0].loc.y - h.eye[1]) < 0.01, sounds);
        check("'Film loaded ∙ frames: 12' with its sound, then 'Click! Frames left: 11'", actionbarWith(from, sim.name, "filmcam.msg.film.loaded").length >= 1 &&
            captured(from, sim.name, "sound").some((c) => c.value === "crossbow.loading.end") && actionbarWith(from, sim.name, "filmcam.msg.shot.done").length >= 1,
            captured(from, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 80)));
        info("progress lines 'Exposing… N%' sent (held back while a message holds the actionbar)", actionbarWith(from, sim.name, "filmcam.msg.shot.exposing").length);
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
}, { nocheats: true });

// ── film loading ─────────────────────────────────────────────────────────────────
test("capture: film loading — no Film Roll → 'No film …' and nothing queued; the first shot takes one roll (a new roll id); a second shutter during the job → 'Camera busy'; creative loads without consuming", async () => {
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
        check("the first shot loads a roll: a new 8-character roll id, n 0, cap 12, one Film Roll used", /^[0-9a-z]{8}$/.test(cam?.film?.roll ?? "") && cam.film.n === 0 && cam.film.cap === 12 &&
            items().slot(sim, 5)?.amount === 1, { cam, rolls: items().slot(sim, 5)?.amount });
        const f2 = CAPTURE.calls.length;
        M.ENGINE.capture.shutter(sim, shot());
        check("a second shutter while the job runs → 'Camera busy, try again'", actionbarWith(f2, sim.name, "filmcam.msg.shot.busy").length === 1 && M.ctx.queue.status().size === 1);
        await settled(sim);
        check("the frame was committed", camAt(sim)?.film?.n === 1, camAt(sim));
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

// ── eject ────────────────────────────────────────────────────────────────────────
test("capture: eject — an unshot roll: Cancel keeps it, Eject gives the Film Roll back; a roll with frames: 'Unshot frames are lost: 9', Eject rewinds; during a job: 'Camera busy', no form, nothing lost", async () => {
    const rolls = [];
    scriptedStart();
    captureStart();
    try {
        const sim = await photographer("filmcam_eject", 10, 40, 0);
        proveCapture(sim);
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
        r = await drive(() => M.ENGINE.film.eject(sim), [confirmYes]);
        const body = r.shown[0]?.body;
        check("a roll with 3 frames: 'Eject the film? Unshot frames are lost: 9'", hasKey(body, "filmcam.msg.eject.body") && JSON.stringify(body).includes('"9"'), body);
        check("Eject rewinds: an Exposed Film naming the roll (fr 0…2), the camera empty", filmOf(sim)?.film?.roll === roll && JSON.stringify(filmOf(sim)?.film?.fr) === "[0,1,2]" && camAt(sim)?.film === null, filmOf(sim)?.film);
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

// ── the commit's compare-and-set ────────────────────────────────────────────────
test("capture: the commit — the camera on the cursor parks the job and commits when it is back; gone for 200 ticks → 'The frame was lost: the camera left your inventory'; a changed film → 'the film was changed', nothing written", async () => {
    const rolls = [];
    scriptedStart();
    try {
        const sim = await photographer("filmcam_commit", 16, 56, 180);
        proveChat(sim);
        camera(sim, { slot: 0 });
        filmRolls(sim, 3, 8);
        const inv = sim.getComponent("minecraft:inventory").container;
        M.ENGINE.capture.shutter(sim, shot());
        const roll = camAt(sim)?.film?.roll;
        rolls.push(roll);
        const held = inv.getItem(0);
        inv.setItem(0, undefined); // the camera leaves the inventory (the cursor, a chest)
        const parked = await waitFor(() => M.ctx.queue.status().parked === 1, 600, 1);
        check("the finished job parks while the camera is away (its frame stays reserved, the shutter locked)", !!parked && M.ctx.queue.reserved() === 1 && M.ctx.queue.isBusy(sim.id), M.ctx.queue.status());
        await sleep(30);
        inv.setItem(4, held); // back, in another slot
        await settled(sim);
        check("…and commits into the camera wherever it is now", items().readCam(items().slot(sim, 4))?.film?.n === 1 && typeof readFrame(M.ctx.store, roll, 0) === "string", items().readCam(items().slot(sim, 4)));
        // gone for good
        sim.selectedSlotIndex = 4;
        const from = 0;
        M.ENGINE.capture.shutter(sim, shot());
        const held2 = inv.getItem(4);
        inv.setItem(4, undefined);
        const t0 = system.currentTick;
        await waitFor(() => M.ctx.queue.status().size === 0, 900, 2);
        check("gone for 200 ticks → 'The frame was lost: the camera left your inventory'; nothing stored", system.currentTick - t0 >= 200 &&
            (!CHAT.ok || chatWith(from, sim.name, "filmcam.msg.shot.lost_camera").length === 1) && rollInfo(M.ctx.store, roll)?.frames.size === 1, { waited: system.currentTick - t0 });
        inv.setItem(4, held2);
        await sleep(11);
        // the film changes while the job runs (an eject and another roll)
        M.ENGINE.capture.shutter(sim, shot());
        const other = newRollId(M.ctx.store, Math.random);
        items().updateCam(items().slot(sim, 4), (c) => ({ ...c, film: { roll: other, n: 0, cap: 12, by: sim.name, byId: sim.id, m: "" } }));
        await settled(sim);
        check("a changed film → 'The frame was lost: the film was changed', nothing written for either roll", (!CHAT.ok || chatWith(from, sim.name, "filmcam.msg.shot.lost_film").length === 1) &&
            rollInfo(M.ctx.store, roll)?.frames.size === 1 && !rollInfo(M.ctx.store, other) && items().readCam(items().slot(sim, 4))?.film?.n === 0);
    } finally {
        scriptedEnd();
        dropRolls(...rolls);
    }
});

test("capture: copies — two cameras naming one roll allocate i = max(n, roll.next): the copy's frame takes the next index and its codes mark the skipped one '--'", async () => {
    let roll;
    try {
        const sim = await photographer("filmcam_copy", 22, 56, 180);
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
    } finally {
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
    let drop;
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
        // item entities near a player (every 200 ticks)
        const c = exposedFilm(sim, { frames: 1, slot: 5 });
        rolls.push(c.roll);
        const stack = sim.getComponent("minecraft:inventory").container.getItem(5);
        sim.getComponent("minecraft:inventory").container.setItem(5, undefined);
        Object.assign(rollInfo(M.ctx.store, c.roll), { hold: "", holdName: "", seen: 5 });
        drop = dim.spawnItem(stack, { x: 12.5, y: Y + 0.2, z: 56.5 }); // 6 blocks away: never picked up
        const seenC = await waitFor(() => rollInfo(M.ctx.store, c.roll)?.seen > 5, 220, 4);
        check("an item entity near a player is seen within 200 ticks (hold '')", !!seenC && rollInfo(M.ctx.store, c.roll)?.hold === "", rollInfo(M.ctx.store, c.roll));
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
        try { dim.setBlockType(chestPos, "minecraft:air"); } catch { /* */ }
        for (const e of dim.getEntities({ type: "minecraft:item", location: { x: 14, y: Y, z: 58 }, maxDistance: 12 })) try { e.remove(); } catch { /* */ }
        dropRolls(...rolls);
    }
});

// ── weather ─────────────────────────────────────────────────────────────────────
test("capture: the weather — a weather change is kept in the world DP filmcam:wx (the frame header's wx)", async () => {
    try {
        cmd("weather rain");
        const rain = await waitFor(() => M.ctx.kv.get(WX_PROPERTY) === "rain", 40, 2);
        check("weather rain → filmcam:wx 'rain'", !!rain, M.ctx.kv.get(WX_PROPERTY));
        cmd("weather thunder");
        const thunder = await waitFor(() => M.ctx.kv.get(WX_PROPERTY) === "thunder", 40, 2);
        check("weather thunder → 'thunder'", !!thunder, M.ctx.kv.get(WX_PROPERTY));
    } finally {
        cmd("weather clear");
        await waitFor(() => M.ctx.kv.get(WX_PROPERTY) === "clear", 40, 2);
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
