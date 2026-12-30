// engine/press_engine.js — every press of ours, routed once (spec §2 Presses, §8 opening, §10 taps, decision 16),
// driven through a fake ctx with fake events; the ENGINE handlers are replaced by recorders (and restored).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { install, ROUTES, ITEM_HINT_TICKS, ITEM_HINT_DELAY_TICKS, HINT_OPTS } from "../../src/behavior_pack/scripts/engine/press_engine.js";
import { ENGINE, PLAN, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { initialState } from "../../src/behavior_pack/scripts/core/viewfinder.js";
import { debounceInit, HINT_VFRAME_REFUSED, HINT_VFRAME_SNAPSHOT, HINT_STORE_REFUSED } from "../../src/behavior_pack/scripts/core/press.js";
import { serializeCam } from "../../src/behavior_pack/scripts/core/item_data.js";
import { createActionbar, postMessage, MESSAGE_HOLD_TICKS } from "../../src/behavior_pack/scripts/core/actionbar.js";
import { tr } from "../../src/behavior_pack/scripts/text.js";
import { checkKeyArgs, assertLangArgs } from "./lang_args.mjs";
import { ACTIONBAR_MAX, lineWidth, renderLine } from "./actionbar_width.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

setStubLogger(() => {});

/** Replace every ENGINE function the routes (and the rewind retry) call with a recorder. */
function recordEngine() {
    const calls = [];
    const saved = {};
    for (const [area, name] of [...Object.values(ROUTES), ["film", "rewindRetry"]]) {
        saved[area] ??= {};
        saved[area][name] = ENGINE[area][name];
        implement(/** @type {any} */ (area), { [name]: (player, press) => calls.push({ fn: `${area}.${name}`, player: player.id, press }) });
    }
    return { calls, restore: () => { for (const [area, fns] of Object.entries(saved)) implement(/** @type {any} */ (area), fns); } };
}

function fakeCtx() {
    const handlers = new Map(), deferred = [], msgs = [], sessions = new Map(), errors = [], timers = [];
    const c = { tick: 500, handlers, deferred, msgs, sessions, errors, timers, mode: new Map(), sneak: new Map(), slot: 0, held: new Map() };
    const ctx = {
        on: (name, fn) => { handlers.set(name, fn); return () => {}; },
        run: (fn) => deferred.push(fn),
        later: (ticks, fn) => timers.push({ at: c.tick + ticks, fn }),
        now: () => c.tick,
        session: (p) => {
            let s = sessions.get(p.id);
            if (!s) sessions.set(p.id, (s = { id: p.id, vf: initialState(), deb: debounceInit(), blockDeb: debounceInit(), ab: createActionbar(), itemHintAt: {}, once: new Set() }));
            return s;
        },
        valid: (p) => p.isValid !== false,
        input: { mode: (p) => c.mode.get(p.id) ?? "Touch", sneaking: (p) => c.sneak.get(p.id) ?? false },
        // the main hand: what c.held says (a selection sets it, like the real game)
        items: { selected: () => c.slot, mainhand: (p) => c.held.get(p.id), typeOf: (slot) => slot?.typeId },
        // like the real ctx (ctx.msg → ctx.actionbar.message): onto the player's actionbar state, then recorded
        msg: (p, key, args = [], opts = {}) => {
            checkKeyArgs(key, args, "press msg");
            postMessage(ctx.session(p).ab, tr(key, ...args), c.tick, opts.hold, opts.soft === true);
            msgs.push({ player: p.id, key, args, opts });
        },
        error: (where, err) => errors.push([where, String(err)]),
    };
    install(ctx);
    return { c, ctx };
}
const flush = (c) => { while (c.deferred.length) c.deferred.shift()(); };
/** Let n ticks pass, one at a time, running the ctx.later timers that fall due. */
function advance(c, n) {
    for (let i = 0; i < n; i++) {
        c.tick += 1;
        const due = c.timers.filter((t) => t.at <= c.tick);
        c.timers.splice(0, c.timers.length, ...c.timers.filter((t) => t.at > c.tick));
        for (const t of due) t.fn();
    }
}
const player = (id = "p1") => ({ id, name: id, isValid: true });
/** @param {string} typeId @param {Record<string, string>} [dp] */
const stack = (typeId, dp = {}) => ({ typeId, localizationKey: typeId.replace("filmcam:", "").replace(/(^|_)(\w)/g, (_, __, x) => x.toUpperCase()), getDynamicProperty: (k) => dp[k] });
/** @param {string} typeId @param {boolean} [inv] */
const block = (typeId, inv = false) => ({ typeId, location: { x: 1, y: 2, z: 3 }, dimension: { id: "minecraft:overworld" }, getComponent: (n) => (n === "minecraft:inventory" && inv ? {} : undefined) });

/** Fire a raw event; returns the event (for its cancel flag). */
function use(c, p, s) {
    const ev = { source: p, itemStack: s };
    c.handlers.get("after.itemUse")(ev);
    return ev;
}
function tap(c, p, s, b, first = false, cancel = false) {
    const ev = { player: p, itemStack: s, block: b, blockFace: "North", isFirstEvent: first, cancel };
    c.handlers.get("before.playerInteractWithBlock")(ev);
    return ev;
}
function touch(c, p, s, target = { typeId: "minecraft:cow", id: "-9" }) {
    const ev = { player: p, itemStack: s, target, cancel: false };
    c.handlers.get("before.playerInteractWithEntity")(ev);
    return ev;
}
const CAMERA = () => stack("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: null }) });
const SHOT_CAMERA = () => stack("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: "r0ll0001", n: 2, cap: 12, by: "A", byId: "1", m: "p1p1" } }) });

test("it subscribes exactly the press events and the selection hint", () => {
    const { c } = fakeCtx();
    assert.deepEqual([...c.handlers.keys()].sort(), ["after.itemUse", "after.playerHotbarSelectedSlotChange", "before.playerInteractWithBlock", "before.playerInteractWithEntity"]);
});

test("camera idle: use → raise (after the rewind retry), Sneak + use → menu; PressInfo carries what the event showed", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        c.slot = 4;
        use(c, p, CAMERA());
        assert.equal(rec.calls.length, 0, "nothing runs inside the event: it is deferred");
        flush(c);
        assert.deepEqual(rec.calls.map((x) => x.fn), ["film.rewindRetry", "viewfinder.raise"]);
        const press = rec.calls[1].press;
        assert.equal(press.action, "raise");
        assert.equal(press.kind, "camera");
        assert.equal(press.source, "use");
        assert.equal(press.itemType, "filmcam:camera");
        assert.equal(press.slot, 4);
        assert.match(press.data, /"id":"abcd1234"/);
        assert.equal(press.tick, 500);
        c.tick += 20;
        c.sneak.set(p.id, true);
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.menu");
        assert.equal(rec.calls.at(-1).press.sneaking, true);
    } finally {
        rec.restore();
    }
});

test("camera idle after a Sneak-lower (a live mark): the Sneak button HELD on a controller (ctx.input.sneakHeld) opens the menu — the PS5's hold ○ + L2 on the raised camera; released, or on touch: raise", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        ctx.session(p).vf = { s: "idle", sneakAt: 480 }; // ○ pressed on the raised camera lowered it (the mark)...
        c.sneak.set(p.id, true); // ...and is still held: crouched
        let held = true;
        /** @type {any} */ (ctx.input).sneakHeld = () => held;
        c.mode.set(p.id, "Gamepad");
        use(c, p, CAMERA()); // L2 while holding ○
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.menu", "held ○ + L2: the camera menu");
        held = false; // ○ released, the crouch kept (a toggle-crouch setting)
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise", "released: the mark raises");
        held = true;
        c.mode.set(p.id, "Touch"); // touch reports the button as a 1-tick pulse: a held reading is never trusted there
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise", "touch: the mark decides (the toggle left the player crouched)");
        delete (/** @type {any} */ (ctx.input)).sneakHeld; // a ctx without the reading (older fakes): the mark rule alone
        c.mode.set(p.id, "Gamepad");
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the debounce: a press counts after 10 quiet ticks; a hold never re-arms (core/press.js)", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const raise = () => rec.calls.filter((x) => x.fn === "viewfinder.raise").length;
        use(c, p, CAMERA()); flush(c);
        c.tick += 4; use(c, p, CAMERA()); flush(c);
        c.tick += 8; use(c, p, CAMERA()); flush(c); // 8 ticks after the last raw event: still the same hold
        assert.equal(raise(), 1);
        c.tick += 10; use(c, p, CAMERA()); flush(c);
        assert.equal(raise(), 2);
    } finally {
        rec.restore();
    }
});

test("camera raised: use = shutter; block / entity taps are cancelled and are the shutter on every input (Touch too)", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        ctx.session(p).vf = { s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) };
        use(c, p, CAMERA()); flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter");
        c.tick += 20;
        const t1 = tap(c, p, CAMERA(), block("minecraft:stone"));
        flush(c);
        assert.equal(t1.cancel, true);
        assert.equal(rec.calls.filter((x) => x.fn === "viewfinder.shutter").length, 2, "Touch: a tap on a block within reach is a close-range shot");
        c.tick += 20;
        c.mode.set(p.id, "KeyboardAndMouse");
        const t2 = tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t2.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter", "raised: even our table is a shutter tap");
        c.tick += 20;
        const e = touch(c, p, CAMERA());
        flush(c);
        assert.equal(e.cancel, true);
        assert.equal(rec.calls.at(-1).press.entity.typeId, "minecraft:cow");
    } finally {
        rec.restore();
    }
});

test("the shot gap (v0.2): after an accepted shot (session.shotAt, the capture area's stamp) the next shutter presses of that player are dropped for 12 ticks — taps cancelled, no rewind retry, no viewfinder.shutter, no message; another player and a lowered camera are not held back", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player(), other = player("p2");
        const raised = () => ({ s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) });
        ctx.session(p).vf = raised();
        ctx.session(other).vf = raised();
        const shutters = (id) => rec.calls.filter((x) => x.fn === "viewfinder.shutter" && x.player === id).length;
        // an iPad double / triple tap on a block within reach (each tap a first event: the debounce counts them all)
        tap(c, p, CAMERA(), block("minecraft:stone"), true); flush(c);
        assert.equal(shutters(p.id), 1);
        ctx.session(p).shotAt = c.tick; // the capture area took the frame
        const before = rec.calls.length;
        for (const dt of [3, 3, 5]) { // +3, +6, +11
            c.tick += dt;
            const ev = tap(c, p, CAMERA(), block("minecraft:stone"), true);
            flush(c);
            assert.equal(ev.cancel, true, "a raised tap is cancelled whatever the gap says (the door stays shut)");
        }
        const e = touch(c, p, CAMERA()); flush(c); // an entity tap in the same tick as the last block tap never counts twice
        assert.equal(e.cancel, true);
        assert.equal(rec.calls.length, before, "within the gap nothing runs: no viewfinder.shutter, no rewind retry");
        assert.equal(c.msgs.length, 0, "…and nothing is said");
        tap(c, other, CAMERA(), block("minecraft:stone"), true); flush(c);
        assert.equal(shutters(other.id), 1, "the other player's shutter is its own");
        c.tick += 1; // +12
        tap(c, p, CAMERA(), block("minecraft:stone"), true); flush(c);
        assert.equal(shutters(p.id), 2, "12 ticks after the shot the shutter takes a press again");
        // a shot that was NOT accepted ('Camera busy', 'No film': no stamp) leaves the next press alone
        c.tick += 3;
        tap(c, p, CAMERA(), block("minecraft:stone"), true); flush(c);
        assert.equal(shutters(p.id), 3, "no stamp since tick 500: only accepted shots start a gap");
        // lowered within the gap: the press raises (the gap is the shutter's alone)
        ctx.session(p).shotAt = c.tick;
        ctx.session(p).vf = initialState();
        c.tick += 2;
        tap(c, p, CAMERA(), block("minecraft:stone"), true); flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise");
    } finally {
        rec.restore();
    }
});

test("idle block taps: our table / frame (cancel + action with the block), vanilla-interactive and containers pass, plain blocks raise", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const t = tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t.cancel, true);
        const open = rec.calls.at(-1);
        assert.equal(open.fn, "darkroom.open");
        assert.deepEqual({ ...open.press.block, ref: undefined }, { typeId: "filmcam:darkroom_table", location: { x: 1, y: 2, z: 3 }, dimension: "minecraft:overworld", face: "North", ref: undefined });
        c.tick += 20;
        tap(c, p, stack("filmcam:snapshot_color"), block("filmcam:photo_frame"));
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "frames.tap");
        assert.equal(rec.calls.at(-1).press.kind, "snapshot");
        const n = rec.calls.length;
        c.tick += 20;
        const chest = tap(c, p, CAMERA(), block("minecraft:barrel", true));
        c.tick += 20;
        const door = tap(c, p, CAMERA(), block("minecraft:wooden_door"));
        flush(c);
        assert.equal(chest.cancel || door.cancel, false, "vanilla acts: never cancelled");
        assert.equal(rec.calls.length, n, "and nothing of ours runs");
        c.tick += 20;
        const stone = tap(c, p, stack("filmcam:handbook"), block("minecraft:stone"));
        flush(c);
        assert.equal(stone.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "book.open");
    } finally {
        rec.restore();
    }
});

test("vanilla item frames (decision 16): exposed film and a camera with frames refused with the hint and its sound; a snapshot passes with a one-time hint", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const f1 = tap(c, p, stack("filmcam:exposed_film"), block("minecraft:frame"));
        c.tick += 20;
        const f2 = tap(c, p, SHOT_CAMERA(), block("minecraft:glow_frame"));
        c.tick += 20;
        const f3 = tap(c, p, CAMERA(), block("minecraft:frame"));
        flush(c);
        assert.equal(f1.cancel && f2.cancel, true);
        assert.equal(f3.cancel, false, "a camera with no shot frame passes");
        assert.deepEqual(c.msgs.map((m) => [m.key, m.opts]), [[HINT_VFRAME_REFUSED, HINT_OPTS[HINT_VFRAME_REFUSED]], [HINT_VFRAME_REFUSED, HINT_OPTS[HINT_VFRAME_REFUSED]]]);
        assert.deepEqual(HINT_OPTS[HINT_VFRAME_REFUSED], { sound: "random.click", pitch: 0.6 });
        assert.equal(rec.calls.filter((x) => x.fn !== "film.rewindRetry").length, 0, "a refusal is no action");
        c.tick += 20;
        const s1 = tap(c, p, stack("filmcam:snapshot_bw"), block("minecraft:frame"));
        c.tick += 20;
        tap(c, p, stack("filmcam:snapshot_bw"), block("minecraft:frame"));
        flush(c);
        assert.equal(s1.cancel, false);
        assert.equal(c.msgs.filter((m) => m.key === HINT_VFRAME_SNAPSHOT).length, 1, "once per session");
    } finally {
        rec.restore();
    }
});

/** The selection hints' item names: the display_name keys (= the stacks' localizationKey, F15). */
const ITEM_NAMES = Object.freeze({ camera: "FilmCamera", exposed: "ExposedFilm", snapshot: "Snapshot", handbook: "CameraHandbook" });
/** The router's hint lines as the player reads them: the refusals, the item-frame snapshot hint, the selection hints. */
const routerLines = () => [tr(HINT_STORE_REFUSED), tr(HINT_VFRAME_REFUSED), tr(HINT_VFRAME_SNAPSHOT),
    ...Object.entries(ITEM_NAMES).map(([kind, name]) => tr(`filmcam.msg.item.${kind}`, { translate: name }))];

test("the router's hint lines fit the iPad's actionbar (re-walk, a 4:3 screen: ≤ 48 characters in Russian and English): the refusals ('film with frames' = an exposed film or a camera with frames), the item-frame snapshot hint, the selection hints", () => {
    for (const line of routerLines()) {
        for (const code of ["ru_RU", "en_US"]) {
            assert.ok(lineWidth(line, code) <= ACTIONBAR_MAX, `${line.translate} ${code}: "${renderLine(line, code)}" is ${lineWidth(line, code)} characters`);
        }
    }
});

test("the snapshot's selection hint names the item once (battery: «Снимок: снимок ∙ …» repeated the word) and says what a press does: look", () => {
    const hint = tr("filmcam.msg.item.snapshot", { translate: ITEM_NAMES.snapshot });
    assert.equal(renderLine(hint, "ru_RU"), "Снимок: посмотреть ∙ можно повесить в фоторамку");
    assert.equal(renderLine(hint, "en_US"), "Snapshot: look ∙ hang it in a Photo Frame");
});

test("idle entity taps are never presses; an event another add-on cancelled is ignored", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const e = touch(c, p, CAMERA());
        c.tick += 20;
        const t = tap(c, p, CAMERA(), block("filmcam:darkroom_table"), false, true);
        flush(c);
        assert.equal(e.cancel, false);
        assert.equal(t.cancel, true, "still cancelled: someone else did it");
        assert.equal(rec.calls.length, 0);
    } finally {
        rec.restore();
    }
});

test("our blocks with any other item or an empty hand: table → darkroom, frame → frames (kind null); Sneak with an item places like vanilla", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const t = tap(c, p, stack("minecraft:red_dye"), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "darkroom.open");
        assert.equal(rec.calls.at(-1).press.kind, null);
        assert.equal(rec.calls.at(-1).press.itemType, "minecraft:red_dye");
        c.tick += 20;
        const f = tap(c, p, undefined, block("filmcam:photo_frame"));
        flush(c);
        assert.equal(f.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "frames.tap");
        assert.equal(rec.calls.at(-1).press.itemType, "");
        const n = rec.calls.length;
        c.tick += 20;
        c.sneak.set(p.id, true);
        const s = tap(c, p, stack("minecraft:dirt"), block("filmcam:darkroom_table"));
        c.tick += 20;
        const plain = tap(c, p, stack("minecraft:dirt"), block("minecraft:stone"));
        flush(c);
        assert.equal(s.cancel || plain.cancel, false);
        assert.equal(rec.calls.length, n);
        // a dye tap never swallows the camera's next press (separate debounce)
        c.sneak.set(p.id, false);
        c.tick += 20;
        tap(c, p, stack("minecraft:red_dye"), block("filmcam:darkroom_table"));
        c.tick += 2;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise");
    } finally {
        rec.restore();
    }
});

test("selection hints wait out the vanilla item-name popup: shown ITEM_HINT_DELAY_TICKS after the slot change, only if that kind is still held and was not used meanwhile", () => {
    assert.equal(ITEM_HINT_DELAY_TICKS, 60, "the popup sits at the same height and is gone from ~2.8 s (re-walk: at 40 ticks the hint overlapped its fade)");
    const { c, ctx } = fakeCtx();
    const p = player();
    /** A slot change to this stack: the main hand holds it from now on. */
    const sel = (s) => {
        c.held.set(p.id, s);
        c.handlers.get("after.playerHotbarSelectedSlotChange")({ player: p, itemStack: s, newSlotSelected: 1, previousSlotSelected: 0 });
    };
    const keys = () => c.msgs.map((m) => m.key);
    sel(CAMERA());
    assert.deepEqual(keys(), [], "nothing at the slot change: the vanilla popup is showing the name");
    advance(c, ITEM_HINT_DELAY_TICKS - 1);
    assert.deepEqual(keys(), [], "still nothing one tick early");
    advance(c, 1);
    assert.deepEqual(c.msgs.map((m) => [m.key, m.args, m.opts]), [["filmcam.msg.item.camera", [{ translate: "Camera" }], { soft: true }]],
        "then the hint, with the item's name, soft (a raise replaces it at once)");
    assert.equal(ctx.session(p).itemHintAt.camera, 500 + ITEM_HINT_DELAY_TICKS, "the rate limit counts from the hint shown");
    sel(CAMERA());
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.equal(keys().length, 1, "once per kind per ITEM_HINT_TICKS");

    // switched away before the hint: nothing, and the kind's rate limit is not used up
    sel(stack("filmcam:handbook"));
    advance(c, 10);
    sel(stack("minecraft:dirt"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    sel(undefined);
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.equal(keys().length, 1, "the handbook was put away within the delay: no hint");
    sel(stack("filmcam:handbook"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(1), ["filmcam.msg.item.handbook"], "selected again and kept: its hint");

    // the delay counts from the LAST selection: scrolling over two films shows one hint, the delay after the second
    sel(stack("filmcam:exposed_film"));
    advance(c, 10);
    sel(stack("filmcam:exposed_film"));
    advance(c, ITEM_HINT_DELAY_TICKS - 1);
    assert.equal(keys().length, 2, "not the delay after the first film");
    advance(c, 1);
    assert.deepEqual(keys().slice(2), ["filmcam.msg.item.exposed"], "one hint, the delay after the second");

    // the slot kept but the item gone (dropped, moved in the inventory): nothing
    sel(stack("filmcam:snapshot_ir"));
    advance(c, 20);
    c.held.set(p.id, undefined);
    advance(c, ITEM_HINT_DELAY_TICKS - 20);
    assert.equal(keys().length, 3, "the main hand no longer holds a snapshot");

    // raised within the delay: the viewfinder's status line is the hint
    c.tick += ITEM_HINT_TICKS;
    sel(CAMERA());
    advance(c, 20);
    ctx.session(p).vf = { s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) };
    advance(c, ITEM_HINT_DELAY_TICKS - 20);
    assert.equal(keys().length, 3, "no hint over the raised viewfinder");
    ctx.session(p).vf = initialState();
    sel(CAMERA());
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(3), ["filmcam.msg.item.camera"], "lowered, selected again: the hint (the skipped one used no rate limit)");

    // used within the delay (a raise refused while walking, a refusal hint, a form): that press had its own
    // feedback on the actionbar or screen, and a later hint would cut it short
    sel(stack("filmcam:snapshot_color"));
    advance(c, 10);
    use(c, p, stack("filmcam:snapshot_color"));
    flush(c);
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.equal(keys().length, 4, "pressed within the delay: no hint over the press's own feedback");
    sel(stack("filmcam:snapshot_color"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(4), ["filmcam.msg.item.snapshot"], "selected again and not pressed: the hint");

    // a player who left within the delay gets nothing
    c.tick += ITEM_HINT_TICKS;
    sel(stack("filmcam:snapshot_bw"));
    p.isValid = false;
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.equal(keys().length, 5);
    assert.equal(c.timers.length, 0, "every timer ran");
    assert.ok(c.msgs.every((m) => m.opts.soft === true));
});

test("a delayed selection hint never cuts another area's message short (B's 'Click! Frames left' at a commit, the darkroom's 'wait'); an earlier selection hint gives way", () => {
    const { c, ctx } = fakeCtx();
    const p = player();
    const sel = (s) => {
        c.held.set(p.id, s);
        c.handlers.get("after.playerHotbarSelectedSlotChange")({ player: p, itemStack: s, newSlotSelected: 1, previousSlotSelected: 0 });
    };
    const keys = () => c.msgs.map((m) => m.key);
    const shown = () => ctx.session(p).ab.msg?.content?.translate;

    // shot, then the hotbar moved to a snapshot while the capture job ran (no press of ours since): the job's commit
    // posts its message inside the delay — the hint would replace it halfway through its 60-tick hold
    sel(stack("filmcam:snapshot_bw"));
    advance(c, 30);
    ctx.msg(p, "filmcam.msg.shot.done", ["7"]); // capture_area.js commit (also 'filmcam.msg.film.make_room' there)
    advance(c, ITEM_HINT_DELAY_TICKS - 30);
    assert.deepEqual(keys(), ["filmcam.msg.shot.done"], "no hint over 'Click! Frames left: 7'");
    assert.equal(shown(), "filmcam.msg.shot.done", "the message keeps the actionbar");
    assert.equal(ctx.session(p).itemHintAt.snapshot, undefined, "the skipped hint used no rate limit");

    // a soft message with a long hold, posted before the selection (darkroom_flow.js: 'Developing… wait', 400 ticks)
    advance(c, MESSAGE_HOLD_TICKS);
    ctx.msg(p, "filmcam.dark.wait", [], { soft: true, hold: 400 });
    advance(c, 100);
    sel(stack("filmcam:snapshot_bw"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(1), ["filmcam.dark.wait"], "no hint over the darkroom's wait either");
    assert.equal(shown(), "filmcam.dark.wait");

    // that message over, the next selection shows the hint
    advance(c, 300);
    sel(stack("filmcam:snapshot_bw"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(2), ["filmcam.msg.item.snapshot"]);

    // an earlier selection hint is no obstacle: the handbook selected 10 ticks after the snapshot's hint appeared — with
    // the 60-tick delay that hint's own 60-tick hold is over when the handbook's is due, and the handbook's shows
    advance(c, 10);
    sel(stack("filmcam:handbook"));
    advance(c, ITEM_HINT_DELAY_TICKS);
    assert.deepEqual(keys().slice(3), ["filmcam.msg.item.handbook"]);
    assert.equal(shown(), "filmcam.msg.item.handbook");
    // … and one still held (a longer hold) gives way too: else the snapshot's would stay over the camera's
    ctx.msg(p, "filmcam.msg.item.snapshot", [{ translate: "Snapshot" }], { soft: true, hold: 200 });
    sel(CAMERA());
    advance(c, ITEM_HINT_DELAY_TICKS - 1);
    assert.ok(shown() === "filmcam.msg.item.snapshot" && ctx.session(p).ab.msg.until > c.tick + 1, "a selection hint is still held when the camera's is due");
    advance(c, 1);
    assert.equal(keys().at(-1), "filmcam.msg.item.camera");
    assert.equal(shown(), "filmcam.msg.item.camera");
});

test("a throwing rewind retry (B) is logged and the routed handler still runs: the raise, the shutter, the table", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    const saved = ENGINE.film.rewindRetry;
    try {
        implement("film", { rewindRetry: () => { throw new Error("odd camera state"); } });
        const p = player();
        use(c, p, CAMERA());
        flush(c);
        assert.deepEqual(rec.calls.map((x) => x.fn), ["viewfinder.raise"], "the raise ran although the retry threw");
        assert.deepEqual(c.errors, [["press rewindRetry", "Error: odd camera state"]]);
        c.tick += 20;
        ctx.session(p).vf = { s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) };
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter");
        ctx.session(p).vf = initialState();
        c.tick += 20;
        tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "darkroom.open");
        assert.equal(c.errors.length, 3, "each press logged its own retry failure");
    } finally {
        implement("film", { rewindRetry: saved });
        rec.restore();
    }
});

test("a departed player's deferred press does nothing", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        use(c, p, CAMERA());
        p.isValid = false;
        flush(c);
        assert.equal(rec.calls.length, 0);
        assert.ok(PLAN.viewfinder.raise.callers.includes("press"));
    } finally {
        rec.restore();
    }
});
