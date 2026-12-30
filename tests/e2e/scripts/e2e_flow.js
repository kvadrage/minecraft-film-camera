// E2E tests of the FLOW — the capture, viewer and darkroom areas together at the real sizes, through the REAL
// shutter: a simulated player raises the camera with a real press (itemUse → the press router → ENGINE.viewfinder.raise)
// and shoots with real presses (the Shoot button's itemUse, or a block tap, while raised → the press router → the
// viewfinder's reducer → ENGINE.capture.shutter), exactly the path of a player. Each area's own file tests its part
// (e2e_capture.js calls ENGINE.capture.shutter directly; the viewer's and the darkroom's store fixtures are 80×60).
// What a shot is comes from the fixtures' SHOT: since v0.3 a film of 120×90 rays, developed to a 240×180 picture (P3 on the
// snapshot) and shown as a 160×120 negative. Tests that need frames without shooting them put v0.2's 160×120 frames on
// the roll (records of old rolls, read and developed as ever). A snapshot is checked against the development of its
// frame's own store record, made again by the test after the darkroom deleted it.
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
// opening a film, develop job, negatives page, a shot under another player's thermal view) — measured on an emulated BDS,
// never on the iPad.
// The review round added what the first pass did not probe: shots while a development runs (none is lost; the commit
// marks the camera as it is then); a v0.1 camera developed IN the camera and shot on; a worst-case frame (160×120 noise: a four-part store record, a P2
// picture reduced by the palette ladder) through the viewer, the darkroom and a Photo Frame, with the cost of its big
// single steps; and the world closing while frames still expose (a restart: the reserved frames are blank ones).
// The queue fix (captures before developments, core/queue.js): the frames shot while a development runs are finished
// at once — the development stands aside for each and goes on afterwards (the order checks of 'shots while a
// development runs', with the ticks from shutter to stored against the FIFO queue's 147–245); and during a 12-frame
// development the developer's own three quick shots and the other player's unhurried ones are all taken, none reads
// 'Camera busy' ('a 12-frame development and the cameras').
// Not simulated: a double tap closer than 10 ticks (a simulated player's block tap 4 ticks after its itemUse fires no
// before-event, probed 2026-12-17 on BDS 1.26.66.1) — the shot gap inside 10 ticks rests on the unit tests
// (tests/unit/press.test.mjs, engine_press.test.mjs) and wants a real device.
import { world, system, Direction, GameMode, BlockPermutation } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, cmd, Y, FLOOR_Y, ZONES, spawnSim, input, scriptedStart, scriptedEnd, drive, press, confirmYes,
    hasKey, findKey, captureStart, captureEnd, proveCapture, captured, actionbarWith, CAPTURE, proveChat, chatWith, chats, CHAT, persist,
    forms as recordedForms,
} from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, give, exposedFilm, header as frameHeader, SHOT, openFrame, listedMobs, developedOf, pictureOf, checkSnapshot } from "./e2e_fixtures.js";
import { __captureTest } from "./engine/capture_engine.js";
import { SHUTTER_SOUND, WINDER_SOUND } from "./engine/capture_area.js";
import { getViewer } from "./engine/viewer_engine.js";
import { __vf } from "./engine/vf_engine.js";
import { decodeStoreFrame, decodeSnapshot, utf8Bytes, SNAPSHOT_IDS, storeRecordParts, encodeStoreFrame, encodeSnapshotP2, reduceCodes, P2_LADDER, photoFrameRecordMax } from "./core/codec.js";
import { snapshotSnap } from "./core/darkroom.js";
import { readFrame, rollInfo, deleteRoll } from "./core/film_store.js";
import { develop } from "./core/develop.js";
import { tcText, parsePicture } from "./core/glyphs.js";
import { PICTURE_MARKERS } from "./core/ui_codes.js";
import { FRAME_BLOCK, frameKey as photoFrameKey, readRecord } from "./core/frames.js";
import { CAM_DP, ITEM_CAMERA, ITEM_EXPOSED, ITEM_FILM } from "./core/item_data.js";
import { kindOf, KIND_BLOCK, KIND_ENTITY, KIND_SKY } from "./core/pixel.js";
import { SHOT_GAP_TICKS, DEBOUNCE_TICKS, newPress, debounceInit } from "./core/press.js";
import { JOB_WATCHDOG_TICKS, JOB_MAX_TICKS, PLAYER_CAPTURES_MAX, DEVELOP_TURN_TICKS } from "./core/queue.js";
import { defaults } from "./core/settings.js";

const Z = ZONES.darkroom;
const FLOOR = FLOOR_Y;
const TABLE = "filmcam:darkroom_table";
const DIM = "minecraft:overworld";
/** The stage (see the header): two photographers 4 blocks apart, the wall 13 blocks south of them. */
export const S = Object.freeze({ ax: Z.x0 + 14, bx: Z.x0 + 18, z: Z.z0 + 3, wallZ: Z.z0 + 16 });
/** Between two presses of one player: past the press debounce (10 quiet ticks) and the shot gap (12). */
export const PRESS_GAP = SHOT_GAP_TICKS + 1;
export const K = {
    menuTitle: "filmcam.msg.menu.title", menuExposing: "filmcam.msg.menu.exposing", menuFilm: "filmcam.msg.menu.film", menuFrames: "filmcam.vf.menu_frames",
    menuEject: "filmcam.msg.menu.btn.eject", ejectYes: "filmcam.msg.eject.yes",
    done: "filmcam.msg.shot.done", busy: "filmcam.msg.shot.busy", loaded: "filmcam.msg.film.loaded", finished: "filmcam.msg.film.finished",
    ejectedShot: "filmcam.film.ejected_shot",
    next: "filmcam.msg.viewer.btn.next", prev: "filmcam.msg.viewer.btn.prev", details: "filmcam.msg.viewer.btn.details", take: "filmcam.msg.viewer.btn.take",
    picture: "filmcam.msg.menu.btn.picture", again: "filmcam.viewer.again", exposing: "filmcam.viewer.exposing", developed: "filmcam.viewer.developed",
    viewerTitle: "filmcam.viewer.title", snapshot: "Snapshot",
    table: "DarkroomTable", camFilm: "filmcam.dark.cam_film", film: "filmcam.msg.dark.film", develop: "filmcam.msg.dark.btn.develop",
    processFrames: "filmcam.dark.process_frames", wait: "filmcam.dark.wait", nothing: "filmcam.dark.nothing", developing: "filmcam.msg.dark.developing",
    developingPaused: "filmcam.dark.developing_paused",
    darkDone: "filmcam.msg.dark.done", changed: "filmcam.msg.dark.changed", blank: "filmcam.msg.dark.blank",
};

// ── small helpers ──────────────────────────────────────────────────────────────
const items = () => M.ctx.items;
export const inv = (sim) => sim.getComponent("minecraft:inventory").container;
export const camAt = (sim, slot = 0) => items().readCam(items().slot(sim, slot));
const isUp = (sim) => M.ENGINE.viewfinder.isRaised(sim);
export const jobsOf = (sim) => M.ctx.queue.jobsOf(sim.id);
const capturesOf = (roll) => M.ctx.queue.jobs().filter((j) => j.kind === "capture" && j.data?.roll === roll);
export const queueEmpty = (timeout = 1500) => waitFor(() => M.ctx.queue.status().size === 0, timeout, 1);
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
/** A picture page drawn under the marker of a picture `w` glyphs wide (the RP's label pair of that width), then '§r'. */
const isPic = (f, w) => f?.title?.rawtext?.[0]?.text === `${PICTURE_MARKERS[w]}§r`;
/** A negative's page: a new frame's negative is 160×120 whichever core shot it (the fixtures' SHOT, NEGATIVE_SIZE). */
const is160 = (f) => isPic(f, 160);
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
export function snapshotsOf(sim) {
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
export function stored(roll, i) {
    const raw = readFrame(M.ctx.store, roll, i);
    if (typeof raw !== "string") return null;
    const dec = decodeStoreFrame(raw);
    let px = "";
    try { px = String(JSON.parse(raw).px ?? "").slice(0, 3); } catch { /* a multi-part record is one JSON once joined */ }
    return { raw, ok: dec.ok === true, header: dec.ok ? dec.header : undefined, words: dec.ok ? dec.words : undefined, reason: dec.ok ? undefined : dec.reason, px, bytes: utf8Bytes(raw), parts: storeRecordParts(raw).length };
}
/** A store record of today's shutter: SHOT's form and size, the photographer's. */
export const isShotFrame = (f, name) => !!f && f.ok && f.px === SHOT.px && f.header.w === SHOT.w && f.header.h === SHOT.h && (SHOT.film ? f.header.set !== undefined : f.words.length === SHOT.w * SHOT.h) &&
    (name === undefined || f.header.by === name);
/** The store records of frames, as they are: what their snapshots are compared with once the development deleted them. */
export const rawsOf = (roll, indices) => new Map(indices.map((i) => [i, readFrame(M.ctx.store, roll, i)]));
/** The fine body of a frame's negative, from its store record. */
async function negativeOf(raw) {
    const p = await developedOf(raw, "negative");
    return p ? tcText(p.codes, p.w, p.h) : "no record";
}
const negativeBody = (roll, i) => negativeOf(readFrame(M.ctx.store, roll, i));
const sameCodes = (a, b) => !!a && !!b && a.length === b.length && a.every((v, k) => v === b[k]);
/** Every snapshot item compared with the development of its frame's record (`want`: rawsOf, watchRecords). */
export async function snapshotChecks(snaps, want, process) {
    const out = [];
    for (const s of snaps) out.push(await checkSnapshot(s, (fr) => want.get(fr), process));
    return out;
}

// ── the stage ──────────────────────────────────────────────────────────────────
/** @type {any[]} */
let mobs = [];
export function buildStage() {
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
export function clearStage() {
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
export const removeBlock = (pos) => { try { dim.setBlockType(pos, "minecraft:air"); } catch { /* */ } };
export const tapTable = (sim, slot, pos) => sim.useItemInSlotOnBlock(slot, pos, Direction.North, { x: 0.5, y: 0.5, z: 0 });

// ── the real shutter ───────────────────────────────────────────────────────────
/** A simulated player that stood still long enough for the location ring (spec §2: 8 ticks of history). */
export async function photographer(name, x, mode = GameMode.Survival) {
    const sim = spawnSim(name, x, S.z, 0, mode);
    try { M.ctx.prefs.set(sim, "tier", undefined); } catch { /* a fresh sim has none */ }
    await sleep(14);
    return sim;
}
/** A real press with the lowered camera in slot 0: the raise; then past the shutter guard (10 ticks) and the debounce. */
export async function raise(sim) {
    sim.useItemInSlot(0);
    const up = !!(await waitFor(() => isUp(sim), 12, 1));
    if (up) await sleep(DEBOUNCE_TICKS + 2);
    return up;
}
/** Jump lowers the camera (the input seam: a simulated player has no buttons). */
export async function lower(sim) {
    input.jump(sim);
    await sleep(2);
    return !isUp(sim);
}
/**
 * The Shoot button (a real itemUse with the raised camera in slot 0). Returns the frame index the camera reserved for
 * it, or -1 when no frame was taken ('Camera busy', the shot gap …) — read 2 ticks later, which belong to the caller's
 * pace.
 */
export async function shoot(sim) {
    const before = camAt(sim)?.film;
    sim.useItemInSlot(0);
    await sleep(2);
    const f = camAt(sim)?.film;
    if (!f) return -1;
    return !before || f.roll !== before.roll || f.n === before.n + 1 ? f.n - 1 : -1;
}
/** n frames in a row, one press per PRESS_GAP ticks; a refused press ('Camera busy' past three pending) is repeated. */
export async function shootN(sim, n, o = {}) {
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
export const hold = (job, ticks = 300) => { job.data.holdUntil = system.currentTick + ticks; };
export const release = (...jobs) => { for (const j of jobs) if (j?.data) j.data.holdUntil = 0; };

/**
 * A sampler of the server while captures run: one entry per tick (wall clock, the queue's last slice), and every
 * finished capture (engine/capture_area.js last) with its job's script time (the queue adds a job's slices to its
 * stats at the release: the growth of stats.capture.ms at that tick is that job's).
 */
export function startSampler() {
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
                roll: l.roll, i: l.i, outcome: l.outcome, jobTicks: l.ticks, shutterToStored: l.endTick - l.shutterTick, endTick: l.endTick, wallMs: l.ms,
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
test("flow: the main story through the real shutter — three quick frames (all accepted, records of today's shutter, in order) → the camera menu's [View frames] while two still expose ('Being exposed…', [Look again], the stored one's negative under the 160-wide marker) → the Darkroom Table with the camera in hand (three snapshots = the developments of the stored frames, the film stays, dev marks) → the snapshot viewer → a Photo Frame → the roll's last nine frames → the rewind (an Exposed Film carrying the dev marks) → its negatives ('Developed' for those) → the table with the film (the rest) → the film gone, nothing left in the store", async () => {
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
        info("a shot of this build", SHOT);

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
        const loadedLeft = actionbarWith(from, sim.name, K.loaded).map((c) => argsOf(findKey(c.value, K.loaded))[0]);
        check("'Click! Film loaded ∙ frames left: 11' for the first (v0.2 texts round: that press took frame 1 — it says 'Click!' too), 'Click! Frames left: 10' and 9 for the others",
            loadedLeft.length >= 1 && loadedLeft.every((n) => n === "11") && clicks.includes("10") && clicks.includes("9") && !clicks.includes("11"), { loadedLeft, clicks });
        const snd = captured(from, sim.name, "sound");
        check("three shutter sounds and three winders (the roll is not full)", snd.filter((c) => c.value === SHUTTER_SOUND).length === 3, snd.map((c) => c.value));
        await sleep(12);
        check("…the winder after each", captured(from, sim.name, "sound").filter((c) => c.value === WINDER_SOUND).length === 3, captured(from, sim.name, "sound").map((c) => c.value));
        check("no 'Camera busy' on the way", actionbarWith(from, sim.name, K.busy).length === 0);
        check("Jump lowers the camera", await lower(sim));
        const f0 = await waitFor(() => stored(roll, 0), 600, 2);
        check("frame 1 is stored while frames 2 and 3 are still in the queue: a record of today's form and size, the photographer's, one world property", isShotFrame(f0, sim.name) && f0.parts === 1 &&
            capturesOf(roll).length === 2 && !stored(roll, 1) && !stored(roll, 2), f0 && { px: f0.px, w: f0.header?.w, h: f0.header?.h, bytes: f0.bytes, parts: f0.parts, pending: capturesOf(roll).map((j) => j.data.i) });
        const kinds = { sky: 0, block: 0, entity: 0 };
        const open0 = f0?.ok ? await openFrame(f0.raw) : undefined, all0 = SHOT.w * SHOT.h;
        for (const w of open0?.words ?? []) { const k = kindOf(w); if (k === KIND_SKY) kinds.sky++; else if (k === KIND_BLOCK) kinds.block++; else if (k === KIND_ENTITY) kinds.entity++; }
        check("the picture has sky above the wall, blocks, and the mobs (the header counts them)", kinds.sky > all0 / 20 && kinds.block > all0 / 4 && kinds.entity + listedMobs(open0) > 0 && (f0?.header?.mobs ?? []).length >= 2,
            { kinds, listed: listedMobs(open0), mobs: f0?.header?.mobs, top: (f0?.header?.top ?? []).slice(0, 4) });
        info("the first frame of the story", { bytes: f0?.bytes, parts: f0?.parts, kinds, mobs: f0?.header?.mobs, reach: f0?.header?.reach, captureMs: f0?.header?.ms, last: area()?.last && { ticks: area().last.ticks, rays: area().last.stats?.casts, copied: area().last.stats?.copied, throws: area().last.stats?.throws } });

        // ── 2. the camera menu's [View frames] while two frames still expose ──
        input.sneaking(sim, true);
        await sleep(PRESS_GAP);
        const rv = await drive(async () => { sim.useItemInSlot(0); }, [press(K.menuFrames), press(K.next), press(K.again), press(K.next)], 30);
        input.sneaking(sim, false);
        const v = shownTo(rv, sim);
        check("Sneak + Aim: the camera menu says 'Film: 3/12 …' and 'The last frames are still being exposed …', offers [View frames] first and no [Eject film]", hasKey(v[0]?.title, K.menuTitle) && hasKey(v[0]?.body, K.menuFilm) && hasKey(v[0]?.body, K.menuExposing) &&
            buttonKeys(v[0])[0] === K.menuFrames && !buttonKeys(v[0]).includes(K.menuEject), { body: v[0]?.body, buttons: buttonKeys(v[0]) });
        check("[View frames] → frame 1: its negative, drawn under the 160-wide picture marker ('Frame 1/12 ∙ 1×')", is160(v[1]) && JSON.stringify(argsOf(captionOf(v[1]?.title))) === '["1","12","1×"]', { title: v[1]?.title, picture: parsePicture(typeof v[1]?.body === "string" ? v[1].body : "") && { ...parsePicture(v[1].body), values: undefined } });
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
        // (compared only now: making a negative again takes the test some ticks, and frames 2 and 3 were held)
        check("…and that page was exactly the negative of the stored frame", v[1]?.body === await negativeBody(roll, 0));
        check("all three frames are stored in order: records of today's form and size, indices 0 1 2, the roll's next 3", isShotFrame(f1, sim.name) && isShotFrame(f2, sim.name) &&
            JSON.stringify([...(rollInfo(M.ctx.store, roll)?.frames ?? [])].sort()) === "[0,1,2]" && rollInfo(M.ctx.store, roll)?.next === 3, rollInfo(M.ctx.store, roll) && { frames: [...rollInfo(M.ctx.store, roll).frames], next: rollInfo(M.ctx.store, roll).next });
        check("each header carries its own shutter tick (the pose of its press, 13 ticks apart), in order", !!f0 && !!f1 && !!f2 && f0.header.tick < f1.header.tick && f1.header.tick < f2.header.tick &&
            f2.header.tick - f1.header.tick === PRESS_GAP, { header: [f0?.header?.tick, f1?.header?.tick, f2?.header?.tick], presses: pressTicks });
        info("the three records", [f0, f1, f2].map((f) => f && { bytes: f.bytes, parts: f.parts, ms: f.header?.ms }));
        check("[Look again] once the frame is stored: 'Being exposed…' turned into its negative under the 160-wide marker", late.length >= 2 && hasKey(late[0]?.body, K.exposing) && is160(late[1]) &&
            late[1].body === await negativeBody(roll, 1) && M.ctx.queue.status().size === 0, { pages: late.length, second: late[1]?.title, queue: M.ctx.queue.status().size });

        // ── 4. the Darkroom Table with the camera in hand ──
        const want = rawsOf(roll, [0, 1, 2]);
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
        info("developing three frames in the camera (emulated BDS)", { ...dev.stop(), lastFrame: M.ENGINE.darkroom.status().last });
        const snaps = snapshotsOf(sim);
        const res = await snapshotChecks(snaps, want);
        check(`three snapshots: ${SHOT.format}, ${SHOT.pw}×${SHOT.ph}, within that format's cap, each exactly the development of its stored frame`, snaps.length === 3 && res.every((x) => x.ok) && JSON.stringify(res.map((x) => x.fr).sort()) === "[0,1,2]", res.map((x) => x.detail));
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
        const pic0 = await pictureOf(s0), body0 = pic0 ? tcText(pic0.codes, pic0.w, pic0.h) : "no picture";
        sim.selectedSlotIndex = s0.slot;
        await sleep(PRESS_GAP);
        const rs = await drive(async () => { sim.useItemInSlot(s0.slot); }, [press(K.details)], 30);
        const sv = shownTo(rs, sim);
        check(`Look with the snapshot: titled 'Snapshot' under the ${SHOT.pw}-wide marker, the body = its ${SHOT.ph} rows of ${SHOT.pw} true-colour glyphs`, isPic(sv[0], SHOT.pw) && captionOf(sv[0]?.title)?.translate === K.snapshot &&
            pic0?.w === SHOT.pw && pic0.h === SHOT.ph && sv[0]?.body === body0, { title: sv[0]?.title, picture: parsePicture(typeof sv[0]?.body === "string" ? sv[0].body : "") && { ...parsePicture(sv[0].body), values: undefined } });
        check("[Details]: the caption card (who, where, 'Full color ∙ Plain view ∙ 1×')", hasKey(sv[1]?.body, "filmcam.msg.caption.by") && hasKey(sv[1]?.body, "filmcam.process.color") && hasKey(sv[1]?.body, "filmcam.mode.plain"), sv[1]?.body);

        // ── 6. a Photo Frame ──
        dim.setBlockType(wallPos, "minecraft:stone");
        dim.getBlock(framePos)?.setPermutation(BlockPermutation.resolve(FRAME_BLOCK, { "minecraft:block_face": "north", "filmcam:pic": 0 }));
        await sleep(PRESS_GAP);
        sim.useItemInSlotOnBlock(s0.slot, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 });
        await waitFor(() => M.ctx.frames.index.has(fkey), 30, 1);
        const rawRec = M.ctx.kv.get(fkey);
        const rec = readRecord(rawRec);
        check("the snapshot hangs in the Photo Frame: a record with its picture, within the cap of its format, the item left the inventory", !!rec && rec.pic === s0.pic && utf8Bytes(String(rawRec)) <= photoFrameRecordMax(rec.pic) &&
            snapshotsOf(sim).length === 2, { bytes: typeof rawRec === "string" ? utf8Bytes(rawRec) : rawRec, snaps: snapshotsOf(sim).length });
        sim.selectedSlotIndex = 2; // a dye: 'anything else' opens the frame
        await sleep(PRESS_GAP);
        const rf = await drive(async () => { sim.useItemInSlotOnBlock(2, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 }); }, [press(K.take)], 30);
        const fv = shownTo(rf, sim)[0];
        check("a tap on the full frame opens it: the same picture under its width's marker, [Take the snapshot] first", isPic(fv, SHOT.pw) && fv.body === body0 && buttonKeys(fv)[0] === K.take, { title: fv?.title, buttons: buttonKeys(fv) });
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
        await queueEmpty(2400);
        const fillStats = fillS.stop();
        const want2 = rawsOf(roll, [3, 4, 5, 6, 7, 8, 9, 10, 11]);
        const frames9 = [3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => stored(roll, i));
        check("frames 4 … 12 are stored under the roll: nine records of today's form and size", frames9.every((f) => isShotFrame(f, sim.name)), frames9.map((f) => f && { ok: f.ok, px: f.px, w: f.header?.w, bytes: f.bytes }));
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
            argsOf(captionOf(nv[k]?.title))[0] === String(k + 1)) && is160(nv[3]) && nv[3].body === await negativeBody(roll, 3) && rn.errors.length === 0, nv.map((x) => JSON.stringify(x.title).slice(0, 90)));
        check("…and [Previous] goes back to a 'Developed' page", hasKey(nv[4]?.body, K.developed), nv[4]?.body);

        // ── 9. the Darkroom Table with the film develops the rest ──
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const rd = await drive(async () => { tapTable(sim, film.slot, tablePos); }, [press(K.develop)], 5);
        const d2 = shownTo(rd, sim)[0];
        check("a tap with the film: D1 'Exposed Film ∙ frames: 9 ∙ <name>', [Develop snapshots: 9]", JSON.stringify(argsOf(findKey(d2?.body, K.film))) === JSON.stringify(["9", sim.name]) && argsOf(d2?.buttons?.[0]?.text)[0] === "9", { body: d2?.body, buttons: buttonKeys(d2) });
        const dev9 = startSampler();
        await queueEmpty(4000);
        await sleep(12);
        info("developing nine frames of the film (emulated BDS)", { ...dev9.stop(), lastFrame: M.ENGINE.darkroom.status().last });
        const all = snapshotsOf(sim);
        const res9 = await snapshotChecks(all.filter((s) => decodeSnapshot(s.snap, s.pic).snap?.fr >= 3), want2);
        check("nine more snapshots (twelve in all): each exactly the development of its stored frame", all.length === 12 && res9.length === 9 && res9.every((x) => x.ok), res9.filter((x) => !x.ok).map((x) => x.detail));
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


/** Keep each frame's store record the moment it appears (the darkroom deletes it at its commit): i → the record. */
function watchRecords(roll, indices) {
    const want = new Map();
    const id = system.runInterval(() => {
        for (const i of indices) {
            const raw = want.has(i) ? undefined : readFrame(M.ctx.store, roll, i);
            if (typeof raw === "string") want.set(i, raw);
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
test("flow: the shot gap (v0.2) — a double tap on a block within reach takes ONE frame (the second tap, 10 ticks later, passes the press debounce — a first event, or 10 quiet ticks: v0.1.x took a second frame — and the shot gap drops it; were it dropped by the debounce on some build: an info line), the Shoot button 10 ticks after a shot passes the debounce and takes none (v0.1.x: a second frame) — the gap's proof on every build — silently: no sound, no message, nothing consumed; past the gap the next press shoots; three deliberate shots in two seconds are three frames", async () => {
    const name = "ff_gap";
    // every raw press event of the photographer the press router sees (engine/press_engine.js): the block before-event
    // as its LAST subscriber sees it (after the router set ev.cancel) and the Shoot button's after.itemUse
    const raw = [];
    const onTap = world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
        try {
            if (ev.player.name === name) raw.push({ tick: system.currentTick, src: "block", first: ev.isFirstEvent, cancel: ev.cancel });
        } catch { /* a read failed: the checks see no entry */ }
    });
    const onUse = world.afterEvents.itemUse.subscribe((ev) => {
        try {
            if (ev.source.name === name) raw.push({ tick: system.currentTick, src: "use" });
        } catch { /* a read failed: the checks see no entry */ }
    });
    const taps = { filter: (/** @type {(t: any) => boolean} */ f) => raw.filter((t) => t.src === "block" && f(t)) };
    /**
     * Does this raw event pass the press debounce — the router's own rule (core/press.js newPress) over every raw event
     * of the photographer before it, in order: a first event, or DEBOUNCE_TICKS quiet ticks? Only a press that passes
     * reaches the shot gap; one that does not is dropped by the debounce, whatever the gap says.
     */
    const passes = (/** @type {any} */ e) => {
        let deb = debounceInit();
        for (const x of raw) {
            const d = newPress(deb, x.tick, x.src === "block" ? x.first === true : undefined);
            deb = d.state;
            if (x === e) return d.counts;
        }
        return false;
    };
    const seenSince = (/** @type {number} */ t0) => raw.filter((t) => t.tick >= t0 - DEBOUNCE_TICKS).map((t) => [t.tick - t0, t.src, t.src === "block" ? t.first : "-"]);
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
        // once per 10 ticks (a burst at +0, +2 … +10 fired the before-event at +0 and +10 only, BDS 1.26.66.1). On
        // 1.26.66.1 the one at +10 is a FIRST event; BDS 1.26.30.5 reports both taps with isFirstEvent false, but the one
        // at +10 comes after 10 quiet ticks (no other raw event between them: measured 2026-12-17) — either way the
        // router's debounce counts it (v0.1.x: a second frame) and the shot gap drops it. The premise is checked with the
        // router's own rule over the raw events seen (passes): a build whose debounce dropped the tap itself would make
        // this part prove nothing about the gap — an info line then, and part (b) proves the gap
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
        const gapSawIt = pair.length === 2 && passes(pair[1]);
        if (gapSawIt) {
            check("…the second one, 10 ticks after the shot, passed the press debounce (what took a second frame in v0.1.x): it is the shot gap that must drop it", pair[1].tick - tA < SHOT_GAP_TICKS,
                { taps: pair.map((t) => [t.tick - tA, t.first]), rawEvents: seenSince(tA) });
            if (pair[1].first !== true) {
                info("THE SHOT GAP'S DOUBLE TAP ON THIS BUILD: the taps come with isFirstEvent false — the second passed the press debounce by its 10 quiet ticks, so the shot gap is what dropped it (part (b), the Shoot button, proves the gap as well)", { taps: pair.map((t) => [t.tick - tA, t.first]), rawEvents: seenSince(tA) });
            }
        } else {
            info("THE SHOT GAP'S DOUBLE TAP ON THIS BUILD: the second tap came with isFirstEvent false and fewer than 10 quiet ticks — the press debounce dropped it before the shot gap could (one frame either way); part (b), the Shoot button, proves the gap", { taps: pair.map((t) => [t.tick - tA, t.first]), rawEvents: seenSince(tA) });
        }
        check(`ONE frame was taken: the camera counts n 1, one capture job, one shutter sound (${gapSawIt ? "the shot gap" : "the press debounce"} dropped the second tap)`, camA?.film?.n === 1 && jobsOf(sim).length + (stored(roll, 0) ? 1 : 0) === 1 && shutters(from) === 1,
            { n: camA?.film?.n, jobs: jobsOf(sim).length, shutters: shutters(from) });
        check("the dropped tap was silent: no 'Camera busy', no second 'Click!', no Film Roll used", !said(from).includes("busy") && counts(sim)[ITEM_FILM] === 1, { said: [...new Set(said(from))], rolls: counts(sim)[ITEM_FILM] });
        await sleep(8); // 20 ticks after the shot, 10 after the dropped tap
        tap();
        await sleep(3);
        check("a tap past the gap shoots again: n 2", camAt(sim)?.film?.n === 2 && shutters(from) === 2, { n: camAt(sim)?.film?.n, shutters: shutters(from), taps: taps.filter((t) => t.tick >= tA).map((t) => [t.tick - tA, t.first]) });
        await sleep(10);
        check("the winder of each accepted shot played, none for the dropped tap", captured(from, sim.name, "sound").filter((c) => c.value === WINDER_SOUND).length === 2);
        await queueEmpty();

        // (b) the Shoot button: 10 quiet ticks re-arm it (the press debounce) — within the gap it takes no frame. This is
        // the gap's proof on every build: the press passes the debounce (checked with the router's own rule over the raw
        // events seen), so nothing but the shot gap can drop it
        await sleep(PRESS_GAP);
        from = CAPTURE.calls.length;
        const tB = system.currentTick;
        check("the Shoot button takes frame 3", (await shoot(sim)) === 2, camAt(sim)?.film);
        await sleep(DEBOUNCE_TICKS - 2); // the button again exactly 10 ticks after the shot
        const tAgain = system.currentTick;
        const again = await shoot(sim);
        const useAgain = raw.find((t) => t.src === "use" && t.tick >= tAgain);
        check("the button 10 ticks after the shot passed the press debounce (10 quiet ticks: the router's rule over every raw event seen) — so only the shot gap can drop it", !!useAgain && passes(useAgain) && useAgain.tick - tB < SHOT_GAP_TICKS,
            { rawEvents: seenSince(tB) });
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
        check("seven frames are in the store — one per accepted press, none for a dropped one", frames.every((f) => isShotFrame(f, sim.name)) && rollInfo(M.ctx.store, roll)?.next === 7 && camAt(sim)?.film?.n === 7,
            { next: rollInfo(M.ctx.store, roll)?.next, n: camAt(sim)?.film?.n });
    } finally {
        world.beforeEvents.playerInteractWithBlock.unsubscribe(onTap);
        world.afterEvents.itemUse.unsubscribe(onUse);
        captureEnd();
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

// ── the awkward moments ────────────────────────────────────────────────────────
test("flow: [Develop] at the table while the player's own three frames still expose — no 'Camera busy': D1 plans them ('frames: 3', [Develop snapshots: 3]), the job queues behind the captures ('Developing… wait for the snapshots'), nothing is consumed until it commits; then three snapshots; a tap a few seconds later: 'Nothing to develop yet'", async () => {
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
        watch = watchRecords(roll, [0, 1, 2]);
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
        const res = await snapshotChecks(snaps, watch.want);
        check("when the frames were stored the job developed all three: snapshots = the developments of the stored frames", snaps.length === 3 && res.every((x) => x.ok) &&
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

test("flow: the eject while frames still expose — the camera menu shows 'Film: 2/12 …' with 'The last frames are still being exposed …' and no [Eject film], ENGINE.film.eject answers 'Camera busy' (nothing moves); once they are stored the menu's [Eject film] asks ('Unshot frames are lost: 10') and gives an Exposed Film with both frames", async () => {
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
        check("the camera menu meanwhile: 'Film: 2/12 …' and 'The last frames are still being exposed …', [View frames], no [Eject film]", hasKey(menu?.body, K.menuFilm) && hasKey(menu?.body, K.menuExposing) && buttonKeys(menu).includes(K.menuFrames) && !buttonKeys(menu).includes(K.menuEject),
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
        check("both frames are in the store, records of today's form and size", isShotFrame(stored(roll, 0), sim.name) && isShotFrame(stored(roll, 1), sim.name));
    } finally {
        captureEnd();
        scriptedEnd();
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: a v0.1 roll shot on today — a camera from a 0.1.2 world (nine 80×60 W1 frames) takes its last three frames with today's shutter; the rewind waits for them (a press on the full roll: 'Camera busy'); ONE Exposed Film with both kinds: each negative under its own size's marker, the darkroom develops all twelve (nine 80×60 and three 240×180 snapshots), the store ends empty", async () => {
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
        check(`the three new frames are ${SHOT.px} ${SHOT.w}×${SHOT.h} beside the nine W1 80×60 ones`, [9, 10, 11].every((i) => isShotFrame(stored(roll, i), sim.name)) && [0, 4, 8].every((i) => stored(roll, i)?.px === "W1:"));
        const want = rawsOf(roll, [...Array(12).keys()]);
        sim.selectedSlotIndex = film.slot;
        await sleep(PRESS_GAP);
        const rn = await drive(async () => { sim.useItemInSlot(film.slot); }, [press(K.prev), press(K.next)], 40);
        const nv = shownTo(rn, sim);
        check("its negatives: frame 1 (v0.1, 80×60) under the 80-wide marker, [Previous] → frame 12 (today's) under the 160-wide marker, each the frame's own negative", isPic(nv[0], 80) &&
            nv[0].body === await negativeBody(roll, 0) && is160(nv[1]) && nv[1].body === await negativeBody(roll, 11) && rn.errors.length === 0, nv.map((x) => JSON.stringify(x.title).slice(0, 90)));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const rd = await drive(async () => { tapTable(sim, film.slot, tablePos); }, [press(K.develop)], 5);
        check("the table: 'Exposed Film ∙ frames: 12', [Develop snapshots: 12]", argsOf(findKey(shownTo(rd, sim)[0]?.body, K.film))[0] === "12" && argsOf(shownTo(rd, sim)[0]?.buttons?.[0]?.text)[0] === "12", buttonKeys(shownTo(rd, sim)[0]));
        await queueEmpty(2400);
        await sleep(12);
        const snaps = snapshotsOf(sim), res = await snapshotChecks(snaps, want);
        const sizes = res.map((x) => `${x.fr}:${x.detail.picture?.join("x")}`).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
        check(`twelve snapshots, each the development of its frame at that frame's own size: nine 80×60, three ${SHOT.pw}×${SHOT.ph}`, snaps.length === 12 && res.every((x) => x.ok) &&
            JSON.stringify(sizes) === JSON.stringify([...Array(9).keys()].map((i) => `${i}:80x60`).concat([9, 10, 11].map((i) => `${i}:${SHOT.pw}x${SHOT.ph}`))), { sizes, bad: res.filter((x) => !x.ok).map((x) => x.detail) });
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
        const c = loadedCamera(sim, { shot: 9, w: 160, h: 120, slot: 0 }); // nine of v0.2's 160×120 frames already on the roll
        roll = c.roll;
        dyes(sim, 3);
        const want = rawsOf(roll, [...Array(9).keys()]);
        check("a real press raises the camera", await raise(sim));
        const shot = await shootN(sim, 3, { onShot(i, k) { if (k === 1) hold(jobsOf(sim)[0], 300); } });
        watch = watchRecords(roll, [9, 10, 11]);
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
        for (const [i, raw] of watch.want) want.set(i, raw);
        const snaps = snapshotsOf(sim);
        const res = await snapshotChecks(snaps, want);
        check("twelve snapshots: each the development of its frame — the three shot seconds ago included; never 'Something changed'", snaps.length === 12 && res.every((x) => x.ok) &&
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
        check("all three frames were stored while the photographer was away: today's form and size, theirs, in order", frames.every((f) => isShotFrame(f, leaverName)) && frames[0].header.tick < frames[1].header.tick &&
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
        const negs = [];
        for (const k of [0, 1, 2]) negs.push(await negativeBody(roll, k));
        check("[View frames]: three negatives under the 160-wide marker, none 'Being exposed…', none blank", opened === true && v.length === 3 && [0, 1, 2].every((k) => is160(v[k]) && v[k].body === negs[k]),
            v.map((x) => JSON.stringify(x.title).slice(0, 80)));
        check("the camera raises again", await raise(back));
        const next = await shoot(back);
        await queueEmpty();
        check("the next shot is frame 4 of the same roll (index 3), stored", next === 3 && isShotFrame(stored(roll, 3), back.name) && camAt(back)?.film?.n === 4, { next, n: camAt(back)?.film?.n });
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
        watch = watchRecords(roll, [0, 1, 2]);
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
        const res = await snapshotChecks(snaps, watch.want);
        check("three snapshots in the holder's inventory: the developments of the frames", snaps.length === 3 && res.every((x) => x.ok) && snapshotsOf(a).length === 0, res.map((x) => x.detail));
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
        check("…and shoots on: frame 4 (index 3) of the same roll, the holder's picture on the photographer's roll", next === 3 && isShotFrame(f3, b.name) && camAt(b)?.film?.n === 4 && camAt(b)?.film?.by === a.name, { next, by: f3?.header?.by, film: camAt(b)?.film });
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
        check("all six frames are stored, three on each roll, each its photographer's, of today's form and size", fa.every((f) => isShotFrame(f, a.name)) && fb.every((f) => isShotFrame(f, b.name)) && rollInfo(M.ctx.store, rollA)?.next === 3 &&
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

/** The numbers of 'Developing… N%' a player's actionbar showed since `from`, in order. */
const developingPercents = (from, name) => actionbarWith(from, name, K.developing).map((c) => parseInt(String(argsOf(findKey(c.value, K.developing))[0]), 10));
/**
 * Every progress line of a development since `from`, in order: { paused, v } — paused: 'Developing… N% ∙ paused while
 * frames finish' (the job stood aside for captures; v0.2 texts round), else the running 'Developing… N%'.
 */
const progressLines = (from, name) => captured(from, name, "actionbar").filter((c) => hasKey(c.value, K.developing) || hasKey(c.value, K.developingPaused)).map((c) => {
    const key = hasKey(c.value, K.developingPaused) ? K.developingPaused : K.developing;
    return { paused: key === K.developingPaused, v: parseInt(String(argsOf(findKey(c.value, key))[0]), 10) };
});
/** The paused form showed, never went back in number, and the running line came back after it (the last line is the running one). */
const pausedAndResumed = (seq) => seq.some((x) => x.paused) && seq.some((x, k) => !x.paused && k > 0 && seq[k - 1].paused) && seq.at(-1)?.paused === false && rising(seq.map((x) => x.v));
const rising = (list) => list.every((v, k) => Number.isFinite(v) && (k === 0 || v >= list[k - 1]));
/**
 * For each finished capture of the sampler, in the order they ran: the ticks from the moment it could have started —
 * its shutter, or the end of the capture before it — to its job's start. Captures first: 1 (the next tick boundary),
 * or up to a turn of the development more; the FIFO queue: the rest of the development.
 */
export const startDelays = (list) => list.map((c, k) => (c.endTick - c.jobTicks) - Math.max(c.endTick - c.shutterToStored, k > 0 ? list[k - 1].endTick : 0));
/** Watch the queue every tick while a development is in it: is it set aside while a capture holds the slot? */
export function watchDevelopment(dev) {
    const seen = { ticks: 0, aside: 0, asideWhileACaptureRuns: 0, activeWhileACaptureWaits: 0 };
    const id = system.runInterval(() => {
        const st = M.ctx.queue.status();
        const jobs = M.ctx.queue.jobs();
        if (!jobs.includes(dev)) return;
        seen.ticks++;
        if (st.aside?.jobId === dev.jobId) {
            seen.aside++;
            if (st.active?.kind === "capture") seen.asideWhileACaptureRuns++;
        }
        // read between two slices: a capture enqueued in this tick may still wait while the development holds the slot,
        // but never one that was already waiting a tick ago
        if (st.active?.jobId === dev.jobId && jobs.some((j) => j.kind === "capture" && j.startedTick === undefined && j.enqueuedTick < system.currentTick - 1) &&
            !(dev.turnUntil !== undefined && system.currentTick < dev.turnUntil)) seen.activeWhileACaptureWaits++;
    }, 1);
    return { seen, stop: () => system.clearRun(id) };
}

test("flow: shots while a development runs (captures before developments) — the developer's own two frames and another player's three are each finished while the development of the camera's nine frames stands aside: every press is taken at once, the frames are stored in the order of the presses and BEFORE the development ends (the FIFO queue: after it), the first within its own capture's ticks of its shutter, none lost; the development is resumed, never started again (its progress line never goes back) and its commit marks the nine frames on the camera as it is THEN (n 11, the new frames' codes kept); the two new frames are the next development's; ticks from shutter to stored, the development's own and elapsed ticks, TPS and the longest tick against the FIFO queue's figures: an info line (emulated BDS, not the iPad)", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    let rollA, rollB, watch;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const b = spawnSim("ff_dev_b", S.bx, S.z, 0); // first: both have stood still long enough when A has
        const a = await photographer("ff_dev_a", S.ax);
        check("the harness observes both players' actionbar and chat", proveCapture(a) && proveCapture(b) && proveChat(a) && proveChat(b));
        rollA = loadedCamera(a, { shot: 9, w: 160, h: 120, slot: 0 }).roll; // nine of v0.2's 160×120 frames on the developer's roll
        dyes(a, 4);
        camera(b, { slot: 0 });
        filmRolls(b, 1, 1);
        const want = rawsOf(rollA, [...Array(9).keys()]);
        b.useItemInSlot(0);
        await waitFor(() => isUp(b), 12, 1);
        check("the other player's camera is raised", isUp(b));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        // the development runs at captureLoad light (5 ms a tick, read when the job starts): long enough for the presses
        // below whatever the host's speed; the captures run at the normal budget
        M.ctx.settings.save({ ...defaults(), captureLoad: "light" });
        const chat0 = chats.length, bar0 = CAPTURE.calls.length;
        await drive(async () => { tapTable(a, 0, tablePos); }, [press(K.develop)], 1);
        const dev = await waitFor(() => { const j = jobsOf(a).find((x) => x.kind === "develop"); return j && j.startedTick !== undefined ? j : undefined; }, 20, 1);
        M.ctx.settings.save(defaults());
        if (!check("the development of the camera's nine frames is running (the active job)", !!dev && dev.data.frames.length === 9 && M.ctx.queue.status().active?.jobId === dev.jobId, dev && { frames: dev.data.frames.length })) return;
        const devStarted = dev.startedTick;
        const sampler = startSampler();
        watch = watchDevelopment(dev);
        await sleep(DEBOUNCE_TICKS); // past the press debounce of the table tap
        check("the developer raises the camera while the development runs", await raise(a));
        // three rounds 13 ticks apart: the developer shoots in the first two (frames 10 and 11 — a third would fill the
        // roll), the other player in all three
        const pressTick = { a: [], b: [] };
        for (let k = 0; k < 3; k++) {
            if (k < 2) {
                pressTick.a.push(system.currentTick);
                a.useItemInSlot(0);
            }
            pressTick.b.push(system.currentTick);
            b.useItemInSlot(0);
            await sleep(PRESS_GAP);
        }
        rollB = camAt(b)?.film?.roll;
        const who = (j) => `${j.kind}:${j.playerId === a.id ? "A" : j.playerId === b.id ? "B" : "?"}`;
        const queued = M.ctx.queue.jobs().map(who);
        check("every press was taken at once (the instant shutter): the developer's camera counts n 11, the other player's n 3, nobody read 'Camera busy' — and the development is still in the queue (the premise of the checks below)",
            camAt(a)?.film?.n === 11 && camAt(b)?.film?.n === 3 && queued.includes("develop:A") && actionbarWith(bar0, a.name, K.busy).length === 0 && actionbarWith(bar0, b.name, K.busy).length === 0,
            { a: camAt(a)?.film?.n, b: camAt(b)?.film?.n, queued, busyA: actionbarWith(bar0, a.name, K.busy).length, busyB: actionbarWith(bar0, b.name, K.busy).length });
        const tDevEnd = await waitFor(() => (jobsOf(a).some((j) => j.kind === "develop") ? undefined : system.currentTick), JOB_MAX_TICKS * dev.data.frames.length, 1);
        await queueEmpty(2400);
        const tAll = system.currentTick;
        await sleep(12);
        watch.stop();
        const st = sampler.stop();
        const order = sampler.captures.map((c) => `${c.roll === rollA ? "A" : c.roll === rollB ? "B" : "?"}${c.i + 1}`);
        check("the captures ran in the order of the presses: A10 B1 A11 B2 B3", JSON.stringify(order) === '["A10","B1","A11","B2","B3"]' && sampler.captures.every((c) => c.outcome === "stored"), order);
        check("…and every one of them was stored BEFORE the development ended (the FIFO queue stored them after it)", tDevEnd !== undefined && sampler.captures.length === 5 && sampler.captures.every((c) => c.endTick < tDevEnd),
            { developmentEnded: tDevEnd, stored: sampler.captures.map((c) => c.endTick) });
        const delays = startDelays(sampler.captures);
        check(`no frame waited for the development: the first capture started within two ticks of its shutter (the development stood aside at the next tick boundary), every other within two ticks of the capture ahead of it or one turn of the development (${DEVELOP_TURN_TICKS} ticks) later`,
            delays.length === 5 && delays[0] <= 2 && delays.every((d) => d <= DEVELOP_TURN_TICKS + 2), { startDelays: delays, perCapture: sampler.captures.map((c) => [c.shutterToStored, c.jobTicks]) });
        check("the development stood aside while captures held the slot — never the active job while an older capture waited", watch.seen.asideWhileACaptureRuns > 0 && watch.seen.activeWhileACaptureWaits === 0 && dev.asideTicks > 0, watch.seen);
        const pct = developingPercents(bar0, a.name);
        check("…and was resumed, never started again: one start tick, 'Developing… N%' on the developer's actionbar never went back", dev.startedTick === devStarted && pct.length >= 3 && rising(pct) && pct[pct.length - 1] > pct[0],
            { startedTick: [devStarted, dev.startedTick], percents: pct.filter((v, k) => k === 0 || v !== pct[k - 1]) });
        const seq = progressLines(bar0, a.name);
        check("…while it stood aside the developer read 'Developing… N% ∙ paused while frames finish' (v0.2 texts round: a number standing still read as stuck), and the running line again once it resumed",
            pausedAndResumed(seq), seq.filter((x, k) => k === 0 || x.paused !== seq[k - 1].paused || x.v !== seq[k - 1].v));
        const snaps = snapshotsOf(a);
        const res = await snapshotChecks(snaps, want);
        check("the development committed: nine snapshots = the developments of the nine frames, 'Snapshots developed: 9', never 'Something changed'", snaps.length === 9 && res.every((x) => x.ok) &&
            (!CHAT.ok || chatWith(chat0, a.name, K.darkDone).length === 1) && actionbarWith(bar0, a.name, K.changed).length === 0, res.filter((x) => !x.ok).map((x) => x.detail));
        const camA = camAt(a);
        check("…and marked them on the camera as it was then: dev 0 … 8, n still 11 with the two new frames' codes — nothing of the shots was overwritten", camA?.film?.roll === rollA && camA.film.n === 11 &&
            JSON.stringify(camA.film.dev) === JSON.stringify([...Array(9).keys()]) && camA.film.m === "p1".repeat(11), camA?.film);
        const fa = [9, 10].map((i) => stored(rollA, i)), fb = [0, 1, 2].map((i) => stored(rollB, i));
        check("no frame was lost while the development ran: the developer's frames 10 and 11 and the other player's three are stored, each roll in the order of its presses", fa.every((f) => isShotFrame(f, a.name)) &&
            fb.every((f) => isShotFrame(f, b.name)) && fa[0].header.tick < fa[1].header.tick && fb[0].header.tick < fb[1].header.tick && fb[1].header.tick < fb[2].header.tick &&
            JSON.stringify([...(rollInfo(M.ctx.store, rollA)?.frames ?? [])].sort((x, y) => x - y)) === "[9,10]" && rollInfo(M.ctx.store, rollB)?.next === 3 &&
            chatWith(chat0, a.name, "filmcam.capture.lost").length === 0 && chatWith(chat0, b.name, "filmcam.capture.lost").length === 0,
            { a: fa.map((f) => f?.header?.tick), b: fb.map((f) => f?.header?.tick), framesA: [...(rollInfo(M.ctx.store, rollA)?.frames ?? [])] });
        check("each frame carries the pose of its own press (the shutter tick in its header)", fa[0]?.header?.tick >= pressTick.a[0] && fa[0].header.tick <= pressTick.a[0] + 2 &&
            fb[2]?.header?.tick >= pressTick.b[2] && fb[2].header.tick <= pressTick.b[2] + 2, { header: [fa[0]?.header?.tick, fb[2]?.header?.tick], presses: pressTick });
        const elapsed = tDevEnd !== undefined ? tDevEnd - devStarted : null;
        info("SHOTS DURING A DEVELOPMENT, captures first (nine 160×120 frames in the camera, the job at captureLoad light = 5 ms a tick; five captures at the normal budget; emulated BDS)", {
            perCapture: sampler.captures.map((c, k) => ({ frame: order[k], ticksFromShutterToStored: c.shutterToStored, jobTicks: c.jobTicks, scriptMs: c.scriptMs })),
            development: { ownTicks: elapsed === null ? null : elapsed - dev.asideTicks, ticksSetAside: dev.asideTicks, elapsedTicks: elapsed, ticksFromThePressToItsCommit: tDevEnd !== undefined ? tDevEnd - dev.enqueuedTick : null },
            ticksFromTheDevelopPressToTheLastFrameStored: Math.max(...sampler.captures.map((c) => c.endTick)) - dev.enqueuedTick, ticksUntilTheQueueWasEmpty: tAll - dev.enqueuedTick, tps: st.tps, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs, queueWatch: watch.seen,
            fifoQueueBefore: "v0.2.0 as first merged, five runs of this scene: 147–245 ticks from shutter to stored, behind a development of 145–194 job ticks",
        });
        check("the server kept ≥ 15 TPS meanwhile (a sanity bound on a shared test machine, not a budget)", st.tps >= 15, st);
        // the two frames shot meanwhile are the next development's
        await lower(a);
        a.selectedSlotIndex = 0;
        await sleep(PRESS_GAP);
        const r2 = await drive(async () => { tapTable(a, 0, tablePos); }, [], 5);
        const d2 = shownTo(r2, a)[0];
        check("the table again: 'Film in the camera ∙ frames: 2', [Develop snapshots: 2] — the frames shot during the development", JSON.stringify(argsOf(d2?.body?.rawtext?.[0])) === JSON.stringify(["2", a.name]) &&
            argsOf(d2?.buttons?.[0]?.text)[0] === "2" && buttonKeys(d2)[0] === K.develop, { first: d2?.body?.rawtext?.[0], buttons: buttonKeys(d2) });
    } finally {
        watch?.stop();
        captureEnd();
        scriptedEnd();
        try { M.ctx.settings.save(defaults()); } catch { /* the harness resets them too */ }
        removeBlock(tablePos);
        clearStage();
        for (const r of [rollA, rollB]) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
});

test("flow: a 12-frame development and the cameras (captures before developments) — while a film of twelve frames develops, the developer's own three quick shots with their camera are three frames (the FIFO queue counted the development among a player's three jobs: 'Camera busy' on the third) and the other player's five unhurried shots, one every second and a half, are all taken: nobody reads 'Camera busy' (FIFO: the other player after three, until the development ended); every frame is stored before the development ends, none waits for it longer than one turn; the development ends with the twelve snapshots develop() gives, started once; the numbers as an info line (emulated BDS, not the iPad)", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    const rolls = [];
    let watch;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const b = spawnSim("ff_twelve_b", S.bx, S.z, 0); // first: both have stood still long enough when A has
        const a = await photographer("ff_twelve_a", S.ax);
        check("the harness observes both players' actionbar and chat", proveCapture(a) && proveCapture(b) && proveChat(a) && proveChat(b));
        camera(a, { slot: 0, select: false });
        filmRolls(a, 1, 1);
        dyes(a, 3); // three portions: twelve frames in colour
        const film = exposedFilm(a, { frames: 12, modes: ["plain"], zooms: [1], w: 160, h: 120, slot: 5, select: true });
        rolls.push(film.roll);
        camera(b, { slot: 0 });
        filmRolls(b, 1, 1);
        const want = rawsOf(film.roll, [...Array(12).keys()]);
        b.useItemInSlot(0);
        await waitFor(() => isUp(b), 12, 1);
        check("the other player's camera is raised", isUp(b));
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        // the development at captureLoad light (5 ms a tick, read when the job starts): it lasts through every press
        // below whatever the host's speed; the captures run at the normal budget
        M.ctx.settings.save({ ...defaults(), captureLoad: "light" });
        const chat0 = chats.length, bar0 = CAPTURE.calls.length;
        await drive(async () => { tapTable(a, 5, tablePos); }, [press(K.develop)], 1);
        const dev = await waitFor(() => { const j = jobsOf(a).find((x) => x.kind === "develop"); return j && j.startedTick !== undefined ? j : undefined; }, 20, 1);
        M.ctx.settings.save(defaults());
        if (!check("the development of the film's twelve frames is running (the active job)", !!dev && dev.data.frames.length === 12 && M.ctx.queue.status().active?.jobId === dev.jobId, dev && { frames: dev.data.frames.length })) return;
        const devStarted = dev.startedTick;
        const sampler = startSampler();
        watch = watchDevelopment(dev);
        const developing = () => jobsOf(a).some((j) => j.kind === "develop");
        // the developer picks up their camera and shoots three frames in a row
        a.selectedSlotIndex = 0;
        await sleep(DEBOUNCE_TICKS);
        check("the developer raises their camera while the film develops", await raise(a));
        const own = [];
        for (let k = 0; k < 3; k++) {
            own.push({ i: await shoot(a), developing: developing(), jobs: jobsOf(a).map((j) => j.kind).sort().join("+") });
            await sleep(PRESS_GAP - 2);
        }
        const rollA = camAt(a)?.film?.roll;
        rolls.push(rollA);
        check("the developer's three quick shots are three frames (n 3), no 'Camera busy' — their development was in the queue at every press (the FIFO queue's limit of three jobs refused the third)",
            JSON.stringify(own.map((x) => x.i)) === "[0,1,2]" && own.every((x) => x.developing) && camAt(a)?.film?.n === 3 && actionbarWith(bar0, a.name, K.busy).length === 0,
            { own, n: camAt(a)?.film?.n, busy: actionbarWith(bar0, a.name, K.busy).length });
        await waitFor(() => capturesOf(rollA).length === 0, 900, 1);
        check("…and all three are stored while the development is still unfinished", [0, 1, 2].every((i) => isShotFrame(stored(rollA, i), a.name)) && developing(), { stored: [0, 1, 2].map((i) => !!stored(rollA, i)), developing: developing() });
        // the other player, unhurried: a frame every second and a half
        const guest = [];
        for (let k = 0; k < 5; k++) {
            const t = system.currentTick;
            const i = await shoot(b);
            guest.push({ i, tick: t, developing: developing(), pending: jobsOf(b).length });
            await sleep(28);
        }
        const rollB = camAt(b)?.film?.roll;
        rolls.push(rollB);
        check("the other player's five unhurried shots were all taken (n 5) and none read 'Camera busy' — the development was in the queue at every one of them (the FIFO queue: 'Camera busy' from the fourth, until the development ended)",
            JSON.stringify(guest.map((x) => x.i)) === "[0,1,2,3,4]" && guest.every((x) => x.developing) && camAt(b)?.film?.n === 5 && actionbarWith(bar0, b.name, K.busy).length === 0 &&
            Math.max(...guest.map((x) => x.pending)) < PLAYER_CAPTURES_MAX, { guest, n: camAt(b)?.film?.n, busy: actionbarWith(bar0, b.name, K.busy).length });
        const tDevEnd = await waitFor(() => (developing() ? undefined : system.currentTick), JOB_MAX_TICKS * dev.data.frames.length, 1);
        await queueEmpty(2400);
        await sleep(12);
        watch.stop();
        const st = sampler.stop();
        const mine = sampler.captures.filter((c) => c.roll === rollA), theirs = sampler.captures.filter((c) => c.roll === rollB);
        check("all eight frames are stored (each roll in order), every one before the development ended", mine.length === 3 && theirs.length === 5 && sampler.captures.every((c) => c.outcome === "stored") &&
            [0, 1, 2, 3, 4].every((i) => isShotFrame(stored(rollB, i), b.name)) && tDevEnd !== undefined && sampler.captures.every((c) => c.endTick < tDevEnd) &&
            chatWith(chat0, a.name, "filmcam.capture.lost").length === 0 && chatWith(chat0, b.name, "filmcam.capture.lost").length === 0,
            { developmentEnded: tDevEnd, stored: sampler.captures.map((c) => c.endTick), outcomes: sampler.captures.map((c) => c.outcome) });
        const delays = startDelays(sampler.captures);
        check(`no frame waited for the development: the developer's first capture started within two ticks of its shutter, every other within two ticks of its shutter or of the capture ahead of it, or one turn of the development (${DEVELOP_TURN_TICKS} ticks) later`,
            delays.length === 8 && delays[0] <= 2 && delays.every((d) => d <= DEVELOP_TURN_TICKS + 2), { startDelays: delays, perCapture: sampler.captures.map((c) => [c.shutterToStored, c.jobTicks]) });
        check("the development stood aside while captures held the slot — never the active job while an older capture waited (but in its turn)", watch.seen.asideWhileACaptureRuns > 0 && watch.seen.activeWhileACaptureWaits === 0 && dev.asideTicks > 0, watch.seen);
        const pct = developingPercents(bar0, a.name);
        const snaps = snapshotsOf(a);
        const res = await snapshotChecks(snaps, want);
        check("the development was resumed, never started again (one start tick, 'Developing… N%' never went back) and committed: twelve snapshots = the developments of the twelve frames, 'Snapshots developed: 12', never 'Something changed', the film and its roll gone",
            dev.startedTick === devStarted && pct.length >= 3 && rising(pct) && snaps.length === 12 && res.every((x) => x.ok) && (!CHAT.ok || chatWith(chat0, a.name, K.darkDone).length === 1) &&
            actionbarWith(bar0, a.name, K.changed).length === 0 && slotOf(a, ITEM_EXPOSED) < 0 && !rollInfo(M.ctx.store, film.roll),
            { startedTick: [devStarted, dev.startedTick], percents: pct.filter((v, k) => k === 0 || v !== pct[k - 1]), snaps: snaps.length, bad: res.filter((x) => !x.ok).map((x) => x.detail) });
        const elapsed = tDevEnd !== undefined ? tDevEnd - devStarted : null;
        info("A 12-FRAME DEVELOPMENT AND THE CAMERAS, captures first (twelve 160×120 frames, the job at captureLoad light = 5 ms a tick; the developer's three quick shots, then the other player's five, one every 30 ticks; emulated BDS)", {
            developersShots: mine.map((c) => ({ frame: c.i + 1, ticksFromShutterToStored: c.shutterToStored, jobTicks: c.jobTicks, scriptMs: c.scriptMs })),
            otherPlayersShots: theirs.map((c) => ({ frame: c.i + 1, ticksFromShutterToStored: c.shutterToStored, jobTicks: c.jobTicks, scriptMs: c.scriptMs })),
            development: { ownTicks: elapsed === null ? null : elapsed - dev.asideTicks, ticksSetAside: dev.asideTicks, elapsedTicks: elapsed }, tps: st.tps, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs, queueWatch: watch.seen,
        });
        check("the server kept ≥ 15 TPS meanwhile (a sanity bound on a shared test machine, not a budget)", st.tps >= 15, st);
    } finally {
        watch?.stop();
        captureEnd();
        scriptedEnd();
        try { M.ctx.settings.save(defaults()); } catch { /* the harness resets them too */ }
        removeBlock(tablePos);
        clearStage();
        for (const r of rolls) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
});

test("flow: a v0.1 camera at the table — a camera from a 0.1.2 world (nine 80×60 W1 frames, item data without dev marks) is developed IN the camera: nine P2 80×60 snapshots = develop() of the W1 frames, the film stays (n 9, dev 0 … 8), [View frames] reads 'Developed'; three more frames of today's on the same roll; the rewind's Exposed Film lists them (fr 9 … 11) and carries the nine marks; its negatives: 'Developed' for the v0.1 frames, the new ones under the 160-wide marker", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    let roll;
    scriptedStart();
    captureStart();
    try {
        buildStage();
        const sim = await photographer("ff_old_cam", S.ax);
        check("the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
        roll = loadedCamera(sim, { shot: 9, w1: true, slot: 0 }).roll;
        dyes(sim, 3);
        const cam0 = camAt(sim);
        const old0 = stored(roll, 0);
        check("a v0.1 camera: nine W1 80×60 records under its roll, no dev key in its item data", !!old0 && old0.ok && old0.px === "W1:" && old0.header.w === 80 && old0.header.h === 60 && cam0?.film?.n === 9 &&
            cam0.film.dev === undefined && !String(inv(sim).getItem(0)?.getDynamicProperty(CAM_DP)).includes('"dev"'), { px: old0?.px, film: cam0?.film });
        const want = rawsOf(roll, [...Array(9).keys()]);
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const chat0 = chats.length, bar0 = CAPTURE.calls.length;
        const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
        const d1 = shownTo(rt, sim)[0];
        check("a tap with the camera: D1 'Film in the camera ∙ frames: 9 ∙ <name>', [Develop snapshots: 9]", d1?.body?.rawtext?.[0]?.translate === K.camFilm && JSON.stringify(argsOf(d1.body.rawtext[0])) === JSON.stringify(["9", sim.name]) &&
            argsOf(d1?.buttons?.[0]?.text)[0] === "9" && rt.left === 0, { first: d1?.body?.rawtext?.[0], buttons: buttonKeys(d1) });
        await queueEmpty(2400);
        await sleep(12);
        const snaps = snapshotsOf(sim), res = await snapshotChecks(snaps, want), good = (x) => x.ok && x.detail.format === "P2" && x.detail.picture.join() === "80,60";
        const read = snaps.map((s) => decodeSnapshot(s.snap, s.pic));
        check("nine snapshots: each a P2 80×60 picture = develop() of its v0.1 frame; 'Snapshots developed: 9'", snaps.length === 9 && res.every(good) &&
            JSON.stringify(read.map((d) => d.snap?.fr).sort((p, q) => p - q)) === JSON.stringify([...Array(9).keys()]) && (!CHAT.ok || chatWith(chat0, sim.name, K.darkDone).length === 1) &&
            actionbarWith(bar0, sim.name, K.changed).length === 0, read.map((d) => (d.ok ? `${d.snap.fr}:${d.format}:${d.snap.h.w}x${d.snap.h.h}` : "bad")));
        const cam1 = camAt(sim);
        check("the film stays in the v0.1 camera: n 9, the nine codes kept, dev 0 … 8; the W1 records are deleted, the roll record stays (next 9)", cam1?.film?.roll === roll && cam1.film.n === 9 && cam1.film.m === cam0?.film?.m &&
            JSON.stringify(cam1.film.dev) === JSON.stringify([...Array(9).keys()]) && rollInfo(M.ctx.store, roll)?.frames.size === 0 && rollInfo(M.ctx.store, roll)?.next === 9 && storeKeysOf(roll).length === 1,
            { film: cam1?.film, keys: storeKeysOf(roll) });
        removeBlock(tablePos);
        await sleep(PRESS_GAP);
        let opened;
        const rv = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(sim); }, [press(K.prev)], 10);
        const v = shownTo(rv, sim);
        check("[View frames]: 'Developed' for frame 1 and (by [Previous]) frame 9, titled 'Frame i/12 ∙ 1×'", opened === true && hasKey(v[0]?.body, K.developed) && argsOf(captionOf(v[0]?.title))[0] === "1" &&
            hasKey(v[1]?.body, K.developed) && argsOf(captionOf(v[1]?.title))[0] === "9", v.map((x) => JSON.stringify(x.title).slice(0, 80)));
        // shooting goes on at the v0.2 size on the v0.1 roll
        check("a real press raises the camera", await raise(sim));
        const shot = await shootN(sim, 3);
        check("the roll's last three frames are taken: 10, 11, 12", JSON.stringify(shot.taken) === "[9,10,11]", shot);
        await queueEmpty(2400);
        const film = await waitFor(() => { const k = slotOf(sim, ITEM_EXPOSED); return k >= 0 ? { slot: k, data: items().readFilm(items().slot(sim, k)) } : undefined; }, 100, 1);
        check("the rewind: an Exposed Film of the roll with the three new frames to develop (fr 9 … 11) and the nine marks carried (dev 0 … 8), shot 12", film?.data?.roll === roll && film.data.shot === 12 &&
            JSON.stringify(film.data.fr) === "[9,10,11]" && JSON.stringify(film.data.dev) === JSON.stringify([...Array(9).keys()]) && camAt(sim)?.film === null, film?.data);
        check("the three new frames are records of today's form and size", [9, 10, 11].every((i) => isShotFrame(stored(roll, i), sim.name)));
        await lower(sim);
        // the film into the hand (the nine snapshots filled the hotbar: it landed in the inventory's second row)
        if (film.slot !== 1) inv(sim).swapItems(film.slot, 1, inv(sim));
        sim.selectedSlotIndex = 1;
        await sleep(PRESS_GAP);
        const rn = await drive(async () => { sim.useItemInSlot(1); }, [press(K.prev)], 40);
        const nv = shownTo(rn, sim);
        check("its negatives: frame 1 (developed in the camera) reads 'Developed', [Previous] → frame 12: its negative under the 160-wide marker", hasKey(nv[0]?.body, K.developed) && is160(nv[1]) &&
            nv[1].body === await negativeBody(roll, 11) && rn.errors.length === 0, nv.map((x) => JSON.stringify(x.title).slice(0, 90)));
    } finally {
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
}, { nocheats: true });

test("flow: a worst-case frame through the whole chain — 160×120 of noise: a store record in FOUR world properties (R1 cannot compress it) → its negative in [View frames] under the 160-wide marker → the Darkroom Table with the camera: a P2 snapshot reduced by the palette ladder to fit its 12,000 bytes → the snapshot viewer → a Photo Frame (its record within 12,288 bytes) → every part of the frame gone from the store; what the big single steps cost in this engine: an info line (emulated BDS, not the iPad)", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    const framePos = { x: S.ax, y: Y, z: S.z + 2 }, wallPos = { x: S.ax, y: Y, z: S.z + 3 };
    const fkey = photoFrameKey({ dim: DIM, ...framePos });
    let roll;
    scriptedStart();
    captureStart();
    try {
        clearStage();
        const sim = await photographer("ff_noise", S.ax);
        check("the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
        // two of v0.2's frames, of noise (no two neighbours alike: nothing for R1's runs, more colours than a palette holds)
        const hd = frameHeader({ mode: "plain", zoom: 1, by: sim.name, byId: sim.id, w: 160, h: 120 });
        const noise = (seed) => Uint32Array.from({ length: 160 * 120 }, (_, i) => Math.imul(i + seed, 2654435761) >>> 0);
        const words = [noise(1), noise(7)];
        const recs = words.map((w) => encodeStoreFrame(hd, w));
        roll = loadedCamera(sim, { records: recs, slot: 0 }).roll;
        dyes(sim, 2);
        const f0 = stored(roll, 0);
        const partKeys = M.ctx.kv.ids().filter((k) => k.startsWith(`filmcam:fr|${roll}|0`));
        const partBytes = partKeys.map((k) => utf8Bytes(String(M.ctx.kv.get(k))));
        check("the noise frame is a four-part R1 record — four world properties, each ≤ 27,000 bytes — and reads back word for word", !!f0 && f0.ok && f0.px === "R1:" && f0.parts === 4 && partKeys.length === 4 &&
            partBytes.every((b) => b <= 27000) && f0.header.w === 160 && f0.header.h === 120 && f0.words.every((x, i) => x === words[0][i]), f0 && { ok: f0.ok, reason: f0.reason, bytes: f0.bytes, parts: f0.parts, partBytes });
        if (!f0?.ok) return;
        // what the single big steps cost here (one run per tick; Date.now has 1-ms steps)
        const full = [0, 1].map((i) => { const d = decodeStoreFrame(recs[i]); return develop(d.words, d.header, "color"); });
        const tDecode = await timeIt(() => { decodeStoreFrame(recs[0]); }, 3);
        const tDevelop = await timeIt(() => { develop(f0.words, f0.header, "color"); }, 3);
        let enc;
        const tEncode = await timeIt(() => { enc = encodeSnapshotP2(snapshotSnap({ process: "color", roll, i: 0, header: f0.header, by: sim.name, byId: sim.id, day: 0 }), full[0]); }, 3);
        // [View frames]: the negative, developed in the viewer's own slices
        await sleep(PRESS_GAP);
        const v0 = getViewer().stats();
        const n0 = recordedForms.length, tp = system.currentTick;
        let opened;
        const driven = drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(sim); }, [press(K.next)], 40);
        const firstAt = await waitFor(() => (recordedForms.length > n0 ? system.currentTick : undefined), 200, 1);
        const rv = await driven;
        const v = shownTo(rv, sim);
        const v1 = getViewer().stats();
        check("[View frames]: both noise frames as their negatives under the 160-wide marker — 120 lines of 160 glyphs, exactly develop() of the joined record", opened === true && is160(v[0]) && v[0].body === await negativeBody(roll, 0) &&
            is160(v[1]) && v[1].body === await negativeBody(roll, 1) && rv.errors.length === 0, v.map((x) => JSON.stringify(x.title).slice(0, 80)));
        // the Darkroom Table with the camera
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        const chat0 = chats.length, bar0 = CAPTURE.calls.length;
        const sd = startSampler();
        const tPress = system.currentTick;
        const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 1);
        const d1 = shownTo(rt, sim)[0];
        const job = jobsOf(sim).find((j) => j.kind === "develop");
        await queueEmpty(JOB_MAX_TICKS * 2);
        const tEnd = system.currentTick;
        await sleep(12);
        const sdS = sd.stop();
        check("the table: 'Film in the camera ∙ frames: 2', [Develop snapshots: 2]; 'Snapshots developed: 2', never 'Something changed'", argsOf(d1?.body?.rawtext?.[0])[0] === "2" && argsOf(d1?.buttons?.[0]?.text)[0] === "2" &&
            (!CHAT.ok || chatWith(chat0, sim.name, K.darkDone).length === 1) && actionbarWith(bar0, sim.name, K.changed).length === 0, { first: d1?.body?.rawtext?.[0], buttons: buttonKeys(d1) });
        const snaps = snapshotsOf(sim).map((s) => ({ s, d: decodeSnapshot(s.snap, s.pic) }));
        // the picture is the development reduced by exactly one step of the ladder (codec P2_LADDER; 0 = not reduced)
        const stepOf = (x) => (x.d.ok ? P2_LADDER.findIndex((st) => sameCodes(x.d.codes, reduceCodes(full[x.d.snap.fr], 160, 120, st))) : -1);
        const steps = snaps.map(stepOf);
        const sizes = snaps.map((x) => utf8Bytes(x.s.snap) + utf8Bytes(x.s.pic));
        check("two snapshots: P2, 160×120, each within 12,000 bytes — the noise development reduced by a step of the palette ladder (never refused, never truncated)", snaps.length === 2 &&
            snaps.every((x) => x.d.ok === true && x.d.format === "P2" && x.d.snap.h.w === 160 && x.d.snap.h.h === 120 && SNAPSHOT_IDS[x.d.snap.p] === x.s.typeId) && sizes.every((b) => b <= 12000) && steps.every((k) => k >= 1),
            { steps, sizes, ok: snaps.map((x) => (x.d.ok ? x.d.format : x.d)) });
        const camDev = camAt(sim);
        check("the film stays in the camera (n 2, dev [0,1]); all eight parts of the two records are gone: only the roll record is left", camDev?.film?.n === 2 && JSON.stringify(camDev.film.dev) === "[0,1]" &&
            storeKeysOf(roll).length === 1 && rollInfo(M.ctx.store, roll)?.frames.size === 0, { film: camDev?.film, keys: storeKeysOf(roll) });
        removeBlock(tablePos);
        // the snapshot viewer, then a Photo Frame
        const s0 = snaps[0]?.s;
        if (!check("a snapshot to look at", !!s0 && snaps[0].d.ok === true)) return;
        sim.selectedSlotIndex = s0.slot;
        await sleep(PRESS_GAP);
        const rs = await drive(async () => { sim.useItemInSlot(s0.slot); }, [], 30);
        const sv = shownTo(rs, sim)[0];
        check("Look with the snapshot: its 120 rows of 160 true-colour glyphs under the 160-wide marker", is160(sv) && sv.body === tcText(snaps[0].d.codes, 160, 120), sv?.title);
        dim.setBlockType(wallPos, "minecraft:stone");
        dim.getBlock(framePos)?.setPermutation(BlockPermutation.resolve(FRAME_BLOCK, { "minecraft:block_face": "north", "filmcam:pic": 0 }));
        await sleep(PRESS_GAP);
        sim.useItemInSlotOnBlock(s0.slot, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 });
        await waitFor(() => M.ctx.frames.index.has(fkey), 30, 1);
        const rawRec = M.ctx.kv.get(fkey);
        const rec = readRecord(rawRec);
        check("the worst-case snapshot hangs in a Photo Frame: the record carries its picture within 12,288 bytes, the item left the inventory", !!rec && rec.pic === s0.pic && utf8Bytes(String(rawRec)) <= 12288 &&
            snapshotsOf(sim).length === 1, { bytes: typeof rawRec === "string" ? utf8Bytes(rawRec) : rawRec, snaps: snapshotsOf(sim).length });
        sim.selectedSlotIndex = 2; // a dye: 'anything else' opens the frame
        await sleep(PRESS_GAP);
        const rf = await drive(async () => { sim.useItemInSlotOnBlock(2, framePos, Direction.North, { x: 0.5, y: 0.5, z: 0.5 }); }, [press(K.take)], 30);
        const fv = shownTo(rf, sim)[0];
        await sleep(5);
        check("a tap opens it (the same picture) and [Take the snapshot] gives the same item back", is160(fv) && fv.body === tcText(snaps[0].d.codes, 160, 120) && buttonKeys(fv)[0] === K.take &&
            !!snapshotsOf(sim).find((s) => s.pic === s0.pic && s.snap === s0.snap) && !M.ctx.frames.index.has(fkey), { title: fv?.title, buttons: buttonKeys(fv), snaps: snapshotsOf(sim).length });
        info("A WORST-CASE FRAME (160×120 noise) in this engine — the single steps of the develop job and the viewer (ms: best and mean of 3 runs, one per tick; emulated BDS)", {
            record: { bytes: f0.bytes, parts: f0.parts, partBytes },
            r1DecodeOneStepMs: tDecode, developColorWholeMs: tDevelop, p2EncodeOneStepMs: { ...tEncode, ladderStep: enc?.step },
            negativesPages: { pages: 2, renders: v1.renders - v0.renders, slices: v1.slices - v0.slices, sliceMsTotal: r1(v1.sliceMs - v0.sliceMs), sliceMsMaxSinceTheStart: r1(v1.sliceMsMax), ticksToTheFirstPage: firstAt === undefined ? null : firstAt - tp },
            developJob: { frames: job?.data?.frames?.length, jobTicks: job?.startedTick !== undefined ? tEnd - job.startedTick : null, ticksFromThePress: tEnd - tPress, scriptMs: sdS.developMs, maxSliceMs: sdS.maxSliceMs,
                maxTickMs: sdS.maxTickMs, tps: sdS.tps, ladderSteps: steps, snapshotBytes: sizes },
            photoFrameRecordBytes: typeof rawRec === "string" ? utf8Bytes(rawRec) : null,
        });
    } finally {
        captureEnd();
        scriptedEnd();
        removeBlock(tablePos);
        try { if (M.ctx.kv.get(fkey) !== undefined) { M.ctx.kv.set(fkey, undefined); M.inject.reloadWorldStore(); } } catch { /* */ }
        removeBlock(wallPos);
        clearStage();
        try { if (roll) deleteRoll(M.ctx.store, roll); } catch { /* gone */ }
    }
});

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
            check("phase B: the rebuilt store has the roll with frame 3 only (next 3), byte-exact", !!e && JSON.stringify([...e.frames]) === "[2]" && e.next === 3 && isShotFrame(f2, saved.by) && f2.raw.length === saved.bytes,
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
                v[2].body === await negativeBody(saved.roll, 2), v.map((x) => JSON.stringify(x.title).slice(0, 80)));
            const want = rawsOf(saved.roll, [2]);
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
            const d1 = shownTo(rt, sim)[0];
            await queueEmpty();
            await sleep(12);
            const snaps = snapshotsOf(sim), res = await snapshotChecks(snaps, want);
            check("phase B: the table develops the frame that was left ('Film in the camera ∙ frames: 1'): one snapshot = the development of it; dev [0,1,2], n 3", argsOf(d1?.body?.rawtext?.[0])[0] === "1" && snaps.length === 1 &&
                res[0].ok && JSON.stringify(camAt(sim)?.film?.dev) === "[0,1,2]" && camAt(sim)?.film?.n === 3, { d1: d1?.body?.rawtext?.[0], snap: res[0]?.detail, film: camAt(sim)?.film });
            removeBlock(tablePos);
            await sleep(PRESS_GAP);
            const up = await raise(sim);
            const next = await shoot(sim);
            await queueEmpty();
            check("phase B: shooting goes on — the next frame is 4 (index 3), stored", up && next === 3 && isShotFrame(stored(saved.roll, 3), sim.name) && camAt(sim)?.film?.n === 4, { up, next, film: camAt(sim)?.film });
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

// ── the world closes while frames still expose ─────────────────────────────────
const QUIT_KEY = "filmcam_test:flow_quit";
/** A chest below the floor: every stage clears the zone above it, and the persist test above runs its phases first. */
const BURIED = Object.freeze({ x: Z.x0 + 4, y: FLOOR - 1, z: Z.z0 + 2 });
/** The stage's wall alone (phase A must not clear the zone: the other persist test's chest stands in it). */
const wall = (id) => fill(Z.x0 + 2, Y, S.wallZ, Z.x1 - 1, Y + 3, S.wallZ, id);
persist("flow: the world closes while two frames still expose (a child shoots three frames and quits; the work queue is memory: phase A drops the two jobs as the restart would) — after the restart the camera still counts three frames, the first is in the store, the other two are blank: [View frames] says 'This frame is blank' (no 'Being exposed…' for ever), the table develops the stored one and counts 'Blank frames: 2', the next shot is frame 4; ejected, the Exposed Film's darkroom develops it, drops the blank frames, and the roll leaves the store", {
    async a() {
        let saved = false;
        try {
            wall("stone");
            const sim = await photographer("ff_quit", S.ax);
            camera(sim, { slot: 0 });
            filmRolls(sim, 1, 1);
            await sleep(2);
            check("phase A: a real press raises the camera", await raise(sim));
            // the jobs of frames 2 and 3 are held for good (the E2E seam): neither is stored before the world closes
            const shot = await shootN(sim, 3, { onShot(i, k) { if (k >= 2) hold(jobsOf(sim).find((j) => j.data?.i === i), 1e6); } });
            const roll = camAt(sim)?.film?.roll;
            await lower(sim);
            const f0 = await waitFor(() => stored(roll, 0), 600, 2);
            const cam = camAt(sim);
            const stack = inv(sim).getItem(0);
            sim.remove(); // the photographer quits; the camera goes with them (below: a chest, a simulated player keeps nothing)
            await sleep(3);
            check("phase A: three frames taken (n 3, codes p1p1p1); the first is stored, the other two are still in the queue when the world closes", JSON.stringify(shot.taken) === "[0,1,2]" && cam?.film?.n === 3 &&
                cam.film.m === "p1p1p1" && isShotFrame(f0, cam?.film?.by) && capturesOf(roll).length === 2 && !stored(roll, 1) && !stored(roll, 2), { shot, film: cam?.film, pending: capturesOf(roll).map((j) => j.data.i) });
            dim.setBlockType(BURIED, "minecraft:chest");
            dim.getBlock(BURIED).getComponent("minecraft:inventory").container.setItem(0, stack);
            M.ctx.kv.set(QUIT_KEY, JSON.stringify({ roll, by: cam?.film?.by, raw: stack.getDynamicProperty(CAM_DP) }));
            saved = true;
            // what the closing world does to the two jobs (the work queue is memory): gone, their frames never stored.
            // Dropped here, a moment before the restart does it, so that a persist test whose phase A runs after this
            // one never finds the queue's one active slot held; nothing of it is persisted (the photographer is gone:
            // no camera to give an index back to).
            for (const j of capturesOf(roll)) M.ctx.queue.cancel(j.jobId);
            await sleep(2);
            check("phase A: the queue is empty for whatever runs next; still only the first frame is stored", M.ctx.queue.status().size === 0 && !stored(roll, 1) && !stored(roll, 2) &&
                rollInfo(M.ctx.store, roll)?.next === 1, { queue: M.ctx.queue.status().size, next: rollInfo(M.ctx.store, roll)?.next });
        } finally {
            wall("air");
            if (!saved) try { dim.setBlockType(BURIED, "minecraft:dirt"); } catch { /* */ }
        }
    },
    async b() {
        const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
        const saved = JSON.parse(String(M.ctx.kv.get(QUIT_KEY) ?? "null"));
        scriptedStart();
        captureStart();
        try {
            const chest = dim.getBlock(BURIED)?.getComponent("minecraft:inventory")?.container;
            const stack = chest?.getItem(0);
            check("phase B: the camera kept what its shutters wrote, byte-exact: three frames counted", !!saved && stack?.typeId === ITEM_CAMERA && stack.getDynamicProperty(CAM_DP) === saved.raw &&
                JSON.parse(saved.raw)?.film?.n === 3, stack?.getDynamicProperty(CAM_DP));
            const e = saved ? rollInfo(M.ctx.store, saved.roll) : undefined;
            check("phase B: the store has the roll with its first frame only (next 1) — the two frames in the queue were never stored, and no job survived the restart", !!e && JSON.stringify([...e.frames]) === "[0]" && e.next === 1 &&
                isShotFrame(stored(saved.roll, 0), saved.by) && M.ctx.queue.status().size === 0, e && { frames: [...e.frames], next: e.next, queue: M.ctx.queue.status().size });
            if (!saved || !stack) return;
            buildStage();
            const sim = await photographer("ff_quit2", S.ax);
            check("phase B: the harness observes the player's actionbar and chat", proveCapture(sim) && proveChat(sim));
            inv(sim).setItem(0, stack);
            sim.selectedSlotIndex = 0;
            dyes(sim, 2);
            await sleep(PRESS_GAP);
            let opened;
            const rv = await drive(async () => { opened = M.ENGINE.viewer.openCameraFrames(sim); }, [press(K.next), press(K.next)], 40);
            const v = shownTo(rv, sim);
            check("phase B: [View frames] — frame 1 its negative under the 160-wide marker; frames 2 and 3 'This frame is blank', without [Look again]: nothing exposes them any more", opened === true && is160(v[0]) &&
                v[0].body === await negativeBody(saved.roll, 0) && [1, 2].every((k) => hasKey(v[k]?.body, "filmcam.msg.viewer.blank") && !hasKey(v[k]?.body, K.exposing) && !buttonKeys(v[k]).includes(K.again)),
                v.map((x) => ({ title: JSON.stringify(x.title).slice(0, 70), body: typeof x.body === "string" ? "picture" : x.body, buttons: buttonKeys(x) })));
            const want = rawsOf(saved.roll, [0]);
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            const rt = await drive(async () => { tapTable(sim, 0, tablePos); }, [press(K.develop)], 5);
            const d1 = shownTo(rt, sim)[0];
            check("phase B: the table with the camera — 'Film in the camera ∙ frames: 3', 'Full color — frames: 1', 'Blank frames: 2' (why three frames give one snapshot), [Develop snapshots: 1]", argsOf(d1?.body?.rawtext?.[0])[0] === "3" &&
                JSON.stringify(argsOf(findKey(d1?.body, K.processFrames))) === JSON.stringify(["filmcam.process.color", "1"]) && argsOf(findKey(d1?.body, K.blank))[0] === "2" && argsOf(d1?.buttons?.[0]?.text)[0] === "1" && rt.left === 0,
                { body: JSON.stringify(d1?.body).slice(0, 400), buttons: buttonKeys(d1) });
            await queueEmpty();
            await sleep(12);
            const snaps = snapshotsOf(sim), res = await snapshotChecks(snaps, want);
            check("phase B: one snapshot = the development of the stored frame; the camera keeps the film: n 3, dev [0]", snaps.length === 1 && res[0].ok && camAt(sim)?.film?.n === 3 &&
                JSON.stringify(camAt(sim)?.film?.dev) === "[0]", { snap: res[0]?.detail, film: camAt(sim)?.film });
            await sleep(PRESS_GAP);
            const bar1 = CAPTURE.calls.length;
            const r3 = await drive(async () => { tapTable(sim, 0, tablePos); }, [], 10);
            check("phase B: the table again: no form, 'Nothing to develop yet' — two blank frames are nothing to develop", shownTo(r3, sim).length === 0 && actionbarWith(bar1, sim.name, K.nothing).length >= 1,
                { shown: shownTo(r3, sim).length, bar: captured(bar1, sim.name, "actionbar").map((c) => JSON.stringify(c.value).slice(0, 70)).slice(-3) });
            removeBlock(tablePos);
            await sleep(PRESS_GAP);
            const up = await raise(sim);
            const next = await shoot(sim);
            await queueEmpty();
            check("phase B: shooting goes on — the next shot is frame 4 (index 3), stored; the blank frames keep their numbers", up && next === 3 && isShotFrame(stored(saved.roll, 3), sim.name) && camAt(sim)?.film?.n === 4 &&
                rollInfo(M.ctx.store, saved.roll)?.next === 4, { up, next, film: camAt(sim)?.film, next_: rollInfo(M.ctx.store, saved.roll)?.next });
            await lower(sim);
            await sleep(PRESS_GAP);
            await drive(async () => { M.ENGINE.film.eject(sim); }, [confirmYes], 10);
            let k = slotOf(sim, ITEM_EXPOSED);
            const film = k >= 0 ? items().readFilm(items().slot(sim, k)) : null;
            check("phase B: [Eject film] — an Exposed Film with the frames not developed yet (fr [1,2,3]: the two blank ones and frame 4), the mark of the developed one (dev [0]), shot 4; the camera empty", film?.roll === saved.roll && film.shot === 4 &&
                JSON.stringify(film.fr) === "[1,2,3]" && JSON.stringify(film.dev) === "[0]" && camAt(sim)?.film === null, film);
            if (k < 0) return;
            if (k > 8) { // into the hotbar, as a player would
                inv(sim).swapItems(k, 8, inv(sim));
                k = 8;
            }
            const want2 = rawsOf(saved.roll, [3]);
            sim.selectedSlotIndex = k;
            dim.setBlockType(tablePos, TABLE);
            await sleep(PRESS_GAP);
            const rd = await drive(async () => { tapTable(sim, k, tablePos); }, [press(K.develop)], 5);
            const d2 = shownTo(rd, sim)[0];
            check("phase B: the table with the film — 'Exposed Film ∙ frames: 3', 'Blank frames: 2', [Develop snapshots: 1]", argsOf(findKey(d2?.body, K.film))[0] === "3" && argsOf(findKey(d2?.body, K.blank))[0] === "2" &&
                argsOf(d2?.buttons?.[0]?.text)[0] === "1" && rd.left === 0, { body: JSON.stringify(d2?.body).slice(0, 400), buttons: buttonKeys(d2) });
            await queueEmpty();
            await sleep(12);
            const all = snapshotsOf(sim);
            const s4 = (await snapshotChecks(all, want2)).find((x) => x.fr === 3);
            check("phase B: frame 4's snapshot = the development of its frame; the film is gone with its two blank frames and nothing is left in the store for the roll", all.length === 2 && !!s4?.ok && !counts(sim)[ITEM_EXPOSED] &&
                !rollInfo(M.ctx.store, saved.roll) && storeKeysOf(saved.roll).length === 0, { snaps: all.length, s4: s4?.detail, keys: storeKeysOf(saved.roll), inv: counts(sim) });
        } finally {
            captureEnd();
            scriptedEnd();
            removeBlock(tablePos);
            try { dim.getBlock(BURIED)?.getComponent("minecraft:inventory")?.container?.clearAll(); } catch { /* */ }
            try { dim.setBlockType(BURIED, "minecraft:dirt"); } catch { /* */ }
            clearStage();
            try { if (saved?.roll) deleteRoll(M.ctx.store, saved.roll); } catch { /* gone */ }
            M.ctx.kv.set(QUIT_KEY, undefined);
        }
    },
});

// ── numbers for the notes (info lines; emulated BDS, never the iPad) ────────────
/** A capture's numbers for an info line. */
export const captureLine = (c) => ({ jobTicks: c.jobTicks, scriptMs: c.scriptMs, shutterToStoredTicks: c.shutterToStored, rays: c.rays, copied: c.copied, throws: c.throws });

test("flow: numbers for the notes — a photo through the real shutter alone, with three pending and with two photographers (script ms, job ticks, TPS); what opening and developing its record costs; a 12-frame develop job at captureLoad normal and light against JOB_WATCHDOG_TICKS / JOB_MAX_TICKS; a negatives page (info lines: emulated BDS, not the iPad)", async () => {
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
        info(`a photo (${SHOT.px} ${SHOT.w}×${SHOT.h}) through the real shutter, ALONE (three single shots; emulated BDS 1.26.66.1)`, { shots: alone, status: M.ENGINE.capture.status().last });
        check("three single frames were taken and stored", alone.length === 3 && alone.every((x) => x.jobTicks > 0) && [0, 1, 2].every((i) => isShotFrame(stored(rollA, i), a.name)), alone.map((x) => x.jobTicks));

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
        info("a photo ALONE at captureLoad LIGHT (the capture budget 5 ms a tick instead of 20)", { ...(sl.captures[0] ? captureLine(sl.captures[0]) : {}), tps: stl.tps, maxTickMs: stl.maxTickMs, maxSliceMs: stl.maxSliceMs });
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

        // (4) opening and developing a real store record: a film in the drawing's own steps, an old frame in one
        const raws = [...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => readFrame(M.ctx.store, rollA, i)), ...[0, 1, 2].map((i) => readFrame(M.ctx.store, rollB, i))];
        check("twelve real store records for the film below (nine of the first photographer's ten + the second's three)", raws.length === 12 && raws.every((r) => typeof r === "string" && decodeStoreFrame(r).ok === true));
        const costs = [];
        for (const k of [0, 5, 11]) {
            const bytes = utf8Bytes(raws[k]), parts = storeRecordParts(raws[k]).length, decodeMs = await timeIt(() => { decodeStoreFrame(raws[k]); }, 3), t = [];
            for (const f of [() => openFrame(raws[k]), () => developedOf(raws[k]), () => developedOf(raws[k], "negative")]) { const t0 = system.currentTick; await f(); t.push(system.currentTick - t0); }
            costs.push({ bytes, parts, decodeMs, ticksAt20msEach: { open: t[0], color: t[1], negative: t[2] } });
        }
        info("OPENING and DEVELOPING a real store record in this engine (decode: ms, best and mean of 3 runs; the rest: ticks of 20 ms of script each, run by the test beside an idle server)", { records: costs,
            bytes: { min: Math.min(...raws.map((r) => utf8Bytes(r))), max: Math.max(...raws.map((r) => utf8Bytes(r))) } });

        // (5) a negatives page: an Exposed Film of the twelve real records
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
        info("a NEGATIVES PAGE (the viewer's own slices, outside the work queue)", { pages: page, renders: v1.renders - v0.renders, slices: v1.slices - v0.slices, sliceMsTotal: r1(v1.sliceMs - v0.sliceMs),
            sliceMsMaxSinceTheStart: r1(v1.sliceMsMax), perPage: { slices: r1((v1.slices - v0.slices) / 2), ms: r1((v1.sliceMs - v0.sliceMs) / 2) } });
        check("two negatives pages of real frames were drawn under the 160-wide marker", page.every((p) => p.fine && p.ticksToThePage !== null) && v1.renders - v0.renders >= 2, page);

        // (6) a 12-frame develop job, captureLoad normal then light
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
            await queueEmpty(JOB_MAX_TICKS * 12);
            const tEnd = system.currentTick;
            await sleep(12);
            const sdS = sd.stop();
            const snaps = snapshotsOf(a);
            develops.push({ captureLoad: load, frames: job?.data?.frames?.length, jobTicks: job?.startedTick !== undefined ? tEnd - job.startedTick : null, ticksFromThePress: tEnd - tPress, scriptMs: sdS.developMs, tps: sdS.tps,
                maxTickMs: sdS.maxTickMs, maxSliceMs: sdS.maxSliceMs, lastFrame: M.ENGINE.darkroom.status().last, snapshots: snaps.length, snapshotBytes: { min: Math.min(...snaps.map((s) => utf8Bytes(s.snap) + utf8Bytes(s.pic))), max: Math.max(...snaps.map((s) => utf8Bytes(s.snap) + utf8Bytes(s.pic))) } });
            const res = await snapshotChecks(snaps, new Map(raws.map((raw, i) => [i, raw])));
            check(`a 12-frame develop job, captureLoad ${load}: twelve snapshots, each the development of its frame, never released by the watchdog, within JOB_MAX_TICKS (${JOB_MAX_TICKS}) a frame`, snaps.length === 12 && res.every((x) => x.ok) &&
                develops.at(-1).jobTicks !== null && develops.at(-1).jobTicks < JOB_MAX_TICKS * 12, { ...develops.at(-1), bad: res.filter((x) => !x.ok).map((x) => x.detail) });
            for (const s of snaps) inv(a).setItem(s.slot, undefined);
            removeBlock(tablePos);
        }
        info(`a 12-FRAME DEVELOP JOB (real captures; JOB_WATCHDOG_TICKS ${JOB_WATCHDOG_TICKS} = ticks WITHOUT work, JOB_MAX_TICKS ${JOB_MAX_TICKS} = in all, a frame)`, develops);
        check("captureLoad light: 5 ms of development a tick instead of 20 — the job takes more ticks than at normal", develops.length === 2 && develops[1].jobTicks > develops[0].jobTicks, develops.map((d) => d.jobTicks));
    } finally {
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        try { M.ctx.settings.save(defaults()); } catch { /* the harness resets them too */ }
        for (const r of rolls) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
});

test("flow: a shot while another player's thermal view is on — the thermal tick and the capture slice in the same ticks: the frame is stored, the server keeps its pace; the numbers as an info line (emulated BDS, not the iPad)", async () => {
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
        check("the frame was taken and stored while the thermal view ran", i === 0 && isShotFrame(f, a.name) && sm.captures.length === 1 && sm.captures[0].outcome === "stored", sm.captures);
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
