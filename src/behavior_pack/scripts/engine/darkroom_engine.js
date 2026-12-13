// Film Camera — engine/darkroom_engine.js: area C, the Darkroom Table (spec §8; phase P5).
// Owner: the viewer-and-darkroom agent (docs/engine-plan.md §11 C).
//
// install(ctx) builds the darkroom (engine/darkroom_flow.js: the film choice, page D1, [Change process or frames],
// [View negatives] through the viewers, [Discard the film]; engine/darkroom_job.js: the develop job in the shared
// work queue — one row or one P1 encode per step — and its re-validated commit into snapshot items) and implements
// ENGINE.darkroom.open(player, press). Without a film the handbook's darkroom chapter opens (ENGINE.book.openChapter).
// This file is the only one of the darkroom that touches @minecraft/server: the item names of the costs lines
// (ItemStack.localizationKey, so every language gets the game's own word) and world.getDay() for snap.dev.day.

import { ItemStack, world } from "@minecraft/server";
import * as forms from "../forms.js";
import { implement } from "./registry.js";
import { createDarkroom } from "./darkroom_flow.js";
import { getViewer } from "./viewer_engine.js";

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

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const dark = createDarkroom(ctx, { show: forms.show, actionForm: forms.actionForm, modalForm: forms.modalForm }, {
        viewer: () => getViewer(),
        nameOf,
        day: () => world.getDay(),
    });
    implement("darkroom", { open: (player, press) => dark.open(player, press) });
}
