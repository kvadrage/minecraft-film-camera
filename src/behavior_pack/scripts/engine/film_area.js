// Film Camera — engine/film_area.js: the film lifecycle around the world film store (spec §7; decisions 14, 21,
// 23–25; v0.2 docs/v0.2-PLAN.md S). No @minecraft/server import: ctx (engine/ctx.js) and a CaptureEnv
// (engine/capture_env.js) come in, so node:test drives it with fakes (tests/unit/engine_film.test.mjs).
// engine/film_engine.js installs it.
//
//  * rewind(player, o)      §7 steps 1–4: a free slot, a new Exposed Film naming the roll (ctx.items.give: never
//                           dropped, decision 14), only then the camera's film = null, the chat line, a sighting.
//                           No frame data moves: the exposed film takes over the roll id (decision 21). A slot stays
//                           free for an item on the inventory cursor (it comes back when the screen closes; with no
//                           slot vanilla drops it): the pending retry, the 12th-frame release and the eject run while
//                           the inventory may be open. v0.2: it waits while frames of the roll are still exposing
//                           (their capture jobs: "pending"), and while the Darkroom Table develops frames of the roll
//                           in this camera (a develop job with data.camId: its commit marks them on the camera, so
//                           the film must not leave it first); frames already developed in the camera (CamFilm.dev, area
//                           P) stay out of the Exposed Film's fr and go with it as FilmData.dev (its viewers show them
//                           as 'Developed'); a roll with every shot frame developed gives no Exposed Film (an empty
//                           one disappears): the camera just lets the film go.
//  * eject(player)          the camera menu's [Eject film] (ENGINE.film.eject): the MessageForm confirmation
//                           (eject.*), re-validated at the answer; an unshot roll gives the Film Roll back ('Film
//                           ejected: the Film Roll is back …'), a shot one is rewound ('Film ejected: develop it …').
//  * rewindRetry(player)    before every counted camera press and at every lower: cheap, never throws.
//  * the pending set        players whose camera holds a full roll waiting for room: filled at spawn and when a rewind
//                           finds no room, retried every 40 ticks (pendingTick).
//  * sightings ('last seen', §7): one online player's 36 slots per 40 ticks (round-robin), full scans at spawn, at
//                           beforeEvents.playerLeave (reads only, the writes deferred) and before a prune; item entities
//                           near every online player per 200 ticks (each entity read once per sweep, however many
//                           players stand near it) and around a dead player 1 tick after entityDie;
//                           the container a player opens. Beyond the 36 slots (F41): the cursor, the player's ender
//                           chest, and bundles (ItemInventoryComponent) in any of them, on the ground or in an opened
//                           container. core/film_store.js sightHolder / sightLoose / touchRoll write.
//  * prune(hours)           /filmcam:prune (ENGINE.film.prune): a fresh scan, then core prune (null = a dry run); a
//                           failure is a ctx.error and an empty dry run (it never throws into E's command callback).
//  * opHint()               'The film store is full …' for online operators, once per 12,000 ticks.

import { ENGINE } from "./registry.js";
import { headerOf } from "./capture_world.js";
import {
    sightHolder, sightLoose, touchRoll, sightedRoll, rollInfo, readFrame, takeOpHint, deleteRoll, prune as corePrune,
} from "../core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, ITEM_FILM, parseCam } from "../core/item_data.js";
import { tr } from "../text.js";

/** The player inventory slots our scans cover (hotbar included). */
export const SCAN_SLOTS = 36;
/** Item entities within this distance of each online player are sighted every ITEM_SWEEP_TICKS (§7). */
export const ITEM_SWEEP_RADIUS = 64;
export const ITEM_SWEEP_TICKS = 200;
/** One online player's inventory is sighted every SWEEP_TICKS (round-robin, §7). */
export const SWEEP_TICKS = 40;
/** Players with a full roll waiting for room are retried this often (§7). */
export const PENDING_TICKS = 40;
/** Item entities around a dead player's location (items scatter a few blocks). */
export const DEATH_RADIUS = 16;
/** The minecraft:inventory item component (bundles, F41; shulker box items only on 1.26.70+). */
const ITEM_INVENTORY = "minecraft:inventory";
/** The player's inventory cursor (F41): the item the open inventory screen holds there. */
const CURSOR_INVENTORY = "minecraft:cursor_inventory";

/**
 * A bundle: the vanilla one and the 16 dyed ones (minecraft:red_bundle …). Its contents are an ItemInventoryComponent
 * (F41: weightLimit 64 = one of our items per bundle, whose data stays byte-exact inside, F40).
 * @param {unknown} typeId
 */
export const isBundle = (typeId) => typeId === "minecraft:bundle" || (typeof typeId === "string" && typeId.startsWith("minecraft:") && typeId.endsWith("_bundle"));

/**
 * The camera with this id AND this roll: the selected slot first, then the 36 (spec §6 commit search, made exact for
 * copies — two /clone copies share an id, and one of them may hold another roll after an eject). undefined when none;
 * callers fall back to ctx.items.findCamera (id only) where a camera with another roll means 'the film was changed'.
 * Reads only (allowed in before-events).
 * @param {any} ctx
 * @param {any} player
 * @param {string} camId
 * @param {string} roll
 * @returns {{ slot: any, index: number } | undefined}
 */
export function findCameraOf(ctx, player, camId, roll) {
    if (!camId || !roll) return undefined;
    const sel = ctx.items.selected(player);
    /** @param {number} i */
    const at = (i) => {
        const s = ctx.items.slot(player, i);
        if (ctx.items.typeOf(s) !== ITEM_CAMERA) return undefined;
        const c = ctx.items.readCam(s);
        return c && c.id === camId && c.film && c.film.roll === roll ? s : undefined;
    };
    if (sel >= 0 && sel < SCAN_SLOTS) {
        const s = at(sel);
        if (s) return { slot: s, index: sel };
    }
    for (let i = 0; i < SCAN_SLOTS; i++) {
        if (i === sel) continue;
        const s = at(i);
        if (s) return { slot: s, index: i };
    }
    return undefined;
}

/**
 * Capture jobs of a roll still in the queue: frames reserved on its film at the shutter and not committed yet (v0.2
 * instant shutter). The roll's rewind waits for them; area P's viewer can show the frame job.data.i of such a job
 * (job.data.roll) as being exposed. 0 when the queue can't be read.
 * @param {any} ctx
 * @param {string} roll
 */
export function pendingCaptures(ctx, roll) {
    let n = 0;
    try {
        for (const j of ctx.queue.jobs()) if (j.kind === "capture" && j.data?.roll === roll) n++;
    } catch { /* no queue: nothing pending */ }
    return n;
}

/**
 * Develop jobs of a roll's frames IN A CAMERA still in the queue (the Darkroom Table with the camera in hand, area P:
 * job.data.roll and job.data.camId). Their commit finds the camera by its id and roll and marks the frames on it
 * (CamFilm.dev): a rewind before it would leave 'Something changed: nothing was developed' — with the instant shutter
 * a child shoots the roll's last frames, taps [Develop] at once, and the last capture's release would rewind under the
 * job. So the rewind waits for them like for the captures. 0 when the queue can't be read.
 * @param {any} ctx
 * @param {string} roll
 */
export function cameraDevelops(ctx, roll) {
    let n = 0;
    try {
        for (const j of ctx.queue.jobs()) if (j.kind === "develop" && j.data?.roll === roll && j.data?.camId) n++;
    } catch { /* no queue: nothing pending */ }
    return n;
}

/**
 * The frames of a camera's film already developed in the camera (CamFilm.dev, area P: a sorted list of frame indices;
 * absent = none), as a set of valid indices below n. Unknown film fields are read, never required.
 * @param {any} f a CamFilm
 * @returns {Set<number>}
 */
export function developedOf(f) {
    /** @type {Set<number>} */
    const out = new Set();
    const dev = f && Array.isArray(f.dev) ? f.dev : [];
    for (const i of dev) if (Number.isInteger(i) && i >= 0 && i < f.n) out.add(i);
    return out;
}

/** Lang keys (spec §13; the B keys at the end of the lang files). */
export const FILM_MSG = Object.freeze({
    finished: "filmcam.msg.film.finished",
    makeRoom: "filmcam.msg.film.make_room",
    invFull: "filmcam.msg.inv.full",
    busy: "filmcam.msg.shot.busy",
    opHint: "filmcam.msg.store.op_hint",
    menuTitle: "filmcam.msg.menu.title",
    ejectBody: "filmcam.msg.eject.body",
    ejectBodyEmpty: "filmcam.msg.eject.body_empty",
    ejectNo: "filmcam.msg.eject.no",
    ejectYes: "filmcam.msg.eject.yes",
    ejected: "filmcam.film.ejected",
    ejectedShot: "filmcam.film.ejected_shot",
    finishedEmpty: "filmcam.film.finished_empty",
    ejectedEmpty: "filmcam.film.ejected_empty",
});
/** Sounds (spec §13). */
export const FILM_SOUND = Object.freeze({
    roll: "crossbow.loading.end",
    refuse: Object.freeze({ sound: "random.click", pitch: 0.6 }),
    busy: Object.freeze({ sound: "random.click" }),
});

/**
 * @typedef {import("./capture_env.js").CaptureEnv} CaptureEnv
 * @typedef {import("../core/film_store.js").PruneEntry} PruneEntry
 * @typedef {"done" | "noroom" | "gone" | "empty" | "pending"} RewindResult
 *   done: the exposed film is in the inventory and the camera is empty (or, every shot frame developed, just empty);
 *   noroom: no free slot (nothing moved); gone: no camera with that roll; empty: the roll has no shot frame (nothing
 *   to rewind); pending: frames of the roll are still exposing (nothing moved: their last release rewinds), or being
 *   developed in this camera at the table (the pending set retries every PENDING_TICKS, every press and lower)
 * @typedef {{ camId?: string, index?: number, roll?: string }} CameraRef
 *   how to find the camera: by its id (selected slot first, then the 36), else the slot index; roll re-checked
 */

/**
 * @param {any} ctx engine/ctx.js (or a fake with the same members)
 * @param {CaptureEnv} env
 */
export function createFilmArea(ctx, env) {
    /** Player ids whose camera holds a full roll waiting for room. @type {Set<string>} */
    const pending = new Set();
    let rr = 0;

    /** @param {any} player */
    const refresh = (player) => {
        try {
            ENGINE.viewfinder.refreshStatus(player);
        } catch (e) {
            ctx.error("B refreshStatus", e);
        }
    };

    /**
     * The roll an item shows to the sweep (spec §7: a camera whose film holds frames, an exposed film) and whether it
     * is a camera with a full roll.
     * @param {string} typeId @param {unknown} raw its filmcam:cam / filmcam:film property
     * @returns {{ roll: string | null, full: boolean }}
     */
    function itemRoll(typeId, raw) {
        if (typeId === ITEM_CAMERA) {
            const c = parseCam(raw);
            // a camera whose data this version cannot read (a later version's, after a return to this one): its roll as
            // the loose reader finds it — else the sweep takes it for gone (hold '') and the auto-prune at the cap deletes
            // the frames it holds
            if (c === null) return { roll: sightedRoll(typeId, raw), full: false };
            const f = c?.film;
            return { roll: f && f.n >= 1 ? f.roll : null, full: !!f && f.n >= f.cap };
        }
        return { roll: sightedRoll(typeId, raw), full: false };
    }

    /**
     * The rolls in a bundle (one level: our items inside, F40/F41), appended to `out`. The bundle's ItemStack, its
     * ItemInventoryComponent and its Container are all held in locals while the container is read: reading an item's
     * container through a temporary (an unreferenced getItem() copy or component) THROWS (F41) and in a 2026-12-13 probe
     * on BDS 1.26.66.1 even CRASHED the server — so never chain those calls.
     * @param {any} bundle an ItemStack copy of a bundle (the caller keeps it referenced too)
     * @param {string[]} out
     */
    function bundleRolls(bundle, out) {
        const inv = bundle.getComponent(ITEM_INVENTORY);
        const c = inv ? inv.container : undefined;
        if (!c) return;
        const n = c.size;
        let left = n - c.emptySlotsCount; // a bundle fills from slot 0: stop after its last item
        for (let i = 0; i < n && left > 0; i++) {
            const it = c.getItem(i);
            if (!it) continue;
            left--;
            const t = it.typeId;
            if (t !== ITEM_CAMERA && t !== ITEM_EXPOSED) continue;
            const r = itemRoll(t, it.getDynamicProperty(t === ITEM_CAMERA ? CAM_DP : FILM_DP));
            if (r.roll) out.push(r.roll);
        }
    }

    /**
     * The rolls of one ItemStack copy (a camera with frames, an exposed film, or a bundle holding one), appended to
     * `out`. Reads only.
     * @param {any} st an ItemStack (copy) or undefined
     * @param {string[]} out
     */
    function stackRolls(st, out) {
        if (!st) return;
        const t = st.typeId;
        if (t === ITEM_CAMERA || t === ITEM_EXPOSED) {
            const r = itemRoll(t, st.getDynamicProperty(t === ITEM_CAMERA ? CAM_DP : FILM_DP));
            if (r.roll) out.push(r.roll);
        } else if (isBundle(t)) bundleRolls(st, out);
    }

    /**
     * Rolls in a container (typeId first, then the one property; a bundle's contents through a copy of it; reads only,
     * allowed in before-events).
     * @param {any} container @param {number} size
     * @returns {{ rolls: string[], full: boolean }}
     */
    function scanContainer(container, size) {
        /** @type {string[]} */
        const rolls = [];
        let full = false;
        for (let i = 0; i < size; i++) {
            try {
                const s = container.getSlot(i);
                if (!s.hasItem()) continue;
                const t = s.typeId;
                if (t === ITEM_CAMERA || t === ITEM_EXPOSED) {
                    const r = itemRoll(t, s.getDynamicProperty(t === ITEM_CAMERA ? CAM_DP : FILM_DP));
                    if (r.roll) rolls.push(r.roll);
                    if (r.full) full = true;
                } else if (isBundle(t)) {
                    const bundle = container.getItem(i); // a copy, held while its contents are read (bundleRolls)
                    if (bundle) bundleRolls(bundle, rolls);
                }
            } catch { /* an invalid slot, an unreadable bundle */ }
        }
        return { rolls, full };
    }

    /**
     * A player's 36 slots, plus what F41 shows readable beyond the spec's sweep: the item on the inventory cursor and the
     * player's ender chest (its own storage: a film parked there keeps hold = the player, so it is never pruned
     * automatically while they are offline), and bundles in any of them. Reads only (allowed in before-events). The
     * ender inventory is read with getItem (ContainerSlot throws there on 1.26.30 / 1.26.66, F41). full: a camera with
     * a full roll in the 36 slots.
     * @param {any} player
     */
    function scanPlayer(player) {
        const c = ctx.items.inventory(player);
        let size = 0;
        try {
            size = c ? Math.min(SCAN_SLOTS, c.size) : 0;
        } catch { /* gone */ }
        const out = c ? scanContainer(c, size) : { rolls: [], full: false };
        try {
            const cursor = player.getComponent(CURSOR_INVENTORY);
            const it = cursor ? cursor.item : undefined;
            stackRolls(it, out.rolls);
        } catch { /* no cursor component */ }
        try {
            const ender = player.getComponent("minecraft:ender_inventory");
            const ec = ender ? ender.container : undefined;
            const n = ec ? ec.size : 0;
            for (let i = 0; i < n; i++) {
                try {
                    const it = ec.getItem(i);
                    stackRolls(it, out.rolls);
                } catch { /* an unreadable slot */ }
            }
        } catch { /* no ender inventory */ }
        return out;
    }

    /** Sight one player's inventory now (normal mode): hold = them for the rolls present, "" for theirs that left. @param {any} player */
    function sightPlayer(player) {
        const s = scanPlayer(player);
        sightHolder(ctx.store, player.id, s.rolls, ctx.now(), player.name);
        if (s.full) pending.add(player.id);
        return s;
    }

    /** A fresh scan of every online player (before a prune, spec §7). */
    function rescanAll() {
        for (const p of ctx.players()) {
            try {
                if (ctx.valid(p)) sightPlayer(p);
            } catch (e) {
                ctx.error("B rescan", e);
            }
        }
    }

    /**
     * Rolls on item entities near a location (a camera with frames or an exposed film lying on the ground).
     * @param {any} dim @param {any} location @param {number} radius
     * @param {Set<string>} [seen] entity ids already read in this sweep: skipped, and the ones read here are added (two
     *   players near each other see the same items: each is read once per sweep, not once per player)
     * @returns {string[]}
     */
    function looseRollsNear(dim, location, radius, seen) {
        /** @type {string[]} */
        const out = [];
        let ents = [];
        try {
            ents = dim.getEntities({ type: "minecraft:item", location, maxDistance: radius });
        } catch {
            return out;
        }
        for (const e of ents) {
            try {
                if (seen) {
                    const id = e.id;
                    if (typeof id === "string") {
                        if (seen.has(id)) continue;
                        seen.add(id);
                    }
                }
                const item = e.getComponent("minecraft:item");
                const st = item ? item.itemStack : undefined; // held while a bundle's contents are read
                stackRolls(st, out);
            } catch { /* gone */ }
        }
        return out;
    }

    /** The index of a camera with a full roll: the selected slot first, then the 36; -1 if none. @param {any} player */
    function fullCameraIndex(player) {
        const sel = ctx.items.selected(player);
        const full = (/** @type {number} */ i) => {
            const s = ctx.items.slot(player, i);
            if (ctx.items.typeOf(s) !== ITEM_CAMERA) return false;
            const c = ctx.items.readCam(s);
            return !!(c && c.film && c.film.n >= c.film.cap);
        };
        if (sel >= 0 && full(sel)) return sel;
        for (let i = 0; i < SCAN_SLOTS; i++) if (i !== sel && full(i)) return i;
        return -1;
    }

    /**
     * The camera a CameraRef names, with its data.
     * @param {any} player @param {CameraRef} o
     * @returns {{ slot: any, index: number, cam: import("../core/item_data.js").CamData } | null}
     */
    function locate(player, o) {
        /** @type {any} */
        let slot;
        let index = -1;
        if (o.camId) {
            // with a roll: only the camera holding it (a copy with the same id and another roll is not it)
            const f = o.roll !== undefined ? findCameraOf(ctx, player, o.camId, o.roll) : ctx.items.findCamera(player, o.camId);
            if (f) {
                slot = f.slot;
                index = f.index;
            }
        }
        if (!slot && o.index !== undefined && o.index >= 0) {
            const s = ctx.items.slot(player, o.index);
            if (ctx.items.typeOf(s) === ITEM_CAMERA) {
                slot = s;
                index = o.index;
            }
        }
        if (!slot) return null;
        const cam = ctx.items.readCam(slot);
        if (!cam || !cam.film) return null;
        if (o.roll !== undefined && cam.film.roll !== o.roll) return null;
        return { slot, index, cam };
    }

    /**
     * Items on the player's inventory cursor (0 or 1). One carried there comes back into the inventory when the screen
     * closes, and vanilla drops it when no slot is free (decision 14: photo items never drop), so a delivery leaves it a
     * slot. An unreadable cursor counts 0 and is logged (like area C's darkroom_engine.carriedCount; a simulated player's
     * cursor reads empty).
     * @param {any} player
     */
    function carried(player) {
        try {
            const cursor = player.getComponent(CURSOR_INVENTORY);
            return cursor && cursor.item ? 1 : 0;
        } catch (e) {
            ctx.dbg(`film: the cursor of ${player?.name ?? "?"} is unreadable (${e}): counted as empty`);
            return 0;
        }
    }

    /** Slots a delivery may fill: the free slots of the 36 minus one kept for an item on the cursor. @param {any} player */
    const room = (player) => ctx.items.freeSlots(player) - carried(player);

    /** The shutter tick of the roll's first stored frame (the exposed film's t0), from its header only. @param {string} roll */
    function firstShotTick(roll) {
        try {
            const e = rollInfo(ctx.store, roll);
            if (!e || !e.frames.size) return undefined;
            const h = headerOf(readFrame(ctx.store, roll, Math.min(...e.frames)));
            return h && Number.isFinite(h.tick) ? Math.floor(h.tick) : undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * The rewind (spec §7 steps 1–4). Nothing moves without a free slot (beyond the one an item on the inventory cursor
     * needs); the exposed film exists before the camera forgets the roll (a crash in between leaves two items naming one
     * roll, never a loss).
     * @param {any} player @param {CameraRef} o
     * @param {string} [chatKey] the chat line: 'Film finished: develop it …' (a full roll), or the menu eject's 'Film
     *   ejected: develop it …' (a partly shot roll the player took out)
     * @returns {RewindResult}
     */
    function rewind(player, o, chatKey = FILM_MSG.finished) {
        const at = locate(player, o);
        if (!at) return "gone";
        const f = /** @type {import("../core/item_data.js").CamFilm} */ (at.cam.film);
        if (f.n < 1) return "empty";
        if (pendingCaptures(ctx, f.roll) > 0) return "pending"; // v0.2: the frames still exposing come first
        if (cameraDevelops(ctx, f.roll) > 0) return "pending"; // …and a development of this film in the camera
        const now = ctx.now();
        // the frames to develop: every shot frame but those developed in the camera already (CamFilm.dev, area P)
        const dev = developedOf(f);
        const fr = [];
        for (let i = 0; i < f.n; i++) if (!dev.has(i)) fr.push(i);
        if (!fr.length) return letGo(player, at.slot, f, chatKey === FILM_MSG.ejectedShot ? FILM_MSG.ejectedEmpty : FILM_MSG.finishedEmpty);
        if (room(player) < 1) return "noroom"; // a free slot that an item on the cursor needs does not count
        // the marks go with the film (FilmData.dev, core/item_data.js: sorted, absent when none — a film without
        // developed frames is byte-identical to v0.1's): its viewers show those frames as 'Developed'
        const carried = [...dev].sort((a, b) => a - b);
        const film = {
            v: /** @type {1} */ (1), roll: f.roll, cap: f.cap, shot: f.n, by: f.by, byId: f.byId, t0: firstShotTick(f.roll) ?? now, t1: now, fr, m: f.m,
            ...(carried.length ? { dev: carried } : {}),
        };
        if (!ctx.items.give(player, ctx.items.newExposedFilm(film))) return "noroom";
        const w = ctx.items.updateCam(at.slot, (/** @type {any} */ c) => (c.film && c.film.roll === f.roll ? { ...c, film: null } : null));
        if (!w) ctx.log(`rewind: roll ${f.roll} is on the new Exposed Film, but the camera could not be emptied (two items name it)`);
        if (fullCameraIndex(player) < 0) pending.delete(player.id);
        ctx.chat(player, chatKey, [], { sound: FILM_SOUND.roll });
        try {
            touchRoll(ctx.store, f.roll, player.id, now, player.name);
        } catch (e) {
            ctx.error("B rewind sighting", e);
        }
        refresh(player);
        return "done";
    }

    /**
     * A roll whose every shot frame was developed in the camera: no Exposed Film (an empty one disappears) — the camera
     * lets the film go, the chat says so, and a roll record with no frame left is deleted (a copy's next frame would
     * write a new one).
     * @param {any} player @param {any} slot @param {import("../core/item_data.js").CamFilm} f @param {string} chatKey
     * @returns {RewindResult}
     */
    function letGo(player, slot, f, chatKey) {
        const w = ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.film && c.film.roll === f.roll ? { ...c, film: null } : null));
        if (!w) return "gone";
        if (fullCameraIndex(player) < 0) pending.delete(player.id);
        ctx.chat(player, chatKey, [], { sound: FILM_SOUND.roll });
        try {
            const e = rollInfo(ctx.store, f.roll);
            if (e && e.frames.size === 0) deleteRoll(ctx.store, f.roll);
        } catch (e) {
            ctx.error("B rewind empty roll", e);
        }
        refresh(player);
        return "done";
    }

    /**
     * Retry the rewind of a full roll (the held camera first, then any in the 36 slots). Silent when there is still no
     * room (the shutter says 'Film finished: make room …'; the status line shows Film: 12/12) or while frames of the
     * roll still expose or are being developed in the camera (the last capture's release rewinds; the pending set
     * retries too — it is what rewinds after a development).
     * @param {any} player
     * @returns {RewindResult | "none"}
     */
    function retryFull(player) {
        const i = fullCameraIndex(player);
        if (i < 0) {
            pending.delete(player.id);
            return "none";
        }
        const r = rewind(player, { index: i });
        if (r === "noroom" || r === "pending") pending.add(player.id);
        return r;
    }

    /**
     * ENGINE.film.rewindRetry: before every counted camera press (the press engine) and at every lower (A). Cheap — one
     * slot read unless the player is pending — and never throws.
     * @param {any} player
     */
    function rewindRetry(player) {
        try {
            if (!ctx.valid(player)) return;
            if (!pending.has(player.id)) {
                const s = ctx.items.slot(player, ctx.items.selected(player));
                if (ctx.items.typeOf(s) !== ITEM_CAMERA) return;
                const c = ctx.items.readCam(s);
                if (!(c && c.film && c.film.n >= c.film.cap)) return;
            }
            retryFull(player);
        } catch (e) {
            ctx.error("B rewindRetry", e);
        }
    }

    /** Periodic: the pending players' rewinds. */
    function pendingTick() {
        for (const id of [...pending]) {
            const p = ctx.playerById(id);
            if (!p || !ctx.valid(p)) {
                pending.delete(id);
                continue;
            }
            try {
                retryFull(p);
            } catch (e) {
                ctx.error("B pending rewind", e);
            }
        }
    }

    /**
     * The eject after the confirmation (or at once for a full roll: nothing is lost), re-validated: the same camera and
     * roll, no job (spec §7, §11: a stale answer does nothing).
     * @param {any} player @param {{ camId: string, index: number, roll: string }} o
     */
    function finishEject(player, o) {
        if (!ctx.valid(player)) return;
        if (ctx.queue.isBusy(player.id)) {
            ctx.msg(player, FILM_MSG.busy, [], { ...FILM_SOUND.busy, alert: true }); // an alert, like the shutter's
            return;
        }
        const at = locate(player, o);
        if (!at) return;
        const f = /** @type {import("../core/item_data.js").CamFilm} */ (at.cam.film);
        if (f.n === 0) {
            // nothing is in the store for an unshot roll: the Film Roll comes back (dup over loss: give first)
            if (!ctx.items.give(player, env.newItem(ITEM_FILM, 1))) {
                ctx.msg(player, FILM_MSG.invFull, [], FILM_SOUND.refuse);
                return;
            }
            ctx.items.updateCam(at.slot, (/** @type {any} */ c) => (c.film && c.film.roll === f.roll ? { ...c, film: null } : null));
            ctx.msg(player, FILM_MSG.ejected, [], { sound: FILM_SOUND.roll });
            refresh(player);
            return;
        }
        const r = rewind(player, o, FILM_MSG.ejectedShot); // 'Film ejected: develop it at a Darkroom Table'
        if (r === "noroom") ctx.msg(player, FILM_MSG.invFull, [], FILM_SOUND.refuse);
        else if (r === "pending") ctx.msg(player, FILM_MSG.busy, [], { ...FILM_SOUND.busy, alert: true }); // a copy's frames still expose, or another player develops this film
    }

    /**
     * ENGINE.film.eject: the camera menu's [Eject film] for the held camera. The confirmation names the unshot frames
     * that are lost (or that the Film Roll comes back); a full roll needs none.
     * @param {any} player
     */
    function eject(player) {
        try {
            if (!ctx.valid(player)) return;
            const index = ctx.items.selected(player);
            const slot = ctx.items.slot(player, index);
            if (ctx.items.typeOf(slot) !== ITEM_CAMERA) return;
            const cam = ctx.items.readCam(slot);
            if (!cam || !cam.film) return;
            if (ctx.queue.isBusy(player.id)) {
                ctx.msg(player, FILM_MSG.busy, [], { ...FILM_SOUND.busy, alert: true }); // an alert, like the shutter's
                return;
            }
            const f = cam.film;
            const ref = { camId: cam.id, index, roll: f.roll };
            if (f.n >= f.cap) {
                finishEject(player, ref);
                return;
            }
            const body = f.n === 0 ? tr(FILM_MSG.ejectBodyEmpty) : tr(FILM_MSG.ejectBody, String(f.cap - f.n));
            const form = env.messageForm(tr(FILM_MSG.menuTitle), body, tr(FILM_MSG.ejectNo), tr(FILM_MSG.ejectYes));
            Promise.resolve(env.show(form, player, (/** @type {string} */ m) => ctx.log(m))).then((r) => {
                if (!r || r.canceled || r.selection !== 1) return;
                try {
                    finishEject(player, ref);
                } catch (e) {
                    ctx.error("B eject", e);
                }
            }, (e) => ctx.error("B eject form", e));
        } catch (e) {
            ctx.error("B eject", e);
        }
    }

    /**
     * ENGINE.film.prune: /filmcam:prune [hours] — a fresh scan of every online player, then core prune (a dry run for
     * null). Never a roll in an online inventory or with a queued job. Call it in normal mode (it deletes records).
     * Never throws (like every other B entry point): a failure (the store not loaded yet, a world-property write that
     * throws) is a ctx.error "B prune" and the registry stub's safe answer, an empty dry run.
     * @param {number | null} hours
     * @returns {import("./registry.js").PruneResult}
     */
    function prune(hours) {
        try {
            rescanAll();
            const r = corePrune(ctx.store, {
                now: ctx.now(), hours, online: ctx.players().map((/** @type {any} */ p) => p.id), queuedRolls: ctx.queue.queuedRolls(),
            });
            if (r.ok === true && !r.dryRun) {
                for (const e of r.rolls) ctx.log(`/filmcam:prune deleted roll ${e.roll} (${e.by || "unknown photographer"}, frames ${e.frames}, unseen ${e.unseenHours} h${e.holdName ? `, last held by ${e.holdName}` : ""})`);
            }
            return r;
        } catch (e) {
            ctx.error("B prune", e);
            return { ok: true, dryRun: true, minAge: 0, rolls: [], frames: 0 };
        }
    }

    /** Spec §7: online operators get 'The film store is full …' at most once per OP_HINT_TICKS. */
    function opHint() {
        if (!takeOpHint(ctx.store, ctx.now())) return;
        for (const p of ctx.players()) {
            try {
                if (ctx.isAdmin(p)) ctx.chat(p, FILM_MSG.opHint);
            } catch (e) {
                ctx.error("B op hint", e);
            }
        }
    }

    // ── events and periodic tasks (wired by engine/film_engine.js) ───────────────
    return {
        pending,
        scanPlayer,
        sightPlayer,
        rescanAll,
        looseRollsNear,
        fullCameraIndex,
        rewind,
        retryFull,
        rewindRetry,
        pendingTick,
        eject,
        finishEject,
        prune,
        opHint,
        /** @param {string} id */
        addPending: (id) => void pending.add(id),
        /** after.playerSpawn: a full scan (sightings, the pending set), then a pending rewind 2 ticks later. @param {any} ev */
        onSpawn(ev) {
            const p = ev.player;
            if (!ctx.valid(p)) return;
            sightPlayer(p);
            if (pending.has(p.id)) ctx.later(2, () => { if (ctx.valid(p)) retryFull(p); }, "B spawn rewind");
        },
        /** before.playerLeave (restricted: reads only, the store write deferred). @param {any} ev */
        onLeave(ev) {
            const p = ev.player;
            const id = p.id, name = p.name;
            const s = scanPlayer(p);
            pending.delete(id);
            ctx.run(() => sightHolder(ctx.store, id, s.rolls, ctx.now(), name), "B leave sighting");
        },
        /** after.entityDie: a dead player's items are sighted where they fell, 1 tick later. @param {any} ev */
        onDie(ev) {
            const e = ev.deadEntity;
            if (!e || e.typeId !== "minecraft:player") return;
            const dim = e.dimension;
            const l = e.location;
            const loc = { x: l.x, y: l.y, z: l.z };
            ctx.later(1, () => {
                const rolls = looseRollsNear(dim, loc, DEATH_RADIUS);
                if (rolls.length) sightLoose(ctx.store, rolls, ctx.now());
            }, "B death sighting");
        },
        /** after.blockContainerOpened: the rolls in the opened container are seen (hold = ""). @param {any} ev */
        onContainerOpened(ev) {
            let c;
            try {
                c = ev.block?.getComponent("minecraft:inventory")?.container;
            } catch {
                return;
            }
            if (!c) return;
            let size = 0;
            try {
                size = c.size;
            } catch {
                return;
            }
            const s = scanContainer(c, size);
            if (s.rolls.length) sightLoose(ctx.store, s.rolls, ctx.now());
        },
        /** Periodic (SWEEP_TICKS): one online player's inventory, round-robin. */
        sweepTick() {
            const ps = ctx.players();
            if (!ps.length) return;
            rr = rr % ps.length;
            const p = ps[rr++];
            if (ctx.valid(p)) sightPlayer(p);
        },
        /** Periodic (ITEM_SWEEP_TICKS): item entities near every online player, each read once per sweep. */
        itemSweepTick() {
            /** @type {Set<string>} */
            const rolls = new Set();
            /** @type {Set<string>} item entities already read in this sweep */
            const seen = new Set();
            for (const p of ctx.players()) {
                try {
                    if (!ctx.valid(p)) continue;
                    for (const r of looseRollsNear(p.dimension, p.location, ITEM_SWEEP_RADIUS, seen)) rolls.add(r);
                } catch (e) {
                    ctx.error("B item sweep", e);
                }
            }
            if (rolls.size) sightLoose(ctx.store, rolls, ctx.now());
        },
    };
}

/** @typedef {ReturnType<typeof createFilmArea>} FilmArea */
