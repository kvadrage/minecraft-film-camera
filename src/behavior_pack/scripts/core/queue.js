// Work queue and the per-tick slice budget — pure (no Minecraft imports, no clock of its own), unit-tested
// in tests/unit/queue.test.mjs. Spec §6 (Work queue, Slice), §8 (develop jobs share it), §11 (budgets); v0.2: the
// instant shutter (docs/v0.2-PLAN.md S).
//
// Queue: FIFO, at most QUEUE_CAP jobs world-wide (the active one included), one active job world-wide — a capture
// queued behind a development waits for it (measured, emulated BDS: a frame shot during a 148-tick development was
// stored 147–200 ticks after its shutter). A job asks how many jobs its player may have (perPlayer): one by default,
// and then the player also stays locked for SHUTTER_RELOCK_TICKS after a release (no job of the game asks for that any
// more); a capture asks for PLAYER_CAPTURES_MAX (v0.2: up to 3 frames of one player expose in the background, no
// relock — the press router's debounce and shot gap guard the shutter); a darkroom development asks for
// PLAYER_CAPTURES_MAX + 1 (it queues behind the player's own captures; the darkroom itself keeps it to one develop job
// per player, engine/darkroom_flow.js). So a player has at most 4 jobs, and with a develop job of theirs in the queue
// at most 2 captures. release(jobId) is the only way out — on completion, on any error, on a cancel, when the player
// leaves, and from the watchdog — and it releases exactly once. The engine owns the system.runInterval: enqueue() says when to start it (the queue was
// empty), release() says when to clear it (the queue is empty now). A capture job reserves one film-store frame until
// it is released (§6 step 4, §7).
// Parked jobs: a job whose work is done but whose commit must wait is park()ed: it keeps its reservation, its player's
// lock and its place in the cap, but no longer holds the one active slot, so other players' captures and developments
// go on meanwhile. The engine retries its commit and releases it like any job; the watchdog ages it like an active
// one.
// The watchdog (v0.2): an active or parked job is released when it did NO WORK for JOB_WATCHDOG_TICKS (the engine marks
// every tick whose slice did a step: markWork), and JOB_MAX_TICKS after its activation whatever it does. v0.1 aged a
// job from its activation alone; a 160×120 capture at the 5-ms budget (captureLoad light, or the pacer backed off on
// a slow host — exactly where it matters) and a 12-frame development at 2.5 ms need more than 400 ticks of steady
// work, and every one of them would have been lost.
//
// Slice: each tick the step works on the active job until the time budget is spent, reading the injected clock every
// CLOCK_CHECK_EVERY rays and never stopping before MIN_RAYS_PER_TICK rays (F25; runJob is not used). The budget:
// develop jobs RAY_MS_BY_LOAD (5 ms, 2.5 ms with the world setting captureLoad = light); capture jobs (v0.2, the
// capture spike: 5-ms slices waste 25–40 % of a photo's script time on per-slice costs, 20 ms keeps 20 TPS) start at
// CAPTURE_RAY_MS[0] = 20 ms and back off to 10, then 5 after a slow tick (the pacer: a tick longer than SLOW_TICK_MS),
// stepping back up after RECOVER_TICKS fast ticks; captureLoad light = CAPTURE_RAY_MS_LIGHT (5). A capture is never
// done in one tick (it would freeze every player for 0.13–0.73 s).

/** Jobs world-wide, the active one included (v0.2: 16 — up to PLAYER_CAPTURES_MAX captures per player; was 8). */
export const QUEUE_CAP = 16;
/** Capture jobs one player may have queued (v0.2 instant shutter): the next shutter answers 'Camera busy'. */
export const PLAYER_CAPTURES_MAX = 3;
/** An active or parked job that did no work for this long is released by the watchdog and its frame reported lost (20 s). */
export const JOB_WATCHDOG_TICKS = 400;
/**
 * Whatever it does, an active or parked job is released this long after its activation (2 min): nothing holds the one
 * active slot for ever. Far above any real job: a 160×120 capture at the 32-ray floor needs about 700 ticks.
 */
export const JOB_MAX_TICKS = 2400;
/**
 * A one-job-per-player job (perPlayer 1) is refused until the player's last job was released + this; isPlayerBusy
 * (ctx.queue.isBusy: the camera menu's eject) reads the same lock. Captures and developments are never relocked.
 */
export const SHUTTER_RELOCK_TICKS = 10;
export const MIN_RAYS_PER_TICK = 32;
/** The clock is read once per this many rays. */
export const CLOCK_CHECK_EVERY = 16;
/** RAY_MS per tick by the captureLoad setting (develop jobs). */
export const RAY_MS_BY_LOAD = Object.freeze({ normal: 5, light: 2.5 });
/** A capture job's RAY_MS by pacer level: 20 ms while the server keeps up, 10, then 5 after slow ticks (v0.2). */
export const CAPTURE_RAY_MS = Object.freeze([20, 10, 5]);
/** A capture job's RAY_MS with the world setting captureLoad = light (v0.2). */
export const CAPTURE_RAY_MS_LIGHT = 5;
/** A tick longer than this (ms, between two slices; 50 at 20 TPS) is slow: the capture budget backs off one level. */
export const SLOW_TICK_MS = 60;
/** Fast ticks in a row before the capture budget steps back up one level. */
export const RECOVER_TICKS = 20;

/**
 * @typedef {"capture" | "develop"} JobKind
 * @typedef {{
 *   jobId: string,
 *   playerId: string,
 *   kind: JobKind,
 *   reserve: number,
 *   enqueuedTick: number,
 *   startedTick: number | undefined,
 *   workedTick: number | undefined,
 *   data: any,
 * }} Job
 *   reserve: film-store frames this job holds until released (1 for a capture that will store a frame).
 *   workedTick: the last tick a slice of the job did work (markWork; undefined before its first step).
 *   data: the engine's payload (camId, roll, pose, results …), never read here.
 * @typedef {{ active: Job | null, pending: Job[], parked: Job[], seq: number, relock: Map<string, number> }} WorkQueue
 *   parked: jobs whose commit waits for a retry (see park()), oldest first.
 *   relock: playerId → the first tick the shutter is free again after a release.
 */

/** @returns {WorkQueue} */
export function createQueue() {
    return { active: null, pending: [], parked: [], seq: 0, relock: new Map() };
}

/** All jobs: the active one first, then the parked ones, then the waiting ones in FIFO order. @param {WorkQueue} q @returns {Job[]} */
export function jobs(q) {
    return [...(q.active ? [q.active] : []), ...q.parked, ...q.pending];
}

/** @param {WorkQueue} q */
export function size(q) {
    return q.pending.length + q.parked.length + (q.active ? 1 : 0);
}

/** @param {WorkQueue} q */
export function isEmpty(q) {
    return size(q) === 0;
}

/**
 * The first job of a player (active, parked, then queued), if any.
 * @param {WorkQueue} q
 * @param {string} playerId
 * @returns {Job | undefined}
 */
export function jobOf(q, playerId) {
    return jobs(q).find((j) => j.playerId === playerId);
}

/**
 * Every job of a player, in the order of jobs() (v0.2: up to PLAYER_CAPTURES_MAX captures at once).
 * @param {WorkQueue} q
 * @param {string} playerId
 * @returns {Job[]}
 */
export function jobsOf(q, playerId) {
    return jobs(q).filter((j) => j.playerId === playerId);
}

/**
 * The first job matching a predicate (e.g. the prune's 'never a roll with a queued job').
 * @param {WorkQueue} q
 * @param {(job: Job) => boolean} pred
 */
export function findJob(q, pred) {
    return jobs(q).find(pred);
}

/**
 * true while the player has a job, or within SHUTTER_RELOCK_TICKS after it was released.
 * @param {WorkQueue} q
 * @param {string} playerId
 * @param {number} now
 */
export function isPlayerBusy(q, playerId, now) {
    if (jobOf(q, playerId)) return true;
    const until = q.relock.get(playerId);
    if (until === undefined) return false;
    if (now >= until || now < until - SHUTTER_RELOCK_TICKS) {
        q.relock.delete(playerId); // expired (or the clock went back)
        return false;
    }
    return true;
}

/**
 * How many jobs a player may have with this one (perPlayer: a whole number ≥ 1, anything else 1).
 * @param {unknown} perPlayer
 */
export function perPlayerLimit(perPlayer) {
    return typeof perPlayer === "number" && Number.isInteger(perPlayer) && perPlayer > 1 ? perPlayer : 1;
}

/**
 * Add a job at the end of the queue.
 * @param {WorkQueue} q
 * @param {{ playerId: string, kind: JobKind, reserve?: number, data?: any, perPlayer?: number }} spec
 *   perPlayer: how many jobs the player may have, this one included (default 1: one job per player, and the
 *   SHUTTER_RELOCK_TICKS lock after a release; v0.2 captures pass PLAYER_CAPTURES_MAX, the darkroom's development
 *   PLAYER_CAPTURES_MAX + 1 — neither is relocked).
 * @param {number} now
 * @returns {{ ok: true, job: Job, startInterval: boolean } | { ok: false, reason: "player" | "relock" | "full" }}
 *   player: this player already has perPlayer jobs ('Camera busy, try again'); relock: a one-job-per-player job
 *   whose player's last job was released less than SHUTTER_RELOCK_TICKS ago; full: QUEUE_CAP jobs ('Camera busy, try
 *   again', nothing used).
 */
export function enqueue(q, spec, now) {
    const limit = perPlayerLimit(spec.perPlayer);
    const mine = jobsOf(q, spec.playerId).length;
    if (mine >= limit) return { ok: false, reason: "player" };
    if (limit === 1 && isPlayerBusy(q, spec.playerId, now)) return { ok: false, reason: "relock" };
    if (size(q) >= QUEUE_CAP) return { ok: false, reason: "full" };
    const wasEmpty = isEmpty(q);
    q.seq += 1;
    const reserve = Number.isFinite(spec.reserve) && /** @type {number} */ (spec.reserve) > 0 ? Math.floor(/** @type {number} */ (spec.reserve)) : 0;
    /** @type {Job} */
    const job = { jobId: `j${q.seq}`, playerId: spec.playerId, kind: spec.kind, reserve, enqueuedTick: now, startedTick: undefined, workedTick: undefined, data: spec.data };
    q.pending.push(job);
    return { ok: true, job, startInterval: wasEmpty };
}

/**
 * The active job, activating the head of the queue if none is active (its startedTick = now).
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {Job | null}
 */
export function startNext(q, now) {
    if (!q.active && q.pending.length) {
        q.active = /** @type {Job} */ (q.pending.shift());
        q.active.startedTick = now;
    }
    return q.active;
}

/**
 * Park the active job: its work is done and its commit waits for a later retry (§6: the camera on the cursor). It
 * keeps its reservation, its player's lock (jobOf / isPlayerBusy) and its place in the cap, and frees the active slot.
 * @param {WorkQueue} q
 * @param {string} jobId
 * @returns {boolean} false if that job is not the active one
 */
export function park(q, jobId) {
    if (!q.active || q.active.jobId !== jobId) return false;
    q.parked.push(q.active);
    q.active = null;
    return true;
}

/** The parked jobs, oldest first (a copy). @param {WorkQueue} q @returns {Job[]} */
export function parkedJobs(q) {
    return [...q.parked];
}

/**
 * Release a job (active, parked or queued). Exactly once: a second call for the same id releases nothing.
 * @param {WorkQueue} q
 * @param {string} jobId
 * @param {number} now
 * @returns {{ job: Job | null, wasActive: boolean, stopInterval: boolean }}
 *   stopInterval: the queue is empty now (only reported by the call that released something).
 */
export function release(q, jobId, now) {
    let job = null, wasActive = false;
    if (q.active && q.active.jobId === jobId) {
        job = q.active;
        q.active = null;
        wasActive = true;
    } else {
        const i = q.pending.findIndex((j) => j.jobId === jobId);
        if (i >= 0) job = q.pending.splice(i, 1)[0];
        else {
            const k = q.parked.findIndex((j) => j.jobId === jobId);
            if (k >= 0) job = q.parked.splice(k, 1)[0];
        }
    }
    if (!job) return { job: null, wasActive: false, stopInterval: false };
    q.relock.set(job.playerId, now + SHUTTER_RELOCK_TICKS);
    return { job, wasActive, stopInterval: isEmpty(q) };
}

/**
 * Release every job of a player (who left), active, parked or queued.
 * @param {WorkQueue} q
 * @param {string} playerId
 * @param {number} now
 * @returns {{ released: Job[], stopInterval: boolean }} stopInterval: the queue is empty now
 */
export function releasePlayer(q, playerId, now) {
    /** @type {Job[]} */
    const released = [];
    for (const j of jobsOf(q, playerId)) {
        const r = release(q, j.jobId, now);
        if (r.job) released.push(r.job);
    }
    return { released, stopInterval: released.length > 0 && isEmpty(q) };
}

/**
 * Age of a job in ticks: since it became active, or since it was queued while waiting.
 * @param {Job} job
 * @param {number} now
 */
export function jobAge(job, now) {
    return now - (job.startedTick ?? job.enqueuedTick);
}

/**
 * A slice of the job did work in this tick (the engine calls it after every slice that did a step): the watchdog ages
 * a job from its last work.
 * @param {Job} job
 * @param {number} now
 */
export function markWork(job, now) {
    job.workedTick = now;
}

/**
 * The watchdog: an active or parked job that did no work for more than JOB_WATCHDOG_TICKS — since its last marked work
 * (markWork), or since its activation when it never worked — is released (the engine reports its frame lost); so is a
 * job more than JOB_MAX_TICKS past its activation, whatever it does. A job that keeps working is not stuck: a long
 * capture or development on a slow host is never lost for being slow. Waiting jobs are not aged: with QUEUE_CAP jobs
 * of a few seconds each a job may legitimately wait longer.
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {{ job: Job, stopInterval: boolean }[]} the released jobs
 */
export function watchdog(q, now) {
    const out = [];
    const old = (/** @type {Job | null} */ j) => {
        if (!j || j.startedTick === undefined) return false;
        const alive = j.workedTick !== undefined && j.workedTick > j.startedTick ? j.workedTick : j.startedTick;
        return now - alive > JOB_WATCHDOG_TICKS || now - j.startedTick > JOB_MAX_TICKS;
    };
    for (const j of [q.active, ...q.parked]) {
        if (!old(j)) continue;
        const r = release(q, /** @type {Job} */ (j).jobId, now);
        if (r.job) out.push({ job: r.job, stopInterval: r.stopInterval });
    }
    return out;
}

/**
 * Film-store frames reserved by queued and active jobs (stored + reserved + 1 ≤ FILM_STORE_MAX at the shutter).
 * @param {WorkQueue} q
 * @param {(job: Job) => boolean} [pred] only these jobs (e.g. one photographer's share)
 */
export function reservedFrames(q, pred) {
    let n = 0;
    for (const j of jobs(q)) if (!pred || pred(j)) n += j.reserve;
    return n;
}

/**
 * The queue for /filmcam:status.
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {{ size: number, waiting: number, parked: number, reserved: number, active: { jobId: string, playerId: string, kind: JobKind, age: number } | null }}
 *   parked: jobs whose commit waits for a retry (they count in size and reserved)
 */
export function queueStatus(q, now) {
    const a = q.active;
    return {
        size: size(q),
        waiting: q.pending.length,
        parked: q.parked.length,
        reserved: reservedFrames(q),
        active: a ? { jobId: a.jobId, playerId: a.playerId, kind: a.kind, age: jobAge(a, now) } : null,
    };
}

// ── Slice budget ───────────────────────────────────────────────────────────────

/**
 * RAY_MS of a develop job for a captureLoad value (unknown values → normal).
 * @param {string | undefined} load
 */
export function rayBudgetMs(load) {
    return load === "light" ? RAY_MS_BY_LOAD.light : RAY_MS_BY_LOAD.normal;
}

/**
 * The capture pacer (v0.2): its level indexes CAPTURE_RAY_MS (0 = 20 ms); fast counts the fast ticks since the last
 * change.
 * @typedef {{ level: number, fast: number }} Pacer
 */

/** @returns {Pacer} */
export function createPacer() {
    return { level: 0, fast: 0 };
}

/**
 * One tick of the pacer: a tick longer than SLOW_TICK_MS drops the capture budget one level (20 → 10 → 5 ms), at once;
 * RECOVER_TICKS fast ticks in a row raise it one level. An unknown tick length (undefined, NaN: the first slice of a
 * busy period, a clock that went back) changes nothing.
 * @param {Pacer} p
 * @param {number | undefined} tickMs the length of the last tick (ms)
 * @returns {number} the level
 */
export function pace(p, tickMs) {
    if (typeof tickMs !== "number" || !Number.isFinite(tickMs) || tickMs < 0) return p.level;
    if (tickMs > SLOW_TICK_MS) {
        p.level = Math.min(p.level + 1, CAPTURE_RAY_MS.length - 1);
        p.fast = 0;
    } else if (p.level > 0 && ++p.fast >= RECOVER_TICKS) {
        p.level -= 1;
        p.fast = 0;
    }
    return p.level;
}

/**
 * RAY_MS of a capture job: captureLoad light → CAPTURE_RAY_MS_LIGHT; otherwise the pacer's level (a bad level → the
 * most careful one).
 * @param {string | undefined} load
 * @param {number} level
 */
export function captureBudgetMs(load, level) {
    if (load === "light") return CAPTURE_RAY_MS_LIGHT;
    const i = Number.isInteger(level) && level >= 0 && level < CAPTURE_RAY_MS.length ? level : CAPTURE_RAY_MS.length - 1;
    return CAPTURE_RAY_MS[i];
}

/**
 * How many rays fit into one tick's budget at a measured cost per ray, never fewer than minRays.
 * A missing or invalid cost or budget gives minRays (conservative).
 * F24/F25 example: 5 ms at 0.0195 ms per ray → 256 rays per tick.
 * @param {number} budgetMs
 * @param {number} msPerRay
 * @param {number} [minRays]
 */
export function raysPerTick(budgetMs, msPerRay, minRays = MIN_RAYS_PER_TICK) {
    if (!(msPerRay > 0) || !Number.isFinite(msPerRay) || !(budgetMs > 0) || !Number.isFinite(budgetMs)) return minRays;
    return Math.max(minRays, Math.floor(budgetMs / msPerRay + 1e-9));
}

/**
 * Ticks a job of totalRays needs at that budget and cost (at least 1 for any work).
 * @param {number} totalRays
 * @param {number} budgetMs
 * @param {number} msPerRay
 * @param {number} [minRays]
 */
export function ticksForJob(totalRays, budgetMs, msPerRay, minRays = MIN_RAYS_PER_TICK) {
    if (!(totalRays > 0)) return 0;
    return Math.ceil(totalRays / raysPerTick(budgetMs, msPerRay, minRays));
}

/**
 * Run one tick's slice of the active job.
 * step() does one unit of work (a pixel with its hops, a development row …) and returns the rays it cast; a
 * unit that cast none still counts as 1 for the clock cadence and the floor, so a run of ray-less units can't
 * spin past the budget. The loop ends when done() says the job has no work left, or — once at least minRays
 * have been counted — when a clock read (every checkEvery counted rays) shows the budget spent.
 * A missing, non-finite or non-positive budgetMs falls back to RAY_MS_BY_LOAD.normal (a bad budget must never let one
 * slice run a whole job in one tick, F25); a missing or invalid minRays falls back to MIN_RAYS_PER_TICK.
 * A throw from step() or done() ends the slice with `error` set (the engine then releases the job: release()
 * is the only way out, and the interval keeps running for the next job).
 * @param {{
 *   budgetMs: number,
 *   clock: () => number,
 *   step: () => number,
 *   done: () => boolean,
 *   minRays?: number,
 *   checkEvery?: number,
 * }} o
 * @returns {{ rays: number, work: number, units: number, ms: number, done: boolean, error?: unknown }}
 *   rays: rays step() reported; work: the counted rays (≥ units); ms: elapsed by the clock at the end.
 */
export function runSlice(o) {
    const budget = typeof o.budgetMs === "number" && Number.isFinite(o.budgetMs) && o.budgetMs > 0 ? o.budgetMs : RAY_MS_BY_LOAD.normal;
    const minRays = typeof o.minRays === "number" && Number.isFinite(o.minRays) && o.minRays >= 0 ? o.minRays : MIN_RAYS_PER_TICK;
    const checkEvery = Math.max(1, o.checkEvery ?? CLOCK_CHECK_EVERY);
    const t0 = o.clock();
    let rays = 0, work = 0, units = 0, sinceCheck = 0;
    let finished = false;
    try {
        finished = o.done();
        while (!finished) {
            const r = o.step();
            const cast = Number.isFinite(r) && r > 0 ? r : 0;
            rays += cast;
            work += Math.max(1, cast);
            sinceCheck += Math.max(1, cast);
            units += 1;
            finished = o.done();
            if (finished) break;
            if (sinceCheck >= checkEvery) {
                sinceCheck = 0;
                if (work >= minRays && o.clock() - t0 >= budget) break;
            }
        }
    } catch (e) {
        return { rays, work, units, ms: Math.max(0, o.clock() - t0), done: false, error: e };
    }
    return { rays, work, units, ms: Math.max(0, o.clock() - t0), done: finished };
}
