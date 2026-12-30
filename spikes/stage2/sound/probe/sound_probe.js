// Film Camera v0.2 spike (wish 4, sound) — the sound probe (throwaway; never part of the shipped pack).
// build.sh copies it into the spike BP next to src/behavior_pack (an entry imports main.js, then this file).
// Console: `scriptevent filmcam_s:op {"op":"…",…}` → one log line `FILMCAM_S {…}`; a sequence logs one
// `FILMCAM_S {"seq":…}` line per step. No player names are logged (index only).
import { world, system } from "@minecraft/server";

const TAG = "FILMCAM_S";
const say = (o) => console.warn(`${TAG} ${JSON.stringify(o)}`);
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const r2 = (v) => Math.round(v * 100) / 100;
const vec = (v) => ({ x: r2(v.x), y: r2(v.y), z: r2(v.z) });
const OW = () => world.getDimension("overworld");

/** A JSON-safe picture of what an API call returned (playSound is void in the 2.8.0 typings; the runtime may differ). */
function shape(v) {
    if (v === undefined) return "undefined";
    if (v === null || typeof v !== "object") return v;
    const o = { type: v.constructor ? v.constructor.name : typeof v };
    for (const k in v) {
        try {
            const x = v[k];
            o[k] = typeof x === "function" ? "fn" : x && typeof x === "object" ? (x.typeId ? { typeId: x.typeId } : String(x)) : x;
        } catch (e) {
            o[k] = "!" + err(e);
        }
    }
    return o;
}

const P = (o) => {
    const ps = world.getPlayers();
    return typeof o?.p === "number" ? ps[o.p] : ps[0];
};

/** "none" (default) | "head" | "feet" | {dx, dy, dz} relative to the head location. */
function where(p, at) {
    if (!at || at === "none") return undefined;
    const h = p.getHeadLocation();
    if (at === "head") return h;
    if (at === "feet") return p.location;
    return { x: h.x + (at.dx ?? 0), y: h.y + (at.dy ?? 0), z: h.z + (at.dz ?? 0) };
}

/** kind: player (player.playSound) | dim (dimension.playSound, everyone) | cmd (/playsound through the dimension). */
function play(o) {
    const p = P(o);
    if (!p) return { error: "no player" };
    const opts = {};
    if (o.volume !== undefined) opts.volume = o.volume;
    if (o.pitch !== undefined) opts.pitch = o.pitch;
    const loc = where(p, o.at);
    try {
        if (o.kind === "dim") return { ok: true, ret: shape(p.dimension.playSound(o.sound, loc ?? p.getHeadLocation(), opts)) };
        if (o.kind === "cmd") {
            const l = loc ?? p.getHeadLocation();
            const c = `playsound ${o.sound} @a ${r2(l.x)} ${r2(l.y)} ${r2(l.z)} ${o.volume ?? 1} ${o.pitch ?? 1}`;
            return { ok: true, cmd: c, ret: shape(p.dimension.runCommand(c)) };
        }
        if (loc) opts.location = loc;
        return { ok: true, ret: shape(p.playSound(o.sound, opts)) };
    } catch (e) {
        return { ok: false, error: err(e) };
    }
}

// ── the recording sequence for the retail client (spikes/stage2/sound/emu_analyse.py reads the same list) ──────────
// The player stands at the scene spot facing south (yaw 0): +X (east) is on the LEFT, −X on the right, +Z ahead.
const L = (d) => ({ dx: d, dy: 0, dz: 0 });
const R = (d) => ({ dx: -d, dy: 0, dz: 0 });
const F = (d) => ({ dx: 0, dy: 0, dz: d });
export const EMU_SEQ = [
    // 0 markers and formats, all at the player (no location = "near the player")
    { sound: "random.orb", note: "vanilla marker (orb)" },
    { sound: "filmcam.test.a_ogg", note: "A, stereo OGG (native vorbis)" },
    { sound: "filmcam.test.a_wav", note: "A, mono WAV" },
    { sound: "filmcam.camera.shutter", note: "A takes (random of 3)" },
    { sound: "filmcam.camera.shutter_b", note: "B takes" },
    { sound: "filmcam.camera.shutter_c", note: "C takes" },
    { sound: "filmcam.camera.winder", note: "lever takes" },
    { sound: "filmcam.camera.winder_motor", note: "motor takes" },
    { sound: "filmcam.no_such_sound", note: "negative control" },
    { sound: "camera.take_picture", note: "vanilla camera.take_picture" },
    { sound: "random.click", kind: "dim", at: "head", volume: 0.7, note: "v0.1 shutter: random.click dim 0.7" },
    { sound: "random.click", note: "vanilla random.click vol 1" },
    // 1 left / right at 4 blocks, head height
    { sound: "filmcam.test.a_ogg", at: L(4), note: "ogg left" },
    { sound: "filmcam.test.a_ogg", at: R(4), note: "ogg right" },
    { sound: "filmcam.test.a_wav", at: L(4), note: "wav left" },
    { sound: "filmcam.test.a_wav", at: R(4), note: "wav right" },
    { sound: "random.orb", at: L(4), note: "vanilla orb left" },
    { sound: "random.orb", at: R(4), note: "vanilla orb right" },
    { sound: "filmcam.test.flat", at: L(4), note: "is3D false, left" },
    // 2 distance, ahead, min 2 / max 16
    ...[0.5, 1, 2, 4, 8, 12, 16, 20].map((d) => ({ sound: "filmcam.test.a_ogg", at: F(d), note: `ogg ahead ${d}` })),
    // 3 distance, ahead, no min/max in the definition
    ...[1, 4, 8, 16, 24].map((d) => ({ sound: "filmcam.test.att_default", at: F(d), note: `default att ahead ${d}` })),
    // 4 volume at the player, the definition's volume 2.0, the API paths at the head
    { sound: "filmcam.test.a_ogg", volume: 0.5, note: "vol 0.5" },
    { sound: "filmcam.test.a_ogg", volume: 0.25, note: "vol 0.25" },
    { sound: "filmcam.test.a_ogg", volume: 2.0, note: "vol 2.0 (API)" },
    { sound: "filmcam.test.vol2", note: "definition volume 2.0" },
    { sound: "filmcam.test.a_ogg", at: "head", note: "player.playSound at the head" },
    { sound: "filmcam.test.a_ogg", at: "feet", note: "player.playSound at the feet" },
    { sound: "filmcam.test.a_ogg", kind: "dim", at: "head", note: "dimension.playSound at the head" },
    { sound: "filmcam.test.a_ogg", pitch: 0.94, note: "pitch 0.94" },
    { sound: "filmcam.test.a_ogg", pitch: 1.06, note: "pitch 1.06" },
    { sound: "random.orb", note: "vanilla end marker (orb)" },
];

let running = null;
function runSeq(o) {
    if (running) return { error: "a sequence is running" };
    const seq = o.seq === "emu" ? EMU_SEQ : o.steps;
    const gap = o.gap ?? 30;
    const lead = o.lead ?? 40;
    const t0 = system.currentTick + lead;
    running = { t0, n: seq.length };
    seq.forEach((st, i) => {
        system.runTimeout(() => {
            const res = play({ kind: "player", ...st, p: o.p });
            say({ seq: o.seq ?? "custom", i, tick: system.currentTick, ms: Date.now(), step: st, res });
            if (i === seq.length - 1) running = null;
        }, lead + i * gap);
    });
    return { scheduled: seq.length, gap, lead, startTick: t0, startMs: Date.now() + lead * 50 };
}

const OPS = {
    who() {
        const ps = world.getPlayers();
        return ps.map((p, i) => {
            const rot = p.getRotation();
            return { i, loc: vec(p.location), head: vec(p.getHeadLocation()), rot: { x: r2(rot.x), y: r2(rot.y) },
                view: vec(p.getViewDirection()), gm: String(p.getGameMode()), flying: p.isFlying, ground: p.isOnGround };
        });
    },
    /** Teleport the player to a spot facing south (yaw 0) — at: {x,y,z} or the world spawn. */
    spot(o) {
        const p = P(o);
        const s = o.at ?? world.getDefaultSpawnLocation();
        const loc = { x: Math.floor(s.x) + 0.5, y: o.at ? s.y : -60, z: Math.floor(s.z) + 0.5 };
        p.teleport(loc, { rotation: { x: 0, y: 0 } });
        return { to: vec(loc) };
    },
    quiet() {
        const out = {};
        for (const c of ["time set noon", "weather clear", "gamerule dodaylightcycle false", "gamerule doweathercycle false"]) {
            try { out[c] = OW().runCommand(c).successCount; } catch (e) { out[c] = err(e); }
        }
        try { world.stopMusic(); out.stopMusic = "ok"; } catch (e) { out.stopMusic = err(e); }
        return out;
    },
    play(o) { return play(o); },
    /** The same sound through every API path, plus a sound id no pack defines. */
    paths(o) {
        const id = o.sound ?? "filmcam.camera.shutter";
        const out = {};
        for (const [k, st] of Object.entries({
            player: { kind: "player" }, player_vol_pitch: { kind: "player", volume: 0.6, pitch: 1.03 },
            player_at_head: { kind: "player", at: "head" }, dim: { kind: "dim", at: "head", volume: 0.6 },
            cmd: { kind: "cmd", volume: 0.6 }, missing_player: { kind: "player", sound: "filmcam.no_such_sound" },
            missing_dim: { kind: "dim", sound: "filmcam.no_such_sound" }, missing_cmd: { kind: "cmd", sound: "filmcam.no_such_sound" },
            bad_volume: { kind: "player", volume: -1 }, bad_pitch: { kind: "player", pitch: 0 },
        })) out[k] = play({ sound: id, ...st, p: o.p });
        return out;
    },
    seq(o) { return runSeq(o); },
    cmd(o) {
        try { return shape(OW().runCommand(o.c)); } catch (e) { return { error: err(e) }; }
    },
};

/** Extra ops from other files (the BDS build adds "sim"). */
export function addOps(extra) {
    Object.assign(OPS, extra);
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_s:op") return;
    let o;
    try {
        o = JSON.parse(ev.message || "{}");
    } catch (e) {
        say({ error: `bad json: ${err(e)}` });
        return;
    }
    const f = OPS[o.op];
    if (!f) return say({ id: o.id, error: `unknown op ${o.op}` });
    try {
        say({ id: o.id, op: o.op, tick: system.currentTick, result: f(o) });
    } catch (e) {
        say({ id: o.id, op: o.op, error: err(e) });
    }
});

world.afterEvents.worldLoad.subscribe(() => say({ loaded: true, tick: system.currentTick, seqSteps: EMU_SEQ.length }));
