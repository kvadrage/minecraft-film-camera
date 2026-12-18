// src/behavior_pack/scripts/core/queue.js — run: node --test tests/unit/queue.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    QUEUE_CAP, PLAYER_CAPTURES_MAX, JOB_WATCHDOG_TICKS, JOB_MAX_TICKS, SHUTTER_RELOCK_TICKS, MIN_RAYS_PER_TICK, CLOCK_CHECK_EVERY, RAY_MS_BY_LOAD,
    CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT, SLOW_TICK_MS, RECOVER_TICKS,
    createQueue, jobs, size, isEmpty, jobOf, jobsOf, findJob, isPlayerBusy, enqueue, startNext, release, releasePlayer,
    jobAge, watchdog, reservedFrames, queueStatus, rayBudgetMs, raysPerTick, ticksForJob, runSlice, park, parkedJobs,
    perPlayerLimit, createPacer, pace, captureBudgetMs, markWork,
} from "../../src/behavior_pack/scripts/core/queue.js";

/** @param {any} r */
function ok(r) {
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.job;
}

test("the numbers: cap 16 (v0.2: 3 captures per player), watchdog 400 ticks without work (20 s) and 2400 in all (2 min), relock 10, floor 32 rays, clock every 16 rays, develop 5 / 2.5 ms, captures 20 → 10 → 5 ms (light 5) after ticks over 60 ms, 20 fast ticks to step back", () => {
    assert.equal(QUEUE_CAP, 16);
    assert.equal(PLAYER_CAPTURES_MAX, 3);
    assert.deepEqual([...CAPTURE_RAY_MS], [20, 10, 5]);
    assert.equal(CAPTURE_RAY_MS_LIGHT, 5);
    assert.equal(SLOW_TICK_MS, 60);
    assert.equal(RECOVER_TICKS, 20);
    assert.equal(JOB_WATCHDOG_TICKS, 400);
    assert.equal(JOB_MAX_TICKS, 2400);
    assert.equal(SHUTTER_RELOCK_TICKS, 10);
    assert.equal(MIN_RAYS_PER_TICK, 32);
    assert.equal(CLOCK_CHECK_EVERY, 16);
    assert.deepEqual({ ...RAY_MS_BY_LOAD }, { normal: 5, light: 2.5 });
});

test("FIFO with one active job world-wide; capture and develop jobs share the slot", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 1));
    const c = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1 }, 2));
    assert.equal(size(q), 3);
    assert.equal(startNext(q, 5), a);
    assert.equal(a.startedTick, 5);
    assert.equal(startNext(q, 6), a, "still the same active job");
    assert.equal(a.startedTick, 5, "activation tick unchanged");
    assert.deepEqual(jobs(q).map((j) => j.jobId), [a.jobId, b.jobId, c.jobId]);
    release(q, a.jobId, 10);
    assert.equal(startNext(q, 11), b, "the develop job is next");
    release(q, b.jobId, 20);
    assert.equal(startNext(q, 21), c);
    release(q, c.jobId, 30);
    assert.equal(startNext(q, 31), null);
    assert.ok(isEmpty(q));
});

test("job ids are unique and data is carried untouched", () => {
    const q = createQueue();
    const data = { camId: "abc", roll: "r1", pose: { yaw: 3 } };
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", data }, 0));
    release(q, a.jobId, 0);
    const b = ok(enqueue(q, { playerId: "A", kind: "capture" }, 100));
    assert.notEqual(a.jobId, b.jobId);
    assert.equal(a.data, data);
});

test("one job per player by default: a second is refused ('Camera busy'), also while it is active", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 0));
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "develop" }, 1), { ok: false, reason: "player" });
    startNext(q, 2);
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "capture" }, 3), { ok: false, reason: "player" });
    assert.equal(jobOf(q, "A"), a);
    assert.equal(size(q), 1);
});

test("v0.2: perPlayer lets a player queue up to that many jobs (captures: 3), in order; the next is refused; no relock for them", () => {
    assert.deepEqual([perPlayerLimit(3), perPlayerLimit(undefined), perPlayerLimit(1), perPlayerLimit(0), perPlayerLimit(2.5), perPlayerLimit(-3), perPlayerLimit(/** @type {any} */ ("3"))], [3, 1, 1, 1, 1, 1, 1]);
    const q = createQueue();
    const cap = (/** @type {number} */ t) => enqueue(q, { playerId: "A", kind: "capture", reserve: 1, perPlayer: PLAYER_CAPTURES_MAX }, t);
    const a1 = ok(cap(0)), a2 = ok(cap(1)), a3 = ok(cap(2));
    assert.deepEqual(cap(3), { ok: false, reason: "player" }, "a fourth capture of the same player");
    assert.deepEqual(jobsOf(q, "A"), [a1, a2, a3], "every job of the player, in order");
    assert.equal(jobOf(q, "A"), a1, "jobOf: the first");
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "develop" }, 4), { ok: false, reason: "player" }, "a one-job kind is refused while any job is queued");
    ok(enqueue(q, { playerId: "B", kind: "capture", perPlayer: PLAYER_CAPTURES_MAX }, 5));
    assert.equal(reservedFrames(q), 3);
    startNext(q, 6);
    release(q, a1.jobId, 10);
    assert.ok(isPlayerBusy(q, "A", 11), "the player is still busy (two captures left, and the relock)");
    ok(cap(11)); // a released capture frees a place at once: captures are never relocked
    assert.deepEqual(jobsOf(q, "A").map((j) => j.jobId), [a2.jobId, a3.jobId, `j${q.seq}`]);
    // a player with a develop job may still queue captures up to the limit
    const q2 = createQueue();
    ok(enqueue(q2, { playerId: "C", kind: "develop" }, 0));
    ok(enqueue(q2, { playerId: "C", kind: "capture", perPlayer: 3 }, 1));
    ok(enqueue(q2, { playerId: "C", kind: "capture", perPlayer: 3 }, 2));
    assert.deepEqual(enqueue(q2, { playerId: "C", kind: "capture", perPlayer: 3 }, 3), { ok: false, reason: "player" });
});

test("v0.2 flow: the darkroom's development (perPlayer = PLAYER_CAPTURES_MAX + 1) queues behind the player's own three captures as a fourth job, runs after them (FIFO), is never relocked after a capture's release — and a fifth job of the player is refused", () => {
    const q = createQueue();
    const cap = (/** @type {number} */ t) => enqueue(q, { playerId: "A", kind: "capture", reserve: 1, perPlayer: PLAYER_CAPTURES_MAX }, t);
    const dev = (/** @type {number} */ t) => enqueue(q, { playerId: "A", kind: "develop", perPlayer: PLAYER_CAPTURES_MAX + 1 }, t);
    const c1 = ok(cap(0)), c2 = ok(cap(1)), c3 = ok(cap(2));
    const d = ok(dev(3));
    assert.deepEqual(jobsOf(q, "A").map((j) => j.kind), ["capture", "capture", "capture", "develop"]);
    assert.deepEqual(dev(4), { ok: false, reason: "player" }, "a fifth job (a second development) is refused by the queue too");
    assert.deepEqual(cap(4), { ok: false, reason: "player" }, "no fourth capture");
    // FIFO: the three captures become active before the development
    const order = [];
    for (let t = 5; jobs(q).length; t += 5) {
        const a = /** @type {any} */ (startNext(q, t));
        order.push(a.jobId);
        release(q, a.jobId, t + 1);
    }
    assert.deepEqual(order, [c1.jobId, c2.jobId, c3.jobId, d.jobId], "the captures store their frames before the development starts");
    // right after a capture's release (the relock of one-job kinds): the development is still accepted
    const q2 = createQueue();
    const k = ok(enqueue(q2, { playerId: "B", kind: "capture", reserve: 1, perPlayer: PLAYER_CAPTURES_MAX }, 0));
    startNext(q2, 1);
    release(q2, k.jobId, 20);
    assert.deepEqual(enqueue(q2, { playerId: "B", kind: "develop" }, 21), { ok: false, reason: "relock" }, "a one-job kind is locked for 10 ticks (v0.1.x: 'Camera busy' at the table right after a shot)");
    ok(enqueue(q2, { playerId: "B", kind: "develop", perPlayer: PLAYER_CAPTURES_MAX + 1 }, 21));
    // with the development queued, two captures still fit (three jobs: the capture limit counts every job of the player)
    ok(enqueue(q2, { playerId: "B", kind: "capture", perPlayer: PLAYER_CAPTURES_MAX }, 22));
    ok(enqueue(q2, { playerId: "B", kind: "capture", perPlayer: PLAYER_CAPTURES_MAX }, 23));
    assert.deepEqual(enqueue(q2, { playerId: "B", kind: "capture", perPlayer: PLAYER_CAPTURES_MAX }, 24), { ok: false, reason: "player" });
});

test("cap 16 counts the active job; a full queue refuses without side effects", () => {
    const q = createQueue();
    for (let i = 0; i < QUEUE_CAP; i++) ok(enqueue(q, { playerId: `P${i}`, kind: "capture", reserve: 1 }, i));
    startNext(q, 10);
    const before = JSON.stringify(jobs(q));
    assert.deepEqual(enqueue(q, { playerId: "late", kind: "capture", reserve: 1 }, 11), { ok: false, reason: "full" });
    assert.equal(JSON.stringify(jobs(q)), before);
    assert.equal(reservedFrames(q), QUEUE_CAP);
    release(q, /** @type {any} */ (q.active).jobId, 12);
    ok(enqueue(q, { playerId: "late", kind: "capture" }, 13));
});

test("release exactly once; a released id never releases again or touches other jobs", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture" }, 0));
    startNext(q, 1);
    const r1 = release(q, a.jobId, 5);
    assert.equal(r1.job, a);
    assert.equal(r1.wasActive, true);
    assert.equal(r1.stopInterval, false, "B still waits");
    const r2 = release(q, a.jobId, 6);
    assert.deepEqual(r2, { job: null, wasActive: false, stopInterval: false });
    assert.equal(size(q), 1);
    assert.equal(jobOf(q, "B"), b);
    assert.deepEqual(release(q, "nope", 7), { job: null, wasActive: false, stopInterval: false });
});

test("a queued (not active) job can be released (cancel); the interval stops when the queue empties", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 0));
    startNext(q, 0);
    const r = release(q, b.jobId, 3);
    assert.equal(r.job, b);
    assert.equal(r.wasActive, false);
    assert.equal(r.stopInterval, false);
    assert.equal(q.active, a);
    assert.equal(release(q, a.jobId, 4).stopInterval, true);
});

test("the interval starts with the first job and stops with the last", () => {
    const q = createQueue();
    const a = enqueue(q, { playerId: "A", kind: "capture" }, 0);
    const b = enqueue(q, { playerId: "B", kind: "capture" }, 0);
    assert.equal(a.ok && a.startInterval, true);
    assert.equal(b.ok && b.startInterval, false);
    startNext(q, 0);
    assert.equal(release(q, /** @type {any} */ (a).job.jobId, 1).stopInterval, false);
    startNext(q, 1);
    assert.equal(release(q, /** @type {any} */ (b).job.jobId, 2).stopInterval, true);
    const c = enqueue(q, { playerId: "C", kind: "capture" }, 3);
    assert.equal(c.ok && c.startInterval, true, "empty again → start again");
});

test("the shutter stays locked until release + 10 ticks", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 0));
    assert.ok(isPlayerBusy(q, "A", 0));
    startNext(q, 0);
    release(q, a.jobId, 100);
    assert.ok(isPlayerBusy(q, "A", 100));
    assert.ok(isPlayerBusy(q, "A", 109));
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "capture" }, 105), { ok: false, reason: "relock" });
    assert.ok(!isPlayerBusy(q, "B", 105), "other players are free");
    assert.ok(!isPlayerBusy(q, "A", 110));
    assert.equal(q.relock.has("A"), false, "expired entries are dropped");
    ok(enqueue(q, { playerId: "A", kind: "capture" }, 110));
});

test("a player who leaves: every job of theirs is released (active, parked or queued), others go on", () => {
    const q = createQueue();
    const a1 = ok(enqueue(q, { playerId: "A", kind: "capture", perPlayer: 3 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture" }, 0));
    const a2 = ok(enqueue(q, { playerId: "A", kind: "capture", perPlayer: 3 }, 0));
    startNext(q, 0);
    const r = releasePlayer(q, "A", 3);
    assert.deepEqual(r.released, [a1, a2], "both of A's jobs, the active one first");
    assert.equal(r.stopInterval, false, "B still waits");
    assert.equal(startNext(q, 4), b);
    assert.deepEqual(releasePlayer(q, "nobody", 5), { released: [], stopInterval: false });
    assert.deepEqual(releasePlayer(q, "B", 6), { released: [b], stopInterval: true });
});

test("watchdog: an active job older than 400 ticks is released once; waiting jobs are not aged", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1 }, 0));
    startNext(q, 10);
    assert.deepEqual(watchdog(q, 410), [], "exactly 400 ticks old: not yet");
    const out = watchdog(q, 411);
    assert.equal(out.length, 1);
    assert.equal(out[0].job, a);
    assert.equal(out[0].stopInterval, false);
    assert.deepEqual(watchdog(q, 412), [], "nothing active now");
    assert.equal(jobOf(q, "A"), undefined);
    assert.equal(reservedFrames(q), 1, "the timed-out job's store frame is free again");
    // B waited 411+ ticks in the queue; it gets its own full 400 ticks once active
    assert.equal(startNext(q, 500), b);
    assert.deepEqual(watchdog(q, 900), []);
    assert.equal(watchdog(q, 901)[0].stopInterval, true);
    assert.ok(isPlayerBusy(q, "A", 415), "a watchdog release also re-locks the shutter");
});

test("job age for /filmcam:status: since activation; while waiting, since it was queued", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 100));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 120));
    assert.equal(jobAge(a, 150), 50);
    startNext(q, 160);
    assert.equal(jobAge(a, 175), 15);
    assert.equal(jobAge(b, 175), 55);
    assert.deepEqual(queueStatus(q, 175), { size: 2, waiting: 1, parked: 0, reserved: 0, active: { jobId: a.jobId, playerId: "A", kind: "capture", age: 15 } });
    assert.deepEqual(queueStatus(createQueue(), 0), { size: 0, waiting: 0, parked: 0, reserved: 0, active: null });
});

test("store reservations: captures reserve a frame until released; a predicate gives one photographer's share", () => {
    const q = createQueue();
    ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, data: { byId: "A" } }, 0));
    ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, data: { byId: "B" } }, 0));
    const d = ok(enqueue(q, { playerId: "C", kind: "develop", data: { byId: "A" } }, 0));
    ok(enqueue(q, { playerId: "D", kind: "capture", reserve: 0, data: { byId: "D" } }, 0)); // no film: stores nothing
    assert.equal(d.reserve, 0);
    assert.equal(reservedFrames(q), 2);
    assert.equal(reservedFrames(q, (j) => j.data.byId === "A"), 1);
    // junk reserve values never reserve anything
    const q2 = createQueue();
    ok(enqueue(q2, { playerId: "X", kind: "capture", reserve: -3 }, 0));
    ok(enqueue(q2, { playerId: "Y", kind: "capture", reserve: NaN }, 0));
    ok(enqueue(q2, { playerId: "Z", kind: "capture", reserve: 1.7 }, 0));
    assert.equal(reservedFrames(q2), 1);
});

test("findJob: the prune never touches a roll with a queued job", () => {
    const q = createQueue();
    ok(enqueue(q, { playerId: "A", kind: "capture", data: { roll: "r1" } }, 0));
    ok(enqueue(q, { playerId: "B", kind: "develop", data: { roll: "r2" } }, 0));
    assert.equal(findJob(q, (j) => j.data.roll === "r2")?.playerId, "B");
    assert.equal(findJob(q, (j) => j.data.roll === "r3"), undefined);
});

test("park: a job whose commit waits frees the active slot but keeps its reservation, its player's lock and its cap place", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, data: { roll: "r1" } }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop", data: { roll: "r2" } }, 0));
    assert.equal(park(q, a.jobId), false, "only the active job can be parked");
    assert.equal(startNext(q, 5), a);
    assert.equal(park(q, a.jobId), true);
    assert.equal(q.active, null);
    assert.deepEqual(parkedJobs(q), [a]);
    assert.equal(startNext(q, 6), b, "the next job runs while A's commit waits");
    assert.deepEqual(jobs(q).map((j) => j.jobId), [b.jobId, a.jobId], "active first, then parked, then waiting");
    assert.equal(size(q), 2);
    assert.equal(jobOf(q, "A"), a, "still A's job");
    assert.ok(isPlayerBusy(q, "A", 7), "A's shutter stays locked");
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "capture" }, 7), { ok: false, reason: "player" });
    assert.deepEqual(jobsOf(q, "A"), [a], "the parked job is still the player's");
    assert.equal(reservedFrames(q), 1, "the store frame stays reserved");
    assert.equal(findJob(q, (j) => j.data.roll === "r1"), a, "the prune still sees its roll");
    assert.deepEqual(queueStatus(q, 8), { size: 2, waiting: 0, parked: 1, reserved: 1, active: { jobId: b.jobId, playerId: "B", kind: "develop", age: 2 } });
    // released like any job, exactly once; the interval stops only when nothing is left
    const r = release(q, a.jobId, 20);
    assert.equal(r.job, a);
    assert.equal(r.wasActive, false);
    assert.equal(r.stopInterval, false, "B is still active");
    assert.equal(release(q, a.jobId, 21).job, null);
    assert.ok(isPlayerBusy(q, "A", 25), "the release re-locks A for 10 ticks");
    assert.equal(release(q, b.jobId, 30).stopInterval, true);
    // a parked job alone keeps the interval alive (its commit is retried), and leaving releases it
    const c = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1 }, 40));
    startNext(q, 40);
    park(q, c.jobId);
    assert.equal(isEmpty(q), false);
    assert.equal(startNext(q, 41), null, "nothing to activate");
    const left = releasePlayer(q, "C", 42);
    assert.deepEqual(left.released, [c]);
    assert.equal(left.stopInterval, true);
});

test("watchdog: a parked job is aged from its activation like an active one", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1 }, 0));
    startNext(q, 10);
    park(q, a.jobId);
    startNext(q, 300);
    assert.deepEqual(watchdog(q, 410), []);
    const out = watchdog(q, 411);
    assert.deepEqual(out.map((o) => o.job), [a], "A (activated at 10) times out; B (activated at 300) does not");
    assert.equal(out[0].stopInterval, false);
    assert.equal(reservedFrames(q), 1);
    assert.equal(watchdog(q, 701)[0].job, b);
});

test("v0.2 watchdog: a job that keeps working is not stuck — it is aged from its last work (markWork: a 160×120 capture at the 5-ms budget works for more than 400 ticks), released 400 ticks after it stopped, and 2400 ticks after its activation whatever it does", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    assert.equal(a.workedTick, undefined, "no work before its first slice");
    startNext(q, 10);
    for (let t = 11; t <= 900; t++) {
        markWork(a, t); // the engine: a slice of this tick did a step
        assert.deepEqual(watchdog(q, t), [], `still working at tick ${t}: not lost for being slow`);
    }
    assert.equal(jobOf(q, "A"), a);
    // it stops working (held, or its commit keeps waiting): 400 ticks after its last work it is released
    assert.deepEqual(watchdog(q, 900 + JOB_WATCHDOG_TICKS), [], "400 ticks without work: not yet");
    assert.equal(watchdog(q, 900 + JOB_WATCHDOG_TICKS + 1)[0].job, a);
    // whatever it does, a job is released JOB_MAX_TICKS after its activation: nothing holds the active slot for ever
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 1400));
    startNext(q, 2000);
    markWork(b, 2000 + JOB_MAX_TICKS);
    assert.deepEqual(watchdog(q, 2000 + JOB_MAX_TICKS), [], "exactly 2400 ticks after its activation: not yet");
    markWork(b, 2000 + JOB_MAX_TICKS + 1);
    assert.equal(watchdog(q, 2000 + JOB_MAX_TICKS + 1)[0].job, b, "still working, but its two minutes are over");
    // a parked job is aged from its last work too
    const c = ok(enqueue(q, { playerId: "C", kind: "develop" }, 5000));
    startNext(q, 5000);
    markWork(c, 5300);
    park(q, c.jobId);
    assert.deepEqual(watchdog(q, 5300 + JOB_WATCHDOG_TICKS), []);
    assert.equal(watchdog(q, 5300 + JOB_WATCHDOG_TICKS + 1)[0].job, c);
    // a waiting job is never aged, and a mark never makes a job older than its activation
    const d = ok(enqueue(q, { playerId: "D", kind: "capture" }, 6000));
    markWork(d, 6000);
    assert.deepEqual(watchdog(q, 9000), [], "waiting: not aged");
    startNext(q, 9000);
    assert.deepEqual(watchdog(q, 9000 + JOB_WATCHDOG_TICKS), [], "aged from its activation, not from an older mark");
    assert.equal(watchdog(q, 9000 + JOB_WATCHDOG_TICKS + 1)[0].job, d);
});

// ── Slice budget ──────────────────────────────────────────────────────────────

test("v0.2 capture budget: 20 ms; a tick over 60 ms backs off one level at once (10, then 5); 20 fast ticks in a row step back up one level; light load 5 ms whatever the level", () => {
    const p = createPacer();
    assert.deepEqual(p, { level: 0, fast: 0 });
    assert.equal(captureBudgetMs("normal", pace(p, 50)), 20, "20 TPS: 20 ms");
    assert.equal(captureBudgetMs(undefined, pace(p, SLOW_TICK_MS)), 20, "exactly 60 ms is not slow");
    assert.equal(captureBudgetMs("normal", pace(p, 61)), 10, "a slow tick: 10 ms");
    assert.equal(captureBudgetMs("normal", pace(p, 95)), 5, "another: 5 ms");
    assert.equal(captureBudgetMs("normal", pace(p, 200)), 5, "never below 5 ms");
    for (let k = 1; k < RECOVER_TICKS; k++) assert.equal(pace(p, 50), 2, `fast tick ${k}: still 5 ms`);
    assert.equal(captureBudgetMs("normal", pace(p, 50)), 10, "20 fast ticks: 10 ms");
    for (let k = 1; k < 10; k++) pace(p, 50);
    assert.equal(pace(p, 70), 2, "a slow tick in the middle of the recovery drops a level and restarts the count");
    for (let k = 1; k < RECOVER_TICKS; k++) assert.equal(pace(p, 50), 2, `the count restarted: fast tick ${k} of 20 after the slow one is still 5 ms`);
    assert.equal(pace(p, 50), 1, "20 fast ticks after the slow one: 10 ms");
    for (let k = 0; k < RECOVER_TICKS; k++) pace(p, 50);
    assert.equal(p.level, 0, "back at 20 ms");
    for (let k = 0; k < 50; k++) pace(p, 50);
    assert.deepEqual(p, { level: 0, fast: 0 }, "fast ticks at the top count nothing");
    for (const bad of [undefined, NaN, -5, Infinity]) assert.equal(pace(p, bad), 0, `an unknown tick length (${bad}) changes nothing`);
    for (const level of [0, 1, 2]) assert.equal(captureBudgetMs("light", level), CAPTURE_RAY_MS_LIGHT, "light: 5 ms");
    assert.equal(captureBudgetMs("normal", 7), 5, "a bad level: the most careful budget");
    assert.equal(captureBudgetMs("normal", /** @type {any} */ (undefined)), 5);
});

test("rayBudgetMs (develop jobs) follows captureLoad (unknown → normal)", () => {
    assert.equal(rayBudgetMs("normal"), 5);
    assert.equal(rayBudgetMs("light"), 2.5);
    assert.equal(rayBudgetMs(undefined), 5);
    assert.equal(rayBudgetMs("LIGHT"), 5, "the settings registry normalises words before this");
});

test("raysPerTick: budget / cost with the 32-ray floor; bad inputs give the floor", () => {
    assert.equal(raysPerTick(5, 0.0195), 256, "F24: 19.5 µs per ray on 1.26.66.1");
    assert.equal(raysPerTick(5, 0.0075), 666, "F24: 7.5 µs on 1.26.70.3");
    assert.equal(raysPerTick(2.5, 0.0195), 128);
    assert.equal(raysPerTick(5, 0.5), 32, "slow rays: never below the floor");
    assert.equal(raysPerTick(5, 0.1), 50);
    assert.equal(raysPerTick(5, 0.125), 40, "an exact quotient is not lost to rounding");
    for (const bad of [0, -1, NaN, Infinity]) assert.equal(raysPerTick(5, bad), 32, `cost ${bad}`);
    for (const bad of [0, -1, NaN, Infinity]) assert.equal(raysPerTick(bad, 0.02), 32, `budget ${bad}`);
    assert.equal(raysPerTick(5, 0.5, 10), 10, "custom floor (develop rows)");
});

test("ticksForJob: an 80×60 photo at 5 ms ≈ 1.1 s of ticks; light load about twice that (F25 ratios)", () => {
    const rays = 5415 + 630; // F25: rays + see-through hops of one photo
    const normal = ticksForJob(rays, 5, 0.0195);
    const light = ticksForJob(rays, 2.5, 0.0195);
    assert.equal(normal, 24);
    assert.equal(light, 48);
    assert.ok(normal / 20 >= 1 && normal / 20 <= 1.7, "1.15–1.66 s measured (light reads add the rest)");
    assert.equal(ticksForJob(0, 5, 0.02), 0);
    assert.equal(ticksForJob(1, 5, 0.02), 1);
});

/** A fake clock that advances msPerRay for every ray the fake step casts. */
function fakeJob({ total, msPerRay, raysPerUnit = 1 }) {
    let t = 1000, left = total, clockReads = 0;
    return {
        clock: () => { clockReads++; return t; },
        step: () => { left--; t += msPerRay * raysPerUnit; return raysPerUnit; },
        done: () => left <= 0,
        get left() { return left; },
        get reads() { return clockReads; },
    };
}

test("runSlice: stops at the first clock check after the budget is spent", () => {
    const j = fakeJob({ total: 10000, msPerRay: 0.02 });
    const r = runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done });
    assert.equal(r.done, false);
    assert.equal(r.rays, 256, "5 ms / 0.02 ms = 250 → the next multiple of 16");
    assert.equal(r.rays % CLOCK_CHECK_EVERY, 0);
    assert.ok(r.ms >= 5 && r.ms < 5 + CLOCK_CHECK_EVERY * 0.02 + 1e-9, `over budget by at most one check interval: ${r.ms}`);
    assert.equal(j.reads, 1 + (256 - 32) / 16 + 1 + 1, "start + one read per check from the floor on + the final read");
    // light load: half the rays
    const k = fakeJob({ total: 10000, msPerRay: 0.02 });
    assert.equal(runSlice({ budgetMs: 2.5, clock: k.clock, step: k.step, done: k.done }).rays, 128);
});

test("runSlice: never fewer than 32 rays, however slow", () => {
    const j = fakeJob({ total: 10000, msPerRay: 1 });
    const r = runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done });
    assert.equal(r.rays, 32);
    assert.equal(r.ms, 32);
    const k = fakeJob({ total: 10000, msPerRay: 1 });
    assert.equal(runSlice({ budgetMs: 5, clock: k.clock, step: k.step, done: k.done, minRays: 1 }).rays, 16, "develop jobs may lower the floor");
});

test("runSlice: finishes a small job without reading the clock per unit", () => {
    const j = fakeJob({ total: 20, msPerRay: 0.02 });
    const r = runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done });
    assert.deepEqual({ rays: r.rays, units: r.units, done: r.done }, { rays: 20, units: 20, done: true });
    assert.equal(j.reads, 2, "start and end only");
    const e = fakeJob({ total: 0, msPerRay: 0.02 });
    const r0 = runSlice({ budgetMs: 5, clock: e.clock, step: e.step, done: e.done });
    assert.deepEqual({ rays: r0.rays, units: r0.units, done: r0.done }, { rays: 0, units: 0, done: true });
});

test("runSlice: units with several rays (see-through hops) count every ray", () => {
    const j = fakeJob({ total: 10000, msPerRay: 0.02, raysPerUnit: 4 });
    const r = runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done });
    assert.equal(r.rays, r.units * 4);
    assert.equal(r.rays, 256, "64 pixels of 4 rays: the first 16-ray check after 5 ms");
    assert.ok(r.ms >= 5);
});

test("runSlice: ray-less units still count, so they can't spin past the budget", () => {
    let t = 0, left = 100000;
    const r = runSlice({
        budgetMs: 5,
        clock: () => t,
        step: () => { left--; t += 0.1; return 0; }, // e.g. haze pixels with floor(rest) < 1
        done: () => left <= 0,
    });
    assert.equal(r.rays, 0);
    assert.equal(r.units, 64, "5 ms / 0.1 ms = 50 units → the next check at 64");
    assert.equal(r.work, 64);
});

test("runSlice: a frozen clock still ends when the job is done (no infinite loop)", () => {
    let left = 5000;
    const r = runSlice({ budgetMs: 5, clock: () => 42, step: () => { left--; return 1; }, done: () => left <= 0 });
    assert.equal(r.done, true);
    assert.equal(r.rays, 5000);
    assert.equal(r.ms, 0);
});

test("runSlice: a bad budget falls back to the normal 5 ms, never the whole job in one tick (F25)", () => {
    for (const budgetMs of [NaN, undefined, null, Infinity, -Infinity, 0, -5, "5"]) {
        const j = fakeJob({ total: 5000, msPerRay: 0.02 });
        const r = runSlice({ budgetMs: /** @type {any} */ (budgetMs), clock: j.clock, step: j.step, done: j.done });
        assert.equal(r.done, false, `budget ${String(budgetMs)}: the slice must stop`);
        assert.equal(r.rays, 256, `budget ${String(budgetMs)}: as RAY_MS_BY_LOAD.normal (5 ms / 0.02 ms → 256)`);
        assert.ok(r.ms < RAY_MS_BY_LOAD.normal + CLOCK_CHECK_EVERY * 0.02 + 1e-9, `budget ${String(budgetMs)}: ${r.ms} ms`);
    }
    // a bad floor falls back to MIN_RAYS_PER_TICK rather than disabling the budget check
    for (const minRays of [NaN, -1, Infinity]) {
        const j = fakeJob({ total: 10000, msPerRay: 1 });
        const r = runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done, minRays });
        assert.equal(r.rays, MIN_RAYS_PER_TICK, `minRays ${String(minRays)}`);
    }
});

test("runSlice over a whole job: the work is the same in any slicing; ticks match the estimate", () => {
    const total = 4800;
    const j = fakeJob({ total, msPerRay: 0.0195 });
    let ticks = 0, rays = 0;
    while (!j.done()) {
        rays += runSlice({ budgetMs: 5, clock: j.clock, step: j.step, done: j.done }).rays;
        ticks++;
    }
    assert.equal(rays, total);
    assert.equal(ticks, 18, "16-ray checks pass 5 ms at 272 rays (256 × 19.5 µs = 4.99 ms) → 4800 / 272 → 18 ticks");
    assert.ok(ticks <= ticksForJob(total, 5, 0.0195), "the estimate is conservative");
});

test("a job that throws: the slice reports the error, the job is released once, the next job runs", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 0));
    let n = 0;
    const boom = new Error("ray into an unloaded chunk");
    const job = startNext(q, 1);
    assert.equal(job, a);
    const r = runSlice({ budgetMs: 5, clock: () => 0, step: () => { if (++n === 3) throw boom; return 1; }, done: () => false });
    assert.equal(r.error, boom);
    assert.equal(r.done, false);
    assert.equal(r.units, 2, "the units before the throw are counted");
    // the engine's reaction: release the failed job (exactly once), then go on
    assert.equal(release(q, a.jobId, 2).job, a);
    assert.equal(release(q, a.jobId, 3).job, null);
    assert.equal(reservedFrames(q), 0);
    assert.equal(startNext(q, 3), b);
    const thrower = runSlice({ budgetMs: 5, clock: () => 0, step: () => 1, done: () => { throw boom; } });
    assert.equal(thrower.error, boom, "a throwing done() is caught too");
    assert.equal("error" in runSlice({ budgetMs: 5, clock: () => 0, step: () => 1, done: () => true }), false);
});
