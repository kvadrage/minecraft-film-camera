// engine/queue_engine.js — THE work queue shared by capture (B) and develop (C) jobs (spec §6, §8, §11, F25), driven
// by a fake ctx: a fake tick, a fake ms clock, a recorded runInterval, deferred ctx.run calls flushed by hand.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createQueueEngine, install, SLICE_BY_KIND } from "../../src/behavior_pack/scripts/engine/queue_engine.js";
import {
    QUEUE_CAP, JOB_WATCHDOG_TICKS, JOB_MAX_TICKS, SHUTTER_RELOCK_TICKS, PLAYER_CAPTURES_MAX, PLAYER_DEVELOPS_MAX, RECOVER_TICKS, DEVELOP_PATIENCE_TICKS,
    DEVELOP_TURN_TICKS, CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT,
} from "../../src/behavior_pack/scripts/core/queue.js";
import { checkRaw, assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

function fakeCtx(load = "normal") {
    const c = {
        tick: 1000, ms: 0, intervals: new Map(), nextId: 1, deferred: [], errors: [], progress: [], handlers: new Map(),
        captureLoad: load,
    };
    const ctx = {
        now: () => c.tick,
        clock: () => c.ms,
        runInterval: (fn) => { const id = c.nextId++; c.intervals.set(id, fn); return id; },
        clearRun: (id) => c.intervals.delete(id),
        run: (fn) => c.deferred.push(fn),
        error: (w, e) => c.errors.push([w, String(e)]),
        settings: { get: () => ({ captureLoad: c.captureLoad }) },
        actionbar: { progress: (p, content) => { checkRaw(content, "queue progress"); c.progress.push([p.id, content]); } },
        playerById: (id) => ({ id }),
        on: (name, fn) => { c.handlers.set(name, fn); return () => {}; },
        queue: /** @type {any} */ (null),
    };
    return { c, ctx };
}
/** Advance one tick: run the interval (if any), then the deferred calls. */
function step(c) {
    c.tick += 1;
    for (const fn of [...c.intervals.values()]) fn();
    flush(c);
}
function flush(c) {
    while (c.deferred.length) c.deferred.shift()();
}
/** A job of `units` units, each "casting" `rays` rays and costing `ms` on the fake clock. */
function job(c, { units = 3, rays = 10, ms = 1, log = [], fail = -1, finish } = {}) {
    let done = 0;
    return {
        start: (j) => log.push(["start", j.jobId]),
        step: (j) => {
            if (done === fail) throw new Error("step failed");
            done += 1;
            c.ms += ms;
            log.push(["step", j.jobId, done]);
            return rays;
        },
        done: () => done >= units,
        finish: finish ?? ((j) => log.push(["finish", j.jobId])),
        progress: () => ({ text: `${done}/${units}` }),
        released: (j, reason, err) => log.push(["released", j.jobId, reason, err === undefined ? undefined : String(err)]),
    };
}

test("a job runs start → steps (in slices) → finish → released('done') exactly once; the interval lives only while needed", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const r = q.enqueue({ playerId: "p1", kind: "capture", reserve: 1, data: { roll: "r0ll0001" }, handlers: job(c, { log }) });
    assert.equal(r.ok, true);
    assert.equal(q.running(), true, "the interval started with the first job");
    assert.equal(q.isBusy("p1"), true);
    assert.equal(q.reserved(), 1);
    assert.deepEqual([...q.queuedRolls()], ["r0ll0001"]);
    step(c);
    assert.deepEqual(log.map((x) => x[0]), ["start", "step", "step", "step", "finish", "released"]);
    assert.deepEqual(log.at(-1), ["released", "j1", "done", undefined]);
    assert.equal(q.running(), false, "the interval stopped when the queue emptied");
    assert.equal(c.intervals.size, 0);
    assert.equal(q.reserved(), 0);
    assert.equal(q.isBusy("p1"), true, "the shutter stays locked right after the release");
    c.tick += SHUTTER_RELOCK_TICKS;
    assert.equal(q.isBusy("p1"), false);
    assert.deepEqual(c.progress.at(-1), ["p1", null], "the progress line is cleared at the release");
    const st = q.status();
    assert.equal(st.stats.capture.jobs, 1);
    assert.equal(st.stats.capture.rays, 30);
    assert.equal(st.size, 0);
    assert.deepEqual(c.errors, []);
});

test("one active job world-wide: a second player's job waits; refusals: player, relock, full", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    // a 20 ms capture budget, 1 ms per unit, the clock is read every 16 rays: a 60-unit job needs several ticks
    q.enqueue({ playerId: "a", kind: "capture", handlers: job(c, { units: 60, rays: 16, ms: 1, log }) });
    q.enqueue({ playerId: "b", kind: "develop", handlers: job(c, { units: 2, log }) });
    assert.deepEqual(q.enqueue({ playerId: "a", kind: "develop", handlers: job(c) }), { ok: false, reason: "player" });
    step(c);
    assert.ok(!log.some((x) => x[1] === "j2"), "b waits while a is active");
    assert.equal(q.status().active?.jobId, "j1");
    for (let i = 0; i < 20 && q.running(); i++) step(c);
    const order = log.filter((x) => x[0] === "released").map((x) => x[1]);
    assert.deepEqual(order, ["j1", "j2"]);
    assert.deepEqual(q.enqueue({ playerId: "a", kind: "capture", handlers: job(c) }), { ok: false, reason: "relock" });
    c.tick += SHUTTER_RELOCK_TICKS;
    for (let i = 0; i < QUEUE_CAP; i++) assert.equal(q.enqueue({ playerId: `p${i}`, kind: "capture", handlers: job(c) }).ok, true);
    assert.deepEqual(q.enqueue({ playerId: "late", kind: "capture", handlers: job(c) }), { ok: false, reason: "full" });
});

test("the time budget, one for both kinds since 0.3: 20 ms per tick, 5 ms with captureLoad light (read when the job starts)", () => {
    const perTick = (load, kind) => {
        const { c, ctx } = fakeCtx(load);
        const q = createQueueEngine(ctx);
        const log = [];
        q.enqueue({ playerId: "p", kind, handlers: job(c, { units: 1000, rays: 16, ms: 0.5, log }) });
        step(c);
        return log.filter((x) => x[0] === "step").length;
    };
    assert.equal(perTick("normal", "capture"), 40, "v0.2: 20 ms / 0.5 ms (the 5-ms slices of v0.1 lost 25–40 % to per-slice costs)");
    assert.equal(perTick("light", "capture"), 10, "captureLoad light: 5 ms");
    assert.equal(perTick("normal", "develop"), 40, "a development too: 20 ms (0.2.1 gave it 5: a new picture took 9-12 s)");
    assert.equal(perTick("light", "develop"), 10, "develop, light: 5 ms");
});

test("v0.2 the capture pacer: a slow tick (> 60 ms between two slices) backs the job off to 10, then 5 ms; fast ticks bring 20 back; status() shows it; a new busy period starts at 20 — and the idle status says so (it kept the last busy period's level)", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const units = () => log.filter((x) => x[0] === "step").length;
    q.enqueue({ playerId: "p", kind: "capture", handlers: job(c, { units: 100000, rays: 16, ms: 0.5, log }) });
    step(c); // the first slice: no tick measured yet
    assert.equal(units(), 40, "20 ms");
    assert.equal(q.status().captureRayMs, 20);
    const slice = () => { const n = units(); step(c); return units() - n; };
    c.ms += 30; // with the 20 ms slice: a 50-ms tick
    assert.equal(slice(), 40, "a tick of 50 ms: still 20 ms");
    c.ms += 45; // 20 + 45 = 65 ms: slow
    assert.equal(slice(), 20, "after a 65-ms tick: 10 ms");
    assert.equal(q.status().captureRayMs, 10);
    c.ms += 60; // 10 + 60 = 70 ms: slow again
    assert.equal(slice(), 10, "after another slow tick: 5 ms");
    c.ms += 200;
    assert.equal(slice(), 10, "never below 5 ms");
    for (let k = 0; k < RECOVER_TICKS - 1; k++) slice(); // fast ticks (5 ms each)
    assert.equal(slice(), 20, `${RECOVER_TICKS} fast ticks: 10 ms again`);
    for (let k = 0; k < RECOVER_TICKS - 1; k++) slice();
    assert.equal(slice(), 40, "and 20 ms");
    // a development is paced alike (0.3)
    const d = fakeCtx();
    const dq = createQueueEngine(d.ctx);
    const dlog = [];
    dq.enqueue({ playerId: "p", kind: "develop", handlers: job(d.c, { units: 100000, rays: 0, ms: 0.5, log: dlog }) });
    const dsteps = [];
    for (const wait of [0, 100, 100, 100]) {
        d.c.ms += wait;
        const n = dlog.filter((x) => x[0] === "step").length;
        step(d.c);
        dsteps.push(dlog.filter((x) => x[0] === "step").length - n);
    }
    assert.deepEqual(dsteps, [40, 20, 10, 10], "a development: 20 ms, then 10 and 5 after slow ticks");
    // a new busy period starts over at 20 ms
    const e = fakeCtx();
    const eq = createQueueEngine(e.ctx);
    const elog = [];
    eq.enqueue({ playerId: "p", kind: "capture", handlers: job(e.c, { units: 50, rays: 16, ms: 0.5, log: elog }) });
    step(e.c);
    e.c.ms += 100;
    step(e.c); // the job ends in this (slow) tick: the queue empties, the interval stops
    assert.equal(eq.running(), false);
    assert.equal(eq.status().captureRayMs, CAPTURE_RAY_MS[0], "idle: what the next capture gets — 20 ms, although the last busy period ended backed off to 10");
    e.c.captureLoad = "light";
    assert.equal(eq.status().captureRayMs, CAPTURE_RAY_MS_LIGHT, "idle with captureLoad light: the next capture gets 5 ms");
    e.c.captureLoad = "normal";
    eq.enqueue({ playerId: "q", kind: "capture", handlers: job(e.c, { units: 1000, rays: 16, ms: 0.5, log: elog }) });
    const before = elog.filter((x) => x[0] === "step").length;
    e.c.ms += 500; // a long pause between the two busy periods is no tick
    step(e.c);
    assert.equal(elog.filter((x) => x[0] === "step").length - before, 40, "20 ms again");
    assert.equal(eq.status().captureRayMs, 20);
    // busy and backed off, the status is the pacer's level; back to idle it is 20 again
    e.c.ms += 100;
    step(e.c);
    assert.deepEqual([eq.running(), eq.status().captureRayMs], [true, 10], "busy after a slow tick: 10 ms");
    e.c.captureLoad = "light";
    assert.equal(eq.status().captureRayMs, CAPTURE_RAY_MS_LIGHT, "the setting switched to light: a capture starting now gets 5 ms");
    e.c.captureLoad = "normal";
    eq.releasePlayer("q");
    flush(e.c);
    assert.deepEqual([eq.running(), eq.status().captureRayMs], [false, 20]);
    assert.deepEqual(c.errors, []);
});

test("v0.2 per player: up to PLAYER_CAPTURES_MAX captures (perPlayer), run in order; the next is refused; a one-job kind still waits for none; jobsOf lists them", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const cap = () => q.enqueue({ playerId: "a", kind: "capture", reserve: 1, perPlayer: PLAYER_CAPTURES_MAX, handlers: job(c, { units: 2, log }) });
    const r = [cap(), cap(), cap()];
    assert.ok(r.every((x) => x.ok), JSON.stringify(r));
    assert.deepEqual(cap(), { ok: false, reason: "player" });
    assert.deepEqual(q.enqueue({ playerId: "a", kind: "develop", handlers: job(c) }), { ok: false, reason: "player" });
    assert.deepEqual(q.jobsOf("a").map((j) => j.jobId), ["j1", "j2", "j3"]);
    assert.equal(q.reserved(), 3);
    for (let i = 0; i < 10 && q.running(); i++) step(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[1]), ["j1", "j2", "j3"], "in shutter order");
    assert.equal(cap().ok, true, "a capture is never relocked after a release");
    assert.deepEqual(q.enqueue({ playerId: "a", kind: "develop", handlers: job(c) }), { ok: false, reason: "player" });
});

test("a throwing step / start / finish releases the job with 'error' (logged once) and the queue goes on", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    q.enqueue({ playerId: "a", kind: "capture", handlers: job(c, { log, fail: 1 }) });
    q.enqueue({ playerId: "b", kind: "develop", handlers: { ...job(c, { log }), start: () => { throw new Error("start failed"); } } });
    q.enqueue({ playerId: "c", kind: "develop", handlers: job(c, { log, finish: () => { throw new Error("commit failed"); } }) });
    q.enqueue({ playerId: "d", kind: "capture", handlers: job(c, { log }) });
    for (let i = 0; i < 10 && q.running(); i++) step(c);
    const rel = log.filter((x) => x[0] === "released").map((x) => [x[1], x[2], x[3]]);
    assert.deepEqual(rel, [
        ["j1", "error", "Error: step failed"],
        ["j4", "done", undefined], // the second capture goes before the developments
        ["j2", "error", "Error: start failed"],
        ["j3", "error", "Error: commit failed"],
    ]);
    assert.equal(c.errors.length, 3);
    assert.equal(q.status().stats.capture.errors, 1);
    assert.equal(q.status().stats.develop.errors, 2);
});

test("finish() returning false parks the job (B's commit retry); wait() paces the retries; the watchdog ends it at 400 ticks", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    let tries = 0, until = 0;
    const h = {
        ...job(c, { units: 1, log }),
        wait: () => c.tick < until,
        finish: () => { tries += 1; until = c.tick + 10; return tries >= 3; },
    };
    q.enqueue({ playerId: "a", kind: "capture", handlers: h });
    for (let i = 0; i < 40 && q.running(); i++) step(c);
    assert.equal(tries, 3);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[2]), ["done"]);
    // a job that never finishes is released by the watchdog
    c.tick += SHUTTER_RELOCK_TICKS;
    q.enqueue({ playerId: "b", kind: "develop", handlers: { ...job(c, { units: 1, log }), finish: () => false } });
    for (let i = 0; i < JOB_WATCHDOG_TICKS + 5 && q.running(); i++) step(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[2]), ["done", "watchdog"]);
    assert.equal(q.running(), false);
});

test("v0.2 the watchdog releases a job that stopped working, never one that is only slow: a capture of more than 400 ticks of slices (a 160×120 frame at the 5-ms budget of captureLoad light) ends 'done'; a job held by wait() is released 400 ticks after its last step; one that never ends, 2400 ticks after its activation", () => {
    const { c, ctx } = fakeCtx("light");
    const q = createQueueEngine(ctx);
    const reasons = (/** @type {any[]} */ log) => log.filter((x) => x[0] === "released").map((x) => x[2]);
    // 5 ms per tick at 0.5 ms per unit of 16 rays → 10 units per tick: 6,000 units are 600 ticks of steady work
    const log = [];
    q.enqueue({ playerId: "slow", kind: "capture", reserve: 1, handlers: job(c, { units: 6000, rays: 16, ms: 0.5, log }) });
    let ticks = 0;
    while (q.running() && ticks < 1000) {
        step(c);
        ticks += 1;
    }
    assert.deepEqual(reasons(log), ["done"], "a capture that keeps working is not lost to the watchdog");
    assert.equal(ticks, 600);
    assert.ok(ticks > JOB_WATCHDOG_TICKS, "longer than the watchdog's 400 ticks");
    assert.equal(q.status().stats.capture.errors, 0);
    // a develop job (5 ms per tick at light: 10 units) of 5,000 units: 500 ticks
    const logD = [];
    q.enqueue({ playerId: "dev", kind: "develop", handlers: job(c, { units: 5000, rays: 0, ms: 0.5, log: logD }) });
    for (ticks = 0; q.running() && ticks < 1000; ticks++) step(c);
    assert.deepEqual([reasons(logD), ticks], [["done"], 500], "a long development neither");
    // a job that stops working (held by wait() after 100 ticks of steps) is released 400 ticks after its last step
    const logH = [];
    let hold = false;
    q.enqueue({ playerId: "held", kind: "capture", reserve: 1, handlers: { ...job(c, { units: 1e9, rays: 16, ms: 0.5, log: logH }), wait: () => hold } });
    for (let i = 0; i < 100; i++) step(c);
    const worked = c.tick;
    hold = true;
    while (q.running() && c.tick < worked + 1000) step(c);
    assert.deepEqual(reasons(logH), ["watchdog"]);
    assert.equal(c.tick - worked, JOB_WATCHDOG_TICKS + 1, "400 ticks without a step, then released");
    assert.equal(q.reserved(), 0);
    // a job that works for ever is released 2400 ticks after its activation: the one active slot is never held for good
    const logE = [];
    const endless = { ...job(c, { units: 1e9, rays: 16, ms: 0.5 }), released: (/** @type {any} */ j, /** @type {string} */ reason) => logE.push(["released", j.jobId, reason]) };
    q.enqueue({ playerId: "endless", kind: "capture", handlers: endless });
    step(c); // activated in this tick
    const started = c.tick;
    while (q.running() && c.tick < started + JOB_MAX_TICKS + 100) step(c);
    assert.deepEqual(reasons(logE), ["watchdog"]);
    assert.equal(c.tick - started, JOB_MAX_TICKS + 1);
    assert.deepEqual(c.errors, []);
});

test("0.3 a film of twelve on a slow host: 12 frames of 993 ms of script, 2.1 times as much in slices of 5 ms (F52), are more than 2400 ticks of the slot — with its `units` the job ends 'done', without them the watchdog would take it; units() is what ctx.queue.jobs() shows", () => {
    const run = (/** @type {number | undefined} */ units) => {
        const { c, ctx } = fakeCtx("light");
        const q = createQueueEngine(ctx);
        const log = [];
        const total = 12 * 993 * 2.1, ms = 0.5;
        const steps = Math.ceil(total / ms);
        let done = 0;
        const r = q.enqueue({ playerId: "kid", kind: "develop", perKind: 1, units, handlers: {
            step: () => { done += 1; c.ms += ms; return 0; }, done: () => done >= steps, released: (/** @type {any} */ _j, /** @type {string} */ reason) => log.push(reason),
        } });
        assert.ok(r.ok);
        assert.equal(q.jobs()[0].units, units ?? 1);
        let ticks = 0;
        while (q.running() && ticks < 10000) {
            step(c);
            ticks += 1;
        }
        return { log, ticks, share: done / steps };
    };
    const film = run(12);
    assert.deepEqual(film.log, ["done"]);
    assert.ok(film.ticks > 2 * JOB_MAX_TICKS && film.ticks < 12 * JOB_MAX_TICKS / 4, `${film.ticks} ticks: past the limit of one frame, far below that of twelve`);
    const lost = run(undefined);
    assert.deepEqual(lost.log, ["watchdog"], "0.2.1's limit would have thrown the film's development away");
    assert.ok(lost.share < 0.5);
});

test("0.3 a capture whose last steps make its film's text answers { rays: 0, work: 16 }: its ticks stay within the budget and one step, and the ray counts of the status stay the rays cast", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    let n = 0;
    const PIXELS = 400, TEXT = 30, TEXT_MS = 9;
    q.enqueue({ playerId: "p", kind: "capture", handlers: {
        step: () => { n += 1; c.ms += n <= PIXELS ? 0.05 : TEXT_MS; return n <= PIXELS ? 1 : { rays: 0, work: 16 }; }, done: () => n >= PIXELS + TEXT,
    } });
    const slices = [];
    while (q.running()) {
        step(c);
        slices.push(q.status().lastTickMs);
    }
    assert.ok(Math.max(...slices) <= CAPTURE_RAY_MS[0] + TEXT_MS + 1e-9, `the longest slice: ${Math.max(...slices)} ms (counted as single rays, 16 steps would have run: 144 ms)`);
    assert.equal(q.status().stats.capture.rays, PIXELS, "a film step is no ray");
});

test("develop slices stay inside the budget: ray-less steps are timed one by one (no 32-step floor)", () => {
    assert.deepEqual({ ...SLICE_BY_KIND.develop }, { minRays: 1, checkEvery: 1 });
    assert.deepEqual({ ...SLICE_BY_KIND.capture }, {}, "captures keep the spec's 16-ray clock checks and 32-ray floor");
    const rowsPerTick = (load, rowMs) => {
        const { c, ctx } = fakeCtx(load);
        const q = createQueueEngine(ctx);
        const log = [];
        q.enqueue({ playerId: "p", kind: "develop", handlers: job(c, { units: 720, rays: 0, ms: rowMs, log }) });
        step(c);
        return { rows: log.filter((x) => x[0] === "step").length, ms: q.status().lastTickMs };
    };
    const n = rowsPerTick("normal", 0.33), l = rowsPerTick("light", 0.33);
    assert.equal(n.rows, 61, "20 ms / 0.33 ms per row: the first clock read past 20 ms");
    assert.ok(n.ms < 20 + 0.33 + 1e-9, `normal: ${n.ms} ms`);
    assert.equal(l.rows, 16, "light: 5 ms / 0.33 ms (the critique's probe ran 32 rows, 10.6 ms)");
    assert.ok(l.ms < 5 + 0.33 + 1e-9, `light: ${l.ms} ms`);
    assert.equal(rowsPerTick("normal", 40).rows, 1, "a row slower than the whole budget still makes progress: one per tick");
    // a capture step that reports 0 rays (haze) still counts 1 towards its 16-ray clock checks (unchanged): 20 ms at
    // 0.33 ms per unit → the first check past 20 ms, at 64 units
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    q.enqueue({ playerId: "p", kind: "capture", handlers: job(c, { units: 1000, rays: 0, ms: 0.33, log }) });
    step(c);
    assert.equal(log.filter((x) => x[0] === "step").length, 64);
});

test("start() and finish() are timed into the job's stats; a start() that used the whole budget gets no slice that tick", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const h = { ...job(c, { units: 3, rays: 10, ms: 1, log }), start: () => { c.ms += 21; log.push(["start"]); }, finish: () => { c.ms += 2; log.push(["finish"]); } };
    q.enqueue({ playerId: "p", kind: "capture", handlers: h });
    step(c);
    assert.deepEqual(log.map((x) => x[0]), ["start"], "21 ms of start() > the 20 ms capture budget: no steps in that tick");
    step(c);
    assert.deepEqual(log.map((x) => x[0]), ["start", "step", "step", "step", "finish", "released"]);
    assert.equal(q.status().stats.capture.ms, 21 + 3 + 2, "start + steps + finish");
});

test("a parked job (its commit waits) keeps its reservation and its player's lock while the next player's capture runs and finishes; a development enqueued after a parked CAPTURE waits for its commit (the invariant)", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    let cameraBack = false, until = 0, tries = 0;
    // A: a capture whose commit must wait (v0.1: the camera on the cursor) — retried every 10 ticks until it goes through
    const a = {
        ...job(c, { units: 2, log }),
        wait: () => c.tick < until,
        finish: (j) => { tries += 1; log.push(["finish", j.jobId, cameraBack]); if (!cameraBack) { until = c.tick + 10; return false; } return true; },
    };
    q.enqueue({ playerId: "A", kind: "capture", reserve: 1, data: { roll: "rA" }, handlers: a });
    q.enqueue({ playerId: "B", kind: "capture", reserve: 1, data: { roll: "rB" }, handlers: job(c, { units: 3, log }) });
    q.enqueue({ playerId: "D", kind: "develop", data: { roll: "rD" }, handlers: job(c, { units: 3, log }) });
    step(c); // A works and parks
    let st = q.status();
    assert.equal(st.parked, 1);
    assert.equal(st.active, null, "A no longer holds the active slot");
    assert.equal(q.isBusy("A"), true, "A's shutter stays locked while its frame waits");
    assert.equal(q.reserved(), 2, "A's store frame stays reserved");
    assert.deepEqual([...q.queuedRolls()].sort(), ["rA", "rB", "rD"], "the prune keeps away from every roll");
    assert.deepEqual(q.enqueue({ playerId: "A", kind: "capture", handlers: job(c) }), { ok: false, reason: "player" });
    step(c); // B runs now, without waiting for A's camera
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => [x[1], x[2]]), [["j2", "done"]], "B finished first");
    assert.equal(q.running(), true, "the parked job keeps the interval for its retries");
    for (let i = 0; i < 12; i++) step(c);
    assert.ok(tries >= 2, "retried every 10 ticks");
    assert.ok(!log.some((x) => x[1] === "j3"), "the development enqueued after A does not start while A's frame is not stored");
    assert.deepEqual([q.status().active, q.status().waiting], [null, 1]);
    cameraBack = true;
    for (let i = 0; i < 12 && q.running(); i++) step(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => [x[1], x[2]]), [["j2", "done"], ["j1", "done"], ["j3", "done"]], "A's commit, then the development");
    st = q.status();
    assert.equal(st.parked, 0);
    assert.equal(q.reserved(), 0);
    assert.equal(q.running(), false);
    assert.deepEqual(c.errors, []);
});

test("a parked job is released when its player leaves (once) and by the watchdog", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    q.enqueue({ playerId: "A", kind: "capture", reserve: 1, handlers: { ...job(c, { units: 1, log }), finish: () => false } });
    step(c);
    assert.equal(q.status().parked, 1);
    assert.equal(q.releasePlayer("A"), true);
    assert.equal(q.releasePlayer("A"), false);
    flush(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[2]), ["left"]);
    assert.equal(q.running(), false);
});

test("cancel and releasePlayer release exactly once (queued or active); the released callback is deferred", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const a = q.enqueue({ playerId: "a", kind: "capture", handlers: job(c, { units: 100, rays: 16, ms: 1, log }) });
    q.enqueue({ playerId: "b", kind: "develop", handlers: job(c, { log }) });
    step(c); // a is active
    assert.equal(a.ok && q.cancel(a.job.jobId), true);
    assert.equal(a.ok && q.cancel(a.job.jobId), false, "a second cancel releases nothing");
    assert.ok(!log.some((x) => x[0] === "released"), "released runs deferred (ctx.run), never inside the caller");
    flush(c);
    assert.equal(q.releasePlayer("b"), true);
    assert.equal(q.releasePlayer("b"), false);
    flush(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => [x[1], x[2]]), [["j1", "cancel"], ["j2", "left"]]);
    assert.equal(q.running(), false);
});

test("enqueue needs step and done; install() puts the queue on ctx.queue and releases a leaving player's jobs (deferred) — all but the keepOnLeave ones (v0.2 captures)", () => {
    const { c, ctx } = fakeCtx();
    assert.throws(() => createQueueEngine(ctx).enqueue(/** @type {any} */ ({ playerId: "a", kind: "capture", handlers: {} })), TypeError);
    install(ctx);
    assert.ok(ctx.queue && typeof ctx.queue.enqueue === "function");
    const log = [];
    ctx.queue.enqueue({ playerId: "a", kind: "develop", handlers: job(c, { units: 100, rays: 16, ms: 1, log }) });
    c.handlers.get("before.playerLeave")({ player: { id: "a" } });
    assert.equal(ctx.queue.jobOf("a")?.playerId, "a", "nothing released inside the (restricted) before-event");
    flush(c); // the deferred release
    flush(c); // its released callback
    assert.equal(ctx.queue.jobOf("a"), undefined);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[2]), ["left"]);
    // captures (keepOnLeave) outlive the leave: the commit needs nothing of the player
    const klog = [];
    const k1 = ctx.queue.enqueue({ playerId: "b", kind: "capture", perPlayer: 3, keepOnLeave: true, handlers: job(c, { units: 2, log: klog }) });
    const k2 = ctx.queue.enqueue({ playerId: "b", kind: "capture", perPlayer: 3, keepOnLeave: true, handlers: job(c, { units: 2, log: klog }) });
    const plain = ctx.queue.enqueue({ playerId: "b", kind: "capture", perPlayer: 3, handlers: job(c, { units: 2, log: klog }) });
    assert.ok(k1.ok && k2.ok && plain.ok);
    c.handlers.get("before.playerLeave")({ player: { id: "b" } });
    flush(c);
    flush(c);
    assert.deepEqual(ctx.queue.jobsOf("b").map((j) => j.jobId), [k1.ok && k1.job.jobId, k2.ok && k2.job.jobId], "the two keepOnLeave captures stay");
    assert.deepEqual(klog.filter((x) => x[0] === "released").map((x) => [x[1], x[2]]), [[plain.ok && plain.job.jobId, "left"]]);
    for (let i = 0; i < 5 && ctx.queue.jobsOf("b").length; i++) step(c);
    assert.deepEqual(klog.filter((x) => x[0] === "released").map((x) => x[2]), ["left", "done", "done"], "they ran to their end");
    // releasePlayer, asked for explicitly, releases every job of the player, keepOnLeave or not
    ctx.queue.enqueue({ playerId: "c", kind: "capture", perPlayer: 3, keepOnLeave: true, handlers: job(c, { units: 100, rays: 16, ms: 1, log: klog }) });
    ctx.queue.enqueue({ playerId: "c", kind: "capture", perPlayer: 3, keepOnLeave: true, handlers: job(c, { units: 100, rays: 16, ms: 1, log: klog }) });
    assert.equal(ctx.queue.releasePlayer("c"), true);
    assert.equal(ctx.queue.releasePlayer("c"), false);
    flush(c);
    assert.deepEqual(klog.filter((x) => x[0] === "released").map((x) => x[2]).slice(-2), ["left", "left"]);
    assert.equal(ctx.queue.status().size, 0);
});

test("F34: a stale run of a stopped interval (still due in the tick its clearRun came) neither ticks nor stops the new one", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    q.enqueue({ playerId: "p1", kind: "capture", reserve: 1, data: { roll: "r0ll0001" }, handlers: job(c, { log, units: 1 }) });
    const [staleFn] = [...c.intervals.values()];
    step(c); // the job runs and the queue empties: the interval is cleared
    assert.equal(c.intervals.size, 0);
    c.tick += SHUTTER_RELOCK_TICKS;
    const log2 = [];
    q.enqueue({ playerId: "p2", kind: "capture", reserve: 1, data: { roll: "r0ll0002" }, handlers: job(c, { log: log2, units: 2 }) });
    assert.equal(c.intervals.size, 1, "a new interval");
    staleFn(); // the old interval's run that was still due this tick
    flush(c);
    assert.deepEqual(log2, [], "the stale run did not tick the queue");
    assert.equal(q.running(), true, "and did not stop the new interval");
    step(c);
    assert.deepEqual(log2.map((x) => x[0]), ["start", "step", "step", "finish", "released"]);
});

// ── v0.2: captures before developments (core/queue.js startNext) on the REAL queue engine ──────────────────────────────
/** A capture of `ticks` ticks at the 20-ms budget (two units of 16 rays and 10 ms per tick). */
const captureJob = (c, ticks, log) => job(c, { units: 2 * ticks, rays: 16, ms: 10, log });
/** A development of `ticks` ticks at the 20-ms budget (two ray-less units of 10 ms per tick; one per tick at light). */
const developJob = (c, ticks, log) => job(c, { units: 2 * ticks, rays: 0, ms: 10, log });
const stepsOf = (log, id) => log.filter((x) => x[0] === "step" && x[1] === id).map((x) => x[2]);
const count = (log, what, id) => log.filter((x) => x[0] === what && x[1] === id).length;
const releasedAt = (c, log, id) => { const k = log.findIndex((x) => x[0] === "released" && x[1] === id); return k < 0 ? undefined : k; };

test("v0.2 captures before developments: a frame shot while a development runs is finished one capture later, not one development later — the development stands aside at the next tick, keeps its progress line, is listed among the waiting jobs, and goes on where it stopped: ONE start, every step once, its budget and stats carried on", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const dlog = [], clog = [];
    const d = q.enqueue({ playerId: "kid", kind: "develop", perKind: PLAYER_DEVELOPS_MAX, data: { roll: "rKid" }, handlers: developJob(c, 40, dlog) });
    assert.ok(d.ok);
    for (let i = 0; i < 10; i++) step(c);
    assert.deepEqual([count(dlog, "start", "j1"), stepsOf(dlog, "j1").length], [1, 20], "ten ticks of the development");
    assert.deepEqual(c.progress.at(-1), ["kid", { text: "20/80" }]);
    // the other player shoots: a capture of ten ticks
    const shot = c.tick;
    const k = q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, data: { roll: "rGuest", i: 0 }, handlers: captureJob(c, 10, clog) });
    assert.ok(k.ok);
    assert.equal(q.status().active?.jobId, "j1", "nothing moves inside the shutter tick");
    c.captureLoad = "light"; // (the setting changes while the development stands aside: its budget was read at its start)
    const p0 = c.progress.length;
    step(c);
    assert.deepEqual([count(clog, "start", "j2"), stepsOf(clog, "j2").length], [1, 2], "the capture started in the tick after its shutter");
    assert.equal(stepsOf(dlog, "j1").length, 20, "the development did not step in that tick");
    let st = q.status();
    assert.deepEqual([st.size, st.waiting, st.parked, st.active?.jobId, st.active?.kind], [2, 1, 0, "j2", "capture"]);
    assert.deepEqual(st.aside, { jobId: "j1", playerId: "kid", kind: "develop", age: 10, waited: 0 }, "status: the development set aside (ten ticks of work so far)");
    assert.deepEqual(q.jobs().map((j) => [j.jobId, j.kind]), [["j2", "capture"], ["j1", "develop"]], "jobs(): the active capture, then the development among the waiting");
    assert.deepEqual([q.jobOf("kid")?.jobId, q.jobsOf("kid").map((j) => j.jobId), q.isBusy("kid")], ["j1", ["j1"], true], "it is still its player's job");
    assert.deepEqual([...q.queuedRolls()].sort(), ["rGuest", "rKid"], "the prune keeps away from its roll");
    assert.deepEqual(c.progress.slice(p0).filter((x) => x[0] === "kid"), [["kid", { text: "20/80" }]], "its progress line is posted while it stands aside: the same 25 %");
    for (let i = 0; i < 8; i++) step(c);
    assert.equal(stepsOf(dlog, "j1").length, 20, "still aside");
    assert.equal(c.progress.slice(p0).filter((x) => x[0] === "kid").length, 9, "its line every tick, so it never fades or expires");
    assert.ok(c.progress.slice(p0).every((x) => x[0] !== "kid" || x[1]?.text === "20/80"));
    step(c);
    assert.deepEqual(clog.at(-1), ["released", "j2", "done", undefined]);
    assert.equal(c.tick - shot, 10, "the frame was finished ten ticks after its shutter (the old queue: after the development's other thirty ticks too)");
    assert.equal(q.status().aside?.waited, 9);
    // no capture waits: the development is resumed — not started again — and goes on from step 21
    step(c);
    st = q.status();
    assert.deepEqual([st.active?.jobId, st.active?.age, st.aside], ["j1", 10, null], "resumed; its age leaves out the ticks it stood aside");
    assert.deepEqual([count(dlog, "start", "j1"), stepsOf(dlog, "j1").length], [1, 22], "one start; two more steps at its own 20-ms budget (not the light 5 ms)");
    let ticks = 1;
    while (q.running() && ticks < 200) {
        step(c);
        ticks += 1;
    }
    assert.equal(ticks, 30, "the thirty ticks it had left");
    assert.deepEqual(stepsOf(dlog, "j1"), Array.from({ length: 80 }, (_, i) => i + 1), "every step once, in order");
    assert.deepEqual(dlog.filter((x) => x[0] !== "step").map((x) => x[0]), ["start", "finish", "released"]);
    assert.deepEqual(dlog.at(-1), ["released", "j1", "done", undefined]);
    assert.deepEqual(c.progress.at(-1), ["kid", null], "the progress line is cleared at the release");
    const stats = q.status().stats;
    assert.deepEqual([stats.develop.jobs, stats.develop.ms, stats.capture.jobs, stats.capture.ms], [1, 800, 1, 200], "its slices before and after are one job's time");
    assert.deepEqual(c.errors, []);
});

test("v0.2 a development that has NOT started posts no progress line while captures go first (the darkroom's own 'Developing… wait for the snapshots' stays on its player's actionbar) — only once it has started, and then also while it stands aside", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    assert.ok(q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, handlers: captureJob(c, 10, log) }).ok);
    step(c);
    assert.ok(q.enqueue({ playerId: "kid", kind: "develop", perKind: PLAYER_DEVELOPS_MAX, handlers: developJob(c, 10, log) }).ok);
    assert.ok(q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, handlers: captureJob(c, 10, log) }).ok);
    const kid = () => c.progress.filter((x) => x[0] === "kid");
    while (count(log, "released", "j3") === 0) {
        assert.equal(count(log, "start", "j2"), 0, "the development waits for the captures");
        step(c);
        assert.deepEqual(kid(), [], `tick ${c.tick}: no line for a development that has not started — not even 'Developing… 0%'`);
    }
    step(c);
    assert.equal(count(log, "start", "j2"), 1, "now it starts");
    assert.deepEqual(kid().at(-1), ["kid", { text: "2/20" }], "…and posts its line");
    assert.ok(q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, handlers: captureJob(c, 10, log) }).ok);
    const n = kid().length;
    step(c);
    assert.equal(q.status().aside?.jobId, "j2");
    assert.deepEqual(kid().slice(n), [["kid", { text: "2/20" }]], "set aside, it keeps its line");
    assert.deepEqual(c.errors, []);
});

test("v0.2 the developer's own shots: three captures fit beside their development (perKind — the first v0.2 rule gave 'Camera busy' after two) and are finished before it goes on; the fourth is refused; a second development too", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const log = [];
    const cap = () => q.enqueue({ playerId: "kid", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, handlers: captureJob(c, 4, log) });
    const dev = () => q.enqueue({ playerId: "kid", kind: "develop", perKind: PLAYER_DEVELOPS_MAX, handlers: developJob(c, 20, log) });
    assert.ok(dev().ok);
    step(c);
    assert.deepEqual([cap().ok, cap().ok, cap().ok], [true, true, true], "three shots while their film develops");
    assert.deepEqual(cap(), { ok: false, reason: "player" }, "the fourth: 'Camera busy'");
    assert.deepEqual(dev(), { ok: false, reason: "player" }, "one development per player");
    assert.deepEqual(q.jobsOf("kid").map((j) => j.kind), ["develop", "capture", "capture", "capture"], "four jobs, in the order they were enqueued");
    assert.equal(q.reserved(), 3);
    while (q.running()) step(c);
    assert.deepEqual(log.filter((x) => x[0] === "released").map((x) => x[1]), ["j2", "j3", "j4", "j1"], "the three frames, then the development");
    assert.equal(count(log, "start", "j1"), 1);
    assert.deepEqual(stepsOf(log, "j1"), Array.from({ length: 40 }, (_, i) => i + 1));
    assert.equal(cap().ok, true, "no relock after a release");
});

test("v0.2 the watchdog never releases a development for standing aside: 600 ticks behind a slow capture that keeps working (a 160×120 frame at captureLoad light) and it ends 'done'; a development stuck AFTER it was resumed is released 400 ticks after the resumption", () => {
    const { c, ctx } = fakeCtx("light");
    const q = createQueueEngine(ctx);
    const dlog = [], clog = [];
    q.enqueue({ playerId: "kid", kind: "develop", perKind: 1, handlers: job(c, { units: 30, rays: 0, ms: 5, log: dlog }) }); // light: one unit a tick
    for (let i = 0; i < 10; i++) step(c);
    // 5 ms per tick at 0.5 ms per unit of 16 rays → 10 units per tick: 6,000 units are 600 ticks of steady work
    q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: 3, handlers: job(c, { units: 6000, rays: 16, ms: 0.5, log: clog }) });
    let ticks = 0;
    while (clog.at(-1)?.[0] !== "released" && ticks < 1000) {
        step(c);
        ticks += 1;
    }
    assert.equal(ticks, 600);
    assert.ok(ticks > JOB_WATCHDOG_TICKS, "longer than the watchdog's 400 ticks");
    assert.deepEqual(dlog.filter((x) => x[0] === "released"), [], "the development was not released while it stood aside");
    assert.equal(q.jobOf("kid")?.jobId, "j1");
    while (q.running()) step(c);
    assert.deepEqual(dlog.at(-1), ["released", "j1", "done", undefined]);
    assert.deepEqual([count(dlog, "start", "j1"), stepsOf(dlog, "j1").length], [1, 30]);
    assert.equal(q.status().stats.develop.errors, 0);
    // a development that stops working after its resumption is stuck like any job
    const hlog = [];
    let hold = false;
    q.enqueue({ playerId: "kid", kind: "develop", perKind: 1, handlers: { ...job(c, { units: 1e9, rays: 0, ms: 2.5, log: hlog }), wait: () => hold } });
    for (let i = 0; i < 5; i++) step(c);
    q.enqueue({ playerId: "guest", kind: "capture", reserve: 1, perKind: 3, handlers: job(c, { units: 6000, rays: 16, ms: 0.5, log: clog }) });
    hold = true;
    for (let i = 0; i < 600; i++) step(c); // the capture's 600 ticks: the development stands aside (and would only wait)
    assert.deepEqual(hlog.filter((x) => x[0] === "released"), []);
    const resumed = c.tick + 1;
    while (q.running() && c.tick < resumed + 1000) step(c);
    assert.deepEqual(hlog.at(-1)?.slice(0, 3), ["released", "j3", "watchdog"]);
    assert.equal(c.tick - resumed, JOB_WATCHDOG_TICKS + 1, "400 ticks without a step since it got the slot back");
    assert.deepEqual(c.errors, []);
});

test("v0.2 a development set aside is released exactly once on every path — cancel, its player leaving (the leave event), releasePlayer — with its progress line cleared, and the capture ahead of it goes on", () => {
    for (const how of ["cancel", "leave", "releasePlayer"]) {
        const { c, ctx } = fakeCtx();
        install(ctx);
        const q = ctx.queue;
        const dlog = [], clog = [];
        const d = q.enqueue({ playerId: "kid", kind: "develop", perKind: 1, handlers: developJob(c, 40, dlog) });
        for (let i = 0; i < 5; i++) step(c);
        // the developer's own capture (keepOnLeave, like the game's) sets it aside
        q.enqueue({ playerId: "kid", kind: "capture", reserve: 1, perKind: 3, keepOnLeave: true, handlers: captureJob(c, 10, clog) });
        step(c);
        assert.equal(q.status().aside?.jobId, "j1", how);
        if (how === "cancel") {
            assert.equal(d.ok && q.cancel(d.job.jobId), true);
            assert.equal(d.ok && q.cancel(d.job.jobId), false, "a second cancel releases nothing");
        } else if (how === "leave") {
            c.handlers.get("before.playerLeave")({ player: { id: "kid" } });
            flush(c);
        } else {
            assert.equal(q.releasePlayer("kid"), true);
            assert.equal(q.releasePlayer("kid"), false);
        }
        flush(c);
        const reason = how === "cancel" ? "cancel" : "left";
        assert.deepEqual(dlog.filter((x) => x[0] === "released").map((x) => [x[1], x[2]]), [["j1", reason]], `${how}: released once`);
        assert.ok(c.progress.some((x) => x[0] === "kid" && x[1] === null), `${how}: its progress line is cleared`);
        assert.equal(q.status().aside, null);
        const steps = stepsOf(dlog, "j1").length;
        while (q.running()) step(c);
        assert.equal(stepsOf(dlog, "j1").length, steps, `${how}: it never runs again`);
        assert.deepEqual(dlog.filter((x) => x[0] === "released").length, 1);
        // the capture: its player's leave does not touch it (keepOnLeave); releasePlayer, asked for explicitly, takes it too
        assert.deepEqual(clog.filter((x) => x[0] === "released").map((x) => x[2]), [how === "releasePlayer" ? "left" : "done"], how);
        assert.deepEqual([q.status().size, q.reserved(), q.running()], [0, 0, false]);
        assert.equal(q.status().stats.develop.jobs, 1, "counted once");
        assert.deepEqual(c.errors, []);
    }
});

test("v0.2 no starving at the engine: with frames shot without a pause a development still gets its turns (DEVELOP_TURN_TICKS after standing aside DEVELOP_PATIENCE_TICKS) and ends 'done', started once; meanwhile no frame waits more than the capture ahead of it and one turn", () => {
    const { c, ctx } = fakeCtx();
    const q = createQueueEngine(ctx);
    const dlog = [], clog = [];
    q.enqueue({ playerId: "kid", kind: "develop", perKind: 1, handlers: developJob(c, 100, dlog) });
    step(c);
    // two guests shoot whenever the queue lets them: a capture of ten ticks each, never fewer than two waiting or running
    const shotAt = new Map();
    let n = 0;
    const feed = () => {
        for (const id of ["ps5", "ipad"]) {
            while (q.jobsOf(id).length < 1) {
                const r = q.enqueue({ playerId: id, kind: "capture", reserve: 1, perKind: 3, handlers: captureJob(c, 10, clog) });
                assert.ok(r.ok);
                shotAt.set(r.job.jobId, c.tick);
                n += 1;
            }
        }
    };
    const doneAt = new Map();
    let ticks = 0;
    while (dlog.at(-1)?.[0] !== "released" && ticks < 5000) {
        feed();
        step(c);
        ticks += 1;
        for (const x of clog) if (x[0] === "released" && !doneAt.has(x[1])) doneAt.set(x[1], c.tick);
    }
    assert.deepEqual(dlog.at(-1), ["released", "j1", "done", undefined], "the development ended although the shots never stopped");
    assert.equal(count(dlog, "start", "j1"), 1);
    assert.deepEqual(stepsOf(dlog, "j1"), Array.from({ length: 200 }, (_, i) => i + 1));
    // 100 ticks of work in turns of 60 after every 240 + (the rest of the running capture): two turns
    assert.ok(ticks > 100 && ticks <= 2 * (DEVELOP_PATIENCE_TICKS + DEVELOP_TURN_TICKS + 10) + 20, `it took ${ticks} ticks`);
    const waits = [...doneAt].map(([id, t]) => t - shotAt.get(id));
    assert.ok(waits.length >= 20, `${waits.length} frames meanwhile`);
    assert.ok(Math.max(...waits) <= 10 + 10 + DEVELOP_TURN_TICKS, `the longest from shutter to stored: ${Math.max(...waits)} ticks (its own ten, the capture ahead, one turn)`);
    assert.deepEqual(c.errors, []);
});

/** A small deterministic generator (mulberry32). @param {number} seed */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

test("v0.2 property (the real queue engine, three players, random interleavings of enqueue / tick / cancel / leave / errors / parked commits): no handler of a development runs while a capture enqueued before it is unreleased; start() once per job; every accepted job is released exactly once; a development that could run never stands still longer than its patience and the capture ahead; the queue drains", () => {
    const MAX_CAPTURE_TICKS = 12;
    for (let seed = 1; seed <= 200; seed++) {
        const rnd = rng(seed);
        const pick = (/** @type {number} */ n) => Math.floor(rnd() * n);
        const { c, ctx } = fakeCtx();
        install(ctx);
        const q = ctx.queue;
        /** @type {Map<string, any>} */
        const all = new Map();
        const guard = (/** @type {any} */ j, /** @type {string} */ what) => {
            if (j.kind !== "develop") return;
            const earlier = q.jobs().filter((x) => x.kind === "capture" && x.seq < j.seq).map((x) => x.jobId);
            assert.deepEqual(earlier, [], `seed ${seed} tick ${c.tick}: ${what}() of the development ${j.jobId} while earlier captures are unreleased`);
        };
        const make = (/** @type {"capture" | "develop"} */ kind) => {
            const st = {
                kind, units: kind === "capture" ? 2 * (1 + pick(MAX_CAPTURE_TICKS)) : 2 * (3 + pick(40)), done: 0, starts: 0, parks: 0, lastRun: -1, released: /** @type {string[]} */ ([]),
                parkTimes: rnd() < 0.08 ? 1 + pick(15) : 0, failAt: rnd() < 0.05 ? pick(20) : -1, keep: kind === "capture" && rnd() < 0.7,
            };
            const handlers = {
                start(/** @type {any} */ j) { guard(j, "start"); st.starts += 1; st.lastRun = c.tick; },
                step(/** @type {any} */ j) {
                    guard(j, "step");
                    assert.equal(st.starts, 1, `seed ${seed}: a step of ${j.jobId} after ${st.starts} starts`);
                    if (st.done === st.failAt) throw new Error("step failed");
                    st.done += 1;
                    st.lastRun = c.tick;
                    c.ms += 10;
                    return kind === "capture" ? 16 : 0;
                },
                done: () => st.done >= st.units,
                finish(/** @type {any} */ j) { guard(j, "finish"); if (st.parks < st.parkTimes) { st.parks += 1; return false; } return true; },
                progress: () => ({ text: `${st.done}/${st.units}` }),
                released(/** @type {any} */ j, /** @type {string} */ reason) { st.released.push(reason); },
            };
            const r = q.enqueue({ playerId: `P${pick(3)}`, kind, reserve: kind === "capture" ? 1 : 0, perKind: kind === "capture" ? PLAYER_CAPTURES_MAX : PLAYER_DEVELOPS_MAX, keepOnLeave: st.keep, handlers });
            if (r.ok) all.set(r.job.jobId, { st, job: r.job });
        };
        /** The oldest development that still has work, when no capture enqueued before it is unreleased: it must not stand still for long. */
        let stood = 0, standing = "";
        const watch = () => {
            const live = q.jobs();
            const head = live.filter((j) => j.kind === "develop" && all.get(j.jobId).st.done < all.get(j.jobId).st.units).sort((a, b) => a.seq - b.seq)[0];
            const ready = head && !live.some((j) => j.kind === "capture" && j.seq < head.seq);
            if (!ready || all.get(head.jobId).st.lastRun === c.tick) { stood = 0; standing = ""; return; }
            stood = standing === head.jobId ? stood + 1 : 1;
            standing = head.jobId;
            assert.ok(stood <= DEVELOP_PATIENCE_TICKS + MAX_CAPTURE_TICKS + 2, `seed ${seed} tick ${c.tick}: the development ${head.jobId} stood still ${stood} ticks although nothing was ahead of it but later captures`);
        };
        for (let k = 0; k < 500; k++) {
            const roll = rnd();
            if (roll < 0.20) make("capture");
            else if (roll < 0.27) make("develop");
            else if (roll < 0.30) { const live = q.jobs(); if (live.length) q.cancel(live[pick(live.length)].jobId); }
            else if (roll < 0.32) c.handlers.get("before.playerLeave")({ player: { id: `P${pick(3)}` } });
            else if (roll < 0.33) q.releasePlayer(`P${pick(3)}`);
            else { step(c); watch(); }
            if (!q.running()) flush(c);
        }
        let drain = 0;
        while (q.running()) {
            assert.ok(++drain < 4000, `seed ${seed}: the queue does not drain (${q.jobs().map((j) => j.jobId)})`);
            step(c);
            watch();
        }
        flush(c);
        assert.deepEqual([q.status().size, q.reserved(), q.status().aside], [0, 0, null], `seed ${seed}`);
        let done = 0;
        for (const [id, { st }] of all) {
            assert.equal(st.released.length, 1, `seed ${seed}: ${id} released ${st.released.length} times (${st.released})`);
            assert.ok(st.starts <= 1, `seed ${seed}: ${id} started ${st.starts} times`);
            if (st.released[0] === "done") {
                done += 1;
                assert.deepEqual([st.starts, st.done], [1, st.units], `seed ${seed}: ${id} done`);
            }
        }
        const stats = q.status().stats;
        assert.equal(stats.capture.jobs + stats.develop.jobs, all.size, `seed ${seed}: every job counted once`);
        assert.ok(all.size === 0 || done > 0 || seed < 0, `seed ${seed}`);
    }
});

test("spent(jobId): the script time of a job so far — its start, its slices and the step that asks, its finish — and nobody else's; 0 for a job that is gone", () => {
    const { c, ctx } = fakeCtx(), q = createQueueEngine(ctx), seen = [];
    let steps = 0;
    const own = {
        start: () => { c.ms += 4; seen.push(q.spent("j1")); },
        step: (j) => { c.ms += 15; steps++; seen.push(q.spent(j.jobId)); return 100; }, done: () => steps >= 3,
        finish: (j) => { c.ms += 2; seen.push(q.spent(j.jobId)); },
    };
    q.enqueue({ playerId: "a", kind: "capture", handlers: own });
    q.enqueue({ playerId: "b", kind: "capture", handlers: job(c, { units: 5, ms: 30, rays: 100 }) });
    assert.deepEqual([q.spent("j1"), q.spent("j2"), q.spent("j9")], [0, 0, 0]);
    step(c); // start, two steps of 15 ms: the budget of 20 is spent
    assert.deepEqual([seen, q.spent("j1")], [[4, 19, 34], 34]);
    c.ms += 1000; // whatever else runs between the ticks is not the job's
    step(c);
    assert.deepEqual(seen, [4, 19, 34, 49, 51]);
    assert.equal(q.spent("j1"), 0, "released");
    step(c);
    assert.equal(q.spent("j2"), 30);
});
