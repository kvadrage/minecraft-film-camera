// Stage-1 spikes (docs/v0.1-SPEC.md §16) — throwaway, loaded only into the E2E test build by spikes/stage1/build.sh.
// Ops: console `scriptevent filmcam_s1:op {"id":N,"op":"…",…}` → log line `FILMCAM_S1 {"id":N,"op":…,"result"|"error":…}`.
// Big answers: FILMCAM_S1_PART lines. Events seen by the spike: an in-memory log (op "events"), some also printed live.
import { world, system, GameMode, Player, EquipmentSlot } from "@minecraft/server";
import * as gt from "@minecraft/server-gametest";
import { STARTUP_INFO, FRAME_LOG } from "./s1_startup.js";

export const say = (obj) => console.warn(`FILMCAM_S1 ${JSON.stringify(obj, (k, v) => (typeof v === "bigint" ? String(v) : v))}`);
export const live = (tag, obj) => console.warn(`FILMCAM_S1_EVENT ${tag} ${JSON.stringify(obj)}`);
export const dim = (id = "overworld") => world.getDimension(id);
export const r2 = (v) => Math.round(v * 100) / 100;
export const r3 = (v) => Math.round(v * 1000) / 1000;
export const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
export const vec = (v) => (v ? { x: r2(v.x), y: r2(v.y), z: r2(v.z) } : v);
export const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
export const FLOOR_Y = -61; // the flat E2E world: grass at -61, players stand at -60
export const Y = FLOOR_Y + 1;

export function sayParts(id, key, text, size = 3000) {
    const n = Math.ceil(text.length / size);
    for (let i = 0; i < n; i++) console.warn(`FILMCAM_S1_PART ${JSON.stringify({ id, key, i, n, s: text.slice(i * size, (i + 1) * size) })}`);
}

/** try a call, return {ok,v} or {ok:false,error} */
export function tryIt(fn) {
    try {
        const v = fn();
        return { ok: true, v };
    } catch (e) {
        return { ok: false, error: err(e) };
    }
}

// ── simulated players ─────────────────────────────────────────────────────────────────────────────
export const sims = new Map();
export function spawnSim(name, x, z, { yaw = 0, pitch = 0, y = Y, mode = GameMode.Survival, dimension = dim() } = {}) {
    const old = sims.get(name);
    if (old) { try { old.remove(); } catch { /* gone */ } }
    const s = gt.spawnSimulatedPlayer({ x: x + 0.5, y, z: z + 0.5, dimension }, name, mode);
    s.teleport({ x: x + 0.5, y, z: z + 0.5 }, { dimension, rotation: { x: pitch, y: yaw } });
    sims.set(name, s);
    return s;
}
export const player = (name) => (name ? sims.get(name) ?? world.getPlayers({ name })[0] : world.getPlayers()[0]);
export function mustPlayer(name) {
    const p = player(name);
    if (!p) throw new Error(`no player ${name}`);
    return p;
}
export const inv = (p) => p.getComponent("minecraft:inventory").container;
export const mainhand = (p) => p.getComponent("minecraft:equippable").getEquipmentSlot(EquipmentSlot.Mainhand);

export function fill(d, a, b, t) {
    for (let i = Math.min(a.x, b.x); i <= Math.max(a.x, b.x); i++)
        for (let j = Math.min(a.y, b.y); j <= Math.max(a.y, b.y); j++)
            for (let k = Math.min(a.z, b.z); k <= Math.max(a.z, b.z); k++) d.setBlockType({ x: i, y: j, z: k }, t);
}

/** deterministic payload: base64url characters (the W1/R1 alphabet), seed → same string */
export function payload(len, seed) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let s = seed >>> 0 || 1;
    let out = "";
    const chunk = [];
    for (let i = 0; i < len; i++) {
        s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
        chunk.push(A[s & 63]);
        if (chunk.length === 4096) { out += chunk.join(""); chunk.length = 0; }
    }
    return out + chunk.join("");
}
/** FNV-1a 32 over UTF-16 code units, as hex */
export function fnv(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
}
export function utf8len(str) {
    let n = 0;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        if (c < 0x80) n += 1;
        else if (c < 0x800) n += 2;
        else if (c >= 0xd800 && c < 0xdc00) { n += 4; i++; }
        else n += 3;
    }
    return n;
}

// ── event log ─────────────────────────────────────────────────────────────────────────────────────
export const EVENTS = [];
export function logEvent(kind, data) {
    EVENTS.push({ kind, tick: system.currentTick, ...data });
    if (EVENTS.length > 400) EVENTS.shift();
}
/** cancel rules set by ops: { interact: Set<blockTypeId>|"all", hurtFrom: Set<playerName>, itemUse: bool } */
export const CANCEL = { interact: null, interactEntity: false, hurtFrom: new Set(), itemUse: false, probeRestricted: true, probeMore: false };
const restrictedProbe = (p) => {
    if (!CANCEL.probeRestricted) return undefined;
    const t = (f) => { try { f(); return "ok"; } catch (e) { return "threw: " + err(e).slice(0, 70); } };
    const r = { worldDP: t(() => world.setDynamicProperty("filmcam_s1:probe", system.currentTick)) };
    if (p && CANCEL.probeMore) {
        r.playerDP = t(() => p.setDynamicProperty("filmcam_s1:probe", system.currentTick));
        r.addEffect = t(() => p.addEffect("night_vision", 20, { showParticles: false }));
        r.setTitle = t(() => p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }));
        r.slotDP = t(() => p.getComponent("minecraft:equippable").getEquipmentSlot("Mainhand").setDynamicProperty("filmcam_s1:probe", 1));
        r.isPermEnabled = t(() => p.inputPermissions.isPermissionCategoryEnabled(2));
        r.moveVec = t(() => p.inputInfo.getMovementVector());
        r.sneaking = t(() => p.isSneaking);
    }
    return r;
};
const itemInfo = (it) => (it ? { typeId: it.typeId, amount: it.amount, dp: it.getDynamicPropertyIds().length } : undefined);
const nameOf = (e) => { try { return e?.typeId === "minecraft:player" ? e.name : e?.typeId; } catch { return "?"; } };

function sub(sig, name, fn, opts) {
    try {
        if (!sig) { logEvent("no-signal", { name }); return; }
        opts ? sig.subscribe(fn, opts) : sig.subscribe(fn);
    } catch (e) { console.warn(`FILMCAM_S1_SUBSCRIBE_FAIL ${name} ${err(e)}`); }
}
const A = world.afterEvents, B = world.beforeEvents;
sub(B.itemUse, "before.itemUse", (ev) => {
    logEvent("before.itemUse", { player: ev.source.name, item: itemInfo(ev.itemStack), restricted: restrictedProbe(ev.source) });
    if (CANCEL.itemUse) ev.cancel = true;
});
sub(A.itemUse, "after.itemUse", (ev) => logEvent("after.itemUse", { player: ev.source.name, item: itemInfo(ev.itemStack) }));
sub(B.playerInteractWithBlock, "before.interactBlock", (ev) => {
    const t = ev.block.typeId;
    const cancel = CANCEL.interact === "all" || (CANCEL.interact instanceof Set && CANCEL.interact.has(t));
    logEvent("before.interactBlock", {
        player: ev.player.name, block: t, at: ev.block.location, face: ev.blockFace, faceLocation: vec(ev.faceLocation),
        isFirstEvent: ev.isFirstEvent, item: itemInfo(ev.itemStack), cancel, restricted: restrictedProbe(ev.player),
    });
    if (cancel) ev.cancel = true;
});
sub(A.playerInteractWithBlock, "after.interactBlock", (ev) => logEvent("after.interactBlock", {
    player: ev.player.name, block: ev.block.typeId, at: ev.block.location, face: ev.blockFace, isFirstEvent: ev.isFirstEvent,
    item: itemInfo(ev.itemStack), before: itemInfo(ev.beforeItemStack),
}));
sub(B.playerInteractWithEntity, "before.interactEntity", (ev) => {
    logEvent("before.interactEntity", { player: ev.player.name, target: nameOf(ev.target), item: itemInfo(ev.itemStack) });
    if (CANCEL.interactEntity) ev.cancel = true;
});
sub(B.playerBreakBlock, "before.breakBlock", (ev) => logEvent("before.breakBlock", { player: ev.player.name, block: ev.block.typeId, at: ev.block.location }));
sub(A.playerBreakBlock, "after.breakBlock", (ev) => logEvent("after.breakBlock", {
    player: ev.player.name, broken: ev.brokenBlockPermutation.type.id, states: ev.brokenBlockPermutation.getAllStates(), at: ev.block.location,
}));
sub(A.playerPlaceBlock, "after.placeBlock", (ev) => logEvent("after.placeBlock", {
    player: ev.player.name, block: ev.block.typeId, at: ev.block.location, states: ev.block.permutation.getAllStates(),
}));
sub(A.blockExplode, "after.blockExplode", (ev) => logEvent("after.blockExplode", { block: ev.explodedBlockPermutation.type.id, at: ev.block.location }));
sub(B.entityHurt, "before.entityHurt", (ev) => {
    const src = ev.damageSource?.damagingEntity;
    const from = nameOf(src);
    const cancel = !!(src && src.typeId === "minecraft:player" && CANCEL.hurtFrom.has(src.name));
    logEvent("before.entityHurt", { hurt: nameOf(ev.hurtEntity), damage: ev.damage, cause: ev.damageSource?.cause, from, cancel });
    if (cancel) ev.cancel = true;
});
sub(A.entityHurt, "after.entityHurt", (ev) => logEvent("after.entityHurt", {
    hurt: nameOf(ev.hurtEntity), damage: ev.damage, cause: ev.damageSource?.cause, from: nameOf(ev.damageSource?.damagingEntity),
}));
sub(B.effectAdd, "before.effectAdd", (ev) => {
    if (ev.entity.typeId !== "minecraft:player") return;
    logEvent("before.effectAdd", { player: ev.entity.name, effect: ev.effectType, duration: ev.duration, ours: OURS.adding });
});
sub(A.effectAdd, "after.effectAdd", (ev) => {
    let e = {};
    try { e = { typeId: ev.effect.typeId, duration: ev.effect.duration, amplifier: ev.effect.amplifier, displayName: ev.effect.displayName }; } catch (x) { e = { error: err(x) }; }
    logEvent("after.effectAdd", { player: nameOf(ev.entity), ...e, ours: OURS.adding });
}, { entityTypes: ["minecraft:player"] });
sub(A.weatherChange, "after.weatherChange", (ev) => {
    const o = { dimension: ev.dimension, newWeather: ev.newWeather, previousWeather: ev.previousWeather, tick: system.currentTick, loaded: LOADED.at };
    logEvent("after.weatherChange", o);
    live("weatherChange", o);
});
sub(A.playerHotbarSelectedSlotChange, "after.slotChange", (ev) => logEvent("after.slotChange", {
    player: ev.player.name, from: ev.previousSlotSelected, to: ev.newSlotSelected, item: itemInfo(ev.itemStack),
}));
sub(A.playerInventoryItemChange, "after.invChange", (ev) => logEvent("after.invChange", {
    player: ev.player.name, slot: ev.slot, inv: ev.inventoryType, before: itemInfo(ev.beforeItemStack), after: itemInfo(ev.itemStack),
}));
sub(A.playerInputPermissionCategoryChange, "after.inputPerm", (ev) => logEvent("after.inputPerm", { player: ev.player.name, category: ev.category, enabled: ev.enabled }));
sub(A.entityItemPickup, "after.itemPickup", (ev) => logEvent("after.itemPickup", { entity: nameOf(ev.entity), items: (ev.items ?? []).map(itemInfo) }));
sub(A.entityItemDrop, "after.itemDrop", (ev) => logEvent("after.itemDrop", { entity: nameOf(ev.entity), item: itemInfo(ev.itemEntity?.getComponent?.("minecraft:item")?.itemStack) }));
sub(A.playerSpawn, "after.playerSpawn", (ev) => logEvent("after.playerSpawn", { player: ev.player.name, initial: ev.initialSpawn }));
sub(A.entityDie, "after.entityDie", (ev) => logEvent("after.entityDie", { dead: nameOf(ev.deadEntity) }));

/** our own addEffect marker (S4: is beforeEvents.effectAdd raised synchronously inside our call?) */
export const OURS = { adding: false };

// ── startup: block custom component + spike commands (S9) ─────────────────────────────────────────
export const STARTUP = STARTUP_INFO;
export { FRAME_LOG };
export const LOADED = { at: undefined };

// ── ops ───────────────────────────────────────────────────────────────────────────────────────────
export const OPS = {
    ping: () => ({ tick: system.currentTick, players: world.getAllPlayers().map((p) => p.name), loadedAt: LOADED.at }),
    events(o) {
        const out = o.kinds ? EVENTS.filter((e) => o.kinds.some((k) => e.kind.includes(k))) : [...EVENTS];
        if (o.clear !== false) EVENTS.length = 0;
        return out;
    },
    clearEvents() { EVENTS.length = 0; return "ok"; },
    cancel(o) {
        if ("interact" in o) CANCEL.interact = o.interact === "all" ? "all" : o.interact ? new Set(o.interact) : null;
        if ("hurtFrom" in o) CANCEL.hurtFrom = new Set(o.hurtFrom ?? []);
        if ("itemUse" in o) CANCEL.itemUse = !!o.itemUse;
        if ("interactEntity" in o) CANCEL.interactEntity = !!o.interactEntity;
        if ("probeRestricted" in o) CANCEL.probeRestricted = !!o.probeRestricted;
        if ("probeMore" in o) CANCEL.probeMore = !!o.probeMore;
        return { interact: CANCEL.interact instanceof Set ? [...CANCEL.interact] : CANCEL.interact, hurtFrom: [...CANCEL.hurtFrom], itemUse: CANCEL.itemUse };
    },
    sim(o) {
        const s = spawnSim(o.name, o.x, o.z, { yaw: o.yaw ?? 0, pitch: o.pitch ?? 0, y: o.y ?? Y, mode: o.mode ?? GameMode.Survival });
        return { name: s.name, id: s.id, loc: vec(s.location), perm: s.playerPermissionLevel, cmd: s.commandPermissionLevel };
    },
    tp(o) {
        const p = mustPlayer(o.player);
        p.teleport(o.at, { dimension: dim(o.dim ?? "overworld"), rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        return { loc: vec(p.location), head: vec(p.getHeadLocation()), rot: p.getRotation() };
    },
    removeSims() {
        const n = sims.size;
        for (const s of sims.values()) { try { s.remove(); } catch { /* gone */ } }
        sims.clear();
        return n;
    },
    cmd(o) {
        const p = o.player ? mustPlayer(o.player) : undefined;
        return (o.cmds ?? [o.c]).map((c) => {
            try { const r = (p ?? dim(o.dim ?? "overworld")).runCommand(c); return { c, success: r.successCount }; } catch (e) { return { c, error: err(e) }; }
        });
    },
    startup: () => STARTUP,
    frameLog(o) { const out = [...FRAME_LOG]; if (o.clear !== false) FRAME_LOG.length = 0; return out; },
};

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_s1:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: "bad json: " + err(e) }); return; }
    const f = OPS[o.op];
    if (!f) { say({ id: o.id, op: o.op, error: "unknown op " + o.op }); return; }
    system.run(async () => {
        try {
            const result = await f(o, o.id);
            say({ id: o.id, op: o.op, tick: system.currentTick, result });
        } catch (e) {
            say({ id: o.id, op: o.op, error: err(e), stack: String(e?.stack ?? "").slice(0, 400) });
        }
    });
});

world.afterEvents.worldLoad.subscribe(() => {
    LOADED.at = system.currentTick;
    system.runTimeout(() => console.warn(`FILMCAM_S1_LOADED ${JSON.stringify({ tick: system.currentTick, startup: STARTUP })}`), 20);
});

export { world, system, Player };
