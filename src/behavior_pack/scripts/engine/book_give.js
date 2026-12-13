// Film Camera — engine/book_give.js: area E, handing out the Camera Handbook (spec §11 Delivery, decision 17).
// No @minecraft/server import: the item comes from o.makeBook() (book.js builds the ItemStack), everything else through
// ctx (tests/unit/engine_book.test.mjs drives a fake ctx).
//
//  * The first operator to join gets one automatically, ONCE PER WORLD: the world flag filmcam:book_given is set only
//    when the book is really in the inventory (ctx.items.give said so and the slot scan finds it), or when that
//    operator already carries one. "The first operator" is the online operator who joined earliest; the book is tied
//    to them (in memory) until it is in their inventory — a full inventory leaves it pending, retried every
//    RETRY_TICKS ticks with one 'Make room…' line, and no other operator gets it meanwhile. It moves on to the next
//    operator only when that player leaves or is no longer an operator. A just-joined player gets it JOIN_DELAY ticks
//    after joining (a client still loading may miss the inventory update); an operator made operator later (a
//    server's /op) counts from then on. ctx.seams.autoBook = false (the E2E) turns the automatic book off.
//  * /filmcam:book [player] (engine/cmd_run.js): give now, or pending in memory (retried every RETRY_TICKS ticks while
//    the player is online, dropped when they leave). Nothing is ever dropped on the ground.

import { ITEM_HANDBOOK } from "../core/item_data.js";

/** The world flag (a world dynamic property; its value is a small JSON note: to whom, when). */
export const BOOK_FLAG = "filmcam:book_given";
/** Ticks a player must have been online before the automatic book (the client finishes loading). */
export const JOIN_DELAY = 40;
/** The pending retry period (spec §11: every 40 ticks). */
export const RETRY_TICKS = 40;

/**
 * The slice of ctx the giver uses.
 * @typedef {Object} GiveCtx
 * @property {() => number} now
 * @property {() => any[]} players
 * @property {(id: string) => any} playerById
 * @property {(player: any) => boolean} isAdmin
 * @property {(player: any) => boolean} valid
 * @property {{ get(key: string): unknown, set(key: string, value: string | undefined): void }} kv
 * @property {{ give(player: any, stack: any): boolean, findIndex(player: any, typeId: string): number }} items
 * @property {{ autoBook: boolean }} seams
 * @property {(player: any, key: string, args?: any[], opts?: any) => void} chat
 * @property {(m: string) => void} log
 */

/**
 * @param {GiveCtx} ctx
 * @param {{ makeBook: () => any }} o makeBook: a new Camera Handbook stack
 */
export function createGiver(ctx, o) {
    /** @type {boolean | null} null = read the world flag at the next check */
    let flag = null;
    /** player id → the tick they joined (or were first seen) */
    const joined = new Map();
    /** /filmcam:book deliveries waiting for room: player id → who asked, since when */
    const pending = new Map();
    /** players already told 'Make room…' for the automatic book */
    const told = new Set();
    /** the operator the automatic book is waiting for (the first to join; memory only) @type {string | null} */
    let target = null;

    function given() {
        if (flag === null) {
            try {
                flag = ctx.kv.get(BOOK_FLAG) !== undefined;
            } catch {
                return true; // unreadable now: never hand out a second "first" book; read again next time
            }
        }
        return flag;
    }
    /** @param {any} player */
    function markGiven(player) {
        ctx.kv.set(BOOK_FLAG, JSON.stringify({ v: 1, to: String(player.name ?? ""), t: ctx.now() }));
        flag = true;
        target = null;
        told.clear();
    }
    /** @param {any} player */
    const hasBook = (player) => ctx.items.findIndex(player, ITEM_HANDBOOK) >= 0;
    /** One attempt: true = the book is in the inventory now (never dropped). @param {any} player */
    function deliver(player) {
        return ctx.items.give(player, o.makeBook()) && hasBook(player);
    }

    /**
     * The operator the automatic book waits for: the current target while they are online and still an operator, else
     * the online operator who joined earliest (ties: the order of ctx.players()). Undefined = none online.
     * @param {number} now
     */
    function firstOperator(now) {
        if (target !== null) {
            const t = ctx.playerById(target);
            if (t && ctx.valid(t) && ctx.isAdmin(t)) return t;
            target = null; // left, or no longer an operator: the book moves on
        }
        let best, bestAt = Infinity;
        for (const p of ctx.players()) {
            if (!ctx.valid(p) || !ctx.isAdmin(p)) continue;
            let t = joined.get(p.id);
            if (t === undefined) joined.set(p.id, (t = now));
            if (t < bestAt) {
                best = p;
                bestAt = t;
            }
        }
        if (best) target = best.id;
        return best;
    }

    /** The automatic book's check (the periodic task, a spawn, the world load). @param {number} now */
    function autoGive(now) {
        if (!ctx.seams.autoBook || given()) return;
        const p = firstOperator(now);
        if (!p) return;
        const t = joined.get(p.id) ?? now;
        if (now - t < JOIN_DELAY) return; // the first operator's client is still loading: wait (nobody else gets it)
        if (hasBook(p)) {
            markGiven(p);
            ctx.log(`Camera Handbook: ${p.name} already carries one (the first operator's book is settled)`);
            return;
        }
        if (deliver(p)) {
            markGiven(p);
            ctx.chat(p, "filmcam.book.got");
            ctx.log(`Camera Handbook given to the first operator, ${p.name}`);
            return;
        }
        if (!told.has(p.id)) {
            told.add(p.id);
            ctx.chat(p, "filmcam.book.waiting");
            ctx.log(`Camera Handbook: ${p.name}'s inventory is full, the first operator's book waits for room`);
        }
    }

    /** /filmcam:book deliveries still waiting. */
    function retryPending() {
        for (const [id, e] of [...pending]) {
            const p = ctx.playerById(id);
            if (!p || !ctx.valid(p)) {
                pending.delete(id);
                continue;
            }
            if (deliver(p)) {
                pending.delete(id);
                ctx.chat(p, "filmcam.book.got");
                ctx.log(`Camera Handbook delivered to ${p.name} (asked by ${e.by ?? "the console"})`);
            }
        }
    }

    return {
        /** Is the world's first-operator book settled? */
        given,
        /** The periodic task (every RETRY_TICKS): pending deliveries, then the automatic book. @param {number} now */
        tick(now) {
            retryPending();
            autoGive(now);
        },
        /** after.playerSpawn: remember when a player joined. @param {any} player @param {boolean} initial @param {number} now */
        onSpawn(player, initial, now) {
            if (initial || !joined.has(player.id)) joined.set(player.id, now);
        },
        /** after.playerLeave: forget the player (pending deliveries are memory only). @param {string} playerId */
        onLeave(playerId) {
            joined.delete(playerId);
            pending.delete(playerId);
            told.delete(playerId);
            if (target === playerId) target = null; // the next operator may get the first book
        },
        /** ctx.onWorldLoad (also after /reload): the flag is read again; players already online count as joined now. @param {number} now */
        onWorldLoad(now) {
            flag = null;
            for (const p of ctx.players()) if (!joined.has(p.id)) joined.set(p.id, now);
        },
        /**
         * /filmcam:book: give it now ("given") or keep it pending ("pending": retried every RETRY_TICKS while online).
         * The player is told either way.
         * @param {any} player @param {string} [by] who asked (logs)
         * @returns {"given" | "pending"}
         */
        give(player, by) {
            if (deliver(player)) {
                pending.delete(player.id);
                ctx.chat(player, "filmcam.book.got");
                return "given";
            }
            pending.set(player.id, { by, since: ctx.now() });
            ctx.chat(player, "filmcam.book.waiting");
            return "pending";
        },
        /** Players waiting for a /filmcam:book delivery (a copy: id → { by, since }). */
        pending: () => new Map(pending),
        /** The id of the operator the automatic book is waiting for (null: none chosen yet, or settled). */
        target: () => target,
        /** E2E: read the world flag again (a test deleted or restored it). */
        reload() {
            flag = null;
            target = null;
            told.clear();
        },
    };
}
