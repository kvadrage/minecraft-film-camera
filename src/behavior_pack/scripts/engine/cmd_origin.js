// Film Camera — engine/cmd_origin.js: area E, who ran a /filmcam: command and what the engine gets back (spec §11
// Commands; F30). Pure: the CustomCommandSource / CustomCommandStatus values come in as parameters (scripts/commands.js
// passes the real enums), so node tests every source type (tests/unit/engine_book_cmd.test.mjs).
//
// Trust (engine/cmd_run.js checks isAdmin for every source that is not trusted):
//   Server (the console), Block (a command block), a non-player Entity (/execute as a mob — only an operator, a
//   command block or the console can run /execute) and NPCDialogue (an NPC button: its commands were written by an
//   operator in the NPC editor; the clicking player gets the answers) are TRUSTED — like a button wired to a command
//   block, which a Member may press too. A player (an Entity source whose entity is a player) is NEVER trusted: the
//   add-on checks its rights itself, because script-run commands bypass the engine's (verified). Any other source
//   type (a newer engine's) fails closed: its player, if any, is checked like a player; without one it is refused.
//   Area D's adminTake re-checks isAdmin of the player it hands a snapshot to whatever the source, so an NPC button
//   clicked by a Member that runs /filmcam:frames n is refused there ('rights' → 'Only operators can do this.').
//
// Results: a player who already got the answer in chat (translated, `told`) gets Success with NO message — a Failure
// without a message reaches a real client as a command_output with an empty message_id (bots, BDS 1.26.66.1: one empty
// red line next to our answer), while Success without a message sends no command_output at all (bots: nothing
// arrives). The console and command blocks keep Failure + the English line (their output, and a command block's
// redstone signal, follow the status).

/**
 * Who ran a command.
 * @typedef {{ player: any | undefined, kind: "player" | "npc" | "console" | "block" | "entity" | "unknown", trusted: boolean }} CmdSource
 *   player: the player who typed it (or clicked the NPC button); trusted: a source an operator set up (no rights check)
 * @typedef {{ ok: boolean, message?: string, told?: boolean }} CmdResult
 *   message: the console's English line (players: undefined); told: the player already got the answer in chat
 * @typedef {{ Block: string, Entity: string, NPCDialogue: string, Server: string }} SourceTypes CustomCommandSource
 * @typedef {{ Success: number, Failure: number }} StatusValues CustomCommandStatus
 */

/** @param {any} e @returns {any} a player, or undefined (a removed entity reads as none) */
function asPlayer(e) {
    try {
        return e && e.typeId === "minecraft:player" ? e : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The CmdSource of a CustomCommandOrigin.
 * @param {any} origin CustomCommandOrigin ({ sourceType, sourceEntity?, initiator?, sourceBlock? })
 * @param {SourceTypes} S the CustomCommandSource values
 * @returns {CmdSource}
 */
export function sourceOf(origin, S) {
    let t;
    try {
        t = origin?.sourceType;
    } catch {
        t = undefined;
    }
    if (t === S.Server) return { player: undefined, kind: "console", trusted: true };
    if (t === S.Block) return { player: undefined, kind: "block", trusted: true };
    if (t === S.NPCDialogue) return { player: asPlayer(origin.initiator), kind: "npc", trusted: true };
    if (t === S.Entity) {
        const p = asPlayer(origin.sourceEntity);
        return p ? { player: p, kind: "player", trusted: false } : { player: undefined, kind: "entity", trusted: true };
    }
    let p;
    try {
        p = asPlayer(origin?.sourceEntity) ?? asPlayer(origin?.initiator);
    } catch {
        p = undefined;
    }
    return { player: p, kind: "unknown", trusted: false };
}

/**
 * The CustomCommandResult for a handler's CmdResult.
 * @param {CmdResult | undefined} r
 * @param {CmdSource} src
 * @param {StatusValues} Status the CustomCommandStatus values
 * @returns {{ status: number, message?: string }}
 */
export function resultOf(r, src, Status) {
    if (!r) return { status: Status.Failure, message: "Film Camera: no answer" };
    if (src.player && r.told === true) return { status: Status.Success }; // answered in chat: no empty red line
    const status = r.ok ? Status.Success : Status.Failure;
    return r.message !== undefined ? { status, message: r.message } : { status };
}

/** The English line of a command whose handler threw (the failure itself is a ctx.error with the details). */
export const FAILED_MESSAGE = "Film Camera: that command failed, see the content log";
