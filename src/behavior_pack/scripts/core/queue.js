// Work queue and the per-tick slice budget — pure (no Minecraft imports, no clock of its own), unit-tested in
// tests/unit/queue.test.mjs. Spec §6 (Work queue, Slice), §8 (develop jobs share it), §11 (budgets); v0.2: the
// instant shutter (docs/v0.2-PLAN.md S).
//
// Queue: at most QUEUE_CAP jobs world-wide (the active one included), ONE active job world-wide. v0.2, the owner's
// wish 3 (a camera that shoots at once): CAPTURES BEFORE DEVELOPMENTS (startNext, called once a tick) —
//   (a) when the active slot is free, the oldest waiting capture is taken before any waiting development;
//   (b) an ACTIVE development is SET ASIDE at a tick boundary as soon as a capture waits, and RESUMED when none waits —
//       never started again: the engine runs its start() once, its progress and partial results stay in job.data. A
//       capture is never set aside.
// Captures among themselves and developments among themselves stay FIFO. (v0.2.0 as first merged was strictly FIFO:
// behind a development of nine frames a frame was stored 147–245 ticks after its shutter — measured, emulated BDS —
// and, by its rule of three jobs per player, the other player read 'Camera busy' after three shots until the
// development ended.)
// THE INVARIANT: a development never starts or continues while a capture enqueued BEFORE it is unreleased — waiting,
// active or parked. The darkroom plans and charges frames that are still being exposed and counts on them being
// stored first (engine/darkroom_flow.js, core/darkroom.js planDarkroom isPending); (a) + (b) give that, and a parked
// capture holds back the developments enqueued after it too (nextUp).
// No starving: a development that stood aside for captures DEVELOP_PATIENCE_TICKS in all since its last good stretch
// of work gets the slot for a turn of DEVELOP_TURN_TICKS before the next capture enqueued AFTER it (never before one
// enqueued before it), so two players shooting roll after roll delay a development but never stop it, and a frame
// waits at most one turn longer.
// A set-aside development is a WAITING job again (q.pending, at its place in the order of enqueueing) that has
// started: startedTick is set and asideTick says since when it stands aside. jobs() / jobsOf() / jobOf() list it,
// isPlayerBusy() and the reservations count it, release() takes it out like any waiting job.
// Per player: a job asks how many jobs OF ITS KIND its player may have (perKind) — a capture PLAYER_CAPTURES_MAX (3
// frames of one player expose in the background; the press router's debounce and shot gap guard the shutter), a
// darkroom development PLAYER_DEVELOPS_MAX (1). So a player has at most 4 jobs: 3 captures whether a development of
// theirs is queued or not, and one development. Neither kind is relocked. A job that asks for nothing is a
// one-job-per-player job (no job of the game is one any more): refused while the player has any job and for
// SHUTTER_RELOCK_TICKS after a release; perPlayer > 1 caps ALL jobs of the player instead (the first v0.2 rule, kept
// for callers that still pass it). release(jobId) is the only way out — on completion, on any error, on a cancel,
// when the player leaves, and from the watchdog — and it releases exactly once. The engine owns the
// system.runInterval: enqueue() says when to start it (the queue was empty), release() says when to clear it (the
// queue is empty now). A capture job reserves one film-store frame until it is released (§6 step 4, §7).
// Parked jobs: a job whose work is done but whose commit must wait is park()ed: it keeps its reservation, its player's
// lock and its place in the cap, but no longer holds the one active slot, so other players' captures go on meanwhile
// (and the developments enqueued before it; one enqueued after a parked CAPTURE waits for it — the invariant). The
// engine retries its commit and releases it like any job; the watchdog ages it like an active one. No job of the game
// parks (a capture's commit needs neither the camera nor the player since v0.2).
// The watchdog (v0.2): an active or parked job is released when it did NO WORK for JOB_WATCHDOG_TICKS (the engine marks
// every tick whose slice did a step: markWork), and after JOB_MAX_TICKS of holding the slot whatever it does. v0.1 aged
// a job from its activation alone; a 160×120 capture at the 5-ms budget (captureLoad light, or the pacer backed off on
// a slow host — exactly where it matters) and a development of many frames need more than 400 ticks of steady
// work, and every one of them would have been lost. JOB_MAX_TICKS is per FRAME (0.3): a job says how many units it has
// (`units`: the frames of a development; 1 when it does not say). A development that stands aside is not aged at all — like every
// waiting job, it holds nothing: the ticks it stands aside count neither as 'no work' (resumed, it is aged from that
// tick) nor towards JOB_MAX_TICKS. What bounds its wait: every capture ahead of it is itself under the watchdog, and
// the turn above.
//
// Slice: each tick the step works on the active job until the time budget is spent, reading the injected clock every
// CLOCK_CHECK_EVERY rays and never stopping before MIN_RAYS_PER_TICK rays (F25; runJob is not used). A step that casts
// no ray but is heavier than one says how much it weighs: { rays: 0, work: 16 } (a step of a film's text), and the clock is
// read after it. The budget, one for both kinds (v0.2 for captures — the capture spike: 5-ms slices waste 25–40 % of a
// photo's script time on per-slice costs, 20 ms keeps 20 TPS —, 0.3 for developments too: at 5 ms one new picture took
// 9–12 s): CAPTURE_RAY_MS[0] = 20 ms, backing off to 10, then 5 after a slow tick (the pacer: a tick longer than
// SLOW_TICK_MS), stepping back up after RECOVER_TICKS fast ticks; captureLoad light = CAPTURE_RAY_MS_LIGHT (5). Neither a
// capture nor a development is ever done in one tick (it would freeze every player for up to a second and more).

/** Jobs world-wide, the active one included (v0.2: 16 — up to PLAYER_CAPTURES_MAX captures per player; was 8). */
export const QUEUE_CAP = 16;
/** Capture jobs one player may have queued (v0.2 instant shutter): the next shutter answers 'Camera busy'. */
export const PLAYER_CAPTURES_MAX = 3;
/** Develop jobs one player may have queued (the darkroom hides its [Develop] button while one is there). */
export const PLAYER_DEVELOPS_MAX = 1;
/**
 * A development that stood aside for captures this many ticks in all (12 s) since its last stretch of DEVELOP_TURN_TICKS
 * of work is starving: it takes the slot for a turn before the next capture enqueued after it. Twelve seconds: two
 * players' bursts of three frames each (six captures of about 35 ticks, 0.3's) pass without a turn in their middle — with
 * 120 one fell between them and the last frame was stored 205 ticks after its shutter instead of 185. (0.2.1: 120, for
 * captures of 20 ticks and a frame developed in a few.) A model over this module, tests/unit/queue.test.mjs 'the model';
 * not measured in the game.
 */
export const DEVELOP_PATIENCE_TICKS = 240;
/**
 * The turn of a starving development (3 s): this long no waiting capture sets it aside, so a frame shot then can be
 * finished up to three seconds later than usual. In the same model (a capture 35 ticks, a frame's development 50, one
 * player shooting without a pause) a frame is ready after about 15 s and a film of twelve after about 153 s; with 0.2.1's
 * 120 and 20 it was 24 and 240 s.
 */
export const DEVELOP_TURN_TICKS = 60;
/** An active or parked job that did no work for this long is released by the watchdog and its frame reported lost (20 s). */
export const JOB_WATCHDOG_TICKS = 400;
/**
 * Whatever it does, a job is released after holding the active slot (or being parked) this long PER UNIT (2 min): nothing
 * holds the one active slot for ever. A capture is one unit, a development as many as it has frames (Job.units): a frame
 * is about a second of script and more on a slow host, 200–450 ticks at the 5-ms budget, so twelve would not fit in one
 * job's 2400. The ticks a development stands aside for captures do not count.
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
/**
 * A slice outside the pacer, by the captureLoad setting: 0.2.1's budget of the developments. No job of the queue takes it
 * since 0.3 (captureBudgetMs); `normal` is what a slice falls back to when its budget is no number.
 */
export const RAY_MS_BY_LOAD = Object.freeze({ normal: 5, light: 2.5 });
/** A job's RAY_MS by pacer level: 20 ms while the server keeps up, 10, then 5 after slow ticks (captures v0.2, developments 0.3). */
export const CAPTURE_RAY_MS = Object.freeze([20, 10, 5]);
/** A job's RAY_MS with the world setting captureLoad = light. */
export const CAPTURE_RAY_MS_LIGHT = 5;
/** A tick longer than this (ms, between two slices; 50 at 20 TPS) is slow: the budget backs off one level. */
export const SLOW_TICK_MS = 60;
/** Fast ticks in a row before the budget steps back up one level. */
export const RECOVER_TICKS = 20;

/**
 * @typedef {"capture" | "develop"} JobKind
 * @typedef {{
 *   jobId: string,
 *   seq: number,
 *   playerId: string,
 *   kind: JobKind,
 *   reserve: number,
 *   units: number,
 *   enqueuedTick: number,
 *   startedTick: number | undefined,
 *   workedTick: number | undefined,
 *   asideTick: number | undefined,
 *   asideTicks: number,
 *   resumedTick: number | undefined,
 *   waitedTicks: number,
 *   turnUntil: number | undefined,
 *   data: any,
 * }} Job
 *   seq: the order of enqueueing (jobId is "j" + seq).
 *   reserve: film-store frames this job holds until released (1 for a capture that will store a frame).
 *   units: how many times JOB_MAX_TICKS the job may hold the slot (the frames of a development; else 1).
 *   startedTick: the tick it first got the active slot (undefined: never yet). It stays when a development is set
 *   aside: a waiting job WITH a startedTick has started, and the engine never calls its start() again.
 *   workedTick: the last tick a slice of the job did work (markWork; undefined before its first step).
 *   asideTick: a development set aside for captures — since this tick (undefined: not set aside). asideTicks: the
 *   ticks it stood aside before, in all (the watchdog and jobAge leave them out). resumedTick: the tick it last got
 *   the slot back. waitedTicks: the ticks a development waited since its last turn or good stretch of work (see
 *   DEVELOP_PATIENCE_TICKS). turnUntil: a starving development's turn — no capture sets it aside before this tick.
 *   data: the engine's payload (camId, roll, pose, results …), never read here.
 * @typedef {{ active: Job | null, pending: Job[], parked: Job[], seq: number, relock: Map<string, number> }} WorkQueue
 *   pending: the waiting jobs in the order they were enqueued — a development set aside among them, at its place.
 *   parked: jobs whose commit waits for a retry (see park()), oldest first.
 *   relock: playerId → the first tick the shutter is free again after a release.
 */

/** @returns {WorkQueue} */
export function createQueue() {
    return { active: null, pending: [], parked: [], seq: 0, relock: new Map() };
}

/**
 * All jobs: the active one first, then the parked ones, then the waiting ones in the order they were enqueued (a
 * development set aside for captures among them). Not the order they will run in: captures go first (nextUp).
 * @param {WorkQueue} q @returns {Job[]}
 */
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
 * The first job of a player (active, parked, then waiting — a development set aside is a waiting job), if any.
 * @param {WorkQueue} q
 * @param {string} playerId
 * @returns {Job | undefined}
 */
export function jobOf(q, playerId) {
    return jobs(q).find((j) => j.playerId === playerId);
}

/**
 * Every job of a player, in the order of jobs() (v0.2: up to PLAYER_CAPTURES_MAX captures and a development — set
 * aside or not).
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
 * true while the player has a job (waiting, set aside, active or parked), or within SHUTTER_RELOCK_TICKS after one was
 * released.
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
 * How many jobs of its kind a player may have with this one (perKind: a whole number ≥ 1), or 0 when the job does not
 * ask per kind (anything else).
 * @param {unknown} perKind
 */
export function perKindLimit(perKind) {
    return typeof perKind === "number" && Number.isInteger(perKind) && perKind >= 1 ? perKind : 0;
}

/**
 * Add a job at the end of the queue.
 * @param {WorkQueue} q
 * @param {{ playerId: string, kind: JobKind, reserve?: number, units?: number, data?: any, perKind?: number, perPlayer?: number }} spec
 *   units: the frames of a development (a whole number ≥ 1, anything else 1): JOB_MAX_TICKS is for each of them.
 *   perKind: how many jobs OF THIS KIND the player may have, this one included — captures pass PLAYER_CAPTURES_MAX, the
 *   darkroom's development PLAYER_DEVELOPS_MAX; the player's jobs of the other kind do not count (three captures fit
 *   beside a development of theirs) and there is no relock.
 *   Without perKind — perPlayer: how many jobs of ANY kind the player may have, this one included (default 1: one job
 *   per player, and the SHUTTER_RELOCK_TICKS lock after a release).
 * @param {number} now
 * @returns {{ ok: true, job: Job, startInterval: boolean } | { ok: false, reason: "player" | "relock" | "full" }}
 *   player: this player already has that many jobs ('Camera busy, try again'); relock: a one-job-per-player job
 *   whose player's last job was released less than SHUTTER_RELOCK_TICKS ago; full: QUEUE_CAP jobs ('Camera busy, try
 *   again', nothing used).
 */
export function enqueue(q, spec, now) {
    const mine = jobsOf(q, spec.playerId);
    const ofKind = perKindLimit(spec.perKind);
    if (ofKind > 0) {
        if (mine.filter((j) => j.kind === spec.kind).length >= ofKind) return { ok: false, reason: "player" };
    } else {
        const limit = perPlayerLimit(spec.perPlayer);
        if (mine.length >= limit) return { ok: false, reason: "player" };
        if (limit === 1 && isPlayerBusy(q, spec.playerId, now)) return { ok: false, reason: "relock" };
    }
    if (size(q) >= QUEUE_CAP) return { ok: false, reason: "full" };
    const wasEmpty = isEmpty(q);
    q.seq += 1;
    const reserve = Number.isFinite(spec.reserve) && /** @type {number} */ (spec.reserve) > 0 ? Math.floor(/** @type {number} */ (spec.reserve)) : 0;
    const units = Number.isFinite(spec.units) ? Math.max(1, Math.floor(/** @type {number} */ (spec.units))) : 1;
    /** @type {Job} */
    const job = {
        jobId: `j${q.seq}`, seq: q.seq, playerId: spec.playerId, kind: spec.kind, reserve, units, enqueuedTick: now, startedTick: undefined, workedTick: undefined,
        asideTick: undefined, asideTicks: 0, resumedTick: undefined, waitedTicks: 0, turnUntil: undefined, data: spec.data,
    };
    q.pending.push(job); // q.seq only grows: pending stays in the order of enqueueing
    return { ok: true, job, startInterval: wasEmpty };
}

/** A capture: taken before developments, never set aside. @param {Job} job */
const isCapture = (job) => job.kind === "capture";

/**
 * A development set aside for captures: it has started (its start() ran, its partial results are in job.data) and
 * waits to be resumed.
 * @param {Job} job
 */
export function isAside(job) {
    return job.asideTick !== undefined;
}

/** The developments set aside for captures (at most one: developments are FIFO among themselves). @param {WorkQueue} q @returns {Job[]} */
export function asideJobs(q) {
    return q.pending.filter(isAside);
}

/**
 * The ticks a waiting development has waited since its last turn or good stretch of work: what it had on its account
 * plus this wait (since it was set aside, or since it was enqueued when it never started).
 * @param {Job} job a waiting job
 * @param {number} now
 */
function waited(job, now) {
    return job.waitedTicks + Math.max(0, now - (job.asideTick ?? job.enqueuedTick));
}

/**
 * The waiting job that gets a free active slot now, or null (nothing waits, or only developments that an earlier
 * parked capture holds back). It does not change the queue.
 *   · the oldest waiting capture before any development (rule a) —
 *   · unless the oldest waiting development is starving (waited DEVELOP_PATIENCE_TICKS) and every waiting capture was
 *     enqueued after it: then it takes its turn;
 *   · a development only when no capture enqueued before it is unreleased (the invariant): a waiting one goes first, a
 *     parked one holds the development back. Developments are FIFO among themselves, so only the oldest is looked at.
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {Job | null}
 */
export function nextUp(q, now) {
    /** @type {Job | undefined} */
    let cap;
    /** @type {Job | undefined} */
    let dev;
    for (const j of q.pending) {
        if (isCapture(j)) cap = cap ?? j;
        else dev = dev ?? j;
        if (cap && dev) break;
    }
    if (!dev) return cap ?? null;
    const d = dev;
    const held = (cap !== undefined && cap.seq < d.seq) || q.parked.some((p) => isCapture(p) && p.seq < d.seq);
    if (!cap) return held ? null : d;
    return !held && waited(d, now) >= DEVELOP_PATIENCE_TICKS ? d : cap;
}

/**
 * Set the active development aside (rule b): back among the waiting jobs at its place in the order of enqueueing, its
 * startedTick, its work and its data kept. A stretch of DEVELOP_TURN_TICKS of work clears what it had waited before.
 * @param {WorkQueue} q
 * @param {number} now
 */
function setAside(q, now) {
    const job = /** @type {Job} */ (q.active);
    q.active = null;
    if (now - (job.resumedTick ?? job.startedTick ?? now) >= DEVELOP_TURN_TICKS) job.waitedTicks = 0;
    job.asideTick = now;
    job.turnUntil = undefined;
    let k = 0;
    while (k < q.pending.length && q.pending[k].seq < job.seq) k++;
    q.pending.splice(k, 0, job);
}

/**
 * Give a waiting job the active slot: its first activation (startedTick = now), or the resumption of a development
 * that stood aside (startedTick stays; the engine does not start it again). A development that has waited
 * DEVELOP_PATIENCE_TICKS gets its turn with the slot.
 * @param {WorkQueue} q
 * @param {Job} job a job of q.pending
 * @param {number} now
 */
function activate(q, job, now) {
    q.pending.splice(q.pending.indexOf(job), 1);
    q.active = job;
    const w = isCapture(job) ? 0 : waited(job, now);
    if (job.startedTick === undefined) job.startedTick = now;
    else if (job.asideTick !== undefined) {
        job.asideTicks += Math.max(0, now - job.asideTick);
        job.resumedTick = now;
    }
    job.asideTick = undefined;
    if (isCapture(job)) return;
    if (w >= DEVELOP_PATIENCE_TICKS) {
        job.waitedTicks = 0;
        job.turnUntil = now + DEVELOP_TURN_TICKS;
    } else job.waitedTicks = w;
}

/**
 * The job that holds the active slot this tick — the engine calls it once at each tick boundary, before the slice.
 * (b) an active development is set aside as soon as a capture waits (not during its turn); then, with the slot free,
 * nextUp() gets it: its first activation (startedTick = now) or a development's resumption. A capture, once active,
 * keeps the slot until it is released or parked.
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {Job | null}
 */
export function startNext(q, now) {
    const a = q.active;
    if (a && !isCapture(a) && !(a.turnUntil !== undefined && now < a.turnUntil) && q.pending.some(isCapture)) setAside(q, now);
    if (!q.active) {
        const next = nextUp(q, now);
        if (next) activate(q, next, now);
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
 * Release a job (active, parked or waiting — a development set aside too). Exactly once: a second call for the same id
 * releases nothing.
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
 * Age of a job in ticks: how long it has held the active slot (or been parked) since it first became active — the
 * ticks a development stood aside for captures left out, one standing aside now reads its age when it was set aside —
 * or, for a job that never started, how long it has waited since it was queued.
 * @param {Job} job
 * @param {number} now
 */
export function jobAge(job, now) {
    if (job.startedTick === undefined) return now - job.enqueuedTick;
    return (job.asideTick ?? now) - job.startedTick - job.asideTicks;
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
 * (markWork), since its activation when it never worked, or since it got the slot back after standing aside — is
 * released (the engine reports its frame lost); so is a job that has held the slot (or been parked) for more than
 * JOB_MAX_TICKS for each of its units, whatever it does. A job that keeps working is not stuck: a long capture or development on a slow host
 * is never lost for being slow. Waiting jobs are not aged: with QUEUE_CAP jobs of a few seconds each a job may
 * legitimately wait longer — and a development SET ASIDE for captures is a waiting job: however long the captures
 * ahead of it take, it is not released for 'no work', and those ticks do not count towards JOB_MAX_TICKS (jobAge).
 * @param {WorkQueue} q
 * @param {number} now
 * @returns {{ job: Job, stopInterval: boolean }[]} the released jobs
 */
export function watchdog(q, now) {
    const out = [];
    const old = (/** @type {Job | null} */ j) => {
        if (!j || j.startedTick === undefined) return false;
        const alive = Math.max(j.startedTick, j.workedTick ?? j.startedTick, j.resumedTick ?? j.startedTick);
        return now - alive > JOB_WATCHDOG_TICKS || jobAge(j, now) > JOB_MAX_TICKS * j.units;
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
 * @returns {{ size: number, waiting: number, parked: number, reserved: number,
 *   active: { jobId: string, playerId: string, kind: JobKind, age: number } | null,
 *   aside: { jobId: string, playerId: string, kind: JobKind, age: number, waited: number } | null }}
 *   waiting: the jobs waiting for the active slot — a development set aside for captures is one of them;
 *   parked: jobs whose commit waits for a retry (they count in size and reserved);
 *   active.age: the ticks it has held the slot (jobAge);
 *   aside: the development set aside for captures, if any (it is counted in waiting) — age: the ticks it worked
 *   before, waited: the ticks it has stood aside this time.
 */
export function queueStatus(q, now) {
    const a = q.active;
    const s = q.pending.find(isAside);
    return {
        size: size(q),
        waiting: q.pending.length,
        parked: q.parked.length,
        reserved: reservedFrames(q),
        active: a ? { jobId: a.jobId, playerId: a.playerId, kind: a.kind, age: jobAge(a, now) } : null,
        aside: s ? { jobId: s.jobId, playerId: s.playerId, kind: s.kind, age: jobAge(s, now), waited: now - /** @type {number} */ (s.asideTick) } : null,
    };
}

// ── Slice budget ───────────────────────────────────────────────────────────────

/**
 * RAY_MS_BY_LOAD for a captureLoad value (unknown values → normal).
 * @param {string | undefined} load
 */
export function rayBudgetMs(load) {
    return load === "light" ? RAY_MS_BY_LOAD.light : RAY_MS_BY_LOAD.normal;
}

/**
 * The pacer (v0.2): its level indexes CAPTURE_RAY_MS (0 = 20 ms); fast counts the fast ticks since the last
 * change.
 * @typedef {{ level: number, fast: number }} Pacer
 */

/** @returns {Pacer} */
export function createPacer() {
    return { level: 0, fast: 0 };
}

/**
 * One tick of the pacer: a tick longer than SLOW_TICK_MS drops the budget one level (20 → 10 → 5 ms), at once;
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
 * RAY_MS of a job, a capture's or (since 0.3) a development's: captureLoad light → CAPTURE_RAY_MS_LIGHT; otherwise the pacer's level (a bad level → the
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
 * What a step answers: the rays it cast, or those and what the step weighs beside a ray (runSlice).
 * @typedef {number | { rays: number, work: number }} StepAnswer
 */
/** @param {unknown} v a count, or 0 @returns {number} */
const counted = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Run one tick's slice of the active job.
 * step() does one unit of work (a pixel with its hops, a development row …) and returns the rays it cast; a
 * unit that cast none still counts as 1 for the clock cadence and the floor, so a run of ray-less units can't
 * spin past the budget. A unit heavier than its rays returns { rays, work }: `work` is what it counts for there, `rays`
 * what the status page counts — a step of a film's text is { rays: 0, work: 16 }, or 32 of them would run (up to 10 ms
 * each on a slow host) before the clock is read twice. The loop ends when done() says the job has no work left, or — once at least minRays
 * have been counted — when a clock read (every checkEvery counted rays) shows the budget spent.
 * A missing, non-finite or non-positive budgetMs falls back to RAY_MS_BY_LOAD.normal (a bad budget must never let one
 * slice run a whole job in one tick, F25); a missing or invalid minRays falls back to MIN_RAYS_PER_TICK.
 * A throw from step() or done() ends the slice with `error` set (the engine then releases the job: release()
 * is the only way out, and the interval keeps running for the next job).
 * @param {{
 *   budgetMs: number,
 *   clock: () => number,
 *   step: () => StepAnswer,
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
            const cast = counted(typeof r === "object" ? r?.rays : r), weight = Math.max(1, cast, counted(typeof r === "object" ? r?.work : 0));
            rays += cast;
            work += weight;
            sinceCheck += weight;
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
