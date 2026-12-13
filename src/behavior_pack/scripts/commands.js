// Slash commands /filmcam:… — area E owns this file (docs/engine-plan.md); main.js calls registerCommands(registry, ctx)
// in system.beforeEvents.startup, AFTER the block components. They work WITHOUT cheats (cheatsRequired: false), so
// using them never turns achievements off. What each command does lives in engine/cmd_run.js (node-tested); this file
// registers them and turns the engine's CustomCommandOrigin into a source (spec §11 Commands):
//
//   GameDirectors (operators):
//   /filmcam:status                  players: the status page (a form); the server console: one English line
//   /filmcam:release <player>        lower that player's camera (ENGINE.viewfinder.release)
//   /filmcam:inspect                 the held item's data: schema, bytes per property, its roll in the film store
//   /filmcam:set [setting] [value]   the world settings (captionCoords | captureLoad; on | off | normal | light)
//   /filmcam:book [player]           a Camera Handbook (a full inventory gets it when there is room)
//   /filmcam:frames [n]              the Photo Frames with a snapshot; n takes that snapshot (ENGINE.frames.adminTake)
//   /filmcam:prune [hours]           the film store's prune: a dry run, or delete rolls unseen that long (ENGINE.film.prune)
//   /filmcam:debug <on|off>          the debug log (memory only)
//   Any (everyone, F30):
//   /filmcam:fix                     restore your own view after a glitch (ENGINE.viewfinder.fix), once per second
//
// Verified on Prank Chest and in S9 (skill bedrock-addon-pipeline, references/pipeline.md §6; F30):
//  * registered in system.beforeEvents.startup; enum names need the namespace; an Enum parameter's name is its enum's
//    name; parameters can't be redefined on /reload (restart the server after changing them);
//  * the callbacks run in restricted (read-only) mode: writes, form.show and addItem go through system.run (ctx.run);
//  * a command a SCRIPT runs as a player (player.runCommand) is held neither to that player's permission level nor to
//    the cheats setting → every GameDirectors command checks isAdmin itself for a player source (engine/cmd_run.js);
//  * a String parameter can't take "30" (lexed as a number) or "1:30" (split at ":"): hours are a Float;
//  * enum values are NOT enforced (validated in the callback: 'Unknown word: %s'); @a/@p are refused even for
//    Operators with cheats off — player parameters take a name (or @s); an unknown name arrives as an empty array;
//  * CustomCommandResult.message is plain English for the console; players get translated chat/forms.
// Other areas are reached only through ENGINE (engine/registry.js) and ctx (engine/ctx.js).

import { CommandPermissionLevel, CustomCommandParamType, CustomCommandStatus, CustomCommandSource } from "@minecraft/server";
import { show, actionForm } from "./forms.js";
import { settingWords, valueWords } from "./core/settings.js";
import { createCommands, SETTING_ENUM, VALUE_ENUM, ONOFF_ENUM } from "./engine/cmd_run.js";
import { handbook } from "./engine/book.js";

/** The command definitions as registered (the E2E tests check their permission levels, cheats flags and parameters). */
export const REGISTERED = [];

/** @param {{ ok: boolean, message?: string } | undefined} r */
function result(r) {
    const status = r && r.ok ? CustomCommandStatus.Success : CustomCommandStatus.Failure;
    return r && r.message !== undefined ? { status, message: r.message } : { status };
}

/** @param {any} e @returns {any} a player, or undefined */
function asPlayer(e) {
    try {
        return e && e.typeId === "minecraft:player" ? e : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Who ran it (engine/cmd_run.js CmdSource). An NPC button: the player who clicked it, trusted (an operator set it up);
 * the console, a command block, a non-player entity (/execute): no player, trusted; a player: checked.
 * @param {any} origin CustomCommandOrigin
 * @returns {import("./engine/cmd_run.js").CmdSource}
 */
export function sourceOf(origin) {
    const t = origin.sourceType;
    if (t === CustomCommandSource.NPCDialogue) return { player: asPlayer(origin.initiator), kind: "npc", trusted: true };
    if (t === CustomCommandSource.Entity) {
        const p = asPlayer(origin.sourceEntity);
        return p ? { player: p, kind: "player", trusted: false } : { player: undefined, kind: "entity", trusted: true };
    }
    if (t === CustomCommandSource.Block) return { player: undefined, kind: "block", trusted: true };
    return { player: undefined, kind: "console", trusted: true };
}

/**
 * @param {any} registry StartupEvent.customCommandRegistry
 * @param {import("./engine/ctx.js").Ctx} ctx
 */
export function registerCommands(registry, ctx) {
    const h = createCommands(ctx, { ui: { show, actionForm }, handbook });
    const features = ctx.settings.features;
    registry.registerEnum(SETTING_ENUM, settingWords(features));
    registry.registerEnum(VALUE_ENUM, valueWords(features));
    registry.registerEnum(ONOFF_ENUM, ["on", "off"]);
    const op = { permissionLevel: CommandPermissionLevel.GameDirectors, cheatsRequired: false };
    /**
     * @param {any} def the CustomCommand definition
     * @param {(src: import("./engine/cmd_run.js").CmdSource, ...args: any[]) => { ok: boolean, message?: string }} cb
     */
    const register = (def, cb) => {
        REGISTERED.push(def);
        registry.registerCommand(def, (/** @type {any} */ origin, /** @type {any[]} */ ...args) => {
            try {
                return result(cb(sourceOf(origin), ...args));
            } catch (e) {
                ctx.error(`command ${def.name}`, e);
                return { status: CustomCommandStatus.Failure };
            }
        });
    };
    const player = { name: "player", type: CustomCommandParamType.PlayerSelector };

    register({ ...op, name: "filmcam:status", description: "Film Camera: status (version, cameras, queue, film store, frames, settings)" },
        (src) => h.status(src));
    register({ ...op, name: "filmcam:release", description: "Film Camera: lower a player's camera", mandatoryParameters: [player] },
        (src, targets) => h.release(src, targets));
    register({ ...op, name: "filmcam:inspect", description: "Film Camera: the data on the item in your hand" },
        (src) => h.inspect(src));
    register({
        ...op, name: "filmcam:set", description: "Film Camera: show or change a world setting",
        optionalParameters: [{ name: SETTING_ENUM, type: CustomCommandParamType.Enum }, { name: VALUE_ENUM, type: CustomCommandParamType.Enum }],
    }, (src, setting, value) => h.set(src, setting, value));
    register({ ...op, name: "filmcam:book", description: "Film Camera: give a Camera Handbook (to you or a player)", optionalParameters: [player] },
        (src, targets) => h.book(src, targets));
    register({
        ...op, name: "filmcam:frames", description: "Film Camera: list the Photo Frames with a snapshot; n takes that snapshot",
        optionalParameters: [{ name: "n", type: CustomCommandParamType.Integer }],
    }, (src, n) => h.frames(src, n));
    register({
        ...op, name: "filmcam:prune", description: "Film Camera: list old unseen film (dry run), or delete rolls unseen for at least that many hours",
        optionalParameters: [{ name: "hours", type: CustomCommandParamType.Float }],
    }, (src, hours) => h.prune(src, hours));
    register({
        ...op, name: "filmcam:debug", description: "Film Camera: debug log on or off (until the next restart)",
        mandatoryParameters: [{ name: ONOFF_ENUM, type: CustomCommandParamType.Enum }],
    }, (src, word) => h.debug(src, word));
    register({ permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false, name: "filmcam:fix", description: "Film Camera: restore your view if the camera left it wrong" },
        (src) => h.fix(src));
}
