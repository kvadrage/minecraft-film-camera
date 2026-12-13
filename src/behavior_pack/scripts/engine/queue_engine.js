// Film Camera — engine/queue_engine.js: THE work queue (spec §6 Work queue + Slice, §8 develop jobs, §11 budgets, F25).
// Capture jobs (B) and develop jobs (C) share one queue over core/queue.js: FIFO, at most 8 jobs world-wide, one per
// player, ONE active job, one system.runInterval(step, 1) that exists only while the queue is non-empty, a time budget
// per tick (RAY_MS 5 ms, 2.5 ms with captureLoad = light, read when a job starts), a 400-tick watchdog, and release()
// as the only way out — exactly once, whatever happens (done, error, watchdog, cancel, the player leaving).
// No @minecraft/server import: everything goes through ctx (tests/unit/engine_queue.test.mjs drives a fake ctx).
//
// B and C only enqueue jobs (ctx.queue.enqueue) with handlers; this module runs them:
//   start(job)    once, when the job becomes active, before its first step: O(1) set-up from job.data only (e.g. B's
//                 createCapture on the pose, entities, time, weather and biome its shutter already read IN THE SHUTTER
//                 TICK, spec §6 step 2 / §4; C's plan) — never a heavy read (decode frame records lazily in step).
//                 Its time counts in the job's stats; a start() that alone used the tick's budget gets no slice there.
//   wait(job)     optional: true = nothing to do this tick (e.g. B's commit retry every 10 ticks)
//   step(job)     one SMALL unit of work, returning the rays it cast: B a pixel with its hops; C one development row
//                 (or the P1 encode of a frame just finished) and 0 rays — never a whole frame. Capture slices read the
//                 clock every 16 rays with a 32-ray floor (core/queue.js); develop slices read it after every step
//                 with a floor of one step (SLICE_BY_KIND), so a ray-less row can't run 32 rows past the budget.
//   done(job)     no work left for step()
//   finish(job)   when done(), in the same tick: the commit — bounded writes only, nothing left to compute. Return
//                 false when the commit must wait (B: the camera on the cursor, spec §6): the job is PARKED — it keeps
//                 its reservation and its player's lock but frees the active slot, so the other players' jobs go on;
//                 its finish() is retried on the following ticks (pace it with wait()); anything else releases it
//   progress(job) optional: the actionbar progress content for the job's player (a RawMessage) or null
//   released(job, reason, error?)  optional: exactly once after the job left the queue, run with ctx.run (never
//                 inside your own step/finish); reason "done" | "error" | "watchdog" | "cancel" | "left"
// A throw from start/step/done/finish releases the job with "error" (logged). The progress line is cleared at release.
// The watchdog (400 ticks from activation) covers active and parked jobs. The shutter stays locked
// SHUTTER_RELOCK_TICKS after a release (isBusy), as core/queue.js keeps it.

import {
    createQueue, enqueue as qEnqueue, startNext, release as qRelease, releasePlayer as qReleasePlayer, jobOf as qJobOf,
    jobs as qJobs, isPlayerBusy, isEmpty, watchdog, reservedFrames, queueStatus, rayBudgetMs, runSlice, park, parkedJobs,
} from "../core/queue.js";

/**
 * @typedef {import("../core/queue.js").Job} Job
 * @typedef {import("../core/queue.js").JobKind} JobKind
 * @typedef {"done" | "error" | "watchdog" | "cancel" | "left"} ReleaseReason
 * @typedef {Object} JobHandlers
 * @property {(job: Job) => void} [start]
 * @property {(job: Job) => boolean} [wait]
 * @property {(job: Job) => number} step
 * @property {(job: Job) => boolean} done
 * @property {(job: Job) => (boolean | void)} [finish]
 * @property {(job: Job) => any} [progress]
 * @property {(job: Job, reason: ReleaseReason, error?: unknown) => void} [released]
 * @typedef {{ jobs: number, ms: number, maxMs: number, rays: number, errors: number }} KindStats
 *   ms: slice time summed over all jobs; maxMs: the longest job (sum of its slices); rays: rays cast
 * @typedef {Object} QueueStatus
 * @property {number} size jobs in the queue, the active and the parked ones included
 * @property {number} waiting
 * @property {number} parked jobs whose commit waits for a retry (B's camera on the cursor)
 * @property {number} reserved film-store frames reserved by capture jobs
 * @property {{ jobId: string, playerId: string, kind: JobKind, age: number } | null} active
 * @property {Record<JobKind, KindStats>} stats since the script started
 * @property {number} lastTickRays rays cast in the last slice
 * @property {number} lastTickMs ms of the last slice
 * @typedef {Object} QueueApi
 * @property {(spec: { playerId: string, kind: JobKind, reserve?: number, data?: any, handlers: JobHandlers }) =>
 *   ({ ok: true, job: Job } | { ok: false, reason: "player" | "relock" | "full" })} enqueue
 *   player: this player already has a job, relock: within 10 ticks of its last release, full: 8 jobs ('Camera busy, try again')
 * @property {(jobId: string) => boolean} cancel release a job (reason "cancel"); false if it was not in the queue
 * @property {(playerId: string, reason?: ReleaseReason) => boolean} releasePlayer
 * @property {(playerId: string) => boolean} isBusy a job queued or active, or within the relock after one
 * @property {(playerId: string) => Job | undefined} jobOf
 * @property {() => Job[]} jobs the active job first, then FIFO
 * @property {(pred?: (job: Job) => boolean) => number} reserved film-store frames reserved (stored + reserved + 1 ≤ cap)
 * @property {() => Set<string>} queuedRolls rolls of queued / active jobs (job.data.roll): the prune never touches them
 * @property {() => QueueStatus} status /filmcam:status
 */

/**
 * @typedef {Object} QueueCtx  the slice of ctx this module uses (the real ctx, or a fake in unit tests)
 * @property {() => number} now
 * @property {() => number} clock
 * @property {(fn: () => void, ticks: number, tag?: string) => number} runInterval
 * @property {(id: number) => void} clearRun
 * @property {(fn: () => void, tag?: string) => unknown} run
 * @property {(where: string, err: unknown) => void} error
 * @property {(m: string) => void} [dbg]
 * @property {{ get(): { captureLoad?: string } }} settings
 * @property {{ progress(player: any, content: any, ttl?: number): void }} actionbar
 * @property {(id: string) => any} playerById
 * @property {(name: string, fn: (...args: any[]) => void, tag?: string) => () => void} on
 * @property {QueueApi} queue
 */

/**
 * runSlice options per job kind. Captures: the spec §6 numbers (clock every 16 rays, at least 32 rays per tick). A
 * develop step is a development row (~0.2–0.4 ms) that casts no ray and would count as 1 "ray": with the capture
 * numbers a slice would run at least 32 rows (~10 ms) whatever the budget, and captureLoad light would change nothing.
 * So develop slices read the clock after every step and stop at the budget, with one step as the floor (progress).
 * @type {Readonly<Record<JobKind, Readonly<{ minRays?: number, checkEvery?: number }>>>}
 */
export const SLICE_BY_KIND = Object.freeze({
    capture: Object.freeze({}),
    develop: Object.freeze({ minRays: 1, checkEvery: 1 }),
});

/** @returns {Record<JobKind, KindStats>} */
const freshStats = () => ({
    capture: { jobs: 0, ms: 0, maxMs: 0, rays: 0, errors: 0 },
    develop: { jobs: 0, ms: 0, maxMs: 0, rays: 0, errors: 0 },
});

/**
 * Build the queue engine over a ctx (exported for the unit tests; install() is what main.js calls).
 * @param {QueueCtx} ctx
 * @returns {QueueApi & { tick(): void, running(): boolean }}
 */
export function createQueueEngine(ctx) {
    const q = createQueue();
    /** @type {Map<string, JobHandlers>} */
    const handlers = new Map();
    /** @type {Map<string, { started: boolean, finishing: boolean, budgetMs: number, ms: number, rays: number }>} */
    const run = new Map();
    /** @type {number | undefined} */
    let interval;
    const stats = freshStats(); // in memory only: a restart starts over
    let lastTickRays = 0, lastTickMs = 0;

    function ensureInterval() {
        if (interval !== undefined) return;
        // F34 (S13): a clearRun does not cancel a run of that interval still due this tick — a stale run of a stopped
        // interval must not tick (or stop) the new one, so each run checks that its own id is the live one. The first
        // run comes +1 tick, after `id` is set.
        const id = ctx.runInterval(() => {
            if (interval === id) tick();
        }, 1, "queue");
        interval = id;
    }
    function stopInterval() {
        if (interval !== undefined) {
            ctx.clearRun(interval);
            interval = undefined;
        }
    }

    /** @param {Job} job */
    function clearProgress(job) {
        const h = handlers.get(job.jobId);
        if (!h?.progress) return;
        try {
            const p = ctx.playerById(job.playerId);
            if (p) ctx.actionbar.progress(p, null);
        } catch (e) {
            ctx.error("queue progress", e);
        }
    }

    /**
     * After core release() returned the job: stats, progress, the released handler (deferred), the interval.
     * @param {Job} job @param {boolean} stop @param {ReleaseReason} reason @param {unknown} [err]
     */
    function afterRelease(job, stop, reason, err) {
        const h = handlers.get(job.jobId);
        const r = run.get(job.jobId);
        const k = stats[job.kind];
        if (k && r) {
            k.jobs += 1;
            k.ms += r.ms;
            k.rays += r.rays;
            k.maxMs = Math.max(k.maxMs, r.ms);
            if (reason === "error" || reason === "watchdog") k.errors += 1;
        }
        clearProgress(job);
        handlers.delete(job.jobId);
        run.delete(job.jobId);
        if (stop) stopInterval();
        if (err !== undefined) ctx.error(`queue ${job.kind} job ${job.jobId}`, err);
        if (h?.released) {
            const cb = h.released;
            ctx.run(() => cb(job, reason, err), `queue released ${job.kind}`);
        }
    }

    /** @param {string} jobId @param {ReleaseReason} reason @param {unknown} [err] */
    function releaseJob(jobId, reason, err) {
        const r = qRelease(q, jobId, ctx.now());
        if (!r.job) return false;
        afterRelease(r.job, r.stopInterval, reason, err);
        return true;
    }

    /**
     * Time a handler call into the job's stats (start / finish run outside the slice budget, so they are measured).
     * @param {{ ms: number }} r @param {Job} job @param {string} what @param {() => any} fn
     */
    function timed(r, job, what, fn) {
        const t0 = ctx.clock();
        try {
            return fn();
        } finally {
            const dt = Math.max(0, ctx.clock() - t0);
            r.ms += dt;
            if (dt > rayBudgetMs(undefined)) ctx.dbg?.(`queue: ${job.kind} ${what}() took ${dt} ms (keep it O(1); work belongs in step)`);
        }
    }

    /** Retry the commits of parked jobs (each paced by its own wait()). */
    function retryParked() {
        for (const job of parkedJobs(q)) {
            const h = handlers.get(job.jobId);
            const r = run.get(job.jobId);
            if (!h || !r) {
                releaseJob(job.jobId, "error", new Error("a job without handlers"));
                continue;
            }
            let res;
            try {
                if (h.wait?.(job)) {
                    postProgress(job, h);
                    continue;
                }
                res = timed(r, job, "finish", () => h.finish?.(job));
            } catch (e) {
                releaseJob(job.jobId, "error", e);
                continue;
            }
            if (res !== false) releaseJob(job.jobId, "done");
            else postProgress(job, h);
        }
    }

    /** One tick of the slice (the runInterval callback). */
    function tick() {
        const now = ctx.now();
        for (const w of watchdog(q, now)) afterRelease(w.job, w.stopInterval, "watchdog");
        retryParked();
        const job = startNext(q, now);
        if (!job) {
            if (isEmpty(q)) stopInterval(); // parked jobs keep the interval alive for their retries
            return;
        }
        const h = handlers.get(job.jobId);
        const r = run.get(job.jobId);
        if (!h || !r) {
            releaseJob(job.jobId, "error", new Error("a job without handlers"));
            return;
        }
        if (!r.started) {
            r.started = true;
            r.budgetMs = rayBudgetMs(safeLoad());
            const ms0 = r.ms;
            try {
                timed(r, job, "start", () => h.start?.(job));
            } catch (e) {
                releaseJob(job.jobId, "error", e);
                return;
            }
            if (r.ms - ms0 >= r.budgetMs) {
                postProgress(job, h); // start() used this tick's budget: the first slice runs next tick
                return;
            }
        }
        try {
            if (h.wait?.(job)) {
                postProgress(job, h);
                return;
            }
        } catch (e) {
            releaseJob(job.jobId, "error", e);
            return;
        }
        if (!r.finishing) {
            const s = runSlice({ budgetMs: r.budgetMs, clock: ctx.clock, step: () => h.step(job), done: () => h.done(job), ...SLICE_BY_KIND[job.kind] });
            r.ms += s.ms;
            r.rays += s.rays;
            lastTickRays = s.rays;
            lastTickMs = s.ms;
            if (s.error !== undefined) {
                releaseJob(job.jobId, "error", s.error);
                return;
            }
            if (s.done) r.finishing = true;
        }
        if (r.finishing) {
            let res;
            try {
                res = timed(r, job, "finish", () => h.finish?.(job));
            } catch (e) {
                releaseJob(job.jobId, "error", e);
                return;
            }
            if (res !== false) {
                releaseJob(job.jobId, "done");
                return;
            }
            park(q, job.jobId); // the commit waits (B: the camera on the cursor): the next job may run meanwhile
        }
        postProgress(job, h);
    }

    /** @param {Job} job @param {JobHandlers} h */
    function postProgress(job, h) {
        if (!h.progress) return;
        try {
            const content = h.progress(job);
            const p = ctx.playerById(job.playerId);
            if (p && content !== undefined) ctx.actionbar.progress(p, content);
        } catch (e) {
            ctx.error("queue progress", e);
        }
    }

    function safeLoad() {
        try {
            return ctx.settings.get().captureLoad;
        } catch {
            return undefined;
        }
    }

    /** @type {QueueApi & { tick(): void, running(): boolean }} */
    const api = {
        enqueue(spec) {
            if (!spec || typeof spec.handlers?.step !== "function" || typeof spec.handlers?.done !== "function") {
                throw new TypeError("ctx.queue.enqueue: handlers.step and handlers.done are required");
            }
            const r = qEnqueue(q, { playerId: spec.playerId, kind: spec.kind, reserve: spec.reserve, data: spec.data }, ctx.now());
            if (!r.ok) return r;
            handlers.set(r.job.jobId, spec.handlers);
            run.set(r.job.jobId, { started: false, finishing: false, budgetMs: 0, ms: 0, rays: 0 });
            ensureInterval();
            return { ok: true, job: r.job };
        },
        cancel: (jobId) => releaseJob(jobId, "cancel"),
        releasePlayer(playerId, reason = "left") {
            const j = qJobOf(q, playerId);
            if (!j) return false;
            const r = qReleasePlayer(q, playerId, ctx.now());
            if (!r.job) return false;
            afterRelease(r.job, r.stopInterval, reason);
            return true;
        },
        isBusy: (playerId) => isPlayerBusy(q, playerId, ctx.now()),
        jobOf: (playerId) => qJobOf(q, playerId),
        jobs: () => qJobs(q),
        reserved: (pred) => reservedFrames(q, pred),
        queuedRolls() {
            const out = new Set();
            for (const j of qJobs(q)) if (j.data && typeof j.data.roll === "string") out.add(j.data.roll);
            return out;
        },
        status() {
            const s = queueStatus(q, ctx.now());
            return { ...s, stats: JSON.parse(JSON.stringify(stats)), lastTickRays, lastTickMs };
        },
        tick,
        running: () => interval !== undefined,
    };
    return api;
}

/**
 * main.js: the first install. Puts the queue on ctx.queue and releases a leaving player's job (deferred: the leave
 * before-event is restricted).
 * @param {QueueCtx & Record<string, any>} ctx
 */
export function install(ctx) {
    const engine = createQueueEngine(ctx);
    ctx.queue = engine;
    ctx.on("before.playerLeave", (/** @type {any} */ ev) => {
        const id = ev.player.id;
        ctx.run(() => engine.releasePlayer(id, "left"), "queue leave");
    }, "queue");
}
