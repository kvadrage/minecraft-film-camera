// Film Camera — engine/capture_env.js: area B's window onto @minecraft/server (docs/engine-plan.md §2, B).
// The only B module that imports the game API: everything else of B (capture_area.js, capture_world.js,
// film_area.js) takes this environment as a parameter, so node:test loads those with a fake one
// (tests/unit/engine_capture*.test.mjs, engine_film*.test.mjs). ctx covers the rest (items, store, queue, actionbar).
//
// What ctx doesn't offer and B needs:
//  * the world clock of the shutter tick (spec §6 step 2): time of day, day, moon phase, absolute time;
//  * new item stacks of a plain type (the Film Roll an eject of an unshot roll gives back, spec §7);
//  * whether a block type exists on this server (a ray's excludeTypes may name only known ids);
//  * the forms layer (scripts/forms.js: the eject confirmation, swappable by the E2E's scripted player);
//  * the entity types a camera never sees (ctx.js NOT_VISIBLE_TYPES) for capture_world.js cameraEntities (the query of
//    engine/entities.js, shared with ctx.visibleEntities; spectators filtered in JavaScript: excludeGameModes drops
//    every mob, F45);
//  * the StructureManager and its save mode "Memory": copies of far land that is loaded but asleep (engine/far_reader.js).

import { world, ItemStack, BlockTypes, StructureSaveMode } from "@minecraft/server";
import { show, messageForm } from "../forms.js";
import { NOT_VISIBLE_TYPES } from "./ctx.js";

/**
 * @typedef {Object} CaptureEnv
 * @property {() => number} timeOfDay world.getTimeOfDay() (0..23999)
 * @property {() => number} day world.getDay()
 * @property {() => number} moonPhase world.getMoonPhase() (0 full … 7)
 * @property {() => number} absoluteTime world.getAbsoluteTime()
 * @property {(typeId: string, amount: number) => any} newItem new ItemStack(typeId, amount)
 * @property {(typeId: string) => boolean} blockTypeExists BlockTypes.get(typeId) !== undefined
 * @property {(form: any, player: any, log?: (m: string) => void) => Promise<any>} show scripts/forms.js show
 * @property {(title: any, body: any, b1: any, b2: any) => any} messageForm scripts/forms.js messageForm
 * @property {() => number} rng values in [0, 1) (roll and camera ids)
 * @property {readonly string[]} [hiddenEntityTypes] entity types a photo never shows (items, orbs, projectiles …)
 * @property {() => import("./far_reader.js").FarStructures | undefined} [structures] what far land is read with; undefined:
 *   this game has none (every picture is then taken without far land)
 * @property {"photo" | "plan"} [photoCore] tests only: the core to shoot with in place of capture_world.js PHOTO_CORE
 * @property {typeof import("../core/codec.js").encodeFilmRecord} [encodeFilmRecord] tests only: a writer of the film's record that fails
 */

/** @type {CaptureEnv} */
export const MC_ENV = Object.freeze({
    timeOfDay: () => world.getTimeOfDay(),
    day: () => world.getDay(),
    moonPhase: () => Number(world.getMoonPhase()),
    absoluteTime: () => world.getAbsoluteTime(),
    newItem: (/** @type {string} */ typeId, /** @type {number} */ amount) => new ItemStack(typeId, amount),
    blockTypeExists: (/** @type {string} */ typeId) => {
        try {
            return BlockTypes.get(typeId) !== undefined;
        } catch {
            return false;
        }
    },
    show,
    messageForm,
    rng: () => Math.random(),
    hiddenEntityTypes: NOT_VISIBLE_TYPES,
    structures: () => (world.structureManager ? { manager: world.structureManager, saveMode: StructureSaveMode.Memory } : undefined),
});
