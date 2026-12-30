// Film Camera — engine/queue_engine.js: THE work queue (spec §6 Work queue + Slice, §8 develop jobs, §11 budgets, F25;
// v0.2: the instant shutter, docs/v0.2-PLAN.md S). Capture jobs and develop jobs share one queue over core/queue.js:
// at most 16 jobs world-wide, up to 3 captures and one development per player, ONE active job, one
// system.runInterval(step, 1) that exists only while the queue is non-empty, a time budget per tick, a watchdog (400
// ticks without work, 2400 of holding the slot for each of the job's units), and release() as the only way out — exactly once, whatever happens
// (done, error, watchdog, cancel, the player leaving). No @minecraft/server import: everything goes through ctx
// (tests/unit/engine_queue.test.mjs drives a fake ctx).
//
// The order (core/queue.js startNext, once at each tick boundary): CAPTURES BEFORE DEVELOPMENTS — a frame is finished
// about a second after its shutter whatever developments are queued or running. A free slot goes to the oldest
// waiting capture before any development; an ACTIVE development is SET ASIDE as soon as a capture waits and RESUMED
// when none waits: its start() is not called again, its handlers go on from job.data where they stopped, its budget
// and its stats carry on. While it stands aside its progress line stays ('Developing… 40%', posted every tick, the
// number standing still), ctx.queue lists it among the waiting jobs (jobs / jobsOf / jobOf, isBusy, reserved,
// queuedRolls; status().aside names it), the watchdog does not age it, and cancel / leave / releasePlayer release it
// like any waiting job. A development never starts or continues while a capture enqueued before it is unreleased (the
// darkroom counts on those frames being stored first). A development that stood aside 240 ticks in all gets a turn
// of 60 ticks before the next capture, so an endless stream of shots slows it down but never stops it.
//
// The budget per tick, one for both kinds (0.3; developments had 5 / 2.5 ms before), is set every tick by the pacer
// (core/queue.js): 20 ms, backing off to 10 / 5 after a slow tick (> 60 ms between two slices of this interval), 5 ms with
// captureLoad = light (read when the job starts).
//
// The areas only enqueue jobs (ctx.queue.enqueue) with handlers; this module runs them:
//   start(job)    ONCE, when the job first becomes active, before its first step — never again when a development is
//                 resumed after standing aside: O(1) set-up from job.data only (e.g. the capture's createCapture on the
//                 pose, entities, time, weather and biome its shutter already read IN THE SHUTTER TICK, spec §6 step 2 /
//                 §4; the darkroom's plan) — never a heavy read (decode frame records lazily in step). Its time counts
//                 in the job's stats; a start() that alone used the tick's budget gets no slice there.
//   wait(job)     optional: true = nothing to do this tick (pace a retry)
//   step(job)     one SMALL unit of work, returning the rays it cast: a capture pixel with its hops; one development step
//                 (a row of an old frame, a step of a new one's generators) and 0 rays — never a whole frame. Capture
//                 slices read the clock every 16 rays with a 32-ray floor (core/queue.js); a capture's step that casts none
//                 but is heavier than a ray (its film's text) answers { rays: 0, work: 16 }: the clock is read after it.
//                 Develop slices read it after every step with a floor of one step (SLICE_BY_KIND). A
//                 development's steps must leave job.data resumable after ANY step: ticks of other jobs may pass
//                 between two of its slices.
//   done(job)     no work left for step()
//   finish(job)   when done(), in the same tick: the commit — bounded writes only, nothing left to compute. Return
//                 false when the commit must wait: the job is PARKED — it keeps its reservation and its player's lock
//                 but frees the active slot, so the other players' jobs go on; its finish() is retried on the following
//                 ticks (pace it with wait()); anything else releases it
//   progress(job) optional: the actionbar progress content for the job's player (a RawMessage) or null — asked for the
//                 active job every tick it runs, and for a development that stands aside every tick too
//   released(job, reason, error?)  optional: exactly once after the job left the queue, run with ctx.run (never
//                 inside your own step/finish); reason "done" | "error" | "watchdog" | "cancel" | "left"
// enqueue options: units (a development's frames: the watchdog's 2400 ticks are for each of them), perKind (jobs of this kind the player may have, this one included: captures pass 3, the darkroom's
// development 1 — a player's captures and their development do not count against each other, and neither is
// relocked; without it perPlayer, default 1: one job of any kind, and the player stays locked SHUTTER_RELOCK_TICKS
// after a release), keepOnLeave (the job outlives its player's leave: a capture needs nothing of the player after
// the shutter tick; other jobs are released with "left").
// A throw from start/step/done/finish releases the job with "error" (logged). The progress line is cleared at release.
// The watchdog covers active and parked jobs: one that did no step for 400 ticks (held by wait(), a commit that keeps
// waiting) is released, and any job that held the slot for 2400 ticks a unit; a job whose slices keep working is never
// lost for being slow (core/queue.js markWork — a capture at the 5-ms budget may need more than 400 ticks), and a
// development is never lost for standing aside (resumed, it is aged from that tick).

import {
    createQueue, enqueue as qEnqueue, startNext, release as qRelease, jobOf as qJobOf, jobsOf as qJobsOf, jobs as qJobs,
    isPlayerBusy, isEmpty, watchdog, reservedFrames, queueStatus, runSlice, park, parkedJobs, createPacer, pace,
    captureBudgetMs, markWork, asideJobs,
} from "../core/queue.js";

/**
 * @typedef {import("../core/queue.js").Job} Job
 * @typedef {import("../core/queue.js").JobKind} JobKind
 * @typedef {"done" | "error" | "watchdog" | "cancel" | "left"} ReleaseReason
 * @typedef {Object} JobHandlers
 * @property {(job: Job) => void} [start]
 * @property {(job: Job) => boolean} [wait]
 * @property {(job: Job) => import("../core/queue.js").StepAnswer} step
 * @property {(job: Job) => boolean} done
 * @property {(job: Job) => (boolean | void)} [finish]
 * @property {(job: Job) => any} [progress]
 * @property {(job: Job, reason: ReleaseReason, error?: unknown) => void} [released]
 * @typedef {{ jobs: number, ms: number, maxMs: number, rays: number, errors: number }} KindStats
 *   ms: slice time summed over all jobs; maxMs: the longest job (sum of its slices); rays: rays cast
 * @typedef {Object} QueueStatus
 * @property {number} size jobs in the queue, the active and the parked ones included
 * @property {number} waiting jobs waiting for the active slot — a development set aside for captures is one of them
 * @property {number} parked jobs whose commit waits for a retry
 * @property {number} reserved film-store frames reserved by capture jobs
 * @property {{ jobId: string, playerId: string, kind: JobKind, age: number } | null} active age: the ticks it has held
 *   the slot (the ticks a development stood aside left out)
 * @property {{ jobId: string, playerId: string, kind: JobKind, age: number, waited: number } | null} aside the
 *   development set aside for captures, if any (neither active nor simply waiting: it has started) — age: the ticks
 *   it worked before, waited: the ticks it has stood aside this time
 * @property {Record<JobKind, KindStats>} stats since the script started
 * @property {number} lastTickRays rays cast in the last slice
 * @property {number} lastTickMs ms of the last slice
 * @property {number} captureRayMs the budget per tick (ms) of a job that starts now: the pacer's 20 / 10 / 5
 *   while the queue is busy, 20 while it is idle (a new busy period starts the pacer over), 5 with the world setting
 *   captureLoad light
 * @typedef {{ playerId: string, kind: JobKind, reserve?: number, units?: number, data?: any, perKind?: number, perPlayer?: number,
 *   keepOnLeave?: boolean, handlers: JobHandlers }} EnqueueSpec
 *   units: the frames of a development (default 1): the watchdog gives it 2400 ticks of the slot for each;
 *   perKind: jobs of this kind the player may have, this one included (captures 3, the development 1; no relock);
 *   without it perPlayer: jobs of any kind the player may have (default 1, and the 10-tick relock after a release);
 *   keepOnLeave: the job is not released when its player leaves
 * @typedef {Object} QueueApi
 * @property {(spec: EnqueueSpec) => ({ ok: true, job: Job } | { ok: false, reason: "player" | "relock" | "full" })} enqueue
 *   player: this player already has perPlayer jobs, relock: within 10 ticks of its last release (one-job kinds), full:
 *   16 jobs ('Camera busy, try again')
 * @property {(jobId: string) => boolean} cancel release a job (reason "cancel"); false if it was not in the queue
 * @property {(playerId: string, reason?: ReleaseReason) => boolean} releasePlayer every job of the player
 * @property {(playerId: string) => boolean} isBusy a job waiting, set aside, active or parked, or within the relock
 *   after one
 * @property {(playerId: string) => Job | undefined} jobOf the player's first job in the order of jobs()
 * @property {(playerId: string) => Job[]} jobsOf every job of the player (v0.2: up to 3 captures and a development)
 * @property {() => Job[]} jobs the active job first, then the parked ones, then the waiting ones in the order they were
 *   enqueued — a development set aside among them (job.asideTick is set). Captures run before developments, so this
 *   is not the order they run in
 * @property {(pred?: (job: Job) => boolean) => number} reserved film-store frames reserved (stored + reserved + 1 ≤ cap)
 * @property {() => Set<string>} queuedRolls rolls of every job in the queue (job.data.roll): the prune never touches them
 * @property {() => QueueStatus} status /filmcam:status
 * @property {(jobId: string) => number} spent the job's script time so far, in ms: its slices, start() and finish(), the
 *   call it asks from included; 0 for a job that is not in the queue (any more)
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

/** start() and finish() that take longer (ms) are named in the debug log: their work belongs in step(). */
const LONG_CALL_MS = 5;

/**
 * runSlice options per job kind. Captures: the spec §6 numbers (clock every 16 rays, at least 32 rays per tick). A
 * develop step (~0.2–0.5 ms) casts no ray and would count as 1 "ray": with the capture numbers a slice would run at
 * least 32 of them (~10 ms) whatever the budget. So develop slices read the clock after every step and stop at the budget, with one step as the floor (progress).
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
 * @returns {QueueApi & { tick(): void, running(): boolean, leave(playerId: string): boolean }}
 */
export function createQueueEngine(ctx) {
    const q = createQueue();
    /** @type {Map<string, JobHandlers>} */
    const handlers = new Map();
    /**
     * Per job, from enqueue to release (a development keeps its entry while it stands aside): started / finishing, the
     * captureLoad read at its start (load), its time and rays so far, since = the clock when the call that runs now began,
     * keep = keepOnLeave.
     * @type {Map<string, { started: boolean, finishing: boolean, load: string | undefined, ms: number, rays: number, since: number | undefined, keep: boolean }>}
     */
    const run = new Map();
    /** @type {number | undefined} */
    let interval;
    const stats = freshStats(); // in memory only: a restart starts over
    let lastTickRays = 0, lastTickMs = 0;
    // the pacer (v0.2): the length of each tick, measured between two runs of the interval
    let pacer = createPacer();
    /** @type {number | undefined} */
    let lastRunTick;
    let lastRunClock = 0;

    function ensureInterval() {
        if (interval !== undefined) return;
        // a new busy period: no tick measured yet, the pacer starts at 20 ms again
        pacer = createPacer();
        lastRunTick = undefined;
        // F34 (S13): a clearRun does not cancel a run of that interval still due this tick — a stale run of a stopped
        // interval must not tick (or stop) the new one, so each run checks that its own id is the live one. The first
        // run comes +1 tick, after `id` is set.
        const id = ctx.runInterval(() => {
            if (interval === id) tick();
        }, 1, "queue");
        interval = id;
    }

    /**
     * Feed the pacer the length of the tick since the interval's last run (per tick, should a run ever be skipped).
     * @param {number} now
     */
    function measureTick(now) {
        const t = ctx.clock();
        if (lastRunTick !== undefined && now > lastRunTick) pace(pacer, (t - lastRunClock) / (now - lastRunTick));
        lastRunTick = now;
        lastRunClock = t;
    }

    /** The slice budget of a job this tick. @param {{ load: string | undefined }} r */
    const budgetOf = (r) => captureBudgetMs(r.load, pacer.level);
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
     * @param {{ ms: number, since: number | undefined }} r @param {Job} job @param {string} what @param {() => any} fn
     */
    function timed(r, job, what, fn) {
        const t0 = r.since = ctx.clock();
        try {
            return fn();
        } finally {
            const dt = Math.max(0, ctx.clock() - t0);
            r.ms += dt;
            r.since = undefined;
            if (dt > LONG_CALL_MS) ctx.dbg?.(`queue: ${job.kind} ${what}() took ${dt} ms (keep it O(1); work belongs in step)`);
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
        measureTick(now);
        for (const w of watchdog(q, now)) afterRelease(w.job, w.stopInterval, "watchdog");
        retryParked();
        // the tick boundary: a development stands aside for a waiting capture, or gets the slot back (core startNext)
        const job = startNext(q, now);
        postAside();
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
            r.load = safeLoad();
            const ms0 = r.ms;
            try {
                timed(r, job, "start", () => h.start?.(job));
            } catch (e) {
                releaseJob(job.jobId, "error", e);
                return;
            }
            if (r.ms - ms0 >= budgetOf(r)) {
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
            r.since = ctx.clock();
            const s = runSlice({ budgetMs: budgetOf(r), clock: ctx.clock, step: () => h.step(job), done: () => h.done(job), ...SLICE_BY_KIND[job.kind] });
            r.ms += s.ms;
            r.since = undefined;
            r.rays += s.rays;
            lastTickRays = s.rays;
            lastTickMs = s.ms;
            if (s.units > 0) markWork(job, now); // the watchdog ages a job from its last work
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
            park(q, job.jobId); // the commit waits: the next job may run meanwhile
        }
        postProgress(job, h);
    }

    /**
     * The development that stands aside for captures keeps its progress line: the same 'Developing… 40%' every tick (the
     * actionbar drops a progress line nobody posts for 400 ticks, and its player should not read an empty bar meanwhile).
     */
    function postAside() {
        for (const job of asideJobs(q)) {
            const h = handlers.get(job.jobId);
            if (h) postProgress(job, h);
        }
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

    /** @type {QueueApi & { tick(): void, running(): boolean, leave(playerId: string): boolean }} */
    const api = {
        enqueue(spec) {
            if (!spec || typeof spec.handlers?.step !== "function" || typeof spec.handlers?.done !== "function") {
                throw new TypeError("ctx.queue.enqueue: handlers.step and handlers.done are required");
            }
            const r = qEnqueue(q, { playerId: spec.playerId, kind: spec.kind, reserve: spec.reserve, units: spec.units, data: spec.data, perKind: spec.perKind, perPlayer: spec.perPlayer }, ctx.now());
            if (!r.ok) return r;
            handlers.set(r.job.jobId, spec.handlers);
            run.set(r.job.jobId, { started: false, finishing: false, load: undefined, ms: 0, rays: 0, since: undefined, keep: spec.keepOnLeave === true });
            ensureInterval();
            return { ok: true, job: r.job };
        },
        cancel: (jobId) => releaseJob(jobId, "cancel"),
        releasePlayer(playerId, reason = "left") {
            let any = false;
            for (const j of qJobsOf(q, playerId)) if (releaseJob(j.jobId, reason)) any = true;
            return any;
        },
        /** The player left: release the jobs that need them (keepOnLeave jobs go on). @param {string} playerId */
        leave(playerId) {
            let any = false;
            for (const j of qJobsOf(q, playerId)) if (!run.get(j.jobId)?.keep && releaseJob(j.jobId, "left")) any = true;
            return any;
        },
        isBusy: (playerId) => isPlayerBusy(q, playerId, ctx.now()),
        jobOf: (playerId) => qJobOf(q, playerId),
        jobsOf: (playerId) => qJobsOf(q, playerId),
        jobs: () => qJobs(q),
        reserved: (pred) => reservedFrames(q, pred),
        queuedRolls() {
            const out = new Set();
            for (const j of qJobs(q)) if (j.data && typeof j.data.roll === "string") out.add(j.data.roll);
            return out;
        },
        status() {
            const s = queueStatus(q, ctx.now());
            // idle, the pacer still holds the last busy period's level, but the next enqueue starts it over (ensureInterval)
            const level = interval === undefined ? 0 : pacer.level;
            return { ...s, stats: JSON.parse(JSON.stringify(stats)), lastTickRays, lastTickMs, captureRayMs: captureBudgetMs(safeLoad(), level) };
        },
        spent(jobId) {
            const r = run.get(jobId);
            return r === undefined ? 0 : r.ms + (r.since === undefined ? 0 : Math.max(0, ctx.clock() - r.since));
        },
        tick,
        running: () => interval !== undefined,
    };
    return api;
}

/**
 * main.js: the first install. Puts the queue on ctx.queue and releases a leaving player's jobs — all but the
 * keepOnLeave ones (captures) — deferred: the leave before-event is restricted.
 * @param {QueueCtx & Record<string, any>} ctx
 */
export function install(ctx) {
    const engine = createQueueEngine(ctx);
    ctx.queue = engine;
    ctx.on("before.playerLeave", (/** @type {any} */ ev) => {
        const id = ev.player.id;
        ctx.run(() => engine.leave(id), "queue leave");
    }, "queue");
}
