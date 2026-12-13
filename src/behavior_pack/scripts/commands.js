// Slash commands /filmcam:… — operators only, and they work WITHOUT cheats (cheatsRequired: false),
// so using them never turns achievements off.
//
//   /filmcam:status        players: the status page (a form); the server console: an English line
//
// Verified on Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §6):
//  * registered in system.beforeEvents.startup; enum names need the namespace; parameters can't be
//    redefined on /reload (restart the server after changing them);
//  * the callbacks run in restricted (read-only) mode: writes, form.show and addItem go through system.run;
//  * a command a SCRIPT runs as a player (player.runCommand) is held neither to that player's permission
//    level nor to the cheats setting → every command checks isAdmin itself for a player source;
//  * a String parameter can't take "30" (lexed as a number) or "1:30" (split at ":"): use Float + an enum;
//  * CustomCommandResult.message is plain English for the console; players get translated chat/forms.

import { system, CommandPermissionLevel, CustomCommandStatus, CustomCommandSource } from "@minecraft/server";

/**
 * @typedef {{
 *   isAdmin: (player: any) => boolean,
 *   statusText: () => string,
 *   openStatus: (player: any) => void,
 *   errorMessage: (player: any, key: string) => void,
 * }} CommandHandlers
 */

const NS = "filmcam";

/** The command definitions as registered (the E2E tests check their permission and cheats flags). */
export const REGISTERED = [];

const ok = (message) => ({ status: CustomCommandStatus.Success, message });
const fail = (message) => ({ status: CustomCommandStatus.Failure, message });

/** The player who ran the command, if a player did (for an NPC button: the player who clicked it). */
function playerOf(origin) {
    const e = origin.sourceType === CustomCommandSource.NPCDialogue ? origin.initiator : (origin.sourceEntity ?? origin.initiator);
    try {
        return e && e.typeId === "minecraft:player" ? e : undefined;
    } catch {
        return undefined;
    }
}

/**
 * @param {any} registry StartupEvent.customCommandRegistry
 * @param {CommandHandlers} h
 */
export function registerCommands(registry, h) {
    const base = { permissionLevel: CommandPermissionLevel.GameDirectors, cheatsRequired: false };
    // Our own check on top of permissionLevel (script-run commands bypass it). Consoles, command blocks
    // and NPC buttons set up by operators pass.
    const register = (def, cb) => (REGISTERED.push(def), registry.registerCommand(def, (origin, ...args) => {
        const p = origin.sourceType === CustomCommandSource.NPCDialogue ? undefined : playerOf(origin);
        if (p && !h.isAdmin(p)) {
            system.run(() => h.errorMessage(p, `${NS}.cmd.no_access`));
            return fail(undefined);
        }
        return cb(origin, ...args);
    }));

    register(
        { ...base, name: `${NS}:status`, description: "Film Camera: version and status" },
        (origin) => {
            const p = playerOf(origin);
            if (p) {
                system.run(() => h.openStatus(p));
                return ok(undefined);
            }
            return ok(h.statusText());
        },
    );
}
