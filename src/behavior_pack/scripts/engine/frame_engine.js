// Film Camera — engine/frame_engine.js: area D, Photo Frames (spec §10; decisions 10, 14, 16, 19, 20, 22; phase P5).
// main.js installs it (after the darkroom, before the settings). This file is only the Minecraft side: the two calls ctx
// doesn't offer — the dimensions by id (the poll has no player to ask) and new ItemStacks (the frame item of a pop).
// Everything else lives in engine/frame_logic.js (no @minecraft/server import; tests/unit/engine_frames.test.mjs):
// ENGINE.frames tap / onBreak / take / adminTake over core/frames.js commitFrame, the break guard, the support check,
// the poll, the adoption of an orphan record, the WallRenderer hook (engine/frame_wall.js, NullWallRenderer in v0.1).

import { world, ItemStack } from "@minecraft/server";
import { install as installFrames } from "./frame_logic.js";

/** @type {Map<string, import("@minecraft/server").Dimension | null>} */
const dimensions = new Map();

/**
 * world.getDimension by the id a frame key stores ("minecraft:overworld"), cached; null for an unknown id. Called only
 * in normal play (after the world loaded), never at install.
 * @param {string} id
 */
function dimension(id) {
    if (dimensions.has(id)) return dimensions.get(id) ?? undefined;
    let d = null;
    for (const name of [id, id.replace(/^minecraft:/, "")]) {
        try {
            d = world.getDimension(name);
            break;
        } catch { /* try the short name */ }
    }
    if (d) dimensions.set(id, d);
    return d ?? undefined;
}

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    installFrames(ctx, {
        dimension,
        newItem: (typeId, amount) => new ItemStack(typeId, amount),
    });
}
