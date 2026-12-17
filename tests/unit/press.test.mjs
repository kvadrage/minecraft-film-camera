// src/behavior_pack/scripts/core/press.js — run: node --test tests/unit/press.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as PRESS from "../../src/behavior_pack/scripts/core/press.js";
import {
    DEBOUNCE_TICKS, SNAPSHOT_IDS, BLOCK_TABLE, BLOCK_FRAME, HINT_VFRAME_REFUSED, HINT_VFRAME_SNAPSHOT,
    HINT_STORE_REFUSED, HIDDEN_STORE_ENTITIES, isHiddenStoreBlock,
    itemKind, debounceInit, newPress, ourBlockAction, isVanillaFrame, vanillaActs, menuPress, isCrosshairInput, route,
    SHOT_GAP_TICKS, shotGapOpen,
} from "../../src/behavior_pack/scripts/core/press.js";
import { INTERACTIVE_V1 } from "../../src/behavior_pack/scripts/data/interactive_v1.js";

const ITEMS = {
    camera: "filmcam:camera",
    exposed: "filmcam:exposed_film",
    snapshot: "filmcam:snapshot_night",
    handbook: "filmcam:handbook",
};
const AIR_ACTION = { camera: "raise", exposed: "negatives", snapshot: "viewer", handbook: "book" };

/** One raw event from a fresh debounce (counts unless the test says otherwise). */
function r(over = {}, deb = debounceInit()) {
    return route(deb, { source: "use", tick: 100, item: ITEMS.camera, raised: false, sneaking: false, sneakLowerTick: null, inputMode: "Touch", ...over });
}
const block = (typeId, hasInventory = false) => ({ typeId, hasInventory });

test("constants and item kinds: every filmcam press item, nothing else", () => {
    assert.equal(DEBOUNCE_TICKS, 10);
    assert.equal("SNEAK_GUARD_TICKS" in PRESS, false, "no time window any more: the 'lowered by Sneak' mark lasts until the next Sneak press");
    assert.equal(itemKind("filmcam:camera"), "camera");
    assert.equal(itemKind("filmcam:exposed_film"), "exposed");
    assert.equal(itemKind("filmcam:handbook"), "handbook");
    assert.deepEqual(SNAPSHOT_IDS, ["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"]);
    for (const id of SNAPSHOT_IDS) assert.equal(itemKind(id), "snapshot", id);
    for (const id of ["filmcam:film", "filmcam:darkroom_table", "filmcam:photo_frame", "filmcam:night_developer", "minecraft:spyglass", undefined, ""]) {
        assert.equal(itemKind(id), null, String(id));
    }
    assert.equal(ourBlockAction(BLOCK_TABLE), "table");
    assert.equal(ourBlockAction(BLOCK_FRAME), "frame");
    assert.equal(ourBlockAction("minecraft:crafting_table"), null);
});

test("debounce: the first event counts, a repeat within 10 ticks does not, ≥ 10 silent ticks re-arm", () => {
    let d = debounceInit();
    let x = newPress(d, 100);
    assert.equal(x.counts, true);
    d = x.state;
    x = newPress(d, 109);
    assert.equal(x.counts, false);
    d = x.state;
    assert.equal(newPress(d, 118).counts, false, "every raw event restarted the timer (109 + 9)");
    assert.equal(newPress(d, 119).counts, true, "10 silent ticks after the last raw event");
    assert.deepEqual(newPress(d, 119).state, { last: 119 });
    assert.deepEqual(d, { last: 109 }, "never mutates");
});

test("debounce: a hold that repeats every 4 ticks counts only at tick 0, whatever its length", () => {
    let d = debounceInit();
    const counted = [];
    for (let t = 0; t <= 200; t += 4) {
        const x = newPress(d, t, false);
        if (x.counts) counted.push(t);
        d = x.state;
    }
    assert.deepEqual(counted, [0]);
    assert.equal(newPress(d, 210).counts, true, "released for 10 ticks: the next press counts");
});

test("debounce: isFirstEvent counts at once (a new press on a block), but never twice in one tick", () => {
    let d = newPress(debounceInit(), 100).state;
    assert.equal(newPress(d, 103, true).counts, true);
    assert.equal(newPress(d, 103, false).counts, false);
    assert.equal(newPress(d, 100, true).counts, false, "a block event and an itemUse of one tap in the same tick");
});

test("route: a held press never raises and then shoots — the hold's repeats don't count while raised", () => {
    let deb = debounceInit();
    const first = route(deb, { source: "use", tick: 0, item: ITEMS.camera, raised: false });
    assert.equal(first.action, "raise");
    deb = first.state;
    for (let t = 4; t <= 60; t += 4) {
        const rep = route(deb, { source: "use", tick: t, item: ITEMS.camera, raised: true });
        assert.equal(rep.action, null, `t=${t}`);
        deb = rep.state;
    }
    assert.equal(route(deb, { source: "use", tick: 70, item: ITEMS.camera, raised: true }).action, "shutter");
});

test("route: an event another add-on cancelled is ignored (no cancel, no action) but still restarts the timer", () => {
    for (const source of ["use", "block", "entity"]) {
        const x = r({ source, cancelled: true, block: block("minecraft:stone") });
        assert.deepEqual([x.cancel, x.action, x.hint], [false, null, null], source);
        assert.deepEqual(x.state, { last: 100 });
    }
    const raisedCancelled = r({ source: "block", cancelled: true, raised: true, inputMode: "KeyboardAndMouse", block: block("minecraft:stone") });
    assert.deepEqual([raisedCancelled.cancel, raisedCancelled.action], [false, null]);
});

test("route: not a filmcam press item → nothing at all, and the debounce state is left as it was", () => {
    for (const item of [undefined, "minecraft:stick", "filmcam:film"]) {
        for (const source of ["use", "block", "entity"]) {
            const x = r({ item, source, block: block("minecraft:stone") });
            assert.deepEqual([x.counts, x.cancel, x.action, x.hint, x.hintOnce], [false, false, null, null, false], `${item} ${source}`);
            assert.deepEqual(x.state, { last: null }, `${item} ${source}: not a raw event, the timer is untouched`);
        }
    }
    const armed = { last: 50 };
    const other = route(armed, { source: "block", tick: 100, item: "minecraft:dirt", raised: false, block: block("minecraft:stone") });
    assert.deepEqual(other.state, { last: 50 });
    assert.deepEqual(armed, { last: 50 }, "never mutates");
});

test("route: a block placed with another item just before selecting the camera doesn't swallow the camera's first press (§14)", () => {
    const placed = route(debounceInit(), { source: "block", tick: 100, item: "minecraft:dirt", raised: false, block: block("minecraft:stone") });
    const press = route(placed.state, { source: "use", tick: 106, item: ITEMS.camera, raised: false });
    assert.deepEqual([press.counts, press.action], [true, "raise"]);
    assert.deepEqual(press.state, { last: 106 });
    const repeat = route(press.state, { source: "use", tick: 110, item: ITEMS.camera, raised: true });
    assert.deepEqual([repeat.counts, repeat.action], [false, null], "the camera's own events still debounce");
});

for (const [kind, item] of Object.entries(ITEMS)) {
    test(`route ${kind} (camera idle): air, our blocks, interactive blocks, plain blocks, entities`, () => {
        const air = r({ item });
        assert.deepEqual([air.cancel, air.action], [false, AIR_ACTION[kind]], "in the air");

        for (const [id, action] of [[BLOCK_TABLE, "table"], [BLOCK_FRAME, "frame"]]) {
            const x = r({ item, source: "block", block: block(id) });
            assert.deepEqual([x.cancel, x.action], [true, action], id);
        }
        for (const id of ["minecraft:chest", "minecraft:wooden_door", "minecraft:lever", "minecraft:crafting_table", "minecraft:bed"]) {
            const x = r({ item, source: "block", block: block(id) });
            assert.deepEqual([x.cancel, x.action], [false, null], `${id}: vanilla acts`);
        }
        const inv = r({ item, source: "block", block: block("othermod:crate", true) });
        assert.deepEqual([inv.cancel, inv.action], [false, null], "a block with an inventory component: vanilla acts");
        for (const id of ["minecraft:stone", "minecraft:bookshelf", "minecraft:bedrock", "minecraft:iron_door", "minecraft:iron_trapdoor", "minecraft:end_portal_frame", "othermod:thing"]) {
            const x = r({ item, source: "block", block: block(id) });
            assert.deepEqual([x.cancel, x.action], [true, AIR_ACTION[kind]], `${id}: cancel, then act as in the air`);
        }
        for (const inputMode of ["Touch", "KeyboardAndMouse", "Gamepad"]) {
            const ent = r({ item, source: "entity", inputMode });
            assert.deepEqual([ent.cancel, ent.action], [false, null], `entity taps are never presses while idle (${inputMode})`);
        }
    });
}

test("route: a press that does not count still cancels our blocks and plain blocks, but acts nowhere", () => {
    const deb = { last: 95 };
    const table = route(deb, { source: "block", tick: 100, item: ITEMS.exposed, raised: false, block: block(BLOCK_TABLE) });
    assert.deepEqual([table.counts, table.cancel, table.action], [false, true, null]);
    const stone = route(deb, { source: "block", tick: 100, item: ITEMS.camera, raised: false, block: block("minecraft:stone") });
    assert.deepEqual([stone.counts, stone.cancel, stone.action], [false, true, null]);
    const chest = route(deb, { source: "block", tick: 100, item: ITEMS.camera, raised: false, block: block("minecraft:chest") });
    assert.deepEqual([chest.cancel, chest.action], [false, null]);
});

test("route camera idle: Sneak + Aim opens the menu only without a live 'lowered by Sneak' mark — any time after a Sneak-lower Aim raises (the touch Sneak toggle keeps isSneaking on)", () => {
    assert.equal(r({ sneaking: true }).action, "menu");
    assert.equal(r({ sneaking: true, source: "block", block: block("minecraft:stone") }).action, "menu", "on a plain block too");
    // the retail walk (touch, 1.26.70.3): the tap that lowered the camera left the player crouched for good, and the
    // old 20-tick window then sent every later Aim / Shoot to the menu — the mark has no time limit now
    for (const mark of [99, 81, 80, 0, -5000]) assert.equal(r({ sneaking: true, sneakLowerTick: mark }).action, "raise", `mark at ${mark}, press at 100`);
    assert.equal(r({ sneaking: true, sneakLowerTick: 0, tick: 72_000 }).action, "raise", "an hour later: still a raise until the next Sneak press");
    assert.equal(r({ sneaking: true, sneakLowerTick: 0, source: "block", block: block("minecraft:stone") }).action, "raise", "on a plain block too");
    assert.equal(r({ sneaking: false, sneakLowerTick: 95 }).action, "raise");
    assert.equal(r({ sneaking: false, sneakLowerTick: null }).action, "raise");
    assert.equal(r({ item: ITEMS.exposed, sneaking: true, sneakLowerTick: 99 }).action, "negatives", "the mark is the camera's only");
    assert.equal(menuPress(true, null), true);
    assert.equal(menuPress(true, undefined), true);
    assert.equal(menuPress(true, 0), false);
    assert.equal(menuPress(true, 5000), false);
    assert.equal(menuPress(false, null), false);
    assert.equal(menuPress(undefined, null), false);
});

test("route camera idle: the Sneak BUTTON held at the press on a controller or keyboard is Sneak + Use = the menu, mark or not (PS5: hold ○ on the raised camera, L2 while still holding); touch never reads held", () => {
    // the beta checklist's PS5 path (the stick unverified under the lock → the menu for zoom and mode): on the raised
    // camera the guest holds ○ — that press lowers it and sets the mark — and presses L2 while still holding. The mark
    // alone re-raised the camera every time (each new ○ on the raised camera renews it): the menu never opened.
    for (const inputMode of ["Gamepad", "KeyboardAndMouse", "MotionController"]) {
        assert.equal(r({ sneaking: true, sneakLowerTick: 95, sneakHeld: true, inputMode }).action, "menu", `${inputMode}: held at the press`);
        assert.equal(r({ sneaking: true, sneakLowerTick: 95, sneakHeld: true, inputMode, source: "block", block: block("minecraft:stone") }).action, "menu", `${inputMode}: on a plain block too`);
        assert.equal(r({ sneaking: true, sneakLowerTick: 95, sneakHeld: false, inputMode }).action, "raise", `${inputMode}: released (a toggle-crouch setting keeps the crouch): the mark raises`);
        assert.equal(r({ sneaking: false, sneakLowerTick: 95, sneakHeld: true, inputMode }).action, "raise", `${inputMode}: not sneaking: raise`);
        assert.equal(r({ sneaking: true, sneakLowerTick: null, sneakHeld: true, inputMode }).action, "menu", `${inputMode}: no mark: the menu as before`);
    }
    // touch reports the Sneak button as a 1-tick pulse (InputButton.Sneak): never trust a held reading there — the mark
    // decides (the toggle leaves the player crouched after a Sneak-lower), as it does for an unknown input
    for (const inputMode of ["Touch", undefined, ""]) {
        assert.equal(r({ sneaking: true, sneakLowerTick: 95, sneakHeld: true, inputMode }).action, "raise", `${inputMode}: the mark decides`);
    }
    assert.equal(r({ item: ITEMS.exposed, sneaking: true, sneakLowerTick: 95, sneakHeld: true, inputMode: "Gamepad" }).action, "negatives");
    assert.equal(r({ raised: true, sneaking: true, sneakLowerTick: 95, sneakHeld: true, inputMode: "Gamepad" }).action, "shutter", "raised: the shutter");
    assert.equal(menuPress(true, 95, true), true);
    assert.equal(menuPress(true, 95, false), false);
    assert.equal(menuPress(true, 95), false);
    assert.equal(menuPress(false, null, true), false);
});

test("route camera raised: itemUse is the shutter; block and entity taps are always cancelled and are the shutter on every input", () => {
    const use = r({ raised: true });
    assert.deepEqual([use.cancel, use.action], [false, "shutter"]);
    for (const source of ["block", "entity"]) {
        for (const id of [BLOCK_TABLE, "minecraft:chest", "minecraft:stone", "minecraft:frame"]) {
            const touch = r({ raised: true, source, inputMode: "Touch", block: block(id) });
            assert.deepEqual([touch.cancel, touch.action, touch.hint], [true, "shutter", null], `${source} ${id} on touch: a close-range shot`);
        }
        for (const inputMode of ["KeyboardAndMouse", "Gamepad"]) {
            const x = r({ raised: true, source, inputMode, block: block("minecraft:chest") });
            assert.deepEqual([x.cancel, x.action], [true, "shutter"], `${source} ${inputMode}`);
        }
        const unknown = r({ raised: true, source, inputMode: undefined, block: block("minecraft:stone") });
        assert.deepEqual([unknown.cancel, unknown.action], [true, "shutter"], "unknown input mode: the shutter too");
        const film = r({ raised: true, source, inputMode: "Touch", item: ITEMS.exposed, block: block("minecraft:stone") });
        assert.deepEqual([film.cancel, film.action], [true, null], "only the camera shoots");
    }
    const sneakingRaised = r({ raised: true, sneaking: true });
    assert.equal(sneakingRaised.action, "shutter", "no menu from the viewfinder");
    const repeat = route({ last: 99 }, { source: "block", tick: 100, item: ITEMS.camera, raised: true, inputMode: "KeyboardAndMouse", block: block("minecraft:stone") });
    assert.deepEqual([repeat.cancel, repeat.action], [true, null], "a repeat is cancelled but never a shutter");
    assert.equal(isCrosshairInput("Touch"), false);
    assert.equal(isCrosshairInput(""), false);
    assert.equal(isCrosshairInput("MotionController"), true);
});

test("the shot gap (v0.2): a shutter press less than 12 ticks after the player's last accepted shot takes no frame — silently, on every path; three deliberate shots in two seconds are all taken", () => {
    assert.equal(SHOT_GAP_TICKS, 12);
    assert.equal(shotGapOpen(null, 100), true, "no shot yet");
    assert.equal(shotGapOpen(undefined, 100), true);
    assert.equal(shotGapOpen(100, 100), false, "the tick of the shot itself");
    assert.equal(shotGapOpen(100, 111), false, "11 ticks later: still closed");
    assert.equal(shotGapOpen(100, 112), true, "12 ticks later: open");
    assert.equal(shotGapOpen(500, 100), true, "a clock that went back never locks the shutter");
    assert.equal(shotGapOpen(NaN, 100), true);
    // an iPad double tap on a block within reach: every tap is a first event, so the debounce counts each of them
    let deb = debounceInit();
    const tap = (tick, lastShot) => {
        const x = route(deb, { source: "block", tick, item: ITEMS.camera, raised: true, isFirstEvent: true, inputMode: "Touch", block: block("minecraft:stone"), lastShot });
        deb = x.state;
        return x;
    };
    const first = tap(100, null);
    assert.deepEqual([first.counts, first.cancel, first.action], [true, true, "shutter"], "the first tap shoots");
    for (const t of [103, 106, 111]) {
        const again = tap(t, 100); // the capture area accepted the shot of tick 100
        assert.deepEqual([again.counts, again.cancel, again.action, again.hint], [true, true, null, null], `a tap at +${t - 100}: cancelled, counted by the debounce, but no shutter and no hint`);
    }
    assert.equal(tap(112, 100).action, "shutter", "12 ticks after the shot the shutter takes a press again");
    // the same for an entity tap and for the Shoot button (itemUse: 10 quiet ticks re-arm it, the gap is 12)
    assert.deepEqual([r({ raised: true, source: "entity", tick: 105, entity: { typeId: "minecraft:cow" }, lastShot: 100 }).cancel, r({ raised: true, source: "entity", tick: 105, entity: { typeId: "minecraft:cow" }, lastShot: 100 }).action], [true, null]);
    const button = route({ last: 100 }, { source: "use", tick: 110, item: ITEMS.camera, raised: true, lastShot: 100 });
    assert.deepEqual([button.counts, button.cancel, button.action], [true, false, null], "the Shoot button 10 ticks after a shot: the debounce counts it (v0.1 shot again), the gap drops it");
    assert.equal(route({ last: 100 }, { source: "use", tick: 112, item: ITEMS.camera, raised: true, lastShot: 100 }).action, "shutter");
    // three deliberate shots in two seconds: each accepted shot moves lastShot
    let last = null;
    const taken = [];
    deb = debounceInit();
    for (const t of [200, 214, 228]) {
        const x = route(deb, { source: "use", tick: t, item: ITEMS.camera, raised: true, lastShot: last });
        deb = x.state;
        if (x.action === "shutter") {
            taken.push(t);
            last = t;
        }
    }
    assert.deepEqual(taken, [200, 214, 228]);
    // the gap is the shutter's alone: a lowered camera raises, other items act, whatever lastShot says
    assert.equal(r({ raised: false, tick: 101, lastShot: 100 }).action, "raise");
    assert.equal(r({ raised: false, tick: 101, lastShot: 100, item: ITEMS.exposed }).action, "negatives");
    assert.equal(r({ raised: true, tick: 101, lastShot: 100, item: ITEMS.exposed }).action, null, "raised with another item: nothing, as before");
});

test("route: vanilla item frames (decision 16) refuse exposed film and cameras with shot frames; snapshots pass with a one-time hint", () => {
    for (const frame of ["minecraft:frame", "minecraft:glow_frame"]) {
        const ex = r({ item: ITEMS.exposed, source: "block", block: block(frame) });
        assert.deepEqual([ex.cancel, ex.action, ex.hint, ex.hintOnce], [true, null, HINT_VFRAME_REFUSED, false], frame);
        const shot = r({ item: ITEMS.camera, filmShot: 1, source: "block", block: block(frame) });
        assert.deepEqual([shot.cancel, shot.action, shot.hint], [true, null, HINT_VFRAME_REFUSED]);
        for (const filmShot of [0, undefined]) {
            const empty = r({ item: ITEMS.camera, filmShot, source: "block", block: block(frame) });
            assert.deepEqual([empty.cancel, empty.action, empty.hint], [false, null, null], "no shot frame: vanilla takes the camera");
        }
        const snap = r({ item: ITEMS.snapshot, source: "block", block: block(frame) });
        assert.deepEqual([snap.cancel, snap.action, snap.hint, snap.hintOnce], [false, null, HINT_VFRAME_SNAPSHOT, true]);
        const book = r({ item: ITEMS.handbook, source: "block", block: block(frame) });
        assert.deepEqual([book.cancel, book.action, book.hint], [false, null, null]);
    }
    const repeat = route({ last: 99 }, { source: "block", tick: 100, item: ITEMS.exposed, raised: false, block: block("minecraft:frame") });
    assert.deepEqual([repeat.counts, repeat.cancel, repeat.hint], [false, true, null], "a repeat is still refused (else vanilla would insert it), without a second hint");
    assert.equal(isVanillaFrame("minecraft:glow_frame"), true);
    assert.equal(isVanillaFrame(BLOCK_FRAME), false);
});

test("INTERACTIVE_V1 as the router sees it: frames and containers pass, the snapshot's exclusions are cancelled", () => {
    for (const id of ["minecraft:frame", "minecraft:glow_frame", "minecraft:chest", "minecraft:barrel", "minecraft:lever", "minecraft:stone_button", "minecraft:bed"]) {
        assert.ok(INTERACTIVE_V1.has(id), id);
        assert.equal(vanillaActs({ typeId: id }), true, id);
    }
    for (const id of ["minecraft:bookshelf", "minecraft:bedrock", "minecraft:iron_door", "minecraft:iron_trapdoor", "minecraft:end_portal_frame", "minecraft:shelf_mushroom", BLOCK_TABLE, BLOCK_FRAME]) {
        assert.equal(vanillaActs({ typeId: id }), false, id);
    }
    assert.equal(vanillaActs({ typeId: "othermod:safe", hasInventory: true }), true);
});

test("route: a block event without block info is treated as a plain block", () => {
    const x = r({ source: "block", item: ITEMS.snapshot });
    assert.deepEqual([x.cancel, x.action], [true, "viewer"]);
});

test("route: decorated pots, shelves, armor stands and allays refuse exposed film and cameras with shot frames (hidden from the sweep)", () => {
    for (const id of ["minecraft:decorated_pot", "minecraft:oak_shelf", "minecraft:pale_oak_shelf", "minecraft:crimson_shelf"]) {
        assert.equal(isHiddenStoreBlock(id), true, id);
        const ex = r({ source: "block", item: ITEMS.exposed, block: block(id) });
        assert.deepEqual([ex.cancel, ex.action, ex.hint], [true, null, HINT_STORE_REFUSED], `${id} exposed`);
        const shot = r({ source: "block", item: ITEMS.camera, filmShot: 3, block: block(id) });
        assert.deepEqual([shot.cancel, shot.action, shot.hint], [true, null, HINT_STORE_REFUSED], `${id} camera with frames`);
        const empty = r({ source: "block", item: ITEMS.camera, filmShot: 0, block: block(id) });
        assert.deepEqual([empty.cancel, empty.action, empty.hint], [false, null, null], `${id} camera without frames: vanilla acts`);
        const snap = r({ source: "block", item: SNAPSHOT_IDS[0], block: block(id) });
        assert.deepEqual([snap.cancel, snap.action, snap.hint], [false, null, null], `${id} snapshot: vanilla acts`);
    }
    for (const id of ["minecraft:chiseled_bookshelf", "minecraft:bookshelf", "minecraft:chest", "minecraft:flower_pot"]) assert.equal(isHiddenStoreBlock(id), false, id);
    const stand = { typeId: "minecraft:armor_stand" };
    const ex = r({ source: "entity", item: ITEMS.exposed, entity: stand });
    assert.deepEqual([ex.cancel, ex.action, ex.hint], [true, null, HINT_STORE_REFUSED]);
    const shot = r({ source: "entity", item: ITEMS.camera, filmShot: 1, entity: stand });
    assert.deepEqual([shot.cancel, shot.hint], [true, HINT_STORE_REFUSED]);
    const empty = r({ source: "entity", item: ITEMS.camera, filmShot: 0, entity: stand });
    assert.deepEqual([empty.cancel, empty.hint], [false, null], "a camera without frames: vanilla");
    const cow = r({ source: "entity", item: ITEMS.exposed, entity: { typeId: "minecraft:cow" } });
    assert.deepEqual([cow.cancel, cow.hint], [false, null], "other entities stay vanilla");
    // review R12: an allay takes a held item into its hand, where the sweep can't see it either
    assert.ok(HIDDEN_STORE_ENTITIES.includes("minecraft:allay"));
    const allay = { typeId: "minecraft:allay" };
    const exAllay = r({ source: "entity", item: ITEMS.exposed, entity: allay });
    assert.deepEqual([exAllay.cancel, exAllay.action, exAllay.hint], [true, null, HINT_STORE_REFUSED], "an allay refuses exposed film");
    const shotAllay = r({ source: "entity", item: ITEMS.camera, filmShot: 2, entity: allay });
    assert.deepEqual([shotAllay.cancel, shotAllay.hint], [true, HINT_STORE_REFUSED], "…and a camera with shot frames");
    const emptyAllay = r({ source: "entity", item: ITEMS.camera, filmShot: 0, entity: allay });
    assert.deepEqual([emptyAllay.cancel, emptyAllay.hint], [false, null], "a camera without frames: vanilla (the allay may take it)");
    const snapAllay = r({ source: "entity", item: SNAPSHOT_IDS[1], entity: allay });
    assert.deepEqual([snapAllay.cancel, snapAllay.hint], [false, null], "a snapshot carries its own picture: vanilla");
    const raisedAllay = r({ source: "entity", item: ITEMS.camera, filmShot: 2, raised: true, entity: allay });
    assert.deepEqual([raisedAllay.cancel, raisedAllay.action, raisedAllay.hint], [true, "shutter", null], "raised: the tap is the shutter, as for any entity");
    const noEntity = r({ source: "entity", item: ITEMS.exposed });
    assert.deepEqual([noEntity.cancel, noEntity.hint], [false, null]);
});
