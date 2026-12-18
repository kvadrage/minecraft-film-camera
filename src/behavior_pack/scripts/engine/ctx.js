// Film Camera — engine/ctx.js: the shared services every engine area gets in install(ctx) (docs/engine-plan.md §5).
// The foundation owns this file; areas never edit it (report a missing service to the integrator).
//
// What lives here, in one place, so five areas can't drift apart:
//  * lifecycle: the world-ready flag, init() at worldLoad (fail closed: world reads throw before the world is loaded,
//    so nothing starts half-initialised; retried every 20 ticks), onWorldLoad(tag, fn) hooks in install order, tick();
//  * log / dbg / error (rate-limited, recorded in ctx.health for the E2E), version;
//  * run / later / runInterval / clearRun (system.* with an error net), every() (periodic tasks of the main tick);
//  * on / emit: ONE subscription per world event, fanned out to the areas (engine/dispatch.js): names "after.<event>"
//    and "before.<event>" (world.afterEvents / beforeEvents) plus the synthetic "input.button" (Sneak / Jump pressed —
//    real or injected by the E2E) and "settings.changed";
//  * sessions: per-player state (Session), created on first use, dropped when the player leaves;
//  * input seams: ctx.input.* reads (joystick, input mode, sneaking, the Sneak button held) with the E2E's ctx.inject.*
//    overrides;
//  * rights: isAdmin, game mode, permission level, Visitor;
//  * items: inventory and slot helpers, our item data (core/item_data.js) with the §1 size checks and lore, give() with
//    the decision-14 leftover rule (nothing is ever dropped), new cameras / exposed films / snapshots;
//  * the world store: the KV adapter (engine/kv.js), ONE film store (core/film_store.js) and ONE Photo Frame index
//    (core/frames.js), loaded at world load from getDynamicPropertyIds();
//  * settings: read access to the world settings (core/settings.js); E writes through ctx.settings.save();
//  * the actionbar arbiter per player (core/actionbar.js), rendered every tick; msg / chat / sound helpers;
//  * player preferences (filmcam:pref.tier, filmcam:pref.seen); visibleEntities (shared by capture and thermal).
// Before-event handlers run in restricted mode: use only the reads (session, input, rights, items.read*), never the
// writes (items.write*, give, prefs.set, settings.save, actionbar, sounds) — defer them with ctx.run.

import { world, system, GameMode, PlayerPermissionLevel, CommandPermissionLevel, EquipmentSlot, ItemStack, InputButton, ButtonState } from "@minecraft/server";
import { createDispatcher, createScheduler } from "./dispatch.js";
import { worldKV } from "./kv.js";
import { setStubLogger } from "./registry.js";
import { loadStore } from "../core/film_store.js";
import { loadFrames } from "../core/frames.js";
import { FEATURES, SETTINGS_PROPERTY, defaults, parseStored, serializeSettings } from "../core/settings.js";
import { createActionbar, postMessage, setProgress, setStatus, clearAll, endAlert, render } from "../core/actionbar.js";
import { initialState } from "../core/viewfinder.js";
import { debounceInit } from "../core/press.js";
import { PROPERTY_MAX, utf8Bytes } from "../core/codec.js";
import {
    CAM_DP, FILM_DP, SNAP_DP, PIC_DP, ITEM_CAMERA, ITEM_EXPOSED, parseCam, serializeCam, camLore, parseFilmData,
    serializeFilm, filmLore, checkSnapshotItem, snapLore, dpMax,
} from "../core/item_data.js";
import { tr } from "../text.js";

const LOG = "[FilmCamera]";
/** The player inventory slots our scans cover (hotbar included). */
export const INVENTORY_SLOTS = 36;
/** Player preference properties (filmcam:pref.<name>). */
export const PREFS = Object.freeze(["tier", "seen"]);
/** Entity types visibleEntities() never returns (spec §6: items, orbs, projectiles, clouds, lightning). */
export const NOT_VISIBLE_TYPES = Object.freeze([
    "minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:snowball", "minecraft:egg", "minecraft:ender_pearl",
    "minecraft:splash_potion", "minecraft:lingering_potion", "minecraft:xp_bottle", "minecraft:thrown_trident",
    "minecraft:fireball", "minecraft:small_fireball", "minecraft:dragon_fireball", "minecraft:wither_skull",
    "minecraft:wither_skull_dangerous", "minecraft:shulker_bullet", "minecraft:fishing_hook", "minecraft:llama_spit",
    "minecraft:wind_charge_projectile", "minecraft:breeze_wind_charge_projectile", "minecraft:ice_ball",
    "minecraft:fireworks_rocket", "minecraft:area_effect_cloud", "minecraft:lightning_bolt",
]);
const ERROR_LOG_GAP = 200; // ticks between two log lines of the same failing place
/** ctx.health.errors keeps the most recent failures (errorCount counts them all). */
export const HEALTH_MAX = 50;

/**
 * @typedef {import("@minecraft/server").Player} Player
 * @typedef {import("@minecraft/server").Entity} Entity
 * @typedef {import("@minecraft/server").Dimension} Dimension
 * @typedef {import("@minecraft/server").Vector3} Vector3
 * @typedef {import("@minecraft/server").Container} Container
 * @typedef {import("@minecraft/server").ContainerSlot} ContainerSlot
 * @typedef {import("../core/viewfinder.js").VfState} VfState
 * @typedef {import("../core/press.js").Debounce} Debounce
 * @typedef {import("../core/actionbar.js").ActionbarState} ActionbarState
 * @typedef {import("../core/film_store.js").FilmStore} FilmStore
 * @typedef {import("../core/frames.js").Frames} Frames
 * @typedef {import("../core/settings.js").SettingsValues} SettingsValues
 * @typedef {import("../core/item_data.js").CamData} CamData
 * @typedef {import("../core/item_data.js").FilmData} FilmData
 * @typedef {import("../core/item_data.js").SnapshotItem} SnapshotItem
 * @typedef {import("./queue_engine.js").QueueApi} QueueApi
 * @typedef {ContainerSlot | ItemStack} ItemSource  anything with getDynamicProperty (a live slot or a copy)
 */
/**
 * Per-player state (docs/engine-plan.md §6). Each area writes only its own fields.
 * @typedef {Object} Session
 * @property {string} id player.id
 * @property {string} name player.name
 * @property {Player} player the live Player (refreshed on every ctx.session(player))
 * @property {number} since the tick the session was created
 * @property {VfState} vf A: the viewfinder reducer state (core/viewfinder.js), replaced after every step(); the press
 *   engine reads it (isRaised, sneakLowerTick) inside before-events
 * @property {Debounce} deb press engine: the press debounce of filmcam items (core/press.js)
 * @property {Debounce} blockDeb press engine: the debounce of taps on our blocks with any other item / an empty hand
 * @property {ActionbarState} ab ctx: the actionbar arbiter (use ctx.actionbar / ctx.msg, never directly)
 * @property {Record<string, number>} itemHintAt press engine: item kind → tick of the last selection hint
 * @property {Set<string>} once press engine: one-time hints already shown this session
 * @property {Record<string, any>} a A's private per-player state
 * @property {Record<string, any>} b B's private per-player state
 * @property {Record<string, any>} c C's private per-player state
 * @property {Record<string, any>} d D's private per-player state
 * @property {Record<string, any>} e E's private per-player state
 */
/**
 * @typedef {{ index: number, typeId: string, amount: number, dp: Record<string, unknown> }} SlotScan
 *   one inventory slot: its index, item, and the requested dynamic properties (read through the ContainerSlot)
 * @typedef {{ sound?: string, pitch?: number, volume?: number, hold?: number, soft?: boolean, alert?: boolean }} MsgOptions
 *   soft: a hint that gives way to the next status or progress line instead of holding them back for 60 ticks
 *   (the press engine's selection hints: a raise right after selecting the camera shows its status at once)
 *   hold: ticks (at least 20, default 60); alert: a refusal the player must see ('Camera busy, try again') — no
 *   ordinary message replaces it while it is held (core/actionbar.js)
 */

// ── state ──────────────────────────────────────────────────────────────────────
let ready = false;
let readyTick = 0;
let version = "0.0.0";
let debug = false;
/** @type {FilmStore | null} */
let store = null;
/** @type {Frames | null} */
let frames = null;
/** @type {SettingsValues} */
let settingsValues = defaults();
/** @type {Record<string, any>} */
let settingsExtra = {};
/** @type {Readonly<SettingsValues> | null} */
let settingsView = null;
/** @type {{ tag: string, fn: () => void }[]} */
const initHooks = [];
/** @type {Map<string, Session>} */
const sessions = new Map();
/** @type {Map<string, number>} where → tick of its last log line */
const lastErrorLog = new Map();
const health = {
    /** The most recent failures (at most HEALTH_MAX); seq = their number in errorCount. @type {{ seq: number, where: string, message: string, tick: number }[]} */
    errors: [],
    /** Every failure since the script started (keeps counting when `errors` is full: the E2E compares this). */
    errorCount: 0,
    /** @type {string[]} init hooks that threw */
    initFailed: [],
};
const injected = {
    /** @type {Map<string, { x: number, y: number }>} */
    movement: new Map(),
    /** @type {Map<string, string>} */
    mode: new Map(),
    /** @type {Map<string, boolean>} */
    sneaking: new Map(),
    /** @type {Map<string, boolean>} */
    sneakHeld: new Map(),
};

const now = () => system.currentTick;
const log = (/** @type {string} */ m) => console.warn(`${LOG} ${m}`);

/**
 * Log a failure (first time per place, then at most once per ERROR_LOG_GAP ticks) and record it for the E2E.
 * @param {string} where
 * @param {unknown} err
 */
function error(where, err) {
    const t = now();
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    health.errorCount += 1;
    if (health.errors.length >= HEALTH_MAX) health.errors.shift();
    health.errors.push({ seq: health.errorCount, where, message, tick: t });
    const last = lastErrorLog.get(where);
    if (last === undefined || t - last >= ERROR_LOG_GAP || t < last) {
        lastErrorLog.set(where, t);
        log(`${where} failed: ${message}${err instanceof Error && err.stack ? `\n${err.stack}` : ""}`);
    }
}

setStubLogger((m) => log(m));

// ── events ─────────────────────────────────────────────────────────────────────
/**
 * The source of an event name (engine/dispatch.js Source), or null.
 * @param {string} name
 */
function resolveEvent(name) {
    if (name === "input.button") {
        return {
            /** @param {(...args: any[]) => void} d */
            subscribe(d) {
                world.afterEvents.playerButtonInput.subscribe((ev) => {
                    d(ev.player, ev.button === InputButton.Sneak ? "sneak" : "jump", now());
                }, { buttons: [InputButton.Jump, InputButton.Sneak], state: ButtonState.Pressed });
            },
        };
    }
    if (name === "settings.changed") return { subscribe() {} };
    const m = /^(after|before)\.([A-Za-z]+)$/.exec(name);
    if (!m) return null;
    const signals = /** @type {any} */ (m[1] === "after" ? world.afterEvents : world.beforeEvents);
    const signal = signals[m[2]];
    if (!signal || typeof signal.subscribe !== "function") return null;
    return {
        /** @param {(...args: any[]) => void} d */
        subscribe(d) {
            signal.subscribe((/** @type {any} */ ev) => d(ev));
        },
    };
}

const dispatcher = createDispatcher({ resolve: resolveEvent, ready: () => ready, onError: error });
const scheduler = createScheduler({ onError: error });

// ── sessions ───────────────────────────────────────────────────────────────────
/** @param {Player} player @returns {Session} */
function newSession(player) {
    return {
        id: player.id, name: player.name, player, since: now(),
        vf: initialState(), deb: debounceInit(), blockDeb: debounceInit(), ab: createActionbar(), itemHintAt: {}, once: new Set(),
        a: {}, b: {}, c: {}, d: {}, e: {},
    };
}

/** The player's session (created on first use; the Player reference refreshed). @param {Player} player @returns {Session} */
function session(player) {
    let s = sessions.get(player.id);
    if (!s) {
        s = newSession(player);
        sessions.set(player.id, s);
    } else s.player = player;
    return s;
}

/** Drop sessions of players who are no longer online (a missed leave). */
function sweepSessions() {
    const online = new Set(world.getAllPlayers().map((p) => p.id));
    for (const id of [...sessions.keys()]) if (!online.has(id)) sessions.delete(id);
}

// ── actionbar ──────────────────────────────────────────────────────────────────
/** @param {Session} s @param {number} t */
function flushActionbar(s, t) {
    const c = render(s.ab, t);
    if (c === undefined) return;
    try {
        if (s.player.isValid) s.player.onScreenDisplay.setActionBar(c);
    } catch (e) {
        error("actionbar", e);
    }
}

// ── items ──────────────────────────────────────────────────────────────────────
/** @param {Player} player @returns {Container | undefined} */
function inventory(player) {
    try {
        return player.getComponent("minecraft:inventory")?.container;
    } catch {
        return undefined;
    }
}
/** @param {Player} player @param {number} index @returns {ContainerSlot | undefined} */
function slotAt(player, index) {
    const c = inventory(player);
    if (!c || !Number.isInteger(index) || index < 0 || index >= Math.min(INVENTORY_SLOTS, c.size)) return undefined;
    try {
        return c.getSlot(index);
    } catch {
        return undefined;
    }
}
/** @param {ContainerSlot | undefined} s @returns {string | undefined} */
function typeOf(s) {
    try {
        return s && s.isValid && s.hasItem() ? s.typeId : undefined;
    } catch {
        return undefined;
    }
}
/** @param {ItemSource | undefined} src @param {string} key */
function readDP(src, key) {
    try {
        return src ? src.getDynamicProperty(key) : undefined;
    } catch {
        return undefined;
    }
}
/**
 * Write one of our item properties through a live slot (or onto a new stack), with the size checks of §1 / §14.
 * Throws RangeError over the cap (a bug: never written) and whatever the engine throws.
 * @param {ItemSource} target
 * @param {string} key
 * @param {string | number | boolean | undefined} value
 */
function writeDP(target, key, value) {
    if (typeof value === "string") {
        const bytes = utf8Bytes(value);
        const max = dpMax(key) ?? PROPERTY_MAX;
        if (bytes > max) throw new RangeError(`item property ${key}: ${bytes} bytes, more than ${max}`);
    }
    target.setDynamicProperty(key, value);
}

const items = {
    /** The player's 36-slot inventory container. @param {Player} player */
    inventory,
    /** The main-hand slot (a live ContainerSlot), or undefined. @param {Player} player @returns {ContainerSlot | undefined} */
    mainhand(player) {
        try {
            return player.getComponent("minecraft:equippable")?.getEquipmentSlot(EquipmentSlot.Mainhand);
        } catch {
            return undefined;
        }
    },
    /** player.selectedSlotIndex, or -1. @param {Player} player */
    selected(player) {
        try {
            return player.selectedSlotIndex;
        } catch {
            return -1;
        }
    },
    /** A live inventory slot 0..35, or undefined. */
    slot: slotAt,
    /** The item type in a slot, or undefined (empty, invalid). */
    typeOf,
    /**
     * The 36 slots: null for an empty slot, else the item and the requested properties (reads only).
     * @param {Player} player
     * @param {string[]} [keys] dynamic properties to read for every item
     * @returns {(SlotScan | null)[]}
     */
    scan(player, keys = []) {
        /** @type {(SlotScan | null)[]} */
        const out = [];
        const c = inventory(player);
        const n = c ? Math.min(INVENTORY_SLOTS, c.size) : 0;
        for (let i = 0; i < INVENTORY_SLOTS; i++) {
            if (!c || i >= n) {
                out.push(null);
                continue;
            }
            try {
                const s = c.getSlot(i);
                if (!s.hasItem()) {
                    out.push(null);
                    continue;
                }
                /** @type {Record<string, unknown>} */
                const dp = {};
                for (const k of keys) dp[k] = s.getDynamicProperty(k);
                out.push({ index: i, typeId: s.typeId, amount: s.amount, dp });
            } catch {
                out.push(null);
            }
        }
        return out;
    },
    /**
     * The first slot holding typeId (and passing match), or -1.
     * @param {Player} player
     * @param {string} typeId
     * @param {(slot: ContainerSlot, index: number) => boolean} [match]
     */
    findIndex(player, typeId, match) {
        const c = inventory(player);
        if (!c) return -1;
        for (let i = 0; i < Math.min(INVENTORY_SLOTS, c.size); i++) {
            try {
                const s = c.getSlot(i);
                if (s.hasItem() && s.typeId === typeId && (!match || match(s, i))) return i;
            } catch { /* invalid slot */ }
        }
        return -1;
    },
    readDP,
    writeDP,
    /** The camera data of a slot / stack (core/item_data.js parseCam: defaults without data, null when unreadable). @param {ItemSource | undefined} src */
    readCam: (src) => parseCam(readDP(src, CAM_DP)),
    /** Write the camera data and its lore (serializeCam asserts ≤ CAM_DATA_MAX = 340 B: v0.1's 300 B + the v0.2 dev marks). @param {ItemSource} target @param {CamData} cam */
    writeCam(target, cam) {
        writeDP(target, CAM_DP, serializeCam(cam));
        target.setLore(camLore(cam));
    },
    /**
     * Read-modify-write of a camera's data (the viewfinder writes id/mode/zoom, the film area writes film): fn gets a
     * copy and returns the new data (or null to write nothing). An unreadable property is never overwritten (null).
     * @param {ContainerSlot} slot a live slot that holds the camera (checked)
     * @param {(cam: CamData) => CamData | null} fn
     * @returns {CamData | null} what was written
     */
    updateCam(slot, fn) {
        if (typeOf(slot) !== ITEM_CAMERA) return null;
        const cur = parseCam(readDP(slot, CAM_DP));
        if (!cur) return null;
        const next = fn({ ...cur, film: cur.film ? { ...cur.film } : null });
        if (!next) return null;
        items.writeCam(slot, next);
        return next;
    },
    /**
     * The camera with this id: the selected slot first, then the 36 slots (spec §6 commit search).
     * @param {Player} player
     * @param {string} camId
     * @returns {{ slot: ContainerSlot, index: number } | undefined}
     */
    findCamera(player, camId) {
        if (!camId) return undefined;
        const sel = items.selected(player);
        const isIt = (/** @type {ContainerSlot | undefined} */ s) => typeOf(s) === ITEM_CAMERA && parseCam(readDP(s, CAM_DP))?.id === camId;
        const first = slotAt(player, sel);
        if (first && isIt(first)) return { slot: first, index: sel };
        for (let i = 0; i < INVENTORY_SLOTS; i++) {
            if (i === sel) continue;
            const s = slotAt(player, i);
            if (s && isIt(s)) return { slot: s, index: i };
        }
        return undefined;
    },
    /** The exposed film data of a slot / stack, or null. @param {ItemSource | undefined} src */
    readFilm: (src) => parseFilmData(readDP(src, FILM_DP)),
    /** Write the exposed film data and its lore (serializeFilm asserts ≤ 400 B). @param {ItemSource} target @param {FilmData} film */
    writeFilm(target, film) {
        writeDP(target, FILM_DP, serializeFilm(film));
        target.setLore(filmLore(film));
    },
    /** The raw snapshot pair of a slot / stack. @param {ItemSource | undefined} src */
    readSnapshot: (src) => ({ snap: readDP(src, SNAP_DP), pic: readDP(src, PIC_DP) }),
    /** A new Film Camera, optionally with data (fixtures, creative tools). @param {CamData} [cam] */
    newCamera(cam) {
        const s = new ItemStack(ITEM_CAMERA, 1);
        if (cam) items.writeCam(s, cam);
        return s;
    },
    /** A new Exposed Film carrying `film` (+ lore). @param {FilmData} film */
    newExposedFilm(film) {
        const s = new ItemStack(ITEM_EXPOSED, 1);
        items.writeFilm(s, film);
        return s;
    },
    /**
     * A new snapshot item from its two properties (the darkroom's result, a frame record's frames.snapshotItem()):
     * the id must match snap.p, snap + pic ≤ 12,000 bytes with a v0.2 P2 picture and ≤ 8,000 with v0.1's P1
     * (item_data.checkSnapshotItem → codec.snapshotMax, RangeError), lore from the snap, the name tag if any. The
     * picture itself is not decoded here.
     * @param {SnapshotItem} item
     */
    newSnapshot(item) {
        const snap = checkSnapshotItem(item);
        const s = new ItemStack(item.typeId, 1);
        s.setDynamicProperties({ [SNAP_DP]: item.snap, [PIC_DP]: item.pic });
        s.setLore(snapLore(snap));
        if (item.name) s.nameTag = item.name;
        return s;
    },
    /**
     * addItem with the decision-14 rule: true = all of it is in the inventory; false = not added (F18: the leftover
     * the engine returns is a copy — discarded, NOTHING is dropped; the caller keeps the data where it was and tells
     * the player 'Make room in your inventory'). Give single items: a stack of several could be split.
     * @param {Player} player
     * @param {ItemStack} stack
     */
    give(player, stack) {
        const c = inventory(player);
        if (!c) return false;
        try {
            return c.addItem(stack) === undefined;
        } catch (e) {
            error("items.give", e);
            return false;
        }
    },
    /** Empty slots among the 36. @param {Player} player */
    freeSlots(player) {
        const c = inventory(player);
        try {
            return c ? c.emptySlotsCount : 0;
        } catch {
            return 0;
        }
    },
    /** @param {Player} player */
    hasFreeSlot: (player) => items.freeSlots(player) > 0,
    /**
     * Take one item of typeId from slot `index` (amount − 1, or clear the last one): film loading (§6 step 1).
     * @param {Player} player @param {number} index @param {string} typeId
     * @returns {boolean} false if the slot no longer holds typeId
     */
    takeOne(player, index, typeId) {
        const s = slotAt(player, index);
        if (!s || typeOf(s) !== typeId) return false;
        if (s.amount > 1) s.amount = s.amount - 1;
        else s.setItem(undefined);
        return true;
    },
    /**
     * Clear exactly one captured slot, only if it still holds what was captured (a hang clears the snapshot's slot).
     * @param {Player} player @param {number} index @param {(slot: ContainerSlot) => boolean} expect
     */
    clearSlot(player, index, expect) {
        const s = slotAt(player, index);
        if (!s || typeOf(s) === undefined || !expect(s)) return false;
        s.setItem(undefined);
        return true;
    },
    /**
     * Replace exactly one captured slot's item (the last snapshot of an emptied film takes the film's slot).
     * @param {Player} player @param {number} index @param {(slot: ContainerSlot) => boolean} expect @param {ItemStack} stack
     */
    replaceSlot(player, index, expect, stack) {
        const s = slotAt(player, index);
        if (!s || typeOf(s) === undefined || !expect(s)) return false;
        s.setItem(stack);
        return true;
    },
};

// ── settings ───────────────────────────────────────────────────────────────────
function loadSettings() {
    const raw = world.getDynamicProperty(SETTINGS_PROPERTY);
    const r = parseStored(raw);
    if (!r.ok) log("the world settings were unreadable: defaults are in effect");
    settingsValues = r.values;
    settingsExtra = r.extra;
    settingsView = null;
}

// ── the context ────────────────────────────────────────────────────────────────
export const ctx = {
    // lifecycle
    /** main.js only: the version string (main.js VERSION). @param {{ version: string }} o */
    boot(o) {
        version = o.version;
    },
    get version() {
        return version;
    },
    get ready() {
        return ready;
    },
    /** The tick init() finished (uptime = now − readyTick). */
    get readyTick() {
        return readyTick;
    },
    /** Failures since the script started: errorCount (all of them; the E2E fails a test that raises it), errors (the last 50), initFailed. */
    health,
    /**
     * An init hook, run once at world load after the foundation's own loads (store, frames, settings), in install
     * order. A hook that throws is logged and recorded (health.initFailed); the others still run.
     * @param {string} tag owner + purpose ("A restore scan")
     * @param {() => void} fn
     */
    onWorldLoad(tag, fn) {
        initHooks.push({ tag, fn });
    },
    /** main.js: on worldLoad, and retried by tick() every 20 ticks until it succeeds. */
    init() {
        if (ready) return;
        try {
            world.getDynamicPropertyIds(); // throws until the world is loaded (early execution)
        } catch {
            return;
        }
        try {
            loadSettings();
            const s = loadStore(ctx.kv, now());
            store = s.store;
            const fs = loadFrames(ctx.kv);
            frames = fs.frames;
            for (const [what, list] of /** @type {[string, string[]][]} */ ([["created", s.created], ["deleted", s.deleted], ["raised", s.raised], ["damaged", s.damaged]])) {
                if (list.length) log(`film store at load: roll records ${what}: ${list.join(", ")}`);
            }
            // v0.2: parts of a multi-part frame record whose part 0 is gone (a crash between the writes or deletes of one frame)
            if (s.orphanParts.length) log(`film store at load: frame parts without their frame deleted: ${s.orphanParts.join(", ")}`);
            if (fs.damaged.length) log(`photo frame records unreadable at load: ${fs.damaged.join(", ")}`);
        } catch (e) {
            error("init", e);
            return; // fail closed: retried
        }
        for (const h of initHooks) {
            try {
                h.fn();
            } catch (e) {
                health.initFailed.push(h.tag);
                error(`init ${h.tag}`, e);
            }
        }
        ready = true;
        readyTick = now();
        // tests/e2e/run.sh and tools/client-emu/scene.sh wait for this line
        console.log(`${LOG} v${version} loaded`);
    },
    /** main.js: every tick — the init retry, the periodic tasks, the actionbar, the session sweep. */
    tick() {
        const t = now();
        if (!ready) {
            if (t % 20 === 0) ctx.init();
            return;
        }
        scheduler.run(t);
        for (const s of sessions.values()) flushActionbar(s, t);
        if (t % 100 === 0) {
            try {
                sweepSessions();
            } catch (e) {
                error("sessions", e);
            }
        }
    },

    // logging
    log,
    /** Logged only while /filmcam:debug is on. @param {string} m */
    dbg(m) {
        if (debug) log(`debug: ${m}`);
    },
    get debug() {
        return debug;
    },
    set debug(v) {
        debug = v === true;
    },
    error,

    // time and scheduling
    now,
    /** Wall clock in ms (the work queue's time budget). */
    clock: () => Date.now(),
    /** system.run with an error net (end of the current tick inside an event; next tick otherwise). @param {() => void} fn @param {string} [tag] */
    run(fn, tag = "run") {
        return system.run(() => {
            try {
                fn();
            } catch (e) {
                error(tag, e);
            }
        });
    },
    /** system.runTimeout with an error net. @param {number} ticks @param {() => void} fn @param {string} [tag] */
    later(ticks, fn, tag = "later") {
        return system.runTimeout(() => {
            try {
                fn();
            } catch (e) {
                error(tag, e);
            }
        }, Math.max(0, Math.floor(ticks)));
    },
    /** system.runInterval with an error net (the work queue's slice). @param {() => void} fn @param {number} ticks @param {string} [tag] */
    runInterval(fn, ticks, tag = "interval") {
        return system.runInterval(() => {
            try {
                fn();
            } catch (e) {
                error(tag, e);
            }
        }, Math.max(1, Math.floor(ticks)));
    },
    /** @param {number} id */
    clearRun(id) {
        system.clearRun(id);
    },
    /**
     * A periodic task of the main tick (only while ready; each in its own try/catch).
     * @param {number} ticks
     * @param {string} tag owner + purpose
     * @param {(now: number) => void} fn
     * @param {number} [offset] spreads tasks of the same period
     */
    every(ticks, tag, fn, offset = 0) {
        scheduler.every(ticks, tag, fn, offset);
    },

    // events
    /**
     * Listen to an event (docs/engine-plan.md §5): "after.<name>" / "before.<name>" (world.afterEvents /
     * world.beforeEvents, the raw event object as the argument), "input.button" (player, "sneak" | "jump", tick) or
     * "settings.changed" (values, previous). Returns off(). Before-event handlers run in restricted mode.
     * @param {string} name
     * @param {(...args: any[]) => void} fn
     * @param {string} [tag] the owner ("A", "B", … "press", "ctx"), for error logs
     */
    on: (name, fn, tag) => dispatcher.on(name, fn, tag),
    /** Dispatch an event now (synthetic events; the E2E). @param {string} name @param {...any} args */
    emit: (name, ...args) => dispatcher.emit(name, ...args),
    /** Diagnostics: event names with their handlers' tags, periodic tasks. */
    listeners: () => ({ events: dispatcher.listeners(), tasks: scheduler.list() }),

    // players and sessions
    session,
    /** @param {string} id @returns {Session | undefined} */
    sessionOf: (id) => sessions.get(id),
    /** @returns {Session[]} */
    sessions: () => [...sessions.values()],
    /** @returns {Player[]} */
    players: () => world.getAllPlayers(),
    /** @param {string} id @returns {Player | undefined} */
    playerById(id) {
        return world.getAllPlayers().find((p) => p.id === id);
    },
    /** @param {string} name @returns {Player | undefined} */
    playerByName(name) {
        return world.getAllPlayers().find((p) => p.name === name);
    },
    /** player?.isValid, never throws. @param {Player | undefined} p */
    valid(p) {
        try {
            return !!p && p.isValid;
        } catch {
            return false;
        }
    },

    // input seams (the E2E injects; the game reads the player)
    input: {
        /** The joystick / WASD vector (inputInfo.getMovementVector), or the injected one. @param {Player} player @returns {{ x: number, y: number }} */
        movement(player) {
            const v = injected.movement.get(player.id);
            if (v) return { x: v.x, y: v.y };
            try {
                const m = player.inputInfo.getMovementVector();
                return { x: m.x, y: m.y };
            } catch {
                return { x: 0, y: 0 };
            }
        },
        /** inputInfo.lastInputModeUsed ("Touch", "KeyboardAndMouse", "Gamepad", "MotionController"), or the injected one; undefined when unreadable. @param {Player} player @returns {string | undefined} */
        mode(player) {
            if (injected.mode.has(player.id)) return injected.mode.get(player.id);
            try {
                return String(player.inputInfo.lastInputModeUsed);
            } catch {
                return undefined;
            }
        },
        /** player.isSneaking, or the injected value. @param {Player} player */
        sneaking(player) {
            const v = injected.sneaking.get(player.id);
            if (v !== undefined) return v;
            try {
                return player.isSneaking === true;
            } catch {
                return false;
            }
        },
        /**
         * The Sneak BUTTON held down now (inputInfo.getButtonState(Sneak) = Pressed), or the injected value; false when
         * unreadable. A controller's or keyboard's hold — touch reports the button as a 1-tick pulse (InputButton.Sneak),
         * so core/press.js reads it only off touch. @param {Player} player
         */
        sneakHeld(player) {
            const v = injected.sneakHeld.get(player.id);
            if (v !== undefined) return v;
            try {
                return player.inputInfo.getButtonState(InputButton.Sneak) === ButtonState.Pressed;
            } catch {
                return false;
            }
        },
    },
    /** E2E only: overrides for simulated players, which have no real input. */
    inject: {
        /** @param {string} playerId @param {{ x: number, y: number } | undefined} v undefined clears */
        movement(playerId, v) {
            if (v) injected.movement.set(playerId, { x: v.x, y: v.y });
            else injected.movement.delete(playerId);
        },
        /** @param {string} playerId @param {string | undefined} m */
        mode(playerId, m) {
            if (m === undefined) injected.mode.delete(playerId);
            else injected.mode.set(playerId, m);
        },
        /** @param {string} playerId @param {boolean | undefined} b */
        sneaking(playerId, b) {
            if (b === undefined) injected.sneaking.delete(playerId);
            else injected.sneaking.set(playerId, b);
        },
        /** The Sneak button held (getButtonState): simulated players can't hold one. @param {string} playerId @param {boolean | undefined} b */
        sneakHeld(playerId, b) {
            if (b === undefined) injected.sneakHeld.delete(playerId);
            else injected.sneakHeld.set(playerId, b);
        },
        /** A Sneak / Jump press, dispatched like a real playerButtonInput Pressed. @param {Player} player @param {"sneak" | "jump"} button */
        button(player, button) {
            dispatcher.emit("input.button", player, button, now());
        },
        /** Clear every override (of one player, or all). @param {string} [playerId] */
        clear(playerId) {
            for (const m of [injected.movement, injected.mode, injected.sneaking, injected.sneakHeld]) {
                if (playerId === undefined) m.clear();
                else m.delete(playerId);
            }
        },
        /**
         * E2E only (the harness, after it deleted store / frame records of earlier runs or a failed test): rebuild
         * ctx.store and ctx.frames from the world properties, as at world load. Never called in play.
         */
        reloadWorldStore() {
            if (!ready) return;
            store = loadStore(ctx.kv, now()).store;
            frames = loadFrames(ctx.kv).frames;
        },
    },

    // rights
    /** Operator (the local host, a Realm owner) or anyone with GameDirectors command rights (CLAUDE.md). @param {Player} player */
    isAdmin(player) {
        try {
            if (player.playerPermissionLevel === PlayerPermissionLevel.Operator) return true;
        } catch { /* not a player */ }
        try {
            return player.commandPermissionLevel >= CommandPermissionLevel.GameDirectors;
        } catch {
            return false;
        }
    },
    /** "Survival" | "Creative" | "Adventure" | "Spectator" ("" when unreadable). @param {Player} player @returns {string} */
    gameMode(player) {
        try {
            return String(player.getGameMode());
        } catch {
            return "";
        }
    },
    /** @param {Player} player */
    isCreative: (player) => ctx.gameMode(player) === GameMode.Creative,
    /** @param {Player} player */
    isSpectator: (player) => ctx.gameMode(player) === GameMode.Spectator,
    /** @param {Player} player */
    isAdventure: (player) => ctx.gameMode(player) === GameMode.Adventure,
    /** playerPermissionLevel (Visitor 0, Member 1, Operator 2, Custom 3; -1 when unreadable). @param {Player} player @returns {number} */
    permissionLevel(player) {
        try {
            return player.playerPermissionLevel;
        } catch {
            return -1;
        }
    },
    /** @param {Player} player */
    isVisitor: (player) => ctx.permissionLevel(player) === PlayerPermissionLevel.Visitor,
    /** The rights reading the core modules take (core/frames.js PlayerReading). @param {Player} player */
    playerReading(player) {
        return { id: player.id, name: player.name, gameMode: ctx.gameMode(player), permissionLevel: ctx.permissionLevel(player) };
    },

    // items
    items,

    // the world store
    /** World dynamic properties as a KV (+ totalBytes for /filmcam:status). */
    kv: worldKV(/** @type {any} */ (world)),
    /** THE film store (core/film_store.js), loaded at world load. Throws before that (fail closed). @returns {FilmStore} */
    get store() {
        if (!store) throw new Error("the film store is not loaded yet");
        return store;
    },
    /** THE Photo Frame index (core/frames.js), loaded at world load. Throws before that. @returns {Frames} */
    get frames() {
        if (!frames) throw new Error("the photo frame index is not loaded yet");
        return frames;
    },

    // settings
    settings: {
        /** The build features (core/settings.js FEATURES: telephoto false until P10). */
        features: FEATURES,
        /** The current world settings (read-only copy). @returns {Readonly<SettingsValues>} */
        get() {
            if (!settingsView) settingsView = Object.freeze({ ...settingsValues });
            return settingsView;
        },
        /** Unknown keys kept from the stored value. */
        extra: () => ({ ...settingsExtra }),
        /**
         * E only (the handbook's settings page, /filmcam:set; the E2E): store new values (validated like the loader,
         * unknown keys kept), then "settings.changed" (values, previous). Normal mode only.
         * @param {Record<string, any>} values
         */
        save(values) {
            const prev = ctx.settings.get();
            const json = serializeSettings(values, settingsExtra);
            world.setDynamicProperty(SETTINGS_PROPERTY, json);
            const r = parseStored(json);
            settingsValues = r.values;
            settingsExtra = r.extra;
            settingsView = null;
            dispatcher.emit("settings.changed", ctx.settings.get(), prev);
        },
    },

    // actionbar, messages, sounds
    actionbar: {
        /**
         * A short message (held 60 ticks, or `hold` ≥ 20). soft: a hint that the next status or progress line replaces at
         * once; alert: a refusal no ordinary message replaces while it is held (core actionbar.js). Normal mode only.
         * @param {Player} player @param {any} content RawMessage @param {number} [hold] @param {boolean} [soft]
         * @param {boolean} [alert]
         */
        message(player, content, hold, soft = false, alert = false) {
            const s = session(player);
            postMessage(s.ab, content, now(), hold, soft, alert);
            flushActionbar(s, now());
        },
        /** The progress line ('Exposing… 40%'); null clears it. @param {Player} player @param {any} content @param {number} [ttl] */
        progress(player, content, ttl) {
            const s = session(player);
            setProgress(s.ab, content, now(), ttl);
            flushActionbar(s, now());
        },
        /** The status + hint line (raised camera); null clears it. @param {Player} player @param {any} content */
        status(player, content) {
            const s = session(player);
            setStatus(s.ab, content);
            flushActionbar(s, now());
        },
        /** Forget everything for the player (nothing is sent). @param {Player} player */
        clear(player) {
            clearAll(session(player).ab);
        },
        /**
         * End a held alert now: its cause is gone (B's shutter, when the camera takes a press again — a stale 'Camera
         * busy' must not cover that press's 'Click!'). A message that waited behind it shows its hold from now.
         * @param {Player} player
         */
        endAlert(player) {
            const s = session(player);
            endAlert(s.ab);
            flushActionbar(s, now());
        },
    },
    /**
     * An actionbar message from a lang key (args: strings or RawMessages), with an optional sound (spec §13 table).
     * @param {Player} player @param {string} key @param {any[]} [args] @param {MsgOptions} [opts]
     */
    msg(player, key, args = [], opts = {}) {
        ctx.actionbar.message(player, tr(key, ...args), opts.hold, opts.soft === true, opts.alert === true);
        if (opts.sound) ctx.sound(player, opts.sound, opts);
    },
    /** A chat line from a lang key, with an optional sound. @param {Player} player @param {string} key @param {any[]} [args] @param {MsgOptions} [opts] */
    chat(player, key, args = [], opts = {}) {
        try {
            player.sendMessage(tr(key, ...args));
        } catch (e) {
            error("chat", e);
        }
        if (opts.sound) ctx.sound(player, opts.sound, opts);
    },
    /**
     * A sound only this player hears (F27): at the player, or at `location` (v0.2: the shutter other players hear at
     * the photographer's head — positional, never dimension.playSound, which the photographer would hear twice).
     * @param {Player} player @param {string} id @param {{ pitch?: number, volume?: number, location?: Vector3 }} [o]
     */
    sound(player, id, o = {}) {
        try {
            /** @type {{ pitch?: number, volume?: number, location?: Vector3 }} */
            const opt = {};
            if (o.location !== undefined) opt.location = { x: o.location.x, y: o.location.y, z: o.location.z };
            if (o.pitch !== undefined) opt.pitch = o.pitch;
            if (o.volume !== undefined) opt.volume = o.volume;
            player.playSound(id, opt);
        } catch (e) {
            error("sound", e);
        }
    },
    /** A sound everyone nearby hears (the shutter, frame sounds). @param {Dimension} dimension @param {Vector3} location @param {string} id @param {{ pitch?: number, volume?: number }} [o] */
    soundAt(dimension, location, id, o = {}) {
        try {
            /** @type {{ pitch?: number, volume?: number }} */
            const opt = {};
            if (o.pitch !== undefined) opt.pitch = o.pitch;
            if (o.volume !== undefined) opt.volume = o.volume;
            dimension.playSound(id, location, opt);
        } catch (e) {
            error("soundAt", e);
        }
    },

    // player preferences
    prefs: {
        /** filmcam:pref.<name> (tier: unset | fine | text — a stored 'simple', v0.1's retired tier, reads as fine; seen: the first-raise hint was shown). @param {Player} player @param {string} name */
        get(player, name) {
            if (!PREFS.includes(name)) throw new Error(`unknown preference ${name}`);
            try {
                return player.getDynamicProperty(`filmcam:pref.${name}`);
            } catch {
                return undefined;
            }
        },
        /** Normal mode only; undefined deletes. @param {Player} player @param {string} name @param {string | number | boolean | undefined} value */
        set(player, name, value) {
            if (!PREFS.includes(name)) throw new Error(`unknown preference ${name}`);
            player.setDynamicProperty(`filmcam:pref.${name}`, value);
        },
    },

    /**
     * Entities a camera can see near `origin` (spec §6; shared by capture and the thermal markers): no spectators,
     * items, orbs, projectiles, clouds or lightning, not `self`, not invisible (unless includeInvisible), the nearest n.
     * @param {Dimension} dimension
     * @param {Vector3} origin
     * @param {number} radius
     * @param {number} n
     * @param {{ self?: Entity, includeInvisible?: boolean }} [o]
     * @returns {Entity[]}
     */
    visibleEntities(dimension, origin, radius, n, o = {}) {
        let found;
        try {
            // No excludeGameModes: on BDS 1.26.66.1 / 1.26.70.3 that filter drops EVERY non-player entity (areas A and B,
            // E2E 2026-12-13) — spectators are filtered below in JavaScript instead.
            found = dimension.getEntities({
                location: origin, maxDistance: radius, excludeTypes: [...NOT_VISIBLE_TYPES], closest: Math.max(1, 2 * n),
            });
        } catch (e) {
            error("visibleEntities", e);
            return [];
        }
        /** @type {{ e: Entity, d: number }[]} */
        const out = [];
        for (const e of found) {
            try {
                if (!e.isValid || (o.self && e.id === o.self.id)) continue;
                if (e.typeId === "minecraft:player" && String(/** @type {Player} */ (e).getGameMode()) === GameMode.Spectator) continue;
                if (!o.includeInvisible && e.getEffect("invisibility") !== undefined) continue;
                const l = e.location;
                out.push({ e, d: (l.x - origin.x) ** 2 + (l.y - origin.y) ** 2 + (l.z - origin.z) ** 2 });
            } catch { /* gone */ }
        }
        out.sort((a, b) => a.d - b.d);
        return out.slice(0, n).map((x) => x.e);
    },

    /** E2E seams the areas honour (never changed in play). */
    seams: {
        /** E: give the Camera Handbook to the first operator automatically (the E2E sets false: tests get no book). */
        autoBook: true,
    },

    /** The work queue (engine/queue_engine.js sets it in its install, the first one). @type {QueueApi} */
    queue: /** @type {QueueApi} */ (/** @type {unknown} */ (new Proxy({}, {
        get(_, k) {
            throw new Error(`ctx.queue.${String(k)}: the queue engine is not installed`);
        },
    }))),
};

/** @typedef {typeof ctx} Ctx */

// The foundation's own handlers: sessions end when the player leaves (dropped at the end of the tick, so the areas'
// leave handlers still see them), and the after-event catches a leave the before-event missed.
dispatcher.on("before.playerLeave", (/** @type {any} */ ev) => {
    const id = ev.player.id;
    system.run(() => {
        sessions.delete(id);
        ctx.inject.clear(id);
    });
}, "ctx");
dispatcher.on("after.playerLeave", (/** @type {any} */ ev) => {
    sessions.delete(ev.playerId);
}, "ctx");
