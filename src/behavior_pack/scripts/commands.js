// Slash commands /filmcam:… — area E owns this file (docs/engine-plan.md); main.js calls registerCommands(registry, ctx)
// in system.beforeEvents.startup, AFTER the block components. They work WITHOUT cheats (cheatsRequired: false), so
// using them never turns achievements off.
//
//   /filmcam:status        players: the status page (a form); the server console: an English line
//   (P5, area E: release, inspect, set, book, frames, prune, debug — GameDirectors; fix — Any; spec §11)
//
// Verified on Prank Chest and in S9 (skill bedrock-addon-pipeline, references/pipeline.md §6; F30):
//  * registered in system.beforeEvents.startup; enum names need the namespace; parameters can't be
//    redefined on /reload (restart the server after changing them);
//  * the callbacks run in restricted (read-only) mode: writes, form.show and addItem go through system.run;
//  * a command a SCRIPT runs as a player (player.runCommand) is held neither to that player's permission
//    level nor to the cheats setting → every command checks isAdmin itself for a player source;
//  * a String parameter can't take "30" (lexed as a number) or "1:30" (split at ":"): use Float + an enum;
//  * enum values are NOT enforced (validate in the callback: 'Unknown word: %s'); @a/@p are refused even for
//    Operators with cheats off — player parameters take a name (or @s); an unknown name arrives as an empty array;
//  * CustomCommandResult.message is plain English for the console; players get translated chat/forms.
// Other areas are reached only through ENGINE (engine/registry.js) and ctx (engine/ctx.js).

import { CommandPermissionLevel, CustomCommandStatus, CustomCommandSource } from "@minecraft/server";
import { actionForm, show } from "./forms.js";
import { tr, lines, durationRaw, durationText, NS } from "./text.js";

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
 * @param {import("./engine/ctx.js").Ctx} ctx
 */
export function registerCommands(registry, ctx) {
    const base = { permissionLevel: CommandPermissionLevel.GameDirectors, cheatsRequired: false };
    const uptime = () => Math.max(0, ctx.now() - ctx.readyTick);
    const statusText = () => `Film Camera v${ctx.version}, running ${durationText(uptime())}`;
    /** The status page: title + body + buttons only, text from the RP lang files. @param {any} player */
    const openStatus = (player) => {
        if (!ctx.isAdmin(player)) return; // rights re-checked right before showing anything
        const body = lines(tr(`${NS}.status.version`, ctx.version), tr(`${NS}.status.uptime`, durationRaw(uptime())));
        show(actionForm(tr(`${NS}.status.title`), body, [{ text: tr(`${NS}.status.ok`) }]), player, (m) => ctx.log(m));
    };

    // Our own check on top of permissionLevel (script-run commands bypass it). Consoles, command blocks and NPC buttons
    // set up by operators pass.
    const register = (def, cb) => (REGISTERED.push(def), registry.registerCommand(def, (origin, ...args) => {
        const p = origin.sourceType === CustomCommandSource.NPCDialogue ? undefined : playerOf(origin);
        if (p && !ctx.isAdmin(p)) {
            ctx.run(() => ctx.chat(p, `${NS}.cmd.no_access`), "command refusal");
            return fail(undefined);
        }
        return cb(origin, ...args);
    }));

    register(
        { ...base, name: `${NS}:status`, description: "Film Camera: version and status" },
        (origin) => {
            const p = playerOf(origin);
            if (p) {
                ctx.run(() => openStatus(p), "status page");
                return ok(undefined);
            }
            return ok(statusText());
        },
    );
}
