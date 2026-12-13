// Film Camera — engine/darkroom_job.js: area C, the develop job and its commit (spec §8 "Develop, then commit";
// docs/engine-plan.md §8). No @minecraft/server import: the world comes through ctx (fakes in
// tests/unit/engine_darkroom.test.mjs).
//
// The job runs in THE work queue (ctx.queue, kind "develop", data.roll set so the prune never touches the roll):
//   start    O(1): the cursor only (the plan came with the job; records are read lazily in step)
//   step     ONE small unit, returning 0 rays (develop slices are timed after every step, SLICE_BY_KIND):
//              · read + decode the next planned frame's store record (codec.decodeStoreFrame), or
//              · develop one row of it (core/develop.js developRows), or
//              · encode the finished frame into the snapshot's filmcam:snap + filmcam:pic (codec.encodeSnapshot,
//                ≤ 8,000 bytes asserted) — never a whole frame in one step (10–20 ms on the host).
//            A frame whose record is gone is skipped (blank now: the commit drops it); a record that doesn't decode
//            or a picture that doesn't encode is skipped and logged (kept in the store and on the film — never
//            deleted: it may be a newer version's record).
//   finish   the commit, in the tick of the last step (bounded writes only), spec §8 step 2:
//              1 re-validate against same-tick reads (core/darkroom.js planCommit: the film found again by roll,
//                the planned frames still listed and stored, every ingredient, the capacity, the rights) — any
//                failure: 'Something changed: nothing was developed', nothing consumed, the results discarded;
//              2 consume the ingredients exactly (all checked first, then taken);
//              3 one snapshot per frame (ctx.items.newSnapshot: id ↔ process, size and lore checked) — added to the
//                inventory, the last one of an emptied film into the film's own slot; nothing is ever spawned;
//              4 the film: developed and blank indices leave fr (their m codes become '--'), or the emptied film
//                is gone; 5 the developed frame records deleted (an emptied film: its roll) — snapshots exist
//                before anything is deleted; 6 ui.cartography_table.take_result + chat 'Snapshots developed: N'.
//   progress 'Developing… N%' on the actionbar (the queue posts it every tick it runs, clears it at the release)
//   released anything but "done" ("error", "watchdog") tells the player 'Something changed: nothing was developed'
//            ("left": nobody to tell; "cancel": never used).

import { decodeStoreFrame, encodeSnapshot } from "../core/codec.js";
import { prepareDevelop, developRows } from "../core/develop.js";
import { hasFrame, readFrame, deleteFrames, deleteRoll, touchRoll } from "../core/film_store.js";
import { planCommit, commitTail, findFilm, snapshotSnap, MSG as DARK_MSG } from "../core/darkroom.js";
import { FILM_DP, ITEM_EXPOSED, parseFilmData } from "../core/item_data.js";

/** The refusal sound of §13 (dark.changed: random.click at pitch 0.6). */
export const REFUSE_SOUND = Object.freeze({ sound: "random.click", pitch: 0.6 });
export const KEY_DEVELOPING = "filmcam.msg.dark.developing"; // Developing… %s

/**
 * @typedef {import("../core/darkroom.js").Process} Process
 * @typedef {import("../core/darkroom.js").InvSlot} InvSlot
 * @typedef {{ snap: string, pic: string } | { skip: "blank" | "damaged" | "encode", reason?: string }} FrameResult
 * @typedef {{
 *   roll: string, filmSlot: number, frames: { i: number, process: Process }[], by: string, byId: string, day: number,
 *   k: number, cur: null | { header: Record<string, any>, words: Uint32Array, out: Uint8Array, dctx: any, row: number },
 *   results: Map<number, FrameResult>,
 * }} DevelopData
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
 * @returns {DevelopData}
 */
export function developData(job, dev) {
    return {
        roll: job.roll, filmSlot: job.filmSlot, frames: job.frames.map((f) => ({ i: f.i, process: f.process })),
        by: dev.by, byId: dev.byId, day: dev.day, k: 0, cur: null, results: new Map(),
    };
}

/**
 * One unit of the develop job (returns 0: develop slices are timed per step).
 * @param {DarkroomCtx} ctx @param {DevelopData} d
 */
export function developStep(ctx, d) {
    const f = d.frames[d.k];
    if (!f) return 0;
    if (!d.cur) {
        const raw = readFrame(ctx.store, d.roll, f.i);
        if (raw === undefined) {
            d.results.set(f.i, { skip: "blank" });
            d.k += 1;
            return 0;
        }
        const rec = decodeStoreFrame(raw);
        if (rec.ok !== true) {
            d.results.set(f.i, { skip: "damaged", reason: rec.reason });
            ctx.log(`darkroom: frame record ${d.roll}|${f.i} does not decode (${rec.reason}): left in the store, not developed`);
            d.k += 1;
            return 0;
        }
        const dctx = prepareDevelop(rec.header, f.process);
        d.cur = { header: rec.header, words: rec.words, out: new Uint8Array(dctx.w * dctx.h), dctx, row: 0 };
        return 0;
    }
    const c = d.cur;
    if (c.row < c.dctx.h) {
        c.row = developRows(c.dctx, c.words, c.out, c.row, c.row + 1);
        return 0;
    }
    try {
        const snap = snapshotSnap({ process: f.process, roll: d.roll, i: f.i, header: c.header, by: d.by, byId: d.byId, day: d.day });
        d.results.set(f.i, encodeSnapshot(snap, c.out));
    } catch (e) {
        d.results.set(f.i, { skip: "encode", reason: String(e) });
        ctx.error(`darkroom encode ${d.roll}|${f.i}`, e);
    }
    d.cur = null;
    d.k += 1;
    return 0;
}

/** No work left. @param {DevelopData} d */
export function developDone(d) {
    return d.k >= d.frames.length;
}

/** 0–100. @param {DevelopData} d */
export function developPercent(d) {
    if (!d.frames.length) return 100;
    const part = d.cur ? d.cur.row / Math.max(1, d.cur.dctx.h + 1) : 0;
    return Math.max(0, Math.min(100, Math.floor((100 * (d.k + part)) / d.frames.length)));
}

/**
 * The commit (spec §8 step 2) — the develop job's finish(). Returns what happened, for the tests and the log.
 * @param {DarkroomCtx} ctx @param {any} player @param {DevelopData} d
 * @returns {{ ok: false, reason: string } | { ok: true, developed: number[], consumed: { slot: number, typeId: string, amount: number }[], filmGone: boolean }}
 */
export function commitDevelop(ctx, player, d) {
    const refuse = (/** @type {string} */ reason) => {
        ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
        ctx.dbg(`darkroom: commit refused (${reason}) for ${player.name}`);
        return /** @type {{ ok: false, reason: string }} */ ({ ok: false, reason });
    };
    const ready = d.frames.filter((f) => {
        const r = d.results.get(f.i);
        return !!r && "pic" in r;
    });
    // 1. re-validate against same-tick reads
    const slots = readInventory(ctx, player);
    const filmSlot = findFilm(slots, d.filmSlot, d.roll);
    const film = filmSlot >= 0 ? parseFilmData(slots[filmSlot]?.film) : null;
    const plan = planCommit({ roll: d.roll, filmSlot: d.filmSlot, frames: ready }, {
        film, filmSlot, hasFrame: (i) => hasFrame(ctx.store, d.roll, i), slots, ...rightsOf(ctx, player),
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
        const res = d.results.get(dv.i);
        if (!res || !("pic" in res)) break;
        let ok = false;
        try {
            const stack = ctx.items.newSnapshot({ typeId: dv.typeId, snap: res.snap, pic: res.pic });
            ok = dv.to === "add" ? ctx.items.give(player, stack) : ctx.items.replaceSlot(player, plan.filmSlot, filmOf(ctx, d.roll), stack);
        } catch (e) {
            ctx.error(`darkroom deliver ${d.roll}|${dv.i}`, e);
        }
        if (!ok) break; // a leftover (F18; not expected after the same-tick capacity check): this frame and the rest stay on the film
        delivered.push(dv.i);
    }
    // 4–6. the film, the store, the feedback (core commitTail: snapshots exist before anything is deleted)
    const tail = commitTail(film, plan, delivered);
    for (const e of tail.effects) {
        try {
            if (e.type === "film") {
                const s = ctx.items.slot(player, e.slot);
                if (filmOf(ctx, d.roll)(s)) ctx.items.writeFilm(s, { ...film, fr: e.fr, m: e.m });
            } else if (e.type === "removeFilm") ctx.items.clearSlot(player, e.slot, filmOf(ctx, d.roll));
            else if (e.type === "deleteRoll") deleteRoll(ctx.store, e.roll);
            else if (e.type === "deleteFrames") deleteFrames(ctx.store, e.roll, e.frames);
            else if (e.type === "sound") ctx.sound(player, e.id);
            else if (e.type === "chat") ctx.chat(player, e.key, e.args);
        } catch (err) {
            ctx.error(`darkroom commit ${e.type}`, err);
        }
    }
    if (!tail.deleteRoll) {
        try {
            touchRoll(ctx.store, d.roll, player.id, ctx.now(), player.name);
        } catch (err) {
            ctx.error("darkroom touchRoll", err);
        }
    }
    const skipped = d.frames.filter((f) => !delivered.includes(f.i)).map((f) => f.i);
    if (skipped.length) ctx.dbg(`darkroom: ${player.name} developed ${delivered.length} of ${d.frames.length} (not: ${skipped.join(", ")})`);
    return { ok: true, developed: delivered, consumed, filmGone: tail.deleteRoll };
}

/**
 * The queue handlers of a develop job (ctx.queue.enqueue).
 * @param {DarkroomCtx} ctx
 * @returns {import("./queue_engine.js").JobHandlers}
 */
export function developHandlers(ctx) {
    return {
        start(job) {
            const d = /** @type {DevelopData} */ (job.data);
            d.k = 0;
            d.cur = null;
        },
        step: (job) => developStep(ctx, /** @type {DevelopData} */ (job.data)),
        done: (job) => developDone(/** @type {DevelopData} */ (job.data)),
        finish(job) {
            const player = ctx.playerById(job.playerId);
            if (!player) return; // left: nothing is committed (the queue releases the job)
            commitDevelop(ctx, player, /** @type {DevelopData} */ (job.data));
        },
        progress: (job) => ({ translate: KEY_DEVELOPING, with: { rawtext: [{ text: `${developPercent(/** @type {DevelopData} */ (job.data))}%` }] } }),
        released(job, reason) {
            if (reason !== "error" && reason !== "watchdog") return;
            const player = ctx.playerById(job.playerId);
            if (player) ctx.msg(player, DARK_MSG.changed, [], REFUSE_SOUND);
        },
    };
}
