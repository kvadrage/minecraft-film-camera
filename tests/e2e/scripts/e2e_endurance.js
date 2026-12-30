// E2E endurance (docs/v0.3-PLAN.md, gate 3): some 500 photos through the real shutter in one server session, films of twelve,
// every one developed at the real Darkroom Table, seven scenes and four processes in turn. It looks for a lost photo, for times that
// climb and for memory that grows. Only `run.sh --endurance` loads this file: tests/e2e/build_test_pack.py adds it to the entry, with
// OPTIONS ("504", "504 nodevelop", "504 noview") and @minecraft/debug-utilities, whose figures of the script's own memory are logged.
//
// Lines for tests/e2e/endurance_report.mjs: info "photos" every 25 photos (what happened since the last one) and info "film" after
// every film, when queue, store and inventory are empty again. The photo palette's table of colours seen (at most 60,000, then emptied) is
// most of what the script holds and fills over some 20 films: "clean", with that table emptied, tells it from a leak. It is logged after
// ROUND films, when every scene was shot in every process (the tables of plants and tiles have filled by then), and at the end.
import { system, world, BlockPermutation, Direction } from "@minecraft/server";
import { collectRuntimeStats } from "@minecraft/debug-utilities";
import { OPTIONS } from "./e2e_endurance_options.js";
import {
    M, test, check, info, waitFor, sleep, dim, cmd, Y, ZONES, input, scriptedStart, scriptedEnd, drive, press, submit, forms, formErrors, chats,
    engineErrorCount, engineErrorsSince, worldStoreKeys,
} from "./e2e_harness.js";
import { camera, filmRolls, give, openFrame, pictureOf, checkSnapshot } from "./e2e_fixtures.js";
import {
    S, K, PRESS_GAP, buildStage, clearStage, photographer, raise, lower, shoot, inv, jobsOf, queueEmpty, snapshotsOf, rawsOf, removeBlock, tapTable,
} from "./e2e_flow.js";
import { settledClearSky } from "./e2e_capture.js";
import { AT, THIN, STRIPS, ROWS, area, view, noArea, clearThin, ticks } from "./e2e_photo.js";
import { __captureTest } from "./engine/capture_engine.js";
import { getViewer } from "./engine/viewer_engine.js";
import { storeStatus, deleteRoll } from "./core/film_store.js";
import { FRAME_BLOCK, frameKey } from "./core/frames.js";
import { ITEM_EXPOSED } from "./core/item_data.js";
import { FAR_COPY_PREFIX } from "./core/far_read.js";
import { FAR_REACH } from "./core/reach.js";
import { forget } from "./core/photo/palette.js";

const PHOTOS = Number.parseInt(OPTIONS, 10), DEVELOP = !OPTIONS.includes("nodevelop"), VIEW = !OPTIONS.includes("noview");
const FILM = 12, FLOOR = Y - 1, TABLE = "filmcam:darkroom_table", STICK = 8, KEPT = 7, ROUND = 28;
/** The processes in turn: the view a film is shot in ('As shot' then names the process; B/W is chosen in the change form) and its ingredients. */
const PROCESSES = Object.freeze([
    { process: "color", mode: "plain", needs: ["minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye"] },
    { process: "bw", mode: "plain", needs: ["minecraft:ink_sac"], choice: 1 },
    { process: "night", mode: "night", needs: ["filmcam:night_developer"] },
    { process: "ir", mode: "thermal", needs: ["filmcam:ir_developer"] },
]);
/** Where a film's twelve photos look, from the scene's own +z. */
const YAW = [0, -20, 12, -8, 20, -14, 6, -24, 16, -4, 24, 8], PITCH = [4, 10, 0, 16, 6, -6, 12, 2, 20, 8, -2, 5];

const fill = (x0, y0, z0, x1, y1, z1, id) => cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${id}`);
const set = (x, y, z, id, states = {}) => dim.getBlock({ x, y, z })?.setPermutation(BlockPermutation.resolve(`minecraft:${id}`, states));
const median = (/** @type {number[]} */ v) => (v.length ? v.slice().sort((a, b) => a - b)[v.length >> 1] : null);
const most = (/** @type {number[]} */ v) => (v.length ? Math.max(...v) : null);

// ── the scenes: one zone each, built once; the photographer stands at x, z and looks along +z ──────
/** @type {any[]} */ let herd = [];
const letGo = () => { for (const e of herd) try { e.remove(); } catch { /* gone */ } herd = []; };
function spawn(type, x, z, y = Y) {
    const e = dim.spawnEntity(`minecraft:${type}`, { x: x + 0.5, y, z: z + 0.5 });
    try { e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* not ageable */ }
    e.addEffect("slowness", 20000, { amplifier: 255, showParticles: false });
    herd.push(e);
}
function tree(x, z, wood = "oak") {
    fill(x - 2, Y + 3, z - 2, x + 2, Y + 5, z + 2, `${wood}_leaves ["persistent_bit"=true]`);
    fill(x, Y, z, x, Y + 4, z, `${wood}_log`);
}
const inZone = (/** @type {{ x0: number, z0: number }} */ z) => ({ x: z.x0 + 15, z: z.z0 + 3 });
const names = (/** @type {any} */ f) => JSON.stringify(f.header.top);
/** `seen`: what one opened film of the scene must show, so that no scene is another one unnoticed. */
const SCENES = [
    { name: "stage", x: S.ax, z: S.z, enter: buildStage, seen: (f) => f.film.beasts.length > 0 },
    {
        name: "water", ...inZone(ZONES.capture),
        build(x, z) {
            fill(x - 12, FLOOR - 1, z + 7, x + 12, FLOOR, z + 26, "water");
            fill(x - 2, FLOOR - 1, z + 14, x + 2, FLOOR, z + 17, "sand");
            for (let d = -12; d <= 12; d++) if (d % 3) for (let h = 0; h < 3; h++) set(x + d, Y + h, z + 6, "reeds");
            for (let d = 7; d < 26; d += 2) for (let h = 0; h < 2; h++) { set(x - 13, Y + h, z + d, "reeds"); set(x + 13, Y + h, z + d, "reeds"); }
            tree(x, z + 15, "birch");
        },
        enter(x, z) { for (const [i, t] of ["salmon", "salmon", "cod"].entries()) spawn(t, x - 6 + 5 * i, z + 10 + i, FLOOR); spawn("cow", x + 5, z + 5); },
        seen: (f) => /water/.test(names(f)) && f.film.cells.length > 20,
    },
    {
        name: "plants", ...inZone(ZONES.viewfinder),
        build(x, z) {
            const small = ["short_grass", "fern", "poppy", "dandelion", "cornflower", "oxeye_daisy", "oak_sapling", "tall_grass", "short_grass"];
            fill(x - 12, FLOOR, z + 12, x + 12, FLOOR, z + 12, "water");
            for (let a = x - 12; a <= x + 12; a++) for (let b = z + 7; b <= z + 24; b++) {
                const id = small[(a * 31 + b * 17) % 11];
                if (b === z + 12) continue;
                if (b === z + 13) for (let h = 0; h < 3; h++) set(a, Y + h, b, "reeds");
                else if (b === z + 18) set(a, Y, b, a < x ? "oak_fence" : "glass_pane");
                else if (b === z + 20 && a % 3 === 0) for (let h = 0; h < 5; h++) set(a, Y + h, b, "bamboo", { bamboo_leaf_size: h > 2 ? "large_leaves" : "no_leaves" });
                else if (id === "tall_grass") { set(a, Y, b, id, { upper_block_bit: false }); set(a, Y + 1, b, id, { upper_block_bit: true }); }
                else if (id) set(a, Y, b, id);
            }
            tree(x - 7, z + 23); tree(x + 1, z + 25, "spruce"); tree(x + 9, z + 22, "birch");
        },
        seen: (f) => f.film.cells.length > 150,
    },
    {
        name: "mobs", ...inZone(ZONES.core),
        enter(x, z) {
            const kinds = ["sheep", "cow", "pig", "chicken", "horse", "wolf", "rabbit", "villager_v2", "llama", "goat"];
            for (let i = 0; i < 40; i++) spawn(kinds[i % kinds.length], x - 10 + 5 * (i % 5) + (i % 2), z + 7 + 2 * Math.floor(i / 5));
        },
        seen: (f) => f.film.beasts.length >= 15,
    },
    {
        name: "night", ...inZone(ZONES.book), time: 18000,
        build(x, z) {
            fill(x - 11, Y, z + 15, x - 1, Y + 4, z + 15, "planks"); fill(x, Y, z + 15, x + 11, Y + 4, z + 15, "stonebrick");
            fill(x - 5, Y, z + 12, x - 4, Y + 1, z + 12, "white_wool"); fill(x + 4, Y, z + 13, x + 6, Y + 2, z + 13, "bookshelf");
            for (const [d, h] of [[-9, 10], [-2, 9], [3, 11], [8, 8]]) set(x + d, Y, z + h, "torch", { torch_facing_direction: "top" });
            set(x + 1, Y, z + 12, "glowstone"); set(x - 7, Y, z + 13, "lantern"); set(x + 9, Y, z + 12, "campfire");
            tree(x + 8, z + 20);
        },
        enter(x, z) { spawn("sheep", x - 1, z + 11); spawn("cow", x + 6, z + 9); },
        seen: (f) => f.header.tod === 18000,
    },
    {
        name: "rain", ...inZone(ZONES.frames), rain: true,
        build(x, z) {
            fill(x - 10, Y, z + 16, x - 3, Y + 5, z + 16, "cobblestone"); fill(x - 8, Y + 1, z + 16, x - 6, Y + 2, z + 16, "glass");
            fill(x - 2, FLOOR, z + 8, x + 3, FLOOR, z + 12, "water");
            tree(x + 4, z + 15); tree(x + 9, z + 19, "spruce"); tree(x - 11, z + 11, "birch");
        },
        enter(x, z) { spawn("pig", x + 5, z + 9); spawn("horse", x - 5, z + 12); },
        seen: (f) => f.header.wx === "rain",
    },
    {
        name: "far", x: AT.x, z: AT.z, // the rows of e2e_photo.js, 60–90 blocks away in land asleep
        async build() {
            for (const [i, cx] of STRIPS.entries()) await area(`strip${i}`, cx * 16, ROWS[0] * 16, cx * 16 + 15, ROWS[1] * 16 + 15);
            await view();
            for (const [id, states, r, a, h] of THIN) {
                if (id === "reeds") fill(AT.x + r, FLOOR, AT.z + a + 1, AT.x + r + 7, FLOOR, AT.z + a + 1, "water");
                for (let y = 0; y < h; y++) for (let x = 0; x < 8; x++) set(AT.x + r + x, Y + y, AT.z + a, id, states);
            }
            noArea("view");
        },
        seen: (f) => f.header.reach === FAR_REACH && __captureTest.area()?.last?.farStats?.drawn > 0,
    },
];
function clearZones() {
    for (const z of [ZONES.capture, ZONES.viewfinder, ZONES.core, ZONES.book, ZONES.frames]) {
        fill(z.x0, Y, z.z0, z.x1, Y + 9, z.z1, "air");
        fill(z.x0, FLOOR, z.z0, z.x1, FLOOR, z.z1, "grass_block");
        fill(z.x0, FLOOR - 1, z.z0, z.x1, FLOOR - 1, z.z1, "dirt");
    }
    for (const e of dim.getEntities({ type: "minecraft:item" })) e.remove();
}

// ── what is measured ───────────────────────────────────────────────────────────
/** Every tick: its length, the queue's and the lane's length, a shot or a development that ended. `mute`: the test works itself. */
function createMeter() {
    const fresh = () => ({ ticks: 0, longest: 0, queue: 0, lane: 0, t0: Date.now(), shots: /** @type {any[]} */ ([]), devs: /** @type {any[]} */ ([]) });
    const m = { mute: false, line: fresh(), film: fresh(), next(/** @type {"line" | "film"} */ k) { const was = m[k]; m[k] = fresh(); return was; }, stop: () => system.clearRun(id) };
    let last = Date.now(), shot = M.ENGINE.capture.status().last, dev = M.ENGINE.darkroom.status().last, wasMute = false;
    const id = system.runInterval(() => {
        const now = Date.now(), ms = now - last, s = M.ENGINE.capture.status().last, d = M.ENGINE.darkroom.status().last;
        last = now;
        const queue = M.ctx.queue.jobs().length, lane = getViewer()?.stats().lane ?? 0;
        for (const w of [m.line, m.film]) {
            w.ticks++;
            if (!m.mute && !wasMute) w.longest = Math.max(w.longest, ms);
            w.queue = Math.max(w.queue, queue); w.lane = Math.max(w.lane, lane);
            if (s && s !== shot) w.shots.push(s);
            if (d && d !== dev) w.devs.push(d);
        }
        shot = s; dev = d; wasMute = m.mute;
    }, 1);
    return m;
}
/** The script engine's own figures. */
function heap() {
    const t0 = Date.now(), s = collectRuntimeStats();
    return { ms: Date.now() - t0, usedKB: Math.round(s.memoryUsedSize / 1024), heldKB: Math.round(s.memoryAllocatedSize / 1024), objects: s.objectCount, strings: s.stringCount, arrays: s.arrayCount, functions: s.functionCount };
}
const costs = (/** @type {ReturnType<ReturnType<typeof createMeter>["next"]>} */ w) => ({
    shotMs: [median(w.shots.map((s) => s.shotMs)), most(w.shots.map((s) => s.shotMs))], shotTicks: [median(w.shots.map((s) => s.shotTicks)), most(w.shots.map((s) => s.shotTicks))],
    devMs: [median(w.devs.map((s) => s.developMs)), most(w.devs.map((s) => s.developMs))], devTicks: [median(w.devs.map((s) => s.developTicks)), most(w.devs.map((s) => s.developTicks))],
    longestTick: w.longest, tps: Math.round(10 * w.ticks / Math.max(0.001, (Date.now() - w.t0) / 1000)) / 10, queueMost: w.queue, laneMost: w.lane,
});

test("endurance: films of twelve through the real shutter and the Darkroom Table in one session", async () => {
    const speed = world.gameRules.randomTickSpeed, e0 = engineErrorCount();
    const done = { photos: 0, developed: 0, pictures: 0, hung: 0, busy: 0, formErrors: 0 };
    /** @type {any} */ let meter;
    /** @type {any} */ let sim;
    scriptedStart();
    try {
        world.gameRules.randomTickSpeed = 0; // the scenes stay as they are: their times are compared from round to round
        clearZones();
        for (const s of SCENES) await s.build?.(s.x, s.z);
        const sky = await settledClearSky({ x: S.ax, y: Y, z: S.z });
        check("a settled clear sky", sky.ok, sky);
        cmd("weather clear 1000000");
        sim = await photographer("ff_endurance", S.ax);
        const { camId } = camera(sim, { slot: 0 });
        give(sim, "minecraft:paper", 1, KEPT); // the slot is taken from the first film on
        const item = (/** @type {number} */ i) => M.ctx.items.slot(sim, i);
        let raining = false;
        meter = createMeter();
        info("start", { photos: PHOTOS, develop: DEVELOP, view: VIEW, camera: camId, heap: heap() });

        /** Something opens forms: how many pages with a picture were shown. The recorded forms go: each holds its picture's text. */
        const look = async (/** @type {() => void} */ start, /** @type {any[]} */ script) => {
            const r = await drive(async () => { start(); }, script, 3);
            done.pictures += r.shown.filter((x) => typeof x.body === "string" && x.body.length > 9000).length;
            done.formErrors += r.errors.length + r.left;
            if (r.errors.length + r.left) info("a form went wrong", { left: r.left, errors: r.errors.slice(0, 3), shown: r.shown.length });
            forms.length = formErrors.length = chats.length = 0;
        };
        const hold = async (/** @type {number} */ slot) => { sim.selectedSlotIndex = slot; await sleep(PRESS_GAP); };
        const line = () => {
            const st = storeStatus(M.ctx.store, system.currentTick);
            info("photos", {
                ...done, ...costs(meter.next("line")), errors: engineErrorCount() - e0, storeFrames: st.frames, storeBytes: st.budgetBytes,
                queue: M.ctx.queue.status().size, lane: getViewer()?.stats().lane, cached: getViewer()?.stats().cached, heap: heap(),
            });
        };

        const clean = async () => {
            const before = heap();
            forget();
            await sleep(40);
            info("clean", { photos: done.photos, before, heap: heap() });
        };

        for (let k = 0; done.photos < PHOTOS; k++) {
            const scene = /** @type {any} */ (SCENES[k % SCENES.length]), p = PROCESSES[k % PROCESSES.length], { x, z } = scene;
            const front = { x, y: Y, z: z + 2 }, wall = { x, y: Y, z: z + 3 };
            const turn = (/** @type {number} */ i) => sim.teleport({ x: x + 0.5, y: Y, z: z + 0.5 }, { dimension: dim, rotation: { x: PITCH[i], y: YAW[i] } });
            // ── the scene ──
            cmd(`time set ${scene.time ?? 6000}`);
            if (scene.rain) { cmd("weather rain 1000000"); raining = true; await sleep(200); }
            else if (raining) { await settledClearSky({ x, y: Y, z }); cmd("weather clear 1000000"); raining = false; }
            turn(0);
            await waitFor(() => ticks(x, z) && dim.getBlock(wall), 400, 5);
            scene.enter?.(x, z);
            M.ctx.items.updateCam(item(0), (/** @type {any} */ c) => ({ ...c, mode: p.mode }));
            filmRolls(sim, 1, 1);
            give(sim, "minecraft:stick", 1, STICK);
            p.needs.forEach((id, i) => give(sim, id, 3, 2 + i));
            await hold(0);

            // ── twelve photos, in bursts of three ──
            let up = await raise(sim), roll = "", taken = 0;
            for (let i = 0; i < FILM; i++) {
                turn(i);
                await sleep(PRESS_GAP - 2);
                let at = -1;
                for (let n = 0; n < 40 && (at = await shoot(sim)) < 0; n++) { done.busy++; await sleep(PRESS_GAP - 2); }
                if (at !== i) break;
                roll ||= M.ctx.items.readCam(item(0))?.film?.roll;
                taken++;
                done.photos++;
                if (i % 3 === 2 || done.photos % 25 === 0) await queueEmpty(4000);
                if (done.photos % 25 === 0) line();
                if (VIEW && i === 5 && k % 4 === 1) { // the camera menu's [View frames] in the middle of a film
                    await lower(sim);
                    input.sneaking(sim, true);
                    await sleep(PRESS_GAP);
                    await look(() => sim.useItemInSlot(0), [press(K.menuFrames), press(K.next), press(K.next)]);
                    input.sneaking(sim, false);
                    await sleep(PRESS_GAP);
                    up = await raise(sim) && up;
                }
            }
            await queueEmpty(4000);
            const slot = (await waitFor(() => { const n = M.ctx.items.findIndex(sim, ITEM_EXPOSED); return n >= 0 ? { n } : undefined; }, 100, 1))?.n ?? -1;
            await lower(sim);
            const raws = rawsOf(roll, [...Array(FILM).keys()]), kept = [...raws.values()].filter((r) => typeof r === "string"), stored = kept.length;
            const bytes = storeStatus(M.ctx.store, system.currentTick).budgetBytes;
            meter.mute = true;
            const one = await openFrame(raws.get(k % FILM)), seen = one.ok && scene.seen(one);
            const poses = new Set(kept.map((r) => JSON.parse(r).h.yaw)).size;
            meter.mute = false;
            check(`film ${k + 1}, ${scene.name}: twelve photos taken and stored, twelve poses, the scene is what it says`, up && taken === FILM && stored === FILM && slot >= 0 && poses === FILM && seen, {
                up, taken, stored, slot, poses, seen, cells: one.film?.cells.length, beasts: one.film?.beasts.length, wx: one.header?.wx, tod: one.header?.tod, reach: one.header?.reach, far: __captureTest.area()?.last?.farStats?.drawn,
            });

            // ── its negatives ──
            if (VIEW && k % 2 === 0) { await hold(slot); await look(() => sim.useItemInSlot(slot), [press(K.next), press(K.next), press(K.next)]); }

            // ── the table ──
            if (DEVELOP) {
                dim.setBlockType(front, TABLE);
                await hold(slot);
                const e1 = done.developed;
                await look(() => tapTable(sim, slot, front), p.choice ? [press("filmcam.msg.dark.btn.change"), submit([p.choice, ...Array(FILM).fill(true)]), press(K.develop)] : [press(K.develop)]);
                if (VIEW && k % 2 === 1) { await hold(KEPT); await look(() => sim.useItemInSlot(KEPT), [press(K.details)]); } // the last film's snapshot, meanwhile
                await waitFor(() => jobsOf(sim).length === 0, 12000, 1);
                await sleep(12);
                removeBlock(front);
                const snaps = snapshotsOf(sim).filter((s) => s.slot !== KEPT);
                meter.mute = true;
                const frames = new Set(); // of this film, a frame given twice counts once
                for (const s of snaps) { const q = await pictureOf(s); if (q?.snap.roll === roll) frames.add(q.snap.fr); }
                const open = frames.size;
                const exact = snaps.length ? await checkSnapshot(snaps[k % snaps.length], (fr) => raws.get(fr), p.process) : { ok: false };
                meter.mute = false;
                done.developed += open;
                check(`…developed (${p.process}): twelve snapshots that open, one compared pixel by pixel, the film and its records gone`, done.developed - e1 === FILM && snaps.length === FILM && exact.ok &&
                    M.ctx.items.findIndex(sim, ITEM_EXPOSED) < 0 && worldStoreKeys().length === 0, { snaps: snaps.length, open, frames: [...frames], exact: exact.detail, left: worldStoreKeys().length });
                const near = snaps.filter((s) => s.slot < KEPT), s = near[k % Math.max(1, near.length)];
                if (VIEW && s) {
                    await hold(s.slot);
                    await look(() => sim.useItemInSlot(s.slot), [press(K.details)]);
                    if (k % 3 === 0) { // hung in a Photo Frame, looked at there, taken down
                        const key = frameKey({ dim: "minecraft:overworld", ...front });
                        dim.setBlockType(wall, "minecraft:stone");
                        dim.getBlock(front)?.setPermutation(BlockPermutation.resolve(FRAME_BLOCK, { "minecraft:block_face": "north", "filmcam:pic": 0 }));
                        await sleep(PRESS_GAP);
                        sim.useItemInSlotOnBlock(s.slot, front, Direction.North, { x: 0.5, y: 0.5, z: 0.5 });
                        const hung = !!await waitFor(() => M.ctx.frames.index.has(key), 30, 1);
                        await hold(STICK);
                        await look(() => sim.useItemInSlotOnBlock(STICK, front, Direction.North, { x: 0.5, y: 0.5, z: 0.5 }), [press(K.take)]);
                        await sleep(5);
                        const back = !M.ctx.frames.index.has(key) && snapshotsOf(sim).some((q) => q.pic === s.pic && q.snap === s.snap);
                        check("…one hung in a Photo Frame and taken down again, the same item", hung && back, { hung, back });
                        if (hung && back) done.hung++;
                        removeBlock(front);
                        removeBlock(wall);
                    }
                }
                // the snapshots go; one stays for the next film's development
                const box = inv(sim), keep = snapshotsOf(sim).find((s) => s.slot !== KEPT);
                if (keep) box.setItem(KEPT, box.getItem(keep.slot));
                for (const s of snapshotsOf(sim)) if (s.slot !== KEPT) box.setItem(s.slot, undefined);
            } else {
                if (slot >= 0) inv(sim).setItem(slot, undefined);
                deleteRoll(M.ctx.store, roll);
            }
            letGo();
            for (const e of dim.getEntities({ type: "minecraft:item" })) e.remove();
            await sleep(10);
            info("film", { film: k + 1, photos: done.photos, developed: done.developed, scene: scene.name, process: p.process, bytes, ...costs(meter.next("film")), errors: engineErrorCount() - e0, heap: heap() });
            if (k + 1 === ROUND || done.photos >= PHOTOS) await clean();
            if (taken < FILM) break; // the count would never be reached
        }
        line();
        const copies = world.structureManager.getWorldStructureIds().filter((id) => id.startsWith(FAR_COPY_PREFIX)).length;
        check("every photo asked for was taken, and every one developed", done.photos >= PHOTOS && (!DEVELOP || done.developed === done.photos), done);
        check("no engine error, no form error, nothing left in the store, no copy of far land", engineErrorCount() === e0 && done.formErrors === 0 && worldStoreKeys().length === 0 && copies === 0,
            { errors: engineErrorsSince(e0).slice(0, 5), formErrors: done.formErrors, keys: worldStoreKeys().slice(0, 5), copies });
    } finally {
        meter?.stop();
        scriptedEnd();
        input.sneaking(sim, false);
        letGo();
        cmd("time set 6000");
        cmd("weather clear");
        clearStage();
        clearZones();
        if (await view()) clearThin();
        for (const n of ["view", "strip0", "strip1"]) noArea(n);
        world.gameRules.randomTickSpeed = speed;
    }
});
