// E2E tests of area A — viewfinder (spec §2–§5, P3). Owned by that area's agent (docs/engine-plan.md §9).
// Every test name starts with "viewfinder: " (filters: run-filter.sh "viewfinder:", E2E_FILTER="viewfinder:"); build and stand only
// in ZONES.viewfinder; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// Simulated players have no input: Sneak / Jump / the joystick come through the harness's input seams (ctx.inject); item
// presses are real (useItemInSlot → afterEvents.itemUse → the press engine → ENGINE.viewfinder.*). Calls without a getter
// on the server (setFov, setCamera, camera.clear) are checked through vf_engine's effect trace (the call returned); the
// rest is read back from the player: locks, hidden HUD elements, effects, the marker property, titles / actionbar / sounds
// (the harness's capture), particles (a spawnParticle recorder below).
import { world, system, Player, GameMode, ItemStack, Direction, HudVisibility, BlockPermutation } from "@minecraft/server";
import {
    M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, input, spy, captureStart, captureEnd, proveCapture, captured,
    actionbarWith, CAPTURE, scriptedStart, scriptedEnd, proveChat, chatWith, chats, drive, press, close, hasKey, findKey, cmd,
} from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, give } from "./e2e_fixtures.js";
import { __vf } from "./engine/vf_engine.js";
import { LARGE_TYPES } from "./engine/entities.js";
import { MARKER_KEY, serializeMarker, planMarker } from "./core/marker.js";
import { VF_CODE, TITLE_CLEAR } from "./core/ui_codes.js";
import { fovForZoom } from "./core/zoom.js";
import { NV_SIG } from "./core/nv_policy.js";
import {
    PARTICLE_ID, SURFACE_GAP, PROJECT_MAX, OCC_DIM, OCC_PULL, TOP_AIM, SIZE_MAX, MIN_ANGLE, NEAR_POINTS_D, coneHalfAngle, targetsV2,
    HOT_SIZE, HOT_LIFT, RAY_BUDGET, VIEWER_BUDGET, CANDIDATE_MAX, HOT_JITTER, HOT_GRID_PERIOD, WATER_READ_BUDGET, WATER_WALK_MAX,
    waterWalk, pictureHalfAngle,
} from "./core/thermal.js";
import { parseCam } from "./core/item_data.js";
import { deleteRoll } from "./core/film_store.js";

const Z = ZONES.viewfinder;
const MOVEMENT = 2, SNEAK = 5, JUMP = 6, CAMERA_LOCK = 1;

const isUp = (sim) => M.ENGINE.viewfinder.isRaised(sim);
const vfOf = (sim) => M.ctx.sessionOf(sim.id)?.vf;
const markerOf = (sim) => {
    const raw = sim.getDynamicProperty(MARKER_KEY);
    if (typeof raw !== "string") return raw;
    try { return JSON.parse(raw); } catch { return "unreadable"; }
};
const enabled = (sim, c) => sim.inputPermissions.isPermissionCategoryEnabled(c);
const hiddenHud = (sim) => [...sim.onScreenDisplay.getHiddenHudElements()];
const handCam = (sim) => parseCam(sim.getComponent("minecraft:inventory").container.getItem(sim.selectedSlotIndex)?.getDynamicProperty("filmcam:cam"));
const nvOf = (sim) => {
    const e = sim.getEffect("night_vision");
    return e ? { d: e.duration, a: e.amplifier } : null;
};
/** The camera is down and everything the raise changed is back (marker gone, the three locks enabled). */
const restored = (sim) => !isUp(sim) && sim.getDynamicProperty(MARKER_KEY) === undefined && enabled(sim, MOVEMENT) && enabled(sim, JUMP) && enabled(sim, SNEAK);
const state = (sim) => ({ raised: isUp(sim), marker: markerOf(sim), locks: [enabled(sim, MOVEMENT), enabled(sim, JUMP), enabled(sim, SNEAK)], hud: hiddenHud(sim) });
/** Effects of vf_engine executed for a player (the trace is on in the tests that read it). */
const traced = (sim, op) => __vf.trace.filter((t) => t.player === sim.name && t.op === op);
function traceOn() { __vf.trace.length = 0; __vf.traceOn = true; }
function traceOff() { __vf.traceOn = false; __vf.trace.length = 0; }

/** A simulated player that stood still long enough for the location ring (spec §2: 8 ticks of history). */
async function stander(name, dx, dz, mode = GameMode.Survival) {
    const sim = spawnSim(name, Z.x0 + dx, Z.z0 + dz, 0, mode);
    await sleep(14);
    return sim;
}
/** The deferred press handler directly (the press routing has its own test): canRaise runs in it. */
function raiseNow(sim) {
    M.ENGINE.viewfinder.raise(sim, { tick: system.currentTick });
    return isUp(sim);
}
/** Remove item entities near a point (a dropped camera, death drops: they carry no photo data). */
function clearItems(loc, r = 8) {
    try {
        for (const e of dim.getEntities({ type: "minecraft:item", location: loc, maxDistance: r })) e.remove();
    } catch { /* none */ }
}
/** Does the open segment a → b pass through the box's interior? (slab test, a hair inside the faces) */
function segmentHitsBox(a, b, box) {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    let t0 = 0, t1 = 1;
    for (const k of ["x", "y", "z"]) {
        const lo = box.center[k] - box.extent[k] + 1e-4, hi = box.center[k] + box.extent[k] - 1e-4;
        if (Math.abs(d[k]) < 1e-12) { if (a[k] <= lo || a[k] >= hi) return false; continue; }
        let ta = (lo - a[k]) / d[k], tb = (hi - a[k]) / d[k];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 >= t1) return false;
    }
    return true;
}
const boxDist = (p, b) => Math.hypot(
    Math.max(0, Math.abs(p.x - b.center.x) - b.extent.x), Math.max(0, Math.abs(p.y - b.center.y) - b.extent.y),
    Math.max(0, Math.abs(p.z - b.center.z) - b.extent.z));
/** A block cell as a box. */
const cellBox = (c) => ({ center: { x: c.x + 0.5, y: c.y + 0.5, z: c.z + 0.5 }, extent: { x: 0.5, y: 0.5, z: 0.5 } });
/** The block at a point's cell is air (a marker there is not buried in this or a neighbouring block). */
const inAir = (q) => {
    try {
        return dim.getBlock({ x: Math.floor(q.x), y: Math.floor(q.y), z: Math.floor(q.z) })?.typeId === "minecraft:air";
    } catch {
        return false;
    }
};
/**
 * A hot-block marker the viewer can see whole (F49; the v0.2 walk: discs half sunk into lava and magma): HOT_LIFT off
 * the block — more than its disc's radius HOT_SIZE, over the centre of the struck face —, in an air cell, and the line
 * of sight eye → marker does not pass through the block.
 */
const inFrontOf = (eye, q, cell) => {
    const d = boxDist(q, cellBox(cell));
    return d > HOT_SIZE && d <= HOT_LIFT + 0.01 && inAir(q) && !segmentHitsBox(eye, q, cellBox(cell));
};
/** Markers that belong to a hot cell: within HOT_LIFT of it (and a little more). */
const nearCell = (q, cell) => boxDist(q, cellBox(cell)) <= HOT_LIFT + 0.05;
/**
 * A small hot block's marker (core hotPoint: fire, a torch, a lantern …): on a line of sight from the eye into the cell,
 * HOT_LIFT before the ray enters it.
 */
const onLineBefore = (eye, q, cell) => {
    const d = { x: q.x - eye.x, y: q.y - eye.y, z: q.z - eye.z }, n = Math.hypot(d.x, d.y, d.z);
    const u = { x: d.x / n, y: d.y / n, z: d.z / n };
    let t0 = 0, t1 = Infinity;
    for (const k of ["x", "y", "z"]) {
        if (Math.abs(u[k]) < 1e-12) { if (eye[k] < cell[k] || eye[k] > cell[k] + 1) return false; continue; }
        let ta = (cell[k] - eye[k]) / u[k], tb = (cell[k] + 1 - eye[k]) / u[k];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    return t0 <= t1 && Math.abs(t0 - n - HOT_LIFT) < 1e-4;
};
/**
 * A mob that does not walk away (slowness 255, as the thermal spike pinned them) and is an ADULT (F55: 5 % of spawned
 * cows are calves; ageable_grow_up now and once more after the entity's own spawn event). Pushed onto `list`.
 * @param {any[]} list @param {string} type @param {{x: number, y: number, z: number}} at the feet
 */
function pinnedMob(list, type, at) {
    const e = dim.spawnEntity(type, at);
    try { e.addEffect("slowness", 2400, { amplifier: 255, showParticles: false }); } catch { /* */ }
    const grow = () => { try { if (e.isValid) e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* not ageable */ } };
    grow();
    system.runTimeout(grow, 2);
    list.push(e);
    return e;
}
/**
 * Every emission of one thermal viewer, read right after the thermal tick that made it (the engine's tick wrapped): its
 * spawns (each names its candidate: core emitV2 Spawn.id), rays and the core's stats, and the script time of that tick.
 * stop() unwraps it (also call it in finally).
 * @param {any} T the thermal engine @param {string} id the viewer
 */
function watchEmissions(T, id) {
    const list = [];
    const orig = T.tick;
    let on = true;
    T.tick = (now) => {
        const e0 = T.stats.emissions;
        const t0 = Date.now();
        try {
            orig(now);
        } finally {
            const ms = Date.now() - t0;
            const v = T.viewer(id);
            if (on && v && T.stats.emissions > e0) list.push({ tick: now, ms, rays: v.rays, stats: v.lastStats, spawns: v.last.map((sp) => ({ ...sp })), served: new Map(v.served) });
        }
    };
    return { list, stop: () => { if (on) { T.tick = orig; on = false; } } };
}

// ── raise, the marker, the client state, Sneak ─────────────────────────────────
test("viewfinder: raise — a real press right after selecting the camera raises it: marker, locks, HUD, first person, FOV, overlay code, sound, status + hint, first-raise line; Sneak restores all of it", async () => {
    traceOn();
    scriptedStart();
    captureStart();
    try {
        const sim = await stander("filmcam_vf_raise", 4, 4);
        check("the capture of titles / actionbar / sounds works (the checks below are real)", proveCapture(sim));
        const chatOk = proveChat(sim);
        const permEvents = [];
        const offPerm = M.ctx.on("after.playerInputPermissionCategoryChange", (ev) => {
            if (ev.player?.id === sim.id) permEvents.push({ category: ev.category, enabled: ev.enabled, tick: system.currentTick });
        }, "e2e");
        const c0 = chats.length, t0 = CAPTURE.calls.length;
        camera(sim, { slot: 0, fresh: true }); // a /give camera: no data yet; selecting it fires the selection hint
        await sleep(1);
        sim.useItemInSlot(0);
        await waitFor(() => isUp(sim), 10, 1);
        check("a real press one tick after selecting the camera raises it (the location ring covers every player)", isUp(sim), state(sim));
        const m = markerOf(sim);
        check("the write-ahead marker: v1, locks [Movement, Jump, Sneak], every HUD element but TouchControls, title/fov/cam 1, dead 0",
            m && m.v === 1 && JSON.stringify(m.locks) === "[2,6,5]" && Array.isArray(m.hud) && m.hud.length === 12 && !m.hud.includes(3) &&
            m.title === 1 && m.fov === 1 && m.cam === 1 && m.dead === 0, m);
        check("marker.t is the session nonce", m && vfOf(sim)?.t === m.t, { t: m?.t, vf: vfOf(sim)?.t });
        check("Movement, Jump and Sneak locked", !enabled(sim, MOVEMENT) && !enabled(sim, JUMP) && !enabled(sim, SNEAK));
        const hud = hiddenHud(sim);
        check("the HUD hidden except TouchControls (the only way out on touch)", hud.length === 12 && !hud.includes(3), hud);
        const titles = captured(t0, sim.name, "title");
        check("the overlay code §f§c§1 (plain), stay 12000 ticks", titles.some((c) => c.value === VF_CODE.plain && c.options?.stayDuration === 12000), titles.map((c) => c.value));
        check(`first person set, the FOV of 1× (${fovForZoom(1)}°, the default slider) set — the calls returned`, traced(sim, "firstPerson").some((t) => t.ok) &&
            traced(sim, "setFov").some((t) => t.ok && t.arg === fovForZoom(1)), __vf.trace.filter((t) => t.player === sim.name).map((t) => `${t.op}:${t.ok}`));
        check("the raise sound item.spyglass.use (this player only)", captured(t0, sim.name, "sound").some((c) => c.value === "item.spyglass.use"));
        const hint = actionbarWith(t0, sim.name, "filmcam.msg.hint.keyboard");
        check("the raise shows the control hint of the input ALONE, one line (simulated players read KeyboardAndMouse; retail touch: a second line sat under the Aim / Shoot button)",
            hint.length > 0 && actionbarWith(t0, sim.name, "filmcam.msg.vf.status_nofilm").length === 0 && !JSON.stringify(hint.at(-1).value).includes("\\n"),
            captured(t0, sim.name, "actionbar").map((c) => c.value));
        const tFilm = CAPTURE.calls.length;
        M.ENGINE.viewfinder.refreshStatus(sim); // as B does after a film change
        const st = actionbarWith(tFilm, sim.name, "filmcam.msg.vf.status_nofilm");
        check("a film change replaces the hint at once with the status line 'Plain view ∙ 1× ∙ No film', alone",
            st.length > 0 && hasKey(st.at(-1).value, "filmcam.mode.plain") && !hasKey(st.at(-1).value, "filmcam.msg.hint.keyboard"), captured(tFilm, sim.name, "actionbar").map((c) => c.value));
        const tRoll = CAPTURE.calls.length;
        const rollSlot = filmRolls(sim, 1, 5);
        M.ENGINE.viewfinder.refreshStatus(sim);
        const ready = actionbarWith(tRoll, sim.name, "filmcam.vf.status_ready");
        check("a Film Roll in the inventory (it loads at the first shot): 'Plain view ∙ 1× ∙ Film: ready'", ready.length > 0 && hasKey(ready.at(-1).value, "filmcam.mode.plain"),
            captured(tRoll, sim.name, "actionbar").map((c) => c.value));
        sim.getComponent("minecraft:inventory").container.setItem(rollSlot, undefined);
        if (chatOk) check("the first raise ever: one chat line with the camera menu and the handbook, for the keyboard (Shift + right click: the input a simulated player reads)",
            chatWith(c0, sim.name, "filmcam.vf.hint.first_keyboard").length === 1 && chatWith(c0, sim.name, "filmcam.msg.hint.first").length === 0, chats.slice(c0).map((c) => c.message));
        else info("chat capture", "not provable on this server: the first-raise line is unit-tested only");
        const cam = handCam(sim);
        check("a fresh camera got its 8-character id at the first raise (the session's camId)", /^[0-9a-z]{8}$/.test(cam?.id ?? "") && cam.id === vfOf(sim)?.camId, cam);
        const status = M.ENGINE.viewfinder.status();
        check("ENGINE.viewfinder.status() names the photographer", status.raised >= 1 && status.names.includes(sim.name), status);
        await sleep(5);
        info("our own lock changes fired playerInputPermissionCategoryChange (F27 said none; BDS fires them the next tick)", permEvents);
        offPerm();
        check("…and they never lower the camera (recognised as our own, not a foreign /inputpermission)", isUp(sim), state(sim));

        const t1 = CAPTURE.calls.length;
        input.sneak(sim);
        await sleep(1);
        check("Sneak lowers: the marker deleted, the three locks back", restored(sim), state(sim));
        check("…the HUD reset (exactly our list)", hiddenHud(sim).length === 0, hiddenHud(sim));
        check("…the overlay hidden by the title §r", captured(t1, sim.name, "title").some((c) => c.value === TITLE_CLEAR));
        check("…the camera and the FOV cleared (the calls returned)", traced(sim, "camClear").some((t) => t.ok) && traced(sim, "fovClear").some((t) => t.ok));
        check("…the sound item.spyglass.stop_using", captured(t1, sim.name, "sound").some((c) => c.value === "item.spyglass.stop_using"));
        check("…the 'lowered by Sneak' mark set (Sneak + Aim raises instead of opening the menu until the next Sneak press)", typeof vfOf(sim)?.sneakAt === "number", vfOf(sim));
        check("the camera keeps its id and the mode/zoom of the raise", handCam(sim)?.id === cam?.id && handCam(sim)?.mode === "plain" && handCam(sim)?.zoom === 1, handCam(sim));
    } finally {
        traceOff();
    }
}, { nocheats: true });

// ── refusals ───────────────────────────────────────────────────────────────────
test("viewfinder: raise refused — walking, falling, in water, riding, a lock owned by someone else, each with its line and random.click 0.6; a Spectator gets nothing", async () => {
    captureStart();
    const home = { x: Z.x0 + 10.5, y: Y, z: Z.z0 + 4.5 };
    const pit = { x: Z.x0 + 22, z: Z.z0 + 4 };
    let cart;
    try {
        const sim = await stander("filmcam_vf_refuse", 10, 4);
        proveCapture(sim);
        camera(sim, { slot: 0 });
        await sleep(14);
        const expect = (reason, what) => {
            const t = CAPTURE.calls.length;
            M.ENGINE.viewfinder.raise(sim, {});
            const line = actionbarWith(t, sim.name, `filmcam.msg.refuse.${reason}`);
            const click = captured(t, sim.name, "sound").filter((c) => c.value === "random.click" && Math.abs((c.options?.pitch ?? 0) - 0.6) < 1e-6);
            check(`${what} → 'refuse.${reason}' + random.click 0.6, not raised, nothing written`, !isUp(sim) && line.length === 1 && click.length === 1 &&
                sim.getDynamicProperty(MARKER_KEY) === undefined, { raised: isUp(sim), lines: captured(t, sim.name, "actionbar").map((c) => c.value), click: click.length });
        };
        // walking
        if (typeof sim.moveRelative === "function") {
            sim.moveRelative(0, 1);
            await sleep(10);
            expect("still", "walking");
            sim.stopMoving();
        } else {
            for (let i = 0; i < 5; i++) { sim.teleport({ x: home.x + 0.1 * i, y: Y, z: home.z }); await sleep(2); }
            expect("still", "moved 0.1 per sample");
        }
        sim.teleport(home);
        await sleep(16);
        // falling (a teleported simulated player still reads isOnGround for ~3 ticks)
        sim.teleport({ x: home.x, y: Y + 6, z: home.z });
        await waitFor(() => !sim.isOnGround, 20, 1);
        expect("air", "falling");
        await waitFor(() => sim.isOnGround, 60, 2);
        sim.teleport(home);
        await sleep(16);
        // in water: a 1×1 pit two blocks deep (contained: no flowing water in the zone)
        dim.setBlockType({ x: pit.x, y: Y - 1, z: pit.z }, "minecraft:water");
        dim.setBlockType({ x: pit.x, y: Y - 2, z: pit.z }, "minecraft:water");
        sim.teleport({ x: pit.x + 0.5, y: Y - 2, z: pit.z + 0.5 });
        await sleep(12);
        expect("water", "in water");
        sim.teleport(home);
        await sleep(16);
        // riding
        cart = dim.spawnEntity("minecraft:minecart", { x: home.x + 2, y: Y, z: home.z });
        await sleep(2);
        const rideable = cart.getComponent("minecraft:rideable");
        const rode = rideable?.addRider(sim) === true;
        await sleep(6);
        if (check("the simulated player sits in a minecart (addRider)", rode && sim.getComponent("minecraft:riding") !== undefined, { rode })) expect("ride", "riding a minecart");
        try { rideable?.ejectRider(sim); } catch { /* */ }
        try { cart.remove(); } catch { /* */ }
        cart = undefined;
        sim.teleport(home);
        await sleep(16);
        // a lock owned by someone else (another add-on, /inputpermission)
        sim.inputPermissions.setPermissionCategory(JUMP, false);
        expect("locked", "Jump locked by someone else");
        sim.inputPermissions.setPermissionCategory(JUMP, true);
        // a Spectator: silently nothing
        sim.setGameMode(GameMode.Spectator);
        await sleep(4);
        const t = CAPTURE.calls.length;
        M.ENGINE.viewfinder.raise(sim, {});
        check("a Spectator: not raised, no line, no sound", !isUp(sim) && captured(t, sim.name, "actionbar").length === 0 && captured(t, sim.name, "sound").length === 0);
        sim.setGameMode(GameMode.Survival);
    } finally {
        try { cart?.remove(); } catch { /* */ }
        try {
            dim.setBlockType({ x: pit.x, y: Y - 1, z: pit.z }, "minecraft:grass_block");
            dim.setBlockType({ x: pit.x, y: Y - 2, z: pit.z }, "minecraft:dirt");
        } catch { /* */ }
    }
}, { nocheats: true });

// ── exits ──────────────────────────────────────────────────────────────────────
test("viewfinder: exits — Jump, slot change, the camera dropped, damage, moving, dimension (event and real), Spectator, riding, a foreign lock, release, fix, the held check: each lowers by its own path and restores; night vision goes with every lower", async () => {
    traceOn();
    captureStart();
    const home = { x: Z.x0 + 4.5, y: Y, z: Z.z0 + 12.5 };
    let cart;
    try {
        const sim = await stander("filmcam_vf_exits", 4, 12);
        proveCapture(sim);
        const inv = sim.getComponent("minecraft:inventory").container;
        const ready = async (mode = "plain") => {
            if (sim.getGameMode() !== GameMode.Survival) sim.setGameMode(GameMode.Survival);
            const held = inv.getItem(0);
            if (held?.typeId !== "filmcam:camera" || parseCam(held.getDynamicProperty("filmcam:cam"))?.mode !== mode) camera(sim, { slot: 0, mode });
            if (sim.selectedSlotIndex !== 0) sim.selectedSlotIndex = 0;
            sim.teleport(home, { dimension: dim });
            await sleep(14);
        };
        /** The paths that lowered the camera since trace index i0 (vf_engine: "<event type>:<reason>"). */
        const pathSince = (i0) => __vf.trace.slice(i0).filter((t) => t.player === sim.name && t.op === "lowered").map((t) => t.arg);
        // [name, act, message key, cleanup, the lowering path(s) that prove the specific handler, the camera's mode]
        const cases = [
            ["Jump", () => input.jump(sim), undefined, undefined, ["button:jump"]],
            ["a hotbar slot change", () => { sim.selectedSlotIndex = 3; }, undefined, undefined, ["exit:slot"]],
            ["the camera dropped", () => sim.dropSelectedItem(), undefined, () => clearItems(sim.location), ["exit:drop"]],
            ["damage", () => sim.applyDamage(2), "filmcam.msg.lowered.hurt", undefined, ["hurt:hurt"]],
            ["moving 0.6 blocks", () => sim.teleport({ x: home.x + 0.6, y: Y, z: home.z }), "filmcam.msg.lowered.moved", undefined, ["tick:moved"]],
            ["a dimension change (the event)", () => M.ctx.emit("after.playerDimensionChange", { player: sim, fromDimension: dim, toDimension: dim, fromLocation: home, toLocation: home }), undefined, undefined, ["exit:dimension"]],
            // a real one (a portal, a /tp): the event, or the 5-tick held check's dimension test if the event comes late
            ["a real dimension change (teleported onto the Nether roof)", () => sim.teleport({ x: home.x, y: 128, z: home.z }, { dimension: world.getDimension("nether") }), undefined,
                () => sim.teleport(home, { dimension: dim }), ["exit:dimension", "tick:dimension"]],
            ["Spectator", () => sim.setGameMode(GameMode.Spectator), undefined, undefined, ["exit:spectator"]],
            ["riding", () => {
                cart = dim.spawnEntity("minecraft:minecart", home);
                cart.getComponent("minecraft:rideable")?.addRider(sim);
            }, undefined, () => {
                try { cart?.getComponent("minecraft:rideable")?.ejectRider(sim); } catch { /* */ }
                try { cart?.remove(); } catch { /* */ }
                cart = undefined;
            }, ["exit:riding"]],
            ["release (/filmcam:release)", () => check("release answers true for a raised camera", M.ENGINE.viewfinder.release(sim) === true), undefined, undefined, ["exit:release"]],
            ["fix (/filmcam:fix with a live session)", () => check("fix answers 'session'", M.ENGINE.viewfinder.fix(sim) === "session"), undefined, undefined, ["exit:fix"]],
            ["the 5-tick held check (the camera replaced in the hand)", () => inv.setItem(0, new ItemStack("minecraft:stick", 1)), undefined, undefined, ["tick:slot"]],
            // off the 20-tick NV poll: these two lowers once left our night vision on for the rest of its 613 ticks
            ["moving 0.6 blocks in night view", () => sim.teleport({ x: home.x + 0.6, y: Y, z: home.z }), "filmcam.msg.lowered.moved", undefined, ["tick:moved"], "night"],
            ["the 5-tick held check in thermal view", () => inv.setItem(0, new ItemStack("minecraft:stick", 1)), undefined, undefined, ["tick:slot"], "thermal"],
        ];
        for (const [name, act, msgKey, after, paths, mode = "plain"] of cases) {
            await ready(mode);
            if (!check(`${name}: raised first`, raiseNow(sim), state(sim))) continue;
            if (mode !== "plain") check(`${name}: our night vision on`, (nvOf(sim)?.d ?? 0) > NV_SIG - 5, nvOf(sim));
            await sleep(2);
            const t = CAPTURE.calls.length, i0 = __vf.trace.length;
            act();
            await waitFor(() => !isUp(sim), 20, 1);
            check(`${name} lowers and restores (marker gone, locks back)`, restored(sim), state(sim));
            const path = pathSince(i0);
            check(`${name}: lowered by its own handler (${paths.join(" or ")}), not by a later safety net`, path.length === 1 && paths.includes(path[0]), path);
            if (msgKey) check(`${name}: the line '${msgKey}'`, actionbarWith(t, sim.name, msgKey).length >= 1, captured(t, sim.name, "actionbar").map((c) => c.value));
            if (mode !== "plain") check(`${name}: our night vision removed with the lower (a tick without the NV poll)`, nvOf(sim) === null, nvOf(sim));
            if (after) after();
        }
        // someone else's /inputpermission while raised (our own lock changes fire the same event): a category we never
        // lock (Camera) lowers, and their change stays
        await ready();
        if (check("foreign lock: raised first", raiseNow(sim))) {
            await sleep(2);
            const i0 = __vf.trace.length;
            cmd(`inputpermission set @a[name=${sim.name}] camera disabled`);
            await waitFor(() => !isUp(sim), 20, 1);
            check("a foreign /inputpermission (Camera) while raised lowers and restores ours", restored(sim), state(sim));
            check("…by the lock-change path", pathSince(i0).join() === "foreignLock:foreignLock", pathSince(i0));
            check("…and leaves their change alone (Camera stays disabled)", enabled(sim, CAMERA_LOCK) === false);
            cmd(`inputpermission set @a[name=${sim.name}] camera enabled`);
        }
        // Movement given back while raised: lowered, and nothing of ours stays locked (the old path dropped the category
        // from the marker first — with a late own event that left Movement disabled and the marker gone)
        await ready();
        if (check("Movement given back: raised first", raiseNow(sim))) {
            await sleep(2);
            cmd(`inputpermission set @a[name=${sim.name}] movement enabled`);
            await waitFor(() => !isUp(sim), 20, 1);
            check("/inputpermission … movement enabled while raised lowers; Movement, Jump and Sneak enabled, the marker gone", restored(sim), state(sim));
        }
        // a re-lock of one of our categories can't be told from our own lock event: ignored (stays raised); our lower
        // re-enables it (the spec §18 limit)
        await ready();
        if (check("re-lock: raised first", raiseNow(sim))) {
            await sleep(2);
            let seen = 0;
            const off = M.ctx.on("after.playerInputPermissionCategoryChange", (ev) => {
                if (ev.player?.id === sim.id && ev.category === JUMP && ev.enabled === false) seen++;
            }, "e2e");
            cmd(`inputpermission set @a[name=${sim.name}] jump disabled`);
            await sleep(3);
            off();
            if (seen > 0) check("a re-lock of Jump while raised (BDS reports it) keeps the camera raised", isUp(sim), state(sim));
            else info("re-lock", "BDS reports no event for a lock that does not change: nothing to test here (unit-tested)");
            input.jump(sim);
            await sleep(2);
            check("…and the lower leaves nothing locked", restored(sim), state(sim));
        }
        check("release / fix of a lowered camera: false / not 'session'", M.ENGINE.viewfinder.release(sim) === false && M.ENGINE.viewfinder.fix(sim) !== "session");
    } finally {
        try { cart?.remove(); } catch { /* */ }
        clearItems(home);
        traceOff();
    }
}, { nocheats: true });

// ── death, respawn, the safety nets ────────────────────────────────────────────
test("viewfinder: death — a lethal hit runs the death path (client steps, marker kept with dead = 1); the respawn passes restore it (+2 keep, +40 delete) and never give the night-vision potion back", async () => {
    const home = { x: Z.x0 + 12.5, y: Y, z: Z.z0 + 12.5 };
    traceOn();
    try {
        const sim = await stander("filmcam_vf_death", 12, 12);
        camera(sim, { slot: 0, mode: "night" });
        await sleep(14);
        // a 10-second potion of the player's own: ≤ 300 left, so ours takes over and the marker remembers it (prev)
        sim.addEffect("night_vision", 200, { amplifier: 0, showParticles: false });
        check("raised in the night mode", raiseNow(sim));
        const nv0 = nvOf(sim), m0 = markerOf(sim);
        check("ours took over the short potion (613, amplifier 0); the marker remembers the potion (nv.own 1, prev ≈ 200)",
            nv0 && nv0.a === 0 && nv0.d > NV_SIG - 5 && nv0.d <= NV_SIG && m0?.nv?.own === 1 && m0?.nv?.prev?.d > 150 && m0?.nv?.prev?.d <= 200, { nv0, nv: m0?.nv });
        sim.applyDamage(1000);
        await waitFor(() => !isUp(sim), 20, 1);
        const m = markerOf(sim);
        check("the lethal hit lowers as a death: marker kept with dead = 1, the client steps done (locks back)", !isUp(sim) && m?.dead === 1 &&
            enabled(sim, MOVEMENT) && enabled(sim, JUMP) && enabled(sim, SNEAK), state(sim));
        await sleep(25);
        check("the watchdog leaves a dead player's marker alone", markerOf(sim)?.dead === 1);
        // give the +2 pass something to restore, so its work is visible: Movement (listed in the marker) disabled
        // again and the paper doll (HUD 0, listed) hidden again while the player is dead
        sim.inputPermissions.setPermissionCategory(MOVEMENT, false);
        sim.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [0]);
        await sleep(1);
        check("setup: Movement disabled and the paper doll hidden again on the dead player", !enabled(sim, MOVEMENT) && hiddenHud(sim).includes(0), state(sim));
        const spawnAt0 = M.ctx.sessionOf(sim.id)?.a?.spawnAt;
        const iSpawn = __vf.trace.length;
        let respawned = true;
        try { sim.respawn(); } catch (e) { respawned = false; info("respawn", String(e)); }
        await sleep(1);
        if (M.ctx.sessionOf(sim.id)?.a?.spawnAt === spawnAt0) {
            info("playerSpawn", `no spawn event within a tick of the respawn (respawned: ${respawned}): replayed`);
            M.ctx.emit("after.playerSpawn", { player: sim, initialSpawn: false });
        }
        // before the +2 pass: an effect with ours' exact signature (the remainder ours would have now), as if ours had
        // survived the death — the pass removes it as ours and, after a death, must NOT give the potion back (≈ 170 left)
        const at = markerOf(sim)?.nv?.at;
        if (typeof at === "number") sim.addEffect("night_vision", NV_SIG - (system.currentTick - at), { amplifier: 0, showParticles: false });
        await sleep(4);
        const pass2 = __vf.trace.slice(iSpawn).filter((t) => t.player === sim.name);
        check("+2 (keep): the pass ran the restore (unlock Movement, HUD reset, ours removed) and kept the marker",
            pass2.some((t) => t.op === "unlock" && t.arg === MOVEMENT && t.ok) && pass2.some((t) => t.op === "hudReset" && t.ok) &&
            pass2.some((t) => t.op === "nvRemove" && t.ok) && !pass2.some((t) => t.op === "markerDelete") && sim.getDynamicProperty(MARKER_KEY) !== undefined,
            pass2.map((t) => `${t.op}:${t.ok}`));
        check("+2: Movement enabled and the paper doll shown again", enabled(sim, MOVEMENT) && !hiddenHud(sim).includes(0), state(sim));
        check("+2: the potion's remainder NOT given back after a death (no night vision at all)", typeof at === "number" && nvOf(sim) === null &&
            !pass2.some((t) => t.op === "nvAdd"), { at, nv: nvOf(sim) });
        await sleep(40);
        check("+40: the marker deleted", sim.getDynamicProperty(MARKER_KEY) === undefined, state(sim));
        check("no night vision after the passes", nvOf(sim) === null && !__vf.trace.slice(iSpawn).some((t) => t.player === sim.name && t.op === "nvAdd"), nvOf(sim));
    } finally {
        clearItems(home, 12);
        traceOff();
    }
}, { nocheats: true });

test("viewfinder: restoreIfStale — a marker on a fresh simulated player is restored by the initialSpawn passes (+2 keep, +40 delete); the watchdog restores one with no session; /filmcam:fix restores a marker or only clears the title", async () => {
    const sim = await stander("filmcam_vf_stale", 20, 12);
    const m = planMarker({ t: 5, camId: "abcd1234", locks: [MOVEMENT, JUMP, SNEAK], hud: [0, 1, 2, 4, 5], nv: undefined });
    sim.setDynamicProperty(MARKER_KEY, serializeMarker(m));
    for (const c of [MOVEMENT, JUMP, SNEAK]) sim.inputPermissions.setPermissionCategory(c, false);
    sim.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [0, 1, 2, 4, 5]);
    M.ctx.emit("after.playerSpawn", { player: sim, initialSpawn: true });
    await sleep(4);
    check("+2 (keep): the locks and the HUD restored, the marker kept", enabled(sim, MOVEMENT) && enabled(sim, JUMP) && enabled(sim, SNEAK) &&
        hiddenHud(sim).length === 0 && sim.getDynamicProperty(MARKER_KEY) !== undefined, state(sim));
    await sleep(40);
    check("+40: the marker deleted", sim.getDynamicProperty(MARKER_KEY) === undefined, state(sim));

    sim.setDynamicProperty(MARKER_KEY, serializeMarker(m));
    sim.inputPermissions.setPermissionCategory(MOVEMENT, false);
    await waitFor(() => sim.getDynamicProperty(MARKER_KEY) === undefined, 30, 1);
    check("the 20-tick watchdog restores a marker that has no live session", sim.getDynamicProperty(MARKER_KEY) === undefined && enabled(sim, MOVEMENT), state(sim));

    sim.setDynamicProperty(MARKER_KEY, serializeMarker(planMarker({ t: 6, camId: "x", locks: [MOVEMENT], hud: [], nv: undefined })));
    sim.inputPermissions.setPermissionCategory(MOVEMENT, false);
    const r1 = M.ENGINE.viewfinder.fix(sim);
    check("/filmcam:fix with a stored marker → 'marker': exactly its restore", r1 === "marker" && enabled(sim, MOVEMENT) && sim.getDynamicProperty(MARKER_KEY) === undefined, { r1, ...state(sim) });
    sim.inputPermissions.setPermissionCategory(JUMP, false); // someone else's lock: fix must never lift it
    const r2 = M.ENGINE.viewfinder.fix(sim);
    check("/filmcam:fix without a marker → 'title' only; another add-on's lock stays", r2 === "title" && !enabled(sim, JUMP), { r2 });
    sim.inputPermissions.setPermissionCategory(JUMP, true);
}, { nocheats: true });

// ── the joystick, modes, night vision, thermal ─────────────────────────────────
test("viewfinder: the joystick — one zoom step per push with the FOV of each zoom; plain → night → thermal with the overlay codes, our night vision, heat markers on the viewer's side of a mob; a frame commit keeps the camera raised", async () => {
    traceOn();
    captureStart();
    const recs = [];
    let cow, magma;
    const origSP = Player.prototype.spawnParticle;
    try {
        const sim = await stander("filmcam_vf_joy", 4, 20);
        proveCapture(sim);
        const lc = loadedCamera(sim, { shot: 2, slot: 0 });
        await sleep(14);
        check("raised (a camera with 2 frames)", raiseNow(sim));
        const push = async (v) => {
            input.stick(sim, { x: 0, y: 0 });
            await sleep(2);
            input.stick(sim, v);
            await sleep(3);
        };
        const fovSet = (z) => traced(sim, "setFov").some((t) => t.ok && Math.abs(t.arg - fovForZoom(z)) < 1e-6);
        const tz = CAPTURE.calls.length;
        await push({ x: 0, y: 0.8 });
        await sleep(4); // held: no repeat
        check("stick forward: 1.5× (FOV 42.10°), one step per push", vfOf(sim)?.zoom === 1.5 && fovSet(1.5), { zoom: vfOf(sim)?.zoom });
        const firstZoom = actionbarWith(tz, sim.name, "filmcam.msg.vf.status");
        check("the first zoom step replaced the control hint at once with the status line alone ('Plain view ∙ 1.5× ∙ Film: 2/12')",
            firstZoom.length > 0 && firstZoom.every((c) => !hasKey(c.value, "filmcam.msg.hint.keyboard")), captured(tz, sim.name, "actionbar").map((c) => c.value));
        await push({ x: 0, y: 0.8 });
        check("again: 2× (FOV 32.20°, above the 30° floor)", vfOf(sim)?.zoom === 2 && fovSet(2), vfOf(sim)?.zoom);
        await push({ x: 0, y: 0.8 });
        check("at the top (no telephoto in v0.1): stays 2×", vfOf(sim)?.zoom === 2);
        await push({ x: 0, y: -0.8 });
        check("stick back: 1.5×", vfOf(sim)?.zoom === 1.5);
        const t0 = CAPTURE.calls.length;
        await push({ x: -0.8, y: 0 });
        check("stick right: the next mode, night (overlay §f§c§2)", vfOf(sim)?.mode === "night" && captured(t0, sim.name, "title").some((c) => c.value === VF_CODE.night));
        const nv = nvOf(sim);
        check("…with our night vision (613, amplifier 0, no particles)", nv && nv.a === 0 && nv.d > NV_SIG - 10 && nv.d <= NV_SIG, nv);

        const eye0 = sim.getHeadLocation();
        // an adult that does not walk (pinnedMob: slowness 255, grown up): in a full run of 2026-12-17 the cow walked 0.4
        // east, its lines of sight went through the magma block and 3 of 22 markers were x-rayed in front of the magma's
        // West face (pulled toward the eye on that oblique face) — the product right, the scene not still
        cow = pinnedMob([], "minecraft:cow", { x: eye0.x, y: Y, z: eye0.z + 4 });
        // a hot block at eye height beside the cow's lines of sight: cell x 69, z 22 — every line to the pinned cow's box
        // (x ≤ 68.95 at z 24.05) passes x ≤ 68.82 there
        magma = { x: Math.floor(eye0.x) + 1, y: Y + 1, z: Math.floor(eye0.z) + 2 };
        dim.setBlockType(magma, "minecraft:magma");
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID) recs.push({ name: this.name, loc: { x: loc.x, y: loc.y, z: loc.z }, box: cow?.isValid ? cow.getAABB() : null, eye: this.getHeadLocation(), tick: system.currentTick });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        const t1 = CAPTURE.calls.length;
        await push({ x: -0.8, y: 0 });
        check("again: thermal (overlay §f§c§3)", vfOf(sim)?.mode === "thermal" && captured(t1, sim.name, "title").some((c) => c.value === VF_CODE.thermal));
        await sleep(30); // the hot-block grid: 4 ticks of rays once a second, then markers every second emission
        const th = __vf.engine?.thermal;
        const v = th?.viewer(sim.id);
        info("thermal engine", { stats: th?.stats, level: th?.level(), viewer: v && { start: v.start, cands: (v.cands ?? []).map((c) => [c.id, c.heat, Math.round(c.dist * 10) / 10]), hot: v.hot.length, demand: v.demand }, recs: recs.length, cow: cow?.isValid });
        const atMagma = recs.filter((r) => r.name === sim.name && nearCell(r.loc, magma));
        const badMagma = atMagma.filter((r) => !inFrontOf(r.eye, r.loc, magma));
        check("the hot-block grid: markers HOT_LIFT off the magma block's face on the viewer's side (the whole disc outside the block, the line of sight clear)",
            atMagma.length >= 1 && badMagma.length === 0, { n: atMagma.length, bad: badMagma.slice(0, 3), hot: __vf.engine?.thermal?.viewer(sim.id)?.hot?.length });
        const mine = recs.filter((r) => r.name === sim.name && r.box && !nearCell(r.loc, magma));
        check("heat markers spawned for the viewer (player.spawnParticle filmcam:heat)", mine.length >= 4, mine.length);
        check("the cow is an adult (extent.y 0.65; a calf's half-size box gets fewer marker points an emission)", cow.isValid && cow.getAABB().extent.y > 0.6, cow.isValid ? cow.getAABB().extent : "gone");
        const bad = mine.filter((r) => boxDist(r.loc, r.box) === 0 || boxDist(r.loc, r.box) > SURFACE_GAP + 0.01 || segmentHitsBox(r.eye, r.loc, r.box));
        check("every marker sits just outside the cow's box (read in the marker's own tick) on the side facing the viewer (retail P2: inside points were hidden)", mine.length > 0 && bad.length === 0,
            { bad: bad.slice(0, 3), n: mine.length });
        const cb = cow.getAABB();
        check("the pinned cow stayed put (its box centre within 0.1 of where it was spawned: no line of sight crosses the magma block)",
            Math.abs(cb.center.x - eye0.x) < 0.1 && Math.abs(cb.center.z - (eye0.z + 4)) < 0.1, cb.center);
        check("the status line follows the mode and zoom ('Thermal view ∙ 1.5× ∙ Film: 2/12')", actionbarWith(t1, sim.name, "filmcam.mode.thermal").some((c) => hasKey(c.value, "filmcam.msg.vf.status")));

        // B's frame commit while raised: the camera's data rewritten (fires playerInventoryItemChange, F32) + refreshStatus
        const t2 = CAPTURE.calls.length;
        M.ctx.items.updateCam(M.ctx.items.mainhand(sim), (c) => ({ ...c, film: { ...c.film, n: 3, m: `${c.film.m}t1` } }));
        M.ENGINE.viewfinder.refreshStatus(sim);
        await sleep(12);
        check("a frame commit (camera data rewritten, refreshStatus) keeps the camera raised and shows the new count", isUp(sim) &&
            actionbarWith(t2, sim.name, "filmcam.msg.vf.status").some((c) => JSON.stringify(c.value).includes('"text":"3"')), captured(t2, sim.name, "actionbar").map((c) => c.value));
        check("a 40-tick raise outlives the spawn passes and the watchdog (a live session is never restored)", isUp(sim) && markerOf(sim)?.camId === lc.camId);

        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
        check("our night vision removed at the lower", nvOf(sim) === null, nvOf(sim));
        const cam = handCam(sim);
        check("mode and zoom stored on the camera at the lower (thermal, 1.5×), the film kept", cam?.mode === "thermal" && cam?.zoom === 1.5 && cam?.film?.n === 3, cam);
        const n = recs.filter((r) => r.name === sim.name).length;
        await sleep(10);
        check("no heat markers after the lower", recs.filter((r) => r.name === sim.name).length === n);
    } finally {
        Player.prototype.spawnParticle = origSP;
        try { cow?.remove(); } catch { /* */ }
        try { if (magma) dim.setBlockType(magma, "minecraft:air"); } catch { /* */ }
        traceOff();
    }
}, { nocheats: true });

test("viewfinder: thermal hot blocks (F49; the v0.2 walk: discs half sunk) — markers on the side the viewer sees, HOT_LIFT off the face, the whole disc outside the block: a lava pool and a magma floor in the ground (Up face), a magma block standing on it (East / Up faces)", async () => {
    // the photographer at (80.5, 20.5) looks south (teleported with a 40° pitch, which a simulated player's head did not
    // keep on BDS 1.26.66.1): the hot cells lie 2.5–3.5 blocks ahead, where the 16×12 grid sees each of them at any pitch
    // 0–45° (checked offline with core hotGridRays). faceLocation is the fractional part of the hit for solid blocks
    // (East / Up / South read 0, not 1) and (0,0,0) for liquids (F49, BDS 1.26.70.3 and 1.26.66.1): the old point
    // block.location + faceLocation lay inside the block, so these markers were buried — the retail walk saw none.
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 20;
    // (each hot cell at least a block from the others, so a marker within 0.25 of a cell is that cell's)
    const lava = { x: X0, y: Y - 1, z: Z0 + 3 }, floor = { x: X0 + 2, y: Y - 1, z: Z0 + 3 };
    const block = { x: X0 - 2, y: Y, z: Z0 + 3 }, cover = { x: X0 - 2, y: Y, z: Z0 + 2 };
    const recs = [];
    const origSP = Player.prototype.spawnParticle;
    const was = {};
    try {
        const sim = spawnSim("filmcam_vf_hot", X0, Z0, 0);
        sim.teleport({ x: X0 + 0.5, y: Y, z: Z0 + 0.5 }, { dimension: dim, rotation: { x: 40, y: 0 } });
        for (const [k, c] of Object.entries({ lava, floor })) was[k] = dim.getBlock(c)?.typeId;
        dim.setBlockType(lava, "minecraft:lava");
        dim.setBlockType(floor, "minecraft:magma");
        dim.setBlockType(block, "minecraft:magma");
        dim.setBlockType(cover, "minecraft:stone"); // the standing block's north side covered: its East and Up faces show
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(14);
        // the raw hits behind F49 on this server (evidence only: the engine no longer reads faceLocation)
        const eye0 = sim.getHeadLocation();
        const probe = (target) => {
            const d = { x: target.x - eye0.x, y: target.y - eye0.y, z: target.z - eye0.z };
            const n = Math.hypot(d.x, d.y, d.z);
            try {
                const h = dim.getBlockFromRay(eye0, { x: d.x / n, y: d.y / n, z: d.z / n }, { maxDistance: 12, includeLiquidBlocks: true, includePassableBlocks: true });
                return h && { block: h.block.typeId, at: h.block.location, face: String(h.face), faceLocation: h.faceLocation };
            } catch (e) {
                return String(e);
            }
        };
        info("F49 raw ray hits (faceLocation as this server reports it)", {
            lavaTop: probe({ x: lava.x + 0.5, y: lava.y + 1, z: lava.z + 0.5 }), magmaTop: probe({ x: floor.x + 0.5, y: floor.y + 1, z: floor.z + 0.5 }),
            magmaEast: probe({ x: block.x + 1, y: block.y + 0.5, z: block.z + 0.5 }),
        });
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID && this.name === sim.name) recs.push({ loc: { x: loc.x, y: loc.y, z: loc.z }, eye: this.getHeadLocation(), tick: system.currentTick });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        const throws0 = __vf.engine?.thermal?.stats?.rayThrows ?? 0; // the stats count since the server started
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        await sleep(45); // two hot-grid cycles (4 ticks of rays each second) and their emissions
        const th = __vf.engine?.thermal;
        info("thermal engine", { stats: th?.stats, hot: th?.viewer(sim.id)?.hot?.map((h) => [h.key, Math.round(h.dist * 100) / 100]), recs: recs.length,
            rotation: sim.getRotation(), view: sim.getViewDirection(), eye: sim.getHeadLocation() });
        for (const [name, c, face] of [
            ["the lava pool (a liquid: faceLocation 0,0,0)", lava, (q) => q.y > lava.y + 1],
            ["the magma floor (its Up face)", floor, (q) => q.y > floor.y + 1],
            ["the standing magma block (its East / Up faces)", block, (q) => q.x > block.x + 1 || q.y > block.y + 1],
        ]) {
            const near = recs.filter((r) => nearCell(r.loc, c));
            const bad = near.filter((r) => !inFrontOf(r.eye, r.loc, c) || !face(r.loc));
            check(`${name}: heat markers ${HOT_LIFT} off it (the disc's radius ${HOT_SIZE}: none of it in the block), in the air on the face the viewer sees, the line of sight clear`, near.length >= 1 && bad.length === 0,
                { n: near.length, bad: bad.slice(0, 3), cell: c });
        }
        check("no ray threw during this view (every grid ray hit the floor inside the ticking area)", th !== undefined && th.stats.rayThrows === throws0, { throws0, stats: th?.stats });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        Player.prototype.spawnParticle = origSP;
        try { dim.setBlockType(block, "minecraft:air"); } catch { /* */ }
        try { dim.setBlockType(cover, "minecraft:air"); } catch { /* */ }
        try { dim.setBlockType(lava, was.lava ?? "minecraft:grass_block"); } catch { /* */ }
        try { dim.setBlockType(floor, was.floor ?? "minecraft:grass_block"); } catch { /* */ }
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 x-ray (owner wish 6) — a cow and a standing player behind a 1-block wall show just in front of its near face, dimmed; a sneaking or invisible player does not; a cow behind a 5-block hill does not; a far cow behind a high wall at 29 blocks does not, over a low wall its back shows bright, in the open it is one blob 16 blocks out", async () => {
    // the viewer at (80.5, 1.5) looks south; each phase builds its own blocks (removed in finally) and waits for the
    // candidate refresh (10 ticks) before it reads the markers recorded from Player.spawnParticle
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const recs = [];
    const origSP = Player.prototype.spawnParticle;
    const mobs = [];
    const fills = [];
    const fill = (x0, y0, z0, x1, y1, z1, block) => {
        if (block !== "air") fills.push([x0, y0, z0, x1, y1, z1]);
        cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${block}`);
    };
    /**
     * A mob at a block's centre that does not walk away (slowness 255, as the spike pinned them) — always an ADULT: the
     * vanilla spawn event makes 5 % of the cows calves (cow.json minecraft:entity_spawned: weight 95 adult / 5 baby,
     * scale 0.5), and a calf's back does not clear the 1-block wall of phase 3 (its top aim passes 0.27 below the wall's
     * top: no marker at all — the one failed run in four on 2026-12-13). ageable_grow_up drops the baby group.
     */
    const pinned = (type, x, z) => {
        const e = dim.spawnEntity(type, { x: x + 0.5, y: Y, z: z + 0.5 });
        try { e.addEffect("slowness", 2400, { amplifier: 255, showParticles: false }); } catch { /* */ }
        // now, and once more after the entity's own spawn event has surely run (every phase reads ≥ 14 ticks later)
        const grow = () => { try { if (e.isValid) e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* no such event: not ageable */ } };
        grow();
        system.runTimeout(grow, 2);
        mobs.push(e);
        return e;
    };
    let F;
    try {
        const sim = spawnSim("filmcam_vf_xray", X0, Z0, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(14);
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID && this.name === sim.name) recs.push({ loc: { x: loc.x, y: loc.y, z: loc.z }, tick: system.currentTick, fbox: F?.isValid ? F.getAABB() : null });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        const eye = sim.getHeadLocation();
        const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
        const len = (v) => Math.hypot(v.x, v.y, v.z);
        const angle = (a, b) => Math.acos(Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (len(a) * len(b))));
        /** Markers since `from` on the line of sight toward a box (within its angular radius + a margin). */
        const toward = (from, box) => recs.slice(from).filter((r) => {
            const c = sub(box.center, eye);
            return angle(sub(r.loc, eye), c) <= Math.atan(len(box.extent) / len(c)) + 0.03;
        });
        const th = () => __vf.engine?.thermal;
        const throws0 = th()?.stats?.losThrows ?? 0;

        // ── phase 1: a 1-block stone wall at z 7 (x 74..87, 4 high); a cow and a standing player 4.5 blocks behind it
        fill(X0 - 6, Y, Z0 + 6, X0 + 7, Y + 3, Z0 + 6, "stone");
        const cow = pinned("minecraft:cow", X0 - 3, Z0 + 10);
        const friend = spawnSim("filmcam_vf_xray_b", X0 + 4, Z0 + 10, 180);
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        await sleep(20);
        let from = recs.length;
        await sleep(15);
        const wallZ = Z0 + 6;
        const cowM = toward(from, cow.getAABB()), friendM = toward(from, friend.getAABB());
        const inFrontOfWall = (r) => r.loc.z < wallZ && r.loc.z >= wallZ - OCC_PULL - 0.1;
        info("phase 1", { cow: cowM.length, friend: friendM.length, all: recs.length - from, stats: th()?.stats, cands: (th()?.viewer(sim.id)?.cands ?? []).map((c) => [c.id, c.heat, Math.round(c.dist * 10) / 10]) });
        check("the cow behind the wall: markers just in front of the wall's near face (z 7 − 0.15), on its line of sight", cowM.length >= 3 && cowM.every(inFrontOfWall), cowM.slice(0, 4).map((r) => r.loc));
        check("a standing player behind the wall: markers on the wall too (players like mobs, through walls when not sneaking)", friendM.length >= 3 && friendM.every(inFrontOfWall), friendM.slice(0, 4).map((r) => r.loc));
        const last = th()?.viewer(sim.id)?.last ?? [];
        const dimmedNow = last.filter((sp) => sp.z < wallZ && sp.z > wallZ - 0.5);
        check("…drawn at 75 % brightness (the viewer's last emission)", dimmedNow.length > 0 && dimmedNow.every((sp) => Math.abs(sp.rgb[0] - OCC_DIM) < 1e-9), dimmedNow.slice(0, 3).map((sp) => sp.rgb));
        check("occluded aims counted, reverse rays cached, no ray threw", (th()?.stats?.occluded ?? 0) > 0 && (th()?.stats?.cachedSpans ?? 0) > 0 && th()?.stats?.losThrows === throws0, th()?.stats);
        friend.isSneaking = true;
        await sleep(12);
        from = recs.length;
        await sleep(15);
        check("the player sneaks: not seen through the wall (the cow still is)", toward(from, friend.getAABB()).length === 0 && toward(from, cow.getAABB()).length > 0,
            { friend: toward(from, friend.getAABB()).length, sneaking: friend.isSneaking });
        friend.isSneaking = false;
        friend.addEffect("invisibility", 600, { showParticles: false });
        await sleep(14);
        from = recs.length;
        await sleep(15);
        check("an invisible player: never (also not through the wall)", toward(from, friend.getAABB()).length === 0, toward(from, friend.getAABB()).length);
        try { friend.remove(); } catch { /* */ }
        try { cow.remove(); } catch { /* */ }

        // ── phase 2: a 5-block stone hill (z 7..11, 4 high) right before a cow: the span is 5 > 3 — hidden
        fill(X0 - 6, Y, Z0 + 6, X0 + 7, Y + 3, Z0 + 6, "air");
        fill(X0 - 4, Y, Z0 + 6, X0 + 5, Y + 3, Z0 + 10, "stone");
        const hidden = pinned("minecraft:cow", X0, Z0 + 13);
        await sleep(14);
        from = recs.length;
        await sleep(15);
        check("a cow behind a 5-block hill: no marker (the reverse ray measures the span)", toward(from, hidden.getAABB()).length === 0 && hidden.isValid,
            { n: toward(from, hidden.getAABB()).length, stats: th()?.stats });
        try { hidden.remove(); } catch { /* */ }
        fill(X0 - 4, Y, Z0 + 6, X0 + 5, Y + 3, Z0 + 10, "air");

        // ── phase 3: a far cow 29 blocks out (z 30.5): beyond the x-ray range behind a high wall; its back over a low wall;
        // in the open one blob 16 blocks out — each aimed exactly (the centre and the top differ by ~0.02 rad)
        F = pinned("minecraft:cow", X0, Z0 + 29);
        fill(X0 - 2, Y, Z0 + 26, X0 + 3, Y + 3, Z0 + 26, "stone");
        await sleep(14);
        from = recs.length;
        await sleep(15);
        const farM = (f) => recs.slice(f).filter((r) => r.fbox && Math.abs(len(sub(r.loc, eye)) - PROJECT_MAX) < 0.01);
        check("the far cow is an adult (extent.y 0.65; a calf's back would not clear the low wall)", F.getAABB().extent.y > 0.6, F.getAABB().extent);
        // ANY marker on its line of sight: an x-ray marker would sit at the wall's near face (25 blocks out), not 16 out
        const behindHigh = toward(from, F.getAABB());
        check("a far cow (29 blocks) behind a high wall: beyond the 28-block x-ray range, hidden — no marker anywhere on its line of sight", behindHigh.length === 0 && recs.length === from && F.isValid,
            { toward: behindHigh.slice(0, 3).map((r) => r.loc), all: recs.length - from });
        fill(X0 - 2, Y + 1, Z0 + 26, X0 + 3, Y + 3, Z0 + 26, "air"); // 1 block high now
        await sleep(14);
        const st0 = { ...th()?.stats };
        from = recs.length;
        await sleep(15);
        {
            // the rays as the server answers them (evidence for the fallback): the eye → the box centre and its top
            const fb = F.getAABB();
            const probe = (target) => {
                const v = sub(target, eye), n = len(v), u = { x: v.x / n, y: v.y / n, z: v.z / n };
                try {
                    const h = dim.getBlockFromRay(eye, u, { maxDistance: 48, includeLiquidBlocks: true, includePassableBlocks: false });
                    return { d: Math.round(n * 100) / 100, hit: h ? { block: h.block.typeId, at: h.block.location, face: String(h.face) } : null };
                } catch (e) {
                    return String(e);
                }
            };
            const st = th()?.stats ?? {};
            info("phase 3b: the far cow over a low wall", {
                box: fb, eye, centre: probe(fb.center), top: probe({ x: fb.center.x, y: fb.center.y + TOP_AIM * fb.extent.y, z: fb.center.z }),
                wall: [dim.getBlock({ x: X0, y: Y, z: Z0 + 26 })?.typeId, dim.getBlock({ x: X0, y: Y + 1, z: Z0 + 26 })?.typeId],
                stats: Object.fromEntries(["clear", "occluded", "top", "hidden", "losRays", "losThrows", "emissions"].map((k) => [k, (st[k] ?? 0) - (st0[k] ?? 0)])),
                cands: (th()?.viewer(sim.id)?.cands ?? []).map((c) => [c.id, c.heat, Math.round(c.dist * 10) / 10]), recs: recs.length - from,
                last: (th()?.viewer(sim.id)?.last ?? []).map((sp) => ({ d: Math.round(len(sub(sp, eye)) * 100) / 100, rgb: sp.rgb })),
            });
        }
        const aimErr = (r, top) => angle(sub(r.loc, eye), sub({ x: r.fbox.center.x, y: r.fbox.center.y + (top ? TOP_AIM * r.fbox.extent.y : 0), z: r.fbox.center.z }, eye));
        const overLow = farM(from);
        check("over a 1-block wall its back shows: one blob per emission 16 blocks out, aimed at the box top", overLow.length >= 3 && overLow.every((r) => aimErr(r, true) < 0.004),
            overLow.slice(0, 3).map((r) => ({ top: aimErr(r, true), centre: aimErr(r, false) })));
        const lastLow = (th()?.viewer(sim.id)?.last ?? []).filter((sp) => Math.abs(len(sub(sp, eye)) - PROJECT_MAX) < 0.01);
        check("…bright (seen, not x-rayed)", lastLow.length === 1 && lastLow[0].rgb[0] === 1, lastLow.map((sp) => sp.rgb));
        fill(X0 - 2, Y, Z0 + 26, X0 + 3, Y, Z0 + 26, "air");
        await sleep(14);
        from = recs.length;
        await sleep(15);
        const open = farM(from);
        check("in the open: one blob per emission 16 blocks out on the line to its centre (no ticking-range throw)", open.length >= 3 && open.every((r) => aimErr(r, false) < 0.004),
            open.slice(0, 3).map((r) => ({ top: aimErr(r, true), centre: aimErr(r, false) })));
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        Player.prototype.spawnParticle = origSP;
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        for (const f of fills) cmd(`fill ${f[0]} ${f[1]} ${f[2]} ${f[3]} ${f[4]} ${f[5]} air`);
    }
}, { nocheats: true });

// ── the v0.2 walk's thermal defects (FINDINGS / SKEPTIC 2026-12-17): each scene as the retail walk built it ─────────
/** The angle between two directions from the eye. */
const angleAt = (eye, a, b) => {
    const u = { x: a.x - eye.x, y: a.y - eye.y, z: a.z - eye.z }, v = { x: b.x - eye.x, y: b.y - eye.y, z: b.z - eye.z };
    return Math.acos(Math.min(1, (u.x * v.x + u.y * v.y + u.z * v.z) / (Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z))));
};
/** A fill that `fills` remembers for the clean-up (air fills are not remembered). */
const filler = (fills) => (x0, y0, z0, x1, y1, z1, block) => {
    if (block !== "air") fills.push([x0, y0, z0, x1, y1, z1]);
    cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${block}`);
};

test("viewfinder: thermal v0.2 a wall exactly 3 thick (the walk: it never showed the mob, the span along the line was 3 / cos θ) — adult cows straight ahead, 31° and 42° to the side show through a 3-thick stone wall, dimmed in front of its near face; a 4-thick wall hides all three", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const mobs = [], fills = [];
    const fill = filler(fills);
    let W;
    try {
        const sim = spawnSim("filmcam_vf_wall3", X0, Z0, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(14);
        fill(X0 - 13, Y, Z0 + 5, X0 + 13, Y + 3, Z0 + 7, "stone"); // z Z0+5…Z0+7: 3 thick, 4 high
        const cows = [
            pinnedMob(mobs, "minecraft:cow", { x: X0 + 0.5, y: Y, z: Z0 + 11.5 }),
            pinnedMob(mobs, "minecraft:cow", { x: X0 + 7.5, y: Y, z: Z0 + 11.5 }),
            pinnedMob(mobs, "minecraft:cow", { x: X0 - 9.5, y: Y, z: Z0 + 10.5 }),
        ];
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        const T = __vf.engine?.thermal;
        await sleep(20);
        W = watchEmissions(T, sim.id);
        await sleep(18);
        W.stop();
        const eye = sim.getHeadLocation();
        const sideDeg = cows.map((c) => Math.round(Math.atan2(Math.abs(c.location.x - eye.x), c.location.z - eye.z) * 180 / Math.PI));
        // the rays as the server answers them (evidence): eye → each cow's centre, and back from the cow's centre
        const probe = (from, to) => {
            const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }, n = Math.hypot(d.x, d.y, d.z);
            try {
                const h = dim.getBlockFromRay(from, { x: d.x / n, y: d.y / n, z: d.z / n }, { maxDistance: 40, includeLiquidBlocks: true, includePassableBlocks: false });
                return h ? { block: h.block.typeId, at: h.block.location, face: String(h.face) } : null;
            } catch (e) { return String(e); }
        };
        info("3-thick wall", { sideDeg, emissions: W.list.length, rays: W.list.map((e) => e.rays), probes: cows.map((c) => ({ fwd: probe(eye, c.getAABB().center), back: probe(c.getAABB().center, eye) })),
            stats: W.list.at(-1)?.stats, ids: cows.map((c) => c.id) });
        check("the scene: the cows are adults, straight ahead and 31° / 42° to the side", cows.every((c) => c.getAABB().extent.y > 0.6) && sideDeg[0] <= 1 && sideDeg[1] >= 28 && sideDeg[2] >= 38, sideDeg);
        for (const [i, c] of cows.entries()) {
            const marks = W.list.flatMap((e) => e.spawns.filter((sp) => sp.id === c.id));
            const per = W.list.filter((e) => e.spawns.some((sp) => sp.id === c.id)).length;
            check(`3 thick, ${sideDeg[i]}° to the side: the cow shows through the wall in every emission (dimmed, in front of the near face z ${Z0 + 5}, on its line of sight)`,
                W.list.length >= 4 && per === W.list.length && marks.every((sp) => sp.rgb[0] === OCC_DIM && sp.z < Z0 + 5 && sp.z > eye.z && angleAt(eye, sp, c.getAABB().center) < 0.12),
                { emissions: W.list.length, per, marks: marks.slice(0, 3) });
        }
        fill(X0 - 13, Y, Z0 + 8, X0 + 13, Y + 3, Z0 + 8, "stone"); // 4 thick now
        await sleep(12);
        W = watchEmissions(T, sim.id);
        await sleep(18);
        W.stop();
        const any = W.list.flatMap((e) => e.spawns.filter((sp) => cows.some((c) => c.id === sp.id)));
        check("4 thick: none of the three shows (thicker than XRAY_SPAN at every angle)", W.list.length >= 4 && any.length === 0, { emissions: W.list.length, any: any.slice(0, 3), stats: W.list.at(-1)?.stats });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        W?.stop();
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        for (const f of fills) cmd(`fill ${f[0]} ${f[1]} ${f[2]} ${f[3]} ${f[4]} ${f[5]} air`);
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 water counts as a wall (the walk: a cow under 4.6 blocks of water glowed — the line-of-sight ray passes through water on BDS 1.26.70.3) — a tank 1, 3 and 6 blocks deep with an adult cow on each floor, seen from a tower: 1 deep shows (its back above the water), 3 deep shows dimmed at the surface, 6 deep is hidden; the rays' answer through the water is logged", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const mobs = [], fills = [];
    const fill = filler(fills);
    let W, hold;
    try {
        // the tower: the viewer's feet at Y+10 (eye Y+11.62) at (X0, Z0); the tank z Z0+5…Z0+14 (walls) with water
        // z Z0+6…Z0+13, surface at Y+6: x X0-7…X0-3 1 deep, X0-2…X0+2 3 deep, X0+3…X0+7 6 deep
        fill(X0, Y, Z0, X0, Y + 9, Z0, "stone");
        fill(X0 - 8, Y, Z0 + 5, X0 + 8, Y + 5, Z0 + 14, "stone");
        fill(X0 - 7, Y + 5, Z0 + 6, X0 - 3, Y + 5, Z0 + 13, "water");
        fill(X0 - 2, Y + 3, Z0 + 6, X0 + 2, Y + 5, Z0 + 13, "water");
        fill(X0 + 3, Y, Z0 + 6, X0 + 7, Y + 5, Z0 + 13, "water");
        const sim = spawnSim("filmcam_vf_water", X0, Z0 - 1, 0);
        sim.teleport({ x: X0 + 0.5, y: Y + 10, z: Z0 + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        camera(sim, { slot: 0, mode: "thermal" });
        const spots = [{ x: X0 - 4.5, y: Y + 5, z: Z0 + 12.5, deep: 1 }, { x: X0 + 0.5, y: Y + 3, z: Z0 + 12.5, deep: 3 }, { x: X0 + 5.5, y: Y, z: Z0 + 12.5, deep: 6 }];
        const cows = spots.map((sp) => pinnedMob(mobs, "minecraft:cow", sp));
        // cows float up in water: each is put back on its floor every tick
        hold = system.runInterval(() => {
            for (const [i, c] of cows.entries()) try { if (c.isValid) c.teleport({ x: spots[i].x, y: spots[i].y, z: spots[i].z }); } catch { /* */ }
        }, 1);
        await sleep(16);
        check("raised in the thermal view on the tower", raiseNow(sim) && vfOf(sim)?.mode === "thermal", { vf: vfOf(sim), loc: sim.location });
        const T = __vf.engine?.thermal;
        await sleep(20);
        W = watchEmissions(T, sim.id);
        await sleep(21);
        W.stop();
        const eye = sim.getHeadLocation();
        // what the server answers for a ray through the water (both option sets) and what it reads in the water
        const probe = (to, passable) => {
            const d = { x: to.x - eye.x, y: to.y - eye.y, z: to.z - eye.z }, n = Math.hypot(d.x, d.y, d.z);
            try {
                const h = dim.getBlockFromRay(eye, { x: d.x / n, y: d.y / n, z: d.z / n }, { maxDistance: 60, includeLiquidBlocks: true, includePassableBlocks: passable });
                return h ? { block: h.block.typeId, y: h.block.location.y, face: String(h.face) } : null;
            } catch (e) { return String(e); }
        };
        const waterCell = dim.getBlock({ x: X0 + 5, y: Y + 2, z: Z0 + 10 });
        const rays = cows.map((c) => ({ deep: spots[cows.indexOf(c)].deep, noPassable: probe(c.getAABB().center, false), passable: probe(c.getAABB().center, true), inWater: c.isInWater, centre: c.getAABB().center }));
        info("the water tank (the line-of-sight ray: liquids yes, passable no)", { rays, water: { typeId: waterCell?.typeId, isLiquid: waterCell?.isLiquid, isWaterlogged: waterCell?.isWaterlogged },
            emissions: W.list.length, stats: W.list.at(-1)?.stats, eye });
        check("the scene: three adult cows in the water (isInWater), each on its floor, the eye above the surface", cows.every((c) => c.isInWater === true && c.getAABB().extent.y > 0.6) &&
            cows.every((c, i) => Math.abs(c.location.y - spots[i].y) < 0.3) && eye.y > Y + 6, rays);
        check("the water is a liquid to the script (getBlock: isLiquid)", waterCell?.isLiquid === true, waterCell?.typeId);
        const of = (c) => W.list.flatMap((e) => e.spawns.filter((sp) => sp.id === c.id));
        const per = (c) => W.list.filter((e) => e.spawns.some((sp) => sp.id === c.id)).length;
        check("1 deep: shown in every emission (its back above the water)", W.list.length >= 5 && per(cows[0]) === W.list.length, { per: per(cows[0]), marks: of(cows[0]).slice(0, 3) });
        check("3 deep (its back 1.7 under): shown in every emission, dimmed, in front of the water's surface (y > Y+6) on its line of sight",
            per(cows[1]) === W.list.length && of(cows[1]).every((sp) => sp.rgb[0] === OCC_DIM && sp.y > Y + 6 && angleAt(eye, sp, cows[1].getAABB().center) < 0.12), { per: per(cows[1]), marks: of(cows[1]).slice(0, 3) });
        check("6 deep (its back 4.7 under): hidden — deep water hides it, as the handbook says", of(cows[2]).length === 0 && cows[2].isValid, { marks: of(cows[2]).slice(0, 3) });
        check("water seen by the water walk (core stats), no ray threw", W.list.some((e) => (e.stats?.water ?? 0) > 0) && W.list.every((e) => (e.stats?.throws ?? 0) === 0), W.list.at(-1)?.stats);
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        W?.stop();
        if (hold !== undefined) system.clearRun(hold);
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        // water first (so nothing flows), then the stone
        cmd(`fill ${X0 - 8} ${Y} ${Z0 + 5} ${X0 + 8} ${Y + 5} ${Z0 + 14} air`);
        for (const f of fills) cmd(`fill ${f[0]} ${f[1]} ${f[2]} ${f[3]} ${f[4]} ${f[5]} air`);
        clearItems({ x: X0 + 0.5, y: Y, z: Z0 + 10 }, 12);
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 the water walks' cost (the review: 40 mobs in deep water could walk up to 4,000 cells an emission by the bound, outside every budget) — 40 squids 1–6.5 blocks under the surface of an 8-deep sea, seen from a tower: every emission reads at most WATER_READ_BUDGET cells (+ one walk), every squid is served within 6 emissions, the shallow ones show dimmed above the surface, the deep ones never; the cost of one getBlock read and of one occlusion ray, the reads every walk of one emission would take without the budget, and the script time per emission are logged", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const mobs = [], fills = [];
    const fill = filler(fills);
    let W, hold;
    try {
        // the sea: x X0-10…X0+10, z Z0+6…Z0+24, y Y…Y+7 (surface Y+8) in a stone basin; the viewer on a stone tower at
        // (X0, Z0), its feet at Y+10, looking level south
        fill(X0, Y, Z0, X0, Y + 9, Z0, "stone");
        fill(X0 - 11, Y, Z0 + 5, X0 + 11, Y + 7, Z0 + 25, "stone");
        fill(X0 - 10, Y, Z0 + 6, X0 + 10, Y + 7, Z0 + 24, "water");
        const sim = spawnSim("filmcam_vf_sea", X0, Z0 - 1, 0);
        sim.teleport({ x: X0 + 0.5, y: Y + 10, z: Z0 + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        camera(sim, { slot: 0, mode: "thermal" });
        // 8 columns × 5 rows; a column's squids have their backs `deep` under the surface; held in place every tick
        const DEEP = [1, 1.5, 2, 3.5, 4, 5, 6, 6.5];
        const spots = [];
        for (let i = 0; i < 40; i++) {
            const col = i % 8, row = Math.floor(i / 8);
            spots.push({ x: X0 - 5.5 + col * 1.6, y: Y + 8 - DEEP[col] - 0.95, z: Z0 + 10.5 + row * 3, deep: DEEP[col], row });
        }
        const squids = spots.map((sp) => pinnedMob(mobs, "minecraft:squid", sp));
        hold = system.runInterval(() => {
            for (const [i, c] of squids.entries()) try { if (c.isValid) c.teleport({ x: spots[i].x, y: spots[i].y, z: spots[i].z }); } catch { /* */ }
        }, 1);
        await sleep(16);
        check("raised in the thermal view on the tower", raiseNow(sim) && vfOf(sim)?.mode === "thermal", { vf: vfOf(sim), loc: sim.location });
        const T = __vf.engine?.thermal;
        await sleep(12);
        W = watchEmissions(T, sim.id);
        await sleep(45);
        W.stop();
        const v = T.viewer(sim.id);
        const eye = sim.getHeadLocation(), dir = sim.getViewDirection();
        // the costs, measured here (emulated BDS in Docker on a Mac; Date.now: 1-ms steps — many calls each)
        const isWater = (c) => { const b = dim.getBlock(c); return !!b && (b.isLiquid === true || b.isWaterlogged === true); };
        const usPerRead = [0, 1, 2].map(() => {
            const n = 3000, t0 = Date.now();
            for (let k = 0; k < n; k++) isWater({ x: X0 - 10 + (k % 21), y: Y + (k % 8), z: Z0 + 6 + (k % 19) });
            return ((Date.now() - t0) * 1000) / n;
        }).sort((a, b) => a - b)[1];
        const usPerRay = [0, 1, 2].map(() => {
            let n = 0;
            const t0 = Date.now();
            for (let k = 0; k < 10; k++) for (const sq of squids) {
                const c = sq.getAABB().center, d = { x: c.x - eye.x, y: c.y - eye.y, z: c.z - eye.z }, l = Math.hypot(d.x, d.y, d.z);
                try { dim.getBlockFromRay(eye, { x: d.x / l, y: d.y / l, z: d.z / l }, { maxDistance: Math.ceil(l * 2), includeLiquidBlocks: true, includePassableBlocks: false }); } catch { /* */ }
                n++;
            }
            return ((Date.now() - t0) * 1000) / n;
        }).sort((a, b) => a - b)[1];
        // every walk one emission would take without the budget (each squid's aims, as core targetsV2 makes them)
        let allReads = 0;
        const t1 = Date.now();
        for (const sq of squids) {
            for (const a of targetsV2(sq.getAABB(), eye, Math.random, dir, pictureHalfAngle(fovForZoom(1)))) allReads += waterWalk(a.q, a.u, WATER_WALK_MAX, isWater).reads;
        }
        const allMs = Date.now() - t1;
        const firstServed = new Map();
        for (const [k, e] of W.list.entries()) for (const [id, tick] of e.served) if (tick === e.tick && !firstServed.has(id)) firstServed.set(id, k);
        const marks = (sq) => W.list.flatMap((e) => e.spawns.filter((sp) => sp.id === sq.id));
        info("the water walks' cost (emulated BDS in Docker; Date.now: 1-ms steps)", {
            usPerRead, usPerRay, allReads, allMs, cands: v?.cands?.length, emissions: W.list.length,
            reads: W.list.map((e) => e.stats?.waterReads), rays: W.list.map((e) => e.rays), skipped: W.list.map((e) => e.stats?.skipped),
            ms: W.list.map((e) => e.ms), msAvg: Math.round((W.list.reduce((a, e) => a + e.ms, 0) / Math.max(1, W.list.length)) * 100) / 100,
            firstServed: squids.map((q) => firstServed.get(q.id) ?? null), stats: W.list.at(-1)?.stats, level: T.level(),
        });
        check("the scene: 40 squids in the water (isInWater), 40 candidates", squids.every((q) => q.isValid && q.isInWater === true) && v?.cands?.length === 40, { cands: v?.cands?.length, inWater: squids.filter((q) => q.isInWater).length });
        check(`every emission reads at most WATER_READ_BUDGET ${WATER_READ_BUDGET} cells (+ one walk); ≤ ${RAY_BUDGET} rays`, W.list.length >= 10 &&
            W.list.every((e) => (e.stats?.waterReads ?? Infinity) <= WATER_READ_BUDGET + 1 + 3 * (Math.ceil(WATER_WALK_MAX) + 2) && e.rays <= RAY_BUDGET), W.list.map((e) => [e.stats?.waterReads, e.rays]));
        check("without the budget one emission's walks would read more than the budget (the scene is worth the test)", allReads > WATER_READ_BUDGET, allReads);
        check("every squid is served within the first 6 emissions (the ones whose walk did not fit lead the next)", squids.every((q) => (firstServed.get(q.id) ?? 99) <= 5), squids.map((q) => firstServed.get(q.id) ?? null));
        // shallow and near (the two nearest rows: the line 22–28° down, so ≤ 2.3 of water by the 60° rule); farther out the
        // line grazes the surface and the same water along it counts half — 1.5 under 20 blocks out is more than XRAY_SPAN
        const shallow = squids.filter((_, i) => spots[i].deep <= 1.5 && spots[i].row <= 1), deep = squids.filter((_, i) => spots[i].deep >= 3.5);
        check("the shallow near ones (backs 1–1.5 under, 10–14 blocks out) show, dimmed, in front of the surface", shallow.every((q) => marks(q).length >= 1 && marks(q).every((sp) => sp.rgb[0] === OCC_DIM && sp.y > Y + 8)),
            shallow.map((q) => marks(q).length));
        check("the deep ones (backs 3.5–6.5 under) never", deep.every((q) => marks(q).length === 0), deep.map((q) => marks(q).length));
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        W?.stop();
        if (hold !== undefined) system.clearRun(hold);
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        cmd(`fill ${X0 - 11} ${Y} ${Z0 + 5} ${X0 + 11} ${Y + 7} ${Z0 + 25} air`); // the sea and its basin at once
        for (const f of fills) cmd(`fill ${f[0]} ${f[1]} ${f[2]} ${f[3]} ${f[4]} ${f[5]} air`);
        clearItems({ x: X0 + 0.5, y: Y, z: Z0 + 15 }, 16);
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 the herd (the walk's skeptic: 24 adult cows 6–14 blocks ahead, 4 cows ~25 blocks out in clear sight above them never got a marker in 3.5 s) — all 28 are candidates and every one gets a marker within 9 ticks (3 emissions); rays ≤ 40 and spawns ≤ 48 per emission; rays and script time per emission are logged", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const mobs = [], fills = [];
    const fill = filler(fills);
    let W;
    try {
        const sim = spawnSim("filmcam_vf_herd", X0, Z0, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        // the herd: 4 rows of 6, 6–14 blocks ahead, 3 blocks apart (F57: slowed mobs still push each other — not packed)
        for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) pinnedMob(mobs, "minecraft:cow", { x: X0 - 7 + 3 * i + (r % 2 ? 1.5 : 0), y: Y, z: Z0 + 6.5 + 2.5 * r });
        // four cows on a platform 3 high, ~25 blocks out
        fill(X0 - 6, Y, Z0 + 25, X0 + 6, Y + 2, Z0 + 26, "stone");
        const far = [-4.5, -1.5, 1.5, 4.5].map((dx) => pinnedMob(mobs, "minecraft:cow", { x: X0 + 0.5 + dx, y: Y + 3, z: Z0 + 25.5 }));
        await sleep(14);
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        const T = __vf.engine?.thermal;
        await sleep(12); // the first candidate refresh after the raise has run
        W = watchEmissions(T, sim.id);
        await sleep(45);
        W.stop();
        const ids = mobs.map((m) => m.id);
        const v = T.viewer(sim.id);
        const firstAt = new Map();
        for (const [k, e] of W.list.entries()) for (const sp of e.spawns) if (sp.id && !firstAt.has(sp.id)) firstAt.set(sp.id, k);
        const late = ids.filter((id) => !(firstAt.get(id) <= 2));
        const eye = sim.getHeadLocation();
        // the far four by geometry too (a build without Spawn.id): blobs PROJECT_MAX out on the line to each one's centre
        const farBlobs = far.map((f) => W.list.reduce((n, e) => n + e.spawns.filter((sp) =>
            Math.abs(Math.hypot(sp.x - eye.x, sp.y - eye.y, sp.z - eye.z) - PROJECT_MAX) < 0.01 && angleAt(eye, sp, f.getAABB().center) < 0.01).length, 0));
        info("the herd: rays and script time per emission (emulated BDS in Docker; Date.now: 1-ms steps)", {
            emissions: W.list.length, rays: W.list.map((e) => e.rays), spawns: W.list.map((e) => e.spawns.length), ms: W.list.map((e) => e.ms), farBlobs,
            msAvg: Math.round((W.list.reduce((a, e) => a + e.ms, 0) / Math.max(1, W.list.length)) * 100) / 100, level: T.level(),
            cands: v?.cands?.length, firstAt: ids.map((id) => firstAt.get(id) ?? null), stats: W.list.at(-1)?.stats,
            farDist: far.map((f) => Math.round(Math.hypot(f.location.x - eye.x, f.location.z - eye.z) * 10) / 10),
        });
        check("the scene: 28 adult cows, the herd 6–14 blocks ahead, the four far ones 24–26 blocks out", mobs.length === 28 && mobs.every((m) => m.isValid && m.getAABB().extent.y > 0.6) &&
            far.every((f) => { const d = Math.hypot(f.location.x - eye.x, f.location.z - eye.z); return d > 24 && d < 26.5; }), mobs.length);
        check("all 28 are candidates (CANDIDATE_MAX 40; 24 before: the far four were never one)", v?.cands?.length === 28 && CANDIDATE_MAX >= 28, v?.cands?.length);
        check("every cow — the far four too — gets a marker within the first 3 emissions (9 ticks)", W.list.length >= 10 && late.length === 0,
            { late, far: far.map((f) => firstAt.get(f.id) ?? null) });
        check("…and the far four in every emission after their first (also by geometry: one blob each per emission)", far.every((f) => W.list.slice(firstAt.get(f.id) ?? 0).every((e) => e.spawns.some((sp) => sp.id === f.id))) &&
            farBlobs.every((n) => n === W.list.length), farBlobs);
        check("≤ 40 rays and ≤ 48 spawns per emission (the budgets unchanged)", W.list.every((e) => e.rays <= RAY_BUDGET && e.spawns.length <= VIEWER_BUDGET), W.list.map((e) => [e.rays, e.spawns.length]));
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        W?.stop();
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        for (const f of fills) cmd(`fill ${f[0]} ${f[1]} ${f[2]} ${f[3]} ${f[4]} ${f[5]} air`);
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 hot blocks the walk missed — fire on netherrack 7 blocks out (no ray strikes fire: the cell in front of the struck netherrack is read), a 2×2 lava pool and a 2×2 magma floor 8.5–10.5 blocks out under a level look (the grid's jitter), a torch and a lantern (the review: small hot blocks): each gets a marker within 5 s — a full block's HOT_LIFT over its face, fire's, the torch's and the lantern's on the grid ray's line of sight HOT_LIFT in front of their cell; the rays' answer at the fire is logged", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 1;
    const recs = [];
    const origSP = Player.prototype.spawnParticle;
    const cells = [];
    let fireTick;
    try {
        try { fireTick = world.gameRules.doFireTick; world.gameRules.doFireTick = false; } catch { /* the fire on netherrack burns on anyway */ }
        const F = Y - 1; // the floor's own layer
        const lava = [[X0 - 3, Z0 + 9], [X0 - 2, Z0 + 9], [X0 - 3, Z0 + 10], [X0 - 2, Z0 + 10]].map(([x, z]) => ({ x, y: F, z }));
        const magma = [[X0 + 3, Z0 + 9], [X0 + 4, Z0 + 9], [X0 + 3, Z0 + 10], [X0 + 4, Z0 + 10]].map(([x, z]) => ({ x, y: F, z }));
        const rack = { x: X0, y: F, z: Z0 + 7 }, flame = { x: X0, y: Y, z: Z0 + 7 };
        // a torch 2 blocks ahead on the left and a lantern 3 ahead on the right — off every line to the fire, the pools and
        // each other, where the jittered 16×12 grid strikes their small shapes in every cycle (computed offline with core
        // hotGridRays for an eye 1.42–1.62 up)
        const torch = { x: X0 - 1, y: Y, z: Z0 + 2 }, lantern = { x: X0 + 2, y: Y, z: Z0 + 3 };
        for (const c of [...lava, ...magma, rack, flame, torch, lantern]) cells.push({ c, was: dim.getBlock(c)?.typeId ?? "minecraft:air" });
        for (const c of lava) dim.setBlockType(c, "minecraft:lava");
        for (const c of magma) dim.setBlockType(c, "minecraft:magma");
        dim.setBlockType(rack, "minecraft:netherrack");
        dim.setBlockType(flame, "minecraft:fire");
        dim.setBlockType(torch, "minecraft:torch");
        dim.setBlockType(lantern, "minecraft:lantern");
        const sim = spawnSim("filmcam_vf_hot2", X0, Z0, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(14);
        const eye = sim.getHeadLocation();
        const probe = (to, passable) => {
            const d = { x: to.x - eye.x, y: to.y - eye.y, z: to.z - eye.z }, n = Math.hypot(d.x, d.y, d.z);
            try {
                const h = dim.getBlockFromRay(eye, { x: d.x / n, y: d.y / n, z: d.z / n }, { maxDistance: 30, includeLiquidBlocks: true, includePassableBlocks: passable });
                return h ? { block: h.block.typeId, at: h.block.location, face: String(h.face) } : null;
            } catch (e) { return String(e); }
        };
        const fireMid = { x: flame.x + 0.5, y: flame.y + 0.4, z: flame.z + 0.5 };
        const fireRays = { passable: probe(fireMid, true), noPassable: probe(fireMid, false), block: dim.getBlock(flame)?.typeId };
        info("a ray at the fire (where it lands)", fireRays);
        check("the scene: fire on netherrack, the pools in the floor, a level look", fireRays.block === "minecraft:fire" && Math.abs(sim.getViewDirection().y) < 0.05, { fireRays, view: sim.getViewDirection() });
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID && this.name === sim.name) recs.push({ loc: { x: loc.x, y: loc.y, z: loc.z }, eye: this.getHeadLocation(), tick: system.currentTick });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        const T = __vf.engine?.thermal;
        const fire0 = T?.stats?.fire ?? 0;
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        const t0 = system.currentTick;
        const seen = { lava: -1, magma: -1, fire: -1, torch: -1, lantern: -1 };
        for (let k = 0; k < 110 && Object.values(seen).some((v) => v < 0); k++) {
            await sleep(1);
            for (const r of recs) {
                if (seen.lava < 0 && lava.some((c) => nearCell(r.loc, c))) seen.lava = r.tick - t0;
                if (seen.magma < 0 && magma.some((c) => nearCell(r.loc, c))) seen.magma = r.tick - t0;
                if (seen.fire < 0 && onLineBefore(r.eye, r.loc, flame)) seen.fire = r.tick - t0;
                if (seen.torch < 0 && nearCell(r.loc, torch)) seen.torch = r.tick - t0;
                if (seen.lantern < 0 && nearCell(r.loc, lantern)) seen.lantern = r.tick - t0;
            }
        }
        await sleep(25); // a little longer: the markers that follow are checked too
        info("hot blocks found (ticks after the raise; the grid shifts every 20 ticks)", { seen, hot: T?.viewer(sim.id)?.hot?.map((h) => [h.key, h.typeId, h.seen]), fire: (T?.stats?.fire ?? 0) - fire0, jitter: HOT_JITTER, period: HOT_GRID_PERIOD });
        check("the lava pool 8.5–10.5 blocks out: a marker within 5 s", seen.lava >= 0 && seen.lava <= 100, seen);
        check("the magma floor 8.5–10.5 blocks out: a marker within 5 s", seen.magma >= 0 && seen.magma <= 100, seen);
        check("the fire: a marker on the grid ray's line of sight, HOT_LIFT in front of the fire's cell, within 5 s (found in front of the netherrack's top face)", seen.fire >= 0 && seen.fire <= 100 && (T?.stats?.fire ?? 0) > fire0, seen);
        for (const [name, c] of [["the torch", torch], ["the lantern", lantern]]) {
            const ms = recs.filter((r) => nearCell(r.loc, c));
            const bad = ms.filter((r) => !onLineBefore(r.eye, r.loc, c) || !inAir(r.loc));
            check(`${name}: markers within 5 s, each on the line of sight to its cell, HOT_LIFT in front of it, in the air (not a block off it beside a face)`,
                seen[name.slice(4)] >= 0 && seen[name.slice(4)] <= 100 && ms.length >= 1 && bad.length === 0, { seen: seen[name.slice(4)], n: ms.length, bad: bad.slice(0, 3) });
        }
        const pools = recs.filter((r) => [...lava, ...magma].some((c) => nearCell(r.loc, c)));
        const badPool = pools.filter((r) => !(Math.abs(r.loc.y - (F + 1 + HOT_LIFT)) < 1e-6 && inAir(r.loc) && [...lava, ...magma].some((c) => inFrontOf(r.eye, r.loc, c))));
        check(`pool markers ${HOT_LIFT} over the top face (the disc's radius ${HOT_SIZE}: none of it under the surface), in the air, the line of sight clear`, pools.length >= 2 && badPool.length === 0,
            { n: pools.length, bad: badPool.slice(0, 3) });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        Player.prototype.spawnParticle = origSP;
        for (const { c, was } of [...cells].reverse()) try { dim.setBlockType(c, was); } catch { /* */ }
        try { if (fireTick !== undefined) world.gameRules.doFireTick = fireTick; } catch { /* */ }
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 candidates — 60 chickens beside the viewer (out of the view, nearer than anything else) do not push a cow 24 blocks ahead out of the candidates: it shows as one blob 16 blocks out", async () => {
    // the entity query's `closest` cut counts every direction: with the 48 nearest (the build before the review fix) the
    // chickens filled the query and the cow was never a candidate
    const X0 = Z.x0 + 16, Z0 = Z.z0 + 4;
    const recs = [];
    const origSP = Player.prototype.spawnParticle;
    const mobs = [];
    const still = (e) => { try { e.addEffect("slowness", 2400, { amplifier: 255, showParticles: false }); } catch { /* */ } mobs.push(e); return e; };
    try {
        const sim = spawnSim("filmcam_vf_crowd", X0, Z0, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        // two rows on each side of the viewer, 2–9 blocks away and a little BEHIND it (102°–142° off the view direction;
        // the cone is 57°): slowed chickens packed half a block apart still push each other (F57) — on BDS 1.26.30.5 one
        // of a crowd standing at the viewer's own z was pushed 1.5 blocks ahead, into the cone
        for (const side of [-1, 1]) for (let i = 0; i < 15; i++) for (const dz of [-2.6, -1.9]) still(dim.spawnEntity("minecraft:chicken", { x: X0 + 0.5 + side * (2 + i * 0.5), y: Y, z: Z0 + 0.5 + dz }));
        const cow = still(dim.spawnEntity("minecraft:cow", { x: X0 + 0.5, y: Y, z: Z0 + 24.5 }));
        system.runTimeout(() => { try { cow.triggerEvent("minecraft:ageable_grow_up"); } catch { /* */ } }, 2); // never a calf (5 % of spawned cows)
        await sleep(14);
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID && this.name === sim.name) recs.push({ x: loc.x, y: loc.y, z: loc.z });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        await sleep(20);
        const from = recs.length;
        await sleep(15);
        const eye = sim.getHeadLocation();
        const len = (v) => Math.hypot(v.x, v.y, v.z);
        const to = (p) => ({ x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z });
        const beside = mobs.filter((e) => e.isValid && e.typeId === "minecraft:chicken").map((e) => to(e.location));
        const v = __vf.engine?.thermal?.viewer(sim.id);
        const cands = (v?.cands ?? []).map((c) => [c.id === cow.id ? "cow" : c.id, c.heat, Math.round(c.dist * 10) / 10]);
        info("crowd", { chickens: beside.length, nearest: Math.min(...beside.map(len)), farthest: Math.max(...beside.map(len)), maxZ: Math.max(...beside.map((b) => b.z)), cands, recs: recs.length - from });
        check("60 chickens beside the viewer: all nearer than the cow, none ahead (out of the view cone)", beside.length === 60 && beside.every((b) => len(b) < 12 && b.z < 1.2),
            { n: beside.length, maxZ: Math.max(...beside.map((b) => b.z)) });
        check("the cow 24 blocks ahead is the candidate (the only mob in view)", cands.length === 1 && cands[0][0] === "cow", cands);
        const c = to(cow.getAABB().center);
        const blobs = recs.slice(from).filter((r) => Math.abs(len(to(r)) - PROJECT_MAX) < 0.01);
        const off = (r) => { const a = to(r); return Math.acos(Math.min(1, (a.x * c.x + a.y * c.y + a.z * c.z) / (len(a) * len(c)))); };
        check("…and it shows: one blob per emission 16 blocks out on the line to its centre, nothing for the chickens", blobs.length >= 3 && blobs.length === recs.length - from && blobs.every((r) => off(r) < 0.004),
            { blobs: blobs.length, all: recs.length - from, off: blobs.slice(0, 3).map(off) });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        Player.prototype.spawnParticle = origSP;
        for (const e of mobs) try { e.remove(); } catch { /* */ }
    }
}, { nocheats: true });

// The ender dragon's box (13 × 4 × 13) reaches 10 blocks from its feet. The thermal view tested the FEET against its cone:
// a dragon beside the viewer — feet out of the cone, a third of the picture its box — was no candidate and had no marker
// (and its points, around the box centre, would all have been out of the picture). A dragon farther out (its centre
// 16+ blocks away: one aim, not four points) whose centre is off the picture got one blob AT that centre — its whole
// disc off the picture too; it is marked at the part of its body nearest the view axis now. Like 'capture: an ender
// dragon beside the photographer' each dragon lives for ONE tick: spawned, read by a thermal tick of this very tick,
// removed — it never flies, breaks a block or attacks anything, also when a check throws.
test("viewfinder: thermal v0.2 an ender dragon beside the viewer — its feet are far outside the thermal cone, a part of its 13 × 4 × 13 box is in the picture: it is a candidate (asked for by type, once, with its own reach) and its markers are spawned on the side of its box facing the viewer, IN the picture; a dragon 19 blocks out, its centre off the picture, gets one marker at its corner in the picture; each dragon lives for one tick", async () => {
    const DRAGON = "minecraft:ender_dragon";
    const recs = [];
    const queries = [];
    const origSP = Player.prototype.spawnParticle;
    const DimProto = Object.getPrototypeOf(dim);
    const origGE = DimProto.getEntities;
    let dragon, r, wrapped = false;
    const dragonsLeft = () => dim.getEntities({ type: DRAGON }).length;
    try {
        const sim = await stander("filmcam_vf_dragon", 6, 6);
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(2);
        check("raised in the thermal view", raiseNow(sim) && vfOf(sim)?.mode === "thermal", vfOf(sim));
        await sleep(12);
        const T = __vf.engine?.thermal;
        const eye = sim.getHeadLocation(), dir = sim.getViewDirection();
        // a tick on which this viewer emits: one viewer, the base interval (core dueViewers: tick % 3 === 0)
        const due = await waitFor(() => T.count() === 1 && T.level() === 0 && system.currentTick % 3 === 0, 40, 1);
        if (!check("one thermal viewer at the base interval, on a tick it emits", !!due && !!T.viewer(sim.id), { count: T?.count(), level: T?.level(), tick: system.currentTick })) return;
        Player.prototype.spawnParticle = function (id, loc, vars) {
            try {
                if (id === PARTICLE_ID && this.name === sim.name) recs.push({ x: loc.x, y: loc.y, z: loc.z, tick: system.currentTick });
            } catch { /* */ }
            return origSP.call(this, id, loc, vars);
        };
        try {
            DimProto.getEntities = function (o) {
                try { queries.push({ type: o?.type, closest: o?.closest, maxDistance: o?.maxDistance, excludes: (o?.excludeTypes ?? []).includes(DRAGON), tick: system.currentTick }); } catch { /* */ }
                return origGE.call(this, o);
            };
            wrapped = true;
        } catch (e) {
            info("Dimension.getEntities could not be observed", String(e));
        }
        // ── ONE tick: the dragon, a thermal tick of this tick (the candidates read afresh), the readings, gone ──
        const now = system.currentTick;
        try {
            dragon = dim.spawnEntity(DRAGON, { x: eye.x + 10, y: Y, z: eye.z + 4 });
            const b = dragon.getAABB(), loc = dragon.location, id = dragon.id;
            const box = { center: { x: b.center.x, y: b.center.y, z: b.center.z }, extent: { x: b.extent.x, y: b.extent.y, z: b.extent.z } };
            const v = T.viewer(sim.id);
            const q0 = queries.length, n0 = recs.length;
            v.cands = null; // "not read yet": the thermal tick reads the candidates at once
            T.tick(now);
            r = {
                box, loc: { x: loc.x, y: loc.y, z: loc.z }, id, now,
                cands: (v.cands ?? []).map((c) => ({ id: c.id, heat: c.heat, dist: Math.round(c.dist * 100) / 100 })),
                last: v.last.map((sp) => ({ x: sp.x, y: sp.y, z: sp.z, size: sp.size, rgb: sp.rgb })), rays: v.rays,
                recs: recs.slice(n0), queries: queries.slice(q0),
                // the pattern before (around the box centre), on this very box: where its points would have been
                old: targetsV2(box, eye, Math.random).map((a) => a.q),
            };
        } catch (e) {
            r = { error: String(e) };
        } finally {
            try { dragon?.remove(); } catch { /* */ }
        }
        const gone = dragon?.isValid === false && system.currentTick === now;
        if (wrapped) DimProto.getEntities = origGE; // a hot call of every area: observed for this one tick only
        wrapped = false;
        info("the dragon beside the thermal viewer", { ...r, eye, dir });
        if (!check("an ender dragon can be spawned, read by a thermal tick and removed in one tick", !r.error && !!r.box && gone && dragonsLeft() === 0, r.error ?? { gone, left: dragonsLeft() })) return;

        const deg = (a) => Math.round((a * 1800) / Math.PI) / 10;
        const to = { x: r.loc.x - eye.x, y: r.loc.y - eye.y, z: r.loc.z - eye.z };
        const d = Math.hypot(to.x, to.y, to.z);
        const off = Math.acos((to.x * dir.x + to.y * dir.y + to.z * dir.z) / d);
        const half = coneHalfAngle(fovForZoom(1));
        const reach = LARGE_TYPES.find((t) => t.type === DRAGON)?.reach ?? 0;
        check("the dragon's box as the engine gives it: 13 × 4 × 13, its centre 2 above its feet", Math.abs(r.box.extent.x - 6.5) < 0.01 && Math.abs(r.box.extent.y - 2) < 0.01 && Math.abs(r.box.extent.z - 6.5) < 0.01 &&
            Math.abs(r.box.center.y - r.loc.y - 2) < 0.01, { box: r.box, loc: r.loc });
        check(`the scene: its feet are ${deg(off)}° off the view axis — outside the thermal cone (${deg(half)}°), inside it with the dragon's reach (${reach} blocks at ${Math.round(d * 10) / 10}: +${deg(Math.asin(Math.min(1, reach / d)))}°)`,
            off > half + 0.1 && (reach >= d || off < half + Math.asin(reach / d)), { off: deg(off), half: deg(half), d });
        // the picture: 4:3 at the FOV of 1×, around the view direction (the simulated player looks level)
        const tv = Math.tan((fovForZoom(1) * Math.PI) / 360);
        const rightV = { x: dir.z, y: 0, z: -dir.x }, rl = Math.hypot(rightV.x, rightV.z) || 1;
        const inPicture = (q) => {
            const w = { x: q.x - eye.x, y: q.y - eye.y, z: q.z - eye.z };
            const f = w.x * dir.x + w.y * dir.y + w.z * dir.z;
            const side = (w.x * rightV.x + w.z * rightV.z) / rl;
            const up = Math.sqrt(Math.max(0, w.x * w.x + w.y * w.y + w.z * w.z - f * f - side * side));
            return f > 0 && Math.abs(side) <= (4 / 3) * tv * f && up <= tv * f;
        };
        check("the level view of the simulated player (the picture's frame is computed around it)", Math.abs(dir.y) < 0.05, dir);
        check("…a part of the box is in the picture, and the points of the pattern before (around the box centre) are all outside it — the bug's scene",
            inPicture({ x: r.box.center.x - 6.4, y: eye.y, z: r.box.center.z + 6.4 }) && r.old.length === 4 && r.old.every((q) => !inPicture(q)), { old: r.old });
        const mine = r.cands.filter((c) => c.id === r.id);
        check("the dragon is a thermal candidate — once, a warm one, by the distance of its feet (and the only mob in view: the markers below are its own)", mine.length === 1 && r.cands.length === 1 &&
            mine[0].heat === "warm" && Math.abs(mine[0].dist - d) < 0.02, r.cands);
        if (r.queries.length) {
            const wide = r.queries.filter((q) => q.closest !== undefined), byType = r.queries.filter((q) => q.type === DRAGON);
            check("its query: the wide one (closest 256, radius 64) leaves the type out, one more asks for the type alone within the same radius", wide.length === 1 && wide[0].closest === 256 && wide[0].maxDistance === 64 &&
                wide[0].excludes === true && wide[0].type === undefined && byType.length === 1 && byType[0].maxDistance === 64 && byType[0].closest === undefined && r.queries.length === 1 + LARGE_TYPES.length, r.queries);
        }
        check("four markers in that emission (its height: one per band), each a real player.spawnParticle of filmcam:heat for the viewer, ≤ 40 rays", r.last.length === 4 && r.recs.length === 4 && r.rays === 4 &&
            r.recs.every((p, i) => Math.abs(p.x - r.last[i].x) < 1e-6 && Math.abs(p.z - r.last[i].z) < 1e-6 && p.tick === r.now), { last: r.last, recs: r.recs, rays: r.rays });
        const bad = r.last.filter((q) => boxDist(q, r.box) === 0 || boxDist(q, r.box) > SURFACE_GAP + 0.01 || segmentHitsBox(eye, q, r.box));
        check("every marker sits just outside the dragon's box on the side facing the viewer (clear sight: bright warm, the v0.1 size of a wide box)", bad.length === 0 &&
            r.last.every((q) => Math.abs(q.size - SIZE_MAX) < 1e-6 && q.rgb[0] === 1 && q.rgb[1] > 0.4 && q.rgb[1] < 0.5), { bad, last: r.last });
        // the points are jittered (the engine's Math.random): over 400,000 jitters of this scene through the same core
        // code in node, fewer than 3 of the 4 were in the picture in 0.26 % of emissions, fewer than 2 in 0.0035 %
        const shown = r.last.filter(inPicture).length;
        check("…and IN the picture: at least 2 of the 4 (the points gather on the part of the box nearest the view axis; the pattern before had none)", shown >= 2, { shown, last: r.last });
        // the next refresh (≤ 10 ticks) drops the dragon that is gone; nothing more is spawned for it
        const n1 = recs.length;
        await sleep(12);
        check("after it: no candidate, no marker, no dragon in the world", (T.viewer(sim.id)?.cands ?? []).length === 0 && recs.length === n1 && dragonsLeft() === 0,
            { cands: T.viewer(sim.id)?.cands?.length, left: dragonsLeft() });

        // ── a dragon farther out: its feet 17 east and 9 south (62° off the axis), its centre 19 blocks out and off the
        // picture, the corner of its box nearest the axis (west, south) about 34° off: in the picture ──
        const due2 = await waitFor(() => T.count() === 1 && T.level() === 0 && system.currentTick % 3 === 0, 40, 1);
        if (!check("…a tick on which the viewer emits again", !!due2 && !!T.viewer(sim.id), { count: T?.count(), level: T?.level() })) return;
        const now2 = system.currentTick;
        let r2;
        try {
            dragon = dim.spawnEntity(DRAGON, { x: eye.x + 17, y: Y, z: eye.z + 9 });
            const b = dragon.getAABB(), loc = dragon.location, id = dragon.id;
            const box = { center: { x: b.center.x, y: b.center.y, z: b.center.z }, extent: { x: b.extent.x, y: b.extent.y, z: b.extent.z } };
            const v = T.viewer(sim.id);
            const n0 = recs.length;
            v.cands = null;
            T.tick(now2);
            r2 = {
                box, loc: { x: loc.x, y: loc.y, z: loc.z }, id,
                cands: (v.cands ?? []).map((c) => c.id),
                last: v.last.map((sp) => ({ x: sp.x, y: sp.y, z: sp.z, size: sp.size, rgb: sp.rgb })), rays: v.rays, recs: recs.slice(n0),
                old: targetsV2(box, eye, Math.random, dir).map((a) => ({ q: a.q, ang: a.ang, far: a.far })), // the aim before (no picture cone)
            };
        } catch (e) {
            r2 = { error: String(e) };
        } finally {
            try { dragon?.remove(); } catch { /* */ }
        }
        const gone2 = dragon?.isValid === false && system.currentTick === now2;
        info("the far dragon beside the thermal viewer", { ...r2, eye, dir });
        if (!check("a second dragon, farther out, spawned, read by a thermal tick and removed in one tick", !r2.error && !!r2.box && gone2 && dragonsLeft() === 0, r2.error ?? { gone: gone2, left: dragonsLeft() })) return;
        const c2 = r2.box.center;
        const corner = { x: c2.x - r2.box.extent.x + 0.01, y: eye.y, z: c2.z + r2.box.extent.z - 0.01 };
        const dc2 = Math.hypot(c2.x - eye.x, c2.y - eye.y, c2.z - eye.z);
        const hx = Math.atan((4 / 3) * tv);
        const offH = (q) => Math.atan2(Math.abs(((q.x - eye.x) * rightV.x + (q.z - eye.z) * rightV.z) / rl), (q.x - eye.x) * dir.x + (q.z - eye.z) * dir.z);
        check("the scene: its centre is farther than the near points' range (one aim) and off the picture, the corner of its box nearest the axis is in it — and the aim before was one blob at the centre whose whole disc lies off the picture",
            dc2 >= NEAR_POINTS_D && !inPicture(c2) && inPicture(corner) && r2.old.length === 1 && r2.old[0].far === true &&
            offH(r2.old[0].q) - Math.atan(r2.old[0].ang) > hx, { dc: dc2, centre: deg(offH(c2)), corner: deg(offH(corner)), picture: deg(hx), old: r2.old });
        check("it is a thermal candidate, the only one", JSON.stringify(r2.cands) === JSON.stringify([r2.id]), r2.cands);
        const sp2 = r2.last[0];
        const dq = Math.hypot(corner.x - eye.x, corner.y - eye.y, corner.z - eye.z);
        check("ONE marker for it (one ray), a real player.spawnParticle, IN the picture, on the line of sight of that corner, the size of a near point (bright warm)",
            r2.last.length === 1 && r2.recs.length === 1 && r2.rays === 1 && inPicture(sp2) && Math.abs(offH(sp2) - offH(corner)) < 0.02 &&
            Math.abs(sp2.size - Math.max(MIN_ANGLE, SIZE_MAX / dq) * Math.min(dq, PROJECT_MAX)) < 0.02 && sp2.rgb[0] === 1 && sp2.rgb[1] > 0.4 && sp2.rgb[1] < 0.5,
            { last: r2.last, recs: r2.recs, rays: r2.rays, corner: deg(offH(corner)) });
        await sleep(12);
        check("after it: no candidate, no dragon in the world", (T.viewer(sim.id)?.cands ?? []).length === 0 && dragonsLeft() === 0, { cands: T.viewer(sim.id)?.cands?.length, left: dragonsLeft() });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        Player.prototype.spawnParticle = origSP;
        if (wrapped) try { DimProto.getEntities = origGE; } catch { /* */ }
        try { if (dragon?.isValid) dragon.remove(); } catch { /* */ }
        try { for (const e of dim.getEntities({ type: DRAGON })) e.remove(); } catch { /* none */ }
    }
}, { nocheats: true });

test("viewfinder: thermal v0.2 cost — 24 villagers 8–17 blocks away behind a wall: ≤ 40 occlusion rays and ≤ 48 spawns per emission (the skeptic's ray cap), the span cache saves reverse rays; the time per viewer tick is logged", async () => {
    const X0 = Z.x0 + 16, Z0 = Z.z0;
    const mobs = [];
    const th = () => __vf.engine?.thermal;
    let T, origTick;
    try {
        cmd(`fill ${Z.x0} ${Y} ${Z0 + 5} ${Z.x1} ${Y + 3} ${Z0 + 5} stone`);
        // 6 columns × 4 rows inside the view cone (57° at 1×), each villager 4–15 blocks behind the wall
        for (const dz of [9, 11, 13, 15]) for (let i = 0; i < 6; i++) {
            const e = dim.spawnEntity("minecraft:villager_v2", { x: X0 - 9.5 + i * 4, y: Y, z: Z0 + dz + 0.5 });
            try { e.addEffect("slowness", 2400, { amplifier: 255, showParticles: false }); } catch { /* */ }
            mobs.push(e);
        }
        // all adults: a spawned villager is a child 5 % of the time (of 24, 71 % of the runs have one), with half the
        // box and so fewer aims (core pointCount: by the box's height) — the cached spans counted below assume 3 a villager
        for (const t of [0, 2]) system.runTimeout(() => { for (const e of mobs) try { if (e.isValid) e.triggerEvent("minecraft:ageable_grow_up"); } catch { /* */ } }, t);
        const sim = spawnSim("filmcam_vf_cost", X0, Z0 + 1, 0);
        camera(sim, { slot: 0, mode: "thermal" });
        await sleep(14);
        check("raised in the thermal view", raiseNow(sim), vfOf(sim));
        await sleep(20);
        T = th();
        origTick = T.tick;
        let ms = 0, ticks = 0, maxRays = 0, maxSpawns = 0;
        /** [tick, ms] of every thermal tick (Date.now: 1-ms steps — averages over many ticks only) */
        const per = [];
        T.tick = (now) => {
            const t0 = Date.now();
            try {
                origTick(now);
            } finally {
                const dt = Date.now() - t0;
                ms += dt;
                ticks++;
                per.push([now, dt]);
                const v = T.viewer(sim.id);
                if (v) { maxRays = Math.max(maxRays, v.rays ?? 0); maxSpawns = Math.max(maxSpawns, v.last?.length ?? 0); }
            }
        };
        const s0 = { ...T.stats };
        await sleep(200);
        T.tick = origTick;
        origTick = undefined;
        const d = (k) => T.stats[k] - s0[k];
        const v = T.viewer(sim.id);
        // the parts by tick kind (one viewer, level 0): emissions on tick % 3 == 0, the hot-block grid 4 of every 20
        // ticks, the candidate refresh every 10 (both from the viewer's start)
        const kind = (now) => {
            const k = (((now - v.start) % 20) + 20) % 20;
            if (k % 10 === 0) return "refresh";
            if (k < 4) return now % 3 === 0 ? "grid+emit" : "grid";
            return now % 3 === 0 ? "emit" : "idle";
        };
        const parts = {};
        for (const [now, dt] of per) (parts[kind(now)] ??= []).push(dt);
        const avgMs = Object.fromEntries(Object.entries(parts).map(([k, xs]) => [k, { n: xs.length, ms: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 }]));
        info("thermal v0.2 cost (24 villagers behind a wall, one viewer, emulated BDS)", {
            msPerTick: Math.round((ms / Math.max(1, ticks)) * 100) / 100, byTickKind: avgMs, ticks, emissions: d("emissions"), level: T.level(),
            losRaysPerTick: Math.round((d("losRays") / ticks) * 10) / 10, backRaysPerTick: Math.round((d("backRays") / ticks) * 10) / 10,
            cachedPerTick: Math.round((d("cachedSpans") / ticks) * 10) / 10, spawnsPerTick: Math.round((d("spawned") / ticks) * 10) / 10,
            skippedPerEmission: Math.round((d("skipped") / Math.max(1, d("emissions"))) * 10) / 10, occluded: d("occluded"), hidden: d("hidden"),
            maxRays, maxSpawns, cands: v?.cands?.length, losThrows: d("losThrows"),
        });
        check(`24 candidates (radius 64, at most ${CANDIDATE_MAX})`, v?.cands?.length === 24, v?.cands?.length);
        const heights = mobs.filter((e) => e.isValid).map((e) => Math.round(e.getAABB().extent.y * 200) / 100);
        check("the 24 villagers are adults (1.9 high; a child is half that)", heights.length === 24 && heights.every((h) => h > 1.5), [...new Set(heights)]);
        check("≤ 40 occlusion rays per emission (line of sight, top and reverse together)", maxRays > 0 && maxRays <= 40, maxRays);
        check("≤ 48 spawns per emission", maxSpawns > 0 && maxSpawns <= 48, maxSpawns);
        // one reverse ray per candidate per 10 ticks: per 4 emissions 1 cast + 11 cached aims (3 points a villager) — without
        // the cache between emissions only the 2 other points of the same emission would reuse it (cached = 2 × cast)
        check("the span cache saves reverse rays between emissions (cached > 4 × cast)", d("cachedSpans") > 4 * d("backRays") && d("backRays") > 0, { cached: d("cachedSpans"), back: d("backRays") });
        check("markers through the wall, no ray threw", d("occluded") > 0 && d("losThrows") === 0, { occluded: d("occluded"), throws: d("losThrows") });
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        if (T && origTick) T.tick = origTick;
        for (const e of mobs) try { e.remove(); } catch { /* */ }
        cmd(`fill ${Z.x0} ${Y} ${Z0 + 5} ${Z.x1} ${Y + 3} ${Z0 + 5} air`);
    }
}, { nocheats: true });

test("viewfinder: creative flight (v0.2 wish 2) — a creative simulated player hovering 6 blocks up (SimulatedPlayer.fly) raises the camera: zero drift for 60 ticks, the shutter fires in the air, Jump and Sneak lower it and it keeps flying; falling in Creative and flying outside Creative are refused 'Land first'", async () => {
    captureStart();
    const shot = spy("capture", "shutter");
    const at = { x: Z.x0 + 8.5, y: Y + 6, z: Z.z0 + 12.5 };
    try {
        const sim = spawnSim("filmcam_vf_fly", Z.x0 + 8, Z.z0 + 12, 0, GameMode.Creative);
        if (!check("SimulatedPlayer has fly() and stopFlying()", typeof sim.fly === "function" && typeof sim.stopFlying === "function")) return;
        proveCapture(sim);
        camera(sim, { slot: 0 });
        await sleep(4);
        sim.teleport(at, { dimension: dim, rotation: { x: 0, y: 0 } });
        sim.fly();
        await sleep(20);
        const fly0 = { flying: sim.isFlying, ground: sim.isOnGround, y: sim.location.y };
        check("SimulatedPlayer.fly(): hovering 6 blocks up (isFlying, not on the ground)", fly0.flying === true && fly0.ground === false && Math.abs(fly0.y - at.y) < 0.6, fly0);
        await sleep(14); // the location ring: 8 ticks of history
        const t0 = CAPTURE.calls.length;
        check("raised while flying in Creative (the 0.1.2 build said 'Land first')", raiseNow(sim) && actionbarWith(t0, sim.name, "filmcam.msg.refuse.air").length === 0, state(sim));
        const s0 = sim.location;
        let maxH = 0, maxV = 0, lowered = null;
        for (let k = 0; k < 60; k++) {
            await sleep(1);
            const l = sim.location;
            maxH = Math.max(maxH, Math.hypot(l.x - s0.x, l.z - s0.z));
            maxV = Math.max(maxV, Math.abs(l.y - s0.y));
            if (!isUp(sim)) { lowered = k; break; }
        }
        check("the locks hold the hover: no drift over 60 ticks, still raised", isUp(sim) && maxH < 0.01 && maxV < 0.01, { maxH, maxV, lowered, flying: sim.isFlying });
        M.ENGINE.viewfinder.shutter(sim, { tick: system.currentTick });
        check("a shutter while hovering → capture.shutter (spied), the head in the air", shot.calls.length === 1 && sim.getHeadLocation().y > at.y + 1, { calls: shot.calls.length, head: sim.getHeadLocation() });
        input.jump(sim);
        await sleep(3);
        check("Jump lowers and restores; the player keeps flying", restored(sim) && sim.isFlying === true, { ...state(sim), flying: sim.isFlying });
        await sleep(20);
        check("…still flying 20 ticks later, at the same height", sim.isFlying === true && Math.abs(sim.location.y - s0.y) < 0.5, { flying: sim.isFlying, dy: sim.location.y - s0.y });
        await sleep(14);
        check("raised again", raiseNow(sim), state(sim));
        input.sneak(sim);
        await sleep(3);
        check("Sneak lowers and restores; the player keeps flying", restored(sim) && sim.isFlying === true, { ...state(sim), flying: sim.isFlying });
        // falling in Creative: refused with 'Land first'
        sim.stopFlying();
        await waitFor(() => !sim.isFlying && !sim.isOnGround, 10, 1);
        const t1 = CAPTURE.calls.length;
        M.ENGINE.viewfinder.raise(sim, {});
        check("a creative player falling → 'Land first' (refuse.air), not raised", !isUp(sim) && actionbarWith(t1, sim.name, "filmcam.msg.refuse.air").length === 1,
            { raised: isUp(sim), lines: captured(t1, sim.name, "actionbar").map((c) => c.value), flying: sim.isFlying, ground: sim.isOnGround });
        await waitFor(() => sim.isOnGround, 60, 2);
        // a flyer outside Creative (if a survival simulated player can fly at all)
        const sv = spawnSim("filmcam_vf_fly_s", Z.x0 + 12, Z.z0 + 12, 0, GameMode.Survival);
        proveCapture(sv);
        camera(sv, { slot: 0 });
        await sleep(4);
        sv.teleport({ x: Z.x0 + 12.5, y: Y + 6, z: Z.z0 + 12.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
        try { sv.fly(); } catch (e) { info("fly() of a survival simulated player threw", String(e)); }
        await sleep(20);
        if (sv.isFlying === true) {
            await sleep(14);
            const t2 = CAPTURE.calls.length;
            M.ENGINE.viewfinder.raise(sv, {});
            check("a flyer in Survival → 'Land first', not raised", !isUp(sv) && actionbarWith(t2, sv.name, "filmcam.msg.refuse.air").length === 1, { raised: isUp(sv), lines: captured(t2, sv.name, "actionbar").map((c) => c.value) });
        } else {
            info("a survival simulated player does not fly after fly(): the rule is covered by the unit tests", { flying: sv.isFlying, ground: sv.isOnGround, y: sv.location.y });
        }
    } finally {
        shot.restore();
    }
}, { nocheats: true });

test("viewfinder: night vision — a player's own potion with > 300 left is kept and never removed; a short one is taken over and given back at the lower", async () => {
    const sim = await stander("filmcam_vf_nv", 12, 20);
    camera(sim, { slot: 0, mode: "night" });
    await sleep(14);
    sim.addEffect("night_vision", 2400, { amplifier: 0, showParticles: false });
    check("raised in night with a 2-minute potion", raiseNow(sim));
    const n1 = nvOf(sim);
    check("theirs with > 300 left: ours not added (the potion's time stays)", n1 && n1.d > 2300, n1);
    const m = markerOf(sim);
    check("the marker remembers the potion (nv.own 0, prev)", m?.nv?.own === 0 && m?.nv?.prev?.d > 2300, m?.nv);
    await sleep(5);
    input.sneak(sim);
    await sleep(2);
    const n2 = nvOf(sim);
    check("lowered: the player's potion is never removed", !isUp(sim) && n2 && n2.d > 2300, n2);
    sim.removeEffect("night_vision");
    await sleep(14);
    sim.addEffect("night_vision", 200, { amplifier: 0, showParticles: false });
    check("raised again with a 10-second potion", raiseNow(sim));
    const n3 = nvOf(sim);
    check("theirs with ≤ 300 left: ours takes over (613)", n3 && n3.d > NV_SIG - 5 && n3.d <= NV_SIG, n3);
    await sleep(10);
    input.sneak(sim);
    await sleep(2);
    const n4 = nvOf(sim);
    check("lowered: ours removed, the potion's remainder given back (≈ 200 − 12)", !isUp(sim) && n4 && n4.d > 150 && n4.d < 200, n4);
}, { nocheats: true });

// ── the shutter, the menu, the guards ──────────────────────────────────────────
test("viewfinder: the shutter — a press while raised calls ENGINE.capture.shutter with the pose (mode, zoom, the FOV set); a shutter within 10 ticks of the raise is ignored", async () => {
    const shot = spy("capture", "shutter");
    try {
        const sim = await stander("filmcam_vf_shutter", 20, 20);
        camera(sim, { slot: 0, mode: "night" });
        await sleep(14);
        sim.useItemInSlot(0);
        await waitFor(() => isUp(sim), 10, 1);
        check("a real press raised the camera", isUp(sim));
        M.ENGINE.viewfinder.shutter(sim, {});
        check("a shutter within 10 ticks of the raise is ignored (the press that aimed never shoots)", shot.calls.length === 0, shot.calls.length);
        await sleep(12);
        sim.useItemInSlot(0);
        await sleep(3);
        const a = shot.calls[0]?.args[1];
        check("a press while raised → ENGINE.capture.shutter(player, {tick, mode, zoom, vfov, tele: false})", shot.calls.length === 1 &&
            shot.calls[0].args[0]?.id === sim.id && a?.mode === "night" && a?.zoom === 1 && Math.abs(a?.vfov - fovForZoom(1)) < 1e-9 && a?.tele === false &&
            typeof a?.tick === "number", a);
        check("the shutter press keeps the camera raised", isUp(sim));
    } finally {
        shot.restore();
    }
}, { nocheats: true });

test("viewfinder: the camera menu — Sneak + Aim opens it; [Mode] and [Zoom] go onto the camera (the next raise uses them), [Picture] cycles the viewer tier, [Help] opens the handbook's camera chapter, v0.2 [View frames] → viewer.openCameraFrames, [Eject film] → film.eject", async () => {
    scriptedStart();
    const cycle = spy("viewer", "cycleTier", { returns: "text" });
    const tierOf = spy("viewer", "tierOf", { returns: "fine" }); // "fine": not the menu's own fallback ("text"), so the button proves the call
    const help = spy("book", "openChapter");
    const eject = spy("film", "eject");
    let frames;
    try {
        const sim = await stander("filmcam_vf_menu", 28, 4);
        camera(sim, { slot: 0 });
        input.sneaking(sim, true);
        await sleep(14);
        const r = await drive(async () => { sim.useItemInSlot(0); },
            [press("filmcam.msg.menu.btn.mode"), press("filmcam.msg.menu.btn.zoom"), press("filmcam.msg.menu.btn.picture"), press("filmcam.msg.menu.btn.help")]);
        check("Sneak + Aim on the lowered camera opens the menu, shown again after each change (4 pages)", r.shown.length === 4 &&
            hasKey(r.shown[0].title, "filmcam.msg.menu.title") && hasKey(r.shown[0].body, "filmcam.msg.menu.nofilm"), r.shown.map((f) => (f.buttons ?? []).length));
        check("every scripted answer reached its page; the real builders accept the content, shown outside restricted mode", r.left === 0 && r.errors.length === 0, r.errors);
        check("no [Eject film] without a film: [Mode] [Zoom] [Picture] [Help]", r.shown[0]?.buttons?.length === 4 && hasKey(r.shown[0].buttons[0].text, "filmcam.msg.menu.btn.mode"));
        check("the menu press did not raise the camera", !isUp(sim));
        const cam = handCam(sim);
        check("[Mode] then [Zoom] stored on the camera: Night view, 1.5×", cam?.mode === "night" && cam?.zoom === 1.5, cam);
        check("the page after [Mode] shows [Mode: Night view]", hasKey(r.shown[1]?.buttons?.[0]?.text, "filmcam.mode.night"));
        check("[Picture: Fine] from viewer.tierOf; pressing it → viewer.cycleTier", hasKey(r.shown[0]?.buttons?.[2]?.text, "filmcam.tier.fine") && cycle.calls.length === 1);
        check("[Help] → book.openChapter(player, 'camera')", help.calls.length === 1 && help.calls[0].args[1] === "camera", help.calls.map((c) => c.args[1]));
        // re-walk: 'No film' read as if the roll were missing — with a Film Roll in the inventory the menu says what the
        // status line says (the real inventory lookup, ctx.items.findIndex)
        filmRolls(sim, 1, 3);
        await sleep(14);
        const rReady = await drive(async () => { sim.useItemInSlot(0); }, [close]);
        check("no film loaded, a Film Roll in the inventory: the body 'Film: ready ∙ Night view' (filmcam.vf.menu_ready, as the status line), still no [Eject film]",
            rReady.shown.length === 1 && hasKey(rReady.shown[0].body, "filmcam.vf.menu_ready") && hasKey(rReady.shown[0].body, "filmcam.mode.night") &&
            !hasKey(rReady.shown[0].body, "filmcam.msg.menu.nofilm") && !(rReady.shown[0].buttons ?? []).some((b) => hasKey(b.text, "filmcam.msg.menu.btn.eject")),
            rReady.shown.map((f) => JSON.stringify(f.body)));
        input.sneaking(sim, false);
        await sleep(14);
        check("the next raise uses the stored mode and zoom (the R5 fallback: the PS5 stick / keyboard under the lock are unverified)",
            raiseNow(sim) && vfOf(sim)?.mode === "night" && vfOf(sim)?.zoom === 1.5, vfOf(sim));
        input.jump(sim);
        await sleep(2);
        loadedCamera(sim, { shot: 2, slot: 0 });
        input.sneaking(sim, true);
        await sleep(14);
        // v0.2 (owner wish 5): [View frames] → ENGINE.viewer.openCameraFrames (area P's viewer; spied here: a stub until it merges)
        frames = spy("viewer", "openCameraFrames", { returns: true });
        const rf = await drive(async () => { sim.useItemInSlot(0); }, [press("filmcam.vf.menu_frames")]);
        check("a camera with 2 shot frames: [View frames] first, [Eject film] next; pressed → viewer.openCameraFrames(the player), the menu not shown again",
            rf.shown.length === 1 && hasKey(rf.shown[0].buttons?.[0]?.text, "filmcam.vf.menu_frames") && hasKey(rf.shown[0].buttons?.[1]?.text, "filmcam.msg.menu.btn.eject") &&
            frames.calls.length === 1 && frames.calls[0].args[0]?.id === sim.id && rf.left === 0 && rf.errors.length === 0,
            { shown: rf.shown.map((f) => (f.buttons ?? []).map((b) => b.text?.translate)), calls: frames.calls.length, errors: rf.errors });
        frames.restore();
        frames = spy("viewer", "openCameraFrames", { returns: false });
        const rn = await drive(async () => { sim.useItemInSlot(0); }, [press("filmcam.vf.menu_frames"), close]);
        check("the viewer shows nothing (false): the menu comes back", rn.shown.length === 2 && frames.calls.length === 1 && rn.left === 0, { shown: rn.shown.length, calls: frames.calls.length });
        const r2 = await drive(async () => { sim.useItemInSlot(0); }, [press("filmcam.msg.menu.btn.eject")]);
        check("a camera with film: the body 'Film: 2/12 ∙ …', [Eject film] → ENGINE.film.eject", r2.shown.length === 1 &&
            hasKey(r2.shown[0].body, "filmcam.msg.menu.film") && hasKey(r2.shown[0].buttons?.[1]?.text, "filmcam.msg.menu.btn.eject") && eject.calls.length === 1,
            { shown: r2.shown.length, eject: eject.calls.length });
    } finally {
        cycle.restore(); tierOf.restore(); help.restore(); eject.restore(); frames?.restore();
    }
}, { nocheats: true });

// ── v0.2 menu round: the camera menu while the work queue holds the film ─────────
// A real shutter and a real Darkroom Table: the capture jobs are held with the E2E seam of engine/capture_area.js
// (data.holdUntil, as tests/e2e/scripts/e2e_flow.js holds them — nothing in play holds a capture), the develop job is a
// real one that waits behind ANOTHER photographer's held frame: a held capture keeps the queue's active slot, whatever
// order the queue gives captures and developments. A hold has no end of its own (a loaded server may need hundreds of
// ticks for a frame): the test releases each one, and all of them in its finally. The queue's watchdog releases an
// ACTIVE job that did no work for 400 ticks — the photographer's first frame is held about 110 ticks, the other's
// about 30 once it is the active one (every wait between is a fixed number of ticks).
test("viewfinder: the camera menu while the work queue holds the film (v0.2) — two frames of a real shutter held in the queue: 'Film: 2/12 ∙ …' AND 'still being exposed', no [Eject film]; [Develop] at a Darkroom Table with the camera in hand on top of them: both lines; the frames stored and the development still waiting: the film line and 'snapshots are still being developed', no [Eject film] — ENGINE.film.eject would answer 'Camera busy'; the queue empty: the film line alone and [Eject film]", async () => {
    const TABLE = "filmcam:darkroom_table";
    const K = {
        film: "filmcam.msg.menu.film", exposing: "filmcam.msg.menu.exposing", developing: "filmcam.vf.menu_developing", frames: "filmcam.vf.menu_frames",
        eject: "filmcam.msg.menu.btn.eject", busy: "filmcam.msg.shot.busy", develop: "filmcam.msg.dark.btn.develop",
    };
    const GAP = 13; // between two presses of one player: past the press debounce (10) and the shot gap (12)
    const jobsOf = (sim) => M.ctx.queue.jobsOf(sim.id);
    const kinds = (sim) => jobsOf(sim).map((j) => j.kind).sort();
    const buttons = (f) => (f?.buttons ?? []).map((b) => b.text?.translate);
    /** The lang keys of the body's lines, in order (lines() joins them with "§r\n" text nodes). */
    const lineKeys = (body) => (Array.isArray(body?.rawtext) ? body.rawtext : [body]).map((x) => x?.translate).filter(Boolean);
    const filmArgs = (body) => (findKey(body, K.film)?.with?.rawtext ?? []).map((x) => x.text ?? x.translate);
    const realRaise = async (sim) => {
        sim.useItemInSlot(0);
        const up = !!(await waitFor(() => isUp(sim), 12, 1));
        if (up) await sleep(12); // past the shutter guard (10 ticks after a raise) and the debounce
        return up;
    };
    /** The Shoot button with the raised camera; every capture job of the player is held where it is. */
    const shootHeld = async (sim) => {
        const n0 = handCam(sim)?.film?.n ?? 0;
        sim.useItemInSlot(0);
        await sleep(2);
        for (const j of jobsOf(sim)) if (j.kind === "capture") j.data.holdUntil = Number.POSITIVE_INFINITY;
        return (handCam(sim)?.film?.n ?? 0) - n0;
    };
    const releaseOf = (sim) => { for (const j of jobsOf(sim)) if (j.data && j.data.holdUntil) j.data.holdUntil = 0; };
    /** Sneak + Aim on the lowered camera: the menu, closed again. */
    const menuOf = async (sim) => {
        const r = await drive(async () => { sim.useItemInSlot(0); }, [close], 6);
        const f = r.shown.filter((x) => x.player === sim.name)[0];
        return { f, lines: lineKeys(f?.body), buttons: buttons(f), errors: r.errors };
    };
    let tablePos, rollA, rollB;
    scriptedStart();
    captureStart();
    try {
        const a = await stander("filmcam_vf_mq_a", 6, 4);
        const b = spawnSim("filmcam_vf_mq_b", Z.x0 + 12, Z.z0 + 4, 0);
        check("the harness observes the photographer's actionbar", proveCapture(a), CAPTURE.calls.slice(-2));
        camera(a, { slot: 0 });
        filmRolls(a, 1, 1);
        give(a, "minecraft:red_dye", 2, 2);
        give(a, "minecraft:yellow_dye", 2, 3);
        give(a, "minecraft:blue_dye", 2, 4);
        camera(b, { slot: 0 });
        filmRolls(b, 1, 1);
        await sleep(14);
        const e0 = M.ctx.health.errorCount;

        // ── 1. two frames of a real shutter, both still in the queue ──
        check("a real press raises the camera", await realRaise(a), vfOf(a));
        const shot1 = await shootHeld(a);
        await sleep(GAP - 2);
        const shot2 = await shootHeld(a);
        rollA = handCam(a)?.film?.roll;
        check("two real shutter presses: the camera counts two frames, two capture jobs of that roll are in the queue (held)", shot1 === 1 && shot2 === 1 && handCam(a)?.film?.n === 2 &&
            JSON.stringify(kinds(a)) === '["capture","capture"]' && jobsOf(a).every((j) => j.data?.roll === rollA), { shot1, shot2, film: handCam(a)?.film, jobs: kinds(a) });
        input.jump(a);
        await sleep(2);
        check("Jump lowers the camera", restored(a), state(a));
        input.sneaking(a, true);
        await sleep(GAP);
        const m1 = await menuOf(a);
        check("(a) the menu while the roll's frames are still being exposed: 'Film: 2/12 ∙ <mode>' FIRST and the 'still being exposed' line under it (that line used to stand in the film line's place)",
            JSON.stringify(m1.lines) === JSON.stringify([K.film, K.exposing]) && JSON.stringify(filmArgs(m1.f?.body)) === JSON.stringify(["2", "12", "filmcam.mode.plain"]), { lines: m1.lines, body: m1.f?.body });
        check("…[View frames] first, no [Eject film]", m1.buttons[0] === K.frames && !m1.buttons.includes(K.eject) && m1.errors.length === 0, m1.buttons);

        // ── 2. another photographer's frame, held: the queue's active slot stays taken after A's frames ──
        check("the other photographer raises with a real press", await realRaise(b), vfOf(b));
        const shotB = await shootHeld(b);
        rollB = handCam(b)?.film?.roll;
        input.jump(b);
        check("the other photographer's frame is in the queue too (held)", shotB === 1 && JSON.stringify(kinds(b)) === '["capture"]' && !!rollB && rollB !== rollA, { shotB, jobs: kinds(b) });

        // ── 3. [Develop] at the table with the camera in hand, the frames still exposing ──
        input.sneaking(a, false);
        const at = a.location;
        tablePos = { x: Math.floor(at.x), y: Y, z: Math.floor(at.z) + 2 };
        dim.setBlockType(tablePos, TABLE);
        await sleep(GAP);
        const rt = await drive(async () => { a.useItemInSlotOnBlock(0, tablePos, Direction.North, { x: 0.5, y: 0.5, z: 0 }); }, [press(K.develop)], 3);
        check("a tap on the Darkroom Table with the camera in hand, [Develop snapshots: 2]: a real develop job joins the two captures", rt.left === 0 && rt.errors.length === 0 &&
            JSON.stringify(kinds(a)) === '["capture","capture","develop"]', { jobs: kinds(a), shown: rt.shown.map((f) => buttons(f)), left: rt.left });
        input.sneaking(a, true);
        await sleep(GAP);
        const m2 = await menuOf(a);
        check("(b) frames still being exposed AND the development queued: the film line, then both lines — one per reason the film can't be ejected yet",
            JSON.stringify(m2.lines) === JSON.stringify([K.film, K.exposing, K.developing]) && JSON.stringify(filmArgs(m2.f?.body)) === JSON.stringify(["2", "12", "filmcam.mode.plain"]), { lines: m2.lines, jobs: kinds(a) });
        check("…no [Eject film]", m2.buttons[0] === K.frames && !m2.buttons.includes(K.eject), m2.buttons);

        // ── 4. the frames are stored; the development waits (the queue's slot is the other photographer's held frame) ──
        releaseOf(a);
        await waitFor(() => !jobsOf(a).some((j) => j.kind === "capture"), 600, 1);
        await sleep(GAP);
        const premise = { a: kinds(a), b: kinds(b), stored: M.ctx.kv.ids().filter((k) => k.startsWith(`filmcam:fr|${rollA}|`)).length };
        if (check("the scene for (c): both frames are stored, the player's only job is the development, still in the queue behind the other photographer's held frame",
            JSON.stringify(premise.a) === '["develop"]' && JSON.stringify(premise.b) === '["capture"]' && premise.stored >= 2, premise)) {
            const m3 = await menuOf(a);
            check("(c) the film is being developed and nothing exposes: the film line and 'Snapshots are still being developed …' (before: the film line alone, [Eject film] gone without a word)",
                JSON.stringify(m3.lines) === JSON.stringify([K.film, K.developing]), { lines: m3.lines, body: m3.f?.body });
            check("…no [Eject film], [View frames] first", m3.buttons[0] === K.frames && !m3.buttons.includes(K.eject), m3.buttons);
            const bar0 = CAPTURE.calls.length;
            const rj = await drive(async () => { M.ENGINE.film.eject(a); }, [], 3);
            check("the line tells the truth: ENGINE.film.eject now answers 'Camera busy, try again' — no confirmation, the film stays", actionbarWith(bar0, a.name, K.busy).length >= 1 &&
                rj.shown.length === 0 && handCam(a)?.film?.n === 2 && JSON.stringify(kinds(a)) === '["develop"]', { shown: rj.shown.length, film: handCam(a)?.film, jobs: kinds(a) });
        }

        // ── 5. the queue empties: 'in a moment' has come ──
        releaseOf(b);
        await waitFor(() => M.ctx.queue.status().size === 0, 1500, 1);
        await sleep(GAP);
        const cam = handCam(a);
        const c = a.getComponent("minecraft:inventory").container;
        let snaps = 0;
        for (let i = 0; i < c.size; i++) if (c.getItem(i)?.typeId.startsWith("filmcam:snapshot_")) snaps++;
        check("the development is done: two snapshots, the film still in the camera (n 2, both frames marked developed)", snaps === 2 && cam?.film?.roll === rollA && cam.film.n === 2 &&
            JSON.stringify(cam.film.dev) === "[0,1]", { snaps, film: cam?.film });
        const m4 = await menuOf(a);
        check("the menu now: the film line alone, and [Eject film] is back (after [View frames])", JSON.stringify(m4.lines) === JSON.stringify([K.film]) && m4.buttons[0] === K.frames && m4.buttons[1] === K.eject, { lines: m4.lines, buttons: m4.buttons });
        check("no engine error on the way", M.ctx.health.errorCount === e0, M.ctx.health.errorCount - e0);
    } finally {
        try { for (const j of M.ctx.queue.jobs()) if (j.data && j.data.holdUntil) j.data.holdUntil = 0; } catch { /* */ }
        captureEnd();
        scriptedEnd();
        try { if (tablePos) dim.setBlockType(tablePos, "minecraft:air"); } catch { /* */ }
        await waitFor(() => M.ctx.queue.status().size === 0, 600, 2);
        for (const r of [rollA, rollB]) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
    }
}, { nocheats: true });

test("viewfinder: a raised block tap is the shutter on every input — a Touch player's tap on a door within reach shoots once and is cancelled (the door stays shut)", async () => {
    // integration rule (core/press.js, 2026-12-13): with the camera raised a block or entity tap is the shutter, always
    // cancelled, whatever the input — it was "crosshair inputs only", which made close-range shots impossible on an iPad
    const X0 = Z.x0 + 24, Z0 = Z.z0 + 24;
    const door = { x: X0, y: Y, z: Z0 + 2 }, doorTop = { x: X0, y: Y + 1, z: Z0 + 2 };
    const name = "filmcam_vf_touch";
    const shot = spy("capture", "shutter");
    // the block before-event as its LAST subscriber sees it: after the press router set (or left) ev.cancel
    const taps = [];
    const onTap = world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
        try {
            if (ev.player.name === name) taps.push({ typeId: ev.block.typeId, cancel: ev.cancel, first: ev.isFirstEvent, tick: system.currentTick });
        } catch { /* a read failed: the checks see no entry */ }
    });
    const openBit = () => dim.getBlock(door)?.permutation.getState("open_bit");
    scriptedStart();
    try {
        const sim = spawnSim(name, X0, Z0, 0);
        input.mode(sim, "Touch");
        dim.getBlock(door)?.setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: false, open_bit: false }));
        dim.getBlock(doorTop)?.setPermutation(BlockPermutation.resolve("minecraft:wooden_door", { upper_block_bit: true, open_bit: false }));
        camera(sim, { slot: 0 });
        await sleep(14);
        check("setup: a whole wooden door stands closed 1.5 blocks ahead", dim.getBlock(doorTop)?.typeId === "minecraft:wooden_door" && openBit() === false, { open: openBit() });
        const chatOk = proveChat(sim);
        const c0 = chats.length;
        sim.useItemInSlot(0);
        await waitFor(() => isUp(sim), 10, 1);
        check("Touch (injected): a real press raised the camera", isUp(sim), state(sim));
        if (chatOk) check("…the first-raise line for touch: Sneak + Aim / Shoot (filmcam.msg.hint.first with the vanilla Sneak)",
            chatWith(c0, sim.name, "filmcam.msg.hint.first").length === 1 && chatWith(c0, sim.name, "filmcam.vf.hint.first_keyboard").length === 0, chats.slice(c0).map((c) => c.message));
        await sleep(12); // past the 10-tick shutter guard and the press debounce
        const t0 = taps.length;
        sim.useItemInSlotOnBlock(0, door, Direction.North, { x: 0.5, y: 0.5, z: 0 });
        await sleep(4);
        const onDoor = taps.slice(t0).filter((t) => t.typeId === "minecraft:wooden_door");
        check("the tap reached the block before-event and the press router cancelled it", onDoor.length >= 1 && onDoor.every((t) => t.cancel === true), onDoor);
        check("…so vanilla did not act: the door stayed shut", openBit() === false, { open: openBit() });
        check("…and it was the shutter: ENGINE.capture.shutter once, for this player, with the raised pose", shot.calls.length === 1 && shot.calls[0].args[0]?.id === sim.id &&
            shot.calls[0].args[1]?.mode === "plain" && shot.calls[0].args[1]?.zoom === 1, shot.calls.map((c) => c.args[1]));
        check("…the camera stays raised", isUp(sim), state(sim));
        input.jump(sim);
        await sleep(2);
        check("Jump lowers and restores", restored(sim), state(sim));
    } finally {
        world.beforeEvents.playerInteractWithBlock.unsubscribe(onTap);
        shot.restore();
        scriptedEnd();
        for (const p of [doorTop, door]) try { dim.setBlockType(p, "minecraft:air"); } catch { /* */ }
    }
}, { nocheats: true });

test("viewfinder: the Sneak toggle — after a Sneak-lower a touch player stays crouched: Aim / Shoot raises again any time later (not the menu), also after a Jump-lower, until the next Sneak press; a PS5 (○ hold) and a keyboard (Shift) get the menu from a new press, or with ○ still held from the press that lowered", async () => {
    // retail walk (touch, 1.26.70.3): the Sneak button is a toggle and the client re-asserts isSneaking, so the tap that
    // lowered the camera leaves the player crouched. Simulated players have no input: the Sneak / Jump presses and the
    // crouch (isSneaking) are injected (ctx.inject), the Aim / Shoot / Use presses are real (useItemInSlot → itemUse).
    const menu = spy("viewfinder", "menu");
    scriptedStart();
    captureStart();
    try {
        const sim = await stander("filmcam_vf_toggle", 8, 28);
        proveCapture(sim);
        input.mode(sim, "Touch");
        camera(sim, { slot: 0 });
        await sleep(14);
        const aim = async () => {
            sim.useItemInSlot(0);
            await sleep(3);
        };
        const tHint = CAPTURE.calls.length;
        await aim();
        check("touch: raised", isUp(sim), state(sim));
        const touchHint = actionbarWith(tHint, sim.name, "filmcam.msg.hint.touch");
        check("…the touch control hint teaches the vanilla Jump to lower, not Sneak (a Sneak tap leaves the player crouched)", touchHint.length > 0 &&
            hasKey(touchHint.at(-1).value, "hudScreen.tooltip.basic.jump") && !hasKey(touchHint.at(-1).value, "hudScreen.tooltip.basic.sneak"), captured(tHint, sim.name, "actionbar").map((c) => c.value));
        await sleep(12);
        input.sneak(sim); // the Sneak tap lowers ...
        input.sneaking(sim, true); // ... and turns crouching on for good (the touch toggle)
        await sleep(2);
        const mark = vfOf(sim)?.sneakAt;
        check("a Sneak press lowers and sets the 'lowered by Sneak' mark", !isUp(sim) && typeof mark === "number", vfOf(sim));
        await sleep(30);
        await aim();
        check("30 ticks later, still crouched: Aim / Shoot RAISES the camera (the old 20-tick guard opened the camera menu)", isUp(sim) && menu.calls.length === 0,
            { raised: isUp(sim), menu: menu.calls.length });
        await sleep(12);
        input.jump(sim); // the touch way down: the crouch stays on
        await sleep(30);
        check("a Jump-lower keeps the mark (the crouch is still on)", !isUp(sim) && vfOf(sim)?.sneakAt === mark, vfOf(sim));
        M.inject.sneakHeld(sim.id, true); // a held Sneak button reading: touch reports a 1-tick pulse, never trusted there
        await aim();
        M.inject.sneakHeld(sim.id, undefined);
        check("…so Aim / Shoot raises again, no menu (on touch even a held Sneak reading changes nothing: the mark decides)", isUp(sim) && menu.calls.length === 0,
            { raised: isUp(sim), menu: menu.calls.length });
        await sleep(12);
        input.jump(sim);
        await sleep(12);
        input.sneak(sim); // the next Sneak tap: the toggle off
        input.sneaking(sim, false);
        await sleep(2);
        check("the next Sneak press while lowered clears the mark (and raises nothing)", vfOf(sim)?.sneakAt === null && !isUp(sim), vfOf(sim));
        input.sneak(sim); // and on again: crouched by a new press
        input.sneaking(sim, true);
        await sleep(12);
        await aim();
        check("crouched by a new Sneak press, Aim / Shoot opens the camera menu", menu.calls.length === 1 && !isUp(sim), { menu: menu.calls.length, raised: isUp(sim) });
        input.sneaking(sim, false);

        // a PS5 guest (Gamepad: ○ is hold-to-sneak, L2 = Use) — a fresh player: the first raise names Sneak + Use
        const pad = await stander("filmcam_vf_pad", 12, 28);
        proveCapture(pad);
        input.mode(pad, "Gamepad");
        camera(pad, { slot: 0 });
        await sleep(14);
        const chatOk = proveChat(pad);
        const c0 = chats.length, t0 = CAPTURE.calls.length;
        pad.useItemInSlot(0);
        await sleep(3);
        check("PS5: L2 raised the camera", isUp(pad), state(pad));
        if (chatOk) check("…the first-raise line for a controller: Sneak + Use (filmcam.vf.hint.first_controller), not Aim / Shoot",
            chatWith(c0, pad.name, "filmcam.vf.hint.first_controller").length === 1 && chatWith(c0, pad.name, "filmcam.msg.hint.first").length === 0, chats.slice(c0).map((c) => c.message));
        const padHint = actionbarWith(t0, pad.name, "filmcam.msg.hint.controller");
        check("…the control hint for a controller names the vanilla Sneak to lower", padHint.length > 0 && hasKey(padHint.at(-1).value, "hudScreen.tooltip.basic.sneak"),
            captured(t0, pad.name, "actionbar").map((c) => c.value));
        await sleep(12);
        input.sneak(pad); // ○ pressed: lowers
        input.sneaking(pad, true);
        await sleep(3);
        input.sneaking(pad, false); // ○ released
        check("PS5: ○ lowers", !isUp(pad) && typeof vfOf(pad)?.sneakAt === "number", vfOf(pad));
        await sleep(12);
        pad.useItemInSlot(0);
        await sleep(3);
        check("…L2 without ○ raises again", isUp(pad) && menu.calls.length === 1, { raised: isUp(pad), menu: menu.calls.length });
        await sleep(12);
        input.jump(pad);
        await sleep(12);
        input.sneak(pad); // ○ held again: a new press
        input.sneaking(pad, true);
        await sleep(12);
        pad.useItemInSlot(0);
        await sleep(3);
        check("PS5: ○ held again (a new press) + L2 opens the camera menu", menu.calls.length === 2 && !isUp(pad), { menu: menu.calls.length, raised: isUp(pad) });
        input.sneaking(pad, false);
        // the beta checklist's PS5 path (the stick may not work under the lock → the menu for zoom and mode): on the RAISED
        // camera hold ○ — that press lowers it and sets the mark — and press L2 while still holding
        await sleep(12);
        pad.useItemInSlot(0);
        await sleep(3);
        check("PS5: L2 raised the camera again", isUp(pad), state(pad));
        await sleep(12);
        input.sneak(pad); // ○ pressed on the raised camera: lowers, sets the mark ...
        input.sneaking(pad, true);
        M.inject.sneakHeld(pad.id, true); // ... and stays held (getButtonState Pressed: a simulated player can't hold a button)
        await sleep(12);
        check("PS5: ○ on the raised camera lowers it (the mark set)", !isUp(pad) && typeof vfOf(pad)?.sneakAt === "number", vfOf(pad));
        pad.useItemInSlot(0);
        await sleep(3);
        check("PS5: L2 while still holding that ○ opens the camera menu (the mark alone re-raised the camera every time)", menu.calls.length === 3 && !isUp(pad),
            { menu: menu.calls.length, raised: isUp(pad) });
        M.inject.sneakHeld(pad.id, undefined);
        input.sneaking(pad, false);

        // keyboard: Shift is hold-to-sneak, right click = Use
        input.mode(pad, "KeyboardAndMouse");
        await sleep(12);
        pad.useItemInSlot(0);
        await sleep(3);
        check("keyboard: right click raised", isUp(pad), state(pad));
        await sleep(12);
        input.sneak(pad); // Shift: lowers
        input.sneaking(pad, true);
        await sleep(3);
        input.sneaking(pad, false);
        await sleep(12);
        input.sneak(pad); // Shift held again
        input.sneaking(pad, true);
        await sleep(12);
        pad.useItemInSlot(0);
        await sleep(3);
        check("keyboard: Shift-lower, then Shift held again + right click opens the camera menu", menu.calls.length === 4 && !isUp(pad), { menu: menu.calls.length, raised: isUp(pad) });
        input.sneaking(pad, false);
    } finally {
        menu.restore();
        scriptedEnd();
    }
}, { nocheats: true });

test("viewfinder: guards — a raised photographer's block breaks and attacks are cancelled", async () => {
    const pos = { x: Z.x0 + 28, y: Y, z: Z.z0 + 14 };
    let cow;
    try {
        const sim = await stander("filmcam_vf_guard", 28, 12, GameMode.Creative);
        dim.setBlockType(pos, "minecraft:stone");
        camera(sim, { slot: 0 });
        await sleep(14);
        check("raised (creative)", raiseNow(sim));
        sim.breakBlock(pos, Direction.North);
        await sleep(6);
        check("a raised photographer's block break is cancelled (the stone stays)", dim.getBlock(pos)?.typeId === "minecraft:stone", dim.getBlock(pos)?.typeId);
        cow = dim.spawnEntity("minecraft:cow", { x: Z.x0 + 29.5, y: Y, z: Z.z0 + 13.5 });
        await sleep(3);
        const h0 = cow.getComponent("minecraft:health")?.currentValue;
        sim.attackEntity(cow);
        await sleep(4);
        const h1 = cow.isValid ? cow.getComponent("minecraft:health")?.currentValue : -1;
        check("a raised photographer's attack is cancelled (the cow's health unchanged)", h0 !== undefined && h1 === h0, { h0, h1 });
        check("still raised", isUp(sim));
        input.jump(sim);
        await sleep(2);
        sim.breakBlock(pos, Direction.North);
        await sleep(6);
        check("lowered: breaking works again", dim.getBlock(pos)?.typeId !== "minecraft:stone", dim.getBlock(pos)?.typeId);
    } finally {
        try { cow?.remove(); } catch { /* */ }
        try { dim.setBlockType(pos, "minecraft:air"); } catch { /* */ }
        clearItems(pos);
    }
}, { nocheats: true });


