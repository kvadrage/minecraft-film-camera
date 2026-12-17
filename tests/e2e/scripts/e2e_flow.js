// E2E tests of the v0.2 FLOW — the four v0.2 areas together at the real capture size (160×120), through the REAL
// shutter: a simulated player raises the camera with a real press (itemUse → the press router → ENGINE.viewfinder.raise)
// and shoots with real presses (the Shoot button's itemUse, or a block tap, while raised → the press router → the
// viewfinder's reducer → ENGINE.capture.shutter), exactly the path of a player. Each area's own file tests its part
// (e2e_capture.js calls ENGINE.capture.shutter directly; the viewer's and the darkroom's store fixtures are 80×60).
// Every test name starts with "flow: " (filters: run-filter.sh "flow:", E2E_FILTER="flow:"); everything is built in
// ZONES.darkroom (area C's zone: x 32..63, z 32..63) and removed again.
//
// The stage: the photographers stand at z 35 looking south (+z) at a stone wall 13 blocks away that is wider than the
// 4:3 frame and 4 blocks tall — so every ray below the horizon ends on the wall or the grass floor inside the ticking
// area (a hit in a non-ticking chunk would throw, F23), and the upper third of the frame is open sky. In front of the
// wall: wool, glass, glowstone, a log, a pond, four thin plants and three grown mobs (the v0.2 capture rules: see-through
// plants, mob models, adaptive sampling). Darkroom Tables and Photo Frames are placed 2 blocks in front of a player only
// while a step needs them (they would be in the next photo).
//
// What these prove: the main story (shoot → [View frames] while frames expose → the table with the camera in hand →
// the snapshot viewer → a Photo Frame → the roll's last frames → the rewind → negatives → the table with the film → an
// empty store); the awkward moments (the table while frames expose, the eject and the last frame's rewind while frames
// expose, a photographer who leaves and comes back, a camera handed over, two photographers at once, a v0.1 roll shot
// on in v0.2, a restart with a partly developed film); the shot gap; and the numbers of the notes (info lines: capture,
// R1 decode, develop job, negatives page, a shot under another player's thermal view) — measured on an emulated BDS,
// never on the iPad.
import { world, system, Direction, GameMode, BlockPermutation } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, cmd, Y, FLOOR_Y, ZONES, spawnSim, input, scriptedStart, scriptedEnd, drive, press, confirmYes,
    hasKey, findKey, captureStart, captureEnd, proveCapture, captured, actionbarWith, CAPTURE, proveChat, chatWith, chats, CHAT, persist,
    forms as recordedForms,
} from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, give, exposedFilm } from "./e2e_fixtures.js";
import { __captureTest } from "./engine/capture_engine.js";
import { SHUTTER_SOUND, WINDER_SOUND } from "./engine/capture_area.js";
import { CAPTURE_W, CAPTURE_H } from "./engine/capture_world.js";
import { getViewer } from "./engine/viewer_engine.js";
import { __vf } from "./engine/vf_engine.js";
import { decodeStoreFrame, decodeSnapshot, utf8Bytes, SNAPSHOT_IDS, storeRecordParts } from "./core/codec.js";
import { readFrame, rollInfo, deleteRoll } from "./core/film_store.js";
import { develop } from "./core/develop.js";
import { tcText, parsePicture } from "./core/glyphs.js";
import { PICTURE_MARKERS } from "./core/ui_codes.js";
import { FRAME_BLOCK, frameKey as photoFrameKey, readRecord } from "./core/frames.js";
import { CAM_DP, ITEM_CAMERA, ITEM_EXPOSED, ITEM_FILM } from "./core/item_data.js";
import { kindOf, KIND_BLOCK, KIND_ENTITY, KIND_SKY } from "./core/pixel.js";
import { SHOT_GAP_TICKS, DEBOUNCE_TICKS } from "./core/press.js";
import { JOB_WATCHDOG_TICKS, JOB_MAX_TICKS, PLAYER_CAPTURES_MAX } from "./core/queue.js";
import { defaults } from "./core/settings.js";

const Z = ZONES.darkroom;
const FLOOR = FLOOR_Y;
const TABLE = "filmcam:darkroom_table";
const DIM = "minecraft:overworld";
/** The stage (see the header): two photographers 4 blocks apart, the wall 13 blocks south of them. */
const S = Object.freeze({ ax: Z.x0 + 14, bx: Z.x0 + 18, z: Z.z0 + 3, wallZ: Z.z0 + 16 });
/** Between two presses of one player: past the press debounce (10 quiet ticks) and the shot gap (12). */
const PRESS_GAP = SHOT_GAP_TICKS + 1;
const K = {
    menuTitle: "filmcam.msg.menu.title", menuExposing: "filmcam.msg.menu.exposing", menuFilm: "filmcam.msg.menu.film", menuFrames: "filmcam.vf.menu_frames",
    menuEject: "filmcam.msg.menu.btn.eject", ejectYes: "filmcam.msg.eject.yes",
    done: "filmcam.msg.shot.done", busy: "filmcam.msg.shot.busy", loaded: "filmcam.msg.film.loaded", finished: "filmcam.msg.film.finished",
    ejectedShot: "filmcam.film.ejected_shot",
    next: "filmcam.msg.viewer.btn.next", prev: "filmcam.msg.viewer.btn.prev", details: "filmcam.msg.viewer.btn.details", take: "filmcam.msg.viewer.btn.take",
    picture: "filmcam.msg.menu.btn.picture", again: "filmcam.viewer.again", exposing: "filmcam.viewer.exposing", developed: "filmcam.viewer.developed",
    viewerTitle: "filmcam.viewer.title", snapshot: "Snapshot",
    table: "DarkroomTable", camFilm: "filmcam.dark.cam_film", film: "filmcam.msg.dark.film", develop: "filmcam.msg.dark.btn.develop",
    processFrames: "filmcam.dark.process_frames", wait: "filmcam.dark.wait", nothing: "filmcam.dark.nothing", developing: "filmcam.msg.dark.developing",
    darkDone: "filmcam.msg.dark.done", changed: "filmcam.msg.dark.changed", blank: "filmcam.msg.dark.blank",
};

// ── small helpers ──────────────────────────────────────────────────────────────
const items = () => M.ctx.items;
const inv = (sim) => sim.getComponent("minecraft:inventory").container;
const camAt = (sim, slot = 0) => items().readCam(items().slot(sim, slot));
const isUp = (sim) => M.ENGINE.viewfinder.isRaised(sim);
const jobsOf = (sim) => M.ctx.queue.jobsOf(sim.id);
const capturesOf = (roll) => M.ctx.queue.jobs().filter((j) => j.kind === "capture" && j.data?.roll === roll);
const queueEmpty = (timeout = 1500) => waitFor(() => M.ctx.queue.status().size === 0, timeout, 1);
const area = () => __captureTest.area();
const argsOf = (node) => (node?.with?.rawtext ?? []).map((x) => x.text ?? x.translate);
const buttonKeys = (f) => (f?.buttons ?? []).map((b) => b.text?.translate);
const shownTo = (r, sim) => r.shown.filter((x) => x.player === sim.name);
const fill = (x0, y0, z0, x1, y1, z1, id) => cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${id}`);
const r1 = (v) => Math.round(v * 10) / 10;
/** World property keys that name a roll: its record, its frames and their parts. */
const storeKeysOf = (roll) => M.ctx.kv.ids().filter((k) => k.includes(roll));
/** The caption node of a viewer title (inside the picture marker's rawtext, or the title itself). */
const captionOf = (title) => (title?.rawtext ? title.rawtext[title.rawtext.length - 1] : title);
/** A picture page drawn under the 160-wide marker (the RP's 0.12 label pair), then '§r'. */
const is160 = (f) => f?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[160]}§r`;
/** The inventory: typeId → total amount. */
function counts(sim) {
    const c = inv(sim);
    const out = {};
    for (let i = 0; i < c.size; i++) {
        const it = c.getItem(i);
        if (it) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
    }
    return out;
}
/** The snapshot items of the inventory with their properties. */
function snapshotsOf(sim) {
    const c = inv(sim);
    const out = [];
    for (let i = 0; i < c.size; i++) {
        const s = c.getSlot(i);
        if (!s.hasItem() || !s.typeId.startsWith("filmcam:snapshot_")) continue;
        out.push({ slot: i, typeId: s.typeId, snap: s.getDynamicProperty("filmcam:snap"), pic: s.getDynamicProperty("filmcam:pic") });
    }
    return out;
}
const slotOf = (sim, typeId) => items().findIndex(sim, typeId);
/** A stored frame, decoded, with what the tests check of its record. */
function stored(roll, i) {
    const raw = readFrame(M.ctx.store, roll, i);
    if (typeof raw !== "string") return null;
    const dec = decodeStoreFrame(raw);
    let px = "";
    try { px = String(JSON.parse(raw).px ?? "").slice(0, 3); } catch { /* a multi-part record is one JSON once joined */ }
    return { raw, ok: dec.ok === true, header: dec.ok ? dec.header : undefined, words: dec.ok ? dec.words : undefined, reason: dec.ok ? undefined : dec.reason, px, bytes: utf8Bytes(raw), parts: storeRecordParts(raw).length };
}
/** A frame's store record is a v0.2 one of the capture size: R1, w 160 h 120, the photographer's. */
const isV2Frame = (f, name) => !!f && f.ok && f.px === "R1:" && f.header.w === 160 && f.header.h === 120 && f.words.length === 160 * 120 && (name === undefined || f.header.by === name);
/** The development of a stored frame (what a snapshot of it must hold), computed while the record exists. */
function developed(roll, i, process) {
    const f = stored(roll, i);
    return f && f.ok ? develop(f.words, f.header, process) : null;
}
/** The fine body of a stored frame's negative. */
function negativeBody(roll, i) {
    const f = stored(roll, i);
    return f && f.ok ? tcText(develop(f.words, f.header, "negative"), f.header.w, f.header.h) : "no record";
}
const sameCodes = (a, b) => !!a && !!b && a.length === b.length && a.every((v, k) => v === b[k]);
/** A snapshot item decoded and compared with the development it must hold. */
function snapshotCheck(s, want) {
    const d = decodeSnapshot(s.snap, s.pic);
    const fr = d.ok ? d.snap.fr : -1;
    const exp = want.get(fr);
    return {
        fr, ok: d.ok === true && d.format === "P2" && d.snap.h.w === 160 && d.snap.h.h === 120 && sameCodes(d.codes, exp) && SNAPSHOT_IDS[d.snap.p] === s.typeId &&
            utf8Bytes(s.snap) + utf8Bytes(s.pic) <= 12000,
        detail: d.ok ? { fr, format: d.format, w: d.snap.h.w, h: d.snap.h.h, bytes: utf8Bytes(s.snap) + utf8Bytes(s.pic), same: sameCodes(d.codes, exp) } : d,
    };
}

// ── the stage ──────────────────────────────────────────────────────────────────
/** @type {any[]} */
let mobs = [];
function buildStage() {
    clearStage();
    fill(Z.x0 + 2, Y, S.wallZ, Z.x1 - 1, Y + 3, S.wallZ, "stone");
    fill(S.ax, Y, S.wallZ - 4, S.ax + 1, Y + 1, S.wallZ - 4, "white_wool");
    fill(S.ax - 6, Y, S.wallZ - 5, S.ax - 5, Y + 2, S.wallZ - 5, "glass");
    cmd(`setblock ${S.bx + 2} ${Y} ${S.wallZ - 3} glowstone`);
    fill(S.bx + 4, Y, S.wallZ - 4, S.bx + 4, Y + 2, S.wallZ - 4, "oak_log");
    fill(S.ax + 1, FLOOR, S.z + 6, S.ax + 3, FLOOR, S.z + 7, "water");
    cmd(`setblock ${S.ax - 3} ${Y} ${S.z + 5} short_grass`);
    cmd(`setblock ${S.ax - 2} ${Y} ${S.z + 7} poppy`);
    cmd(`setblock ${S.bx + 3} ${Y} ${S.z + 5} dandelion`);
    cmd(`setblock ${S.bx + 1} ${Y} ${S.z + 9} fern`);
    for (const [type, x, z] of [["minecraft:sheep", S.ax - 2.5, S.wallZ - 2.5], ["minecraft:cow", S.bx + 0.5, S.wallZ - 2.5], ["minecraft:chicken", S.ax + 3.5, S.z + 9.5]]) {
        try {
            const e = dim.spawnEntity(type, { x, y: Y, z });
            // a baby (5 % of spawns) is half the size: grown up, so the scene is the same in every run
            try { e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* not ageable */ }
            e.addEffect("slowness", 20000, { amplifier: 255, showParticles: false });
            mobs.push(e);
        } catch (e) {
            info("stage: a mob did not spawn", `${type}: ${e}`);
        }
    }
}
function clearStage() {
    for (const e of mobs) try { e.remove(); } catch { /* gone */ }
    mobs = [];
    fill(Z.x0, Y, Z.z0, Z.x1, Y + 4, Z.z1, "air");
    fill(S.ax + 1, FLOOR, S.z + 6, S.ax + 3, FLOOR, S.z + 7, "grass_block");
    try {
        for (const e of dim.getEntities({ type: "minecraft:item", location: { x: (Z.x0 + Z.x1) / 2, y: Y, z: (Z.z0 + Z.z1) / 2 }, maxDistance: 28 })) e.remove();
    } catch { /* none */ }
}
/** A Darkroom Table 2 blocks in front of a player standing at (x, S.z); tap its north face with the item in `slot`. */
function placeTable(x) {
    const pos = { x, y: Y, z: S.z + 2 };
    dim.setBlockType(pos, TABLE);
    return pos;
}
const removeBlock = (pos) => { try { dim.setBlockType(pos, "minecraft:air"); } catch { /* */ } };
const tapTable = (sim, slot, pos) => sim.useItemInSlotOnBlock(slot, pos, Direction.North, { x: 0.5, y: 0.5, z: 0 });

// ── the real shutter ───────────────────────────────────────────────────────────
/** A simulated player that stood still long enough for the location ring (spec §2: 8 ticks of history). */
async function photographer(name, x, mode = GameMode.Survival) {
    const sim = spawnSim(name, x, S.z, 0, mode);
    try { M.ctx.prefs.set(sim, "tier", undefined); } catch { /* a fresh sim has none */ }
    await sleep(14);
    return sim;
}
/** A real press with the lowered camera in slot 0: the raise; then past the shutter guard (10 ticks) and the debounce. */
async function raise(sim) {
    sim.useItemInSlot(0);
    const up = !!(await waitFor(() => isUp(sim), 12, 1));
    if (up) await sleep(DEBOUNCE_TICKS + 2);
    return up;
}
/** Jump lowers the camera (the input seam: a simulated player has no buttons). */
async function lower(sim) {
    input.jump(sim);
    await sleep(2);
    return !isUp(sim);
}
/**
 * The Shoot button (a real itemUse with the raised camera in slot 0). Returns the frame index the camera reserved for
 * it, or -1 when no frame was taken ('Camera busy', the shot gap …) — read 2 ticks later, which belong to the caller's
 * pace.
 */
async function shoot(sim) {
    const before = camAt(sim)?.film;
    sim.useItemInSlot(0);
    await sleep(2);
    const f = camAt(sim)?.film;
    if (!f) return -1;
    return !before || f.roll !== before.roll || f.n === before.n + 1 ? f.n - 1 : -1;
}
/** n frames in a row, one press per PRESS_GAP ticks; a refused press ('Camera busy' past three pending) is repeated. */
async function shootN(sim, n, o = {}) {
    const taken = [];
    let busy = 0;
    for (let guard = 0; taken.length < n && guard < n + 60; guard++) {
        const i = await shoot(sim);
        if (i >= 0) {
            taken.push(i);
            if (o.onShot) o.onShot(i, taken.length);
        } else busy++;
        await sleep(PRESS_GAP - 2);
    }
    return { taken, busy };
}
/** Hold a capture job where it is (the E2E seam of engine/capture_area.js: nothing in play holds a capture). */
const hold = (job, ticks = 300) => { job.data.holdUntil = system.currentTick + ticks; };
const release = (...jobs) => { for (const j of jobs) if (j?.data) j.data.holdUntil = 0; };

/**
 * A sampler of the server while captures run: one entry per tick (wall clock, the queue's last slice), and every
 * finished capture (engine/capture_area.js last) with its job's script time (the queue adds a job's slices to its
 * stats at the release: the growth of stats.capture.ms at that tick is that job's).
 */
function startSampler() {
    const ticks = [];
    const captures = [];
    const q0 = M.ctx.queue.status().stats;
    let lastEnd = area()?.last?.endTick ?? -1;
    let lastRoll = area()?.last?.roll, lastI = area()?.last?.i;
    let prevMs = q0.capture.ms;
    const t0 = system.currentTick, ms0 = Date.now();
    const id = system.runInterval(() => {
        const st = M.ctx.queue.status();
        ticks.push({ tick: system.currentTick, ms: Date.now(), sliceMs: st.active ? st.lastTickMs : 0, size: st.size, rayMs: st.captureRayMs });
        const l = area()?.last;
        if (l && (l.endTick !== lastEnd || l.roll !== lastRoll || l.i !== lastI)) {
            lastEnd = l.endTick; lastRoll = l.roll; lastI = l.i;
            captures.push({
                roll: l.roll, i: l.i, outcome: l.outcome, jobTicks: l.ticks, shutterToStored: l.endTick - l.shutterTick, wallMs: l.ms,
                scriptMs: r1(st.stats.capture.ms - prevMs), rays: l.stats?.casts, copied: l.stats?.copied, throws: l.stats?.throws,
            });
            prevMs = st.stats.capture.ms;
        }
    }, 1);
    return {
        captures,
        stop() {
            system.clearRun(id);
            const n = system.currentTick - t0, ms = Date.now() - ms0;
            let maxTickMs = 0;
            for (let k = 1; k < ticks.length; k++) maxTickMs = Math.max(maxTickMs, ticks[k].ms - ticks[k - 1].ms);
            const q1 = M.ctx.queue.status().stats;
            return {
                ticks: n, wallMs: ms, tps: r1(n / Math.max(0.001, ms / 1000)), maxTickMs, maxSliceMs: r1(Math.max(0, ...ticks.map((t) => t.sliceMs))),
                captureJobs: q1.capture.jobs - q0.capture.jobs, captureMs: r1(q1.capture.ms - q0.capture.ms),
                developJobs: q1.develop.jobs - q0.develop.jobs, developMs: r1(q1.develop.ms - q0.develop.ms),
            };
        },
    };
}
/** Time fn (ms): best and mean of n runs, one run per tick. */
async function timeIt(fn, n = 5) {
    let best = Infinity, sum = 0;
    for (let k = 0; k < n; k++) {
        await sleep(1);
        const t0 = Date.now();
        fn();
        const ms = Date.now() - t0;
        best = Math.min(best, ms);
        sum += ms;
    }
    return { best, mean: r1(sum / n) };
}

// ── the main story ─────────────────────────────────────────────────────────────
test("flow: the main story at 160×120 through the real shutter — three quick frames (all accepted, R1 records w 160 h 120, in order) → the camera menu's [View frames] while two still expose ('Being exposed…', [Look again], the stored one's negative under the 160-wide marker) → the Darkroom Table with the camera in hand (three P2 160×120 snapshots = develop() of the stored frames, the film stays, dev marks) → the snapshot viewer → a Photo Frame → the roll's last nine frames → the rewind (an Exposed Film carrying the dev marks) → its negatives ('Developed' for those) → the table with the film (the rest) → the film gone, nothing left in the store", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    const framePos = { x: S.ax, y: Y, z: S.z + 2 }, wallPos = { x: S.ax, y: Y, z: S.z + 3 };
    const fkey = photoFrameKey({ dim: DIM, ...framePos });
    let roll;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_kid", S.ax);
        check("the harness observes the photographer's actionbar, sounds and chat", proveCapture(sim) && proveChat(sim), CAPTURE.calls.slice(-3));
        camera(sim, { slot: 0, fresh: true }); // a /give camera: no data yet
        filmRolls(sim, 1, 1);
        give(sim, "minecraft:red_dye", 4, 2);
        give(sim, "minecraft:yellow_dye", 4, 3);
        give(sim, "minecraft:blue_dye", 4, 4);
        await sleep(2);
        check(`the capture size is ${CAPTURE_W}×${CAPTURE_H} (CAPTURE_SIZE 160×120 with the merged codec)`, CAPTURE_W === 160 && CAPTURE_H === 120);

        // ── 1. raise, three quick frames ──
        check("a real press raises the camera", await raise(sim), M.ctx.sessionOf(sim.id)?.vf);
        const from = CAPTURE.calls.length;
        const pressTicks = [];
        const shot = await shootN(sim, 3, {
            onShot(i, k) {
                pressTicks.push(system.currentTick);
                // the second frame's job is held (the E2E seam): frame 1 gets stored, frames 2 and 3 stay in the queue
                if (k === 2) hold(jobsOf(sim).find((j) => j.data?.i === 1), 400);
            },
        });
        const cam3 = camAt(sim);
        roll = cam3?.film?.roll;
        check("three presses, 13 ticks apart, are three frames: every one accepted, none refused", JSON.stringify(shot.taken) === "[0,1,2]" && shot.busy === 0, shot);
        check("the camera counted them at the shutter: n 3, codes p1p1p1, a camera id drawn", cam3?.film?.n === 3 && cam3.film.m === "p1p1p1" && !!cam3.id, cam3);
        const clicks = actionbarWith(from, sim.name, K.done).map((c) => argsOf(findKey(c.value, K.done))[0]);
        check("'Film loaded ∙ frames: 12' for the first, 'Click! Frames left: 10' and 9 for the others", actionbarWith(from, sim.name, K.loaded).length >= 1 && clicks.includes("10") && clicks.includes("9") && !clicks.includes("11"), clicks);
        const snd = captured(from, sim.name, "sound");
        check("three shutter sounds and three winders (the roll is not full)", snd.filter((c) => c.value === SHUTTER_SOUND).length === 3, snd.map((c) => c.value));
        await sleep(12);
        check("…the winder after each", captured(from, sim.name, "sound").filter((c) => c.value === WINDER_SOUND).length === 3, captured(from, sim.name, "sound").map((c) => c.value));
        check("no 'Camera busy' on the way", actionbarWith(from, sim.name, K.busy).length === 0);
        check("Jump lowers the camera", await lower(sim));
        const f0 = await waitFor(() => stored(roll, 0), 600, 2);
        check("frame 1 is stored while frames 2 and 3 are still in the queue: an R1 record, w 160 h 120, the photographer's, one world property", isV2Frame(f0, sim.name) && f0.parts === 1 &&
            capturesOf(roll).length === 2 && !stored(roll, 1) && !stored(roll, 2), f0 && { px: f0.px, w: f0.header?.w, h: f0.header?.h, bytes: f0.bytes, parts: f0.parts, pending: capturesOf(roll).map((j) => j.data.i) });
        const kinds = { sky: 0, block: 0, entity: 0 };
        if (f0?.ok) for (const w of f0.words) { const k = kindOf(w); if (k === KIND_SKY) kinds.sky++; else if (k === KIND_BLOCK) kinds.block++; else if (k === KIND_ENTITY) kinds.entity++; }
        check("the picture has sky above the wall, blocks, and the mobs (entity pixels; the header counts them)", kinds.sky > 1000 && kinds.block > 5000 && kinds.entity > 0 && (f0?.header?.mobs ?? []).length >= 2,
            { kinds, mobs: f0?.header?.mobs, top: (f0?.header?.top ?? []).slice(0, 4) });
        info("the first frame of the story", { bytes: f0?.bytes, parts: f0?.parts, kinds, mobs: f0?.header?.mobs, reach: f0?.header?.reach, captureMs: f0?.header?.ms, last: area()?.last && { ticks: area().last.ticks, rays: area().last.stats?.casts, copied: area().last.stats?.copied, throws: area().last.stats?.throws } });

        // ── 2. the camera menu's [View frames] while two frames still expose ──
        input.sneaking(sim, true);
        await sleep(PRESS_GAP);
        const rv = await drive(async () => { sim.useItemInSlot(0); }, [press(K.menuFrames), press(K.next), press(K.again), press(K.next)], 30);
        input.sneaking(sim, false);
        const v = shownTo(rv, sim);
        check("Sneak + Aim: the camera menu says 'Exposing… wait for the frame', offers [View frames] first and no [Eject film]", hasKey(v[0]?.title, K.menuTitle) && hasKey(v[0]?.body, K.menuExposing) &&
            buttonKeys(v[0])[0] === K.menuFrames && !buttonKeys(v[0]).includes(K.menuEject), { body: v[0]?.body, buttons: buttonKeys(v[0]) });
        check("[View frames] → frame 1: its negative, drawn under the 160-wide picture marker ('Frame 1/12 ∙ 1×')", is160(v[1]) && JSON.stringify(argsOf(captionOf(v[1]?.title))) === '["1","12","1×"]' &&
            v[1]?.body === negativeBody(roll, 0), { title: v[1]?.title, picture: parsePicture(typeof v[1]?.body === "string" ? v[1].body : "") && { ...parsePicture(v[1].body), values: undefined } });
        const pp = parsePicture(typeof v[1]?.body === "string" ? v[1].body : "");
        check("…120 lines of 160 true-colour glyphs and nothing else", pp?.page === "tc" && pp.w === 160 && pp.lines === 120, pp && { page: pp.page, w: pp.w, lines: pp.lines });
        check("[Next] → frame 2: 'Being exposed…' with [Next] [Previous] [Look again] [Picture: …]", hasKey(v[2]?.body, K.exposing) && JSON.stringify(buttonKeys(v[2])) === JSON.stringify([K.next, K.prev, K.again, K.picture]),
            { body: v[2]?.body, buttons: buttonKeys(v[2]) });
        check("[Look again] while it still exposes: the same page again", hasKey(v[3]?.body, K.exposing) && JSON.stringify(argsOf(captionOf(v[3]?.title))) === JSON.stringify(argsOf(captionOf(v[2]?.title))), v[3]?.title);
        check("[Next] → frame 3: 'Being exposed…' too", hasKey(v[4]?.body, K.exposing) && rv.left === 0 && rv.errors.length === 0, { body: v[4]?.body, left: rv.left, errors: rv.errors });

        // ── 3. the frames finish: [Look again] turns into the negative ──
        // the viewer open at frame 2 ('Being exposed…'); its answer (async: the form stays open meanwhile) releases the
        // held job, waits for the queue to empty and then presses [Look again]
        const n0 = recordedForms.length;
        await drive(async () => { getViewer().openCameraFramesOf(sim, { camId: cam3.id, roll, slot: 0, index: 1 }); }, [async (rec) => {
            release(...jobsOf(sim));
            await queueEmpty(800);
            await sleep(3);
            return press(K.again)(rec);
        }], 5);
        const mine = () => recordedForms.slice(n0).filter((x) => x.player === sim.name);
        await waitFor(() => mine().length >= 2, 1000, 2);
        await sleep(5);
        const late = mine();
        const f1 = stored(roll, 1), f2 = stored(roll, 2);
        check("all three frames are stored in order: R1 records, w 160 h 120, indices 0 1 2, the roll's next 3", isV2Frame(f1, sim.name) && isV2Frame(f2, sim.name) &&
            JSON.stringify([...(rollInfo(M.ctx.store, roll)?.frames ?? [])].sort()) === "[0,1,2]" && rollInfo(M.ctx.store, roll)?.next === 3, rollInfo(M.ctx.store, roll) && { frames: [...rollInfo(M.ctx.store, roll).frames], next: rollInfo(M.ctx.store, roll).next });
        check("each header carries its own shutter tick (the pose of its press, 13 ticks apart), in order", !!f0 && !!f1 && !!f2 && f0.header.tick < f1.header.tick && f1.header.tick < f2.header.tick &&
            f2.header.tick - f1.header.tick === PRESS_GAP, { header: [f0?.header?.tick, f1?.header?.tick, f2?.header?.tick], presses: pressTicks });
        info("the three records", [f0, f1, f2].map((f) => f && { bytes: f.bytes, parts: f.parts, ms: f.header?.ms }));
        check("[Look again] once the frame is stored: 'Being exposed…' turned into its negative under the 160-wide marker", late.length >= 2 && hasKey(late[0]?.body, K.exposing) && is160(late[1]) &&
            late[1].body === negativeBody(roll, 1) && M.ctx.queue.status().size === 0, { pages: late.length, second: late[1]?.title, queue: M.ctx.queue.status().size });

        // ── 4. the Darkroom Table with the camera in hand ──
        const want = new Map([0, 1, 2].map((i) => [i, developed(roll, i, "color")]));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const chat0 = chats.length, bar0 = CAPTURE.calls.length;
        const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
        const d1 = shownTo(rt, sim)[0];
        const first = d1?.body?.rawtext?.[0];
        check("a tap with the camera: D1 'Film in the camera ∙ frames: 3 ∙ <name>', 'Full color — frames: 3', [Develop snapshots: 3]", first?.translate === K.camFilm && JSON.stringify(argsOf(first)) === JSON.stringify(["3", sim.name]) &&
            JSON.stringify(argsOf(findKey(d1?.body, K.processFrames))) === JSON.stringify(["filmcam.process.color", "3"]) && argsOf(d1?.buttons?.[0]?.text)[0] === "3" && rt.left === 0, { first, buttons: buttonKeys(d1) });
        const dev = startSampler();
        await queueEmpty(1200);
        await sleep(12);
        info("developing three 160×120 frames in the camera (emulated BDS)", dev.stop());
        const snaps = snapshotsOf(sim);
        const res = snaps.map((s) => snapshotCheck(s, want));
        check("three snapshots: P2, 160×120, ≤ 12,000 bytes, each exactly develop() of its stored frame", snaps.length === 3 && res.every((x) => x.ok) && JSON.stringify(res.map((x) => x.fr).sort()) === "[0,1,2]", res.map((x) => x.detail));
        const camDev = camAt(sim);
        check("the film stays in the camera: n 3 (the next frame is 4), dev [0,1,2], the codes kept", camDev?.film?.roll === roll && camDev.film.n === 3 && JSON.stringify(camDev.film.dev) === "[0,1,2]" && camDev.film.m === "p1p1p1", camDev?.film);
        const rollAfter = rollInfo(M.ctx.store, roll);
        check("the developed records are deleted (every part), the roll record stays for the frames to come (next 3)", !!rollAfter && rollAfter.frames.size === 0 && rollAfter.next === 3 &&
            storeKeysOf(roll).length === 1, storeKeysOf(roll));
        check("one colour portion consumed (three frames)", counts(sim)["minecraft:red_dye"] === 3 && counts(sim)["minecraft:yellow_dye"] === 3 && counts(sim)["minecraft:blue_dye"] === 3, counts(sim));
        check("'Snapshots developed: 3' in chat and as the last actionbar line", CHAT.ok && chatWith(chat0, sim.name, K.darkDone).length === 1 && actionbarWith(bar0, sim.name, K.darkDone).length >= 1);
        removeBlock(tablePos);

        // ── 5. the snapshot viewer ──
        const s0 = snaps.find((s) => decodeSnapshot(s.snap, s.pic).snap?.fr === 0) ?? snaps[0];
        const codes0 = want.get(0);
        sim.selectedSlotIndex = s0.slot;
        await sleep(PRESS_GAP);
        const rs = await drive(async () => { sim.useItemInSlot(s0.slot); }, [press(K.details)], 30);
        const sv = shownTo(rs, sim);
        check("Look with the snapshot: titled 'Snapshot' under the 160-wide marker, the body = its 120 rows of 160 true-colour glyphs", is160(sv[0]) && captionOf(sv[0]?.title)?.translate === K.snapshot &&
            sv[0]?.body === tcText(codes0, 160, 120), { title: sv[0]?.title, picture: parsePicture(typeof sv[0]?.body === "string" ? sv[0].body : "") && { ...parsePicture(sv[0].body), values: undefined } });
        check("[Details]: the caption card (who, where, 'Full color ∙ Plain view ∙ 1×')", hasKey(sv[1]?.body, "filmcam.msg.caption.by") && hasKey(sv[1]?.body, "filmcam.process.color") && hasKey(sv[1]?.body, "filmcam.mode.plain"), sv[1]?.body);

        // ── 6. a Photo Frame ──
        dim.setBlockType(wallPos, "minecraft:stone");
        dim.getBlock(framePos)?.setPermutation(BlockPermutation.resolve(FRAME_BLOCK, { "minecraft:block_face": "north", "filmcam:pic": 0 }));
        await sleep(PRESS_GAP);
        sim.useItemInSlotOnBlock(s0.slot, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 });
        await waitFor(() => M.ctx.frames.index.has(fkey), 30, 1);
        const rawRec = M.ctx.kv.get(fkey);
        const rec = readRecord(rawRec);
        check("the snapshot hangs in the Photo Frame: a record with its picture (≤ 12,288 bytes), the item left the inventory", !!rec && rec.pic === s0.pic && utf8Bytes(String(rawRec)) <= 12288 &&
            snapshotsOf(sim).length === 2, { bytes: typeof rawRec === "string" ? utf8Bytes(rawRec) : rawRec, snaps: snapshotsOf(sim).length });
        sim.selectedSlotIndex = 2; // a dye: 'anything else' opens the frame
        await sleep(PRESS_GAP);
        const rf = await drive(async () => { sim.useItemInSlotOnBlock(2, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 }); }, [press(K.take)], 30);
        const fv = shownTo(rf, sim)[0];
        check("a tap on the full frame opens it: the same picture under the 160-wide marker, [Take the snapshot] first", is160(fv) && fv.body === tcText(codes0, 160, 120) && buttonKeys(fv)[0] === K.take, { title: fv?.title, buttons: buttonKeys(fv) });
        await sleep(5);
        const back = snapshotsOf(sim).find((s) => s.pic === s0.pic && s.snap === s0.snap);
        check("[Take the snapshot]: the same item is back in the inventory, the record gone", !!back && snapshotsOf(sim).length === 3 && !M.ctx.frames.index.has(fkey), { snaps: snapshotsOf(sim).length });
        removeBlock(framePos);
        removeBlock(wallPos);
        await sleep(3);

        // ── 7. more shots on the same roll until it is full; the rewind waits for its last frames ──
        sim.selectedSlotIndex = 0;
        await sleep(PRESS_GAP);
        check("the camera raises again", await raise(sim));
        const from2 = CAPTURE.calls.length, chat2 = chats.length;
        const fillS = startSampler();
        let exposedAtLast = "?";
        const more = await shootN(sim, 9, { onShot(i) { if (i === 11) exposedAtLast = `${slotOf(sim, ITEM_EXPOSED)}/${capturesOf(roll).length}`; } });
        check("nine more frames: indices 3 … 11 in order (a press past three pending answers 'Camera busy' and is repeated)", JSON.stringify(more.taken) === "[3,4,5,6,7,8,9,10,11]", more);
        const camFull = camAt(sim);
        check("after the 12th shutter the roll is full in the camera (n 12, dev kept) and NOT rewound while its last frames expose", exposedAtLast.startsWith("-1/") && Number(exposedAtLast.split("/")[1]) >= 1 &&
            (camFull?.film ? camFull.film.n === 12 && JSON.stringify(camFull.film.dev) === "[0,1,2]" : capturesOf(roll).length === 0), { exposedAtLast, film: camFull?.film });
        const want2 = new Map();
        await queueEmpty(2400);
        const fillStats = fillS.stop();
        for (let i = 3; i < 12; i++) want2.set(i, developed(roll, i, "color"));
        const frames9 = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => stored(roll, i));
        check("frames 4 … 12 are stored under the roll: nine R1 records, w 160 h 120", frames9.every((f) => isV2Frame(f, sim.name)), frames9.map((f) => f && { ok: f.ok, px: f.px, w: f.header?.w, bytes: f.bytes }));
        const film = await waitFor(() => { const k = slotOf(sim, ITEM_EXPOSED); return k >= 0 ? { slot: k, data: items().readFilm(items().slot(sim, k)) } : undefined; }, 100, 1);
        check("the rewind came once every frame was stored: an Exposed Film naming the roll — shot 12, fr 3 … 11, the dev marks [0,1,2] carried, the codes of all twelve", film?.data?.roll === roll && film.data.shot === 12 &&
            JSON.stringify(film.data.fr) === "[3,4,5,6,7,8,9,10,11]" && JSON.stringify(film.data.dev) === "[0,1,2]" && film.data.m === "p1".repeat(12), film?.data);
        check("…the camera is empty, 'Film finished: develop it …' in chat", camAt(sim)?.film === null && (!CHAT.ok || chatWith(chat2, sim.name, K.finished).length === 1), camAt(sim));
        const winders2 = captured(from2, sim.name, "sound").filter((c) => c.value === WINDER_SOUND).length, shutters2 = captured(from2, sim.name, "sound").filter((c) => c.value === SHUTTER_SOUND).length;
        check("nine shutter sounds, eight winders (none after the roll's last frame)", shutters2 === 9 && winders2 === 8, { shutters2, winders2 });
        info("nine frames in a row through the real shutter (emulated BDS; 'busy' = presses answered 'Camera busy' and repeated)", { busy: more.busy, ...fillStats, perCapture: fillS.captures.map((c) => ({ i: c.i, jobTicks: c.jobTicks, scriptMs: c.scriptMs, shutterToStored: c.shutterToStored })) });
        await lower(sim);

        // ── 8. the negatives of the Exposed Film: 'Developed' for the frames developed in the camera ──
        sim.selectedSlotIndex = film.slot;
        await sleep(PRESS_GAP);
        const rn = await drive(async () => { sim.useItemInSlot(film.slot); }, [press(K.next), press(K.next), press(K.next), press(K.prev)], 40);
        const nv = shownTo(rn, sim);
        check("Look with the film: frames 1, 2 and 3 read 'Developed' ('Frame i/12 ∙ 1×'), frame 4 is its negative under the 160-wide marker", [0, 1, 2].every((k) => hasKey(nv[k]?.body, K.developed) &&
            argsOf(captionOf(nv[k]?.title))[0] === String(k + 1)) && is160(nv[3]) && nv[3].body === negativeBody(roll, 3) && rn.errors.length === 0, nv.map((x) => JSON.stringify(x.title).slice(0, 90)));
        check("…and [Previous] goes back to a 'Developed' page", hasKey(nv[4]?.body, K.developed), nv[4]?.body);

        // ── 9. the Darkroom Table with the film develops the rest ──
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const rd = await drive(async () => { tapTable(sim, film.slot, tablePos); }, [press(K.develop)], 5);
        const d2 = shownTo(rd, sim)[0];
        check("a tap with the film: D1 'Exposed Film ∙ frames: 9 ∙ <name>', [Develop snapshots: 9]", JSON.stringify(argsOf(findKey(d2?.body, K.film))) === JSON.stringify(["9", sim.name]) && argsOf(d2?.buttons?.[0]?.text)[0] === "9", { body: d2?.body, buttons: buttonKeys(d2) });
        const dev9 = startSampler();
        await queueEmpty(2400);
        await sleep(12);
        info("developing nine 160×120 frames of the film (emulated BDS)", dev9.stop());
        const all = snapshotsOf(sim);
        const res9 = all.map((s) => snapshotCheck(s, want2)).filter((x) => x.fr >= 3);
        check("nine more snapshots (twelve in all): each P2 160×120 = develop() of its stored frame", all.length === 12 && res9.length === 9 && res9.every((x) => x.ok), res9.filter((x) => !x.ok).map((x) => x.detail));
        check("the empty film is gone (its slot took the last snapshot) and three colour portions were used", !counts(sim)[ITEM_EXPOSED] && !counts(sim)["minecraft:red_dye"] && !counts(sim)["minecraft:yellow_dye"] && !counts(sim)["minecraft:blue_dye"], counts(sim));
        check("nothing is left in the world film store for the roll: no roll record, no frame, no part", !rollInfo(M.ctx.store, roll) && storeKeysOf(roll).length === 0, storeKeysOf(roll));
    } finally {
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        try { if (M.ctx.kv.get(fkey) !== undefined) { M.ctx.kv.set(fkey, undefined); M.inject.reloadWorldStore(); } } catch { /* */ }
        removeBlock(wallPos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });


/** Develop each frame of a roll the moment its record appears (the darkroom deletes it at its commit): i → codes. */
function watchDevelopments(roll, indices, process = "color") {
    const want = new Map();
    const id = system.runInterval(() => {
        for (const i of indices) {
            if (want.has(i)) continue;
            const c = developed(roll, i, process);
            if (c) want.set(i, c);
        }
    }, 1);
    return { want, stop: () => system.clearRun(id) };
}
const dyes = (sim, n, slot = 2) => {
    give(sim, "minecraft:red_dye", n, slot);
    give(sim, "minecraft:yellow_dye", n, slot + 1);
    give(sim, "minecraft:blue_dye", n, slot + 2);
};

// ── the shot gap ───────────────────────────────────────────────────────────────
test("flow: the shot gap (v0.2) — a double tap on a block within reach takes ONE frame (the second tap, 10 ticks later, is a first event: v0.1.x took a second frame), the Shoot button 10 ticks after a shot takes none (v0.1.x: a second frame) — silently: no sound, no message, nothing consumed; past the gap the next press shoots; three deliberate shots in two seconds are three frames", async () => {
    const name = "ff_gap";
    const taps = [];
    // the block before-event as its LAST subscriber sees it: after the press router set ev.cancel
    const onTap = world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
        try {
            if (ev.player.name === name) taps.push({ tick: system.currentTick, first: ev.isFirstEvent, cancel: ev.cancel });
        } catch { /* a read failed: the checks see no entry */ }
    });
    captureStart();
    let roll;
    try {
        buildStage();
        const sim = await photographer(name, S.ax);
        input.mode(sim, "Touch");
        check("the harness observes the photographer's actionbar and sounds", proveCapture(sim), CAPTURE.calls.slice(-3));
        camera(sim, { slot: 0 });
        filmRolls(sim, 2, 1);
        await sleep(2);
        check("a real press raises the camera", await raise(sim));
        const floor = { x: S.ax, y: FLOOR, z: S.z + 1 }; // the grass block in front of the feet: something within reach
        const tap = () => sim.useItemInSlotOnBlock(0, floor, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
        const shutters = (from) => captured(from, sim.name, "sound").filter((c) => c.value === SHUTTER_SOUND).length;
        const said = (from) => captured(from, sim.name, "actionbar").filter((c) => hasKey(c.value, K.busy) || hasKey(c.value, K.done) || hasKey(c.value, K.loaded)).map((c) => (hasKey(c.value, K.busy) ? "busy" : "shot"));

        // (a) a double tap on a block within reach: +0 and +10. A simulated player's block taps reach the server at most
        // once per 10 ticks (a burst at +0, +2 … +10 fired the before-event at +0 and +10 only, BDS 1.26.66.1), and the
        // one at +10 is a FIRST event: the debounce counts it (v0.1.x: a second frame), the shot gap drops it
        let from = CAPTURE.calls.length;
        const tA = system.currentTick;
        tap();
        await sleep(DEBOUNCE_TICKS);
        tap();
        await sleep(2);
        const pair = taps.filter((t) => t.tick >= tA);
        const camA = camAt(sim);
        roll = camA?.film?.roll;
        check("both taps reached the block before-event and were cancelled (raised: the grass is never used)", pair.length === 2 && pair.every((t) => t.cancel === true), pair.map((t) => [t.tick - tA, t.first, t.cancel]));
        check("…the second one, 10 ticks after the shot, as a first event: a press the debounce counts (what took a second frame)", pair[1]?.first === true && pair[1].tick - tA < SHOT_GAP_TICKS, pair.map((t) => [t.tick - tA, t.first]));
        check("ONE frame was taken: the camera counts n 1, one capture job, one shutter sound", camA?.film?.n === 1 && jobsOf(sim).length + (stored(roll, 0) ? 1 : 0) === 1 && shutters(from) === 1,
            { n: camA?.film?.n, jobs: jobsOf(sim).length, shutters: shutters(from) });
        check("the dropped tap was silent: no 'Camera busy', no second 'Click!', no Film Roll used", !said(from).includes("busy") && counts(sim)[ITEM_FILM] === 1, { said: [...new Set(said(from))], rolls: counts(sim)[ITEM_FILM] });
        await sleep(8); // 20 ticks after the shot, 10 after the dropped tap
        tap();
        await sleep(3);
        check("a tap past the gap shoots again: n 2", camAt(sim)?.film?.n === 2 && shutters(from) === 2, { n: camAt(sim)?.film?.n, shutters: shutters(from), taps: taps.filter((t) => t.tick >= tA).map((t) => [t.tick - tA, t.first]) });
        await sleep(10);
        check("the winder of each accepted shot played, none for the dropped tap", captured(from, sim.name, "sound").filter((c) => c.value === WINDER_SOUND).length === 2);
        await queueEmpty();

        // (b) the Shoot button: 10 quiet ticks re-arm it (the press debounce) — within the gap it takes no frame
        await sleep(PRESS_GAP);
        from = CAPTURE.calls.length;
        check("the Shoot button takes frame 3", (await shoot(sim)) === 2, camAt(sim)?.film);
        await sleep(DEBOUNCE_TICKS - 2); // the button again exactly 10 ticks after the shot
        const again = await shoot(sim);
        check("the button 10 ticks after the shot: no frame (v0.1.x took one), no sound, no message", again === -1 && camAt(sim)?.film?.n === 3 && shutters(from) === 1 && !said(from).includes("busy"),
            { again, n: camAt(sim)?.film?.n, shutters: shutters(from), said: [...new Set(said(from))] });
        await sleep(DEBOUNCE_TICKS); // 10 quiet ticks since that press (22 since the shot)
        check("…and after 10 quiet ticks it shoots again: frame 4", (await shoot(sim)) === 3, camAt(sim)?.film);
        await queueEmpty();

        // (c) three deliberate shots in two seconds
        await sleep(PRESS_GAP);
        from = CAPTURE.calls.length;
        const t0 = system.currentTick;
        const three = await shootN(sim, 3);
        check("three deliberate shots 13 ticks apart (all within two seconds) are three frames: 5, 6, 7", JSON.stringify(three.taken) === "[4,5,6]" && three.busy === 0 && system.currentTick - t0 <= 40 && shutters(from) === 3,
            { ...three, ticks: system.currentTick - t0 });
        await queueEmpty();
        const frames = [0, 1, 2, 3, 4, 5, 6].map((i) => stored(roll, i));
        check("seven frames are in the store (R1, 160×120) — one per accepted press, none for a dropped one", frames.every((f) => isV2Frame(f, sim.name)) && rollInfo(M.ctx.store, roll)?.next === 7 && camAt(sim)?.film?.n === 7,
            { next: rollInfo(M.ctx.store, roll)?.next, n: camAt(sim)?.film?.n });
    } finally {
        world.beforeEvents.playerInteractWithBlock.unsubscribe(onTap);
        captureEnd();
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

// ── the awkward moments ────────────────────────────────────────────────────────
test("flow: [Develop] at the table while the player's own three frames still expose — no 'Camera busy': D1 plans them ('frames: 3', [Develop snapshots: 3]), the job queues behind the captures ('Developing… wait for the snapshots'), nothing is consumed until it commits; then three P2 160×120 snapshots; a tap a few seconds later: 'Nothing to develop yet'", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    let roll, watch;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_table", S.ax);
        check("the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        dyes(sim, 2);
        await sleep(2);
        check("a real press raises the camera", await raise(sim));
        // the first frame's job is held (the E2E seam): all three frames are still in the queue at the table
        const shot = await shootN(sim, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); } });
        roll = camAt(sim)?.film?.roll;
        watch = watchDevelopments(roll, [0, 1, 2]);
        check("three frames taken, all three still exposing (no record yet)", JSON.stringify(shot.taken) === "[0,1,2]" && capturesOf(roll).length === 3 && !stored(roll, 0), { shot, pending: capturesOf(roll).length });
        check("Jump lowers the camera", await lower(sim));
        dim.setBlockType(tablePos, TABLE);
        await sleep(2);
        const bar0 = CAPTURE.calls.length, chat0 = chats.length;
        const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 3);
        const d1 = shownTo(rt, sim)[0];
        const first = d1?.body?.rawtext?.[0];
        check("D1 for the camera's film plans the frames still exposing: 'Film in the camera ∙ frames: 3', 'Full color — frames: 3', [Develop snapshots: 3], no 'Blank frames'", first?.translate === K.camFilm &&
            argsOf(first)[0] === "3" && JSON.stringify(argsOf(findKey(d1?.body, K.processFrames))) === JSON.stringify(["filmcam.process.color", "3"]) && argsOf(d1?.buttons?.[0]?.text)[0] === "3" &&
            !hasKey(d1?.body, K.blank) && rt.left === 0, { first, body: JSON.stringify(d1?.body).slice(0, 300), buttons: buttonKeys(d1) });
        const kinds = jobsOf(sim).map((j) => j.kind);
        check("[Develop]: no 'Camera busy, try again' — the develop job is queued behind the three captures", JSON.stringify(kinds) === '["capture","capture","capture","develop"]' &&
            actionbarWith(bar0, sim.name, K.busy).length === 0, { kinds, bar: captured(bar0, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 70)).slice(-4) });
        check("…and says 'Developing… wait for the snapshots' at once; nothing is consumed, nothing developed yet", actionbarWith(bar0, sim.name, K.wait).length >= 1 && counts(sim)["minecraft:red_dye"] === 2 &&
            snapshotsOf(sim).length === 0, counts(sim));
        await sleep(PRESS_GAP);
        const r2 = await drive(async () => { tapTable(sim, 0, tablePos); }, [], 5);
        const again = shownTo(r2, sim)[0];
        check("the table again meanwhile: 'Developing… wait for the snapshots' and only [View negatives] (no second job)", hasKey(again?.body, K.wait) && JSON.stringify(buttonKeys(again)) === JSON.stringify(["filmcam.msg.dark.btn.negatives"]) &&
            jobsOf(sim).filter((j) => j.kind === "develop").length === 1, { body: again?.body, buttons: buttonKeys(again) });
        const t0 = system.currentTick;
        release(...jobsOf(sim));
        await queueEmpty(1500);
        const waited = system.currentTick - t0;
        await sleep(12);
        watch.stop();
        const snaps = snapshotsOf(sim);
        const res = snaps.map((s) => snapshotCheck(s, watch.want));
        check("when the frames were stored the job developed all three: P2 160×120 snapshots = develop() of the stored frames", snaps.length === 3 && res.every((x) => x.ok) &&
            JSON.stringify(res.map((x) => x.fr).sort()) === "[0,1,2]", res.map((x) => x.detail));
        const cam = camAt(sim);
        check("one colour portion consumed at the commit; the camera keeps its film (n 3, dev [0,1,2]); only the roll record is left in the store", counts(sim)["minecraft:red_dye"] === 1 &&
            counts(sim)["minecraft:yellow_dye"] === 1 && counts(sim)["minecraft:blue_dye"] === 1 && cam?.film?.n === 3 && JSON.stringify(cam.film.dev) === "[0,1,2]" && storeKeysOf(roll).length === 1, { inv: counts(sim), film: cam?.film, keys: storeKeysOf(roll) });
        check("'Snapshots developed: 3' in chat, never 'Something changed'", (!CHAT.ok || chatWith(chat0, sim.name, K.darkDone).length === 1) && actionbarWith(bar0, sim.name, K.changed).length === 0);
        info("the table right after three shots (emulated BDS): ticks from the release of the held frame to the last snapshot", { waited });
        await sleep(40); // "a few seconds later"
        const bar1 = CAPTURE.calls.length;
        const r3 = await drive(async () => { tapTable(sim, 0, tablePos); }, [], 10);
        check("a tap a few seconds later opens no form and says 'Nothing to develop yet'", shownTo(r3, sim).length === 0 && actionbarWith(bar1, sim.name, K.nothing).length >= 1,
            { shown: shownTo(r3, sim).length, bar: captured(bar1, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 70)).slice(-3) });
    } finally {
        watch?.stop();
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: the eject while frames still expose — the camera menu shows 'Exposing… wait for the frame' and no [Eject film], ENGINE.film.eject answers 'Camera busy' (nothing moves); once they are stored the menu's [Eject film] asks ('Unshot frames are lost: 10') and gives an Exposed Film with both frames", async () => {
    let roll;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_eject", S.ax);
        check("the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        await sleep(2);
        check("a real press raises the camera", await raise(sim));
        const shot = await shootN(sim, 2, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); } });
        roll = camAt(sim)?.film?.roll;
        check("two frames taken, both still exposing", JSON.stringify(shot.taken) === "[0,1]" && capturesOf(roll).length === 2, shot);
        check("Jump lowers the camera", await lower(sim));
        input.sneaking(sim, true);
        await sleep(2);
        const rm = await drive(async () => { sim.useItemInSlot(0); }, [], 5);
        const menu = shownTo(rm, sim)[0];
        check("the camera menu meanwhile: 'Exposing… wait for the frame', [View frames], no [Eject film]", hasKey(menu?.body, K.menuExposing) && buttonKeys(menu).includes(K.menuFrames) && !buttonKeys(menu).includes(K.menuEject),
            { body: menu?.body, buttons: buttonKeys(menu) });
        const bar0 = CAPTURE.calls.length;
        const rj = await drive(async () => { M.ENGINE.film.eject(sim); }, [], 3);
        check("ENGINE.film.eject while they expose: 'Camera busy, try again', no confirmation, the film stays (n 2), no Exposed Film", actionbarWith(bar0, sim.name, K.busy).length >= 1 && shownTo(rj, sim).length === 0 &&
            camAt(sim)?.film?.n === 2 && slotOf(sim, ITEM_EXPOSED) < 0, { shown: shownTo(rj, sim).length, film: camAt(sim)?.film });
        release(...jobsOf(sim));
        await queueEmpty();
        await sleep(PRESS_GAP);
        const chat0 = chats.length;
        const re = await drive(async () => { sim.useItemInSlot(0); }, [press(K.menuEject), confirmYes], 10);
        input.sneaking(sim, false);
        const pages = shownTo(re, sim);
        check("stored: the menu says 'Film: 2/12 …' and offers [Eject film]; its confirmation counts the unshot frames (10)", hasKey(pages[0]?.body, K.menuFilm) && buttonKeys(pages[0]).includes(K.menuEject) &&
            pages[1]?.kind === "message" && argsOf(pages[1]?.body)[0] === "10" && re.left === 0, { buttons: buttonKeys(pages[0]), confirm: pages[1]?.body });
        const k = slotOf(sim, ITEM_EXPOSED);
        const film = k >= 0 ? items().readFilm(items().slot(sim, k)) : null;
        check("Eject: an Exposed Film with both frames (shot 2, fr [0,1], no dev key), the camera empty, 'Film ejected: develop it …'", film?.roll === roll && film.shot === 2 && JSON.stringify(film.fr) === "[0,1]" &&
            film.dev === undefined && camAt(sim)?.film === null && (!CHAT.ok || chatWith(chat0, sim.name, K.ejectedShot).length === 1), film);
        check("both frames are in the store: R1, 160×120", isV2Frame(stored(roll, 0), sim.name) && isV2Frame(stored(roll, 1), sim.name));
    } finally {
        captureEnd();
        scriptedEnd();
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: a v0.1 roll shot on in v0.2 — a camera from a 0.1.2 world (nine 80×60 W1 frames) takes its last three frames at 160×120; the rewind waits for them (a press on the full roll: 'Camera busy'); ONE Exposed Film with both kinds: each negative under its own size's marker, the darkroom develops all twelve (nine 80×60 and three 160×120 P2 snapshots), the store ends empty", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    let roll;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_old", S.ax);
        check("the harness observes the player's actionbar", proveCapture(sim));
        const c = loadedCamera(sim, { shot: 9, w1: true, slot: 0 });
        roll = c.roll;
        dyes(sim, 3);
        const old0 = stored(roll, 0);
        check("the roll's nine frames are v0.1 records: W1, 80×60", !!old0 && old0.ok && old0.px === "W1:" && old0.header.w === 80 && old0.header.h === 60, old0 && { px: old0.px, w: old0.header?.w, bytes: old0.bytes });
        await sleep(2);
        check("a real press raises the camera", await raise(sim));
        let atLast = null;
        const shot = await shootN(sim, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); if (i === 11) atLast = { exposed: slotOf(sim, ITEM_EXPOSED), n: camAt(sim)?.film?.n, pending: capturesOf(roll).length }; } });
        check("the last three frames are taken: 10, 11, 12 — the roll is full in the camera and not rewound while they expose", JSON.stringify(shot.taken) === "[9,10,11]" && atLast?.exposed === -1 && atLast.n === 12 && atLast.pending === 3, { shot, atLast });
        const bar0 = CAPTURE.calls.length;
        const extra = await shoot(sim);
        check("a press on the full roll meanwhile: 'Camera busy, try again', nothing taken", extra === -1 && actionbarWith(bar0, sim.name, K.busy).length >= 1 && camAt(sim)?.film?.n === 12, { extra, film: camAt(sim)?.film });
        check("Jump lowers the camera; the film is still in it (the rewind waits)", (await lower(sim)) && camAt(sim)?.film?.roll === roll && slotOf(sim, ITEM_EXPOSED) < 0);
        release(...jobsOf(sim));
        await queueEmpty();
        const film = await waitFor(() => { const k = slotOf(sim, ITEM_EXPOSED); return k >= 0 ? { slot: k, data: items().readFilm(items().slot(sim, k)) } : undefined; }, 100, 1);
        check("the rewind came after the last frame was stored: one Exposed Film, shot 12, fr 0 … 11, no dev key (a v0.1-identical item)", film?.data?.roll === roll && film.data.shot === 12 &&
            JSON.stringify(film.data.fr) === JSON.stringify([...Array(12).keys()]) && film.data.dev === undefined && camAt(sim)?.film === null, film?.data);
        check("the three new frames are R1 160×120 beside the nine W1 80×60 ones", [9, 10, 11].every((i) => isV2Frame(stored(roll, i), sim.name)) && [0, 4, 8].every((i) => stored(roll, i)?.px === "W1:"));
        const want = new Map([...Array(12).keys()].map((i) => [i, developed(roll, i, "color")]));
        sim.selectedSlotIndex = film.slot;
        await sleep(PRESS_GAP);
        const rn = await drive(async () => { sim.useItemInSlot(film.slot); }, [press(K.prev), press(K.next)], 40);
        const nv = shownTo(rn, sim);
        check("its negatives: frame 1 (v0.1, 80×60) under the 80-wide marker, [Previous] → frame 12 (160×120) under the 160-wide marker, each the frame's own negative", nv[0]?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[80]}§r` &&
            nv[0].body === negativeBody(roll, 0) && is160(nv[1]) && nv[1].body === negativeBody(roll, 11) && rn.errors.length === 0, nv.map((x) => JSON.stringify(x.title).slice(0, 90)));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const rd = await drive(async () => { tapTable(sim, film.slot, tablePos); }, [press(K.develop)], 5);
        check("the table: 'Exposed Film ∙ frames: 12', [Develop snapshots: 12]", argsOf(findKey(shownTo(rd, sim)[0]?.body, K.film))[0] === "12" && argsOf(shownTo(rd, sim)[0]?.buttons?.[0]?.text)[0] === "12", buttonKeys(shownTo(rd, sim)[0]));
        await queueEmpty(2400);
        await sleep(12);
        const snaps = snapshotsOf(sim).map((s) => ({ s, d: decodeSnapshot(s.snap, s.pic) }));
        const good = (x) => x.d.ok === true && x.d.format === "P2" && sameCodes(x.d.codes, want.get(x.d.snap.fr)) && utf8Bytes(x.s.snap) + utf8Bytes(x.s.pic) <= 12000;
        const sizes = snaps.map((x) => (x.d.ok ? `${x.d.snap.fr}:${x.d.snap.h.w}x${x.d.snap.h.h}` : "bad")).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
        check("twelve snapshots, each develop() of its frame as a P2 picture of the frame's own size: nine 80×60, three 160×120", snaps.length === 12 && snaps.every(good) &&
            JSON.stringify(sizes) === JSON.stringify([...Array(9).keys()].map((i) => `${i}:80x60`).concat(["9:160x120", "10:160x120", "11:160x120"])), sizes);
        check("the film is gone and nothing is left in the store for the roll", !counts(sim)[ITEM_EXPOSED] && !rollInfo(M.ctx.store, roll) && storeKeysOf(roll).length === 0, storeKeysOf(roll));
    } finally {
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: the roll's last three frames, then [Develop] at the table at once — the development of all twelve queues behind the captures; the rewind does NOT take the film out from under it (it waits for the job as for the captures): twelve snapshots, never 'Something changed'; then the camera lets the emptied film go ('Film finished: every frame is developed already'), no Exposed Film, nothing left in the store", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    let roll, watch;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_last", S.ax);
        check("the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
        const c = loadedCamera(sim, { shot: 9, w: 160, h: 120, slot: 0 }); // nine 160×120 frames already on the roll
        roll = c.roll;
        dyes(sim, 3);
        const want = new Map();
        for (let i = 0; i < 9; i++) { // one development a tick (≈ 35 ms each)
            want.set(i, developed(roll, i, "color"));
            await sleep(1);
        }
        check("a real press raises the camera", await raise(sim));
        const shot = await shootN(sim, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); } });
        watch = watchDevelopments(roll, [9, 10, 11]);
        check("the roll's last three frames are taken (10, 11, 12) and still exposing: the camera is full, not rewound", JSON.stringify(shot.taken) === "[9,10,11]" && capturesOf(roll).length === 3 && camAt(sim)?.film?.n === 12, shot);
        check("Jump lowers the camera", await lower(sim));
        dim.setBlockType(tablePos, TABLE);
        await sleep(2);
        const bar0 = CAPTURE.calls.length, chat0 = chats.length;
        const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 3);
        const d1 = shownTo(rt, sim)[0];
        check("D1 plans all twelve — nine stored and three still exposing: 'Film in the camera ∙ frames: 12', [Develop snapshots: 12]", argsOf(d1?.body?.rawtext?.[0])[0] === "12" && argsOf(d1?.buttons?.[0]?.text)[0] === "12" &&
            JSON.stringify(jobsOf(sim).map((j) => j.kind)) === '["capture","capture","capture","develop"]', { first: d1?.body?.rawtext?.[0], jobs: jobsOf(sim).map((j) => j.kind) });
        release(...jobsOf(sim));
        // the moment the last capture is stored: its release would rewind a full roll
        await waitFor(() => capturesOf(roll).length === 0, 600, 1);
        await sleep(4);
        const mid = { film: camAt(sim)?.film?.roll, n: camAt(sim)?.film?.n, exposed: slotOf(sim, ITEM_EXPOSED), develop: jobsOf(sim).map((j) => j.kind) };
        check("all three captures are stored and the development is running: the film is STILL in the camera (the rewind waits for the job), no Exposed Film", mid.film === roll && mid.n === 12 && mid.exposed < 0 &&
            JSON.stringify(mid.develop) === '["develop"]', mid);
        await queueEmpty(2400);
        await sleep(12);
        watch.stop();
        for (const [i, codes] of watch.want) want.set(i, codes);
        const snaps = snapshotsOf(sim);
        const res = snaps.map((s) => snapshotCheck(s, want));
        check("twelve snapshots: each P2 160×120 = develop() of its frame — the three shot seconds ago included; never 'Something changed'", snaps.length === 12 && res.every((x) => x.ok) &&
            actionbarWith(bar0, sim.name, K.changed).length === 0 && (!CHAT.ok || chatWith(chat0, sim.name, K.darkDone).length === 1), res.filter((x) => !x.ok).map((x) => x.detail));
        // the pending retry (every 40 ticks) rewinds after the development: every frame is developed → no Exposed Film
        await waitFor(() => camAt(sim)?.film === null, 100, 2);
        check("then the camera lets the film go: no film in it, no Exposed Film (an empty one disappears), 'Film finished: every frame is developed already'", camAt(sim)?.film === null && slotOf(sim, ITEM_EXPOSED) < 0 &&
            (!CHAT.ok || chatWith(chat0, sim.name, "filmcam.film.finished_empty").length === 1), { film: camAt(sim)?.film, exposed: slotOf(sim, ITEM_EXPOSED) });
        check("nothing is left in the store for the roll; three colour portions used", !rollInfo(M.ctx.store, roll) && storeKeysOf(roll).length === 0 && !counts(sim)["minecraft:red_dye"], { keys: storeKeysOf(roll), inv: counts(sim) });
    } finally {
        watch?.stop();
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: the photographer leaves the world with three frames still exposing and comes back — the captures go on without them (keepOnLeave), all three frames are stored in order; back with the camera it counts three frames, [View frames] shows three negatives, the next shot is frame 4", async () => {
    let roll;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_leaver", S.ax);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        await sleep(2);
        check("a real press raises the camera", await raise(sim));
        const shot = await shootN(sim, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); } });
        const cam = camAt(sim);
        roll = cam?.film?.roll;
        check("three frames taken, all three still exposing", JSON.stringify(shot.taken) === "[0,1,2]" && capturesOf(roll).length === 3 && cam?.film?.n === 3, shot);
        // what the player carries out of the world (a simulated player takes nothing along and never rejoins: the item
        // is handed to the returning one below — a real player's inventory is saved with the player)
        const carried = inv(sim).getItem(0);
        const leaverId = sim.id, leaverName = sim.name;
        const e0 = M.ctx.health.errorCount;
        sim.remove();
        await sleep(3);
        check("the photographer is gone; the three capture jobs are still in the queue (a capture needs nothing of its player after the shutter tick)", !M.ctx.playerById(leaverId) && capturesOf(roll).length === 3,
            { online: !!M.ctx.playerById(leaverId), pending: capturesOf(roll).length });
        release(...capturesOf(roll));
        await queueEmpty();
        await sleep(3);
        const frames = [0, 1, 2].map((i) => stored(roll, i));
        check("all three frames were stored while the photographer was away: R1, 160×120, theirs, in order", frames.every((f) => isV2Frame(f, leaverName)) && frames[0].header.tick < frames[1].header.tick &&
            frames[1].header.tick < frames[2].header.tick && rollInfo(M.ctx.store, roll)?.next === 3, frames.map((f) => f && { ok: f.ok, tick: f.header?.tick, bytes: f.bytes }));
        check("the roll stays theirs while they are offline (hold = the leaver: never pruned automatically), no engine error", rollInfo(M.ctx.store, roll)?.hold === leaverId && M.ctx.health.errorCount === e0,
            { hold: rollInfo(M.ctx.store, roll)?.hold, errors: M.ctx.health.errorCount - e0 });
        // back in the world
        const back = await photographer("ff_leaver", S.ax);
        inv(back).setItem(0, carried);
        back.selectedSlotIndex = 0;
        await sleep(PRESS_GAP);
        const camBack = camAt(back);
        check("back with the camera: it counts the three frames (n 3, codes p1p1p1) of the same roll", camBack?.film?.roll === roll && camBack.film.n === 3 && camBack.film.m === "p1p1p1", camBack?.film);
        let opened;
        const rv = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(back); }, [press(K.next), press(K.next)], 40);
        const v = shownTo(rv, back);
        check("[View frames]: three negatives under the 160-wide marker, none 'Being exposed…', none blank", opened === true && v.length === 3 && [0, 1, 2].every((k) => is160(v[k]) && v[k].body === negativeBody(roll, k)),
            v.map((x) => JSON.stringify(x.title).slice(0, 80)));
        check("the camera raises again", await raise(back));
        const next = await shoot(back);
        await queueEmpty();
        check("the next shot is frame 4 of the same roll (index 3), stored", next === 3 && isV2Frame(stored(roll, 3), back.name) && camAt(back)?.film?.n === 4, { next, n: camAt(back)?.film?.n });
    } finally {
        captureEnd();
        scriptedEnd();
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: the camera handed to another player with three frames still exposing — the frames are stored all the same (the commit needs neither the camera nor the photographer); the new holder sees 'Being exposed…', develops them at the table behind the photographer's captures (snapshots: the photographer in the header, the developer in snap.dev), and shoots on: frame 4 on the same roll", async () => {
    const tablePos = { x: S.bx, y: Y, z: S.z + 2 };
    let roll, watch;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const a = await photographer("ff_giver", S.ax);
        const b = spawnSim("ff_taker", S.bx, S.z, 0);
        check("the harness observes both players' chat and actionbar", proveCapture(a) && proveCapture(b) && proveChat(a));
        camera(a, { slot: 0 });
        filmRolls(a, 1, 1);
        dyes(b, 1);
        await sleep(2);
        check("a real press raises the photographer's camera", await raise(a));
        const shot = await shootN(a, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(a)[0], 300); } });
        roll = camAt(a)?.film?.roll;
        watch = watchDevelopments(roll, [0, 1, 2]);
        check("three frames taken, all three still exposing", JSON.stringify(shot.taken) === "[0,1,2]" && capturesOf(roll).length === 3, shot);
        check("Jump lowers the camera", await lower(a));
        // the hand-over (a drop and a pick-up, a chest, a trade: the item's data is byte-exact, F40)
        const chat0 = chats.length;
        const stack = inv(a).getItem(0);
        inv(a).setItem(0, undefined);
        inv(b).setItem(0, stack);
        b.selectedSlotIndex = 0;
        await sleep(PRESS_GAP);
        let opened;
        const rv = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(b); }, [press(K.next), press(K.next)], 10);
        const v = shownTo(rv, b);
        check("the new holder's [View frames]: three pages 'Being exposed…' (the frames are in the queue under the photographer's jobs)", opened === true && v.length === 3 && v.every((x) => hasKey(x.body, K.exposing)), v.map((x) => x.body));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const bar0 = CAPTURE.calls.length;
        const rt = await drive(async () => { tapTable(b, 0, tablePos); }, [press(K.develop)], 3);
        const d1 = shownTo(rt, b)[0];
        check("the new holder at the table: D1 names the photographer and plans the three frames ('Film in the camera ∙ frames: 3 ∙ <photographer>', [Develop snapshots: 3])", d1?.body?.rawtext?.[0]?.translate === K.camFilm &&
            JSON.stringify(argsOf(d1.body.rawtext[0])) === JSON.stringify(["3", a.name]) && argsOf(d1?.buttons?.[0]?.text)[0] === "3", { first: d1?.body?.rawtext?.[0], buttons: buttonKeys(d1) });
        const kinds = M.ctx.queue.jobs().map((j) => `${j.kind}:${j.playerId === a.id ? "photographer" : j.playerId === b.id ? "holder" : "?"}`);
        check("the develop job of the holder waits behind the photographer's three captures; no 'Camera busy'", JSON.stringify(kinds) === JSON.stringify(["capture:photographer", "capture:photographer", "capture:photographer", "develop:holder"]) &&
            actionbarWith(bar0, b.name, K.busy).length === 0, kinds);
        release(...jobsOf(a));
        await queueEmpty(1500);
        await sleep(12);
        watch.stop();
        const snaps = snapshotsOf(b);
        const res = snaps.map((s) => snapshotCheck(s, watch.want));
        check("three snapshots in the holder's inventory: P2 160×120 = develop() of the frames", snaps.length === 3 && res.every((x) => x.ok) && snapshotsOf(a).length === 0, res.map((x) => x.detail));
        const who = snaps.map((s) => decodeSnapshot(s.snap, s.pic)).map((d) => (d.ok ? [d.snap.h.by, d.snap.dev?.by] : ["?", "?"]));
        check("each names the photographer in its header and the developer in snap.dev", who.length === 3 && who.every(([by, dev]) => by === a.name && dev === b.name), who);
        const camB = camAt(b);
        check("the camera, now the holder's, keeps the film: n 3, dev [0,1,2]; the photographer got no 'frame lost' line", camB?.film?.roll === roll && camB.film.n === 3 && JSON.stringify(camB.film.dev) === "[0,1,2]" &&
            chatWith(chat0, a.name, "filmcam.capture.lost").length === 0 && chatWith(chat0, a.name, "filmcam.msg.shot.lost_film").length === 0, camB?.film);
        removeBlock(tablePos);
        await sleep(PRESS_GAP);
        check("the holder raises the camera", await raise(b));
        const next = await shoot(b);
        await queueEmpty();
        const f3 = stored(roll, 3);
        check("…and shoots on: frame 4 (index 3) of the same roll, the holder's picture on the photographer's roll", next === 3 && isV2Frame(f3, b.name) && camAt(b)?.film?.n === 4 && camAt(b)?.film?.by === a.name, { next, by: f3?.header?.by, film: camAt(b)?.film });
    } finally {
        watch?.stop();
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: two photographers (the iPad and the PS5) shoot three frames each in the same ticks — six capture jobs in the order of the presses (A1 B1 A2 B2 A3 B3: nobody waits for the other's three), all six stored, each roll in order; a fourth press while three of one's own frames still expose: 'Camera busy', nothing taken, the other player's shutter still works", async () => {
    let rollA, rollB;
    captureStart();
    try {
        buildStage();
        const b = spawnSim("ff_ps5", S.bx, S.z, 0); // first: both have stood still long enough when A has
        const a = await photographer("ff_ipad", S.ax);
        check("the harness observes both players' actionbar", proveCapture(a) && proveCapture(b));
        camera(a, { slot: 0 });
        filmRolls(a, 1, 1);
        camera(b, { slot: 0 });
        filmRolls(b, 1, 1);
        await sleep(2);
        a.useItemInSlot(0);
        b.useItemInSlot(0);
        await waitFor(() => isUp(a) && isUp(b), 12, 1);
        check("both cameras are raised", isUp(a) && isUp(b));
        await sleep(DEBOUNCE_TICKS + 2);
        const sampler = startSampler();
        const t0 = system.currentTick;
        let sizeMax = 0;
        for (let k = 0; k < 3; k++) {
            a.useItemInSlot(0);
            b.useItemInSlot(0);
            await sleep(2);
            sizeMax = Math.max(sizeMax, M.ctx.queue.status().size);
            await sleep(PRESS_GAP - 2);
        }
        rollA = camAt(a)?.film?.roll;
        rollB = camAt(b)?.film?.roll;
        check("each camera counted its three frames at the shutter (n 3 and n 3), six jobs at most in the queue (cap 16)", camAt(a)?.film?.n === 3 && camAt(b)?.film?.n === 3 && sizeMax >= 4 && sizeMax <= 6,
            { a: camAt(a)?.film?.n, b: camAt(b)?.film?.n, sizeMax });
        await queueEmpty(2400);
        const tAll = system.currentTick - t0;
        await sleep(Math.max(0, 100 - tAll));
        const stats = sampler.stop();
        const order = sampler.captures.map((c) => `${c.roll === rollA ? "A" : c.roll === rollB ? "B" : "?"}${c.i + 1}`);
        check("the captures ran in the order of the presses: A1 B1 A2 B2 A3 B3 — the second player's first frame before the first player's second", JSON.stringify(order) === '["A1","B1","A2","B2","A3","B3"]', order);
        const fa = [0, 1, 2].map((i) => stored(rollA, i)), fb = [0, 1, 2].map((i) => stored(rollB, i));
        check("all six frames are stored, three on each roll, each its photographer's: R1, 160×120", fa.every((f) => isV2Frame(f, a.name)) && fb.every((f) => isV2Frame(f, b.name)) && rollInfo(M.ctx.store, rollA)?.next === 3 &&
            rollInfo(M.ctx.store, rollB)?.next === 3, { a: fa.map((f) => f?.ok), b: fb.map((f) => f?.ok) });
        info("two photographers, three frames each in the same ticks (emulated BDS)", { ticksFromFirstPressToLastStored: tAll, ...stats, perCapture: sampler.captures.map((c, k) => ({ frame: order[k], jobTicks: c.jobTicks, scriptMs: c.scriptMs, shutterToStored: c.shutterToStored, rays: c.rays, copied: c.copied })) });
        check("the server kept ≥ 17 TPS while six frames exposed (a sanity bound, not a budget)", stats.tps >= 17, stats);
        // the per-player limit: three of A's frames held in the queue, a fourth press
        await sleep(PRESS_GAP);
        const more = await shootN(a, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(a)[0], 200); } });
        const bar0 = CAPTURE.calls.length;
        const fourth = await shoot(a);
        check("a fourth press while three of A's frames expose: 'Camera busy, try again' (an alert), nothing taken (n 6), no shutter sound", JSON.stringify(more.taken) === "[3,4,5]" && fourth === -1 && camAt(a)?.film?.n === 6 &&
            jobsOf(a).length === PLAYER_CAPTURES_MAX && actionbarWith(bar0, a.name, K.busy).length >= 1 && captured(bar0, a.name, "sound").filter((c) => c.value === SHUTTER_SOUND).length === 0, { more, fourth, n: camAt(a)?.film?.n });
        const bShot = await shoot(b);
        check("B's shutter is B's own: a frame taken meanwhile (index 3), queued behind A's", bShot === 3 && jobsOf(b).length === 1, { bShot, jobs: jobsOf(b).length });
        release(...jobsOf(a));
        await queueEmpty(2400);
        check("everything queued was stored: A has six frames, B four", rollInfo(M.ctx.store, rollA)?.frames.size === 6 && rollInfo(M.ctx.store, rollB)?.frames.size === 4,
            { a: rollInfo(M.ctx.store, rollA)?.frames.size, b: rollInfo(M.ctx.store, rollB)?.frames.size });
    } finally {
        captureEnd();
        clearStage();
        for (const r of [rollA, rollB]) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
}, { nocheats: true });

// ── a restart with a partly developed film in the camera ───────────────────────
const PERSIST_KEY = "filmcam_test:flow_persist";
/** A chest in the zone: a simulated player does not survive a restart, a block container does (F17, F40). */
const CHEST = Object.freeze({ x: Z.x0 + 2, y: Y, z: Z.z0 + 2 });
persist("flow: a partly developed film in the camera survives a restart — shot, two frames developed at the table, a third shot; after the restart the camera (out of a chest) still counts n 3 with dev [0,1], [View frames] shows 'Developed' twice and the third negative, the table develops it, and the next shot is frame 4", {
    async a() {
        const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
        let saved = false;
        scriptedStart();
        try {
            buildStage();
            const sim = await photographer("ff_persist", S.ax);
            camera(sim, { slot: 0 });
            filmRolls(sim, 1, 1);
            dyes(sim, 1);
            await sleep(2);
            check("phase A: a real press raises the camera", await raise(sim));
            const first = await shootN(sim, 2);
            const roll = camAt(sim)?.film?.roll;
            await lower(sim);
            await queueEmpty();
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
            await queueEmpty();
            await sleep(12);
            removeBlock(tablePos);
            await sleep(PRESS_GAP);
            check("phase A: the camera raises again", await raise(sim));
            const third = await shoot(sim);
            await lower(sim);
            await queueEmpty();
            const cam = camAt(sim);
            const rec = readFrame(M.ctx.store, roll, 2);
            check("phase A: two frames developed in the camera, a third shot after: n 3, dev [0,1], only frame 3 in the store, two snapshots", JSON.stringify(first.taken) === "[0,1]" && third === 2 && cam?.film?.n === 3 &&
                JSON.stringify(cam.film.dev) === "[0,1]" && JSON.stringify([...(rollInfo(M.ctx.store, roll)?.frames ?? [])]) === "[2]" && typeof rec === "string" && snapshotsOf(sim).length === 2, cam?.film);
            const stack = inv(sim).getItem(0);
            clearStage();
            dim.setBlockType(CHEST, "minecraft:chest");
            dim.getBlock(CHEST).getComponent("minecraft:inventory").container.setItem(0, stack);
            M.ctx.kv.set(PERSIST_KEY, JSON.stringify({ roll, camId: cam?.id, by: sim.name, bytes: rec?.length ?? 0, raw: stack.getDynamicProperty(CAM_DP) }));
            saved = true;
        } finally {
            scriptedEnd();
            if (!saved) clearStage(); // a failed phase A leaves no stage behind (phase B then reports the missing data)
        }
    },
    async b() {
        const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
        const saved = JSON.parse(String(M.ctx.kv.get(PERSIST_KEY) ?? "null"));
        scriptedStart();
        try {
            const chest = dim.getBlock(CHEST)?.getComponent("minecraft:inventory")?.container;
            const stack = chest?.getItem(0);
            check("phase B: the camera is in the chest with its data byte-exact (n 3, dev [0,1])", !!saved && stack?.typeId === ITEM_CAMERA && stack.getDynamicProperty(CAM_DP) === saved.raw, stack?.getDynamicProperty(CAM_DP));
            const e = saved ? rollInfo(M.ctx.store, saved.roll) : undefined;
            const f2 = saved ? stored(saved.roll, 2) : null;
            check("phase B: the rebuilt store has the roll with frame 3 only (next 3), byte-exact, R1 160×120", !!e && JSON.stringify([...e.frames]) === "[2]" && e.next === 3 && isV2Frame(f2, saved.by) && f2.raw.length === saved.bytes,
                e && { frames: [...e.frames], next: e.next, bytes: f2?.raw.length });
            if (!saved || !stack) return;
            buildStage();
            const sim = await photographer("ff_persist2", S.ax);
            inv(sim).setItem(0, stack);
            sim.selectedSlotIndex = 0;
            dyes(sim, 1);
            await sleep(PRESS_GAP);
            let opened;
            const rv = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(sim); }, [press(K.next), press(K.next)], 40);
            const v = shownTo(rv, sim);
            check("phase B: [View frames] — frames 1 and 2 'Developed', frame 3 its negative under the 160-wide marker", opened === true && hasKey(v[0]?.body, K.developed) && hasKey(v[1]?.body, K.developed) && is160(v[2]) &&
                v[2].body === negativeBody(saved.roll, 2), v.map((x) => JSON.stringify(x.title).slice(0, 80)));
            const want = new Map([[2, developed(saved.roll, 2, "color")]]);
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
            const d1 = shownTo(rt, sim)[0];
            await queueEmpty();
            await sleep(12);
            const snaps = snapshotsOf(sim);
            check("phase B: the table develops the frame that was left ('Film in the camera ∙ frames: 1'): one P2 160×120 snapshot = develop() of it; dev [0,1,2], n 3", argsOf(d1?.body?.rawtext?.[0])[0] === "1" && snaps.length === 1 &&
                snapshotCheck(snaps[0], want).ok && JSON.stringify(camAt(sim)?.film?.dev) === "[0,1,2]" && camAt(sim)?.film?.n === 3, { d1: d1?.body?.rawtext?.[0], snap: snaps[0] && snapshotCheck(snaps[0], want).detail, film: camAt(sim)?.film });
            removeBlock(tablePos);
            await sleep(PRESS_GAP);
            const up = await raise(sim);
            const next = await shoot(sim);
            await queueEmpty();
            check("phase B: shooting goes on — the next frame is 4 (index 3), stored", up && next === 3 && isV2Frame(stored(saved.roll, 3), sim.name) && camAt(sim)?.film?.n === 4, { up, next, film: camAt(sim)?.film });
        } finally {
            scriptedEnd();
            removeBlock(tablePos);
            try { dim.getBlock(CHEST)?.getComponent("minecraft:inventory")?.container?.clearAll(); } catch { /* */ }
            removeBlock(CHEST);
            clearStage();
            try { if (saved?.roll) deleteRoll(M.ctx.store, saved.roll); } catch { /* gone */ }
            M.ctx.kv.set(PERSIST_KEY, undefined);
        }
    },
});

// ── numbers for the notes (info lines; emulated BDS, never the iPad) ────────────
/** A capture's numbers for an info line. */
const captureLine = (c) => ({ jobTicks: c.jobTicks, scriptMs: c.scriptMs, shutterToStoredTicks: c.shutterToStored, rays: c.rays, copied: c.copied, throws: c.throws });

test("flow: numbers for the notes — a 160×120 photo through the real shutter alone, with three pending and with two photographers (script ms, job ticks, TPS); the R1 decode of its record; a 12-frame develop job at captureLoad normal and light against JOB_WATCHDOG_TICKS / JOB_MAX_TICKS; a negatives page (info lines: emulated BDS, not the iPad)", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    const rolls = [];
    scriptedStart();
    try {
        buildStage();
        const b = spawnSim("ff_num_b", S.bx, S.z, 0);
        const a = await photographer("ff_num_a", S.ax);
        camera(a, { slot: 0 });
        filmRolls(a, 1, 1);
        camera(b, { slot: 0 });
        filmRolls(b, 1, 1);
        dyes(a, 6);
        await sleep(2);
        check("the photographer's camera is raised", await raise(a));

        // (1) alone: one frame at a time, a 60-tick window around each
        const alone = [];
        for (let k = 0; k < 3; k++) {
            const sm = startSampler();
            const t0 = system.currentTick;
            const i = await shoot(a);
            await queueEmpty();
            await sleep(Math.max(1, 60 - (system.currentTick - t0)));
            const st = sm.stop();
            alone.push({ frame: i + 1, ...(sm.captures[0] ? captureLine(sm.captures[0]) : {}), tps: st.tps, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs });
        }
        rolls.push(camAt(a)?.film?.roll);
        const rollA = rolls[0];
        info("a 160×120 photo through the real shutter, ALONE (three single shots; emulated BDS 1.26.66.1)", alone);
        check("three single frames were taken and stored", alone.length === 3 && alone.every((x) => x.jobTicks > 0) && [0, 1, 2].every((i) => isV2Frame(stored(rollA, i), a.name)), alone.map((x) => x.jobTicks));

        // (1b) alone with the world setting captureLoad = light (a weak host: 5 ms a tick, read when the job starts)
        M.ctx.settings.save({ ...defaults(), captureLoad: "light" });
        await sleep(PRESS_GAP);
        const sl = startSampler();
        const tl = system.currentTick;
        await shoot(a);
        await queueEmpty();
        await sleep(Math.max(1, 60 - (system.currentTick - tl)));
        const stl = sl.stop();
        M.ctx.settings.save(defaults());
        info("a 160×120 photo ALONE at captureLoad LIGHT (the capture budget 5 ms a tick instead of 20)", { ...(sl.captures[0] ? captureLine(sl.captures[0]) : {}), tps: stl.tps, maxTickMs: stl.maxTickMs, maxSliceMs: stl.maxSliceMs });
        check("at captureLoad light the frame takes more ticks, is never lost to the watchdog, and is stored", sl.captures.length === 1 && sl.captures[0].outcome === "stored" && sl.captures[0].jobTicks > alone[0].jobTicks &&
            sl.captures[0].jobTicks < JOB_MAX_TICKS, sl.captures[0]);

        // (2) three pending: three presses 13 ticks apart
        await sleep(PRESS_GAP);
        let sm = startSampler();
        let t0 = system.currentTick;
        const three = await shootN(a, 3);
        await queueEmpty();
        let all = system.currentTick - t0;
        await sleep(Math.max(1, 100 - all));
        let st = sm.stop();
        info("three frames 13 ticks apart (THREE PENDING), one photographer", { taken: three.taken.length, busy: three.busy, ticksFromFirstPressToLastStored: all, tps: st.tps, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs, captureMs: st.captureMs, perCapture: sm.captures.map(captureLine) });
        check("three more frames were taken and stored", three.taken.length === 3 && sm.captures.length === 3 && sm.captures.every((c) => c.outcome === "stored"), sm.captures.map((c) => c.outcome));

        // (3) two photographers, three frames each in the same ticks
        b.useItemInSlot(0);
        await waitFor(() => isUp(b), 12, 1);
        await sleep(DEBOUNCE_TICKS + 3);
        sm = startSampler();
        t0 = system.currentTick;
        for (let k = 0; k < 3; k++) {
            a.useItemInSlot(0);
            b.useItemInSlot(0);
            await sleep(PRESS_GAP);
        }
        await queueEmpty(2400);
        all = system.currentTick - t0;
        await sleep(Math.max(1, 140 - all));
        st = sm.stop();
        const rollB = camAt(b)?.film?.roll;
        rolls.push(rollB);
        info("TWO PHOTOGRAPHERS, three frames each in the same ticks (six jobs)", { ticksFromFirstPressToLastStored: all, tps: st.tps, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs, captureMs: st.captureMs, perCapture: sm.captures.map(captureLine) });
        check("six frames were taken and stored", sm.captures.length === 6 && sm.captures.every((c) => c.outcome === "stored") && camAt(a)?.film?.n === 10 && camAt(b)?.film?.n === 3, { n: sm.captures.length, a: camAt(a)?.film?.n, b: camAt(b)?.film?.n });
        await lower(a);
        await lower(b);

        // (4) the R1 decode of a real 160×120 store record (one step of the develop job, the first tick of a negatives page)
        const raws = [...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => readFrame(M.ctx.store, rollA, i)), ...[0, 1, 2].map((i) => readFrame(M.ctx.store, rollB, i))];
        check("twelve real 160×120 records for the film below (nine of the first photographer's ten + the second's three)", raws.length === 12 && raws.every((r) => typeof r === "string" && decodeStoreFrame(r).ok === true));
        const decode = [];
        for (const k of [0, 5, 11]) decode.push({ bytes: utf8Bytes(raws[k]), parts: storeRecordParts(raws[k]).length, ...(await timeIt(() => { decodeStoreFrame(raws[k]); })) });
        const decAll = await timeIt(() => { for (const r of raws) decodeStoreFrame(r); }, 3);
        const rec0 = decodeStoreFrame(raws[0]);
        const neg = await timeIt(() => { develop(rec0.words, rec0.header, "negative"); }, 3);
        const col = await timeIt(() => { develop(rec0.words, rec0.header, "color"); }, 3);
        let codes;
        const glyph = await timeIt(() => { codes = develop(rec0.words, rec0.header, "negative"); tcText(codes, 160, 120); }, 3);
        info("the R1 DECODE of a real 160×120 store record in this engine (ms: best and mean of 5 runs, one per tick; Date.now has 1-ms steps)", { records: decode, allTwelveMs: decAll, perRecordMeanMs: r1(decAll.mean / 12),
            bytes: { min: Math.min(...raws.map((r) => utf8Bytes(r))), max: Math.max(...raws.map((r) => utf8Bytes(r))) }, developNegativeWholeMs: neg, developColorWholeMs: col, negativePlusGlyphBodyMs: glyph });

        // (5) a negatives page at 160×120: an Exposed Film of the twelve real records
        const f1 = exposedFilm(a, { records: raws, modes: ["plain"], zooms: [1], slot: 5, select: true });
        rolls.push(f1.roll);
        await sleep(PRESS_GAP);
        const v0 = getViewer().stats();
        const page = [];
        for (let k = 0; k < 2; k++) {
            const n0 = recordedForms.length;
            const tp = system.currentTick;
            if (k === 0) a.useItemInSlot(5);
            else getViewer().openNegativesOf(a, { roll: f1.roll, slot: 5, index: 6 });
            const shown = await waitFor(() => (recordedForms.length > n0 ? system.currentTick : undefined), 200, 1);
            page.push({ frame: k === 0 ? 1 : 7, ticksToThePage: shown === undefined ? null : shown - tp, fine: is160(recordedForms[n0]) });
            await sleep(PRESS_GAP);
        }
        const v1 = getViewer().stats();
        info("a NEGATIVES PAGE at 160×120 (the viewer's own slices: 5 ms a tick, outside the work queue)", { pages: page, renders: v1.renders - v0.renders, slices: v1.slices - v0.slices, sliceMsTotal: r1(v1.sliceMs - v0.sliceMs),
            sliceMsMax: r1(v1.sliceMsMax), perPage: { slices: r1((v1.slices - v0.slices) / 2), ms: r1((v1.sliceMs - v0.sliceMs) / 2) } });
        check("two negatives pages of real 160×120 frames were drawn under the 160-wide marker", page.every((p) => p.fine && p.ticksToThePage !== null) && v1.renders - v0.renders === 2, page);

        // (6) a 12-frame develop job at 160×120, captureLoad normal then light
        const develops = [];
        for (const load of ["normal", "light"]) {
            const film = load === "normal" ? f1 : exposedFilm(a, { records: raws, modes: ["plain"], zooms: [1], slot: 5, select: true });
            if (load === "light") rolls.push(film.roll);
            M.ctx.settings.save({ ...defaults(), captureLoad: load });
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            const sd = startSampler();
            const tPress = system.currentTick;
            await drive(async () => { tapTable(a, 5, tablePos); }, [press(K.develop)], 1);
            const job = jobsOf(a).find((j) => j.kind === "develop");
            await queueEmpty(JOB_MAX_TICKS + 200);
            const tEnd = system.currentTick;
            await sleep(12);
            const sdS = sd.stop();
            const snaps = snapshotsOf(a);
            develops.push({ captureLoad: load, frames: job?.data?.frames?.length, jobTicks: job?.startedTick !== undefined ? tEnd - job.startedTick : null, ticksFromThePress: tEnd - tPress, scriptMs: sdS.developMs, tps: sdS.tps,
                maxTickMs: sdS.maxTickMs, maxSliceMs: sdS.maxSliceMs, snapshots: snaps.length, snapshotBytes: { min: Math.min(...snaps.map((s) => utf8Bytes(s.snap) + utf8Bytes(s.pic))), max: Math.max(...snaps.map((s) => utf8Bytes(s.snap) + utf8Bytes(s.pic))) } });
            check(`a 12-frame develop job at 160×120, captureLoad ${load}: twelve P2 snapshots (160×120), never released by the watchdog, within JOB_MAX_TICKS (${JOB_MAX_TICKS})`, snaps.length === 12 &&
                snaps.every((s) => { const d = decodeSnapshot(s.snap, s.pic); return d.ok === true && d.format === "P2" && d.snap.h.w === 160; }) && develops.at(-1).jobTicks !== null && develops.at(-1).jobTicks < JOB_MAX_TICKS, develops.at(-1));
            for (const s of snaps) inv(a).setItem(s.slot, undefined);
            removeBlock(tablePos);
        }
        info(`a 12-FRAME DEVELOP JOB at 160×120 (real captures; JOB_WATCHDOG_TICKS ${JOB_WATCHDOG_TICKS} = ticks WITHOUT work, JOB_MAX_TICKS ${JOB_MAX_TICKS} = in all)`, develops);
        check("captureLoad light halves the develop slice: the job takes more ticks than at normal", develops.length === 2 && develops[1].jobTicks > develops[0].jobTicks, develops.map((d) => d.jobTicks));
    } finally {
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { M.ctx.settings.save(defaults()); } catch { /* the harness resets them too */ }
        for (const r of rolls) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
});

test("flow: a shot while another player's thermal view is on — the thermal tick and the capture slice in the same ticks: the frame is stored (R1, 160×120), the server keeps its pace; the numbers as an info line (emulated BDS, not the iPad)", async () => {
    let roll, T, origTick;
    try {
        buildStage();
        const b = spawnSim("ff_thermal", S.bx, S.z, 0);
        const a = await photographer("ff_shooter", S.ax);
        camera(a, { slot: 0 });
        filmRolls(a, 1, 1);
        camera(b, { slot: 0, mode: "thermal" });
        await sleep(2);
        b.useItemInSlot(0);
        await waitFor(() => isUp(b), 12, 1);
        check("the other player's camera is raised in the thermal view", isUp(b) && M.ctx.sessionOf(b.id)?.vf?.mode === "thermal", M.ctx.sessionOf(b.id)?.vf);
        check("the photographer's camera is raised", await raise(a));
        await sleep(20);
        T = __vf.engine?.thermal;
        if (!check("the thermal engine is running for that viewer", !!T && T.has(b.id), { viewers: T?.count() })) return;
        origTick = T.tick;
        /** tick → ms of the thermal tick (Date.now: 1-ms steps) */
        const thermalMs = new Map();
        T.tick = (now) => {
            const t0 = Date.now();
            try {
                origTick(now);
            } finally {
                thermalMs.set(system.currentTick, Date.now() - t0);
            }
        };
        const mean = (xs) => (xs.length ? r1(xs.reduce((p, q) => p + q, 0) / xs.length * 10) / 10 : 0);
        // the thermal view alone
        const s0 = { ...T.stats };
        let sm = startSampler();
        await sleep(60);
        const idle = sm.stop();
        const thermalAlone = [...thermalMs.values()];
        const spawnsAlone = T.stats.spawned - s0.spawned;
        thermalMs.clear();
        // …and with a capture running
        sm = startSampler();
        const t0 = system.currentTick;
        const i = await shoot(a);
        roll = camAt(a)?.film?.roll;
        await queueEmpty();
        const jobEnd = system.currentTick;
        await sleep(Math.max(1, 60 - (jobEnd - t0)));
        const busy = sm.stop();
        const during = [...thermalMs.entries()].filter(([t]) => t >= t0 && t <= jobEnd).map(([, ms]) => ms);
        T.tick = origTick;
        origTick = undefined;
        const f = stored(roll, 0);
        check("the frame was taken and stored while the thermal view ran: R1, 160×120", i === 0 && isV2Frame(f, a.name) && sm.captures.length === 1 && sm.captures[0].outcome === "stored", sm.captures);
        info("a shot while another player's THERMAL VIEW is on (three mobs in view; emulated BDS)", {
            thermalAlone: { msPerTick: mean(thermalAlone), maxMs: Math.max(0, ...thermalAlone), tps: idle.tps, maxTickMs: idle.maxTickMs, spawnsPerSecond: Math.round(spawnsAlone / 3) },
            withTheCapture: { capture: sm.captures[0] && captureLine(sm.captures[0]), thermalMsPerTick: mean(during), thermalMaxMs: Math.max(0, ...during), captureSliceMaxMs: busy.maxSliceMs,
                thermalPlusSliceMaxMs: r1(Math.max(0, ...during) + busy.maxSliceMs), tps: busy.tps, maxTickMs: busy.maxTickMs },
        });
        check("the server kept ≥ 17 TPS with the thermal view and the capture in the same ticks (a sanity bound, not a budget)", busy.tps >= 17, busy);
        check("the thermal view went on: still raised, particles spawned during the capture", isUp(b) && T.stats.spawned > s0.spawned + spawnsAlone, { spawned: T.stats.spawned - s0.spawned });
    } finally {
        if (T && origTick) T.tick = origTick;
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
});
