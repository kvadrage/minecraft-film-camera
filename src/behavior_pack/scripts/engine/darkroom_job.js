// Film Camera — engine/darkroom_job.js: area C, the develop job and its commit (spec §8 "Develop, then commit";
// docs/engine-plan.md §8). No @minecraft/server import: the world comes through ctx (fakes in
// tests/unit/engine_darkroom.test.mjs).
//
// The job runs in THE work queue (ctx.queue, kind "develop", data.roll set so the prune never touches the roll). The
// queue runs captures first (core/queue.js): the job starts when every capture enqueued before it has stored its frame,
// and it is SET ASIDE at a tick boundary for every capture shot while it runs, then RESUMED — so ticks of other jobs
// may pass between any two steps. Everything it has done lives in job.data (the cursor k, the frame in work cur — its
// steps are a generator that waits where it stopped —, the finished pictures in results) and no step depends on the tick it runs in, so a resumed job goes on
// exactly where it stopped and makes the same snapshots as an undisturbed one (tests/unit/engine_darkroom.test.mjs).
//   start    O(1), ONCE (the queue never calls it again for a resumed job — it would throw the finished frames away):
//            the cursor only (the plan came with the job; records are read lazily in step)
//   step     ONE small unit, returning 0 rays (develop slices are timed after every step, SLICE_BY_KIND):
//              · read + decode the next planned frame's store record (codec.decodeStoreFrame), or
//              · one step of its picture. A frame of 0.2 and before (oldPicture): a row (core/develop.js developRows), at
//                last the snapshot's filmcam:snap + filmcam:pic (codec.encodeSnapshotP2: P2, ≤ 12,000 bytes, a reduced
//                palette for the rare picture over it) — as 0.2.1 made it. A film of 0.3 (photoPicture): one yield of
//                core/photo/draw.js developSteps, then of picture_text.js packSteps (P3, in the room the snapshot's own
//                JSON leaves), at last codec.encodeSnapshotP3 — about 2,500 and 100–500 steps of a part of a ms to a few.
//            The next frame's record is read only when the last one's tables are gone (cur = null): a picture in work
//            holds several MB of them.
//            A frame whose record is gone is skipped (blank now: the commit drops it); a record or a film that can't be
//            read, or a picture that can't be made (a step that throws: also a process core/photo/draw.js does not draw
//            yet), is skipped and logged: kept in the store and on the film — never deleted, it may be a newer version's
//            record — and not paid for. One that can't be read also goes into the damage log
//            (createDamageLog, shared with the viewers): D1 then never plans or charges it, counts it ('Damaged
//            frames: N') and, once nothing else is left on the film, keeps it there ([View negatives] alone).
//   finish   the commit, in the tick of the last step (bounded writes only), spec §8 step 2:
//              0 every snapshot's item is made and checked (ctx.items.newSnapshot: id ↔ process, size, lore) before anything
//                is taken: a frame whose item can't be made drops out with its cost and a log line, and stays on the film;
//                nothing left to commit because every developed frame turned out damaged: 'Damaged frames: N' (instead of
//                'Something changed', which would send the player round in circles);
//              1 re-validate against same-tick reads (core/darkroom.js planCommit: the film found again by roll,
//                the planned frames still listed and stored, every ingredient, the capacity — one slot kept free
//                for an item carried on the cursor, deps.carried — the rights) — any failure: 'Something changed:
//                nothing was developed', nothing consumed, the results discarded;
//              2 consume the ingredients exactly (all checked first, then taken);
//              3 one snapshot per frame — added to the inventory, the last one of an emptied film into the film's own slot; nothing is ever spawned;
//              4 the film: developed and blank indices leave fr (their m codes become '--'), or the emptied film
//                is gone; 5 the developed frame records deleted (an emptied film: its roll) — snapshots exist
//                before anything is deleted; 6 ui.cartography_table.take_result + chat 'Snapshots developed: N'
//                and the same line on the actionbar, which replaces the progress line at once (+ 'Damaged frames:
//                N' in chat when the job skipped any).
//            A camera's film (v0.2, data.camId): the camera is found again by its id and roll (the planned slot
//            first), its film read as a FilmData of its shot frames not developed yet; it never empties (every
//            snapshot is added); step 4 marks the developed frames on the camera (CamFilm.dev, read-modify-write:
//            the film object, n and m stay whatever the camera holds now — shooting may have gone on), step 5
//            deletes their records, never the roll (core/darkroom.js camCommitTail).
//   progress 'Developing… N%' on the actionbar (the queue posts it every tick the job runs and every tick it stands
//            aside for captures, and clears it at the release); standing aside — the number stands still then — it
//            reads 'Developing… N% ∙ paused while frames finish' (core/queue.js isAside: the retail walk's child on
//            the host would think the table stuck while a guest shoots), and the plain line again once it resumes
//   released anything but "done" ("error", "watchdog") tells the player 'Something changed: nothing was developed'
//            ("left": nobody to tell; "cancel": never used).

import * as codecModule from "../core/codec.js";
import { utf8Bytes, SNAPSHOT_IDS } from "../core/codec.js";
import { prepareDevelop, developRows } from "../core/develop.js";
import { developSteps } from "../core/photo/draw.js";
import { packSteps } from "../core/photo/picture_text.js";
import { hasFrame, readFrame, deleteFrames, deleteRoll, touchRoll } from "../core/film_store.js";
import { planCommit, commitTail, camCommitTail, findFilm, snapshotSnap, MSG as DARK_MSG } from "../core/darkroom.js";
import { FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, parseFilmData, camUndeveloped, withDev } from "../core/item_data.js";
import { isAside } from "../core/queue.js";

/** The refusal sound of §13 (dark.changed: random.click at pitch 0.6). */
export const REFUSE_SOUND = Object.freeze({ sound: "random.click", pitch: 0.6 });
export const KEY_DEVELOPING = "filmcam.msg.dark.developing"; // Developing… %s
export const KEY_DEVELOPING_PAUSED = "filmcam.dark.developing_paused"; // Developing… %s ∙ paused while frames finish
export const KEY_DAMAGED = "filmcam.dark.damaged";           // Damaged frames: %s
/** How many steps a picture of 0.3 takes, for the percentage alone: to draw it (2,100–2,800), to write it (65–1,035, most under 500). */
export const DRAW_STEPS = 2500, STORE_STEPS = 400;
/** The damage log's size: the store holds at most 192 frames (FILM_STORE_MAX), so this never forgets a live one. */
export const DAMAGE_LOG_MAX = 256;

/**
 * The frames whose store record does not decode (a corrupt record, or a newer version's), world-wide and in memory
 * only: the viewers and the develop job add to it, the darkroom's plans read it (never plan or charge such a frame,
 * never discard it), a deleted roll is forgotten. A restart forgets everything: the
 * next view or develop job finds the damage again.
 * @param {number} [cap] the oldest entries go first beyond this
 */
export function createDamageLog(cap = DAMAGE_LOG_MAX) {
    /** @type {Set<string>} */
    const keys = new Set();
    const key = (/** @type {string} */ roll, /** @type {number} */ i) => `${roll}|${i}`;
    return {
        /** @param {string} roll @param {number} i */
        add(roll, i) {
            const k = key(roll, i);
            keys.delete(k);
            keys.add(k);
            while (keys.size > cap) keys.delete(/** @type {string} */ (keys.values().next().value));
        },
        /** @param {string} roll @param {number} i */
        has: (roll, i) => keys.has(key(roll, i)),
        /** Forget a deleted roll. @param {string} roll */
        forget(roll) {
            for (const k of [...keys]) if (k.startsWith(`${roll}|`)) keys.delete(k);
        },
        get size() {
            return keys.size;
        },
    };
}
/** @typedef {ReturnType<typeof createDamageLog>} DamageLog */
/**
 * What the develop job needs beyond ctx: the shared damage log, and the cursor (an item carried on the inventory
 * cursor comes back into the inventory: 1 keeps one slot free at the commit). The engine passes the real ones.
 * measured: told what a picture of 0.3 cost (ENGINE.darkroom.status). codec, draw, pack: tests only, in place of core/codec.js,
 * core/photo/draw.js developSteps and picture_text.js packSteps.
 * @typedef {{
 *   damaged?: DamageLog, carried?: (player: any) => number, measured?: (cost: DevelopCost) => void,
 *   codec?: Codec, draw?: typeof developSteps, pack?: typeof packSteps,
 * }} JobDeps
 * @typedef {NonNullable<import("./registry.js").DarkroomStatus["last"]>} DevelopCost
 * @typedef {{ ok: true, header: Record<string, any>, words: Uint32Array } | { ok: true, header: Record<string, any>, film: string }
 *   | { ok: false, reason: string }} StoredFrame a store record: 0.2.1's words, or the text of a film of 0.3, which is not opened here
 * @typedef {{
 *   decodeStoreFrame: (record: any) => StoredFrame,
 *   encodeSnapshotP2: typeof codecModule.encodeSnapshotP2,
 *   encodeSnapshotP3?: (snap: Record<string, any>, pic: string) => { snap: string, pic: string }, P3_ROOM?: number,
 * }} Codec core/codec.js as the job uses it
 */

/**
 * @typedef {import("../core/darkroom.js").Process} Process
 * @typedef {import("../core/darkroom.js").InvSlot} InvSlot
 * @typedef {{ snap: string, pic: string } | { skip: "blank" | "damaged" | "encode", reason?: string }} FrameResult
 * @typedef {{
 *   roll: string, filmSlot: number, frames: { i: number, process: Process }[], by: string, byId: string, day: number,
 *   k: number, cur: null | FrameWork, results: Map<number, FrameResult>, camId?: string,
 * }} DevelopData
 * @typedef {{ stage: "rows" | "draw" | "store", n: number, size: number }} FrameStage what the frame in work is at: the step n of about size
 * @typedef {FrameStage & { steps: Generator<undefined, { snap: string, pic: string } | null>, ms: number, tick: number }} FrameWork
 *   steps: its picture in the making (null: its film can't be read); ms, tick: the job's script time and the tick when its record was read
 *   camId: the film is in this camera (v0.2; filmSlot is then the camera's slot)
 */

/**
 * The slice of ctx the darkroom uses (the real ctx, or a fake in the unit tests).
 * @typedef {Object} DarkroomCtx
 * @property {() => number} now
 * @property {(id: string) => any} playerById
 * @property {(where: string, err: unknown) => void} error
 * @property {(m: string) => void} log
 * @property {(m: string) => void} dbg
 * @property {any} store
 * @property {{ spent?(jobId: string): number }} [queue]
 * @property {(player: any) => boolean} isCreative
 * @property {(player: any) => boolean} isVisitor
 * @property {(player: any) => boolean} isSpectator
 * @property {(player: any, key: string, args?: any[], opts?: any) => void} msg
 * @property {(player: any, key: string, args?: any[], opts?: any) => void} chat
 * @property {(player: any, id: string, opts?: any) => void} sound
 * @property {{
 *   scan(p: any, keys?: string[]): ({ index: number, typeId: string, amount: number, dp: Record<string, unknown> } | null)[],
 *   slot(p: any, i: number): any, typeOf(s: any): string | undefined, readFilm(s: any): any,
 *   writeFilm(s: any, film: any): void, newSnapshot(item: { typeId: string, snap: string, pic: string }): any,
 *   give(p: any, stack: any): boolean, clearSlot(p: any, i: number, expect: (s: any) => boolean): boolean,
 *   replaceSlot(p: any, i: number, expect: (s: any) => boolean, stack: any): boolean, selected(p: any): number,
 *   readCam(s: any): any, updateCam(s: any, fn: (cam: any) => any): any,
 * }} items
 */

/**
 * The 36 slots as core/darkroom.js reads them (exposed films with their raw filmcam:film).
 * @param {DarkroomCtx} ctx @param {any} player
 * @returns {InvSlot[]}
 */
export function readInventory(ctx, player) {
    return ctx.items.scan(player, [FILM_DP]).map((e) => (e ? { typeId: e.typeId, amount: e.amount, film: e.dp[FILM_DP] } : null));
}

/** The player's rights as the darkroom checks them (spec §11). @param {DarkroomCtx} ctx @param {any} player */
export function rightsOf(ctx, player) {
    return { creative: ctx.isCreative(player), visitor: ctx.isVisitor(player), spectator: ctx.isSpectator(player) };
}

/**
 * An expect() for ctx.items.clearSlot / replaceSlot: the slot still holds an exposed film of this roll.
 * @param {DarkroomCtx} ctx @param {string} roll
 */
export function filmOf(ctx, roll) {
    return (/** @type {any} */ s) => {
        try {
            return ctx.items.typeOf(s) === ITEM_EXPOSED && ctx.items.readFilm(s)?.roll === roll;
        } catch {
            return false;
        }
    };
}

/**
 * The develop job's data (ctx.queue.enqueue's data; data.roll keeps the prune away).
 * @param {{ roll: string, filmSlot: number, frames: { i: number, process: Process }[] }} job core developJob()
 * @param {{ by: string, byId: string, day: number }} dev the developer and the day of development (snap.dev)
 * @param {string} [camId] the film is in this camera (v0.2)
 * @returns {DevelopData}
 */
export function developData(job, dev, camId) {
    /** @type {DevelopData} */
    const d = {
        roll: job.roll, filmSlot: job.filmSlot, frames: job.frames.map((f) => ({ i: f.i, process: f.process })),
        by: dev.by, byId: dev.byId, day: dev.day, k: 0, cur: null, results: new Map(),
    };
    if (camId) d.camId = camId;
    return d;
}

/**
 * A camera's film as the darkroom plans it (v0.2): a FilmData whose fr is the shot frames not developed yet.
 * @param {any} film CamFilm
 * @returns {import("../core/darkroom.js").FilmData}
 */
export function cameraFilm(film) {
    return { v: 1, roll: film.roll, cap: film.cap, shot: film.n, by: film.by, byId: film.byId, fr: camUndeveloped(film), m: film.m };
}

/**
 * The camera holding a roll, found again: the preferred slot if it still holds the camera with this id and roll, else
 * the first of the 36 slots that does; null when it left the inventory (or its film is another roll now).
 * @param {DarkroomCtx} ctx @param {any} player @param {string} camId @param {string} roll @param {number} preferred
 * @returns {{ slot: number, cam: any } | null}
 */
export function findCameraOf(ctx, player, camId, roll, preferred) {
    const at = (/** @type {number} */ k) => {
        try {
            const s = ctx.items.slot(player, k);
            if (ctx.items.typeOf(s) !== ITEM_CAMERA) return null;
            const cam = ctx.items.readCam(s);
            return cam && cam.id === camId && cam.film && cam.film.roll === roll ? cam : null;
        } catch {
            return null;
        }
    };
    if (Number.isInteger(preferred) && preferred >= 0 && preferred < 36) {
        const cam = at(preferred);
        if (cam) return { slot: preferred, cam };
    }
    for (let k = 0; k < 36; k++) {
        const cam = at(k);
        if (cam) return { slot: k, cam };
    }
    return null;
}

/**
 * An expect() for writes to a camera's slot: it still holds the camera with this id and roll.
 * @param {DarkroomCtx} ctx @param {string} camId @param {string} roll
 */
export function cameraOf(ctx, camId, roll) {
    return (/** @type {any} */ s) => {
        try {
            if (ctx.items.typeOf(s) !== ITEM_CAMERA) return false;
            const c = ctx.items.readCam(s);
            return !!c && c.id === camId && !!c.film && c.film.roll === roll;
        } catch {
            return false;
        }
    };
}

/**
 * The picture of a frame of 0.2 and before, a row a step, as 0.2.1 made it.
 * @param {Codec} codec @param {FrameStage} at @param {Record<string, any>} header @param {Uint32Array} words
 * @param {Process} process @param {Record<string, any>} snap the snapshot's own fields @param {(step: number) => void} reduced
 * @returns {Generator<undefined, { snap: string, pic: string }>}
 */
function* oldPicture(codec, at, header, words, process, snap, reduced) {
    const dctx = prepareDevelop(header, process), out = new Uint16Array(dctx.w * dctx.h);
    at.size = dctx.h + 1;
    for (let row = 0; row < dctx.h;) {
        row = developRows(dctx, words, out, row, row + 1);
        yield;
    }
    const enc = codec.encodeSnapshotP2(snap, out);
    reduced(enc.step);
    return { snap: enc.snap, pic: enc.pic };
}

/**
 * The picture of a film of 0.3: drawn, then written into the room the snapshot's own fields leave. Null: the film can't be read.
 * @param {JobDeps} deps @param {Codec} codec @param {FrameStage} at @param {Record<string, any>} header @param {string} film
 * @param {Process} process @param {Record<string, any>} snap @param {(step: number) => void} reduced
 * @returns {Generator<undefined, { snap: string, pic: string } | null>}
 */
function* photoPicture(deps, codec, at, header, film, process, snap, reduced) {
    const { encodeSnapshotP3, P3_ROOM } = codec;
    if (!encodeSnapshotP3 || !P3_ROOM) throw new RangeError("this version's codec writes no P3 snapshot");
    const picture = yield* (deps.draw ?? developSteps)(film, header, process);
    if (picture === null) return null;
    Object.assign(at, { stage: "store", n: 0, size: STORE_STEPS });
    const { pic, step } = yield* (deps.pack ?? packSteps)(picture.codes, picture.w, picture.h, P3_ROOM - utf8Bytes(JSON.stringify(snap)));
    reduced(step);
    return encodeSnapshotP3(snap, pic);
}

/**
 * One unit of the develop job (returns 0: develop slices are timed per step).
 * @param {DarkroomCtx} ctx @param {DevelopData} d
 * @param {JobDeps} [deps] an unreadable record is added to deps.damaged
 * @param {() => number} [spent] the job's script time so far, in ms
 */
export function developStep(ctx, d, deps = {}, spent = () => 0) {
    const f = d.frames[d.k];
    if (!f) return 0;
    const codec = deps.codec ?? /** @type {Codec} */ (codecModule), name = `${d.roll}|${f.i}`;
    /** The frame is through. @param {FrameResult} r */
    const next = (r) => {
        d.results.set(f.i, r);
        d.cur = null; // its tables go before the next record is read
        d.k += 1;
        return 0;
    };
    const unreadable = (/** @type {string} */ reason) => {
        deps.damaged?.add(d.roll, f.i);
        ctx.log(`darkroom: frame record ${name} does not decode (${reason}): left in the store, not developed`);
        return next({ skip: "damaged", reason });
    };
    if (!d.cur) {
        const ms = spent(), raw = readFrame(ctx.store, d.roll, f.i);
        if (raw === undefined) return next({ skip: "blank" });
        const rec = codec.decodeStoreFrame(raw);
        if (rec.ok !== true) return unreadable(rec.reason);
        const { header } = rec, film = "film" in rec;
        const snap = snapshotSnap({ process: f.process, roll: d.roll, i: f.i, header, by: d.by, byId: d.byId, day: d.day });
        const reduced = (/** @type {number} */ step) => {
            if (step > 0) ctx.dbg(`darkroom: frame ${name} reduced to fit the snapshot cap (ladder step ${step})`);
        };
        /** @type {FrameStage} */
        const at = film ? { stage: "draw", n: 0, size: DRAW_STEPS } : { stage: "rows", n: 0, size: 1 };
        const steps = film ? photoPicture(deps, codec, at, header, rec.film, f.process, snap, reduced) : oldPicture(codec, at, header, rec.words, f.process, snap, reduced);
        d.cur = Object.assign(at, { steps, ms, tick: ctx.now() });
        return 0;
    }
    const c = d.cur;
    try {
        const s = c.steps.next();
        c.n += 1;
        if (!s.done) return 0;
        if (s.value === null) return unreadable("film: it does not open");
        if (c.stage === "store") deps.measured?.({ developMs: spent() - c.ms, developTicks: ctx.now() - c.tick });
        return next(s.value);
    } catch (e) {
        ctx.error(`darkroom develop ${name} (${f.process}): left on the film`, e);
        return next({ skip: "encode", reason: String(e) });
    }
}

/** No work left. @param {DevelopData} d */
export function developDone(d) {
    return d.k >= d.frames.length;
}

/** 0–100. @param {DevelopData} d */
export function developPercent(d) {
    if (!d.frames.length) return 100;
    const c = d.cur, share = c ? Math.min(0.99, c.n / c.size) : 0;
    const part = c?.stage === "draw" ? 0.9 * share : c?.stage === "store" ? 0.9 + 0.1 * share : share;
    return Math.max(0, Math.min(100, Math.floor((100 * (d.k + part)) / d.frames.length)));
}

/**
 * Items the player carries on the inventory cursor (0 or 1; a read that throws counts as 0 and is logged).
 * @param {DarkroomCtx} ctx @param {JobDeps} deps @param {any} player
 */
function carriedBy(ctx, deps, player) {
    if (typeof deps.carried !== "function") return 0;
    try {
        const n = deps.carried(player);
        return Number.isInteger(n) && n > 0 ? n : 0;
    } catch (e) {
        ctx.dbg(`darkroom: the cursor of ${player.name} is unreadable (${e}): counted as empty`);
        return 0;
    }
}

/**
 * The commit (spec §8 step 2) — the develop job's finish(). Returns what happened, for the tests and the log.
 * @param {DarkroomCtx} ctx @param {any} player @param {DevelopData} d
 * @param {JobDeps} [deps] the damage log (an emptied film's roll is forgotten) and the cursor
 * @returns {{ ok: false, reason: string } | { ok: true, developed: number[], consumed: { slot: number, typeId: string, amount: number }[], filmGone: boolean, damaged: number[] }}
 */
export function commitDevelop(ctx, player, d, deps = {}) {
    const refuse = (/** @type {string} */ reason) => {
        ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
        ctx.dbg(`darkroom: commit refused (${reason}) for ${player.name}`);
        return /** @type {{ ok: false, reason: string }} */ ({ ok: false, reason });
    };
    // 0. every item that could be given, before anything is taken: what can't be made is not paid for and stays on the film
    /** @type {Map<number, any>} */
    const stacks = new Map();
    for (const { i, process } of d.frames) {
        const r = d.results.get(i);
        if (!r || !("pic" in r)) continue;
        try {
            stacks.set(i, ctx.items.newSnapshot({ typeId: SNAPSHOT_IDS[process], snap: r.snap, pic: r.pic }));
        } catch (e) {
            ctx.error(`darkroom: the snapshot of ${d.roll}|${i} can't be made: left on the film`, e);
        }
    }
    const ready = d.frames.filter((f) => stacks.has(f.i));
    const damaged = d.frames.filter((f) => {
        const r = d.results.get(f.i);
        return !!r && "skip" in r && r.skip === "damaged";
    }).map((f) => f.i);
    // every frame that is still there turned out undecodable: say so (D1 now counts them and keeps them)
    if (!ready.length && damaged.length) {
        ctx.msg(player, KEY_DAMAGED, [String(damaged.length)], REFUSE_SOUND);
        ctx.dbg(`darkroom: nothing to commit for ${player.name}: damaged frames ${damaged.join(", ")} of ${d.roll}`);
        return { ok: false, reason: "damaged" };
    }
    // 1. re-validate against same-tick reads (a camera's film: the camera found again by its id and roll)
    const slots = readInventory(ctx, player);
    const camera = d.camId ? findCameraOf(ctx, player, d.camId, d.roll, d.filmSlot) : null;
    const filmSlot = d.camId ? (camera ? camera.slot : -1) : findFilm(slots, d.filmSlot, d.roll);
    const film = d.camId ? (camera ? cameraFilm(camera.cam.film) : null) : filmSlot >= 0 ? parseFilmData(slots[filmSlot]?.film) : null;
    const plan = planCommit({ roll: d.roll, filmSlot: d.filmSlot, frames: ready }, {
        film, filmSlot, hasFrame: (i) => hasFrame(ctx.store, d.roll, i), slots, ...rightsOf(ctx, player), carried: carriedBy(ctx, deps, player),
        camera: !!d.camId,
    });
    if (plan.ok !== true || !film) return refuse(plan.ok === true ? "film" : plan.reason);
    // 2. consume exactly: check every take first (same tick: nothing can differ), then take
    /** @type {Map<number, { typeId: string, amount: number }>} */
    const takes = new Map();
    for (const t of plan.consume) {
        const prev = takes.get(t.slot);
        if (prev && prev.typeId !== t.typeId) return refuse("ingredients");
        takes.set(t.slot, { typeId: t.typeId, amount: (prev ? prev.amount : 0) + t.amount });
    }
    for (const [k, t] of takes) {
        const s = ctx.items.slot(player, k);
        if (ctx.items.typeOf(s) !== t.typeId || !(s.amount >= t.amount)) return refuse("ingredients");
    }
    const consumed = [];
    for (const [k, t] of takes) {
        const s = ctx.items.slot(player, k);
        if (s.amount === t.amount) s.setItem(undefined);
        else s.amount = s.amount - t.amount;
        consumed.push({ slot: k, typeId: t.typeId, amount: t.amount });
    }
    // 3. the snapshots (the last one of an emptied film replaces the film in its slot)
    /** @type {number[]} */
    const delivered = [];
    for (const dv of plan.deliver) {
        const stack = stacks.get(dv.i);
        let ok = false;
        try {
            ok = dv.to === "add" || d.camId ? ctx.items.give(player, stack) : ctx.items.replaceSlot(player, plan.filmSlot, filmOf(ctx, d.roll), stack);
        } catch (e) {
            ctx.error(`darkroom deliver ${d.roll}|${dv.i}`, e);
        }
        if (!ok) break; // a leftover (F18; not expected after the same-tick capacity check): this frame and the rest stay on the film
        delivered.push(dv.i);
    }
    // 4–6. the film (or the camera's dev marks), the store, the feedback (core commitTail / camCommitTail: snapshots
    // exist before anything is deleted)
    const tail = d.camId ? { ...camCommitTail(plan, delivered), deleteRoll: false } : commitTail(film, plan, delivered);
    for (const e of tail.effects) {
        try {
            if (e.type === "film") {
                const s = ctx.items.slot(player, e.slot);
                if (filmOf(ctx, d.roll)(s)) ctx.items.writeFilm(s, { ...film, fr: e.fr, m: e.m });
            } else if (e.type === "camDev") {
                // the camera as it is now (it may have shot on meanwhile): its film object kept, dev ∪ the developed
                const s = ctx.items.slot(player, e.slot);
                const camId = /** @type {string} */ (d.camId);
                if (cameraOf(ctx, camId, e.roll)(s)) {
                    ctx.items.updateCam(s, (/** @type {any} */ c) => (c.id === camId && c.film && c.film.roll === e.roll ? { ...c, film: withDev(c.film, e.dev) } : null));
                } else ctx.log(`darkroom: the camera of ${e.roll} left slot ${e.slot} before its frames were marked developed`);
            } else if (e.type === "removeFilm") ctx.items.clearSlot(player, e.slot, filmOf(ctx, d.roll));
            else if (e.type === "deleteRoll") deleteRoll(ctx.store, e.roll);
            else if (e.type === "deleteFrames") deleteFrames(ctx.store, e.roll, e.frames);
            else if (e.type === "sound") ctx.sound(player, e.id);
            else if (e.type === "chat") ctx.chat(player, e.key, e.args);
        } catch (err) {
            ctx.error(`darkroom commit ${e.type}`, err);
        }
    }
    // the final actionbar line: the queue only clears the progress line at the release (nothing is sent then), so
    // 'Developing… 99%' would stay on the client until it fades — the chat line alone said the snapshots were there
    if (tail.developed > 0) ctx.msg(player, DARK_MSG.done, [String(tail.developed)]);
    if (!tail.deleteRoll) {
        try {
            touchRoll(ctx.store, d.roll, player.id, ctx.now(), player.name);
        } catch (err) {
            ctx.error("darkroom touchRoll", err);
        }
    } else deps.damaged?.forget(d.roll);
    if (damaged.length) ctx.chat(player, KEY_DAMAGED, [String(damaged.length)]);
    const skipped = d.frames.filter((f) => !delivered.includes(f.i)).map((f) => f.i);
    if (skipped.length) ctx.dbg(`darkroom: ${player.name} developed ${delivered.length} of ${d.frames.length} (not: ${skipped.join(", ")})`);
    return { ok: true, developed: delivered, consumed, filmGone: tail.deleteRoll, damaged };
}

/**
 * The develop job's actionbar line: 'Developing… 40%', or — while the job stands aside for captures (the queue posts it
 * every tick then too) — 'Developing… 40% ∙ paused while frames finish'.
 * @param {import("../core/queue.js").Job} job
 */
export function developProgress(job) {
    const pct = { rawtext: [{ text: `${developPercent(/** @type {DevelopData} */ (job.data))}%` }] };
    return { translate: isAside(job) ? KEY_DEVELOPING_PAUSED : KEY_DEVELOPING, with: pct };
}

/**
 * The queue handlers of a develop job (ctx.queue.enqueue).
 * @param {DarkroomCtx} ctx
 * @param {JobDeps} [deps] the damage log and the cursor (engine/darkroom_engine.js passes the real ones)
 * @returns {import("./queue_engine.js").JobHandlers}
 */
export function developHandlers(ctx, deps = {}) {
    return {
        start(job) {
            const d = /** @type {DevelopData} */ (job.data);
            d.k = 0;
            d.cur = null;
        },
        step: (job) => developStep(ctx, /** @type {DevelopData} */ (job.data), deps, () => ctx.queue?.spent?.(job.jobId) ?? 0),
        done: (job) => developDone(/** @type {DevelopData} */ (job.data)),
        finish(job) {
            const player = ctx.playerById(job.playerId);
            if (!player) return; // left: nothing is committed (the queue releases the job)
            commitDevelop(ctx, player, /** @type {DevelopData} */ (job.data), deps);
        },
        progress: (job) => developProgress(job),
        released(job, reason) {
            /** @type {DevelopData} */ (job.data).cur = null; // whatever it ended in: a picture in work holds several MB
            if (reason !== "error" && reason !== "watchdog") return;
            const player = ctx.playerById(job.playerId);
            if (player) ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
        },
    };
}
