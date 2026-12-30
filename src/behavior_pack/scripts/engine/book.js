// Film Camera — engine/book.js: area E, the Camera Handbook (spec §11; phase P5) — the install that wires it in.
// The logic lives in two node-testable modules: engine/book_flow.js (the forms: main page, guide chapters, the settings
// page) and engine/book_give.js (the first operator's automatic book, /filmcam:book deliveries, pending retries).
// This file adds what needs @minecraft/server or the real forms: the ItemStack of the book, item names for the cost
// lines ({translate: ItemStack.localizationKey}), scripts/forms.js.
//
// ENGINE (docs/engine-plan.md §4): book.open(player, press) — a press with the handbook (the press router, deferred:
// normal mode) → the main page; book.openChapter(player, chapter) — A's camera menu [Help] ("camera"), C's darkroom
// without a film ("darkroom") → that chapter, no item needed. Events: after.playerSpawn (the join tick for the
// automatic book), after.playerLeave (pending deliveries are memory only). Periodic: the 40-tick give check.
// ctx.onWorldLoad: the flag is read again and the players already online are counted (a spawn before ready is dropped).

import { ItemStack } from "@minecraft/server";
import { show, actionForm, messageForm } from "../forms.js";
import { implement } from "./registry.js";
import { createBook, isChapter } from "./book_flow.js";
import { createGiver, RETRY_TICKS } from "./book_give.js";
import { ITEM_HANDBOOK } from "../core/item_data.js";

/** @typedef {import("./ctx.js").Ctx} Ctx */
/** @typedef {ReturnType<typeof createBook>} Book */
/** @typedef {ReturnType<typeof createGiver>} Giver */

/** @type {Book | undefined} */
let book;
/** @type {Giver | undefined} */
let giver;
/** @type {Ctx | undefined} */
let theCtx;

/** Spreads the 40-tick give check away from the other areas' tasks of the same period. */
const GIVE_OFFSET = 13;

/** item id → its name key (ItemStack.localizationKey), cached; unknown ids show their id. */
const nameKeys = new Map();
/** @param {string} id */
function nameOf(id) {
    let key = nameKeys.get(id);
    if (key === undefined) {
        try {
            key = new ItemStack(id, 1).localizationKey;
        } catch {
            key = "";
        }
        nameKeys.set(id, key);
    }
    return key ? { translate: key } : { text: id.replace(/^minecraft:/, "") };
}

/**
 * Run one handbook flow; a failure is a ctx.error (never an unhandled rejection).
 * @param {string} where @param {() => Promise<void>} fn
 */
function run(where, fn) {
    const c = theCtx;
    if (!c) return;
    try {
        fn().catch((e) => c.error(where, e));
    } catch (e) {
        c.error(where, e);
    }
}

/**
 * E's handbook services for scripts/commands.js (/filmcam:book) — set up by install().
 */
export const handbook = {
    /**
     * Give a Camera Handbook now, or keep it pending until there is room (the player is told either way).
     * @param {any} player @param {string} [by]
     * @returns {"given" | "pending"}
     */
    give(player, by) {
        if (!giver) throw new Error("the handbook is not installed");
        return giver.give(player, by);
    },
};

/** E2E only (tests/e2e/scripts/e2e_book.js): the live book and giver. Never used by the game. */
export const __book = {
    giver: () => giver,
    book: () => book,
};

/** @param {Ctx} ctx */
export function install(ctx) {
    theCtx = ctx;
    const b = (book = createBook(ctx, { show, actionForm, messageForm }, { nameOf }));
    const g = (giver = createGiver(ctx, { makeBook: () => new ItemStack(ITEM_HANDBOOK, 1) }));
    implement("book", {
        open(player) {
            run("book open", () => b.openMain(player));
        },
        openChapter(player, chapter) {
            run("book chapter", () => (isChapter(chapter) ? b.openChapter(player, chapter, 0) : b.openMain(player)));
        },
    });
    ctx.on("after.playerSpawn", (/** @type {any} */ ev) => g.onSpawn(ev.player, ev.initialSpawn === true, ctx.now()), "E");
    ctx.on("after.playerLeave", (/** @type {any} */ ev) => g.onLeave(ev.playerId), "E");
    ctx.every(RETRY_TICKS, "E handbook", (now) => g.tick(now), GIVE_OFFSET);
    ctx.onWorldLoad("E handbook", () => g.onWorldLoad(ctx.now()));
}
