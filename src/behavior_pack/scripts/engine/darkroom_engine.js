// Film Camera — engine/darkroom_engine.js: area C, the Darkroom Table (spec §8; phase P5).
// Owner: the viewer-and-darkroom agent (docs/engine-plan.md §11 C).
//
// install(ctx) builds the darkroom (engine/darkroom_flow.js: the film choice, page D1, [Change process or frames],
// [View negatives] through the viewers, [Discard the film]; engine/darkroom_job.js: the develop job in the shared
// work queue — one small step at a time — and its re-validated commit into snapshot items) and implements
// ENGINE.darkroom.open(player, press) and .status() (what the last picture cost). Without a film the handbook's darkroom chapter opens (ENGINE.book.openChapter).
// This file is the only one of the darkroom that touches @minecraft/server: the item names of the costs lines
// (ItemStack.localizationKey, so every language gets the game's own word), world.getDay() for snap.dev.day, and the
// player's inventory cursor at the commit (minecraft:cursor_inventory, F41: an item carried there comes back into
// the inventory when the screen closes, so the commit keeps a slot free for it — else vanilla would drop it).
// The damage log (frames whose record does not decode) is the viewers' (viewer_engine.js damageLog).

import { ItemStack, world } from "@minecraft/server";
import * as forms from "../forms.js";
import { implement } from "./registry.js";
import { createDarkroom } from "./darkroom_flow.js";
import { getViewer, damageLog } from "./viewer_engine.js";

/** item id → lang key, filled lazily (new ItemStack only after the world loaded: never in install). @type {Map<string, string>} */
const names = new Map();

/**
 * The lang key of an item's name (vanilla dyes, lapis, our developers): ItemStack.localizationKey, else the id.
 * @param {string} typeId
 */
export function nameOf(typeId) {
    let k = names.get(typeId);
    if (k === undefined) {
        try {
            k = new ItemStack(typeId, 1).localizationKey;
        } catch {
            k = typeId;
        }
        names.set(typeId, k);
    }
    return k;
}

/**
 * Items on the player's inventory cursor: 1 while the inventory screen holds one there, else 0 (throws if the
 * component can't be read; the darkroom then counts 0 and logs it). Exported for the E2E (a sim's cursor reads 0).
 * @param {import("@minecraft/server").Player} player
 */
export function carriedCount(player) {
    const cursor = player.getComponent("minecraft:cursor_inventory");
    return cursor && cursor.item ? 1 : 0;
}

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const dark = createDarkroom(ctx, { show: forms.show, actionForm: forms.actionForm, modalForm: forms.modalForm }, {
        viewer: () => getViewer(),
        nameOf,
        day: () => world.getDay(),
        damaged: damageLog,
        carried: (player) => carriedCount(player),
    });
    implement("darkroom", { open: (player, press) => dark.open(player, press), status: () => dark.status() });
}
