// Stage-1 spike: what v0.1 registers in system.beforeEvents.startup — the photo-frame block component (§1) and the
// command set of §11 (S9). Shared by the gametest build (s1_entry.js) and the no-experiment probe (s1_noexp.js).
import {
    world, system, CommandPermissionLevel, CustomCommandStatus, CustomCommandSource, CustomCommandParamType, PlayerPermissionLevel,
} from "@minecraft/server";
import { FRAME_INTERACT } from "./s1_flags.js";

export const STARTUP_INFO = { component: null, commands: [], enums: [] };
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const ev = (tag, o) => console.warn(`FILMCAM_S1_EVENT ${tag} ${JSON.stringify(o)}`);

export const isAdmin = (p) => p.playerPermissionLevel === PlayerPermissionLevel.Operator || p.commandPermissionLevel >= CommandPermissionLevel.GameDirectors;
export const FRAME_LOG = [];

function probeWrite() {
    try { world.setDynamicProperty("filmcam_s1:cprobe", system.currentTick); return "write ok"; } catch (e) { return "write threw: " + err(e).slice(0, 80); }
}

function frameComponent() {
    const c = {
        onBreak(e) {
            let now;
            try { now = e.block.typeId; } catch (x) { now = "err " + err(x); }
            const o = {
                hook: "onBreak", tick: system.currentTick, at: e.block.location, blockNow: now,
                broken: e.brokenBlockPermutation?.type?.id, states: e.brokenBlockPermutation?.getAllStates?.(),
                entitySource: e.entitySource ? (e.entitySource.typeId === "minecraft:player" ? e.entitySource.name : e.entitySource.typeId) : undefined,
                blockDestructionSource: e.blockDestructionSource ? { type: e.blockDestructionSource.typeId, at: e.blockDestructionSource.location } : undefined,
                restricted: probeWrite(),
            };
            FRAME_LOG.push(o);
            ev("frame", o);
        },
    };
    if (FRAME_INTERACT) {
        c.onPlayerInteract = (e) => {
            const o = { hook: "onPlayerInteract", tick: system.currentTick, at: e.block.location, face: e.face, faceLocation: e.faceLocation, player: e.player?.name, restricted: probeWrite() };
            FRAME_LOG.push(o);
            ev("frame", o);
        };
    }
    return c;
}

function playerOf(origin) {
    const e = origin.sourceType === CustomCommandSource.NPCDialogue ? origin.initiator : (origin.sourceEntity ?? origin.initiator);
    try { return e && e.typeId === "minecraft:player" ? e : undefined; } catch { return undefined; }
}
const describe = (v) => {
    if (Array.isArray(v)) return v.map(describe);
    if (v && typeof v === "object" && "typeId" in v) { try { return v.typeId === "minecraft:player" ? `player:${v.name}` : v.typeId; } catch { return "entity?"; } }
    return v;
};

system.beforeEvents.startup.subscribe((s) => {
    try {
        s.blockComponentRegistry.registerCustomComponent("filmcam:photo_frame", frameComponent());
        STARTUP_INFO.component = { ok: true, hooks: FRAME_INTERACT ? ["onBreak", "onPlayerInteract"] : ["onBreak"] };
    } catch (e) { STARTUP_INFO.component = { ok: false, error: err(e) }; }

    // §11 commands (filmcam:status is main.js's): GameDirectors + our own isAdmin guard, /filmcam:fix at Any
    const r = s.customCommandRegistry;
    for (const [name, values] of [["filmcam:setting", ["telephoto", "capture"]], ["filmcam:value", ["on", "off", "light", "normal"]], ["filmcam:onoff", ["on", "off"]]]) {
        try { r.registerEnum(name, values); STARTUP_INFO.enums.push({ name, ok: true }); } catch (e) { STARTUP_INFO.enums.push({ name, ok: false, error: err(e) }); }
    }
    const GD = CommandPermissionLevel.GameDirectors;
    const defs = [
        [{ name: "filmcam:release", description: "Film Camera spike: release a player", permissionLevel: GD, cheatsRequired: false,
           mandatoryParameters: [{ type: CustomCommandParamType.PlayerSelector, name: "player" }] }, true],
        [{ name: "filmcam:inspect", description: "Film Camera spike: inspect the held item", permissionLevel: GD, cheatsRequired: false }, true],
        [{ name: "filmcam:set", description: "Film Camera spike: a setting", permissionLevel: GD, cheatsRequired: false,
           mandatoryParameters: [{ type: CustomCommandParamType.Enum, name: "filmcam:setting" }, { type: CustomCommandParamType.Enum, name: "filmcam:value" }] }, true],
        [{ name: "filmcam:debug", description: "Film Camera spike: debug", permissionLevel: GD, cheatsRequired: false,
           mandatoryParameters: [{ type: CustomCommandParamType.Enum, name: "filmcam:onoff" }] }, true],
        [{ name: "filmcam:fix", description: "Film Camera spike: restore yourself", permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false }, false],
    ];
    for (const [def, guarded] of defs) {
        try {
            r.registerCommand(def, (origin, ...args) => {
                const p = playerOf(origin);
                const o = { cmd: def.name, source: origin.sourceType, player: p?.name, admin: p ? isAdmin(p) : undefined, args: args.map(describe), tick: system.currentTick };
                if (guarded && p && !isAdmin(p)) {
                    ev("cmd", { ...o, result: "refused by isAdmin" });
                    system.run(() => { try { p.sendMessage({ translate: "filmcam.cmd.no_access" }); } catch { /* left */ } });
                    return { status: CustomCommandStatus.Failure, message: "filmcam spike: no access" };
                }
                ev("cmd", { ...o, result: "ran" });
                if (p) system.run(() => { try { p.sendMessage(`filmcam spike: ${def.name} ran`); } catch { /* left */ } });
                return { status: CustomCommandStatus.Success, message: `filmcam spike: ${def.name} ok ${JSON.stringify(o.args)}` };
            });
            STARTUP_INFO.commands.push({ name: def.name, ok: true, level: def.permissionLevel });
        } catch (e) { STARTUP_INFO.commands.push({ name: def.name, ok: false, error: err(e) }); }
    }
});
