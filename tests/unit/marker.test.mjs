// src/behavior_pack/scripts/core/marker.js — run: node --test tests/unit/marker.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    MARKER_KEY, MARKER_VERSION, LOCK_MOVEMENT, LOCK_SNEAK, LOCK_JUMP, RAISE_LOCKS, KNOWN_LOCKS, HUD_ALL, HUD_TOUCH_CONTROLS,
    FOV_CLEAR_COMMAND, SOUND_LOWER, SPAWN_PASS_KEEP, SPAWN_PASS_FINAL,
    plannedLocks, plannedHud, planMarker, serializeMarker, parseMarker, withNv, withoutLock, withDead,
    planRestore, deathPlan, damagedPlan, restoreIfStale, fixPlan, spawnPasses,
} from "../../src/behavior_pack/scripts/core/marker.js";
import { NV_SIG } from "../../src/behavior_pack/scripts/core/nv_policy.js";

// ── A fake player that executes steps (engine semantics from F20, F26, F27) ────

function fakePlayer(over = {}) {
    return {
        locks: new Set(over.locks ?? []), // disabled InputPermissionCategory values
        hud: new Set(over.hud ?? []),     // hidden HudElement values
        title: over.title ?? "",
        fov: over.fov ?? "default",
        camera: over.camera ?? "default",
        nv: over.nv ? { ...over.nv } : null,
        dp: over.dp,
        sounds: [],
    };
}

function nvAdd(p, d, a) {
    const e = p.nv;
    if (!e || a > e.amplifier) p.nv = { duration: d, amplifier: a };
    else if (a === e.amplifier && e.duration >= 0 && (d < 0 || d >= e.duration)) e.duration = d;
}

function apply(p, steps) {
    for (const s of steps) {
        switch (s.op) {
            case "markerWrite": p.dp = serializeMarker(s.marker); break;
            case "markerDelete": p.dp = undefined; break;
            case "lock": p.locks.add(s.category); break;
            case "unlock": p.locks.delete(s.category); break;
            case "hudHide": for (const e of s.elements) p.hud.add(e); break;
            case "hudReset": for (const e of s.elements) p.hud.delete(e); break;
            case "firstPerson": p.camera = "first_person"; break;
            case "camClear": p.camera = "default"; break;
            case "setFov": p.fov = s.fov; break;
            case "fovClear": p.fov = "default"; break;
            case "title": p.title = s.code; break;
            case "titleClear": p.title = "§r"; break;
            case "nvAdd": nvAdd(p, s.duration, s.amplifier); break;
            case "nvRemove": p.nv = null; break;
            case "sound": p.sounds.push(s.id); break;
            default: throw new Error(`unknown op ${s.op}`);
        }
    }
    return p;
}

/** What the player sees and can do (the overlay shows while the title is one of our codes). */
const view = (p) => ({
    locks: [...p.locks].sort((a, b) => a - b), hud: [...p.hud].sort((a, b) => a - b),
    overlay: p.title.startsWith("§f§c"), fov: p.fov, camera: p.camera, nv: p.nv ? { ...p.nv } : null,
});

/** Apply what a raise planned in `m` (what the viewfinder does after writing the marker). */
function applyRaise(p, m, nvAdded = false) {
    apply(p, [{ op: "markerWrite", marker: m }]);
    for (const c of m.locks) p.locks.add(c);
    for (const e of m.hud) p.hud.add(e);
    p.camera = "first_person"; p.fov = 70; p.title = "§f§c§2";
    if (nvAdded) nvAdd(p, NV_SIG, 0);
    return p;
}

const ENABLED = { movement: true, jump: true, sneak: true };
const mk = (over = {}) => planMarker({ t: 1000, camId: "abc12345", locks: plannedLocks(ENABLED), hud: plannedHud([]), ...over });

test("constants", () => {
    assert.equal(MARKER_KEY, "filmcam:vf");
    assert.equal(MARKER_VERSION, 1);
    assert.deepEqual([LOCK_MOVEMENT, LOCK_SNEAK, LOCK_JUMP], [2, 5, 6], "InputPermissionCategory 2.8.0 values");
    assert.deepEqual(RAISE_LOCKS, [2, 6, 5], "Movement, Jump, Sneak — the spec's order");
    assert.ok(!KNOWN_LOCKS.includes(1), "Camera (1) is never ours");
    assert.equal(HUD_TOUCH_CONTROLS, 3);
    assert.equal(HUD_ALL.length, 13);
    assert.equal(FOV_CLEAR_COMMAND, "camera @s fov_clear");
    assert.equal(SOUND_LOWER, "item.spyglass.stop_using");
    assert.deepEqual([SPAWN_PASS_KEEP, SPAWN_PASS_FINAL], [2, 40]);
});

test("plannedLocks: only the categories enabled right now, in the order Movement, Jump, Sneak (fail closed)", () => {
    assert.deepEqual(plannedLocks(ENABLED), [2, 6, 5]);
    assert.deepEqual(plannedLocks({ movement: true, jump: false, sneak: true }), [2, 5]);
    assert.deepEqual(plannedLocks({}), []);
    assert.deepEqual(plannedLocks({ movement: /** @type {any} */ (1), jump: true }), [6], "only exactly true counts");
});

test("plannedHud: every element not already hidden, never TouchControls", () => {
    const all = plannedHud([]);
    assert.equal(all.length, 12);
    assert.ok(!all.includes(HUD_TOUCH_CONTROLS));
    assert.deepEqual(plannedHud([0, 4, 3]), HUD_ALL.filter((e) => ![0, 3, 4].includes(e)), "another add-on's hides stay theirs");
    assert.deepEqual(plannedHud(HUD_ALL), []);
});

test("planMarker: the spec's shape, fixed key order, small, no aliasing of the planned lists", () => {
    const locks = [2, 6, 5], hud = [0, 1];
    const m = planMarker({ t: 77, camId: "k3j9a0zz", locks, hud });
    locks.push(9); hud.push(2);
    assert.deepEqual(m, {
        v: 1, t: 77, camId: "k3j9a0zz", locks: [2, 6, 5], hud: [0, 1], title: 1, fov: 1, cam: 1,
        nv: { own: 0, at: null, prev: null }, fog: 0, dead: 0,
    });
    const json = serializeMarker(m);
    assert.equal(json, '{"v":1,"t":77,"camId":"k3j9a0zz","locks":[2,6,5],"hud":[0,1],"title":1,"fov":1,"cam":1,"nv":{"own":0,"at":null,"prev":null},"fog":0,"dead":0}');
    const big = serializeMarker(mk({ nv: { own: 1, at: 123456789, prev: { d: 9600, a: 3, t: 123456789 } } }));
    assert.ok(big.length < 300, `marker ${big.length} B`);
});

test("parseMarker: round trip; unreadable or foreign values → null", () => {
    const m = mk({ nv: { own: 1, at: 1000, prev: { d: 3000, a: 0, t: 990 } } });
    assert.deepEqual(parseMarker(serializeMarker(m)), m);
    assert.deepEqual(parseMarker(JSON.parse(serializeMarker(m))), m, "an object is accepted too");
    for (const bad of [undefined, null, 42, true, "", "{", "null", "[]", "[1]", '"x"',
        '{"v":2,"t":5}', '{"v":1,"t":-1}', '{"v":1,"t":1.5}', '{"v":1}', '{"t":5}']) {
        assert.equal(parseMarker(bad), null, `bad: ${String(bad)}`);
    }
});

test("parseMarker sanitizes without inventing changes", () => {
    const m = parseMarker(JSON.stringify({
        v: 1, t: 5, camId: 7, locks: [1, 2, 2, 99, "6", 5, 9.5, 12], hud: [3, 13, -1, 4, 4, "5", 12],
        title: "1", fov: true, cam: 1, nv: { own: 1, at: "x", prev: { d: 10, a: -1, t: 0 } }, dead: 2,
    }));
    assert.deepEqual(m, {
        v: 1, t: 5, camId: "", locks: [2, 5, 12], hud: [4, 12], title: 0, fov: 0, cam: 1,
        nv: { own: 1, at: null, prev: null }, fog: 0, dead: 0,
    });
    const bare = parseMarker('{"v":1,"t":0}');
    assert.deepEqual(bare, { v: 1, t: 0, camId: "", locks: [], hud: [], title: 0, fov: 0, cam: 0, nv: { own: 0, at: null, prev: null }, fog: 0, dead: 0 });
    assert.deepEqual(planRestore(bare), [{ op: "sound", id: SOUND_LOWER }, { op: "markerDelete" }], "nothing listed → nothing undone");
});

test("withNv / withoutLock / withDead return copies and leave the original untouched", () => {
    const m = mk();
    const before = serializeMarker(m);
    assert.deepEqual(withoutLock(m, LOCK_JUMP).locks, [2, 5]);
    assert.equal(withDead(m).dead, 1);
    assert.deepEqual(withNv(m, { own: 1, at: 5, prev: null }).nv, { own: 1, at: 5, prev: null });
    assert.equal(serializeMarker(m), before);
});

test("planRestore: reverse order — cam, fov (setFov() + the command fallback), NV, title, HUD, locks last-first, sound, delete", () => {
    const m = mk({ nv: { own: 1, at: 1000, prev: null } });
    const steps = planRestore(m, { nv: { duration: NV_SIG - 50, amplifier: 0 }, now: 1050 });
    assert.deepEqual(steps, [
        { op: "camClear" },
        { op: "fovClear", fallback: FOV_CLEAR_COMMAND },
        { op: "nvRemove" },
        { op: "titleClear" },
        { op: "hudReset", elements: m.hud },
        { op: "unlock", category: LOCK_SNEAK },
        { op: "unlock", category: LOCK_JUMP },
        { op: "unlock", category: LOCK_MOVEMENT },
        { op: "sound", id: SOUND_LOWER },
        { op: "markerDelete" },
    ]);
    assert.equal(planRestore(m, { keep: true }).some((s) => s.op === "markerDelete"), false, "keep leaves the marker");
});

test("planRestore never unlocks a category the marker does not list (never a blind unlock)", () => {
    for (const locks of [[], [2], [6, 5], [2, 6, 5]]) {
        const steps = planRestore(mk({ locks }));
        assert.deepEqual(steps.filter((s) => s.op === "unlock").map((s) => s.category), locks.slice().reverse());
    }
    assert.deepEqual(damagedPlan(), [{ op: "titleClear" }, { op: "markerDelete" }]);
    assert.deepEqual(damagedPlan(true), [{ op: "titleClear" }]);
});

test("planRestore: NV per the policy — ours removed and the player's own remainder re-added; theirs kept; never after a death", () => {
    const prev = { d: 3000, a: 0, t: 1000 };
    const m = mk({ nv: { own: 1, at: 1000, prev } });
    const oursNow = { duration: NV_SIG - 100, amplifier: 0 };
    assert.deepEqual(planRestore(m, { nv: oursNow, now: 1100 }).filter((s) => s.op.startsWith("nv")), [
        { op: "nvRemove" }, { op: "nvAdd", duration: 2900, amplifier: 0, showParticles: true },
    ]);
    assert.deepEqual(planRestore(m, { nv: { duration: 9000, amplifier: 0 }, now: 1100 }).filter((s) => s.op.startsWith("nv")), [], "a potion is never removed");
    assert.deepEqual(planRestore(withDead(m), { nv: oursNow, now: 1100 }).filter((s) => s.op.startsWith("nv")), [{ op: "nvRemove" }]);
    assert.deepEqual(planRestore(m, { nv: null, now: 1100 }).filter((s) => s.op.startsWith("nv")), [], "no effect: nothing to do");
});

test("deathPlan: dead = 1 written first, then the client steps only; no NV, no sound, the marker kept", () => {
    const m = mk({ nv: { own: 1, at: 1000, prev: { d: 3000, a: 0, t: 1000 } } });
    const steps = deathPlan(m);
    assert.deepEqual(steps.map((s) => s.op), ["markerWrite", "camClear", "fovClear", "titleClear", "hudReset", "unlock", "unlock", "unlock"]);
    assert.equal(steps[0].marker.dead, 1);
    assert.equal(steps[0].marker.t, m.t, "same nonce");
    assert.equal(m.dead, 0, "the in-memory copy is not mutated");
});

test("raise then restore returns the player to exactly where it was, keeping another add-on's hides and locks", () => {
    const p = fakePlayer({ locks: [1], hud: [0, 11], nv: null });
    const original = view(p);
    const m = planMarker({ t: 1000, camId: "a", locks: plannedLocks({ movement: true, jump: true, sneak: true }), hud: plannedHud(p.hud), nv: { own: 1, at: 1000, prev: null } });
    applyRaise(p, m, true);
    assert.notDeepEqual(view(p), original);
    apply(p, planRestore(parseMarker(p.dp), { nv: p.nv, now: 1000 }));
    assert.deepEqual(view(p), original);
    assert.equal(p.dp, undefined, "marker deleted");
});

test("restore is idempotent: a second run (marker kept) changes nothing", () => {
    const p = fakePlayer({ nv: { duration: 250, amplifier: 0 } });
    const original = view(p);
    // a potion with ≤ 300 left at the raise: remembered, and ours (longer) takes over
    const m = planMarker({ t: 1000, camId: "a", locks: [2, 6, 5], hud: plannedHud([]), nv: { own: 1, at: 1000, prev: { d: 250, a: 0, t: 1000 } } });
    applyRaise(p, m, true);
    assert.deepEqual(p.nv, { duration: NV_SIG, amplifier: 0 });
    apply(p, planRestore(parseMarker(p.dp), { keep: true, nv: p.nv, now: 1000 }));
    const once = view(p);
    assert.deepEqual(once, original, "ours removed, the potion's 250 ticks re-added");
    apply(p, planRestore(parseMarker(p.dp), { keep: true, nv: p.nv, now: 1000 }));
    assert.deepEqual(view(p), once, "the re-added potion now reads theirs: not removed, not re-added twice");
    apply(p, planRestore(parseMarker(p.dp), { nv: p.nv, now: 1000 }));
    assert.deepEqual(view(p), once);
    assert.equal(p.dp, undefined);
});

test("restoreIfStale: no marker and no session → none; a dead player is skipped (the marker waits)", () => {
    assert.deepEqual(restoreIfStale({ raw: undefined, health: 20, now: 5 }), { action: "none", steps: [], endSession: false });
    const raw = serializeMarker(mk());
    assert.deepEqual(restoreIfStale({ raw, health: 0, now: 5 }), { action: "dead", steps: [], endSession: false });
    assert.equal(restoreIfStale({ raw, health: -3, now: 5 }).action, "dead");
    assert.equal(restoreIfStale({ raw, health: NaN, now: 5 }).action, "dead", "unknown health is not alive");
    assert.equal(restoreIfStale({ raw, health: 0, session: { t: 1000, marker: mk() }, now: 5 }).action, "dead", "the watchdog on a dead player");
});

test("restoreIfStale: a live session with the marker's nonce is never restored", () => {
    const m = mk();
    assert.deepEqual(restoreIfStale({ raw: serializeMarker(m), health: 20, session: { t: m.t, marker: m }, now: m.t + 40 }, { keep: true }),
        { action: "live", steps: [], endSession: false });
});

test("restoreIfStale: a session whose marker is missing or unreadable ends from its in-memory copy", () => {
    const m = mk({ locks: [2, 6] });
    for (const raw of [undefined, "{broken"]) {
        const r = restoreIfStale({ raw, health: 20, session: { t: m.t, marker: m }, now: m.t + 3 });
        assert.equal(r.action, "endSession");
        assert.equal(r.endSession, true);
        assert.deepEqual(r.steps.filter((s) => s.op === "unlock").map((s) => s.category), [6, 2]);
        assert.equal(r.steps.at(-1).op, "markerDelete");
    }
});

test("restoreIfStale: a stored marker of another nonce under a live session is restored and the session ends", () => {
    const stored = mk({ t: 900, locks: [2] });
    const r = restoreIfStale({ raw: serializeMarker(stored), health: 20, session: { t: 1000, marker: mk() }, now: 1010 });
    assert.equal(r.action, "endSession");
    assert.deepEqual(r.steps.filter((s) => s.op === "unlock").map((s) => s.category), [2]);
});

test("restoreIfStale with no session restores the stored marker (keep honoured); unreadable → title only", () => {
    const raw = serializeMarker(mk());
    const kept = restoreIfStale({ raw, health: 20, now: 1100 }, { keep: true });
    assert.equal(kept.action, "restore");
    assert.equal(kept.steps.some((s) => s.op === "markerDelete"), false);
    assert.equal(restoreIfStale({ raw, health: 20, now: 1100 }).steps.at(-1).op, "markerDelete");
    assert.deepEqual(restoreIfStale({ raw: "garbage", health: 20, now: 1 }).steps, [{ op: "titleClear" }, { op: "markerDelete" }]);
    assert.deepEqual(restoreIfStale({ raw: '{"v":9,"t":1}', health: 20, now: 1 }, { keep: true }).steps, [{ op: "titleClear" }]);
});

test("spawnPasses: +2 ticks with keep, +40 without", () => {
    assert.deepEqual(spawnPasses(500), [{ at: 502, keep: true }, { at: 540, keep: false }]);
});

test("event order: join with a stale marker → +2 restores and keeps it, +40 restores and deletes it, then nothing", () => {
    // the player left (or the server restarted) while raised: the marker and the client state persisted
    const p = fakePlayer();
    const original = view(p);
    applyRaise(p, mk({ nv: { own: 1, at: 1000, prev: null } }), true);
    const spawn = 1200;
    const [early, late] = spawnPasses(spawn);
    let r = restoreIfStale({ raw: p.dp, health: 20, now: early.at, nv: p.nv }, { keep: early.keep });
    assert.equal(r.action, "restore");
    apply(p, r.steps);
    assert.ok(p.dp !== undefined, "+2 keeps the marker");
    assert.deepEqual({ ...view(p), nv: null }, original);
    // a client still loading may have missed the commands: the +40 pass sends them again and deletes the marker
    p.camera = "first_person"; p.title = "§f§c§2";
    r = restoreIfStale({ raw: p.dp, health: 20, now: late.at, nv: p.nv }, { keep: late.keep });
    apply(p, r.steps);
    assert.equal(p.dp, undefined);
    assert.deepEqual({ ...view(p), nv: null }, original);
    assert.equal(restoreIfStale({ raw: p.dp, health: 20, now: late.at + 20 }).action, "none", "the watchdog finds nothing");
});

test("event order: a raise at +20 then the +40 pass — the live session is never restored", () => {
    const p = fakePlayer();
    applyRaise(p, mk({ t: 900 }));
    const spawn = 1000;
    apply(p, restoreIfStale({ raw: p.dp, health: 20, now: spawn + 2 }, { keep: true }).steps);
    const fresh = mk({ t: spawn + 20 });
    applyRaise(p, fresh);
    const r = restoreIfStale({ raw: p.dp, health: 20, session: { t: fresh.t, marker: fresh }, now: spawn + 40 });
    assert.equal(r.action, "live");
    assert.equal(p.camera, "first_person");
    assert.deepEqual([...p.locks].sort(), [2, 5, 6]);
});

test("event order: a lethal hit, then entityDie, then the respawn passes — the previous potion is never re-added", () => {
    const p = fakePlayer({ nv: { duration: 250, amplifier: 0 } });
    const m = mk({ nv: { own: 1, at: 1000, prev: { d: 250, a: 0, t: 1000 } } });
    applyRaise(p, m, true);
    apply(p, deathPlan(m)); // the lethal hit (afterEvents.entityHurt, health ≤ 0)
    p.nv = null;            // the engine clears effects on death
    assert.equal(parseMarker(p.dp).dead, 1, "dead = 1 written, marker kept");
    assert.equal(restoreIfStale({ raw: p.dp, health: 0, now: 1010 }).action, "dead", "entityDie / the watchdog: skipped while dead");
    const [early, late] = spawnPasses(1100);
    apply(p, restoreIfStale({ raw: p.dp, health: 20, now: early.at, nv: p.nv }, { keep: true }).steps);
    apply(p, restoreIfStale({ raw: p.dp, health: 20, now: late.at, nv: p.nv }).steps);
    assert.equal(p.nv, null, "no potion resurrected after a death");
    assert.equal(p.dp, undefined);
    assert.deepEqual(view(p).locks, []);
});

test("event order: script start after /reload — no session, the marker is restored at once", () => {
    const p = fakePlayer();
    const original = view(p);
    applyRaise(p, mk());
    const r = restoreIfStale({ raw: p.dp, health: 20, session: null, now: 1500 });
    apply(p, r.steps);
    assert.deepEqual(view(p), original);
    assert.equal(p.dp, undefined);
});

test("fixPlan: exactly restore(marker); without a marker only our title code; unreadable → title + delete", () => {
    const m = mk();
    assert.deepEqual(fixPlan(serializeMarker(m), null, 1100), planRestore(m, { nv: null, now: 1100 }));
    assert.deepEqual(fixPlan(undefined, null, 1), [{ op: "titleClear" }]);
    assert.deepEqual(fixPlan("nope", null, 1), [{ op: "titleClear" }, { op: "markerDelete" }]);
});
