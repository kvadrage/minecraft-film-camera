// src/behavior_pack/scripts/core/queue.js — run: node --test tests/unit/queue.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    QUEUE_CAP, PLAYER_CAPTURES_MAX, PLAYER_DEVELOPS_MAX, DEVELOP_PATIENCE_TICKS, DEVELOP_TURN_TICKS, JOB_WATCHDOG_TICKS, JOB_MAX_TICKS,
    SHUTTER_RELOCK_TICKS, MIN_RAYS_PER_TICK, CLOCK_CHECK_EVERY, RAY_MS_BY_LOAD, CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT, SLOW_TICK_MS, RECOVER_TICKS,
    createQueue, jobs, size, isEmpty, jobOf, jobsOf, findJob, isPlayerBusy, enqueue, startNext, release, releasePlayer,
    jobAge, watchdog, reservedFrames, queueStatus, rayBudgetMs, raysPerTick, ticksForJob, runSlice, park, parkedJobs,
    perPlayerLimit, perKindLimit, createPacer, pace, captureBudgetMs, markWork, nextUp, isAside, asideJobs,
} from "../../src/behavior_pack/scripts/core/queue.js";

/** @param {any} r */
function ok(r) {
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.job;
}

test("the numbers: cap 16 (v0.2: 3 captures and one development per player), a starving development's patience 240 ticks and its turn 60 (0.3), watchdog 400 ticks without work (20 s) and 2400 of holding the slot (2 min a unit), relock 10, floor 32 rays, clock every 16 rays, captures and developments 20 → 10 → 5 ms (light 5) after ticks over 60 ms, 20 fast ticks to step back", () => {
    assert.equal(QUEUE_CAP, 16);
    assert.equal(PLAYER_CAPTURES_MAX, 3);
    assert.equal(PLAYER_DEVELOPS_MAX, 1);
    assert.equal(DEVELOP_PATIENCE_TICKS, 240);
    assert.equal(DEVELOP_TURN_TICKS, 60);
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

test("one active job world-wide; captures and developments share the slot; each kind is FIFO among its own", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1 }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1 }, 1));
    const c = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1 }, 2));
    assert.equal(size(q), 3);
    assert.equal(startNext(q, 5), a);
    assert.equal(a.startedTick, 5);
    assert.equal(startNext(q, 6), a, "still the same active job");
    assert.equal(a.startedTick, 5, "activation tick unchanged");
    assert.deepEqual(jobs(q).map((j) => j.jobId), [a.jobId, b.jobId, c.jobId]);
    assert.deepEqual(jobs(q).map((j) => j.seq), [1, 2, 3], "seq: the order of enqueueing");
    release(q, a.jobId, 10);
    assert.equal(startNext(q, 11), b, "captures: first in, first out");
    release(q, b.jobId, 20);
    assert.equal(startNext(q, 21), c);
    release(q, c.jobId, 30);
    assert.equal(startNext(q, 31), null);
    assert.ok(isEmpty(q));
    // developments among themselves: first in, first out
    const d1 = ok(enqueue(q, { playerId: "A", kind: "develop" }, 40));
    const d2 = ok(enqueue(q, { playerId: "B", kind: "develop" }, 41));
    assert.equal(startNext(q, 42), d1);
    assert.equal(startNext(q, 43), d1, "a waiting development does not set an active one aside");
    // …not even for a moment (set aside and resumed in one call would make it look freshly resumed every tick: the
    // watchdog would never see it idle, and its turn's account would never be cleared)
    assert.deepEqual([isAside(d1), d1.asideTicks, d1.resumedTick], [false, 0, undefined], "never set aside: only a waiting capture does that");
    release(q, d1.jobId, 50);
    assert.equal(startNext(q, 51), d2);
});

test("v0.2 rule (a), captures before developments: with the slot free the oldest waiting capture is taken before any waiting development — also one enqueued long before it (the old queue was FIFO: a frame waited for the whole development ahead of it)", () => {
    const q = createQueue();
    const d1 = ok(enqueue(q, { playerId: "A", kind: "develop" }, 0));
    const d2 = ok(enqueue(q, { playerId: "B", kind: "develop" }, 1));
    const c1 = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1 }, 2));
    const c2 = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 3));
    assert.equal(nextUp(q, 4), c1, "nextUp: who gets the free slot");
    assert.equal(q.active, null, "…without changing the queue");
    const order = [];
    for (let t = 4; !isEmpty(q); t += 2) {
        const a = /** @type {any} */ (startNext(q, t));
        order.push(a.jobId);
        release(q, a.jobId, t + 1);
    }
    assert.deepEqual(order, [c1.jobId, c2.jobId, d1.jobId, d2.jobId], "the captures in their order, then the developments in theirs");
    assert.deepEqual([d1.startedTick, d2.startedTick], [8, 10]);
    assert.equal(nextUp(q, 20), null, "nothing waits");
});

test("v0.2 rule (b): an ACTIVE development is set aside at the next tick boundary as soon as a capture waits, and resumed — not started again — when none waits: startedTick stays, the job stays the player's and in every list, a capture is never set aside", () => {
    const q = createQueue();
    const d = ok(enqueue(q, { playerId: "A", kind: "develop", reserve: 2, data: { roll: "rA", done: 0 } }, 0));
    assert.equal(startNext(q, 1), d);
    d.data.done = 7; // its partial results
    markWork(d, 9);
    assert.equal(startNext(q, 10), d, "no capture waits: it keeps the slot");
    assert.deepEqual([isAside(d), d.asideTick, d.asideTicks, d.resumedTick], [false, undefined, 0, undefined]);
    // a capture is enqueued while the development runs (the shutter tick): the development's slice of that tick is done
    const c1 = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, data: { roll: "rB" } }, 10));
    assert.equal(q.active, d, "enqueue alone moves nothing: the change comes at the tick boundary");
    assert.equal(startNext(q, 11), c1, "the next tick: the capture has the slot");
    assert.deepEqual([c1.startedTick, d.startedTick], [11, 1], "the development's startedTick is its FIRST activation");
    assert.deepEqual([isAside(d), d.asideTick], [true, 11]);
    assert.deepEqual(asideJobs(q), [d]);
    assert.equal(d.data.done, 7, "its data is untouched");
    // it is a waiting job that has started: listed, the player's, counted
    assert.deepEqual(jobs(q).map((j) => j.jobId), [c1.jobId, d.jobId], "jobs(): the active capture, then the development among the waiting");
    assert.equal(jobOf(q, "A"), d);
    assert.deepEqual(jobsOf(q, "A"), [d]);
    assert.ok(isPlayerBusy(q, "A", 12));
    assert.equal(reservedFrames(q), 3, "what it reserved stays reserved");
    assert.equal(findJob(q, (j) => j.data.roll === "rA"), d, "the prune still sees its roll");
    assert.equal(size(q), 2);
    assert.deepEqual(queueStatus(q, 15), {
        size: 2, waiting: 1, parked: 0, reserved: 3, active: { jobId: c1.jobId, playerId: "B", kind: "capture", age: 4 },
        aside: { jobId: d.jobId, playerId: "A", kind: "develop", age: 10, waited: 4 },
    });
    // a second capture arrives while the first runs: the development waits for both (captures in their order)
    const c2 = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1, perKind: 3 }, 15));
    assert.equal(startNext(q, 16), c1, "a capture is never set aside");
    release(q, c1.jobId, 30);
    assert.equal(startNext(q, 31), c2);
    assert.ok(isAside(d));
    release(q, c2.jobId, 45);
    // no capture waits: the development is resumed, never started again
    assert.equal(nextUp(q, 46), d);
    assert.equal(startNext(q, 46), d);
    assert.deepEqual([d.startedTick, isAside(d), d.asideTicks, d.resumedTick], [1, false, 35, 46], "resumed: 35 ticks stood aside (11 → 46)");
    assert.deepEqual(asideJobs(q), []);
    assert.equal(queueStatus(q, 50).aside, null);
    assert.equal(jobAge(d, 50), 14, "its age: the ticks it held the slot (1 → 11, 46 → 50)");
    // set aside again and again: the same job, at its place among the waiting (the order of enqueueing)
    const d2 = ok(enqueue(q, { playerId: "B", kind: "develop" }, 50));
    const c3 = ok(enqueue(q, { playerId: "C", kind: "capture", perKind: 3 }, 51));
    assert.equal(startNext(q, 52), c3);
    assert.deepEqual(q.pending.map((j) => j.jobId), [d.jobId, d2.jobId], "back at the head of the waiting developments");
    release(q, c3.jobId, 60);
    assert.equal(startNext(q, 61), d, "the development that had started goes on before the next one starts");
    assert.equal(d.startedTick, 1);
    assert.equal(d2.startedTick, undefined);
    assert.deepEqual([d.asideTicks, d.resumedTick, jobAge(d, 61)], [35 + 9, 61, 10 + 6], "the second stretch aside (52 → 61) adds to the first: its age is still the ticks it held the slot");
    release(q, d.jobId, 70);
    assert.equal(startNext(q, 71), d2);
});

test("v0.2 THE INVARIANT: a development never starts or continues while a capture enqueued BEFORE it is unreleased — waiting, active or parked (the darkroom plans and charges frames still being exposed and counts on them being stored first)", () => {
    const q = createQueue();
    // three captures of the player, then their development of the same roll
    const c1 = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, perKind: 3 }, 0));
    const c2 = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, perKind: 3 }, 1));
    const c3 = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, perKind: 3 }, 2));
    const d = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1 }, 3));
    const earlier = () => jobs(q).filter((j) => j.kind === "capture" && j.seq < d.seq).length;
    assert.equal(startNext(q, 4), c1);
    // a starving development (it waited far longer than its patience) still never passes an EARLIER capture
    assert.equal(nextUp(q, 4 + 10 * DEVELOP_PATIENCE_TICKS), c2);
    release(q, c1.jobId, 500);
    assert.equal(startNext(q, 501), c2);
    // c2's commit must wait: parked — its frame is not stored yet
    assert.equal(park(q, c2.jobId), true);
    assert.equal(startNext(q, 502), c3, "the next capture runs while c2's commit waits");
    release(q, c3.jobId, 520);
    assert.equal(earlier(), 1, "c2 is still unreleased");
    assert.equal(nextUp(q, 521), null);
    assert.equal(startNext(q, 521), null, "the development waits for the PARKED capture enqueued before it");
    assert.equal(d.startedTick, undefined);
    // a capture enqueued AFTER the development goes ahead of it all the same
    const c4 = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 521));
    assert.equal(startNext(q, 522), c4);
    release(q, c4.jobId, 540);
    assert.equal(startNext(q, 541), null);
    release(q, c2.jobId, 545); // its commit went through
    assert.equal(earlier(), 0);
    assert.equal(startNext(q, 546), d, "every capture enqueued before it is released: now it starts");
    assert.equal(d.turnUntil, 546 + DEVELOP_TURN_TICKS, "it waited longer than its patience: it starts with its turn");
    // …and a capture enqueued after it that PARKS does not hold it back (its frame was not in the development's plan)
    const c5 = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 546));
    assert.equal(startNext(q, 547), d, "its turn");
    const over = 546 + DEVELOP_TURN_TICKS;
    assert.equal(startNext(q, over - 1), d, "to its last tick");
    assert.equal(startNext(q, over), c5, "the turn is over: the capture");
    assert.ok(isAside(d));
    park(q, c5.jobId);
    assert.equal(startNext(q, over + 1), d, "resumed while the later capture's commit waits");
    release(q, d.jobId, over + 4);
    release(q, c5.jobId, over + 5);
    // a development never holds back a capture, parked or not
    const d2 = ok(enqueue(q, { playerId: "C", kind: "develop" }, over + 15));
    startNext(q, over + 16);
    park(q, d2.jobId);
    const c6 = ok(enqueue(q, { playerId: "C", kind: "capture", perKind: 3 }, over + 17));
    assert.equal(startNext(q, over + 18), c6);
});

test("v0.2 no starving: a development that stood aside for captures DEVELOP_PATIENCE_TICKS in all gets the slot for a turn of DEVELOP_TURN_TICKS before the next capture (enqueued after it), then the captures go first again — an endless stream of shots slows it down but never stops it, and a frame waits at most one turn longer; two bursts of three frames pass without a turn", () => {
    const q = createQueue();
    const d = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    assert.equal(startNext(q, 1), d);
    assert.equal(d.turnUntil, undefined, "it did not wait: no turn");
    // an endless stream: a new capture is enqueued whenever fewer than two wait; each holds the slot 10 ticks
    let t = 1, n = 0;
    /** @type {any} */
    let active = d;
    let since = 1;
    const devTicks = [];
    /** @type {number[]} */
    const lateBy = [];
    const feed = () => {
        while (jobs(q).filter((j) => j.kind === "capture").length < 2) ok(enqueue(q, { playerId: `P${n++ % 3}`, kind: "capture", reserve: 1, perKind: 3 }, t));
    };
    const TICKS = 2000;
    for (t = 2; t <= TICKS; t++) {
        feed();
        if (active && active.kind === "capture" && t - since >= 10) {
            lateBy.push(since - active.enqueuedTick);
            release(q, active.jobId, t);
        }
        const now = startNext(q, t);
        if (now !== active) since = t;
        active = now;
        assert.ok(active, "something always runs");
        if (active === d) devTicks.push(t);
    }
    assert.ok(devTicks.length > 0, "the development got the slot although captures never stopped waiting");
    // its turns: runs of exactly DEVELOP_TURN_TICKS ticks
    const runs = [];
    for (const k of devTicks) {
        const last = runs.at(-1);
        if (last && last.end === k - 1) last.end = k;
        else runs.push({ start: k, end: k });
    }
    assert.ok(runs.length >= 5, `turn after turn (${runs.length})`);
    for (const r of runs) assert.equal(r.end - r.start + 1, DEVELOP_TURN_TICKS, `a turn is ${DEVELOP_TURN_TICKS} ticks (${JSON.stringify(r)})`);
    for (let k = 1; k < runs.length; k++) {
        const gap = runs[k].start - runs[k - 1].end - 1;
        assert.ok(gap >= DEVELOP_PATIENCE_TICKS && gap < DEVELOP_PATIENCE_TICKS + 10, `between two turns it waits its patience, then for the active capture to end (${gap})`);
    }
    const share = DEVELOP_TURN_TICKS / (DEVELOP_PATIENCE_TICKS + DEVELOP_TURN_TICKS);
    assert.ok(Math.abs(devTicks.length / TICKS - share) < 0.03, `about a fifth of the ticks (${devTicks.length} of ${TICKS})`);
    assert.ok(Math.max(...lateBy) <= 10 + DEVELOP_TURN_TICKS, `no capture waits more than the one ahead of it and one turn (${Math.max(...lateBy)})`);
    assert.equal(d.startedTick, 1, "one start");
    // a development that gets stretches of its own between the shots needs no turn: DEVELOP_TURN_TICKS of work clear its account
    const q2 = createQueue();
    const e = ok(enqueue(q2, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    startNext(q2, 1);
    for (let k = 0; k < 20; k++) {
        const base = 10 + k * (DEVELOP_TURN_TICKS + 30);
        const c = ok(enqueue(q2, { playerId: "B", kind: "capture", perKind: 3 }, base));
        assert.equal(startNext(q2, base + 1), c);
        release(q2, c.jobId, base + 21); // 20 ticks aside …
        assert.equal(startNext(q2, base + 22), e); // … then nine ticks more than a turn of its own
        assert.equal(e.turnUntil, undefined, `stretch ${k}: no turn needed`);
    }
    // short stretches do not clear it: aside 20, work 5, aside 20, work 5 … → its patience waited at the last resumption → a turn
    const q3 = createQueue();
    const f = ok(enqueue(q3, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    startNext(q3, 1);
    let at = 10;
    const cycles = DEVELOP_PATIENCE_TICKS / 20;
    for (let k = 0; k < cycles; k++) {
        const c = ok(enqueue(q3, { playerId: "B", kind: "capture", perKind: 3 }, at));
        assert.equal(startNext(q3, at + 1), c);
        release(q3, c.jobId, at + 20);
        assert.equal(startNext(q3, at + 21), f);
        assert.equal(f.turnUntil !== undefined, k === cycles - 1, `resumption ${k + 1}: ${20 * (k + 1)} ticks waited`);
        at += 25;
    }
    assert.equal(f.turnUntil, at - 4 + DEVELOP_TURN_TICKS, "the last resumption comes with a turn");
    const late = ok(enqueue(q3, { playerId: "B", kind: "capture", perKind: 3 }, at));
    assert.equal(startNext(q3, at + 1), f, "its turn: the waiting capture does not set it aside");
    assert.equal(startNext(q3, f.turnUntil - 1), f);
    assert.equal(startNext(q3, /** @type {number} */ (f.turnUntil)), late, "the turn is over: captures first again");
    // a development that never started and waited its patience behind OTHER developments takes its turn at its start
    const q4 = createQueue();
    const g1 = ok(enqueue(q4, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    const g2 = ok(enqueue(q4, { playerId: "B", kind: "develop", perKind: 1 }, 0));
    startNext(q4, 1);
    const free = DEVELOP_PATIENCE_TICKS + 80;
    release(q4, g1.jobId, free);
    const cap = ok(enqueue(q4, { playerId: "C", kind: "capture", perKind: 3 }, free));
    assert.equal(startNext(q4, free + 1), g2);
    assert.equal(g2.turnUntil, free + 1 + DEVELOP_TURN_TICKS);
    assert.equal(startNext(q4, free + 1 + DEVELOP_TURN_TICKS), cap);
});

/**
 * The model behind DEVELOP_PATIENCE_TICKS and DEVELOP_TURN_TICKS (docs/v0.3-PLAN.md section 3): the real queue, a capture that
 * needs CAPTURE ticks of the slot, a development FRAME ticks a frame. `shots(t, pending)` says who shoots at tick t.
 */
const CAPTURE = 35, FRAME = 50, SECOND = 20;
/** @param {{ frames: number, until: number, shots: (t: number, pending: (id: string) => number) => string[] }} o */
function model(o) {
    const q = createQueue();
    const dev = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1, units: o.frames }, 0));
    startNext(q, 0);
    let left = o.frames * FRAME, ready, turns = 0, onTurn = false;
    /** @type {Map<string, number>} */
    const need = new Map();
    /** @type {number[]} */
    const stored = [];
    for (let t = 1; t <= o.until; t++) {
        const pending = (/** @type {string} */ id) => jobs(q).filter((j) => j.kind === "capture" && j.playerId === id).length;
        for (const id of o.shots(t, pending)) need.set(ok(enqueue(q, { playerId: id, kind: "capture", reserve: 1, perKind: 3 }, t)).jobId, CAPTURE);
        assert.deepEqual(watchdog(q, t), []);
        const a = startNext(q, t);
        if (!a) continue;
        markWork(a, t);
        const turn = a === dev && a.turnUntil !== undefined && jobs(q).length > 1;
        if (turn && !onTurn) turns += 1;
        onTurn = turn;
        if (a === dev) {
            if (--left === 0) {
                ready = t;
                release(q, a.jobId, t);
            }
        } else {
            const n = /** @type {number} */ (need.get(a.jobId)) - 1;
            need.set(a.jobId, n);
            if (n === 0) {
                stored.push(t - a.enqueuedTick);
                release(q, a.jobId, t);
            }
        }
    }
    return { ready, turns, stored };
}

test("0.3 the model of patience and turn: while one player shoots without a pause one frame's development is ready within 16 s and a film of twelve within 3,300 ticks (165 s); two players' bursts of three beside a development are stored with no turn between them, the last within 190 ticks of its shutter", () => {
    /** One player who shoots again as soon as the camera takes it (the shot gap of 12 ticks, three frames pending at most). */
    const nonstop = () => {
        let last = -100;
        return (/** @type {number} */ t, /** @type {(id: string) => number} */ pending) => {
            if (t - last < 12 || pending("B") >= PLAYER_CAPTURES_MAX) return [];
            last = t;
            return ["B"];
        };
    };
    const one = model({ frames: 1, until: 1000, shots: nonstop() });
    assert.ok(one.ready && one.ready <= 16 * SECOND, `one frame after ${one.ready} ticks`);
    const film = model({ frames: 12, until: 4000, shots: nonstop() });
    assert.ok(film.ready && film.ready <= 3300, `twelve frames after ${film.ready} ticks`);
    assert.ok(Math.max(...film.stored) <= 3 * CAPTURE + DEVELOP_TURN_TICKS + 2, `a frame waits for the two before it and at most one turn (${Math.max(...film.stored)})`);
    const bursts = model({ frames: 12, until: 1200, shots: (t) => (t === 10 || t === 22 || t === 34 ? ["B", "C"] : []) });
    assert.equal(bursts.stored.length, 6);
    assert.equal(bursts.turns, 0, "no turn inside two bursts of three");
    assert.ok(Math.min(...bursts.stored) >= CAPTURE - 1 && Math.max(...bursts.stored) <= 190, `stored ${JSON.stringify(bursts.stored)} ticks after their shutters`);
    // the figures the constants' comments name (core/queue.js)
    assert.deepEqual([Math.round(/** @type {number} */ (one.ready) / SECOND), Math.round(/** @type {number} */ (film.ready) / SECOND)], [15, 153]);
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

test("perPlayer (the first v0.2 rule, kept for callers that pass it): a cap on ALL jobs of the player — up to that many, in order; the next is refused; no relock for them", () => {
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

test("v0.2 per kind: a player may have three captures AND one development (perKind 3 / 1) — the development is accepted beside three captures, three captures beside a development (the first v0.2 rule counted every job: the developer got 'Camera busy' after two shots); a fourth capture and a second development are refused; neither kind is relocked; the captures run first", () => {
    assert.deepEqual([perKindLimit(3), perKindLimit(1), perKindLimit(undefined), perKindLimit(0), perKindLimit(2.5), perKindLimit(-1), perKindLimit(/** @type {any} */ ("3"))], [3, 1, 0, 0, 0, 0, 0]);
    const q = createQueue();
    const cap = (/** @type {number} */ t, id = "A") => enqueue(q, { playerId: id, kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX }, t);
    const dev = (/** @type {number} */ t, id = "A") => enqueue(q, { playerId: id, kind: "develop", perKind: PLAYER_DEVELOPS_MAX }, t);
    const c1 = ok(cap(0)), c2 = ok(cap(1)), c3 = ok(cap(2));
    const d = ok(dev(3));
    assert.deepEqual(jobsOf(q, "A").map((j) => j.kind), ["capture", "capture", "capture", "develop"], "four jobs: the most a player can have");
    assert.deepEqual(dev(4), { ok: false, reason: "player" }, "a second development is refused by the queue too");
    assert.deepEqual(cap(4), { ok: false, reason: "player" }, "no fourth capture");
    assert.equal(ok(cap(4, "B")).playerId, "B", "another player's shutter is their own");
    // the captures store their frames before the development starts
    const order = [];
    for (let t = 5; jobs(q).length; t += 5) {
        const a = /** @type {any} */ (startNext(q, t));
        order.push(a.jobId);
        release(q, a.jobId, t + 1);
    }
    assert.deepEqual(order, [c1.jobId, c2.jobId, c3.jobId, "j5", d.jobId]);
    // the other way round: with a development queued (or running, or set aside) all three captures still fit
    const q2 = createQueue();
    const d2 = ok(enqueue(q2, { playerId: "B", kind: "develop", perKind: 1 }, 0));
    startNext(q2, 1);
    const k = [2, 3, 4].map((t) => ok(enqueue(q2, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, t)));
    assert.deepEqual(enqueue(q2, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 5), { ok: false, reason: "player" }, "the fourth");
    assert.equal(startNext(q2, 5), k[0]);
    assert.ok(isAside(d2));
    assert.deepEqual(enqueue(q2, { playerId: "B", kind: "develop", perKind: 1 }, 6), { ok: false, reason: "player" }, "a development set aside is still the player's one development");
    // no relock for either kind: right after a release the next one is accepted (a one-job kind is locked for 10 ticks)
    release(q2, k[0].jobId, 20);
    ok(enqueue(q2, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 20));
    const q3 = createQueue();
    const one = ok(enqueue(q3, { playerId: "C", kind: "capture", reserve: 1, perKind: 3 }, 0));
    startNext(q3, 1);
    release(q3, one.jobId, 20);
    assert.deepEqual(enqueue(q3, { playerId: "C", kind: "develop" }, 21), { ok: false, reason: "relock" }, "a one-job kind is locked for 10 ticks (v0.1.x: 'Camera busy' at the table right after a shot)");
    ok(enqueue(q3, { playerId: "C", kind: "develop", perKind: 1 }, 21));
    // a one-job-per-player job (no perKind, no perPlayer) is still refused while the player has any job
    assert.deepEqual(enqueue(q3, { playerId: "C", kind: "capture" }, 40), { ok: false, reason: "player" });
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

test("v0.2 cap 16 holds for per-kind jobs too: five players' three captures and a development fill the queue — a sixth player's capture and development are refused 'full' (the only world-wide bound: perKind counts a player's own jobs)", () => {
    const q = createQueue();
    for (let p = 0; p < 5; p++) for (let i = 0; i < PLAYER_CAPTURES_MAX; i++) ok(enqueue(q, { playerId: `P${p}`, kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX }, p));
    ok(enqueue(q, { playerId: "P0", kind: "develop", perKind: PLAYER_DEVELOPS_MAX }, 6));
    assert.equal(size(q), QUEUE_CAP);
    const before = JSON.stringify(jobs(q));
    assert.deepEqual(enqueue(q, { playerId: "late", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX }, 7), { ok: false, reason: "full" });
    assert.deepEqual(enqueue(q, { playerId: "late", kind: "develop", perKind: PLAYER_DEVELOPS_MAX }, 7), { ok: false, reason: "full" });
    assert.deepEqual(enqueue(q, { playerId: "P1", kind: "develop", perKind: PLAYER_DEVELOPS_MAX }, 7), { ok: false, reason: "full" }, "a player with room for a development of theirs: the queue is full all the same");
    assert.equal(JSON.stringify(jobs(q)), before, "nothing changed");
    release(q, jobsOf(q, "P4")[0].jobId, 8);
    ok(enqueue(q, { playerId: "late", kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX }, 9));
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

test("job age for /filmcam:status: the ticks it has held the slot since its activation — the ticks a development stood aside left out; while waiting, since it was queued", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture" }, 100));
    const b = ok(enqueue(q, { playerId: "B", kind: "develop" }, 120));
    assert.equal(jobAge(a, 150), 50);
    startNext(q, 160);
    assert.equal(jobAge(a, 175), 15);
    assert.equal(jobAge(b, 175), 55);
    assert.deepEqual(queueStatus(q, 175), { size: 2, waiting: 1, parked: 0, reserved: 0, active: { jobId: a.jobId, playerId: "A", kind: "capture", age: 15 }, aside: null });
    assert.deepEqual(queueStatus(createQueue(), 0), { size: 0, waiting: 0, parked: 0, reserved: 0, active: null, aside: null });
    // the development: 20 ticks of work, 30 ticks aside for a capture, 5 more ticks of work
    release(q, a.jobId, 180);
    startNext(q, 200);
    assert.equal(jobAge(b, 220), 20);
    const c = ok(enqueue(q, { playerId: "C", kind: "capture" }, 220));
    startNext(q, 220);
    assert.equal(jobAge(b, 240), 20, "standing aside: its age stands still");
    assert.deepEqual(queueStatus(q, 240).aside, { jobId: b.jobId, playerId: "B", kind: "develop", age: 20, waited: 20 });
    release(q, c.jobId, 250);
    startNext(q, 250);
    assert.equal(jobAge(b, 255), 25);
    assert.equal(queueStatus(q, 255).active?.age, 25);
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

test("park: a job whose commit waits frees the active slot but keeps its reservation, its player's lock and its cap place; other captures go on meanwhile, a development enqueued after a parked capture waits for it", () => {
    const q = createQueue();
    const a = ok(enqueue(q, { playerId: "A", kind: "capture", reserve: 1, data: { roll: "r1" } }, 0));
    const b = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, data: { roll: "r2" } }, 0));
    const d = ok(enqueue(q, { playerId: "D", kind: "develop", data: { roll: "r3" } }, 0));
    assert.equal(park(q, a.jobId), false, "only the active job can be parked");
    assert.equal(startNext(q, 5), a);
    assert.equal(park(q, a.jobId), true);
    assert.equal(q.active, null);
    assert.deepEqual(parkedJobs(q), [a]);
    assert.equal(startNext(q, 6), b, "the next capture runs while A's commit waits");
    assert.deepEqual(jobs(q).map((j) => j.jobId), [b.jobId, a.jobId, d.jobId], "active first, then parked, then waiting");
    assert.equal(size(q), 3);
    assert.equal(jobOf(q, "A"), a, "still A's job");
    assert.ok(isPlayerBusy(q, "A", 7), "A's shutter stays locked");
    assert.deepEqual(enqueue(q, { playerId: "A", kind: "capture" }, 7), { ok: false, reason: "player" });
    assert.deepEqual(jobsOf(q, "A"), [a], "the parked job is still the player's");
    assert.equal(reservedFrames(q), 2, "the store frame stays reserved");
    assert.equal(findJob(q, (j) => j.data.roll === "r1"), a, "the prune still sees its roll");
    assert.deepEqual(queueStatus(q, 8), { size: 3, waiting: 1, parked: 1, reserved: 2, active: { jobId: b.jobId, playerId: "B", kind: "capture", age: 2 }, aside: null });
    // the development was enqueued after the parked capture: it waits for that frame (the invariant)
    assert.equal(release(q, b.jobId, 10).stopInterval, false);
    assert.equal(startNext(q, 11), null, "nothing to activate: the development waits for A's commit");
    // released like any job, exactly once; the interval stops only when nothing is left
    const r = release(q, a.jobId, 20);
    assert.equal(r.job, a);
    assert.equal(r.wasActive, false);
    assert.equal(r.stopInterval, false, "the development still waits");
    assert.equal(release(q, a.jobId, 21).job, null);
    assert.ok(isPlayerBusy(q, "A", 25), "the release re-locks A for 10 ticks");
    assert.equal(startNext(q, 26), d, "A's frame is stored: the development starts");
    // a parked development holds nothing back
    park(q, d.jobId);
    const e = ok(enqueue(q, { playerId: "E", kind: "develop" }, 27));
    assert.equal(startNext(q, 28), e);
    assert.equal(release(q, e.jobId, 29).stopInterval, false);
    assert.equal(release(q, d.jobId, 30).stopInterval, true);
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
    // …for each of its units: a development of three frames has three times the ticks, and what is no count is one
    const u = ok(enqueue(q, { playerId: "U", kind: "develop", units: 3 }, 10000));
    startNext(q, 10000);
    for (const t of [10000 + JOB_MAX_TICKS + 1, 10000 + 3 * JOB_MAX_TICKS]) {
        markWork(u, t);
        assert.deepEqual(watchdog(q, t), [], `tick ${t}: within its three times 2400`);
    }
    markWork(u, 10001 + 3 * JOB_MAX_TICKS);
    assert.equal(watchdog(q, 10001 + 3 * JOB_MAX_TICKS)[0].job, u);
    for (const units of [undefined, 0, -2, Number.NaN, Infinity, "4", null, 0.5]) {
        const j = ok(enqueue(q, { playerId: "V", kind: "develop", perKind: 1, units: /** @type {any} */ (units) }, 20000));
        assert.equal(j.units, 1, `units ${String(units)}`);
        release(q, j.jobId, 20000);
    }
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

test("v0.2 watchdog and a development set aside: it is not aged while it stands aside — neither 'no work for 400 ticks' while a capture runs ahead of it, nor the 2400 ticks; resumed, it is aged from that tick; JOB_MAX_TICKS counts the ticks it held the slot", () => {
    /** A development works 1000 ticks, then stands aside 2300 ticks for a capture that keeps working, then is resumed. */
    const history = () => {
        const q = createQueue();
        const d = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1 }, 0));
        assert.equal(startNext(q, 0), d);
        for (let t = 1; t <= 1000; t++) {
            markWork(d, t);
            assert.deepEqual(watchdog(q, t), []);
        }
        const c = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 1000));
        assert.equal(startNext(q, 1001), c);
        for (let t = 1002; t <= 3300; t++) {
            assert.equal(startNext(q, t), c);
            markWork(c, t);
            assert.deepEqual(watchdog(q, t), [], `tick ${t}: nothing is released — the development (last work at 1000, started at 0) is waiting, not stuck`);
        }
        assert.ok(isAside(d));
        assert.equal(jobOf(q, "A"), d);
        release(q, c.jobId, 3300);
        assert.equal(startNext(q, 3301), d);
        assert.deepEqual([d.startedTick, d.resumedTick, d.asideTicks, jobAge(d, 3301)], [0, 3301, 2300, 1001]);
        return { q, d };
    };
    // resumed 2300 ticks after its last work: aged from the resumption, not from that work
    const { q, d } = history();
    assert.deepEqual(watchdog(q, 3301), []);
    assert.deepEqual(watchdog(q, 3301 + JOB_WATCHDOG_TICKS), [], "400 ticks without work since it got the slot back: not yet");
    assert.equal(watchdog(q, 3301 + JOB_WATCHDOG_TICKS + 1)[0].job, d, "…then it is stuck like any job");
    // JOB_MAX_TICKS: the ticks it HELD the slot — 1001 before and 1399 after make 2400; the 2300 aside do not count
    const h = history();
    const last = 3301 + (JOB_MAX_TICKS - 1001);
    for (let t = 3302; t <= last; t++) {
        markWork(h.d, t);
        assert.deepEqual(watchdog(h.q, t), [], `tick ${t}: ${jobAge(h.d, t)} ticks of the slot`);
    }
    assert.equal(jobAge(h.d, last), JOB_MAX_TICKS);
    markWork(h.d, last + 1);
    assert.equal(watchdog(h.q, last + 1)[0].job, h.d, "its two minutes of the slot are over, whatever it does");
});

test("v0.2 watchdog and a development set aside AGAIN AND AGAIN (frame after frame while a film develops): every stretch aside adds to asideTicks, so 3000 ticks aside over thirty stretches never count towards JOB_MAX_TICKS — it is aged by the few hundred ticks it held the slot, and goes on", () => {
    const q = createQueue();
    const d = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    let t = 1;
    assert.equal(startNext(q, t), d);
    markWork(d, t);
    let held = 0, aside = 0; // held: the ticks it held the slot after its first (jobAge counts from startedTick)
    /** One tick: the watchdog, the tick boundary, a slice of whoever holds the slot. */
    const tick = () => {
        t += 1;
        assert.deepEqual(watchdog(q, t), [], `tick ${t}: nothing is released (the development held the slot ${jobAge(d, t)} ticks, stood aside ${d.asideTicks})`);
        const a = /** @type {any} */ (startNext(q, t));
        markWork(a, t);
        return a;
    };
    for (let round = 0; round < 30; round++) {
        // a frame is shot: it takes the slot at the next tick boundary (after the development's turn, if it has one)
        const c = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, t));
        while (tick() !== c) held += 1;
        for (let k = 1; k < 100; k++) assert.equal(tick(), c);
        aside += 100;
        release(q, c.jobId, t);
        // no frame waits: the development goes on for ten ticks
        for (let k = 0; k < 10; k++) {
            assert.equal(tick(), d);
            held += 1;
        }
    }
    assert.equal(d.asideTicks, aside, "every stretch aside is counted, not only the last");
    assert.ok(d.asideTicks > JOB_MAX_TICKS, `more ticks aside (${d.asideTicks}) than a job may hold the slot`);
    assert.equal(jobAge(d, t), held, "its age: the ticks it held the slot");
    assert.ok(jobAge(d, t) < JOB_MAX_TICKS / 2);
    assert.equal(d.startedTick, 1, "started once");
    assert.deepEqual(jobs(q), [d], "still in the queue, working");
});

test("v0.2 a development set aside leaves the queue like any job, exactly once: cancel, its player leaving; the interval stops only when the queue is empty", () => {
    const q = createQueue();
    const d = ok(enqueue(q, { playerId: "A", kind: "develop", perKind: 1 }, 0));
    startNext(q, 1);
    const c = ok(enqueue(q, { playerId: "B", kind: "capture", reserve: 1, perKind: 3 }, 2));
    assert.equal(startNext(q, 3), c);
    assert.ok(isAside(d));
    const r = release(q, d.jobId, 4);
    assert.deepEqual([r.job, r.wasActive, r.stopInterval], [d, false, false]);
    assert.deepEqual(release(q, d.jobId, 5), { job: null, wasActive: false, stopInterval: false }, "once");
    assert.deepEqual(jobs(q), [c]);
    assert.equal(startNext(q, 6), c, "the capture is untouched");
    // its player leaves while it stands aside
    const d2 = ok(enqueue(q, { playerId: "C", kind: "develop", perKind: 1 }, 7));
    release(q, c.jobId, 8);
    startNext(q, 9);
    const c2 = ok(enqueue(q, { playerId: "C", kind: "capture", reserve: 1, perKind: 3 }, 10));
    startNext(q, 11);
    assert.deepEqual(jobsOf(q, "C"), [c2, d2], "the player's active capture, then their development set aside");
    const left = releasePlayer(q, "C", 12);
    assert.deepEqual(left.released, [c2, d2]);
    assert.equal(left.stopInterval, true);
    assert.equal(startNext(q, 13), null);
});

/** A small deterministic generator (mulberry32) for the property tests. @param {number} seed */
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

test("v0.2 property: over random interleavings of enqueue / tick / park / release for three players — the job holding the slot is never a development while a capture enqueued before it is unreleased; a capture is never set aside; every job gets the slot for the first time once; every job leaves exactly once; whenever something can run, something does", () => {
    for (let seed = 1; seed <= 300; seed++) {
        const rnd = rng(seed);
        const pick = (/** @type {number} */ n) => Math.floor(rnd() * n);
        const q = createQueue();
        /** @type {Map<string, { job: any, left: number, starts: number, releases: number, firstTick: number }>} */
        const all = new Map();
        let t = 0;
        /** @type {any} */
        let prev = null;
        const releaseJob = (/** @type {string} */ id) => {
            const r = release(q, id, t);
            const e = all.get(id);
            if (r.job && e) e.releases += 1;
            return r.job;
        };
        const check = (/** @type {any} */ a) => {
            const live = jobs(q);
            if (a && a.kind !== "capture") {
                const earlier = live.filter((j) => j.kind === "capture" && j.seq < a.seq);
                assert.deepEqual(earlier.map((j) => j.jobId), [], `seed ${seed} tick ${t}: ${a.jobId} holds the slot while earlier captures are unreleased`);
            }
            if (prev && prev.kind === "capture" && a !== prev && live.includes(prev)) {
                assert.ok(q.parked.includes(prev), `seed ${seed} tick ${t}: the capture ${prev.jobId} lost the slot without being parked or released`);
            }
            assert.ok(asideJobs(q).length <= 1 && asideJobs(q).every((j) => j.kind === "develop"), `seed ${seed}: only a development stands aside, one at most`);
            assert.equal(new Set(live.map((j) => j.jobId)).size, live.length, "no job is listed twice");
            assert.ok(q.pending.every((j, k) => k === 0 || q.pending[k - 1].seq < j.seq), "the waiting jobs stay in the order of enqueueing");
            // something can run ⇒ something runs: nothing is left waiting with a free slot unless an earlier parked capture holds it
            if (!a && q.pending.length) {
                assert.ok(q.pending.every((j) => j.kind !== "capture"), `seed ${seed} tick ${t}: a capture waits with the slot free`);
                const head = q.pending[0];
                assert.ok(q.parked.some((p) => p.kind === "capture" && p.seq < head.seq), `seed ${seed} tick ${t}: ${head.jobId} waits with the slot free and nothing ahead of it`);
            }
        };
        for (let step = 0; step < 400; step++) {
            const roll = rnd();
            if (roll < 0.22) {
                const kind = rnd() < 0.7 ? "capture" : "develop";
                const r = enqueue(q, { playerId: `P${pick(3)}`, kind, reserve: kind === "capture" ? 1 : 0, perKind: kind === "capture" ? PLAYER_CAPTURES_MAX : PLAYER_DEVELOPS_MAX }, t);
                if (r.ok) all.set(r.job.jobId, { job: r.job, left: kind === "capture" ? 1 + pick(12) : 5 + pick(60), starts: 0, releases: 0, firstTick: -1 });
            } else if (roll < 0.27) {
                const live = jobs(q);
                if (live.length) releaseJob(live[pick(live.length)].jobId); // a cancel, a leave, an error
            } else if (roll < 0.30) {
                for (const p of [...q.parked]) if (rnd() < 0.5) releaseJob(p.jobId); // a parked commit went through
            } else {
                t += 1;
                for (const w of watchdog(q, t)) { const e = all.get(w.job.jobId); if (e) e.releases += 1; }
                const a = startNext(q, t);
                check(a);
                if (a) {
                    const e = /** @type {any} */ (all.get(a.jobId));
                    if (e.firstTick < 0) { e.firstTick = t; e.starts += 1; assert.equal(a.startedTick, t); }
                    else assert.equal(a.startedTick, e.firstTick, `seed ${seed}: ${a.jobId} startedTick moved — it would be started again`);
                    markWork(a, t);
                    e.left -= 1;
                    if (e.left <= 0) {
                        if (rnd() < 0.08) park(q, a.jobId); // its commit must wait
                        else releaseJob(a.jobId);
                    }
                }
                prev = q.active;
            }
        }
        // drain: no more enqueues; parked commits go through; everything must leave in bounded time
        let guard = 0;
        while (!isEmpty(q)) {
            assert.ok(++guard < 5000, `seed ${seed}: the queue does not drain (${jobs(q).map((j) => j.jobId)})`);
            t += 1;
            for (const p of [...q.parked]) releaseJob(p.jobId);
            const a = startNext(q, t);
            check(a);
            assert.ok(a || isEmpty(q), `seed ${seed}: jobs wait but nothing runs`);
            if (a) {
                const e = /** @type {any} */ (all.get(a.jobId));
                if (e.firstTick < 0) { e.firstTick = t; e.starts += 1; }
                else assert.equal(a.startedTick, e.firstTick);
                e.left -= 1;
                if (e.left <= 0) releaseJob(a.jobId);
            }
            prev = q.active;
        }
        for (const [id, e] of all) {
            assert.equal(e.releases, 1, `seed ${seed}: ${id} released ${e.releases} times`);
            assert.ok(e.starts <= 1, `seed ${seed}: ${id} started ${e.starts} times`);
        }
    }
});

// ── Slice budget ──────────────────────────────────────────────────────────────

test("the budget of both kinds: 20 ms; a tick over 60 ms backs off one level at once (10, then 5); 20 fast ticks in a row step back up one level; light load 5 ms whatever the level", () => {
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

test("rayBudgetMs (outside the pacer) follows captureLoad (unknown → normal)", () => {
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

test("0.3 runSlice: a step may say what it weighs — { rays: 0, work: 16 }, a step of a film's text: the clock is read after each (the floor of 32 is two of them), the ray count stays true, and a slice ends within its budget and one step", () => {
    for (const [budgetMs, stepMs, units] of [[20, 6, 4], [5, 6, 2], [10, 0.5, 20]]) {
        let t = 0, left = 1000;
        const r = runSlice({ budgetMs, clock: () => t, step: () => { left--; t += stepMs; return { rays: 0, work: 16 }; }, done: () => left <= 0 });
        assert.deepEqual([r.rays, r.units, r.work], [0, units, 16 * units], `${budgetMs} ms, steps of ${stepMs} ms`);
        assert.ok(r.ms <= Math.max(budgetMs + stepMs, 2 * stepMs) + 1e-9, `${r.ms} ms`);
    }
    // a number is as before, and an answer that says nothing sane counts one
    const seen = [];
    let k = 0;
    const answers = [7, { rays: 3, work: 1 }, { rays: 2, work: 9 }, 0, NaN, null, undefined, {}, { rays: -1, work: "x" }];
    const r = runSlice({ budgetMs: 5, clock: () => 0, step: () => { seen.push(k); return /** @type {any} */ (answers[k++]); }, done: () => k >= answers.length });
    assert.deepEqual([r.rays, r.work, r.units, r.done, r.error], [12, 7 + 3 + 9 + 6, 9, true, undefined]);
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
