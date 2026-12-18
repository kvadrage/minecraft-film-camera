// engine/vf_engine.js + engine/vf_thermal.js — area A, the viewfinder engine, driven through a fake ctx and fake players
// (the real calls a Player gets: locks, HUD, camera, FOV, title, effects, particles, dynamic properties). The ENGINE
// functions of the other areas are replaced by recorders and restored after each test.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createViewfinder, menuJobs, MENU_ZOOM, HINT_TICKS, SNEAK_KEY, JUMP_KEY, __vf } from "../../src/behavior_pack/scripts/engine/vf_engine.js";
import { ENGINE, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { initialState, isRaised, sneakLowerTick } from "../../src/behavior_pack/scripts/core/viewfinder.js";
import { route, debounceInit } from "../../src/behavior_pack/scripts/core/press.js";
import { MARKER_KEY, parseMarker, serializeMarker, planMarker } from "../../src/behavior_pack/scripts/core/marker.js";
import { parseCam, serializeCam } from "../../src/behavior_pack/scripts/core/item_data.js";
import { VF_CODE, TITLE_CLEAR } from "../../src/behavior_pack/scripts/core/ui_codes.js";
import { BASE_FOV, fovForZoom } from "../../src/behavior_pack/scripts/core/zoom.js";
import { NV_SIG } from "../../src/behavior_pack/scripts/core/nv_policy.js";
import { PARTICLE_ID, SURFACE_GAP, HOT_SIZE, HOT_LIFT, OCC_DIM, OCC_PULL, MIN_ANGLE, PROJECT_MAX, COLD_RGB, RAY_BUDGET, CANDIDATE_MAX, QUERY_MAX, VIEWER_BUDGET, SIZE_MAX, coneHalfAngle } from "../../src/behavior_pack/scripts/core/thermal.js";
import { LARGE_TYPES } from "../../src/behavior_pack/scripts/engine/entities.js";
import { createActionbar } from "../../src/behavior_pack/scripts/core/actionbar.js";
import { checkKeyArgs, checkRaw, checkForm, assertLangArgs } from "./lang_args.mjs";
import { ACTIONBAR_MAX, lineWidth, renderLine } from "./actionbar_width.mjs";
import { rayBox, normalize, along } from "../../src/behavior_pack/scripts/core/raymath.js";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

setStubLogger(() => {});

const DIM = "minecraft:overworld";
const T0 = 1000;

// ── fakes ──────────────────────────────────────────────────────────────────────
/** A camera slot (a live ContainerSlot stand-in). */
function cameraSlot(cam = { v: 1, id: "", mode: "plain", zoom: 1, film: null }) {
    const dp = new Map();
    if (cam) dp.set("filmcam:cam", serializeCam(cam));
    return { typeId: "filmcam:camera", dp, lore: null };
}

/** A fake Player with the members the engine calls. */
function fakePlayer(id = "p1", over = {}) {
    const p = {
        id, name: id, isValid: true, typeId: "minecraft:player", location: { x: 70.5, y: -60, z: 10.5 },
        isOnGround: true, isSprinting: false, isFlying: false, isGliding: false, isSwimming: false, isInWater: false,
        isClimbing: false, isSleeping: false, health: 20, riding: false, gameMode: "Survival",
        dp: new Map(), locks: { 2: true, 5: true, 6: true, 1: true }, permEvents: [], hud: new Set(), title: "", titles: [], fov: "default",
        fovs: [], cam: "default", effects: new Map(), particles: [], commands: [], eyeBlock: "minecraft:air",
        hand: cameraSlot(), slotIndex: 0, rotation: { x: 0, y: 0 }, viewDir: { x: 0, y: 0, z: 1 },
        inv: [], // the other slots' typeIds (ctx.items.findIndex)
        dimension: {
            id: DIM,
            getBlock: () => ({ typeId: p.eyeBlock, isWaterlogged: false }),
            getBlockFromRay: () => undefined,
            getEntities: () => [],
        },
        getDynamicProperty: (k) => p.dp.get(k),
        setDynamicProperty: (k, v) => (v === undefined ? p.dp.delete(k) : p.dp.set(k, v)),
        inputPermissions: {
            isPermissionCategoryEnabled: (c) => p.locks[c] !== false,
            // like BDS 1.26.66.1 (E2E 2026-12-13): a script change fires playerInputPermissionCategoryChange the next tick
            setPermissionCategory: (c, v) => { p.locks[c] = v; p.permEvents.push({ category: c, enabled: v }); },
        },
        onScreenDisplay: {
            getHiddenHudElements: () => [...p.hud],
            setHudVisibility: (v, els) => { for (const e of els) v === 0 ? p.hud.add(e) : p.hud.delete(e); },
            setTitle: (t) => { p.title = t; p.titles.push(t); },
        },
        camera: {
            setCamera: (preset) => { p.cam = preset; },
            clear: () => { p.cam = "default"; },
            setFov: (o) => { p.fov = o?.fov ?? "default"; p.fovs.push(p.fov); },
        },
        clearVelocity: () => {},
        getHeadLocation: () => ({ x: p.location.x, y: p.location.y + 1.62, z: p.location.z }),
        getViewDirection: () => p.viewDir,
        getRotation: () => p.rotation,
        getEffect: (n) => p.effects.get(n),
        addEffect: (n, d, o) => {
            const c = p.effects.get(n), a = o?.amplifier ?? 0;
            if (!c || a > c.amplifier || (a === c.amplifier && d > c.duration)) p.effects.set(n, { duration: d, amplifier: a });
        },
        removeEffect: (n) => p.effects.delete(n),
        getComponent: (n) => (n === "minecraft:health" ? { currentValue: p.health } : n === "minecraft:riding" ? (p.riding ? {} : undefined) : undefined),
        runCommand: (c) => p.commands.push(c),
        spawnParticle: (pid, loc, m) => p.particles.push({ id: pid, loc, m }),
        ...over,
    };
    return p;
}

function fakeCtx(players = []) {
    const c = {
        tick: T0, handlers: new Map(), tasks: [], loads: [], timers: [], msgs: [], chats: [], sounds: [], status: [], errors: [],
        sessions: new Map(), players, input: new Map(), mode: new Map(), prefs: new Map(), entities: [],
        // the work queue's jobs (core/queue.js Job: playerId, kind, data) in the order ctx.queue.jobs() gives them
        queue: [],
    };
    const ctx = {
        on: (name, fn) => { (c.handlers.get(name) ?? c.handlers.set(name, []).get(name)).push(fn); return () => {}; },
        every: (n, tag, fn, offset = 0) => c.tasks.push({ n, tag, fn, offset }),
        onWorldLoad: (tag, fn) => c.loads.push({ tag, fn }),
        later: (ticks, fn) => c.timers.push({ at: c.tick + ticks, fn }),
        run: (fn) => fn(),
        now: () => c.tick,
        log: () => {},
        error: (where, err) => c.errors.push([where, String(err)]),
        session: (p) => {
            let s = c.sessions.get(p.id);
            if (!s) c.sessions.set(p.id, (s = { id: p.id, name: p.name, player: p, vf: initialState(), ab: createActionbar(), a: {} }));
            else s.player = p;
            return s;
        },
        sessionOf: (id) => c.sessions.get(id),
        players: () => c.players,
        valid: (p) => !!p && p.isValid !== false,
        input: {
            movement: (p) => c.input.get(p.id) ?? { x: 0, y: 0 },
            mode: (p) => c.mode.get(p.id) ?? "Touch",
            sneaking: () => false,
        },
        isSpectator: (p) => p.gameMode === "Spectator",
        isCreative: (p) => p.gameMode === "Creative",
        items: {
            mainhand: (p) => p.hand,
            selected: (p) => p.slotIndex,
            typeOf: (slot) => slot?.typeId,
            readDP: (slot, k) => slot?.dp.get(k),
            readCam: (slot) => (slot ? parseCam(slot.dp.get("filmcam:cam")) : null),
            updateCam: (slot, fn) => {
                if (slot?.typeId !== "filmcam:camera") return null;
                const cur = parseCam(slot.dp.get("filmcam:cam"));
                if (!cur) return null;
                const next = fn({ ...cur, film: cur.film ? { ...cur.film } : null });
                if (!next) return null;
                slot.dp.set("filmcam:cam", serializeCam(next));
                return next;
            },
            findCamera: (p, camId) => (p.hand?.typeId === "filmcam:camera" && parseCam(p.hand.dp.get("filmcam:cam"))?.id === camId ? { slot: p.hand, index: p.slotIndex } : undefined),
            findIndex: (p, typeId) => { const i = p.inv.indexOf(typeId); return i < 0 ? -1 : i + 1; },
        },
        settings: { get: () => ({ telephoto: true, captionCoords: false, captureLoad: "normal" }), features: { telephoto: false } },
        actionbar: { status: (p, content) => { checkRaw(content, "vf status"); c.status.push({ player: p.id, content, tick: c.tick }); } },
        msg: (p, key, args = [], opts = {}) => { checkKeyArgs(key, args, "vf msg"); c.msgs.push({ player: p.id, key, args, opts, tick: c.tick }); },
        chat: (p, key, args = []) => { checkKeyArgs(key, args, "vf chat"); c.chats.push({ player: p.id, key, args }); },
        sound: (p, id, o = {}) => c.sounds.push({ player: p.id, id, ...o }),
        prefs: { get: (p, n) => c.prefs.get(`${p.id}.${n}`), set: (p, n, v) => c.prefs.set(`${p.id}.${n}`, v) },
        // the real queue's three readers (engine/queue_engine.js): every job, a player's jobs, a player's first job
        queue: {
            jobs: () => [...c.queue],
            jobsOf: (id) => c.queue.filter((j) => j.playerId === id),
            jobOf: (id) => c.queue.find((j) => j.playerId === id),
        },
    };
    return { c, ctx };
}

/** Record the other areas' ENGINE functions A calls; restore() puts the originals back. */
function recordEngine(returns = {}) {
    const calls = [];
    const saved = [];
    for (const [area, name] of [["capture", "shutter"], ["film", "rewindRetry"], ["film", "eject"], ["viewer", "tierOf"], ["viewer", "cycleTier"], ["viewer", "openCameraFrames"], ["book", "openChapter"]]) {
        saved.push([area, name, ENGINE[area][name]]);
        implement(area, { [name]: (...args) => { calls.push({ fn: `${area}.${name}`, args }); return returns[`${area}.${name}`]; } });
    }
    const savedVf = { ...ENGINE.viewfinder };
    return { calls, restore: () => { for (const [a, n, f] of saved) implement(a, { [n]: f }); implement("viewfinder", savedVf); } };
}

/** The platform: recording forms answered by a script of answers. */
function fakePlatform(answers = []) {
    const shown = [];
    return {
        notVisibleTypes: ["minecraft:item", "minecraft:arrow"],
        shown,
        answers,
        actionForm: (title, body, buttons) => ({ title, body, buttons }),
        show: async (form) => { checkForm(form, "vf form"); shown.push(form); const a = answers.shift(); return a ? a(form) : { canceled: true }; },
        molang: (rgb, size) => ({ rgb, size }),
        rng: () => 0.5,
    };
}

/** Run the periodic tasks and timers for ticks (now, until]; effects tick down (F20: duration = the remaining ticks); the
 * permission-change events of last tick's lock changes are delivered (BDS fires them for script changes too). */
function advance(c, ticks) {
    for (let i = 0; i < ticks; i++) {
        c.tick++;
        for (const p of c.players) {
            const evs = p.permEvents.splice(0);
            for (const e of evs) for (const fn of c.handlers.get("after.playerInputPermissionCategoryChange") ?? []) fn({ player: p, category: e.category, enabled: e.enabled });
        }
        for (const p of c.players) {
            for (const [k, e] of p.effects) {
                if (e.duration < 0) continue;
                if (e.duration <= 1) p.effects.delete(k);
                else p.effects.set(k, { ...e, duration: e.duration - 1 });
            }
        }
        for (const t of c.tasks) if ((((c.tick - t.offset) % t.n) + t.n) % t.n === 0) t.fn(c.tick);
        for (const tm of c.timers.filter((x) => x.at === c.tick)) tm.fn();
    }
}
const emit = (c, name, ...args) => { for (const fn of c.handlers.get(name) ?? []) fn(...args); };
const hasKey = (m, key) => JSON.stringify(m).includes(`"translate":"${key}"`);

/** A fresh engine with one standing player (the ring filled). */
function setup(over = {}, answers = [], platformOver = {}) {
    const p = fakePlayer("p1", over);
    const { c, ctx } = fakeCtx([p]);
    const platform = { ...fakePlatform(answers), ...platformOver };
    const rec = recordEngine({ "viewer.tierOf": "simple", "viewer.cycleTier": "fine" });
    const vf = createViewfinder(ctx, platform);
    vf.install();
    advance(c, 10); // the location ring covers the standing window
    return { p, c, ctx, vf, rec, platform };
}
const session = (c, p) => c.sessions.get(p.id);

// ── tests ──────────────────────────────────────────────────────────────────────
test("install: subscribes the viewfinder's events, the ring / loop / watchdog tasks, the world-load scan, and implements ENGINE.viewfinder", () => {
    const { c, rec } = setup();
    try {
        for (const n of ["input.button", "after.playerSpawn", "before.playerLeave", "after.entityDie", "after.entityHurt", "before.entityHurt",
            "before.playerBreakBlock", "after.playerHotbarSelectedSlotChange", "after.entityItemDrop", "after.playerDimensionChange",
            "after.playerGameModeChange", "after.playerInputModeChange", "after.playerInputPermissionCategoryChange", "settings.changed"]) {
            assert.ok(c.handlers.has(n), n);
        }
        assert.deepEqual(c.tasks.map((t) => [t.tag, t.n]), [["A rings", 2], ["A raised loop", 1], ["A watchdog", 20]]);
        assert.deepEqual(c.loads.map((l) => l.tag), ["A restore scan"]);
        for (const n of ["raise", "shutter", "menu", "refreshStatus", "isRaised", "release", "fix", "status"]) assert.equal(typeof ENGINE.viewfinder[n], "function");
    } finally {
        rec.restore();
    }
});

test("raise: the write-ahead marker first, locks, HUD (never TouchControls), first person, FOV, title, sound, status + hint, first-raise chat, a new camera id", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        const s = session(c, p);
        assert.ok(isRaised(s.vf));
        const m = parseMarker(p.dp.get(MARKER_KEY));
        assert.ok(m, "marker written");
        assert.deepEqual(m.locks, [2, 6, 5]);
        assert.ok(!m.hud.includes(3) && m.hud.length === 12, `${m.hud}`);
        assert.equal(m.t, s.vf.t);
        assert.deepEqual([p.locks[2], p.locks[6], p.locks[5]], [false, false, false]);
        assert.ok(!p.hud.has(3) && p.hud.size === 12, "TouchControls never hidden");
        assert.equal(p.cam, "minecraft:first_person");
        assert.equal(p.fov, BASE_FOV, "1× = 60°, the default slider value");
        assert.equal(p.title, VF_CODE.plain);
        assert.ok(c.sounds.some((x) => x.id === "item.spyglass.use"));
        const st = c.status.at(-1);
        assert.ok(hasKey(st.content, "filmcam.msg.hint.touch") && !hasKey(st.content, "filmcam.msg.vf.status_nofilm"), `the control hint alone first: ${JSON.stringify(st.content)}`);
        assert.ok(hasKey(st.content, JUMP_KEY) && !hasKey(st.content, SNEAK_KEY), `the touch hint teaches Jump to lower (Sneak would leave the player crouched): ${JSON.stringify(st.content)}`);
        advance(c, HINT_TICKS);
        assert.ok(hasKey(c.status.at(-1).content, "filmcam.msg.vf.status_nofilm"), "then the status 'Plain view ∙ 1× ∙ No film'");
        assert.deepEqual(c.chats.map((x) => x.key), ["filmcam.msg.hint.first"]);
        assert.equal(c.prefs.get("p1.seen"), true);
        const cam = parseCam(p.hand.dp.get("filmcam:cam"));
        assert.match(cam.id, /^[0-9a-z]{8}$/);
        assert.equal(cam.id, s.vf.camId);
        assert.ok(vf.isRaised(p) && ENGINE.viewfinder.isRaised(p));
        assert.deepEqual(vf.status(), { raised: 1, names: ["p1"], particlesPerSecond: 0 });
        // a second raise: no more first-raise line
        vf.release(p);
        advance(c, 12);
        vf.raise(p, {});
        assert.equal(c.chats.length, 1);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the first-raise chat line follows the input: a controller is told Sneak + Use, a keyboard Shift + right click, touch Sneak + Aim / Shoot — once per player", () => {
    for (const [mode, key, args] of [
        ["Gamepad", "filmcam.vf.hint.first_controller", [SNEAK_KEY]],
        ["MotionController", "filmcam.vf.hint.first_controller", [SNEAK_KEY]],
        ["KeyboardAndMouse", "filmcam.vf.hint.first_keyboard", []],
        ["Touch", "filmcam.msg.hint.first", [SNEAK_KEY]],
        [undefined, "filmcam.msg.hint.first", [SNEAK_KEY]],
    ]) {
        const { p, c, vf, rec } = setup();
        try {
            if (mode) c.mode.set("p1", mode);
            else c.mode.set("p1", undefined);
            vf.raise(p, {});
            assert.deepEqual(c.chats.map((x) => x.key), [key], String(mode));
            assert.deepEqual(c.chats[0].args.map((a) => a.translate), args, `${mode}: the vanilla Sneak word where the line names it`);
            assert.equal(c.prefs.get("p1.seen"), true);
            vf.release(p);
            advance(c, 12);
            vf.raise(p, {});
            assert.equal(c.chats.length, 1, `${mode}: once per player`);
        } finally {
            rec.restore();
        }
    }
});

test("raise refusals: moving, in the air, water, riding, a foreign lock (each with random.click 0.6); a Spectator gets nothing; the camera gone from the hand: nothing", () => {
    const cases = [
        ["still", (p, c) => { for (let i = 0; i < 5; i++) { p.location = { ...p.location, x: p.location.x + 0.1 }; advance(c, 2); } }],
        ["air", (p) => { p.isOnGround = false; }],
        ["water", (p) => { p.eyeBlock = "minecraft:water"; }],
        ["ride", (p) => { p.riding = true; }],
        ["locked", (p) => { p.locks[6] = false; }],
    ];
    for (const [reason, prep] of cases) {
        const { p, c, vf, rec } = setup();
        try {
            prep(p, c);
            vf.raise(p, {});
            assert.ok(!isRaised(session(c, p).vf), reason);
            assert.equal(c.msgs.at(-1)?.key, `filmcam.msg.refuse.${reason}`, reason);
            assert.deepEqual([c.msgs.at(-1).opts.sound, c.msgs.at(-1).opts.pitch], ["random.click", 0.6]);
            assert.equal(p.dp.get(MARKER_KEY), undefined, "nothing written");
        } finally {
            rec.restore();
        }
    }
    const { p, c, vf, rec } = setup({ gameMode: "Spectator" });
    try {
        vf.raise(p, {});
        assert.ok(!isRaised(session(c, p).vf) && c.msgs.length === 0, "Spectator: silent");
        p.gameMode = "Survival";
        p.hand = { typeId: "minecraft:stick", dp: new Map() };
        vf.raise(p, {});
        assert.ok(!isRaised(session(c, p).vf) && c.msgs.length === 0, "no camera in the hand any more");
    } finally {
        rec.restore();
    }
});

test("v0.2 creative flight (owner wish 2): a creative player hovering in the air raises (the engine reads the game mode); a Survival flyer, a glider and a falling creative player get 'Land first'; Jump lowers, the player still flying", () => {
    const AIR = { x: 70.5, y: -50, z: 10.5 };
    const { p, c, vf, rec } = setup({ gameMode: "Creative", isOnGround: false, isFlying: true, location: AIR });
    try {
        vf.raise(p, {});
        assert.ok(isRaised(session(c, p).vf), "hovering in Creative: raised");
        assert.deepEqual(parseMarker(p.dp.get(MARKER_KEY)).locks, [2, 6, 5], "the same locks hold the hover");
        advance(c, 40);
        assert.ok(isRaised(session(c, p).vf), "a still hover is no drift");
        emit(c, "input.button", p, "jump", c.tick);
        assert.ok(!isRaised(session(c, p).vf) && p.dp.get(MARKER_KEY) === undefined && p.locks[6] === true, "Jump lowers and restores");
        assert.equal(p.isFlying, true, "the engine never touches the flight");
        assert.deepEqual(c.msgs, [], "no refusal");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
    for (const [name, over] of [
        ["a flyer in Survival (another add-on's flight)", { gameMode: "Survival", isOnGround: false, isFlying: true }],
        ["an elytra glide in Creative", { gameMode: "Creative", isOnGround: false, isFlying: true, isGliding: true }],
        ["a creative player falling", { gameMode: "Creative", isOnGround: false, isFlying: false }],
    ]) {
        const t = setup({ ...over, location: AIR });
        try {
            t.vf.raise(t.p, {});
            assert.ok(!isRaised(session(t.c, t.p).vf), name);
            assert.equal(t.c.msgs.at(-1)?.key, "filmcam.msg.refuse.air", name);
        } finally {
            t.rec.restore();
        }
    }
    // the game mode unreadable (a leaving player): fail closed, no engine error
    const u = setup({ gameMode: "Creative", isOnGround: false, isFlying: true, location: AIR });
    try {
        u.ctx.isCreative = () => { throw new Error("gone"); };
        u.vf.raise(u.p, {});
        assert.ok(!isRaised(session(u.c, u.p).vf));
        assert.equal(u.c.msgs.at(-1)?.key, "filmcam.msg.refuse.air");
        assert.deepEqual(u.c.errors, []);
    } finally {
        u.rec.restore();
    }
});

test("the shutter: ignored for 10 ticks after the raise, then ENGINE.capture.shutter with the pose's mode, zoom and the FOV set", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        advance(c, 5);
        vf.shutter(p, {});
        assert.equal(rec.calls.filter((x) => x.fn === "capture.shutter").length, 0, "within the guard");
        advance(c, 6);
        vf.shutter(p, {});
        const shots = rec.calls.filter((x) => x.fn === "capture.shutter");
        assert.equal(shots.length, 1);
        assert.deepEqual(shots[0].args[1], { tick: c.tick, mode: "plain", zoom: 1, vfov: fovForZoom(1), tele: false });
        assert.ok(isRaised(session(c, p).vf), "the shutter never lowers");
        vf.release(p);
        vf.shutter(p, {});
        assert.equal(rec.calls.filter((x) => x.fn === "capture.shutter").length, 1, "lowered: no shutter");
    } finally {
        rec.restore();
    }
});

test("the joystick: one zoom / mode step per push (re-arms below 0.25); FOV per zoom, night vision in night, thermal markers in thermal; the status re-renders", () => {
    const { p, c, vf, rec } = setup();
    try {
        c.input.set("p1", { x: 0, y: 0.8 }); // pushed at the raise: nothing until released
        vf.raise(p, {});
        advance(c, 3);
        assert.equal(session(c, p).vf.zoom, 1);
        c.input.set("p1", { x: 0, y: 0 });
        advance(c, 1);
        c.input.set("p1", { x: 0, y: 0.8 });
        advance(c, 4);
        assert.equal(session(c, p).vf.zoom, 1.5, "one step per push");
        assert.ok(Math.abs(p.fov - fovForZoom(1.5)) < 1e-9, `${p.fov}`);
        assert.ok(c.sounds.some((x) => x.id === "random.click" && x.pitch === 0.9));
        c.input.set("p1", { x: 0, y: 0 });
        advance(c, 1);
        c.input.set("p1", { x: -0.8, y: 0.1 }); // right = next mode
        advance(c, 1);
        const s = session(c, p);
        assert.equal(s.vf.mode, "night");
        assert.equal(p.title, VF_CODE.night);
        assert.deepEqual(p.effects.get("night_vision"), { duration: NV_SIG, amplifier: 0 });
        assert.ok(hasKey(c.status.at(-1).content, "filmcam.mode.night"));
        c.input.set("p1", { x: 0, y: 0 });
        advance(c, 1);
        c.input.set("p1", { x: -0.8, y: 0 });
        advance(c, 1);
        assert.equal(s.vf.mode, "thermal");
        assert.ok(vf.thermal.has("p1"));
        c.input.set("p1", { x: 0, y: 0 });
        advance(c, 1);
        c.input.set("p1", { x: 0.8, y: 0 }); // left = previous mode
        advance(c, 1);
        assert.equal(s.vf.mode, "night");
        assert.ok(!vf.thermal.has("p1"), "thermal off");
        assert.ok(isRaised(s.vf), "zoom and mode changes never lower");
        // lower: mode and zoom stored on the camera (the R5 fallback keeps the zoom for the next raise)
        emit(c, "input.button", p, "jump", c.tick);
        const cam = parseCam(p.hand.dp.get("filmcam:cam"));
        assert.deepEqual([cam.mode, cam.zoom], ["night", 1.5]);
        assert.equal(p.effects.get("night_vision"), undefined, "our night vision removed");
        advance(c, 12);
        vf.raise(p, {});
        assert.deepEqual([session(c, p).vf.mode, session(c, p).vf.zoom], ["night", MENU_ZOOM ? 1.5 : 1]);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("lower by Sneak: the marker's restore (camera, FOV clear, title §r, HUD reset of our list, locks, marker deleted), the rewind retry, the sneak guard", () => {
    const { p, c, vf, rec } = setup();
    try {
        p.hud.add(4); // someone else hid the crosshair before the raise: it stays hidden
        vf.raise(p, {});
        advance(c, 3);
        emit(c, "input.button", p, "sneak", c.tick);
        const s = session(c, p);
        assert.ok(!isRaised(s.vf));
        assert.equal(sneakLowerTick(s.vf), c.tick, "the 'lowered by Sneak' mark is set");
        assert.equal(p.cam, "default");
        assert.equal(p.fov, "default", "setFov() = the FOV clear (F26)");
        assert.equal(p.title, TITLE_CLEAR);
        assert.deepEqual([...p.hud], [4], "only our hide reset");
        assert.deepEqual([p.locks[2], p.locks[6], p.locks[5]], [true, true, true]);
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        assert.ok(c.sounds.some((x) => x.id === "item.spyglass.stop_using"));
        assert.ok(rec.calls.some((x) => x.fn === "film.rewindRetry"), "§7: the rewind is retried on lowering");
        assert.equal(c.status.at(-1).content, null, "A's status line cleared");
        assert.ok(!vf.isRaised(p));
    } finally {
        rec.restore();
    }
});

test("the Sneak toggle (retail touch): after a Sneak-lower Aim / Shoot raises at any later time, also after a raise and a Jump-lower; the next Sneak press while lowered (input.button for idle sessions) brings Sneak + Aim = the menu back", () => {
    const { p, c, vf, rec } = setup();
    /** What a camera press in the air does now, crouched (the touch toggle) — core/press.js over this session's state. */
    const aimWhileCrouched = (s) => route(debounceInit(), { source: "use", tick: c.tick, item: "filmcam:camera", raised: isRaised(s.vf), sneaking: true, sneakLowerTick: sneakLowerTick(s.vf), inputMode: "Touch" }).action;
    try {
        vf.raise(p, {});
        advance(c, 3);
        const s = session(c, p);
        emit(c, "input.button", p, "sneak", c.tick); // the tap that lowers also turns crouching on (re-asserted by the client)
        const mark = c.tick;
        assert.ok(!isRaised(s.vf));
        assert.equal(sneakLowerTick(s.vf), mark);
        advance(c, 600);
        assert.equal(aimWhileCrouched(s), "raise", "30 s later, still crouched: Aim raises (the old 20-tick window sent it to the menu)");
        emit(c, "input.button", p, "jump", c.tick);
        assert.equal(sneakLowerTick(s.vf), mark, "a Jump press while lowered changes nothing");
        vf.raise(p, {});
        assert.ok(isRaised(s.vf));
        assert.equal(sneakLowerTick(s.vf), mark, "carried through the raise");
        advance(c, 12);
        emit(c, "input.button", p, "jump", c.tick); // the touch way down: the crouch stays on
        assert.ok(!isRaised(s.vf));
        assert.equal(sneakLowerTick(s.vf), mark, "a Jump-lower keeps the mark");
        advance(c, 600);
        assert.equal(aimWhileCrouched(s), "raise", "still crouched after the Jump-lower: Aim raises");
        emit(c, "input.button", p, "sneak", c.tick); // the next Sneak press: the toggle off (or a new hold)
        assert.equal(sneakLowerTick(s.vf), null, "the next Sneak press while lowered clears the mark");
        assert.ok(!isRaised(s.vf), "and raises nothing");
        assert.equal(aimWhileCrouched(s), "menu", "crouched again by a new press: Sneak + Aim opens the camera menu");
        // a player without a session: a Sneak or Jump press creates none and throws nothing
        const q = fakePlayer("p2");
        emit(c, "input.button", q, "sneak", c.tick);
        emit(c, "input.button", q, "jump", c.tick);
        assert.equal(c.sessions.has("p2"), false);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("a safety-net lower (the marker gone under a live session: the watchdog ends it) keeps the 'lowered by Sneak' mark like every other lower", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        advance(c, 3);
        emit(c, "input.button", p, "sneak", c.tick);
        const s = session(c, p);
        const mark = sneakLowerTick(s.vf);
        assert.equal(typeof mark, "number");
        advance(c, 12);
        vf.raise(p, {});
        assert.ok(isRaised(s.vf));
        p.dp.delete(MARKER_KEY); // someone deleted the player marker while raised
        advance(c, 20);
        assert.ok(!isRaised(s.vf), "the watchdog ended the session");
        assert.equal(sneakLowerTick(s.vf), mark, "the crouch from the Sneak-lower is still on: the mark stays");
        assert.deepEqual([p.locks[2], p.locks[6], p.locks[5]], [true, true, true], "restored from the session's own marker copy");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("every exit lowers: Jump, slot change, the camera dropped, damage (with the message), moving, dimension, Spectator, riding, a foreign lock, release, the 5-tick held check", () => {
    const exits = [
        ["jump", (p, c) => emit(c, "input.button", p, "jump", c.tick)],
        ["slot", (p, c) => emit(c, "after.playerHotbarSelectedSlotChange", { player: p, newSlotSelected: 1, previousSlotSelected: 0 })],
        ["drop", (p, c, s) => emit(c, "after.entityItemDrop", { entity: p, items: [{ getComponent: () => ({ itemStack: { typeId: "filmcam:camera", getDynamicProperty: () => serializeCam({ v: 1, id: s.vf.camId, mode: "plain", zoom: 1, film: null }) } }) }] })],
        ["hurt", (p, c) => { p.health = 18; emit(c, "after.entityHurt", { hurtEntity: p, damage: 2 }); }, "filmcam.msg.lowered.hurt"],
        ["moved", (p, c) => { p.location = { ...p.location, x: p.location.x + 0.5 }; advance(c, 1); }, "filmcam.msg.lowered.moved"],
        ["dimension", (p, c) => emit(c, "after.playerDimensionChange", { player: p })],
        ["spectator", (p, c) => emit(c, "after.playerGameModeChange", { player: p, toGameMode: "Spectator" })],
        ["riding", (p, c) => { p.riding = true; advance(c, 5); }],
        ["foreignLock", (p, c) => emit(c, "after.playerInputPermissionCategoryChange", { player: p, category: 1, enabled: false })],
        ["release", (p, c, s, vf) => assert.equal(vf.release(p), true)],
        ["held", (p, c) => { p.hand = { typeId: "minecraft:stick", dp: new Map() }; advance(c, 5); }],
    ];
    for (const [name, act, message] of exits) {
        const { p, c, vf, rec } = setup();
        try {
            vf.raise(p, {});
            advance(c, 1);
            const s = session(c, p);
            act(p, c, s, vf);
            assert.ok(!isRaised(s.vf), name);
            assert.equal(p.dp.get(MARKER_KEY), undefined, `${name}: marker deleted`);
            assert.equal(p.locks[2], true, `${name}: movement back`);
            if (message) assert.ok(c.msgs.some((m) => m.key === message), `${name}: ${message}`);
            assert.equal(vf.release(p), false, `${name}: release after a lower answers false`);
            assert.deepEqual(c.errors, [], name);
        } finally {
            rec.restore();
        }
    }
});

test("a mode change and a frame commit keep the camera raised; damage 0 is no exit; the guards cancel a raised photographer's breaks and attacks", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        advance(c, 1);
        vf.refreshStatus(p); // B after a frame commit
        emit(c, "after.entityHurt", { hurtEntity: p, damage: 0 });
        assert.ok(isRaised(session(c, p).vf));
        const brk = { player: p, cancel: false };
        emit(c, "before.playerBreakBlock", brk);
        assert.equal(brk.cancel, true);
        const hit = { damageSource: { damagingEntity: p }, hurtEntity: { id: "cow" }, cancel: false };
        emit(c, "before.entityHurt", hit);
        assert.equal(hit.cancel, true);
        const other = { damageSource: { damagingEntity: { id: "p2" } }, hurtEntity: { id: "cow" }, cancel: false };
        emit(c, "before.entityHurt", other);
        assert.equal(other.cancel, false, "someone else's attack");
        vf.release(p);
        const brk2 = { player: p, cancel: false };
        emit(c, "before.playerBreakBlock", brk2);
        assert.equal(brk2.cancel, false, "lowered: vanilla");
    } finally {
        rec.restore();
    }
});

test("death: a lethal hit is the death path (marker kept with dead = 1, client steps, no night vision re-add); the respawn passes finish it (+2 keep, +40 delete)", () => {
    const { p, c, vf, rec } = setup();
    try {
        p.effects.set("night_vision", { duration: 2400, amplifier: 0 }); // the player's own potion
        const raw = serializeCam({ v: 1, id: "abcd1234", mode: "night", zoom: 1, film: null });
        p.hand.dp.set("filmcam:cam", raw);
        vf.raise(p, {});
        advance(c, 1);
        p.health = 0;
        emit(c, "after.entityHurt", { hurtEntity: p, damage: 30 });
        emit(c, "after.entityDie", { deadEntity: p });
        const m = parseMarker(p.dp.get(MARKER_KEY));
        assert.ok(m && m.dead === 1, "marker kept, dead = 1");
        assert.equal(p.cam, "default");
        assert.equal(p.locks[2], true, "client steps done");
        p.effects.clear(); // death clears effects
        advance(c, 30);
        assert.ok(p.dp.get(MARKER_KEY), "the watchdog skips a dead player");
        p.health = 20;
        emit(c, "after.playerSpawn", { player: p, initialSpawn: false });
        advance(c, 2);
        assert.ok(p.dp.get(MARKER_KEY), "+2: restored, marker kept");
        assert.equal(p.effects.get("night_vision"), undefined, "the previous potion is never re-added after a death");
        advance(c, 38);
        assert.equal(p.dp.get(MARKER_KEY), undefined, "+40: marker deleted");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("restoreIfStale: a marker on a fresh player (a rejoin) is restored by the spawn passes; the watchdog restores one without a session after the passes; a live session is never touched", () => {
    const { p, c, vf, rec } = setup();
    try {
        const m = planMarker({ t: 5, camId: "abcd1234", locks: [2, 6, 5], hud: [0, 1, 2, 4], nv: { own: 0, at: null, prev: null } });
        p.dp.set(MARKER_KEY, serializeMarker(m));
        for (const k of [2, 6, 5]) p.locks[k] = false;
        for (const h of [0, 1, 2, 4]) p.hud.add(h);
        emit(c, "after.playerSpawn", { player: p, initialSpawn: true });
        advance(c, 2);
        assert.equal(p.locks[2], true, "+2 restores");
        assert.ok(p.dp.get(MARKER_KEY), "+2 keeps the marker");
        advance(c, 38);
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        assert.equal(p.hud.size, 0);
        // the watchdog: a marker appears without a session (a crash between raise and memory) → restored within 20 ticks
        p.dp.set(MARKER_KEY, serializeMarker(m));
        p.locks[2] = false;
        advance(c, 20);
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        assert.equal(p.locks[2], true);
        // a live session with its own marker is never restored by the watchdog
        vf.raise(p, {});
        advance(c, 40);
        assert.ok(isRaised(session(c, p).vf) && p.dp.get(MARKER_KEY));
        // the world-load scan (also after /reload) restores at once
        vf.release(p);
        p.dp.set(MARKER_KEY, serializeMarker(m));
        p.locks[2] = false;
        c.loads[0].fn();
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("/filmcam:fix: a live session lowers ('session'); a stored marker is restored ('marker'); nothing → only the title code ('title')", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        assert.equal(vf.fix(p), "session");
        assert.ok(!isRaised(session(c, p).vf));
        p.dp.set(MARKER_KEY, serializeMarker(planMarker({ t: 5, camId: "x", locks: [2], hud: [], nv: undefined })));
        p.locks[2] = false;
        assert.equal(vf.fix(p), "marker");
        assert.equal(p.locks[2], true);
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        p.titles.length = 0;
        p.locks[6] = false; // a lock someone else set: fix never lifts it
        assert.equal(vf.fix(p), "title");
        assert.deepEqual(p.titles, [TITLE_CLEAR]);
        assert.equal(p.locks[6], false);
    } finally {
        rec.restore();
    }
});

test("night vision: a player's own potion with > 300 left is kept (ours not added), never removed at the lower", () => {
    const { p, c, vf, rec } = setup();
    try {
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "night", zoom: 1, film: null }));
        p.effects.set("night_vision", { duration: 2400, amplifier: 0 });
        vf.raise(p, {});
        assert.deepEqual(p.effects.get("night_vision"), { duration: 2400, amplifier: 0 }, "theirs: nothing added");
        advance(c, 5);
        emit(c, "input.button", p, "sneak", c.tick);
        assert.ok(p.effects.get("night_vision"), "theirs kept at the lower");
    } finally {
        rec.restore();
    }
});

test("the status before the first shot: a Film Roll in the inventory reads 'Film: ready' (it loads at the first shot), none 'No film', a loaded film 'Film: n/12'", () => {
    const { p, c, vf, rec } = setup();
    const st = () => c.status.at(-1).content;
    try {
        p.inv = ["minecraft:dirt", "filmcam:film"];
        vf.raise(p, {});
        advance(c, HINT_TICKS);
        assert.ok(hasKey(st(), "filmcam.vf.status_ready") && hasKey(st(), "filmcam.mode.plain") && !hasKey(st(), "filmcam.msg.vf.status_nofilm"), `a roll to load: 'Plain view ∙ 1× ∙ Film: ready' (${JSON.stringify(st())})`);
        assert.equal(JSON.stringify(st()).match(/"translate"/g).length, 2, "one short line: the key with its mode word (the zoom is text)");
        p.inv = ["minecraft:dirt"];
        vf.refreshStatus(p);
        assert.ok(hasKey(st(), "filmcam.msg.vf.status_nofilm") && !hasKey(st(), "filmcam.vf.status_ready"), "no roll: 'No film'");
        p.inv = ["filmcam:film"];
        p.hand.dp.set("filmcam:cam", serializeCam({ ...parseCam(p.hand.dp.get("filmcam:cam")), film: { roll: "r0ll0001", n: 0, cap: 12, by: "p1", byId: "p1", m: "" } }));
        vf.refreshStatus(p); // B after the first shot loaded the roll
        assert.ok(hasKey(st(), "filmcam.msg.vf.status") && JSON.stringify(st()).includes('"text":"0"') && !hasKey(st(), "filmcam.vf.status_ready"), "a loaded film counts its frames, whatever else the inventory holds");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the camera menu before the first shot says what the status line says (re-walk): a Film Roll in the inventory 'Film: ready ∙ <mode>', none 'No film ∙ <mode>', a loaded film 'Film: n/12 ∙ <mode>'", async () => {
    const { p, c, vf, rec, platform } = setup();
    const body = () => platform.shown.at(-1).body;
    try {
        p.inv = ["minecraft:dirt", "filmcam:film"];
        await vf.menu(p, {});
        assert.ok(hasKey(body(), "filmcam.vf.menu_ready") && hasKey(body(), "filmcam.mode.plain") && !hasKey(body(), "filmcam.msg.menu.nofilm"), `a roll to load: 'Film: ready ∙ Plain view' (${JSON.stringify(body())})`);
        assert.ok(!platform.shown.at(-1).buttons.some((b) => b.text.translate === "filmcam.msg.menu.btn.eject"), "nothing loaded yet: no [Eject film]");
        p.inv = ["minecraft:dirt"];
        await vf.menu(p, {});
        assert.ok(hasKey(body(), "filmcam.msg.menu.nofilm") && !hasKey(body(), "filmcam.vf.menu_ready"), "no roll: 'No film'");
        p.inv = ["filmcam:film"];
        p.hand.dp.set("filmcam:cam", serializeCam({ ...parseCam(p.hand.dp.get("filmcam:cam")), film: { roll: "r0ll0001", n: 3, cap: 12, by: "p1", byId: "p1", m: "p1p1p1" } }));
        await vf.menu(p, {});
        assert.ok(hasKey(body(), "filmcam.msg.menu.film") && !hasKey(body(), "filmcam.vf.menu_ready"), "a loaded film counts its frames, whatever else the inventory holds");
        assert.equal(platform.shown.length, 3);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the camera menu: body and buttons; [Mode] and [Zoom] store on the camera and show the menu again; [Picture] cycles the tier; [Help] opens the camera chapter; [Eject film] only with a film and no job", async () => {
    const pressBtn = (key) => (form) => {
        const i = form.buttons.findIndex((b) => hasKey(b.text, key));
        return i < 0 ? { canceled: true } : { canceled: false, selection: i };
    };
    const { p, c, vf, rec, platform } = setup({}, [pressBtn("filmcam.msg.menu.btn.mode"), pressBtn("filmcam.msg.menu.btn.zoom"), pressBtn("filmcam.msg.menu.btn.picture"), pressBtn("filmcam.msg.menu.btn.help")]);
    try {
        await vf.menu(p, {});
        assert.equal(platform.shown.length, 4, "shown again after each change, closed by Help");
        const f0 = platform.shown[0];
        assert.ok(hasKey(f0.title, "filmcam.msg.menu.title") && hasKey(f0.body, "filmcam.msg.menu.nofilm"));
        assert.deepEqual(f0.buttons.map((b) => b.text.translate), ["filmcam.msg.menu.btn.mode", "filmcam.msg.menu.btn.zoom", "filmcam.msg.menu.btn.picture", "filmcam.msg.menu.btn.help"], "no [Eject film] without a film");
        assert.ok(hasKey(f0.buttons[2].text, "filmcam.tier.fine") && !hasKey(f0.buttons[2].text, "filmcam.tier.simple"),
            "v0.2: the menu never offers the retired simple tier — a 'simple' from ENGINE.viewer.tierOf (a v0.1 value) reads [Picture: Fine]");
        for (const [t, key] of [["fine", "filmcam.tier.fine"], ["text", "filmcam.tier.text"], ["sharp", "filmcam.tier.text"]]) {
            const saved = ENGINE.viewer.tierOf;
            implement("viewer", { tierOf: () => /** @type {any} */ (t) });
            try {
                platform.answers.push(() => ({ canceled: true }));
                await vf.menu(p, {});
                assert.ok(hasKey(platform.shown.at(-1).buttons[2].text, key), `tierOf '${t}' → ${key} (the label names what the viewers draw; junk reads as the stub's text)`);
            } finally {
                implement("viewer", { tierOf: saved });
            }
        }
        platform.shown.length = 4;
        const cam = parseCam(p.hand.dp.get("filmcam:cam"));
        assert.deepEqual([cam.mode, cam.zoom], ["night", 1.5]);
        assert.ok(hasKey(platform.shown[1].buttons[0].text, "filmcam.mode.night"), "the next page shows the new mode");
        assert.ok(rec.calls.some((x) => x.fn === "viewer.cycleTier"));
        assert.deepEqual(rec.calls.find((x) => x.fn === "book.openChapter")?.args[1], "camera");
        assert.equal(c.sounds.filter((x) => x.id === "item.book.page_turn").length, 4);
        // a film loaded with shot frames: [View frames] first (v0.2), [Eject film] next → ENGINE.film.eject; with a capture
        // of the roll in the queue: no [Eject film], the 'still being exposed' line UNDER the film line
        p.hand.dp.set("filmcam:cam", serializeCam({ ...cam, film: { roll: "r0ll0001", n: 3, cap: 12, by: "p1", byId: "p1", m: "p1p1p1" } }));
        platform.answers.push(pressBtn("filmcam.msg.menu.btn.eject"));
        await vf.menu(p, {});
        const f = platform.shown.at(-1);
        assert.ok(hasKey(f.body, "filmcam.msg.menu.film"));
        assert.deepEqual(f.buttons.map((b) => b.text.translate).slice(0, 3), ["filmcam.vf.menu_frames", "filmcam.msg.menu.btn.eject", "filmcam.msg.menu.btn.mode"]);
        assert.ok(rec.calls.some((x) => x.fn === "film.eject"));
        c.queue.push({ jobId: "j1", playerId: "p1", kind: "capture", data: { roll: "r0ll0001", i: 2 } });
        await vf.menu(p, {});
        const fj = platform.shown.at(-1);
        assert.ok(hasKey(fj.body, "filmcam.msg.menu.exposing") && !fj.buttons.some((b) => b.text.translate === "filmcam.msg.menu.btn.eject"));
        assert.ok(hasKey(fj.body, "filmcam.msg.menu.film"), "…and still 'Film: 3/12 ∙ <mode>' (the line used to take its place)");
        assert.equal(fj.buttons[0].text.translate, "filmcam.vf.menu_frames", "the frames so far can be viewed while one is being captured");
        // a forged index, and a slot change between showing and answering: nothing happens
        c.queue.length = 0;
        const before = p.hand.dp.get("filmcam:cam");
        platform.answers.push(() => ({ canceled: false, selection: 99 }));
        await vf.menu(p, {});
        platform.answers.push((form) => { p.slotIndex = 4; return pressBtn("filmcam.msg.menu.btn.mode")(form); });
        await vf.menu(p, {});
        assert.equal(p.hand.dp.get("filmcam:cam"), before);
        // raised: no menu
        p.slotIndex = 0;
        advance(c, 10);
        vf.raise(p, {});
        const n = platform.shown.length;
        await vf.menu(p, {});
        assert.equal(platform.shown.length, n);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("v0.2 the camera menu's [View frames] (owner wish 5): only with shot frames on the loaded film; it calls ENGINE.viewer.openCameraFrames(player) — the menu closes when the viewer shows, comes back when it shows nothing or fails; a changed film does nothing", async () => {
    const pressBtn = (key) => (form) => {
        const i = form.buttons.findIndex((b) => hasKey(b.text, key));
        return i < 0 ? { canceled: true } : { canceled: false, selection: i };
    };
    const { p, c, vf, rec, platform } = setup();
    const calls = [];
    let answer = () => true;
    implement("viewer", { openCameraFrames: (pl) => { calls.push(pl); return answer(); } }); // P's viewer (a stub until it merges)
    const film = (n, roll = "r0ll0001") => p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll, n, cap: 12, by: "p1", byId: "p1", m: "p1".repeat(n) } }));
    const ids = () => platform.shown.at(-1).buttons.map((b) => b.text.translate);
    try {
        await vf.menu(p, {});
        assert.ok(!ids().includes("filmcam.vf.menu_frames"), "no film: no [View frames]");
        film(0);
        await vf.menu(p, {});
        assert.ok(!ids().includes("filmcam.vf.menu_frames") && ids()[0] === "filmcam.msg.menu.btn.eject", "a film with nothing shot yet: no [View frames]");
        film(2);
        platform.answers.push(pressBtn("filmcam.vf.menu_frames"));
        let n = platform.shown.length;
        await vf.menu(p, {});
        assert.equal(ids()[0], "filmcam.vf.menu_frames", "first, above [Eject film]");
        assert.equal(calls.length, 1, "pressed: ENGINE.viewer.openCameraFrames");
        assert.equal(calls[0], p, "with the player (the viewer reads the held camera itself)");
        assert.equal(platform.shown.length, n + 1, "the viewer showed: the menu is not shown again");
        assert.ok(c.sounds.some((x) => x.id === "item.book.page_turn"));
        // the viewer had nothing to show (or is not merged yet: the stub answers false): the menu comes back
        answer = () => false;
        platform.answers.push(pressBtn("filmcam.vf.menu_frames"), () => ({ canceled: true }));
        n = platform.shown.length;
        await vf.menu(p, {});
        assert.equal(calls.length, 2);
        assert.equal(platform.shown.length, n + 2, "the menu again, then closed");
        // the viewer throws: logged, the menu again
        answer = () => { throw new Error("viewer broke"); };
        platform.answers.push(pressBtn("filmcam.vf.menu_frames"), () => ({ canceled: true }));
        await vf.menu(p, {});
        assert.equal(calls.length, 3);
        assert.deepEqual(c.errors.map((e) => e[0]), ["viewfinder menu openCameraFrames"]);
        c.errors.length = 0;
        // the film changed between showing and answering (ejected and another loaded): nothing
        answer = () => true;
        platform.answers.push((form) => { film(1, "r0ll0002"); return pressBtn("filmcam.vf.menu_frames")(form); });
        await vf.menu(p, {});
        assert.equal(calls.length, 3, "another roll: not opened");
        platform.answers.push((form) => { film(0, "r0ll0002"); return pressBtn("filmcam.vf.menu_frames")(form); });
        await vf.menu(p, {});
        assert.equal(calls.length, 3, "no shot frames any more: not opened");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

// ── v0.2: the camera menu while the work queue holds the film ───────────────────
const ROLL = "r0ll0001";
/** Jobs as the work queue holds them (core/queue.js Job): the menu's player is p1, its camera abcd1234 holds ROLL. */
const JOB = Object.freeze({
    capMine: { playerId: "p1", kind: "capture", data: { roll: ROLL, i: 2 } },
    capMine2: { playerId: "p1", kind: "capture", data: { roll: ROLL, i: 1 } },
    capMine3: { playerId: "p1", kind: "capture", data: { roll: ROLL, i: 0 } },
    capMineOtherRoll: { playerId: "p1", kind: "capture", data: { roll: "r0ll0002", i: 0 } }, // shot with their other camera
    capTheirsThisRoll: { playerId: "p2", kind: "capture", data: { roll: ROLL, i: 2 } }, // the camera was handed over
    capTheirs: { playerId: "p2", kind: "capture", data: { roll: "r0ll0009", i: 0 } },
    devMineCam: { playerId: "p1", kind: "develop", data: { roll: ROLL, camId: "abcd1234" } }, // the table with this camera in hand
    devMineFilm: { playerId: "p1", kind: "develop", data: { roll: "r0ll0003" } }, // an Exposed Film of theirs
    devTheirsCamThisRoll: { playerId: "p2", kind: "develop", data: { roll: ROLL, camId: "abcd1234" } },
    devTheirsFilmThisRoll: { playerId: "p2", kind: "develop", data: { roll: ROLL } }, // a copy as an Exposed Film: the rewind does not wait for it
    devTheirs: { playerId: "p2", kind: "develop", data: { roll: "r0ll0009", camId: "zzzz9999" } },
});
const MENU_FILM = "filmcam.msg.menu.film", MENU_EXPOSING = "filmcam.msg.menu.exposing", MENU_DEVELOPING = "filmcam.vf.menu_developing";
/** The body's lines: lines() joins them with "§r\n". */
const bodyLines = (body, code) => renderLine(body, code).split("§r\n");
const bodyKeys = (body) => [MENU_FILM, MENU_EXPOSING, MENU_DEVELOPING, "filmcam.vf.menu_ready", "filmcam.msg.menu.nofilm"].filter((k) => hasKey(body, k));

test("v0.2 menuJobs: what in the work queue keeps a film in its camera — the roll's captures (anyone's) and the player's own, the player's development and anyone's of this roll in a camera; every job is read, whatever its place", () => {
    const J = JOB;
    assert.deepEqual(menuJobs([], "p1", ROLL), { exposing: 0, developing: 0, held: false });
    assert.deepEqual(menuJobs(undefined, "p1", ROLL), { exposing: 0, developing: 0, held: false });
    assert.deepEqual(menuJobs([J.capMine], "p1", ROLL), { exposing: 1, developing: 0, held: true });
    assert.deepEqual(menuJobs([J.capMine3, J.capMine2, J.capMine], "p1", ROLL), { exposing: 3, developing: 0, held: true });
    assert.deepEqual(menuJobs([J.devMineCam], "p1", ROLL), { exposing: 0, developing: 1, held: true });
    // the player's first job alone tells half of it (what the menu read before): the same answer in every order, among other players' jobs
    for (const q of [[J.capMine, J.devMineCam], [J.devMineCam, J.capMine], [J.capTheirs, J.devMineCam, J.devTheirs, J.capMine], [J.capMine, J.capTheirs, J.devTheirs, J.devMineCam]]) {
        assert.deepEqual(menuJobs(q, "p1", ROLL), { exposing: 1, developing: 1, held: true }, q.map((j) => `${j.playerId}:${j.kind}`).join(" "));
    }
    assert.deepEqual(menuJobs([J.capTheirsThisRoll], "p1", ROLL), { exposing: 1, developing: 0, held: true }, "the roll's frames, whoever shot them");
    assert.deepEqual(menuJobs([J.devTheirsCamThisRoll], "p1", ROLL), { exposing: 0, developing: 1, held: true }, "this roll developed in a camera: the rewind waits for it");
    assert.deepEqual(menuJobs([J.capMineOtherRoll], "p1", ROLL), { exposing: 1, developing: 0, held: true }, "the player's own captures of another roll: the eject is refused all the same");
    assert.deepEqual(menuJobs([J.devMineFilm], "p1", ROLL), { exposing: 0, developing: 1, held: true });
    assert.deepEqual(menuJobs([J.capTheirs, J.devTheirs, J.devTheirsFilmThisRoll], "p1", ROLL), { exposing: 0, developing: 0, held: false }, "other players' work on other films holds nothing here");
    // no film loaded: only the player's own jobs count (nothing is 'of the roll'); junk entries are skipped
    assert.deepEqual(menuJobs([J.capTheirsThisRoll, J.devTheirsCamThisRoll], "p1", undefined), { exposing: 0, developing: 0, held: false });
    assert.deepEqual(menuJobs([null, {}, { playerId: "p2" }, { kind: "capture" }, { playerId: "p2", kind: "capture", data: null }], "p1", ROLL), { exposing: 0, developing: 0, held: false });
    assert.deepEqual(menuJobs([{ playerId: "p1", kind: "repair" }], "p1", ROLL), { exposing: 0, developing: 0, held: true }, "a job of the player of a kind the menu has no line for still holds the film");
});

test("v0.2 the camera menu tells the truth about the film in every combination: 'Film: 3/12 ∙ <mode>' always, plus one line while frames are still being exposed, plus one while snapshots are being developed — and [Eject film] is offered exactly when neither is there", async () => {
    const J = JOB;
    const { p, c, vf, rec, platform } = setup();
    const film = (n = 3) => p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: ROLL, n, cap: 12, by: "p1", byId: "p1", m: "p1".repeat(n) } }));
    const page = async (queue) => {
        c.queue = [...queue];
        await vf.menu(p, {});
        const f = platform.shown.at(-1);
        return { f, keys: bodyKeys(f.body), buttons: f.buttons.map((b) => b.text.translate) };
    };
    const EJECT = "filmcam.msg.menu.btn.eject";
    /** [the queue, the body's lines in order, is [Eject film] offered, what the case is] */
    const CASES = [
        [[], [MENU_FILM], true, "nothing in the queue"],
        [[J.capMine], [MENU_FILM, MENU_EXPOSING], false, "(a) a capture of the loaded roll: the film line stays, the line is added"],
        [[J.capMine3, J.capMine2, J.capMine], [MENU_FILM, MENU_EXPOSING], false, "three captures: one line"],
        [[J.devMineCam], [MENU_FILM, MENU_DEVELOPING], false, "(c) the film is being developed with the camera in hand: said, not just a missing button"],
        [[J.devMineFilm], [MENU_FILM, MENU_DEVELOPING], false, "the player's Exposed Film is being developed: the eject is refused, said"],
        [[J.capMine, J.devMineCam], [MENU_FILM, MENU_EXPOSING, MENU_DEVELOPING], false, "(b) a capture ahead of the development: both lines"],
        [[J.devMineCam, J.capMine], [MENU_FILM, MENU_EXPOSING, MENU_DEVELOPING], false, "(b) the development ahead of the capture: both lines"],
        [[J.capTheirs, J.devMineCam, J.devTheirs, J.capMine2, J.capMine], [MENU_FILM, MENU_EXPOSING, MENU_DEVELOPING], false, "the player's jobs anywhere among other players'"],
        [[J.capTheirsThisRoll], [MENU_FILM, MENU_EXPOSING], false, "the roll's frames shot by the camera's last holder"],
        [[J.devTheirsCamThisRoll], [MENU_FILM, MENU_DEVELOPING], false, "this roll developed in a camera by another player"],
        [[J.capMineOtherRoll], [MENU_FILM, MENU_EXPOSING], false, "the player's frames on another film still expose"],
        [[J.capTheirs, J.devTheirs, J.devTheirsFilmThisRoll], [MENU_FILM], true, "other players' work on other films: nothing to say, the eject works"],
    ];
    try {
        film();
        for (const [queue, want, eject, what] of CASES) {
            const r = await page(queue);
            assert.deepEqual(r.keys, want, what);
            assert.equal(bodyLines(r.f.body, "en_US").length, want.length, `${what}: one line each (${JSON.stringify(bodyLines(r.f.body, "en_US"))})`);
            assert.equal(r.buttons.includes(EJECT), eject, `${what}: [Eject film]`);
            assert.equal(r.buttons[0], "filmcam.vf.menu_frames", `${what}: [View frames] first`);
        }
        // the lines as a player reads them, in both languages
        const both = (await page([J.devMineCam, J.capMine])).f.body;
        assert.deepEqual(bodyLines(both, "en_US"), [
            "Film:\u00a03/12 ∙ Plain view",
            "The last frames are still being exposed: the film can be ejected in a moment",
            "Snapshots are still being developed at the Darkroom Table: the film can be ejected in a moment",
        ]);
        assert.deepEqual(bodyLines(both, "ru_RU"), [
            "Плёнка:\u00a03/12 ∙ Обычный вид",
            "Последние кадры ещё готовятся: плёнку можно будет вынуть чуть позже",
            "Снимки ещё проявляются на проявочном столе: плёнку можно будет вынуть чуть позже",
        ]);
        // a film with nothing shot yet: the same rules (no [View frames])
        film(0);
        const r0 = await page([J.devMineFilm]);
        assert.deepEqual([r0.keys, r0.buttons.includes(EJECT), r0.buttons.includes("filmcam.vf.menu_frames")], [[MENU_FILM, MENU_DEVELOPING], false, false]);
        // no film loaded: nothing to eject, so nothing about the queue — 'Film: ready' / 'No film' alone
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: null }));
        p.inv = ["filmcam:film"];
        assert.deepEqual((await page([J.capMineOtherRoll, J.devMineFilm])).keys, ["filmcam.vf.menu_ready"]);
        p.inv = [];
        const none = await page([J.capMineOtherRoll, J.devMineFilm]);
        assert.deepEqual([none.keys, none.buttons.includes(EJECT)], [["filmcam.msg.menu.nofilm"], false]);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("v0.2 the camera menu's [Eject film]: pressed with nothing in the queue → ENGINE.film.eject; a job that came in while the menu was open → no eject, the menu again with its line; a queue that can't be read hides nothing (the eject asks it itself)", async () => {
    const pressBtn = (key) => (form) => {
        const i = form.buttons.findIndex((b) => hasKey(b.text, key));
        return i < 0 ? { canceled: true } : { canceled: false, selection: i };
    };
    const EJECT = "filmcam.msg.menu.btn.eject";
    const { p, c, ctx, vf, rec, platform } = setup();
    const ejects = () => rec.calls.filter((x) => x.fn === "film.eject").length;
    try {
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: ROLL, n: 3, cap: 12, by: "p1", byId: "p1", m: "p1p1p1" } }));
        platform.answers.push(pressBtn(EJECT));
        await vf.menu(p, {});
        assert.equal(ejects(), 1, "nothing in the queue: the eject");
        // the development starts between the page and the press (another player's, of this roll in a camera)
        const n = platform.shown.length;
        platform.answers.push((form) => { c.queue.push(JOB.devTheirsCamThisRoll); return pressBtn(EJECT)(form); }, () => ({ canceled: true }));
        await vf.menu(p, {});
        assert.equal(ejects(), 1, "held now: ENGINE.film.eject is not called (it would answer 'Camera busy')");
        assert.equal(platform.shown.length, n + 2, "the menu again");
        const again = platform.shown.at(-1);
        assert.deepEqual(bodyKeys(again.body), [MENU_FILM, MENU_DEVELOPING], "…and it says why");
        assert.ok(!again.buttons.some((b) => b.text.translate === EJECT));
        // the film changed meanwhile (another roll loaded): nothing, the menu closes
        c.queue.length = 0;
        const n2 = platform.shown.length;
        platform.answers.push((form) => {
            p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: "r0ll0002", n: 1, cap: 12, by: "p1", byId: "p1", m: "p1" } }));
            return pressBtn(EJECT)(form);
        });
        await vf.menu(p, {});
        assert.deepEqual([ejects(), platform.shown.length], [1, n2 + 1]);
        // a queue whose jobs can't be read: the button stays (ENGINE.film.eject checks the queue itself), no engine error
        ctx.queue.jobs = () => { throw new Error("queue broke"); };
        platform.answers.push(pressBtn(EJECT));
        await vf.menu(p, {});
        assert.ok(platform.shown.at(-1).buttons.some((b) => b.text.translate === EJECT));
        assert.equal(ejects(), 2);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("v0.2 CamFilm.dev (area P's developed-frame list): every camera write of the viewfinder carries the film's other fields over — the first raise's id, the lower's mode / zoom, the menu's [Mode] and [Zoom]", async () => {
    const pressBtn = (key) => (form) => {
        const i = form.buttons.findIndex((b) => hasKey(b.text, key));
        return i < 0 ? { canceled: true } : { canceled: false, selection: i };
    };
    const { p, c, ctx, vf, rec } = setup({}, [pressBtn("filmcam.msg.menu.btn.mode"), pressBtn("filmcam.msg.menu.btn.zoom"), () => ({ canceled: true })]);
    // a camera store that keeps whatever the writers return (the real parseCam knows dev only once P adds it)
    let stored = { v: 1, id: "", mode: "plain", zoom: 1, film: { roll: "r0ll0001", n: 3, cap: 12, by: "p1", byId: "p1", m: "p1p1p1", dev: [0, 2] } };
    const sync = () => p.hand.dp.set("filmcam:cam", serializeCam(stored));
    sync();
    const writes = [];
    ctx.items.readCam = (slot) => (slot === p.hand ? structuredClone(stored) : null);
    ctx.items.updateCam = (slot, fn) => {
        if (slot !== p.hand) return null;
        const next = fn(structuredClone(stored));
        if (!next) return null;
        writes.push(next);
        stored = next;
        sync();
        return next;
    };
    try {
        vf.raise(p, {});
        assert.match(stored.id, /^[0-9a-z]{8}$/, "the first raise wrote the camera id");
        advance(c, 1); // the stick released after the raise arms the detector
        c.input.set("p1", { x: 0, y: 0.8 }); // the stick forward: 1.5×
        advance(c, 4);
        c.input.set("p1", { x: 0, y: 0 });
        advance(c, 1);
        assert.equal(session(c, p).vf.zoom, 1.5);
        emit(c, "input.button", p, "jump", c.tick);
        assert.equal(stored.zoom, 1.5, "the lower stored the zoom");
        await vf.menu(p, {});
        assert.deepEqual([stored.mode, stored.zoom], ["night", 2], "[Mode] and [Zoom] stored");
        assert.equal(writes.length, 4, "id, the lower, [Mode], [Zoom]");
        for (const w of writes) assert.deepEqual(w.film.dev, [0, 2], "the developed frames kept by every write");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal: markers on the viewer's side of each mob's box (retail P2), only for that player, ≤ 160 spawns per tick; status counts them", () => {
    const { p, c, vf, rec } = setup();
    try {
        const cow = { id: "cow1", typeId: "minecraft:cow", isValid: true, location: { x: 70.5, y: -60, z: 15.5 },
            getAABB: () => ({ center: { x: 70.5, y: -59.35, z: 15.5 }, extent: { x: 0.45, y: 0.65, z: 0.45 } }),
            getEffect: () => undefined, getComponent: () => undefined };
        c.entities = [cow];
        p.dimension.getEntities = (o) => { if (o.closest !== undefined) c.query = o; return queryEntities(c.entities, o); };
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        advance(c, 1);
        assert.ok(p.particles.length > 0 || c.tick % 3 !== 0, "the first tick reads the candidates at once");
        advance(c, 11);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 6, `${heat.length} spawns`);
        for (const h of heat) {
            assert.ok(h.loc.z < 15.5 - 0.45 && h.loc.z >= 15.5 - 0.45 - SURFACE_GAP - 1e-9, `in front of the cow's north face: ${h.loc.z}`);
            assert.deepEqual(h.m.rgb, [1, 0.45, 0.05]);
            assert.ok(Math.abs(h.m.size - 0.54) < 1e-9);
        }
        assert.ok(vf.status().particlesPerSecond > 0);
        assert.equal(c.query.excludeGameModes, undefined, "no excludeGameModes: it drops every non-player entity on BDS");
        assert.ok(c.query.maxDistance === 64 && c.query.closest === QUERY_MAX && c.query.excludeTypes.includes("minecraft:item"), `v0.2: radius 64 (${JSON.stringify(c.query)})`);
        vf.release(p);
        const n = p.particles.length;
        advance(c, 10);
        assert.equal(p.particles.length, n, "no markers after the lower");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

/**
 * A fake dimension.getBlockFromRay over solid cells for the v0.2 occlusion rays: the nearest cell the ray enters
 * (passable cells only with includePassableBlocks), a ray starting inside a cell gets that cell, each call's options
 * recorded; `throws(o, d, opts)` true → it throws like a ray into a non-ticking chunk. Like the engine (F46),
 * maxDistance counts CELL STEPS from the origin's cell, inclusive: a cell more steps away is never reached.
 */
function wallWorld(cells, throws = () => false) {
    const calls = [];
    const fn = (o, d, opts) => {
        calls.push(opts);
        if (throws(o, d, opts)) throw new Error("not in a chunk currently loaded and ticking");
        const u = normalize(d);
        const steps = (c) => Math.abs(c.x - Math.floor(o.x)) + Math.abs(c.y - Math.floor(o.y)) + Math.abs(c.z - Math.floor(o.z));
        let best = null;
        for (const c of cells) {
            if (c.passable && !opts?.includePassableBlocks) continue;
            if (opts?.maxDistance !== undefined && steps(c.cell) > opts.maxDistance) continue;
            const inCell = o.x >= c.cell.x && o.x < c.cell.x + 1 && o.y >= c.cell.y && o.y < c.cell.y + 1 && o.z >= c.cell.z && o.z < c.cell.z + 1;
            const h = inCell ? { t: 0, face: "Up" } : rayBox(o, u, c.cell, { x: c.cell.x + 1, y: c.cell.y + 1, z: c.cell.z + 1 });
            if (h && (!best || h.t < best.h.t)) best = { c, h };
        }
        if (!best) return undefined;
        return { block: { location: { ...best.c.cell }, typeId: best.c.typeId ?? "minecraft:stone" }, face: best.h.face, faceLocation: { x: 0, y: 0, z: 0 } };
    };
    fn.calls = calls;
    return fn;
}
/** A fake mob (or player) for the thermal query. */
function fakeMob(id, typeId, center, extent, over = {}) {
    return {
        id, typeId, isValid: true, location: { x: center.x, y: center.y - extent.y, z: center.z },
        getAABB: () => ({ center, extent }), getEffect: () => undefined, getComponent: () => undefined, ...over,
    };
}
/**
 * Dimension.getEntities as the engine answers it: with `type` only that type, none of `excludeTypes`, within
 * maxDistance of the query's location, and with `closest` the nearest that many IN EVERY DIRECTION (the query knows no
 * view cone).
 */
function queryEntities(entities, o) {
    const d = (e) => dist3(e.location, o.location);
    let list = entities.filter((e) => (o.type === undefined || e.typeId === o.type) && !(o.excludeTypes ?? []).includes(e.typeId));
    if (o.maxDistance !== undefined) list = list.filter((e) => d(e) <= o.maxDistance);
    return o.closest === undefined ? list : [...list].sort((a, b) => d(a) - d(b)).slice(0, o.closest);
}
/**
 * Raise p in the thermal view among `entities` with the world's getBlockFromRay. c.queries: every entity query of the
 * viewer; c.query: its last WIDE one (the one with `closest`).
 */
function thermalScene(entities, rayFn, platformOver = {}) {
    const t = setup({}, [], platformOver);
    t.c.entities = entities;
    t.c.queries = [];
    t.p.dimension.getEntities = (o) => {
        t.c.queries.push(o);
        if (o.closest !== undefined) t.c.query = o;
        return queryEntities(t.c.entities, o);
    };
    t.p.dimension.getBlockFromRay = rayFn;
    t.p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
    t.vf.raise(t.p, {});
    return t;
}
function dist3(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

test("thermal v0.2 x-ray (owner wish 6): a cow behind a wall shows just in front of the wall's near face at 75 % brightness; a standing player behind it shows, a sneaking one does not; the occlusion rays hit liquids and skip passable blocks; the stats count it", () => {
    // the eye (70.5, -58.38, 10.5) looks south; a stone wall z 15, y -61..-57; a cow and a player 4–5 blocks behind it
    const cells = [];
    for (let x = 66; x <= 75; x++) for (let y = -61; y <= -57; y++) cells.push({ cell: { x, y, z: 15 } });
    const world = wallWorld(cells);
    const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 19.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const friend = fakeMob("p2", "minecraft:player", { x: 72.5, y: -59.1, z: 19.5 }, { x: 0.3, y: 0.9, z: 0.3 }, { isSneaking: false, getGameMode: () => "Survival" });
    const { p, c, vf, rec } = thermalScene([cow, friend], world);
    try {
        advance(c, 12);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        const cowMarks = heat.filter((h) => Math.abs(h.loc.x - 70.5) < 0.6);
        const friendMarks = heat.filter((h) => h.loc.x > 71.2);
        assert.ok(cowMarks.length >= 4, `${cowMarks.length} cow markers`);
        for (const h of cowMarks) {
            assert.ok(h.loc.z < 15 && h.loc.z >= 15 - OCC_PULL - 0.02, `just in front of the wall's near face: z ${h.loc.z}`);
            assert.deepEqual(h.m.rgb, [OCC_DIM, 0.45 * OCC_DIM, 0.05 * OCC_DIM], "dimmed warm");
        }
        assert.ok(friendMarks.length >= 3, `a standing player through the wall: ${friendMarks.length}`);
        for (const h of friendMarks) assert.deepEqual(h.m.rgb, [OCC_DIM, 0.95 * OCC_DIM, 0.8 * OCC_DIM], "dimmed pale");
        const occ = world.calls.filter((o) => o && o.includePassableBlocks === false);
        assert.ok(occ.length > 0 && occ.every((o) => o.includeLiquidBlocks === true && o.maxDistance >= 1), "occlusion rays: liquids yes, passable no");
        const st = vf.thermal.stats;
        assert.ok(st.occluded >= 5 && st.losRays > 0 && st.backRays > 0 && st.cachedSpans > 0, JSON.stringify(st));
        assert.ok(vf.thermal.viewer("p1").rays > 0 && vf.thermal.viewer("p1").rays <= RAY_BUDGET, "the last emission's rays (the backoff counts them)");
        // the player sneaks: hidden behind the wall
        friend.isSneaking = true;
        const n = p.particles.length;
        advance(c, 12);
        const later = p.particles.slice(n).filter((x) => x.id === PARTICLE_ID);
        assert.ok(later.some((h) => Math.abs(h.loc.x - 70.5) < 0.6), "the cow still shows");
        assert.ok(!later.some((h) => h.loc.x > 71.2), "a sneaking player is not seen through the wall");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2: grass in front of a cow does not hide it (passable blocks skipped); a far cow (≥ 16 blocks) is one blob 16 blocks out on its line of sight; a golem is cyan-white", () => {
    const grass = [];
    for (let x = 69; x <= 72; x++) grass.push({ cell: { x, y: -60, z: 14 }, typeId: "minecraft:tall_grass", passable: true });
    const near = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 15.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const far = fakeMob("cow2", "minecraft:cow", { x: 70.5, y: -59.35, z: 40.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const golem = fakeMob("golem", "minecraft:iron_golem", { x: 74.5, y: -58.65, z: 16.5 }, { x: 0.7, y: 1.35, z: 0.7 });
    const { p, c, rec } = thermalScene([near, far, golem], wallWorld(grass));
    try {
        advance(c, 12);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        const eye = p.getHeadLocation();
        const nearMarks = heat.filter((h) => h.loc.z > 14.5 && h.loc.z < 15.2);
        assert.ok(nearMarks.length >= 2 && nearMarks.every((h) => h.m.rgb[0] === 1 && h.loc.z >= 15.5 - 0.45 - SURFACE_GAP - 1e-9), "bright, on the cow's face (grass skipped)");
        const blobs = heat.filter((h) => Math.abs(dist3(h.loc, eye) - PROJECT_MAX) < 1e-6);
        assert.ok(blobs.length >= 3, `the far cow: ${blobs.length} emissions of one blob`);
        const dir = normalize({ x: 0, y: -59.35 - eye.y, z: 40.5 - eye.z });
        for (const b of blobs) {
            const u = normalize({ x: b.loc.x - eye.x, y: b.loc.y - eye.y, z: b.loc.z - eye.z });
            assert.ok(u.x * dir.x + u.y * dir.y + u.z * dir.z > 1 - 1e-9, "on the line of sight to its centre");
            assert.ok(Math.abs(b.m.size - MIN_ANGLE * PROJECT_MAX) < 1e-9, "the minimum angular size");
        }
        const golemMarks = heat.filter((h) => h.loc.x > 73);
        assert.ok(golemMarks.length >= 4 && golemMarks.every((h) => JSON.stringify(h.m.rgb) === JSON.stringify(COLD_RGB)), "cyan-white");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2: a ray that starts inside a block gets that block back (F50: a head in a cobweb) — the occlusion ray looks past that cell once, so the block around the eye never hides everything", () => {
    const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 15.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    // the eye (70.5, -58.38, 10.5) in a cobweb cell
    const web = [{ cell: { x: 70, y: -59, z: 10 }, typeId: "minecraft:web" }];
    const { p, c, vf, rec } = thermalScene([cow], wallWorld(web));
    try {
        advance(c, 12);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 4 && heat.every((h) => h.m.rgb[0] === 1 && h.loc.z >= 15.5 - 0.45 - SURFACE_GAP - 1e-9), `the cow in clear sight, bright on its face (${heat.length})`);
        assert.equal(vf.thermal.stats.occluded, 0);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
    // the cell past the web is stone: the occluder starts at that cell's face — a 1-block wall, so the cow shows through
    // it (dimmed), between the eye and the stone
    const t = thermalScene([fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 15.5 }, { x: 0.45, y: 0.65, z: 0.45 })],
        wallWorld([...web, { cell: { x: 70, y: -59, z: 11 } }]));
    try {
        advance(t.c, 12);
        const heat = t.p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 4 && heat.every((h) => h.m.rgb[0] === OCC_DIM && h.loc.z > 10.5 && h.loc.z < 11), heat.slice(0, 2).map((h) => h.loc));
        assert.deepEqual(t.c.errors, []);
    } finally {
        t.rec.restore();
    }
});

test("thermal v0.2: an occlusion ray that throws (a non-ticking chunk) hides that mob, counted as losThrows — the hot grid's rayThrows stay its own; nothing reaches the tick loop", () => {
    const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 19.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const world = wallWorld([], (o, d, opts) => opts?.includePassableBlocks === false);
    const { p, c, vf, rec } = thermalScene([cow], world);
    try {
        advance(c, 12);
        assert.equal(p.particles.filter((x) => x.id === PARTICLE_ID).length, 0, "hidden");
        assert.ok(vf.thermal.stats.losThrows > 0 && vf.thermal.stats.rayThrows === 0, JSON.stringify(vf.thermal.stats));
        assert.ok(isRaised(session(c, p).vf), "still raised");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2: the occlusion ray reaches a wall on a diagonal (F46: maxDistance counts cell steps — castSteps, not blocks) and an oblique face pulls the marker further toward the eye (the struck face's normal comes from the ray's entry into the cell)", () => {
    // the eye (70.5, -58.38, 10.5); a wall segment x 82, z 17..23, 6 high; a cow 18.5 blocks out at (84.5, 22.5) behind it:
    // the wall cell on the line is 22–23 cell steps away — more than the 19 blocks of the aim
    const cells = [];
    for (let z = 17; z <= 23; z++) for (let y = -61; y <= -56; y++) cells.push({ cell: { x: 82, y, z } });
    const world = wallWorld(cells);
    const centre = { x: 84.5, y: -59.35, z: 22.5 };
    const { p, c, vf, rec } = thermalScene([fakeMob("cow1", "minecraft:cow", centre, { x: 0.45, y: 0.65, z: 0.45 })], world);
    try {
        advance(c, 12);
        const eye = p.getHeadLocation();
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 3, `${heat.length} markers (${JSON.stringify(vf.thermal.stats)})`);
        const d = dist3(centre, eye);
        const u = { x: (centre.x - eye.x) / d, y: (centre.y - eye.y) / d, z: (centre.z - eye.z) / d };
        const hitT = (82 - eye.x) / u.x; // the wall's West face
        const ang = Math.max(MIN_ANGLE, (0.5 * 1.3) / d), tan = Math.sqrt(1 - u.x * u.x) / u.x;
        assert.ok(ang * tan * hitT > 2 * OCC_PULL, "the oblique pull is well beyond the head-on 0.15");
        for (const h of heat) {
            assert.deepEqual(h.m.rgb, [OCC_DIM, 0.45 * OCC_DIM, 0.05 * OCC_DIM], "seen through the wall: dimmed (a ray cast for 19 steps would miss the wall and call it clear)");
            assert.ok(h.loc.x < 82, `in front of the wall's West face: x ${h.loc.x}`);
            assert.ok(Math.abs(dist3(h.loc, eye) - hitT * (1 - ang * tan)) < 1e-6, `pulled by ang × tan α of the way: ${dist3(h.loc, eye)} of ${hitT}`);
        }
        const occ = world.calls.filter((o) => o && o.includePassableBlocks === false);
        assert.ok(occ.some((o) => o.maxDistance > Math.ceil(d) + 3), `cell steps, not blocks: ${occ.map((o) => o.maxDistance).slice(0, 4)}`);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2: after the re-cast past a block around the eye (F50) the occluder's distance is still measured from the eye — a wall 4.5 blocks ahead of a head in a cobweb gets its markers just in front of its near face", () => {
    const cells = [{ cell: { x: 70, y: -59, z: 10 }, typeId: "minecraft:web" }];
    for (let x = 66; x <= 75; x++) for (let y = -61; y <= -57; y++) cells.push({ cell: { x, y, z: 15 } });
    const { p, c, rec } = thermalScene([fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 19.5 }, { x: 0.45, y: 0.65, z: 0.45 })], wallWorld(cells));
    try {
        advance(c, 12);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 4, `${heat.length} markers`);
        for (const h of heat) {
            assert.ok(h.loc.z < 15 && h.loc.z >= 15 - OCC_PULL - 0.02, `just in front of the wall's near face z 15: ${h.loc.z}`);
            assert.equal(h.m.rgb[0], OCC_DIM);
        }
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2: each viewer keeps its span cache between emissions (one reverse ray per candidate per 10 ticks, not one per emission) and drops the entries of mobs that left its candidates", () => {
    // a far cow (one aim per emission) 20 blocks out behind a high 1-block wall: centre and top hidden, x-rayed
    const cells = [];
    for (let x = 66; x <= 75; x++) for (let y = -61; y <= -54; y++) cells.push({ cell: { x, y, z: 25 } });
    const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 30.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const { p, c, vf, rec } = thermalScene([cow], wallWorld(cells));
    try {
        advance(c, 31);
        const st = vf.thermal.stats;
        assert.ok(st.emissions >= 10 && st.occluded === st.emissions, `one dimmed blob per emission: ${JSON.stringify(st)}`);
        assert.ok(st.backRays >= 2 && st.backRays <= Math.ceil(st.emissions / 3), `the reverse ray is cached for 10 ticks: ${st.backRays} of ${st.emissions} emissions`);
        assert.equal(st.cachedSpans, st.emissions - st.backRays);
        assert.ok(p.particles.filter((x) => x.id === PARTICLE_ID).every((h) => h.loc.z < 25 && h.m.rgb[0] === OCC_DIM));
        assert.deepEqual([...vf.thermal.viewer("p1").spans.keys()], ["cow1"]);
        c.entities = [];
        advance(c, 10); // the next candidate refresh
        assert.equal(vf.thermal.viewer("p1").spans.size, 0, "the cow left: its entry is dropped");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 under load: many viewers of a dense scene back off to 9 ticks (the backoff counts each viewer's occlusion rays with its spawns) and one tick never spawns more than 160 markers", () => {
    const t = setup();
    const { c, vf, rec } = t;
    try {
        const others = Array.from({ length: 44 }, (_, i) => fakePlayer(`q${String(i).padStart(2, "0")}`));
        c.players.push(...others);
        advance(c, 10); // their location rings
        const all = [t.p, ...others];
        // 16 iron golems 5–8 blocks ahead of everybody (all players stand in one place): 4 points each
        const golems = Array.from({ length: 16 }, (_, i) => fakeMob(`g${i}`, "minecraft:iron_golem", { x: 67 + (i % 8), y: -58.65, z: 15.5 + 2 * Math.floor(i / 8) }, { x: 0.7, y: 1.35, z: 0.7 }));
        for (const pl of all) {
            pl.dimension.getEntities = (o) => queryEntities(golems, o);
            pl.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
            vf.raise(pl, {});
        }
        assert.equal(vf.thermal.count(), 45);
        advance(c, 30);
        // one viewer: 10 golems fit the ray budget — 40 spawns, 40 rays → a load of 48 + 1.5 × 40 = 108 per emission;
        // 45 × 108 / 6 = 810 > 160, / 9 = 540 > 160: the last level. Spawns alone (45 × 48 / 9 = 240) say so too, but 12
        // viewers below tell them apart
        assert.equal(vf.thermal.level(), 2);
        assert.equal(Math.max(...all.map((pl) => vf.thermal.viewer(pl.id).rays)), RAY_BUDGET);
        const from = c.tick;
        const perTick = new Map();
        for (const pl of all) pl.particles.length = 0;
        for (let i = 0; i < 18; i++) {
            advance(c, 1);
            let n = 0;
            for (const pl of all) { n += pl.particles.length; pl.particles.length = 0; }
            perTick.set(c.tick, n);
        }
        assert.ok([...perTick.values()].every((n) => n <= 160), `≤ 160 per tick from ${from}: ${[...perTick.values()]}`);
        assert.ok([...perTick.values()].some((n) => n === 160), "5 viewers due in one tick want 200: cut to 160");
        assert.ok(vf.thermal.stats.dropped > 0);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
    // 12 viewers: spawns alone fit 6 ticks (12 × 48 / 6 = 96), with the rays they need 9 (12 × 108 / 6 = 216 > 160)
    const u = setup();
    try {
        const others = Array.from({ length: 11 }, (_, i) => fakePlayer(`q${String(i).padStart(2, "0")}`));
        u.c.players.push(...others);
        advance(u.c, 10);
        const golems = Array.from({ length: 16 }, (_, i) => fakeMob(`g${i}`, "minecraft:iron_golem", { x: 67 + (i % 8), y: -58.65, z: 15.5 + 2 * Math.floor(i / 8) }, { x: 0.7, y: 1.35, z: 0.7 }));
        for (const pl of [u.p, ...others]) {
            pl.dimension.getEntities = (o) => queryEntities(golems, o);
            pl.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
            u.vf.raise(pl, {});
        }
        advance(u.c, 30);
        assert.equal(u.vf.thermal.level(), 2, "the rays count in the backoff");
        assert.deepEqual(u.c.errors, []);
    } finally {
        u.rec.restore();
    }
});

test("thermal v0.2 candidates are the nearest mobs IN VIEW (plan: radius 64, ≤ CANDIDATE_MAX nearest first — 40 since the v0.2 walk): a crowd beside and behind the viewer does not push a far cow ahead out of the entity query; the mobs out of the view cost one location read each, no component reads", () => {
    // the viewer (70.5, 10.5) looks south at 1× (cone half-angle 57°); 60 chickens in an arc 3–5 blocks around it, from
    // 75° to 285° off the view direction — beside and behind, none in view; a cow 30 blocks ahead in clear sight
    let reads = 0;
    const chickens = Array.from({ length: 60 }, (_, i) => {
        const a = ((75 + (i * 210) / 59) * Math.PI) / 180, r = 3 + (i % 3);
        return fakeMob(`ch${i}`, "minecraft:chicken", { x: 70.5 + r * Math.sin(a), y: -59.65, z: 10.5 + r * Math.cos(a) }, { x: 0.2, y: 0.35, z: 0.2 },
            { getComponent: () => { reads++; return undefined; }, getEffect: () => { reads++; return undefined; } });
    });
    const cow = fakeMob("cow", "minecraft:cow", { x: 70.5, y: -59.35, z: 40.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const { p, c, vf, rec } = thermalScene([...chickens, cow], wallWorld([]));
    try {
        advance(c, 12);
        const eye = p.getHeadLocation();
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        const blobs = heat.filter((h) => Math.abs(dist3(h.loc, eye) - PROJECT_MAX) < 1e-6);
        assert.ok(blobs.length >= 3, `the far cow shows (one blob per emission): ${blobs.length} of ${heat.length} markers`);
        assert.deepEqual(vf.thermal.viewer("p1").cands.map((x) => x.id), ["cow"], "the only mob in view is the candidate");
        assert.equal(heat.length, blobs.length, "nothing for the chickens out of view");
        assert.equal(reads, 0, "mobs out of the view cone: no family / effect / fire reads");
        assert.deepEqual([c.query.maxDistance, c.query.closest], [64, QUERY_MAX], "the query's cut is wide (every direction counts in it)");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
    // a crowd IN view: the nearest CANDIDATE_MAX are the candidates (the cow behind them waits), and at most 2 × CANDIDATE_MAX entities get the
    // full read however many the query returns
    let full = 0;
    const herd = Array.from({ length: 3 * CANDIDATE_MAX }, (_, i) => fakeMob(`h${i}`, "minecraft:chicken", { x: 66.5 + (i % 9), y: -59.65, z: 13.5 + Math.floor(i / 9) }, { x: 0.2, y: 0.35, z: 0.2 },
        { getEffect: () => { full++; return undefined; } }));
    const t = thermalScene([...herd, fakeMob("cow", "minecraft:cow", { x: 70.5, y: -59.35, z: 40.5 }, { x: 0.45, y: 0.65, z: 0.45 })], wallWorld([]));
    try {
        advance(t.c, 2);
        const cands = t.vf.thermal.viewer("p1").cands;
        assert.equal(cands.length, CANDIDATE_MAX);
        assert.ok(cands.every((x) => x.id.startsWith("h")) && cands.every((x, i) => i === 0 || cands[i - 1].dist <= x.dist), `the nearest ${CANDIDATE_MAX}, nearest first`);
        assert.equal(full, 2 * CANDIDATE_MAX, `the full read for the ${2 * CANDIDATE_MAX} nearest in view only`);
        assert.deepEqual(t.c.errors, []);
    } finally {
        t.rec.restore();
    }
});

test("thermal v0.2: an ender dragon beside the viewer — its feet 68° off the view axis (the cone is 57°), a third of the picture its 13 × 4 × 13 box — is a candidate and is marked IN the picture: the large types (engine/entities.js LARGE_TYPES, the camera's table) are asked for by type and carry their reach through both cone tests; once; never a type the camera does not see; the caps hold", () => {
    const DRAGON = "minecraft:ender_dragon";
    // the viewer's eye (70.5, -58.38, 10.5) looks south; the dragon's feet 10 east and 4 south of it: its box x 74…87, z 8…21
    const dragon = () => fakeMob("dragon", DRAGON, { x: 80.5, y: -58, z: 14.5 }, { x: 6.5, y: 2, z: 6.5 });
    // a cow standing at the dragon's feet: as far out of the cone, and its box reaches nowhere
    const cow = fakeMob("cow", "minecraft:cow", { x: 80.5, y: -59.35, z: 14.5 }, { x: 0.45, y: 0.65, z: 0.45 });
    const t = thermalScene([dragon(), cow], wallWorld([]));
    const { p, c, vf } = t;
    const eye = p.getHeadLocation();
    const inPicture = (q) => q.z - eye.z > 0 && Math.abs(q.x - eye.x) <= (4 / 3) * Math.tan(Math.PI / 6) * (q.z - eye.z) && Math.abs(q.y - eye.y) <= Math.tan(Math.PI / 6) * (q.z - eye.z);
    try {
        const feet = { x: 10, y: -1.62, z: 4 };
        const off = Math.acos(feet.z / Math.hypot(feet.x, feet.y, feet.z));
        assert.ok(off > coneHalfAngle(60) + 0.15, `the scene: the feet ${Math.round((off * 180) / Math.PI)}° off the axis, the cone ${Math.round((coneHalfAngle(60) * 180) / Math.PI)}°`);
        advance(c, 12);
        const v = vf.thermal.viewer("p1");
        assert.deepEqual(v.cands.map((x) => [x.id, x.heat]), [["dragon", "warm"]], "the dragon is the candidate — once; the cow at its feet is not");
        // the queries of one refresh: the wide one without the large type, then that type alone (no `closest`: it has no crowd)
        const [wide, byType] = c.queries;
        assert.deepEqual([wide.maxDistance, wide.closest, wide.type], [64, QUERY_MAX, undefined]);
        assert.ok(wide.excludeTypes.includes(DRAGON) && wide.excludeTypes.includes("minecraft:item"), `${wide.excludeTypes}`);
        assert.deepEqual([byType.type, byType.maxDistance, byType.closest, byType.location], [DRAGON, 64, undefined, eye]);
        assert.equal(c.queries.length % (1 + LARGE_TYPES.length), 0, "per refresh: the wide query and one per large type");
        assert.ok(c.queries.every((q) => q.excludeGameModes === undefined), "never excludeGameModes (F45)");
        // the markers: four per emission (its height), on the west face of its box, in the picture, the v0.1 size of a wide box
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 12 && heat.length % 4 === 0, `${heat.length} markers`);
        for (const h of heat) {
            assert.ok(inPicture(h.loc), `in the picture: ${JSON.stringify(h.loc)}`);
            assert.ok(h.loc.x < 74 && h.loc.x > 74 - 2 * SURFACE_GAP && h.loc.y > -60 && h.loc.y < -56 && h.loc.z > 8 && h.loc.z < 21, `on the box's side facing the viewer: ${JSON.stringify(h.loc)}`);
            assert.deepEqual(h.m.rgb, [1, 0.45, 0.05]);
            assert.ok(Math.abs(h.m.size - SIZE_MAX) < 1e-9);
        }
        assert.equal(vf.thermal.stats.clear, heat.length);
        assert.deepEqual(c.errors, []);
    } finally {
        t.rec.restore();
    }
    // a type the camera never sees is not asked for (platform.notVisibleTypes: ctx.js NOT_VISIBLE_TYPES)
    const hid = thermalScene([dragon()], wallWorld([]), { notVisibleTypes: ["minecraft:item", DRAGON] });
    try {
        advance(hid.c, 12);
        assert.deepEqual(hid.vf.thermal.viewer("p1").cands, []);
        assert.ok(hid.c.queries.length >= 1 && hid.c.queries.every((q) => q.type === undefined && q.excludeTypes.includes(DRAGON)), "no query by type");
        assert.equal(hid.p.particles.filter((x) => x.id === PARTICLE_ID).length, 0);
    } finally {
        hid.rec.restore();
    }
    // a type query that throws (a server that does not know the type): the other mobs are read all the same
    const odd = thermalScene([fakeMob("cow2", "minecraft:cow", { x: 70.5, y: -59.35, z: 15.5 }, { x: 0.45, y: 0.65, z: 0.45 })], wallWorld([]));
    try {
        const wideQuery = odd.p.dimension.getEntities;
        odd.p.dimension.getEntities = (o) => { if (o.type !== undefined) throw new Error("unknown type"); return wideQuery(o); };
        advance(odd.c, 12);
        assert.deepEqual(odd.vf.thermal.viewer("p1").cands.map((x) => x.id), ["cow2"]);
        assert.deepEqual(odd.c.errors, []);
    } finally {
        odd.rec.restore();
    }
    // a dragon right behind the viewer (its feet 8 blocks north: inside its own reach, so the generous candidate test
    // keeps it): no point of its box is in the view cone — no ray is cast for it and nothing is spawned
    const back = thermalScene([fakeMob("dragon", DRAGON, { x: 70.5, y: -58, z: 2.5 }, { x: 6.5, y: 2, z: 6.5 })], wallWorld([]));
    try {
        advance(back.c, 12);
        const v = back.vf.thermal.viewer("p1");
        assert.deepEqual(v.cands.map((x) => x.id), ["dragon"]);
        assert.deepEqual([back.p.particles.filter((x) => x.id === PARTICLE_ID).length, v.rays, back.p.dimension.getBlockFromRay.calls.filter((o) => !o?.includePassableBlocks).length], [0, 0, 0]);
        assert.ok(back.vf.thermal.stats.unseen >= 3 && back.vf.thermal.stats.unseen === back.vf.thermal.stats.emissions, JSON.stringify(back.vf.thermal.stats));
        assert.deepEqual(back.c.errors, []);
    } finally {
        back.rec.restore();
    }
    // the caps hold with a dragon in the list: 40 chickens in view behind it — 24 candidates nearest first (the dragon, by
    // its feet, the nearest), ≤ 48 spawns and ≤ 40 rays in every emission
    const herd = Array.from({ length: 40 }, (_, i) => fakeMob(`h${i}`, "minecraft:chicken", { x: 66.5 + (i % 8), y: -59.65, z: 24.5 + Math.floor(i / 8) }, { x: 0.2, y: 0.35, z: 0.2 }));
    const crowd = thermalScene([...herd, dragon()], wallWorld([]));
    try {
        let maxSpawns = 0, maxRays = 0;
        for (let k = 0; k < 12; k++) {
            const n = crowd.p.particles.length;
            advance(crowd.c, 1);
            maxSpawns = Math.max(maxSpawns, crowd.p.particles.length - n);
            maxRays = Math.max(maxRays, crowd.vf.thermal.viewer("p1").rays);
        }
        const cands = crowd.vf.thermal.viewer("p1").cands;
        assert.equal(cands.length, CANDIDATE_MAX);
        assert.equal(cands[0].id, "dragon");
        assert.equal(cands.filter((x) => x.id === "dragon").length, 1);
        assert.ok(maxSpawns > 4 && maxSpawns <= VIEWER_BUDGET && maxRays > 4 && maxRays <= RAY_BUDGET, `${maxSpawns} spawns, ${maxRays} rays`);
        assert.deepEqual(crowd.c.errors, []);
    } finally {
        crowd.rec.restore();
    }
});

test("thermal v0.2: an ender dragon 24 blocks out beside the view axis — its centre off the picture (inside the candidates' wider cone), a part of its body in it — is marked IN the picture at the part nearest the axis (before: one blob at its centre, wholly off the picture); the engine passes the picture's own cone to the emission", () => {
    const DRAGON = "minecraft:ender_dragon";
    // the eye (70.5, -58.38, 10.5) looks south; the dragon's feet 20 east and 14 south: its box x 84…97, z 18…31, its
    // centre 24 blocks out (one aim, not the four near points), 55° off the axis — inside the candidates' cone (57°),
    // outside the picture's own (44° to its corners); its nearest corner (84, ·, 31) 33°
    const t = thermalScene([fakeMob("dragon", DRAGON, { x: 90.5, y: -58, z: 24.5 }, { x: 6.5, y: 2, z: 6.5 })], wallWorld([]));
    const { p, c, vf } = t;
    const eye = p.getHeadLocation();
    const tv = Math.tan(Math.PI / 6);
    const inPicture = (q) => q.z - eye.z > 0 && Math.abs(q.x - eye.x) <= (4 / 3) * tv * (q.z - eye.z) && Math.abs(q.y - eye.y) <= tv * (q.z - eye.z);
    try {
        assert.ok(Math.hypot(20, 0.38, 14) > 16 && !inPicture({ x: 90.5, y: -58, z: 24.5 }) && inPicture({ x: 84.01, y: eye.y, z: 30.99 }), "the scene");
        assert.ok(Math.atan2(20, 14) < coneHalfAngle(60) && Math.atan2(20, 14) > Math.atan(Math.hypot(1, 4 / 3) * tv), "between the two cones");
        advance(c, 12);
        assert.deepEqual(vf.thermal.viewer("p1").cands.map((x) => x.id), ["dragon"]);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 3, `${heat.length} markers`);
        for (const h of heat) {
            assert.ok(inPicture(h.loc), `in the picture: ${JSON.stringify(h.loc)}`);
            // drawn at PROJECT_MAX on the line of sight of the box's corner nearest the axis (84, eye height, 31)
            const d = Math.hypot(h.loc.x - eye.x, h.loc.y - eye.y, h.loc.z - eye.z);
            assert.ok(Math.abs(d - PROJECT_MAX) < 1e-6 && Math.abs(Math.atan2(h.loc.x - eye.x, h.loc.z - eye.z) - Math.atan2(84 - eye.x, 31 - eye.z)) < 0.01, JSON.stringify(h.loc));
            assert.ok(Math.abs(h.m.size - Math.max(MIN_ANGLE, SIZE_MAX / Math.hypot(84 - eye.x, 0, 31 - eye.z)) * PROJECT_MAX) < 0.01, `a near point's size: ${h.m.size}`);
        }
        assert.equal(vf.thermal.stats.clear, heat.length);
        assert.deepEqual(c.errors, []);
    } finally {
        t.rec.restore();
    }
});

/**
 * Is q a small hot block's marker for `cell` (core hotPoint): on a line of sight from the eye into the cell, HOT_LIFT
 * before the ray enters it?
 */
function onLineBefore(eye, q, cell) {
    const u = normalize({ x: q.x - eye.x, y: q.y - eye.y, z: q.z - eye.z });
    const e = rayBox(eye, u, cell, { x: cell.x + 1, y: cell.y + 1, z: cell.z + 1 });
    return !!e && Math.abs(e.t - Math.hypot(q.x - eye.x, q.y - eye.y, q.z - eye.z) - HOT_LIFT) < 1e-9;
}
/**
 * A fake getBlockFromRay over a few cells that answers like BDS 1.26.70.3 (F49, integration walk): faceLocation is the
 * FRACTIONAL part of the hit point for solid blocks — so on East, Up and South faces the coordinate along the normal
 * reads 0 instead of 1 — and (0,0,0) for liquids.
 * @param {{ cell: {x: number, y: number, z: number}, typeId: string, liquid?: boolean }[]} cells
 */
function f49World(cells) {
    return (o, d) => {
        let best = null;
        for (const c of cells) {
            const h = rayBox(o, normalize(d), c.cell, { x: c.cell.x + 1, y: c.cell.y + 1, z: c.cell.z + 1 });
            if (h && (!best || h.t < best.h.t)) best = { c, h };
        }
        if (!best) return undefined;
        const { c, h } = best;
        const hit = along(o, normalize(d), h.t);
        const frac = (v) => v - Math.floor(v);
        const faceLocation = c.liquid ? { x: 0, y: 0, z: 0 } : { x: frac(hit.x), y: frac(hit.y), z: frac(hit.z) };
        const axis = { East: "x", West: "x", Up: "y", Down: "y", South: "z", North: "z" }[h.face];
        if (!c.liquid) faceLocation[axis] = 0; // on a face plane the fractional part is 0 (East / Up / South: should be 1)
        return { block: { location: { ...c.cell }, typeId: c.typeId }, face: h.face, faceLocation };
    };
}

test("thermal hot blocks (F49; the v0.2 walk: discs half sunk): the marker sits over the struck face's centre, lifted HOT_LIFT (more than its disc's radius) on the side the viewer sees, never buried — a lava pool and a magma floor in the ground (Up face) and a magma block standing on it", () => {
    const { p, c, vf, rec } = setup();
    try {
        // the eye at (70.5, -58.38, 10.5) looks south and down at a grass floor (y -61) with the hot cells in it
        const eye = p.getHeadLocation();
        const lava = { x: 70, y: -61, z: 13 }, floor = { x: 72, y: -61, z: 14 }, block = { x: 68, y: -60, z: 13 };
        const key = (b) => `${b.x},${b.y},${b.z}`;
        const hotCells = new Map([[key(lava), "minecraft:lava"], [key(floor), "minecraft:magma"], [key(block), "minecraft:magma"]]);
        const cells = [];
        for (let x = 64; x <= 80; x++) for (let z = 8; z <= 24; z++) {
            const g = { x, y: -61, z };
            cells.push({ cell: g, typeId: hotCells.get(key(g)) ?? "minecraft:grass_block", liquid: key(g) === key(lava) });
        }
        // the standing block's north side is covered by stone: the viewer sees its East and Up faces (both read 0, F49)
        cells.push({ cell: block, typeId: "minecraft:magma" }, { cell: { x: block.x, y: block.y, z: block.z - 1 }, typeId: "minecraft:stone" });
        const solid = new Set(cells.map((x) => key(x.cell)));
        p.dimension.getBlockFromRay = f49World(cells);
        p.viewDir = normalize({ x: 0, y: -1.62, z: 3 });
        p.rotation = { x: 28.4, y: 0 };
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        advance(c, 40); // two hot-grid cycles (4 ticks of rays each second) and their emissions
        const hot = p.particles.filter((x) => x.id === PARTICLE_ID && x.m.size === HOT_SIZE).map((x) => x.loc);
        const boxDist = (q, b) => Math.hypot(
            Math.max(0, b.x - q.x, q.x - (b.x + 1)), Math.max(0, b.y - q.y, q.y - (b.y + 1)), Math.max(0, b.z - q.z, q.z - (b.z + 1)));
        /** Does the open segment a → q pass through the cell's interior? */
        const crosses = (a, q, b) => {
            let t0 = 0, t1 = 1;
            for (const k of ["x", "y", "z"]) {
                const d = q[k] - a[k], lo = b[k] + 1e-6, hi = b[k] + 1 - 1e-6;
                if (Math.abs(d) < 1e-12) { if (a[k] <= lo || a[k] >= hi) return false; continue; }
                let ta = (lo - a[k]) / d, tb = (hi - a[k]) / d;
                if (ta > tb) [ta, tb] = [tb, ta];
                t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
                if (t0 >= t1) return false;
            }
            return true;
        };
        const cellOf = (q) => key({ x: Math.floor(q.x), y: Math.floor(q.y), z: Math.floor(q.z) });
        for (const [name, b, extra] of [
            ["lava in the ground (faceLocation 0,0,0)", lava, (q, cell) => q.y > cell.y + 1],
            ["magma in the ground (the Up face read as 0)", floor, (q, cell) => q.y > cell.y + 1],
            ["a magma block on the ground (its East / Up faces read as 0)", block, (q, cell) => q.x > cell.x + 1 || q.y > cell.y + 1],
        ]) {
            const ms = hot.filter((q) => boxDist(q, b) <= HOT_LIFT + 0.01);
            assert.ok(ms.length >= 1, `${name}: a marker (${hot.length} hot markers in all: ${JSON.stringify(hot.slice(0, 4))})`);
            for (const q of ms) {
                const where = `${JSON.stringify(q)}, eye ${JSON.stringify(eye)}`;
                assert.ok(Math.abs(boxDist(q, b) - HOT_LIFT) < 1e-9 && HOT_LIFT > HOT_SIZE, `${name}: HOT_LIFT off its face, the whole disc outside the block (${where})`);
                assert.ok(!solid.has(cellOf(q)), `${name}: not buried in this or a neighbouring block (${where})`);
                assert.ok(!crosses(eye, q, b), `${name}: on the viewer's side of the block (${where})`);
                assert.ok(extra(q, b), `${name}: in front of a face the viewer sees (${where})`);
            }
        }
        assert.deepEqual(c.errors, []);
        assert.equal(vf.thermal.stats.rayThrows, 0);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 fire (the walk: fire never glowed — no ray strikes it): the hot grid reads the cell in front of each struck face, and fire burning there gets a marker on the grid ray's line of sight, HOT_LIFT in front of the fire's cell (the review: a small hot block); nothing for an empty cell", () => {
    for (const fire of ["minecraft:fire", "minecraft:soul_fire", null]) {
        const { p, c, vf, rec } = setup();
        try {
            // the eye (70.5, -58.38, 10.5) looks south and down at a grass floor (y -61); netherrack at (70, -61, 14) with fire on it
            const rack = { x: 70, y: -61, z: 14 }, flame = { x: 70, y: -60, z: 14 };
            const cells = [];
            for (let x = 60; x <= 82; x++) for (let z = 8; z <= 40; z++) cells.push({ cell: { x, y: -61, z }, typeId: x === rack.x && z === rack.z ? "minecraft:netherrack" : "minecraft:grass_block" });
            p.dimension.getBlockFromRay = f49World(cells); // like BDS: the ray goes through the fire to the block under it
            const reads = [];
            p.dimension.getBlock = (l) => {
                reads.push(l);
                return { typeId: fire && l.x === flame.x && l.y === flame.y && l.z === flame.z ? fire : "minecraft:air", isWaterlogged: false };
            };
            p.viewDir = normalize({ x: 0, y: -1.62, z: 3 });
            p.rotation = { x: 28.4, y: 0 };
            p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
            vf.raise(p, {});
            advance(c, 100); // five grid cycles
            const hot = p.particles.filter((x) => x.id === PARTICLE_ID && x.m.size === HOT_SIZE).map((x) => x.loc);
            const atFlame = hot.filter((q) => onLineBefore(p.getHeadLocation(), q, flame));
            if (fire) {
                assert.ok(atFlame.length >= 2 && atFlame.length === hot.length, `${fire}: markers on a line of sight to the fire cell, HOT_LIFT in front of it (${hot.length} hot markers: ${JSON.stringify(hot.slice(0, 3))})`);
                assert.ok(vf.thermal.stats.fire > 0);
                const v = vf.thermal.viewer("p1");
                assert.ok(v.hot.some((h) => h.key === "70,-60,14" && h.typeId === fire), JSON.stringify(v.hot));
            } else {
                assert.equal(hot.length, 0, "no fire, no hot block: nothing");
                assert.equal(vf.thermal.stats.fire, 0);
            }
            assert.ok(reads.length > 0, "the cells in front of the struck faces are read");
            assert.deepEqual(c.errors, []);
        } finally {
            rec.restore();
        }
    }
});

test("thermal v0.2 a wall exactly 3 thick at an angle (the review): the occlusion ray names the struck face's normal, so a cow's second point meets the wall's back face on its own line (core farOn) — both points of a cow 31° to the side show through 3 thick in every emission, none through 4", () => {
    // on the ground, and up on a ledge (its back 2.7 above the eye: the lead — the upper point — is the steeper line, so
    // the first aim's far distance would put the lower point's span over 3)
    for (const [thick, shown, cy] of [[3, true, -59.35], [4, false, -59.35], [3, true, -56.35], [4, false, -56.35]]) {
        // the eye (70.5, -58.38, 10.5) looks south; a stone wall z 15 … 14 + thick, x 56 … 86, y -61 … -53; an adult cow
        // 6 east and 10 south of the eye behind it
        const cells = [];
        for (let x = 56; x <= 86; x++) for (let y = -61; y <= -53; y++) for (let z = 15; z < 15 + thick; z++) cells.push({ cell: { x, y, z } });
        const cow = fakeMob("cow1", "minecraft:cow", { x: 76.5, y: cy, z: 20.5 }, { x: 0.45, y: 0.65, z: 0.45 });
        const { c, vf, rec } = thermalScene([cow], wallWorld(cells));
        try {
            const per = [];
            for (let k = 0; k < 12; k++) {
                advance(c, 1);
                const v = vf.thermal.viewer("p1");
                if (v.lastStats && c.tick % 3 === 0) per.push(v.last.filter((sp) => sp.id === "cow1"));
            }
            const v = vf.thermal.viewer("p1");
            assert.ok(per.length >= 3, `${per.length} emissions`);
            if (shown) {
                for (const sps of per) {
                    assert.equal(sps.length, 2, `${thick} thick, cow at y ${cy}: both points in every emission (${JSON.stringify(v.lastStats)})`);
                    for (const sp of sps) assert.ok(sp.z < 15 && sp.z > 10.5 && sp.rgb[0] === OCC_DIM, JSON.stringify(sp));
                }
                assert.ok(vf.thermal.stats.cachedSpans > 0, "the second point used the cached far face");
            } else {
                assert.ok(per.every((sps) => sps.length === 0), `${thick} thick: hidden`);
            }
            assert.deepEqual(c.errors, []);
        } finally {
            rec.restore();
        }
    }
});

test("thermal v0.2 fire beside a wall (the review): fire burning in front of a log wall's side — the grid ray passes the fire and strikes the wall's North face; the cell in front of THAT face is the fire's", () => {
    const { p, c, vf, rec } = setup();
    try {
        // the eye (70.5, -58.38, 10.5) looks south; a log wall z 16 (x 64 … 77, y -61 … -56) over a grass floor y -61;
        // fire at (70, -59, 15), in the air in front of the wall (fire burns beside a flammable block)
        const flame = { x: 70, y: -59, z: 15 };
        const cells = [];
        for (let x = 60; x <= 82; x++) for (let z = 8; z <= 15; z++) cells.push({ cell: { x, y: -61, z }, typeId: "minecraft:grass_block" });
        for (let x = 64; x <= 77; x++) for (let y = -61; y <= -56; y++) cells.push({ cell: { x, y, z: 16 }, typeId: "minecraft:oak_log" });
        p.dimension.getBlockFromRay = f49World(cells);
        p.dimension.getBlock = (l) => ({ typeId: l.x === flame.x && l.y === flame.y && l.z === flame.z ? "minecraft:fire" : "minecraft:air", isWaterlogged: false });
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        advance(c, 100); // five grid cycles: the jittered grid strikes the wall behind the fire
        const hot = p.particles.filter((x) => x.id === PARTICLE_ID && x.m.size === HOT_SIZE).map((x) => x.loc);
        assert.ok(hot.length >= 2 && hot.every((q) => onLineBefore(p.getHeadLocation(), q, flame)), `markers in front of the fire (${hot.length}: ${JSON.stringify(hot.slice(0, 3))}; ${JSON.stringify(vf.thermal.stats)})`);
        assert.ok(vf.thermal.viewer("p1").hot.some((h) => h.key === "70,-59,15"));
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 the water probe (the review): a waterlogged block counts as water (kelp, seagrass, a waterlogged slab), a block not loaded does not; every read is counted (stats.waterReads)", () => {
    // the viewer on a tower (eye y -48.38) looks south at a cow 3 blocks under a column of waterlogged cells (y -57 … -55)
    // over air: through 3 blocks of "water" at a steep angle — shown dimmed in front of the column's top (y > -54)
    const { p, c, vf, rec } = setup({ location: { x: 70.5, y: -50, z: 10.5 } });
    try {
        const logged = (l) => l.x >= 64 && l.x <= 77 && l.z >= 12 && l.z <= 20 && l.y >= -57 && l.y <= -55;
        p.dimension.getBlock = (l) => (logged(l) ? { typeId: "minecraft:seagrass", isLiquid: false, isWaterlogged: true } : l.y >= -54 ? undefined : { typeId: "minecraft:air", isLiquid: false, isWaterlogged: false });
        p.dimension.getBlockFromRay = wallWorld([]);
        const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -56.35, z: 14.5 }, { x: 0.45, y: 0.65, z: 0.45 }, { isInWater: true });
        p.dimension.getEntities = (o) => queryEntities([cow], o);
        p.viewDir = normalize({ x: 0, y: -1, z: 0.6 });
        p.rotation = { x: 59, y: 0 };
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        advance(c, 9);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        assert.ok(heat.length >= 2, `shown (${JSON.stringify(vf.thermal.stats)})`);
        for (const h of heat) assert.ok(h.m.rgb[0] === OCC_DIM && h.loc.y > -54, `dimmed, in front of the waterlogged column's top: ${JSON.stringify(h)}`);
        assert.ok(vf.thermal.stats.water > 0 && vf.thermal.stats.waterReads > 0, JSON.stringify(vf.thermal.stats));
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 hot blocks kept between grid cycles only while in the picture (the review): a lava pool found, then the viewer turns away — the next cycle drops it (no markers spent out of view)", () => {
    const { p, c, vf, rec } = setup();
    try {
        const pool = new Set(["70,14", "71,14"]);
        const cells = [];
        for (let x = 50; x <= 92; x++) for (let z = 11; z <= 40; z++) cells.push({ cell: { x, y: -61, z }, typeId: pool.has(`${x},${z}`) ? "minecraft:lava" : "minecraft:grass_block", liquid: pool.has(`${x},${z}`) });
        p.dimension.getBlockFromRay = f49World(cells);
        p.dimension.getBlock = (l) => ({ typeId: l.y === -61 && pool.has(`${l.x},${l.z}`) ? "minecraft:lava" : l.y === -61 ? "minecraft:grass_block" : "minecraft:air", isWaterlogged: false });
        p.viewDir = normalize({ x: 0, y: -1.62, z: 3.5 });
        p.rotation = { x: 25, y: 0 };
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        const v = vf.thermal.viewer("p1");
        advance(c, 20);
        assert.ok(v.hot.some((h) => h.typeId === "minecraft:lava"), `found: ${JSON.stringify(v.hot)}`);
        // turn north (away from the pool): the grid now strikes nothing hot, and the kept pool is out of the picture
        p.viewDir = normalize({ x: 0, y: -1.62, z: -3.5 });
        p.rotation = { x: 25, y: 180 };
        advance(c, 20);
        assert.deepEqual(v.hot, [], "dropped at the next cycle");
        const n = p.particles.length;
        advance(c, 12);
        assert.equal(p.particles.slice(n).filter((x) => x.id === PARTICLE_ID && x.m.size === HOT_SIZE).length, 0, "no hot markers out of view");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 hot-grid jitter (the walk: 2×2 lava 8–9 blocks out under a shallow look never glowed): a level look over a flat floor — the fixed 16×12 grid strikes the floor 6.7 and 11.2 blocks out, never the pool 8.5–10.5 out; the jittered grid finds it within four seconds and keeps it shown while the cycles in between miss it; a pool that is gone drops at the next cycle", () => {
    const { p, c, vf, rec } = setup();
    try {
        const pool = new Set(["70,19", "71,19", "70,20", "71,20"]);
        const cells = [];
        for (let x = 50; x <= 92; x++) for (let z = 11; z <= 60; z++) cells.push({ cell: { x, y: -61, z }, typeId: pool.has(`${x},${z}`) ? "minecraft:lava" : "minecraft:grass_block", liquid: pool.has(`${x},${z}`) });
        let lava = true;
        const world = f49World(cells);
        p.dimension.getBlockFromRay = (o, d, opts) => {
            const h = world(o, d, opts);
            if (h && !lava && h.block.typeId === "minecraft:lava") return { ...h, block: { ...h.block, typeId: "minecraft:grass_block" } };
            return h;
        };
        p.dimension.getBlock = (l) => ({ typeId: lava && l.y === -61 && pool.has(`${l.x},${l.z}`) ? "minecraft:lava" : l.y === -61 ? "minecraft:grass_block" : "minecraft:air", isWaterlogged: false });
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        const v = vf.thermal.viewer("p1");
        const shownAt = [];
        for (let k = 0; k < 6; k++) {
            advance(c, 20);
            shownAt.push(v.hot.filter((h) => pool.has(h.key.split(",").filter((_, i) => i !== 1).join(","))).length);
        }
        const first = shownAt.findIndex((n) => n > 0);
        assert.ok(first >= 0 && first < 4, `found within four cycles: ${shownAt}`);
        assert.ok(shownAt.slice(first).every((n) => n > 0), `kept shown: ${shownAt}`);
        const markers = p.particles.filter((x) => x.id === PARTICLE_ID && x.m.size === HOT_SIZE).map((x) => x.loc);
        assert.ok(markers.length > 0 && markers.every((q) => Math.abs(q.y - (-60 + HOT_LIFT)) < 1e-9), `over the lava's top face, HOT_LIFT up: ${JSON.stringify(markers.slice(0, 2))}`);
        // the lava is gone: the next cycle's check (the block read again) drops it
        lava = false;
        advance(c, 20);
        assert.equal(v.hot.length, 0, JSON.stringify(v.hot));
        assert.equal(vf.thermal.stats.rayThrows, 0);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 water (the walk: the line of sight passes through water on BDS 1.26.70.3 — a cow under 4.6 blocks of water glowed): a mob in water (isInWater) is seen through a little water, dimmed at the surface, and hidden by deep water; the water is read with getBlock (a liquid or a waterlogged block), the line-of-sight ray is unchanged", () => {
    // the viewer on a tower: its eye (70.5, -48.38, 10.5) looks south; a tank of water x 64…77, z 14…22, y -61…-56 (its
    // surface at y -55); three cows 8 blocks out with their backs 1, 2.5 and 4.5 blocks under the surface
    const { p, c, vf, rec } = setup({ location: { x: 70.5, y: -50, z: 10.5 } });
    try {
        const inTank = (l) => l.x >= 64 && l.x <= 77 && l.z >= 14 && l.z <= 22 && l.y >= -61 && l.y <= -56;
        let reads = 0;
        p.dimension.getBlock = (l) => {
            reads++;
            return inTank(l) ? { typeId: "minecraft:water", isLiquid: true, isWaterlogged: false } : { typeId: "minecraft:air", isLiquid: false, isWaterlogged: false };
        };
        const world = wallWorld([]); // the ray passes the water (BDS 1.26.70.3, liquids yes / passable no)
        p.dimension.getBlockFromRay = world;
        const cow = (id, x, top, inWater = true) => fakeMob(id, "minecraft:cow", { x, y: top - 0.65, z: 18.5 }, { x: 0.45, y: 0.65, z: 0.45 }, { isInWater: inWater });
        const cows = [cow("d1", 67.5, -56), cow("d25", 70.5, -57.5), cow("d45", 73.5, -59.5)];
        p.dimension.getEntities = (o) => queryEntities(cows, o);
        p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode: "thermal", zoom: 1, film: null }));
        vf.raise(p, {});
        advance(c, 15);
        const heat = p.particles.filter((x) => x.id === PARTICLE_ID);
        const near = (x) => heat.filter((h) => {
            const eye = p.getHeadLocation();
            const k = (18.5 - eye.z) / (h.loc.z - eye.z);
            return Math.abs(eye.x + (h.loc.x - eye.x) * k - x) < 0.6;
        });
        assert.ok(near(67.5).length >= 2 && near(70.5).length >= 2, `1 and 2.5 blocks under: shown (${JSON.stringify(vf.thermal.stats)})`);
        for (const h of [...near(67.5), ...near(70.5)]) {
            assert.deepEqual(h.m.rgb, [OCC_DIM, 0.45 * OCC_DIM, 0.05 * OCC_DIM], "dimmed");
            assert.ok(h.loc.y > -55, `in front of the water's surface: y ${h.loc.y}`);
        }
        assert.equal(near(73.5).length, 0, "4.5 blocks under: hidden");
        assert.ok(vf.thermal.stats.water > 0 && reads > 0);
        const occ = world.calls.filter((o) => o?.includePassableBlocks === false);
        assert.ok(occ.length > 0 && occ.every((o) => o.includeLiquidBlocks === true), "the line-of-sight ray as before (the hot grid's rays are the ones with passable blocks)");
        assert.deepEqual(c.errors, []);
        // the same cows read as not in water: the water is not seen (the walk's bug) — every one bright
        for (const m of cows) m.isInWater = false;
        const n = p.particles.length;
        advance(c, 12);
        const later = p.particles.slice(n).filter((x) => x.id === PARTICLE_ID);
        assert.ok(later.length >= 6 && later.every((h) => h.m.rgb[0] === 1), "isInWater false: no water walk");
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 the herd (the walk's skeptic: 24 cows 6–14 blocks ahead used up the 40 rays every emission; 4 cows ~25 blocks out in clear sight above them never got a marker): all 28 are candidates and every one gets a marker in the first emissions; the served map keeps only the candidates", () => {
    const herd = [];
    for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) herd.push(fakeMob(`h${r}${i}`, "minecraft:cow", { x: 65.5 + 2 * i, y: -59.35, z: 16.5 + 2.5 * r }, { x: 0.45, y: 0.65, z: 0.45 }));
    const far = Array.from({ length: 4 }, (_, i) => fakeMob(`f${i}`, "minecraft:cow", { x: 66 + 3 * i, y: -56.35, z: 35.5 }, { x: 0.45, y: 0.65, z: 0.45 }));
    const { p, c, vf, rec } = thermalScene([...herd, ...far], wallWorld([]));
    try {
        const seen = new Set();
        let maxRays = 0;
        for (let k = 0; k < 7; k++) {
            advance(c, 1);
            const v = vf.thermal.viewer("p1");
            for (const sp of v.last) if (sp.id) seen.add(sp.id);
            maxRays = Math.max(maxRays, v.rays);
        }
        const v = vf.thermal.viewer("p1");
        assert.equal(v.cands.length, 28, "all 28 in view are candidates (≤ 40)");
        assert.equal(seen.size, 28, `every cow marked: ${[...far.map((f) => f.id)].filter((id) => !seen.has(id))} missing`);
        for (const f of far) assert.ok(seen.has(f.id), f.id);
        assert.ok(maxRays <= RAY_BUDGET && v.last.length <= VIEWER_BUDGET);
        assert.equal(v.served.size, 28);
        c.entities = herd; // the far four walk away: the next refresh drops them from the served map
        advance(c, 10);
        assert.equal(v.served.size, 24);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("thermal v0.2 a walking mob's markers follow it (the E2E flake was markers in front of a magma block the cow walked behind, not a lag): every emission reads a fresh box — each marker sits on the side of the box at its own tick", () => {
    const { p, c, rec } = thermalScene([], wallWorld([]));
    try {
        const t0 = c.tick;
        const cow = fakeMob("cow1", "minecraft:cow", { x: 70.5, y: -59.35, z: 15.5 }, { x: 0.45, y: 0.65, z: 0.45 });
        const at = () => ({ center: { x: 70.5 + 0.05 * (c.tick - t0), y: -59.35, z: 15.5 + 0.12 * (c.tick - t0) }, extent: { x: 0.45, y: 0.65, z: 0.45 } });
        cow.getAABB = at;
        Object.defineProperty(cow, "location", { get: () => ({ x: at().center.x, y: -60, z: at().center.z }) });
        c.entities = [cow];
        const marks = [];
        const orig = p.spawnParticle;
        p.spawnParticle = (pid, loc, m) => { marks.push({ loc, box: at(), tick: c.tick }); return orig(pid, loc, m); };
        advance(c, 40); // the cow walks 4.8 blocks south and 2 east
        assert.ok(marks.length >= 20, `${marks.length}`);
        const boxDist = (q, b) => Math.hypot(Math.max(0, Math.abs(q.x - b.center.x) - b.extent.x), Math.max(0, Math.abs(q.y - b.center.y) - b.extent.y), Math.max(0, Math.abs(q.z - b.center.z) - b.extent.z));
        const bad = marks.filter((r) => !(boxDist(r.loc, r.box) > 0 && boxDist(r.loc, r.box) <= SURFACE_GAP + 1e-9));
        assert.deepEqual(bad, [], "on the box of the emission's tick");
        assert.ok(new Set(marks.map((r) => r.tick)).size >= 10, "over many emissions");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the exception net: a throw in one raised player's tick lowers that camera and is logged; the other player goes on", () => {
    const p1 = fakePlayer("p1"), p2 = fakePlayer("p2");
    const { c, ctx } = fakeCtx([p1, p2]);
    const rec = recordEngine();
    try {
        const vf = createViewfinder(ctx, fakePlatform());
        vf.install();
        advance(c, 10);
        vf.raise(p1, {});
        vf.raise(p2, {});
        let boom = true;
        const loc = p1.location;
        Object.defineProperty(p1, "location", { get: () => { if (boom) throw new Error("boom"); return loc; }, configurable: true });
        advance(c, 1);
        boom = false;
        assert.ok(!isRaised(c.sessions.get("p1").vf), "p1 lowered by the net");
        assert.ok(isRaised(c.sessions.get("p2").vf), "p2 still raised");
        assert.ok(c.errors.some(([w]) => w === "viewfinder tick"));
    } finally {
        rec.restore();
    }
});

/** One actionbar line: a single translate, never two lines joined (core text.js lines() puts "§r\n" between them). */
const oneLine = (m) => !JSON.stringify(m).includes("\\n");
const isHint = (m) => hasKey(m, "filmcam.msg.hint.touch") || hasKey(m, "filmcam.msg.hint.controller") || hasKey(m, "filmcam.msg.hint.keyboard");
const isStatus = (m) => /"translate":"filmcam\.(msg\.vf\.status|msg\.vf\.status_nofilm|vf\.status_ready)"/.test(JSON.stringify(m));

test("the actionbar shows ONE line while raised (retail touch: a second line sat under the Aim / Shoot button): the hint after a raise or an input-mode change, the status at once on the first zoom / mode / film change and when the hint expires", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        const first = c.status.at(-1).content;
        assert.ok(isHint(first) && !isStatus(first) && oneLine(first), `the raise: the hint alone (${JSON.stringify(first)})`);
        advance(c, HINT_TICKS - 1);
        assert.ok(isHint(c.status.at(-1).content), "still the hint one tick before it expires");
        advance(c, 1);
        const expired = c.status.at(-1).content;
        assert.ok(isStatus(expired) && !isHint(expired) && oneLine(expired), `expired: the status alone (${JSON.stringify(expired)})`);
        c.mode.set("p1", "Gamepad");
        emit(c, "after.playerInputModeChange", { player: p, newInputModeUsed: "Gamepad" });
        const pad = c.status.at(-1).content;
        assert.ok(hasKey(pad, "filmcam.msg.hint.controller") && hasKey(pad, SNEAK_KEY) && !isStatus(pad) && oneLine(pad), "an input-mode change: the new device's hint alone (the controller hint still names Sneak)");
        // the first zoom step during the hint: the status at once, and the hint never comes back by itself
        advance(c, 20);
        c.input.set("p1", { x: 0, y: 0.8 });
        advance(c, 2);
        c.input.set("p1", { x: 0, y: 0 });
        const zoomed = c.status.at(-1).content;
        assert.equal(session(c, p).vf.zoom, 1.5);
        assert.ok(isStatus(zoomed) && !isHint(zoomed) && oneLine(zoomed), `a zoom step replaces the hint at once (${JSON.stringify(zoomed)})`);
        const n = c.status.length;
        advance(c, HINT_TICKS);
        assert.ok(c.status.slice(n).every((x) => !isHint(x.content)), "no hint after the zoom, not even at the old expiry");
        // a mode step and a film change during a hint: the status at once
        c.mode.set("p1", "KeyboardAndMouse");
        emit(c, "after.playerInputModeChange", { player: p });
        assert.ok(hasKey(c.status.at(-1).content, "filmcam.msg.hint.keyboard") && oneLine(c.status.at(-1).content));
        c.input.set("p1", { x: -0.8, y: 0 });
        advance(c, 1);
        c.input.set("p1", { x: 0, y: 0 });
        assert.ok(isStatus(c.status.at(-1).content) && hasKey(c.status.at(-1).content, "filmcam.mode.night"), "a mode step: the status");
        emit(c, "after.playerInputModeChange", { player: p });
        assert.ok(isHint(c.status.at(-1).content));
        vf.refreshStatus(p); // B after a film load, commit, rewind or eject
        assert.ok(isStatus(c.status.at(-1).content) && !isHint(c.status.at(-1).content), "a film change: the status");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the control hints fit the iPad's actionbar (re-walk, a 4:3 screen: ≤ 48 characters in Russian and English with the game's Jump / Sneak words): the joystick or stick and the way down — the Aim / Shoot button labels itself, the handbook has the full controls", () => {
    const { p, c, vf, rec } = setup();
    try {
        for (const [mode, key] of [["Touch", "filmcam.msg.hint.touch"], ["KeyboardAndMouse", "filmcam.msg.hint.keyboard"], ["Gamepad", "filmcam.msg.hint.controller"]]) {
            c.mode.set("p1", mode);
            const hint = vf.hintFor(p);
            assert.ok(hasKey(hint, key), `${mode}: ${JSON.stringify(hint)}`);
            for (const code of ["ru_RU", "en_US"]) {
                assert.ok(lineWidth(hint, code) <= ACTIONBAR_MAX, `${mode} ${code}: "${renderLine(hint, code)}" is ${lineWidth(hint, code)} characters`);
            }
        }
        c.mode.set("p1", "Touch");
        assert.equal(renderLine(vf.hintFor(p), "ru_RU"), "Джойстик: зум, режим ∙ Прыжок: опустить");
        assert.equal(renderLine(vf.hintFor(p), "en_US"), "Joystick: zoom, mode ∙ Jump: lower");
    } finally {
        rec.restore();
    }
});

test("every actionbar line the viewfinder itself shows fits the iPad's 48 characters in Russian and English: the status at its widest in each mode (a full film, 'Film: ready', 'No film'), the refusals, the 'Camera lowered' lines", () => {
    const { p, c, vf, rec } = setup();
    try {
        /** @type {[string, any][]} */
        const shown = [];
        // the status as the engine builds it: every mode at 1.5× (the longest zoom text) with a full film, a roll to load, no film
        for (const mode of ["plain", "night", "thermal"]) {
            for (const [what, film, inv] of [["12/12", { roll: "r0ll0001", n: 12, cap: 12, by: "p1", byId: "p1", m: "" }, []], ["ready", null, ["filmcam:film"]], ["no film", null, []]]) {
                p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode, zoom: 1.5, film }));
                p.inv = inv;
                vf.raise(p, {});
                const s = session(c, p);
                assert.ok(isRaised(s.vf) && s.vf.mode === mode && s.vf.zoom === 1.5, `${mode} ${what}: raised with the stored mode and zoom`);
                shown.push([`status ${mode} ${what}`, vf.statusContent(p, s)]);
                vf.release(p);
                advance(c, 12);
            }
        }
        assert.ok(hasKey(shown[0][1], "filmcam.msg.vf.status") && hasKey(shown[1][1], "filmcam.vf.status_ready") && hasKey(shown[2][1], "filmcam.msg.vf.status_nofilm"));
        for (const r of ["still", "air", "water", "ride", "locked"]) shown.push([`refusal ${r}`, { translate: `filmcam.msg.refuse.${r}` }]);
        for (const k of ["filmcam.msg.lowered.hurt", "filmcam.msg.lowered.moved"]) shown.push([k, { translate: k }]);
        for (const [what, line] of shown) {
            for (const code of ["ru_RU", "en_US"]) {
                assert.ok(lineWidth(line, code) > 5 && lineWidth(line, code) <= ACTIONBAR_MAX, `${what} ${code}: "${renderLine(line, code)}" is ${lineWidth(line, code)} characters`);
            }
        }
        assert.equal(renderLine(shown[0][1], "ru_RU"), "Обычный вид ∙ 1.5× ∙ Плёнка:\u00a012/12");
        assert.equal(renderLine(shown[7][1], "en_US"), "Thermal view ∙ 1.5× ∙ Film: ready");
        assert.equal(renderLine(shown[8][1], "ru_RU"), "Тепловизор ∙ 1.5× ∙ Без плёнки", "the thermal viewer without film");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("leave: memory only (the marker stays for the next spawn); a session whose player is gone is dropped", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        emit(c, "before.playerLeave", { player: p });
        assert.ok(!isRaised(session(c, p).vf));
        assert.ok(p.dp.get(MARKER_KEY), "the marker waits");
        assert.equal(vf.status().raised, 0);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

/** Deliver permission-change events now, as BDS does for every lock change (ours included). */
const deliverPerm = (c, p, evs) => {
    for (const e of evs) emit(c, "after.playerInputPermissionCategoryChange", { player: p, category: e.category, enabled: e.enabled });
};
const locks3 = (p) => [p.locks[2], p.locks[6], p.locks[5]];

test("our own lock events (BDS fires them the next tick) never lower the camera or strand a lock — also late (11+ ticks), repeated or reordered; the lower re-enables all three", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        assert.equal(p.permEvents.length, 3, "three lock events pending");
        advance(c, 3);
        assert.ok(isRaised(session(c, p).vf), "delivered the next tick: still raised");
        vf.release(p);
        advance(c, 12);
        // the reviewer's case: our three events held back and delivered 11 ticks late (the old 10-tick window took them
        // for foreign, dropped Movement from the marker and left it disabled with the marker gone)
        vf.raise(p, {});
        const ours = p.permEvents.splice(0);
        advance(c, 11);
        deliverPerm(c, p, ours);
        deliverPerm(c, p, ours); // twice
        deliverPerm(c, p, [...ours].reverse()); // in another order
        assert.ok(isRaised(session(c, p).vf), "late, repeated or reordered own events: still raised");
        assert.deepEqual(locks3(p), [false, false, false]);
        assert.deepEqual(parseMarker(p.dp.get(MARKER_KEY)).locks, [2, 6, 5], "the marker still lists all three");
        emit(c, "input.button", p, "sneak", c.tick);
        assert.ok(!isRaised(session(c, p).vf));
        assert.deepEqual(locks3(p), [true, true, true], "nothing stranded");
        assert.equal(p.dp.get(MARKER_KEY), undefined);
        advance(c, 3); // the lower's unlock events arrive with no session: nothing happens
        assert.equal(vf.fix(p), "title", "/filmcam:fix has nothing left to restore");
        assert.deepEqual(locks3(p), [true, true, true]);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("a stale unlock event of the last session, delivered after a new raise (lower and raise in one tick), is ignored", () => {
    const { p, c, vf, rec } = setup();
    try {
        vf.raise(p, {});
        advance(c, 2);
        emit(c, "input.button", p, "jump", c.tick); // the lower: three unlock events pending
        vf.raise(p, {}); // raised again in the same tick: three lock events pending behind them
        assert.ok(isRaised(session(c, p).vf));
        assert.equal(p.permEvents.length, 6);
        advance(c, 1); // 'enabled' ×3 (they read disabled now: stale), then 'disabled' ×3 (ours)
        assert.ok(isRaised(session(c, p).vf), "stale unlocks never lower the new session");
        assert.deepEqual(locks3(p), [false, false, false]);
        emit(c, "input.button", p, "sneak", c.tick);
        assert.deepEqual(locks3(p), [true, true, true]);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("someone else's lock changes while raised: Movement given back or Camera changed → lowered, nothing of ours left locked, their Camera lock kept; a re-lock of one of ours is ignored (the §18 limit: undone at our lower)", () => {
    const cases = [
        ["Movement enabled by /inputpermission", (p) => { p.locks[2] = true; return { category: 2, enabled: true }; }, true],
        ["Camera disabled by /inputpermission", (p) => { p.locks[1] = false; return { category: 1, enabled: false }; }, true],
        ["Jump disabled again (indistinguishable from ours)", (p) => { p.locks[6] = false; return { category: 6, enabled: false }; }, false],
    ];
    for (const [name, change, lowers] of cases) {
        const { p, c, vf, rec } = setup();
        try {
            vf.raise(p, {});
            advance(c, 2);
            deliverPerm(c, p, [change(p)]);
            assert.equal(!isRaised(session(c, p).vf), lowers, name);
            if (!lowers) emit(c, "input.button", p, "jump", c.tick);
            assert.deepEqual(locks3(p), [true, true, true], `${name}: Movement, Jump and Sneak enabled after the lower`);
            assert.equal(p.dp.get(MARKER_KEY), undefined, `${name}: marker deleted`);
            if (name.startsWith("Camera")) assert.equal(p.locks[1], false, "their Camera lock is never undone");
            assert.deepEqual(c.errors, [], name);
        } finally {
            rec.restore();
        }
    }
});

test("night vision: a drift or held-check lower at a tick without the 20-tick poll removes ours (night and thermal) — the trace names the path", () => {
    const acts = [
        ["drift", (p, c) => { p.location = { ...p.location, x: p.location.x + 0.5 }; advance(c, 1); }, "tick:moved"],
        ["held", (p, c) => { p.hand = { typeId: "minecraft:stick", dp: new Map() }; advance(c, 5); }, "tick:slot"],
    ];
    for (const mode of ["night", "thermal"]) {
        for (const [name, act, path] of acts) {
            const { p, c, vf, rec } = setup();
            __vf.trace.length = 0;
            __vf.traceOn = true;
            try {
                p.hand.dp.set("filmcam:cam", serializeCam({ v: 1, id: "abcd1234", mode, zoom: 1, film: null }));
                vf.raise(p, {});
                const t0 = session(c, p).vf.t;
                assert.deepEqual(p.effects.get("night_vision"), { duration: NV_SIG, amplifier: 0 }, "ours added");
                advance(c, 2);
                act(p, c);
                assert.ok(!isRaised(session(c, p).vf), `${mode} ${name}: lowered`);
                const low = __vf.trace.filter((t) => t.op === "lowered");
                assert.deepEqual(low.map((t) => t.arg), [path], `${mode} ${name}: the path`);
                assert.notEqual((low[0].tick - t0) % 20, 0, "not an NV poll tick");
                assert.equal(p.effects.get("night_vision"), undefined, `${mode} ${name}: ours removed (it stayed ~600 ticks before)`);
                assert.equal(p.dp.get(MARKER_KEY), undefined);
                assert.deepEqual(c.errors, []);
            } finally {
                __vf.traceOn = false;
                __vf.trace.length = 0;
                rec.restore();
            }
        }
    }
});

test("riding is checked every tick, before the drift check: a seat that moves the player lowers as riding (no 'you moved'); the location in another dimension lowers as dimension", () => {
    const acts = [
        ["mounted (the seat moves the player)", (p) => { p.riding = true; p.location = { ...p.location, x: p.location.x + 0.4, y: p.location.y - 0.7 }; }, "exit:riding"],
        ["teleported into the Nether", (p) => { p.dimension = { ...p.dimension, id: "minecraft:nether" }; p.location = { x: 8.5, y: 128, z: 1.5 }; }, "tick:dimension"],
    ];
    for (const [name, act, path] of acts) {
        const { p, c, vf, rec } = setup();
        __vf.trace.length = 0;
        __vf.traceOn = true;
        try {
            vf.raise(p, {});
            advance(c, 2); // the session's tick 3 comes next: no held check (every 5)
            act(p);
            advance(c, 1);
            assert.ok(!isRaised(session(c, p).vf), name);
            assert.deepEqual(__vf.trace.filter((t) => t.op === "lowered").map((t) => t.arg), [path], name);
            assert.equal(c.msgs.some((m) => m.key === "filmcam.msg.lowered.moved"), false, `${name}: no 'Camera lowered: you moved'`);
            assert.deepEqual(locks3(p), [true, true, true]);
            assert.equal(p.dp.get(MARKER_KEY), undefined);
            assert.deepEqual(c.errors, []);
        } finally {
            __vf.traceOn = false;
            __vf.trace.length = 0;
            rec.restore();
        }
    }
});
