// Fakes for area B's engine tests (tests/unit/engine_capture.test.mjs, engine_film.test.mjs): item stacks, slots and
// containers with the engine's semantics (F18 addItem leftovers, F33 typeId throws on an empty slot), a player, a
// Dimension over tests/unit/fakeworld.mjs, a CaptureEnv, and a ctx whose items helpers mirror engine/ctx.js items over
// core/item_data.js, with the REAL work queue (engine/queue_engine.js) and the REAL film store (core/film_store.js).
import { memoryKV, loadStore } from "../../src/behavior_pack/scripts/core/film_store.js";
import {
    CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, parseCam, serializeCam, camLore, parseFilmData, serializeFilm, filmLore,
} from "../../src/behavior_pack/scripts/core/item_data.js";
import { createQueueEngine } from "../../src/behavior_pack/scripts/engine/queue_engine.js";
import { createFakeWorld } from "./fakeworld.mjs";
import { filmCodec } from "./film_codec.mjs";
import { checkKeyArgs, checkRaw, checkForm } from "./lang_args.mjs";

/** A seeded rng (mulberry32). @param {number} seed */
export function rng(seed = 1) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Every item write, in order (the commit's write order is tested against the store's): "item:<key>" / "kv:<key>". */
export const writes = [];

export class FakeStack {
    /** @param {string} typeId @param {number} [amount] */
    constructor(typeId, amount = 1) {
        this.typeId = typeId;
        this.amount = amount;
        /** @type {Map<string, any>} */
        this.dp = new Map();
        /** @type {any[]} */
        this.lore = [];
        const bundle = typeId === "minecraft:bundle" || typeId.endsWith("_bundle");
        this.maxAmount = typeId === "filmcam:film" ? 16 : typeId.startsWith("minecraft:") && !bundle ? 64 : 1;
        /** A bundle's contents (ItemInventoryComponent: 64 slots, F41). @type {FakeContainer | undefined} */
        this.inv = bundle ? new FakeContainer(64) : undefined;
        /** getComponent("minecraft:inventory") throws (a fail-safe test). */
        this.brokenInv = false;
    }
    /** @param {string} k */
    getDynamicProperty(k) { return this.dp.get(k); }
    /** @param {string} k @param {any} v */
    setDynamicProperty(k, v) {
        writes.push(`item:${k}`);
        if (v === undefined) this.dp.delete(k);
        else this.dp.set(k, v);
    }
    /** @param {any[]} l */
    setLore(l) { this.lore = l; }
    getRawLore() { return this.lore; }
    /** ItemInventoryComponent for bundles. @param {string} id */
    getComponent(id) {
        if (id !== "minecraft:inventory" || !this.inv) return undefined;
        if (this.brokenInv) throw new Error("InvalidContainerError");
        return { container: this.inv };
    }
    clone() {
        const s = new FakeStack(this.typeId, this.amount);
        for (const [k, v] of this.dp) s.dp.set(k, v);
        s.lore = this.lore;
        s.brokenInv = this.brokenInv;
        if (this.inv && s.inv) for (let i = 0; i < this.inv.size; i++) s.inv.items[i] = this.inv.items[i]?.clone();
        return s;
    }
}

export class FakeContainer {
    /** @param {number} size */
    constructor(size) {
        this.size = size;
        /** @type {(FakeStack | undefined)[]} */
        this.items = new Array(size).fill(undefined);
        this.broken = false; // a container that throws on every read (fail-safe tests)
    }
    get emptySlotsCount() { return this.items.filter((x) => !x).length; }
    /** @param {number} i */
    getSlot(i) {
        if (this.broken) throw new Error("container gone");
        return new FakeSlot(this, i);
    }
    /** @param {number} i */
    getItem(i) {
        if (this.broken) throw new Error("container gone");
        return this.items[i]?.clone();
    }
    /** @param {number} i @param {FakeStack | undefined} s */
    setItem(i, s) { this.items[i] = s; }
    /** F18: undefined when all fits, else a NEW stack with the leftover. @param {FakeStack} stack */
    addItem(stack) {
        let left = stack.amount;
        for (let i = 0; i < this.size && left > 0; i++) {
            const it = this.items[i];
            if (it && it.typeId === stack.typeId && it.maxAmount > 1 && stack.dp.size === 0 && it.dp.size === 0 && it.amount < it.maxAmount) {
                const n = Math.min(left, it.maxAmount - it.amount);
                it.amount += n;
                left -= n;
            }
        }
        for (let i = 0; i < this.size && left > 0; i++) {
            if (!this.items[i]) {
                const s = stack.clone();
                s.amount = Math.min(left, s.maxAmount);
                this.items[i] = s;
                left -= s.amount;
            }
        }
        if (left <= 0) return undefined;
        const rest = stack.clone();
        rest.amount = left;
        return rest;
    }
    /** @param {(s: FakeStack) => boolean} pred */
    find(pred) { return this.items.findIndex((s) => !!s && pred(s)); }
}

export class FakeSlot {
    /** @param {FakeContainer} c @param {number} i */
    constructor(c, i) { this.c = c; this.i = i; }
    get isValid() { return true; }
    get item() { return this.c.items[this.i]; }
    hasItem() { return !!this.item; }
    get typeId() {
        if (!this.item) throw new Error("The container slot is either empty or is no longer loaded."); // F33
        return this.item.typeId;
    }
    get amount() { return this.item?.amount ?? 0; }
    set amount(n) { if (this.item) this.item.amount = n; }
    /** @param {string} k */
    getDynamicProperty(k) { return this.item?.getDynamicProperty(k); }
    /** @param {string} k @param {any} v */
    setDynamicProperty(k, v) {
        if (!this.item) throw new Error("empty slot");
        this.item.setDynamicProperty(k, v);
    }
    /** @param {any[]} l */
    setLore(l) { if (this.item) this.item.setLore(l); }
    /** @param {FakeStack | undefined} s */
    setItem(s) { this.c.items[this.i] = s; }
}

let itemEntityIds = 0;
/**
 * Item entities for a fake dimension's getEntities({type: "minecraft:item"}). reads: how often its item was read.
 * @param {FakeStack} stack @param {{x: number, y: number, z: number}} location
 */
export function itemEntity(stack, location) {
    const e = {
        typeId: "minecraft:item", id: `-${9000 + ++itemEntityIds}`, location, isValid: true, reads: 0,
        getComponent: (/** @type {string} */ id) => {
            if (id !== "minecraft:item") return undefined;
            e.reads++;
            return { itemStack: stack.clone() };
        },
    };
    return e;
}

/**
 * A Dimension over a fake voxel world: rays (each ray advances the fake clock by msPerRay), light, chunk probes, the
 * biome, the eye block, item entities.
 * @param {any} c the fake ctx state (its ms clock)
 * @param {ReturnType<typeof createFakeWorld>} [world]
 * @param {{ msPerRay?: number, biome?: string, id?: string, waterAtEye?: boolean }} [o]
 */
export function fakeDimension(c, world = createFakeWorld(), o = {}) {
    /** A block that ticks: its map_color is the fake world's tint of its type there. @param {string} id @param {any} location */
    const tickingBlock = (id, location) => ({
        typeId: id, location, isWaterlogged: false, localizationKey: `tile.${id.replace("minecraft:", "")}.name`,
        permutation: { type: { id }, getState: (/** @type {string} */ k) => world.detail(location.x, location.y, location.z)?.states?.[k] },
        getComponent: (/** @type {string} */ k) => {
            const tintedColor = k === "minecraft:map_color" ? world.mapColor({ block: { typeId: id, location } }) : undefined;
            return tintedColor ? { tintedColor } : undefined;
        },
    });
    const dim = {
        id: o.id ?? "minecraft:overworld",
        heightRange: { min: -64, max: 320 },
        world,
        /** @type {any[]} */
        items: [],
        /** @type {any[][]} */
        rayOptions: [],
        getBlockFromRay(/** @type {any} */ l, /** @type {any} */ d, /** @type {any} */ opt) {
            c.ms += o.msPerRay ?? 0.02;
            dim.rayOptions.push(opt);
            const h = world.getBlockFromRay(l, d, opt);
            if (!h) return h;
            if (h.block.isValid === false) return h; // a chunk that is asleep (fakeworld.mjs)
            return { face: h.face, faceLocation: h.faceLocation, block: tickingBlock(h.block.typeId, h.block.location) };
        },
        isChunkLoaded: (/** @type {any} */ l) => world.isChunkLoaded(l),
        getLightLevel: (/** @type {any} */ l) => world.getLightLevel(l),
        getSkyLightLevel: (/** @type {any} */ l) => world.getSkyLightLevel(l),
        getBiome: () => ({ id: o.biome ?? "minecraft:plains" }),
        getBlock: (/** @type {any} */ l) => {
            if (l.y < dim.heightRange.min || l.y >= dim.heightRange.max) throw new Error("LocationOutOfWorldBoundariesError"); // F62
            if (world.asleepAt(l.x, l.z) || !world.loadedAt(l.x, l.z)) return undefined;
            const id = world.get(Math.floor(l.x), Math.floor(l.y), Math.floor(l.z)) ?? "minecraft:air";
            if (!o.waterAtEye) return tickingBlock(id, { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) });
            return {
                typeId: "minecraft:water", isWaterlogged: false,
                getComponent: (/** @type {string} */ k) => (k === "minecraft:map_color" ? { tintedColor: { red: 0.2, green: 0.3, blue: 0.9, alpha: 1 } } : undefined),
            };
        },
        /** EntityQueryOptions subset: type, excludeTypes, location + maxDistance, closest. */
        getEntities(/** @type {any} */ q) {
            const d = (/** @type {any} */ e) => Math.hypot(e.location.x - q.location.x, e.location.y - q.location.y, e.location.z - q.location.z);
            let list = dim.items.filter((e) => e.isValid !== false && (!q.type || e.typeId === q.type) && !(q.excludeTypes ?? []).includes(e.typeId) && d(e) <= q.maxDistance);
            if (q.closest) list = list.sort((a, b) => d(a) - d(b)).slice(0, q.closest);
            return list;
        },
    };
    return dim;
}

/**
 * A player standing in a fake dimension.
 * @param {{ id?: string, name?: string, dim: any, head?: any, rot?: any }} o
 */
export function fakePlayer(o) {
    const head = o.head ?? { x: 8.5, y: -58.38, z: 8.5 };
    const p = {
        typeId: "minecraft:player",
        id: o.id ?? "-100",
        name: o.name ?? "Alex",
        dimension: o.dim,
        isValid: true,
        selectedSlotIndex: 0,
        location: { x: head.x, y: head.y - 1.62, z: head.z },
        inv: new FakeContainer(36),
        ender: new FakeContainer(27),
        /** @type {FakeStack | undefined} */
        cursor: undefined,
        /** @type {any[]} */
        fades: [],
        getHeadLocation: () => ({ ...head }),
        getRotation: () => o.rot ?? { x: 0, y: 0 },
        camera: { fade(/** @type {any} */ f) { p.fades.push(f); } },
        /** @param {string} id */
        getComponent(id) {
            if (id === "minecraft:inventory") return { container: p.inv };
            if (id === "minecraft:ender_inventory") return { container: p.ender };
            if (id === "minecraft:cursor_inventory") return { item: p.cursor?.clone() };
            return undefined;
        },
    };
    return p;
}

/**
 * A CaptureEnv; `answers` are the eject confirmation's answers in order (undefined = closed). It shoots with v0.3's core;
 * photoCore "plan": with 0.2.1's.
 * @param {{ answers?: any[], known?: (id: string) => boolean, photoCore?: "photo" | "plan" }} [o]
 */
export function fakeEnv(o = {}) {
    const answers = o.answers ?? [];
    const env = {
        /** @type {any[]} */
        forms: [],
        timeOfDay: () => 6000, day: () => 3, moonPhase: () => 2, absoluteTime: () => 123456,
        newItem: (/** @type {string} */ t, /** @type {number} */ n) => new FakeStack(t, n),
        blockTypeExists: o.known ?? (() => true),
        messageForm: (/** @type {any} */ title, /** @type {any} */ body, /** @type {any} */ b1, /** @type {any} */ b2) => ({ kind: "message", title, body, b1, b2 }),
        show: (/** @type {any} */ form, /** @type {any} */ player) => {
            checkForm(form, "capture form");
            env.forms.push({ form, player: player.name });
            return Promise.resolve(answers.shift());
        },
        rng: rng(7),
        photoCore: o.photoCore ?? /** @type {const} */ ("photo"),
        codec: filmCodec,
    };
    return env;
}

/**
 * core/item_data.js's camera format, keeping the film fields it doesn't know (yet): area P adds an optional
 * CamFilm.dev (docs/v0.2-PLAN.md) that every camera write must round-trip. With these, a write that rebuilds the film
 * object instead of changing it drops the field — what the round-trip tests catch.
 * @param {unknown} raw
 */
export function parseCamKeep(raw) {
    const c = parseCam(raw);
    if (!c || !c.film || typeof raw !== "string") return c;
    try {
        const o = JSON.parse(raw).film;
        for (const k of Object.keys(o ?? {})) if (!(k in c.film)) /** @type {any} */ (c.film)[k] = o[k];
    } catch { /* parseCam read it */ }
    return c;
}
/** @param {any} cam */
export function serializeCamKeep(cam) {
    const json = serializeCam(cam);
    if (!cam.film) return json;
    const o = JSON.parse(json);
    for (const k of Object.keys(cam.film)) if (!(k in o.film)) o.film[k] = cam.film[k];
    return JSON.stringify(o);
}

/** A camera stack with data (keep: unknown film fields are stored too). @param {any} cam @param {boolean} [keep] */
export function cameraStack(cam, keep = false) {
    const s = new FakeStack(ITEM_CAMERA);
    s.dp.set(CAM_DP, keep ? serializeCamKeep(cam) : serializeCam(cam));
    s.lore = camLore(cam);
    return s;
}

/**
 * The fake ctx (the members area B uses, with engine/ctx.js semantics). c: its state (tick, ms clock, messages …).
 * keepUnknown: the camera helpers keep film fields core/item_data.js doesn't know (parseCamKeep / serializeCamKeep).
 * @param {{ tick?: number, keepUnknown?: boolean }} [o]
 */
export function fakeCtx(o = {}) {
    const readC = o.keepUnknown ? parseCamKeep : parseCam;
    const writeC = o.keepUnknown ? serializeCamKeep : serializeCam;
    const c = {
        tick: o.tick ?? 1000, ms: 0,
        /** @type {any[]} */ msgs: [], /** @type {any[]} */ chats: [], /** @type {any[]} */ sounds: [], /** @type {any[]} */ soundsAt: [],
        /** @type {any[]} */ errors: [], /** @type {string[]} */ logs: [], /** @type {any[]} */ progress: [],
        /** @type {{ p: string, tick: number }[]} */ alertsEnded: [],
        /** @type {Map<number, () => void>} */ intervals: new Map(), nextId: 1,
        /** @type {(() => void)[]} */ deferred: [], /** @type {{ at: number, fn: () => void }[]} */ timers: [],
        /** @type {any[]} */ players: [], /** @type {Set<string>} */ creative: new Set(), /** @type {Set<string>} */ admins: new Set(),
        /** @type {any[]} */ entities: [],
        /** @type {Map<string, any>} */ sessions: new Map(),
    };
    const base = memoryKV(o.kv); // o.kv: the world properties an earlier session left
    const kv = {
        map: base.map,
        get: (/** @type {string} */ k) => base.get(k),
        set: (/** @type {string} */ k, /** @type {any} */ v) => { writes.push(`kv:${k}`); base.set(k, v); },
        ids: () => base.ids(),
        totalBytes: () => 0,
    };
    const store = loadStore(kv, c.tick).store;
    const typeOf = (/** @type {any} */ s) => (s && s.hasItem() ? s.typeId : undefined);
    const items = {
        inventory: (/** @type {any} */ p) => p.inv,
        selected: (/** @type {any} */ p) => p.selectedSlotIndex,
        slot: (/** @type {any} */ p, /** @type {number} */ i) => (Number.isInteger(i) && i >= 0 && i < 36 ? p.inv.getSlot(i) : undefined),
        typeOf,
        readCam: (/** @type {any} */ src) => readC(src?.getDynamicProperty(CAM_DP)),
        writeCam(/** @type {any} */ t, /** @type {any} */ cam) {
            t.setDynamicProperty(CAM_DP, writeC(cam));
            t.setLore(camLore(cam));
        },
        updateCam(/** @type {any} */ slot, /** @type {(c: any) => any} */ fn) {
            if (typeOf(slot) !== ITEM_CAMERA) return null;
            const cur = readC(slot.getDynamicProperty(CAM_DP));
            if (!cur) return null;
            const next = fn({ ...cur, film: cur.film ? { ...cur.film } : null });
            if (!next) return null;
            items.writeCam(slot, next);
            return next;
        },
        findCamera(/** @type {any} */ p, /** @type {string} */ camId) {
            if (!camId) return undefined;
            const sel = p.selectedSlotIndex;
            const isIt = (/** @type {any} */ s) => typeOf(s) === ITEM_CAMERA && readC(s.getDynamicProperty(CAM_DP))?.id === camId;
            const first = items.slot(p, sel);
            if (first && isIt(first)) return { slot: first, index: sel };
            for (let i = 0; i < 36; i++) {
                if (i === sel) continue;
                const s = items.slot(p, i);
                if (s && isIt(s)) return { slot: s, index: i };
            }
            return undefined;
        },
        findIndex(/** @type {any} */ p, /** @type {string} */ typeId) {
            return p.inv.find((/** @type {any} */ s) => s.typeId === typeId);
        },
        readFilm: (/** @type {any} */ src) => parseFilmData(src?.getDynamicProperty(FILM_DP)),
        writeFilm(/** @type {any} */ t, /** @type {any} */ film) {
            t.setDynamicProperty(FILM_DP, serializeFilm(film));
            t.setLore(filmLore(film));
        },
        newExposedFilm(/** @type {any} */ film) {
            const s = new FakeStack(ITEM_EXPOSED);
            items.writeFilm(s, film);
            return s;
        },
        give: (/** @type {any} */ p, /** @type {any} */ stack) => p.inv.addItem(stack) === undefined,
        freeSlots: (/** @type {any} */ p) => p.inv.emptySlotsCount,
        hasFreeSlot: (/** @type {any} */ p) => p.inv.emptySlotsCount > 0,
        takeOne(/** @type {any} */ p, /** @type {number} */ i, /** @type {string} */ typeId) {
            const s = items.slot(p, i);
            if (!s || typeOf(s) !== typeId) return false;
            if (s.amount > 1) s.amount = s.amount - 1;
            else s.setItem(undefined);
            return true;
        },
    };
    const ctx = {
        version: "0.1.1",
        now: () => c.tick,
        clock: () => c.ms,
        valid: (/** @type {any} */ p) => !!p && p.isValid === true,
        error: (/** @type {string} */ w, /** @type {unknown} */ e) => c.errors.push([w, String(e)]),
        log: (/** @type {string} */ m) => c.logs.push(m),
        dbg: () => {},
        msg: (/** @type {any} */ p, /** @type {string} */ key, args = [], opts = {}) => { checkKeyArgs(key, args, "capture msg"); c.msgs.push({ p: p.name, key, args, opts, tick: c.tick }); },
        chat: (/** @type {any} */ p, /** @type {string} */ key, args = [], opts = {}) => { checkKeyArgs(key, args, "capture chat"); c.chats.push({ p: p.name, key, args, opts, tick: c.tick }); },
        sound: (/** @type {any} */ p, /** @type {string} */ id, opts = {}) => c.sounds.push({ p: p.name, id, opts }),
        soundAt: (/** @type {any} */ dim, /** @type {any} */ location, /** @type {string} */ id, opts = {}) => c.soundsAt.push({ dim: dim.id, location, id, opts }),
        players: () => c.players.filter((p) => p.isValid),
        playerById: (/** @type {string} */ id) => c.players.find((p) => p.id === id && p.isValid),
        isAdmin: (/** @type {any} */ p) => c.admins.has(p.id),
        isCreative: (/** @type {any} */ p) => c.creative.has(p.id),
        items,
        kv,
        get store() { return store; },
        run: (/** @type {() => void} */ fn) => { c.deferred.push(fn); },
        later: (/** @type {number} */ t, /** @type {() => void} */ fn) => { c.timers.push({ at: c.tick + t, fn }); },
        runInterval: (/** @type {() => void} */ fn) => { const id = c.nextId++; c.intervals.set(id, fn); return id; },
        clearRun: (/** @type {number} */ id) => { c.intervals.delete(id); },
        settings: { get: () => ({ captureLoad: "normal" }) },
        actionbar: {
            progress: (/** @type {any} */ p, /** @type {any} */ content) => { checkRaw(content, "capture progress"); c.progress.push({ p: p.name, content }); },
            endAlert: (/** @type {any} */ p) => c.alertsEnded.push({ p: p.name, tick: c.tick }),
        },
        on: () => () => {},
        /** Per-player memory (engine/ctx.js session): the capture area stamps an accepted shot's tick on it. */
        session: (/** @type {any} */ p) => {
            let s = c.sessions.get(p.id);
            if (!s) c.sessions.set(p.id, (s = { id: p.id, b: {} }));
            return s;
        },
        visibleEntities: (/** @type {any} */ _d, /** @type {any} */ _o, /** @type {number} */ _r, /** @type {number} */ n, /** @type {any} */ opt = {}) =>
            c.entities.filter((e) => e !== opt.self).slice(0, n),
        /** @type {any} */
        queue: null,
    };
    ctx.queue = createQueueEngine(/** @type {any} */ (ctx));
    return { c, ctx, kv, store };
}

/** Flush deferred calls (ctx.run) and due timers (ctx.later). @param {any} c */
export function flush(c) {
    for (let guard = 0; guard < 100; guard++) {
        const due = c.timers.filter((/** @type {any} */ t) => t.at <= c.tick);
        c.timers = c.timers.filter((/** @type {any} */ t) => t.at > c.tick);
        if (!c.deferred.length && !due.length) return;
        while (c.deferred.length) c.deferred.shift()();
        for (const t of due) t.fn();
    }
}

/** One tick: the queue's interval (if any), then the deferred calls and due timers. @param {any} c @param {number} [n] */
export function tick(c, n = 1) {
    for (let k = 0; k < n; k++) {
        c.tick += 1;
        for (const fn of [...c.intervals.values()]) fn();
        flush(c);
    }
}

/** Ticks until pred() or `max` ticks. @param {any} c @param {() => boolean} pred @param {number} [max] */
export function tickUntil(c, pred, max = 2000) {
    for (let k = 0; k < max; k++) {
        if (pred()) return k;
        tick(c);
    }
    return pred() ? max : -1;
}

/** A small stage: grass floor at y −61, a stone wall at z 20, glass and wool in between. */
export function stageWorld() {
    const w = createFakeWorld();
    w.fill(-8, -61, -8, 24, -61, 40, "grass_block");
    w.fill(-8, -60, 20, 24, -50, 20, "stone");
    w.fill(6, -60, 14, 10, -57, 14, "white_wool");
    w.fill(11, -60, 12, 12, -58, 12, "glass");
    return w;
}
