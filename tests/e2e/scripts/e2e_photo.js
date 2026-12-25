// E2E tests of the new drawing of the photo (docs/v0.3-PLAN.md, area E): films through the real shutter, queue and table,
// and what they cost in this engine. Test names start with "photo: ".
//
// The far scene stands on land made to sleep the way e2e_far.js explains it: two strips of ticking chunks beside the view
// keep everything between them in memory, and nothing in the middle ticks.
import { world, system, BlockPermutation, GameMode } from "@minecraft/server";
import { M, test, check, info, waitFor, sleep, dim, cmd, Y, spawnSim, engineErrorCount, engineErrorsSince, scriptedStart, scriptedEnd, drive, press } from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, give, SHOT, NEGATIVE_SIZE, openFrame, developedOf } from "./e2e_fixtures.js";
import {
    S, K, PRESS_GAP, buildStage, clearStage, photographer, raise, shoot, camAt, jobsOf, queueEmpty, snapshotsOf, snapshotChecks, rawsOf, startSampler, captureLine, tapTable, removeBlock,
} from "./e2e_flow.js";
import { settledClearSky } from "./e2e_capture.js";
import { __captureTest } from "./engine/capture_engine.js";
import { utf8Bytes } from "./core/codec.js";
import { readFrame, deleteRoll } from "./core/film_store.js";
import { kindOf, KIND_BLOCK, KIND_ENTITY } from "./core/pixel.js";
import { zoomFov } from "./core/zoom.js";
import { FAR_REACH } from "./core/reach.js";
import { warmCapture } from "./core/photo/capture.js";
import { FILM_PREFIX } from "./core/photo/film.js";
import { developSteps } from "./core/photo/draw.js";
import { packSteps } from "./core/photo/picture_text.js";
import { warmSteps, forget } from "./core/photo/tiles.js";

const TABLE = "filmcam:darkroom_table";
const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;
const fill = (x0, y0, z0, x1, y1, z1, id) => cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${id}`);
const drop = (/** @type {any[]} */ rolls) => { for (const r of new Set(rolls)) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ } };
/** A test of films. While core/codec.js cannot write one, the shutter stores 0.2.1's frames and there is nothing to test: the line says so. */
const photoTest = (/** @type {string} */ name, /** @type {() => Promise<void>} */ fn) => test(name, async () => {
    if (SHOT.film) await fn(); else info("NOT RUN: core/codec.js has no encodeFilmRecord, the shutter stores 0.2.1's frames");
}, { nocheats: true });

/** Run a generator in slices of about 20 ms, one a tick: its value, script ms, steps and the longest step. */
async function timed(steps) {
    let ms = 0, n = 0, longest = 0;
    for (;;) {
        const t0 = Date.now(); let last = t0;
        do {
            const s = steps.next(), now = Date.now(); n++; longest = Math.max(longest, now - last); last = now;
            if (s.done) return { value: s.value, cost: { ms: ms + now - t0, steps: n, longestStepMs: longest } };
        } while (last - t0 < 20);
        ms += last - t0;
        await sleep(1);
    }
}

photoTest("photo: the stage through the real shutter — a film of 120×90 rays whose record opens again, develops into a 240×180 picture and a 160×120 negative; the capture's status names its cost", async () => {
    /** @type {any} */ let roll;
    try {
        buildStage();
        const sim = await photographer("ff_photo_stage", S.ax);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        check("the photographer's camera is raised", await raise(sim));
        const e0 = engineErrorCount(), i = await shoot(sim);
        await queueEmpty();
        roll = camAt(sim)?.film?.roll;
        const raw = String(readFrame(M.ctx.store, roll, 0)), f = await openFrame(raw), last = __captureTest.area()?.last;
        check("one frame, stored, no ray threw, no engine error", i === 0 && last?.outcome === "stored" && last.stats?.throws === 0 && engineErrorsSince(e0).length === 0, { i, outcome: last?.outcome, throws: last?.stats?.throws, errors: engineErrorsSince(e0) });
        const px = f.ok ? JSON.parse(raw).px : "";
        check(`the record is a film (${FILM_PREFIX}) with its setting in the header and 120×90 words`, f.ok === true && String(px).startsWith(FILM_PREFIX) && f.header.set === 3 && f.header.w === 120 && f.header.h === 90 && f.words.length === 10800, f.ok ? { w: f.header.w, h: f.header.h, set: f.header.set } : f);
        if (!f.ok) return;
        const count = (/** @type {number} */ k) => f.words.reduce((/** @type {number} */ n, /** @type {number} */ w) => n + (kindOf(w) === k ? 1 : 0), 0);
        // a mob with a drawn shape is on the film's list, any other in the words
        check("…it holds the scene: blocks, mobs and cells of thin things", count(KIND_BLOCK) > 5000 && f.film.beasts.length + count(KIND_ENTITY) > 0 && f.film.cells.length > 0, { block: count(KIND_BLOCK), entity: count(KIND_ENTITY), mobs: f.film.beasts.length, cells: f.film.cells.length });
        const st = M.ENGINE.capture.status().last;
        check("ENGINE.capture.status(): the shot's script ms, its ticks from the shutter to the stored frame and the film text's ms", !!st && st.shotMs > 0 && st.filmMs > 0 && st.shotTicks > 1, st);
        const pic = await developedOf(raw), neg = await developedOf(raw, "negative");
        check("the picture is 240×180, the negative 160×120", pic?.w === 240 && pic.h === 180 && neg?.w === NEGATIVE_SIZE[0] && neg.h === NEGATIVE_SIZE[1], { pic: pic && [pic.w, pic.h], neg: neg && [neg.w, neg.h] });
        info("the stage's film", { bytes: utf8Bytes(raw), header: utf8Bytes(JSON.stringify(f.header)), surfaces: f.film.rec.surfaces.length, cells: f.film.cells.length, status: st });
    } finally {
        clearStage();
        drop([roll]);
    }
});

// ── thin things in land asleep ───────────────────────────────────────────────

const C = -31, D = -30, AT = Object.freeze({ x: C * 16 + 8, z: D * 16 + 15 });
const STRIPS = [C - 3, C + 3], ROWS = [D - 1, D + 5];
const VIEW = Object.freeze({ x0: (C - 5) * 16, x1: (C + 5) * 16 + 15, z0: (D - 1) * 16, z1: (D + 7) * 16 + 15 });
/**
 * Rows of thin things, 8 blocks wide: type, states, blocks to the right of and ahead of the photographer, height. A player's own land ticks
 * four chunks around (F153: |dx| + |dz| <= 5), so it sleeps from 65 blocks ahead on, and two chunks to a side from 49: hence ZOOM.
 */
const THIN = Object.freeze([
    ["reeds", {}, -33, 64, 3], ["oak_fence", {}, 24, 62, 2], ["bamboo", { bamboo_leaf_size: "large_leaves" }, -9, 66, 6], ["glass_pane", {}, 13, 66, 3],
    ["tall_grass", {}, -20, 66, 1], ["poppy", {}, 2, 66, 1], ["oak_fence", {}, -20, 88, 3], ["reeds", {}, 2, 86, 3], ["glass_pane", {}, 24, 84, 3],
]);
const ZOOM = 1.5;
const ticks = (x, z) => { try { return dim.isChunkLoaded({ x, y: Y, z }) === true; } catch { return false; } };
const asleep = (x, z) => { try { return !ticks(x, z) && !!dim.getBlockFromRay({ x: x + 0.5, y: 319, z: z + 0.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 400 }); } catch { return false; } };
const noArea = (/** @type {string} */ name) => cmd(`tickingarea remove e2e_ph_${name}`);
async function area(name, x0, z0, x1, z1) {
    cmd(`tickingarea add ${x0} -64 ${z0} ${x1} -40 ${z1} e2e_ph_${name} true`);
    return !!await waitFor(() => ticks(x0 + 1, z0 + 1) && ticks(x1 - 1, z1 - 1) && ticks(x0 + 1, z1 - 1) && ticks(x1 - 1, z0 + 1), 900, 5);
}
const view = () => area("view", VIEW.x0, VIEW.z0, VIEW.x1, VIEW.z1);
const columns = () => THIN.flatMap(([, , r, a]) => [[AT.x + r, AT.z + a], [AT.x + r + 7, AT.z + a]]);
const clearThin = () => { for (const [, , r, a, h] of THIN) { fill(AT.x + r, Y, AT.z + a, AT.x + r + 7, Y + h - 1, AT.z + a, "air"); fill(AT.x + r, Y - 1, AT.z + a + 1, AT.x + r + 7, Y - 1, AT.z + a + 1, "grass_block"); } };

photoTest("photo: thin things 60 to 90 blocks away in land asleep — sugar cane, bamboo, fences and panes stand in the film with the places and states the same land gives awake; what both shots cost", async () => {
    /** @type {any[]} */ const rolls = [];
    const speed = world.gameRules.randomTickSpeed;
    try {
        world.gameRules.randomTickSpeed = 0; // nothing grows between the two shots
        let ok = true;
        for (const [i, cx] of STRIPS.entries()) ok = await area(`strip${i}`, cx * 16, ROWS[0] * 16, cx * 16 + 15, ROWS[1] * 16 + 15) && ok;
        if (!check("the strips and the view load and tick", await view() && ok)) return;
        for (const [id, states, r, a, h] of THIN) {
            if (id === "reeds") fill(AT.x + r, Y - 1, AT.z + a + 1, AT.x + r + 7, Y - 1, AT.z + a + 1, "water");
            for (let y = 0; y < h; y++) for (let x = 0; x < 8; x++) dim.getBlock({ x: AT.x + r + x, y: Y + y, z: AT.z + a })?.setPermutation(BlockPermutation.resolve(`minecraft:${id}`, states));
        }
        const sky = await settledClearSky({ x: AT.x, y: Y, z: AT.z }); // no far land in the rain
        check("a settled clear sky", sky.ok, sky);
        const stands = THIN.map(([id, , r, a, h]) => dim.getBlock({ x: AT.x + r + 3, y: Y + h - 1, z: AT.z + a })?.typeId === `minecraft:${id}`);
        if (!check("the rows stand", stands.every(Boolean), stands)) return;
        const sim = spawnSim("filmcam_thin", AT.x, AT.z, 0, GameMode.Creative);
        sim.teleport({ x: AT.x + 0.5, y: Y, z: AT.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        await sleep(20);
        const take = async () => {
            const e0 = engineErrorCount();
            M.ENGINE.capture.shutter(sim, { tick: system.currentTick, mode: "plain", zoom: ZOOM, vfov: zoomFov(ZOOM), tele: false });
            const j = jobsOf(sim)[0]?.data;
            rolls.push(j?.roll);
            await queueEmpty(4000);
            const l = __captureTest.area()?.last;
            return { f: await openFrame(readFrame(M.ctx.store, j?.roll, j?.i)), errors: engineErrorsSince(e0), cost: M.ENGINE.capture.status().last, stats: l?.stats, far: l?.farStats, outcome: l?.outcome };
        };
        noArea("view");
        await sleep(60);
        check("no row's chunk ticks, all are in memory", columns().every(([x, z]) => asleep(x, z)), columns().map(([x, z]) => [ticks(x, z), asleep(x, z)]));
        const a = await take();
        check("…nor after the shot", columns().every(([x, z]) => asleep(x, z)));
        if (!check("the whole view ticks", await view())) return;
        await sleep(20);
        const b = await take();
        const line = (/** @type {any} */ s) => ({ cost: s.cost, casts: s.stats?.casts, throws: s.stats?.throws, far: s.far, cells: s.f.film?.cells.length, reach: s.f.header?.reach });
        info("the same view asleep and awake: script ms of the shot and of the film text, ticks from the shutter", { asleep: line(a), awake: line(b) });
        if (!check("both films are stored and open, no engine error", [a, b].every((s) => s.outcome === "stored" && s.f.ok && s.errors.length === 0), [a.errors, b.errors, a.f.ok, b.f.ok])) return;
        check(`the first read land asleep, the second none; both reach ${FAR_REACH}`, a.far?.drawn > 0 && b.far?.drawn === 0 && a.f.header.reach === FAR_REACH && b.f.header.reach === FAR_REACH, { a: a.far, b: b.far });
        check("…no copy was refused or lost, no ray threw", a.far?.refused === 0 && a.far.lost === 0 && a.stats?.throws === 0 && b.stats?.throws === 0, a.far);
        const list = (/** @type {any} */ s) => s.f.film.cells.map((/** @type {any} */ c) => JSON.stringify([c.type, c.x, c.y, c.z, c.v, c.light, r1(c.ox * 30), r1(c.oz * 30)])).sort();
        const la = list(a), lb = list(b), onlyA = la.filter((x) => !lb.includes(x)), onlyB = lb.filter((x) => !la.includes(x));
        const have = (/** @type {string} */ id) => a.f.film.cells.filter((/** @type {any} */ c) => c.type.endsWith(id)).length;
        const kinds = { reeds: have("reeds"), bamboo: have("bamboo"), oak_fence: have("oak_fence"), glass_pane: have("glass_pane") };
        check("cane, bamboo, fences and panes are in the list of the film shot asleep", Object.values(kinds).every((n) => n >= 6), kinds);
        const joins = new Set(a.f.film.cells.filter((/** @type {any} */ c) => /oak_fence|glass_pane/.test(c.type)).map((/** @type {any} */ c) => c.v));
        check("…a fence and a pane know their neighbours: some joined on both sides, some on one", joins.has(10) && (joins.has(2) || joins.has(8)), [...joins]);
        check("…every cell has the place, the states and the light it has awake", onlyA.length === 0 && onlyB.length === 0, { asleep: la.length, awake: lb.length, onlyAsleep: onlyA.slice(0, 5), onlyAwake: onlyB.slice(0, 5) });
        const differ = a.f.words.reduce((/** @type {number} */ n, /** @type {number} */ w, /** @type {number} */ i) => n + (w === b.f.words[i] ? 0 : 1), 0);
        check("…and every word of the picture is the same", differ === 0, { differ });
    } finally {
        drop(rolls);
        if (await view()) { clearThin(); await sleep(5); for (const e of dim.getEntities({ type: "minecraft:item", location: { x: AT.x, y: Y, z: AT.z }, maxDistance: 130 })) e.remove(); }
        for (const n of ["view", "strip0", "strip1"]) noArea(n);
        world.gameRules.randomTickSpeed = speed;
        await sleep(5);
    }
});

// ── what it costs ────────────────────────────────────────────────────────────

photoTest("photo: numbers for the notes — a shot, its film text, a development and the picture's text, each step's longest, the warm-up (info lines: this engine, this machine)", async () => {
    /** @type {any[]} */ const rolls = [];
    try {
        buildStage();
        const sim = await photographer("ff_photo_num", S.ax);
        camera(sim, { slot: 0 });
        filmRolls(sim, 1, 1);
        check("the photographer's camera is raised", await raise(sim));
        const shots = [];
        for (let k = 0; k < 3; k++) {
            const sm = startSampler();
            await shoot(sim);
            await queueEmpty();
            const st = sm.stop();
            shots.push({ ...(sm.captures[0] ? captureLine(sm.captures[0]) : {}), ...M.ENGINE.capture.status().last, maxTickMs: st.maxTickMs, maxSliceMs: st.maxSliceMs, tps: st.tps });
            await sleep(PRESS_GAP);
        }
        const roll = camAt(sim)?.film?.roll;
        rolls.push(roll);
        info("three shots of the stage through the real shutter", shots);
        check("three frames were stored", shots.length === 3 && shots.every((s) => (s.shotMs ?? 0) > 0), shots.length);
        const raw = String(readFrame(M.ctx.store, roll, 0)), f = await openFrame(raw), px = JSON.parse(raw).px, h = f.header;
        const drawn = [];
        for (const process of ["color", "bw", "night", "ir", "negative"]) {
            try {
                const d = await timed(developSteps(px, h, process, process === "negative" ? NEGATIVE_SIZE : undefined)), v = /** @type {any} */ (d.value);
                const t = v && process !== "negative" ? await timed(packSteps(v.codes, v.w, v.h, 11000)) : undefined;
                drawn.push({ process, size: v && [v.w, v.h], draw: d.cost, pack: t?.cost, chars: /** @type {any} */ (t?.value)?.pic.length, colours: /** @type {any} */ (t?.value)?.colours });
            } catch (e) { drawn.push({ process, error: String(e) }); }
        }
        info("one film's development by process (20 ms a tick): the drawing and the picture's text", drawn);
        check("every process was drawn", drawn.every((d) => !("error" in d) && !!d.size), drawn.filter((d) => "error" in d));
        forget();
        const tiles = await timed(warmSteps());
        const t0 = Date.now();
        warmCapture();
        info("the warm-up: every pattern in steps; the capture's tables again (built since the start: what is left of them)", { patterns: tiles.cost, captureMs: Date.now() - t0 });
        check("the patterns are built in short steps", tiles.cost.steps > 100, tiles.cost);
    } finally {
        clearStage();
        drop(rolls);
    }
});

photoTest("photo: two players' bursts of three while a film of twelve develops — every frame is stored, the development stands aside for all six and takes no turn, then goes on to twelve exact pictures; the ticks each frame took", async () => {
    const tablePos = { x: S.ax, y: Y, z: S.z + 2 };
    /** @type {any[]} */ const rolls = [];
    scriptedStart();
    try {
        buildStage();
        const c = spawnSim("ff_photo_dev", S.ax, S.z, 0), b = spawnSim("ff_photo_b", S.bx, S.z, 0), a = await photographer("ff_photo_a", S.ax - 3);
        for (const p of [a, b]) { camera(p, { slot: 0 }); filmRolls(p, 1, 1); }
        // twelve films: three real shots, four times over
        check("a camera is raised", await raise(a));
        for (let k = 0; k < 3; k++) { await shoot(a); await sleep(PRESS_GAP); }
        await queueEmpty(3000);
        const first = camAt(a)?.film?.roll;
        rolls.push(first);
        const three = [...rawsOf(first, [0, 1, 2]).values()];
        if (!check("three real frames", three.every((r) => typeof r === "string"))) return;
        const roll = loadedCamera(c, { records: Array.from({ length: 12 }, (_, i) => three[i % 3]), slot: 0 }).roll;
        rolls.push(roll);
        for (const [i, d] of ["red_dye", "yellow_dye", "blue_dye"].entries()) give(c, `minecraft:${d}`, 3, 2 + i);
        const want = rawsOf(roll, [...Array(12).keys()]);
        dim.setBlockType(tablePos, TABLE);
        await sleep(PRESS_GAP);
        b.useItemInSlot(0);
        await sleep(20);
        const alone = startSampler();
        await drive(async () => { tapTable(c, 0, tablePos); }, [press(K.develop)], 1);
        const dev = await waitFor(() => jobsOf(c).find((j) => j.kind === "develop" && j.startedTick !== undefined), 40, 1);
        if (!check("the development of twelve frames runs, its watchdog twelve frames long", !!dev && dev.data.frames.length === 12 && dev.units === 12, dev && { frames: dev.data.frames.length, units: dev.units })) return;
        await sleep(40);
        const before = alone.stop(), sm = startSampler(), t0 = system.currentTick;
        /** @type {number[]} */ const spent = [];
        const watch = system.runInterval(() => { if (jobsOf(a).length + jobsOf(b).length > 0) spent.push(M.ctx.queue.spent(dev.jobId)); }, 1);
        for (let k = 0; k < 3; k++) { a.useItemInSlot(0); b.useItemInSlot(0); await sleep(PRESS_GAP); }
        const stored = await waitFor(() => jobsOf(a).length + jobsOf(b).length === 0, 4000, 1);
        system.clearRun(watch);
        const tStored = system.currentTick - t0, st = sm.stop();
        rolls.push(camAt(b)?.film?.roll);
        check("six frames were taken and stored", !!stored && sm.captures.length === 6 && sm.captures.every((x) => x.outcome === "stored") && camAt(a)?.film?.n === 6 && camAt(b)?.film?.n === 3, { captures: sm.captures.map((x) => x.outcome), a: camAt(a)?.film?.n, b: camAt(b)?.film?.n });
        // the first tick's slice may still be the development's: it is set aside at the next tick's start
        check("the development got no slice from the second tick of the bursts to the last stored frame: no turn", spent.length > 10 && spent.at(-1) === spent[1], { ticks: spent.length, first: spent[1], last: spent.at(-1) });
        await queueEmpty(12000);
        const took = system.currentTick - dev.startedTick;
        await sleep(12);
        const snaps = snapshotsOf(c), res = await snapshotChecks(snaps, want);
        check("…then it went on: twelve snapshots, each exactly its film's development, one start", snaps.length === 12 && res.every((x) => x.ok), { n: snaps.length, bad: res.filter((x) => !x.ok).map((x) => x.detail) });
        info("two players' bursts of three beside a development of twelve", { ticksToTheLastStored: tStored, perFrame: sm.captures.map(captureLine), developmentAlone: before, meanwhile: st, development: { ticks: took, aside: dev.asideTicks, lastFrame: M.ENGINE.darkroom.status().last } });
    } finally {
        scriptedEnd();
        removeBlock(tablePos);
        clearStage();
        drop(rolls);
    }
});

// ── hook for the real-client bots (tests/e2e/bot/bots_photo.mjs) ──────────────
// `scriptevent filmcam_test:photo {"id":N,"op":…}` through the console; the answer is a log line FILMCAM_BOT {"id":N,…}.
/** Three real records of the stage per core: `film` = today's shutter, `old` = 0.2.1's. @type {Record<string, string[]>} */
const RECORDS = {};
/** A bot's twelve developed snapshots per kind, to be handed out again. @type {Record<string, any[]>} */
const DEVELOPED = {};
const botInv = (/** @type {any} */ p) => p.getComponent("minecraft:inventory").container;
const snapsIn = (/** @type {any} */ p) => { const c = botInv(p); return [...Array(c.size).keys()].map((i) => c.getItem(i)).filter((it) => it?.typeId.startsWith("filmcam:snapshot")); };
async function photoHook(/** @type {any} */ req) {
    const p = req.name ? world.getPlayers({ name: req.name })[0] : undefined, table = { x: S.ax, y: Y, z: S.z + 2 };
    if (req.name && !p) return { error: `no player ${req.name}` };
    switch (req.op) {
        case "records": { // both cores photograph the same stage
            const area = /** @type {any} */ (__captureTest.area()), was = area.useCore(req.kind === "old" ? "plan" : "photo");
            let roll;
            try {
                buildStage();
                const sim = await photographer("ff_photo_bot", S.ax);
                camera(sim, { slot: 0 });
                filmRolls(sim, 1, 1);
                await raise(sim);
                for (let k = 0; k < 3; k++) { await shoot(sim); await sleep(PRESS_GAP); }
                await queueEmpty(3000);
                roll = camAt(sim)?.film?.roll;
                RECORDS[req.kind] = [0, 1, 2].map((i) => String(readFrame(M.ctx.store, roll, i)));
                sim.remove();
            } finally {
                area.useCore(was);
                clearStage();
                drop([roll]);
            }
            return { bytes: RECORDS[req.kind].map(utf8Bytes) };
        }
        case "load": { // twelve frames in a camera, exactly their dyes, the table two blocks ahead
            const c = botInv(p);
            c.clearAll();
            p.teleport({ x: S.ax + 0.5, y: Y, z: S.z + 0.5 }, { rotation: { x: 30, y: 0 } });
            loadedCamera(p, { records: Array.from({ length: 12 }, (_, i) => RECORDS[req.kind][i % 3]), slot: 0 });
            for (const [i, d] of ["red_dye", "yellow_dye", "blue_dye"].entries()) give(p, `minecraft:${d}`, 3, 1 + i);
            dim.setBlockType(table, "minecraft:air");
            await sleep(20);
            dim.setBlockType(table, TABLE);
            return { table };
        }
        case "state": {
            const s = snapsIn(p);
            if (req.keep && s.length === 12) DEVELOPED[req.keep] = s;
            return { jobs: jobsOf(p).length, snapshots: s.length, bytes: s.map((it) => it.getDynamicPropertyIds().reduce((/** @type {number} */ n, /** @type {string} */ id) => n + utf8Bytes(String(it.getDynamicProperty(id))), 0)) };
        }
        case "fill": { // n of the developed snapshots; the last slot holds what the change below touches
            const c = botInv(p);
            c.clearAll();
            for (let i = 0; i < req.n; i++) c.setItem(i, DEVELOPED[req.kind][i % 12]);
            if (req.n < c.size) give(p, "minecraft:stone", 1, c.size - 1);
            return { size: c.size, snapshots: snapsIn(p).length };
        }
        case "touch": { // one inventory change: a stone more, or in a full inventory the last snapshot's name
            const c = botInv(p), it = c.getItem(c.size - 1);
            if (it.typeId === "minecraft:stone") it.amount++; else it.nameTag = "Changed";
            c.setItem(c.size - 1, it);
            return { type: it.typeId };
        }
        case "end":
            removeBlock(table);
            if (p) botInv(p).clearAll();
            return { ok: true };
        default:
            return { error: `unknown op ${req.op}` };
    }
}
system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_test:photo") return;
    const reply = (/** @type {number} */ id, /** @type {any} */ o) => console.warn("FILMCAM_BOT " + JSON.stringify({ id, ...o }));
    let req;
    try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { reply(-1, { error: String(e) }); return; }
    photoHook(req).then((r) => reply(req.id, { film: SHOT.film, ...r })).catch((e) => reply(req.id, { error: String(e) }));
});
