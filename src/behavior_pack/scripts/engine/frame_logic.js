// Film Camera — engine/frame_logic.js: area D, Photo Frames (spec §10; decisions 10, 14, 16, 19, 20, 22; phase P5).
// No @minecraft/server import at runtime: everything goes through ctx and a small Minecraft adapter (FrameMc: the
// dimensions and new ItemStacks, built by engine/frame_engine.js), so tests/unit/engine_frames.test.mjs drives it with
// fakes. engine/frame_engine.js is the thin install that main.js calls.
//
// The record is the single source of truth (core/frames.js). Every change goes through core commitFrame — one
// synchronous read → check → mutate — with the FrameEnv built here on ctx: ctx.items.give for deliveries (the
// decision-14 leftover rule: nothing is dropped), ctx.items.clearSlot for a hang, ctx.items.newSnapshot to turn a record
// back into an item, and dimension.spawnItem ONLY for the two drop exceptions (decision 19: removed with no player or a
// leftover at the break; decision 22: lost support) plus the frame item of a pop. A snapshot that can't be spawned
// keeps its record ("kept"), and so does one nobody near could take ("waiting"): the poll hands it to a player who comes.
//
// ENGINE.frames (registry.js):
//   tap(player, press)       the press engine (a press on our frame, any item or none): commitFrame tap → hang, the
//                            viewer (ENGINE.viewer.openFrame with [Take the snapshot] unless view-only), a hint, a pop
//   onBreak(e)               the filmcam:photo_frame component (every removal path but setPermutation, F29): deliver to
//                            entitySource or drop at the frame centre; replaced by itself → the record stays
//   take(player, key, ident) C's frame viewer [Take the snapshot]: the identity the viewer showed → true if taken
//   adminTake(player, key)   E's /filmcam:frames n (E maps n → key with core frameList(ctx.frames)): the operator's take,
//                            no game-mode or identity check, but isAdmin is re-checked here (script-run commands bypass
//                            rights: a caller that skipped its own guard gets "rights"); E answers the player from the
//                            FrameResult. Call it in normal mode (ctx.run): command callbacks are read-only.
//                            For a key whose record this version cannot read (core Frames.unreadable — E reaches such
//                            keys only through frameList's `unreadable` option, where the list says so) there is no
//                            snapshot to take: the operator's "n" DELETES that record ("cleared").
// A record this version cannot read (a later version's after a return to this one) is never changed by play (core/
// frames.js header): a tap says 'This frame needs a newer Film Camera version' and nothing is hung over it, its look is
// not repaired, a break or a lost support leaves the record where it is (the breaker reads 'The snapshot stays here for
// a newer version'; the frame item drops as usual).
// Events: before.playerBreakBlock (a full frame + no free slot → cancel + 'Make room in your inventory'),
// after.playerBreakBlock / after.blockExplode (1 tick later: the side neighbours of each removed block — a frame that
// hung on it pops), after.playerPlaceBlock (a frame placed where a record outlived its block adopts it at once).
// Periodic: the poll, 8 records per 40 ticks round-robin (loaded chunks only; a wrong reading is re-read 5 ticks later,
// the second one ≥ 3 ticks apart removes the record by the no-player path, once a player who can take it is within
// TAKER_NEAR blocks; a record known to wait is looked at every round while somebody is near). The poll and the support check act with no
// player nearby: a write the engine refuses there (a loaded chunk that is not ticking, S16) makes the frame "unknown"
// for that round (counted in stats.deferred, no ctx.error), like an unloaded chunk.
// Fail safe: every handler is isolated (the dispatcher, ctx.every, ctx.run and this module's own try/catch); one frame's
// failure is a recorded ctx.error, never another player's or the tick's problem.

import { ENGINE, implement } from "./registry.js";
import {
    FRAME_BLOCK, MSG, TAKER_NEAR, POLL_EVERY_TICKS, WRONG_READING_GAP, breakGuard, clampPic, commitFrame, frameKey, identityOf,
    isSnapshotType, isViewOnly, neighbourFrames, nextPollKeys, parseFrameKey,
} from "../core/frames.js";
import { wallRenderer } from "./frame_wall.js";

/**
 * @typedef {import("../core/frames.js").Frames} Frames
 * @typedef {import("../core/frames.js").FramePos} FramePos
 * @typedef {import("../core/frames.js").FrameOp} FrameOp
 * @typedef {import("../core/frames.js").FrameEnv} FrameEnv
 * @typedef {import("../core/frames.js").FrameResult} FrameResult
 * @typedef {import("../core/frames.js").FrameRecord} FrameRecord
 * @typedef {import("../core/frames.js").Identity} Identity
 * @typedef {import("../core/frames.js").PlayerReading} PlayerReading
 * @typedef {import("../core/frames.js").SlotReading} SlotReading
 * @typedef {import("../core/frames.js").SnapshotItem} SnapshotItem
 * @typedef {import("./registry.js").PressInfo} PressInfo
 * @typedef {import("./frame_wall.js").WallRenderer} WallRenderer
 * @typedef {{ x: number, y: number, z: number }} Vec3
 */
/**
 * The slice of ctx this module uses (engine/ctx.js; a fake in the unit tests).
 * @typedef {Object} FramesCtx
 * @property {boolean} ready
 * @property {Frames} frames
 * @property {() => number} now
 * @property {(name: string, fn: (...args: any[]) => void, tag?: string) => () => void} on
 * @property {(ticks: number, tag: string, fn: (now: number) => void, offset?: number) => void} every
 * @property {(fn: () => void, tag?: string) => unknown} run
 * @property {(ticks: number, fn: () => void, tag?: string) => unknown} later
 * @property {(m: string) => void} log
 * @property {(m: string) => void} [dbg] only while /filmcam:debug is on
 * @property {(where: string, err: unknown) => void} error
 * @property {(id: string) => any} playerById
 * @property {() => any[]} players
 * @property {(p: any) => boolean} isSpectator
 * @property {(p: any) => boolean} valid
 * @property {(p: any) => boolean} isAdmin
 * @property {(p: any) => PlayerReading} playerReading
 * @property {(p: any) => any} session
 * @property {(p: any, key: string, args?: any[], opts?: any) => void} msg
 * @property {(dimension: any, location: Vec3, id: string, opts?: any) => void} soundAt
 * @property {FramesItems} items
 */
/**
 * @typedef {Object} FramesItems
 * @property {(p: any, i: number) => any} slot
 * @property {(s: any) => string | undefined} typeOf
 * @property {(s: any) => { snap: unknown, pic: unknown }} readSnapshot
 * @property {(item: SnapshotItem) => any} newSnapshot
 * @property {(p: any, stack: any) => boolean} give
 * @property {(p: any) => boolean} hasFreeSlot
 * @property {(p: any, i: number, expect: (slot: any) => boolean) => boolean} clearSlot
 */
/**
 * The Minecraft calls ctx doesn't offer (engine/frame_engine.js builds it from @minecraft/server).
 * @typedef {Object} FrameMc
 * @property {(id: string) => any} dimension  world.getDimension (cached); undefined for an unknown id
 * @property {(typeId: string, amount: number) => any} newItem  new ItemStack(typeId, amount)
 */

/** The block states of filmcam:photo_frame (tools/gen-content.mjs). */
export const PIC_STATE = "filmcam:pic";
export const FACE_STATE = "minecraft:block_face";
/** The support check after a player's break or an explosion runs this many ticks later (spec §10). */
export const SUPPORT_DELAY_TICKS = 1;
/** Neighbour reads of the support check per tick (a big explosion is spread over a few ticks). */
export const SUPPORT_READS_PER_TICK = 256;
/** A wrong reading of the poll is read again this many ticks later (the second one ≥ WRONG_READING_GAP apart). */
export const RECHECK_TICKS = WRONG_READING_GAP + 2;
/** The poll's offset in its 40-tick period (spreads it away from the other areas' periodic tasks). */
export const POLL_OFFSET = 23;
/** The break guard's 'Make room in your inventory' at most this often per player (a held break repeats the event). */
export const GUARD_MSG_TICKS = 20;
/** The sounds of the AB messages commitFrame returns (spec §13: inv.full random.click 0.6; frame.* none). */
export const MSG_OPTS = Object.freeze(/** @type {Readonly<Record<string, Readonly<{ sound?: string, pitch?: number }>>>} */ ({
    [MSG.invFull]: Object.freeze({ sound: "random.click", pitch: 0.6 }),
}));
/** No identity at all: matches no snapshot (a stale or unreadable press). @type {Identity} */
const NO_IDENTITY = Object.freeze({ roll: null, fr: null, day: null });
/** Outcomes after which the record is gone from its frame (the renderer hides it). */
const GONE_OUTCOMES = new Set(["taken", "delivered", "dropped", "removed", "popped", "empty", "cleared"]);

/** The centre of a block cell (drops, sounds). @param {Vec3} pos @returns {Vec3} */
export const centreOf = (pos) => ({ x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 });

/** @param {any} e @returns {string | undefined} a player entity's id */
function playerIdOf(e) {
    try {
        return e && e.typeId === "minecraft:player" && typeof e.id === "string" ? e.id : undefined;
    } catch {
        return undefined;
    }
}

/**
 * A FramePos from a block and its dimension (or a dimension id). Undefined when unreadable.
 * @param {any} block @param {any} [dimension]
 * @returns {FramePos | undefined}
 */
export function posOfBlock(block, dimension) {
    try {
        const d = typeof dimension === "string" ? dimension : (dimension ?? block.dimension).id;
        const l = block.location;
        if (typeof d !== "string" || !d) return undefined;
        return { dim: d, x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
    } catch {
        return undefined;
    }
}

/**
 * The snapshot item a record turns back into (ctx.items.newSnapshot); a name the item can't carry is dropped rather
 * than the snapshot. Undefined only for data no item can hold (logged: such a record is damaged anyway).
 * @param {FramesCtx} ctx @param {SnapshotItem} item
 */
function snapshotStack(ctx, item) {
    try {
        return ctx.items.newSnapshot(item);
    } catch (e) {
        if (item.name !== undefined) {
            try {
                return ctx.items.newSnapshot({ typeId: item.typeId, snap: item.snap, pic: item.pic });
            } catch { /* the snapshot itself is unusable */ }
        }
        ctx.error("frames: snapshot item", e);
        return undefined;
    }
}

/**
 * The FrameEnv of core/frames.js on ctx and the Minecraft adapter. Reads never throw (an unreadable block is
 * "unknown"); writes throw what the engine throws, except drop (true = the snapshot item entity exists; false = nothing
 * was spawned, the record stays) and the frame item of a pop.
 * @param {FramesCtx} ctx
 * @param {FrameMc} mc
 * @param {{ deferred?: (what: string, pos: FramePos, err: unknown) => void }} [hooks] deferred: a write refused with no
 *   player nearby (core's poll / support check) or a snapshot that could not be spawned
 */
export function createFrameEnv(ctx, mc, hooks = {}) {
    /** @param {FramePos} pos */
    const dimOf = (pos) => {
        try {
            return mc.dimension(pos.dim);
        } catch {
            return undefined;
        }
    };
    /** The block at pos; undefined for an unknown dimension, an unloaded chunk or an unreadable position. @param {FramePos} pos */
    const blockAt = (pos) => {
        const d = dimOf(pos);
        if (!d) return undefined;
        const loc = { x: pos.x, y: pos.y, z: pos.z };
        try {
            if (!d.isChunkLoaded(loc)) return undefined;
            return d.getBlock(loc);
        } catch {
            return undefined;
        }
    };
    /** @param {string} id */
    const player = (id) => {
        const p = ctx.playerById(id);
        return p && ctx.valid(p) ? p : undefined;
    };
    /** @type {FrameEnv & { blockAt: typeof blockAt, dimOf: typeof dimOf, player: typeof player }} */
    const env = {
        blockAt,
        dimOf,
        player,
        readBlock(pos) {
            const b = blockAt(pos);
            if (!b) return undefined;
            try {
                const typeId = b.typeId;
                if (typeId !== FRAME_BLOCK) return { typeId, pic: 0, face: "" };
                const perm = b.permutation;
                return { typeId, pic: clampPic(perm.getState(PIC_STATE)), face: String(perm.getState(FACE_STATE) ?? "") };
            } catch {
                return undefined;
            }
        },
        readSupport(pos) {
            const b = blockAt(pos);
            if (!b) return undefined;
            try {
                return b.isAir ? "air" : b.isLiquid ? "liquid" : "solid";
            } catch {
                return undefined;
            }
        },
        readPlayer(id) {
            const p = player(id);
            return p ? ctx.playerReading(p) : undefined;
        },
        taker(pos) {
            const c = centreOf(pos), dim = dimOf(pos)?.id;
            /** @type {string | undefined} */
            let id;
            let best = TAKER_NEAR * TAKER_NEAR;
            for (const p of ctx.players()) {
                try {
                    if (!ctx.valid(p) || ctx.isSpectator(p) || p.dimension.id !== dim) continue;
                    const l = p.location, d = (l.x - c.x) ** 2 + (l.y - c.y) ** 2 + (l.z - c.z) ** 2;
                    if (d > best || isViewOnly(ctx.playerReading(p)) || !ctx.items.hasFreeSlot(p)) continue;
                    const health = p.getComponent("minecraft:health");
                    if (health && !(health.currentValue > 0)) continue; // on the death screen
                    best = d;
                    id = p.id;
                } catch { /* leaving: not near */ }
            }
            return id;
        },
        readSlot(id, slot) {
            const p = player(id);
            if (!p) return undefined;
            const s = ctx.items.slot(p, slot);
            const typeId = ctx.items.typeOf(s);
            if (!s || !typeId) return undefined;
            const { snap, pic } = ctx.items.readSnapshot(s);
            /** @type {SlotReading} */
            const r = { typeId, snap, pic };
            try {
                if (typeof s.nameTag === "string" && s.nameTag) r.name = s.nameTag;
            } catch { /* no name */ }
            return r;
        },
        hasFreeSlot(id) {
            const p = player(id);
            return !!p && ctx.items.hasFreeSlot(p);
        },
        setPic(pos, pic) {
            const b = blockAt(pos);
            if (!b || b.typeId !== FRAME_BLOCK) return;
            const want = clampPic(pic);
            const perm = b.permutation;
            if (perm.getState(PIC_STATE) === want) return;
            b.setPermutation(perm.withState(PIC_STATE, want));
        },
        clearSlot(id, slot) {
            const p = player(id);
            if (p) ctx.items.clearSlot(p, slot, (s) => isSnapshotType(ctx.items.typeOf(s)));
        },
        give(id, item) {
            const p = player(id);
            if (!p) return false;
            const stack = snapshotStack(ctx, item);
            return stack ? ctx.items.give(p, stack) === true : false;
        },
        // never throws; false = no item entity exists (an unknown dimension, a stack that can't be built — that one is a
        // ctx.error in snapshotStack —, or spawnItem refused: an unloaded or not ticking chunk). Core then keeps the record
        // (dup over loss) and the poll retries; a success is never reported as a failure (no endless duplicates).
        drop(pos, item) {
            const d = dimOf(pos);
            if (!d) return false;
            const stack = snapshotStack(ctx, item);
            if (!stack) return false;
            try {
                d.spawnItem(stack, centreOf(pos));
                return true;
            } catch (e) {
                hooks.deferred?.("snapshot drop", pos, e);
                return false;
            }
        },
        setAir(pos) {
            const d = dimOf(pos);
            if (d) d.setBlockType({ x: pos.x, y: pos.y, z: pos.z }, "minecraft:air");
        },
        dropFrameItem(pos) {
            const d = dimOf(pos);
            if (!d) return;
            try {
                d.spawnItem(mc.newItem(FRAME_BLOCK, 1), centreOf(pos));
            } catch (e) {
                ctx.error("frames: frame item drop", e);
            }
        },
        sound(pos, id) {
            const d = dimOf(pos);
            if (d) ctx.soundAt(d, centreOf(pos), id);
        },
        log: (line) => ctx.log(line),
        deferred(what, pos, err) {
            hooks.deferred?.(what, pos, err);
        },
    };
    return env;
}

/**
 * The frame engine over ctx (all of area D's behaviour; install() wires it).
 * @param {FramesCtx} ctx
 * @param {FrameMc} mc
 * @param {{ renderer?: WallRenderer }} [o] renderer: a fixed WallRenderer (tests); default: frame_wall.js's current one
 */
export function createFrameEngine(ctx, mc, o = {}) {
    /**
     * Counters for diagnostics and the E2E. kept: removals whose snapshot could not be dropped yet (the record stays);
     * waiting: records whose frame or wall was found gone with nobody near who can take the snapshot;
     * deferred: writes or drops the engine refused with no player nearby (the frame was "unknown" that round);
     * unreadable: commits that met a record this version cannot read and left it alone; cleared: such records an
     * operator deleted.
     */
    const stats = { taps: 0, hung: 0, taken: 0, breaks: 0, popped: 0, removed: 0, polled: 0, adopted: 0, guarded: 0, supportChecks: 0, kept: 0, waiting: 0, deferred: 0, unreadable: 0, cleared: 0 };
    const env = createFrameEnv(ctx, mc, {
        deferred(what, pos, err) {
            stats.deferred++;
            if (ctx.dbg) {
                let m = "";
                try {
                    m = err instanceof Object && "message" in err ? String(err.message) : String(err);
                } catch { /* unreadable */ }
                ctx.dbg(`photo frame ${pos.dim} ${pos.x} ${pos.y} ${pos.z}: ${what} deferred to a later round (${m})`);
            }
        },
    });
    const renderer = () => o.renderer ?? wallRenderer();
    /** Keys whose "kept" line was logged: once per record until a commit settles it. @type {Set<string>} */
    const keptLogged = new Set();
    /** Keys whose snapshot waits for a player: logged once, looked at in every round of the poll. @type {Set<string>} */
    const waiting = new Set();

    /** @param {string} key @param {FrameRecord} record @param {FramePos} pos */
    function show(key, record, pos) {
        try {
            renderer().show(key, record, pos);
        } catch (e) {
            ctx.error("frames: wall renderer", e);
        }
    }
    /** @param {string} key */
    function hide(key) {
        try {
            renderer().hide(key);
        } catch (e) {
            ctx.error("frames: wall renderer", e);
        }
    }
    /** The AB message of a result (spec §13), with its sound. @param {any} player @param {{ key: string, args?: string[] }} m */
    function say(player, m) {
        ctx.msg(player, m.key, m.args ?? [], MSG_OPTS[m.key] ?? {});
    }
    /**
     * Book-keeping after any commit: the renderer (show for a hang, an adoption or repair with its record, a frame
     * replaced by itself; hide when the record is gone), the counters, the once-per-record "kept" and "waiting" lines.
     * @param {string} key @param {FramePos} pos @param {FrameResult} r
     */
    function settle(key, pos, r) {
        switch (r.outcome) {
            case "hung": stats.hung++; break;
            case "taken": stats.taken++; break;
            case "popped": stats.popped++; break;
            case "removed": stats.removed++; break;
            case "unreadable": stats.unreadable++; break;
            case "cleared": stats.cleared++; break;
            case "kept":
                stats.kept++;
                if (!keptLogged.has(key)) {
                    keptLogged.add(key);
                    ctx.log(`photo frame ${key}: its snapshot could not be dropped yet — the record stays and the poll tries again`);
                }
                break;
            case "waiting":
                stats.waiting++;
                if (!waiting.has(key)) {
                    waiting.add(key);
                    ctx.log(`photo frame ${key} has lost its place: the snapshot waits for a player who can take it`);
                }
                break;
            default: break;
        }
        if (r.ok && keptLogged.has(key)) keptLogged.delete(key);
        if (r.ok || r.outcome === "unreadable") waiting.delete(key);
        if (r.ok && r.record && (r.outcome === "hung" || r.outcome === "replaced" || r.outcome === "repaired")) show(key, r.record, pos);
        else if (GONE_OUTCOMES.has(r.outcome)) hide(key);
    }

    /**
     * ENGINE.frames.tap — a press on our frame (any item or none; the press engine cancelled it and runs this with
     * ctx.run, normal mode). A held snapshot is captured from the press (slot + identity); commitFrame re-reads it.
     * @param {any} player @param {PressInfo} press
     */
    function tap(player, press) {
        if (!ctx.ready || !ctx.valid(player) || !press?.block) return;
        const b = press.block;
        const pos = { dim: b.dimension, x: Math.floor(b.location.x), y: Math.floor(b.location.y), z: Math.floor(b.location.z) };
        if (!pos.dim) return;
        const key = frameKey(pos);
        stats.taps++;
        /** @type {FrameOp} */
        let op = { type: "tap", pos, playerId: player.id };
        if (press.kind === "snapshot" && isSnapshotType(press.itemType) && Number.isInteger(press.slot) && press.slot >= 0) {
            let ident = identityOf(press.data);
            if (!ident) {
                // the press could not read the item's data: take what the captured slot holds now (same tick)
                const s = env.readSlot(player.id, press.slot);
                ident = s && s.typeId === press.itemType ? identityOf(s.snap) : null;
            }
            op = { type: "tap", pos, playerId: player.id, held: { slot: press.slot, typeId: press.itemType, ident: ident ?? NO_IDENTITY } };
        }
        const r = commitFrame(ctx.frames, op, env, ctx.now());
        settle(key, pos, r);
        if (r.msg) say(player, r.msg);
        if (r.outcome === "view" && r.record) {
            ENGINE.viewer.openFrame(player, { key, pos, record: r.record, canTake: r.canTake === true });
        }
    }

    /**
     * ENGINE.frames.take — C's frame viewer [Take the snapshot] with the identity it showed. A full inventory or a
     * leftover refuses ('Make room in your inventory'), nothing changes (decision 14).
     * @param {any} player @param {string} key @param {Identity} ident
     * @returns {boolean} taken
     */
    function take(player, key, ident) {
        if (!ctx.ready || !ctx.valid(player)) return false;
        const pos = parseFrameKey(key);
        if (!pos) return false;
        const r = commitFrame(ctx.frames, { type: "take", pos, playerId: player.id, ident: ident ?? NO_IDENTITY }, env, ctx.now());
        settle(key, pos, r);
        if (r.msg) say(player, r.msg);
        return r.ok === true && r.outcome === "taken";
    }

    /**
     * ENGINE.frames.adminTake — /filmcam:frames n: the operator takes record `key` (game mode and identity not checked;
     * works on a frame in an unloaded chunk). isAdmin is re-checked here — script-run commands bypass rights, so a
     * caller that skipped its own guard must not hand any snapshot in the world to anyone: "rights", nothing changes.
     * No message here: E answers from the result.
     * A key whose record this version cannot read (ctx.frames.unreadable): no snapshot can be made of it, so the
     * operator's command deletes the record — "cleared" (core commitFrame "clear": never a record that reads; a frame
     * still standing there goes to the empty look). E lists such keys only with frameList's `unreadable` option.
     * @param {any} player @param {string} key
     * @returns {FrameResult}
     */
    function adminTake(player, key) {
        if (!ctx.ready || !ctx.valid(player)) return { ok: false, outcome: "gone" };
        if (ctx.isAdmin(player) !== true) return { ok: false, outcome: "rights" };
        const pos = parseFrameKey(key);
        if (!pos) return { ok: false, outcome: "gone" };
        /** @type {FrameOp} */
        const op = ctx.frames.unreadable?.has(key) ? { type: "clear", pos } : { type: "take", pos, playerId: player.id, admin: true };
        const r = commitFrame(ctx.frames, op, env, ctx.now());
        settle(key, pos, r);
        if (r.outcome === "cleared") ctx.log(`photo frame ${key}: ${player.name} deleted its unreadable record (/filmcam:frames)`);
        return r;
    }

    /**
     * ENGINE.frames.onBreak — the component's onBreak (deferred by the engine, every removal path but setPermutation,
     * F29): e.block is already the new block; entitySource names the player of a player's break.
     * @param {any} e BlockComponentBlockBreakEvent
     */
    function onBreak(e) {
        const pos = posOfBlock(e?.block, e?.dimension);
        if (!pos) return;
        const key = frameKey(pos);
        if (!ctx.ready) {
            // the world store is not loaded (init failed so far): the record stays, the poll settles it later
            ctx.log(`photo frame ${key} removed before the world store was loaded: left to the poll`);
            return;
        }
        let newTypeId = "";
        try {
            newTypeId = String(e.block.typeId);
        } catch { /* unreadable: treated as removed */ }
        const breakerId = playerIdOf(e.entitySource);
        /** @type {FrameOp} */
        const op = breakerId ? { type: "break", pos, newTypeId, breakerId } : { type: "break", pos, newTypeId };
        stats.breaks++;
        const r = commitFrame(ctx.frames, op, env, ctx.now());
        settle(key, pos, r);
        // the breaker of a frame whose record this version can't read: no snapshot came out, and why
        if (r.msg && breakerId) {
            const breaker = env.player(breakerId);
            if (breaker) say(breaker, r.msg);
        }
    }

    /**
     * before.playerBreakBlock (restricted mode: read, cancel, defer the message): a full frame while the breaker has no
     * free slot → cancel + 'Make room in your inventory' (decision 14). An event already cancelled (the viewfinder's
     * raised-photographer guard, another add-on) is left alone.
     * @param {any} ev PlayerBreakBlockBeforeEvent
     */
    function guardBreak(ev) {
        let typeId;
        try {
            typeId = ev.block.typeId;
        } catch {
            return;
        }
        if (typeId !== FRAME_BLOCK || ev.cancel === true) return;
        const pos = posOfBlock(ev.block, ev.dimension);
        if (!pos) return;
        const player = ev.player;
        const g = breakGuard(ctx.frames, pos, ctx.items.hasFreeSlot(player));
        if (g.cancel !== true) return;
        ev.cancel = true;
        stats.guarded++;
        const s = ctx.session(player);
        const t = ctx.now();
        const last = s.d.frameGuardAt;
        if (typeof last === "number" && t >= last && t - last < GUARD_MSG_TICKS) return;
        s.d.frameGuardAt = t;
        const key = g.msg;
        ctx.run(() => {
            if (ctx.valid(player)) say(player, { key });
        }, "frames: break guard");
    }

    // ── the support check (after.playerBreakBlock, after.blockExplode) ──
    /** @type {Map<string, FramePos>} removed block positions waiting for the check */
    const pendingSupport = new Map();
    let supportScheduled = false;
    /**
     * A block was removed by a player or an explosion: 1 tick later, the four side neighbours are checked for a
     * Photo Frame that hung on it (empty frames too).
     * @param {any} block the event's block (now air) @param {any} dimension
     */
    function queueSupport(block, dimension) {
        const pos = posOfBlock(block, dimension);
        if (!pos) return;
        pendingSupport.set(`${pos.dim}|${pos.x}|${pos.y}|${pos.z}`, pos);
        if (supportScheduled) return;
        supportScheduled = true;
        ctx.later(SUPPORT_DELAY_TICKS, flushSupport, "frames: support check");
    }
    /** Runs the queued support checks (at most SUPPORT_READS_PER_TICK neighbour reads; the rest next tick). */
    function flushSupport() {
        supportScheduled = false;
        if (!ctx.ready) {
            pendingSupport.clear();
            return;
        }
        let reads = 0;
        /** @type {Set<string>} */
        const seen = new Set();
        for (const [id, removed] of [...pendingSupport]) {
            if (reads + 4 > SUPPORT_READS_PER_TICK) break;
            pendingSupport.delete(id);
            for (const n of neighbourFrames(removed)) {
                const nid = `${n.pos.dim}|${n.pos.x}|${n.pos.y}|${n.pos.z}`;
                if (seen.has(nid)) continue;
                seen.add(nid);
                reads++;
                try {
                    // any face: a cell next to two removed blocks is visited once, and commitFrame pop checks the
                    // frame's OWN support (a frame hanging on a block that is still there answers "supported")
                    const b = env.readBlock(n.pos);
                    if (!b || b.typeId !== FRAME_BLOCK) continue;
                    stats.supportChecks++;
                    const r = commitFrame(ctx.frames, { type: "pop", pos: n.pos }, env, ctx.now());
                    settle(frameKey(n.pos), n.pos, r);
                } catch (e) {
                    ctx.error("frames: support check", e);
                }
            }
        }
        if (pendingSupport.size && !supportScheduled) {
            supportScheduled = true;
            ctx.later(1, flushSupport, "frames: support check");
        }
    }

    // ── the poll ──
    /** @type {Set<string>} keys with a re-read scheduled */
    const rechecks = new Set();
    /**
     * One record of the poll (core commitFrame poll): unloaded → unknown; not our frame → a wrong reading (re-read
     * RECHECK_TICKS later; the second one removes the record by the no-player path: into the inventory of a
     * player near, "waiting" while there is none: the next visit retries); lost support → pop; pic repaired (a write the engine refuses → unknown).
     * @param {string} key @param {number} now @returns {string} the outcome
     */
    function pollKey(key, now) {
        try {
            if (!ctx.frames.index.has(key)) return "no_record";
            const pos = parseFrameKey(key);
            if (!pos) return "bad_key";
            stats.polled++;
            const r = commitFrame(ctx.frames, { type: "poll", pos }, env, now);
            if (r.outcome === "wrong_once") scheduleRecheck(key);
            settle(key, pos, r);
            const near = r.msg && r.playerId ? env.player(r.playerId) : undefined;
            if (near && r.msg) say(near, r.msg);
            return r.outcome;
        } catch (e) {
            ctx.error("frames: poll", e);
            return "error";
        }
    }
    /** Where the players are, in any dimension: read once a round, however many records wait. */
    function whereabouts() {
        const at = [];
        for (const p of ctx.players()) {
            try { at.push(p.location); } catch { /* leaving */ }
        }
        return at;
    }
    /** @param {string} key */
    function scheduleRecheck(key) {
        if (rechecks.has(key)) return;
        rechecks.add(key);
        ctx.later(RECHECK_TICKS, () => {
            rechecks.delete(key);
            if (ctx.ready) pollKey(key, ctx.now());
        }, "frames: poll recheck");
    }
    /** The periodic poll: POLL_BATCH records round-robin (ctx.every, every POLL_EVERY_TICKS). @param {number} now */
    function pollBatch(now) {
        if (!ctx.ready) return;
        const keys = new Set(nextPollKeys(ctx.frames));
        const at = waiting.size ? whereabouts() : [];
        for (const key of waiting) {
            const pos = parseFrameKey(key);
            if (!pos || !ctx.frames.index.has(key)) { waiting.delete(key); continue; }
            const c = centreOf(pos);
            if (at.some((l) => (l.x - c.x) ** 2 + (l.y - c.y) ** 2 + (l.z - c.z) ** 2 <= TAKER_NEAR * TAKER_NEAR)) keys.add(key);
        }
        for (const key of keys) pollKey(key, now);
    }

    /**
     * after.playerPlaceBlock: a Photo Frame placed where a record outlived its block (a foreign setPermutation the poll
     * has not settled yet, a snapshot that could not be dropped) adopts that record at once and shows its picture (else
     * the next poll or tap does); the wall renderer hears show() from settle (core returns the record with "repaired").
     * @param {any} ev PlayerPlaceBlockAfterEvent
     */
    function onPlace(ev) {
        let typeId;
        try {
            typeId = ev.block.typeId;
        } catch {
            return;
        }
        if (typeId !== FRAME_BLOCK) return;
        const pos = posOfBlock(ev.block, ev.dimension);
        if (!pos) return;
        const key = frameKey(pos);
        if (!ctx.frames.index.has(key)) return;
        const r = commitFrame(ctx.frames, { type: "poll", pos }, env, ctx.now());
        if (r.ok && r.outcome !== "removed" && r.outcome !== "popped") {
            stats.adopted++;
            ctx.log(`photo frame ${key}: the new frame adopted the record left there`);
        }
        settle(key, pos, r);
    }

    return { env, stats, tap, take, adminTake, onBreak, guardBreak, queueSupport, flushSupport, pollKey, pollBatch, onPlace };
}

/** @typedef {ReturnType<typeof createFrameEngine>} FrameEngine */

/** E2E / diagnostics: the installed engine (null until install). */
export const frameInternals = { /** @type {FrameEngine | null} */ engine: null };

/**
 * Run fn, report a throw as a ctx.error and return `safe` instead.
 * @template T
 * @param {FramesCtx} ctx @param {string} where @param {() => T} fn @param {T} safe
 * @returns {T}
 */
function guarded(ctx, where, fn, safe) {
    try {
        return fn();
    } catch (e) {
        ctx.error(where, e);
        return safe;
    }
}

/**
 * Install area D: ENGINE.frames, the events and the poll. Early execution: subscribes and schedules only (the world
 * is read in the handlers, after ctx is ready).
 * @param {FramesCtx} ctx
 * @param {FrameMc} mc
 * @param {{ renderer?: WallRenderer }} [o]
 */
export function install(ctx, mc, o = {}) {
    const eng = createFrameEngine(ctx, mc, o);
    implement("frames", {
        tap: (player, press) => guarded(ctx, "frames.tap", () => eng.tap(player, press), undefined),
        // engine/blocks.js reports a throw as ctx.error("frames.onBreak")
        onBreak: (e) => eng.onBreak(e),
        take: (player, key, ident) => guarded(ctx, "frames.take", () => eng.take(player, key, ident), false),
        adminTake: (player, key) => guarded(ctx, "frames.adminTake", () => eng.adminTake(player, key), /** @type {FrameResult} */ ({ ok: false, outcome: "gone" })),
    });
    ctx.on("before.playerBreakBlock", (/** @type {any} */ ev) => eng.guardBreak(ev), "D");
    ctx.on("after.playerBreakBlock", (/** @type {any} */ ev) => eng.queueSupport(ev.block, ev.dimension), "D");
    ctx.on("after.blockExplode", (/** @type {any} */ ev) => eng.queueSupport(ev.block, ev.dimension), "D");
    ctx.on("after.playerPlaceBlock", (/** @type {any} */ ev) => eng.onPlace(ev), "D");
    ctx.every(POLL_EVERY_TICKS, "D frame poll", (now) => eng.pollBatch(now), POLL_OFFSET);
    frameInternals.engine = eng;
    return eng;
}
