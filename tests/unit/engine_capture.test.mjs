// engine/capture_area.js + engine/capture_world.js — the shutter, the capture job and its commit (spec §6, §7, §14
// "commit"; v0.2 docs/v0.2-PLAN.md S: the instant shutter, 3 pending captures per player, the frame reserved on the
// film at the shutter, the sound, the rewind that waits), driven by fakes: the real work queue, the real film store,
// a voxel fake world as the Dimension.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    createCaptureArea, dropCode, SHUTTER_SOUND, WINDER_SOUND, SHUTTER_VOLUME, SHUTTER_NEAR_VOLUME, SHUTTER_HEAR_RADIUS,
    SHUTTER_PITCH, WINDER_DELAY_TICKS, WINDER_VOLUME, CLICK_HOLD_TICKS, TEXT_STEP,
} from "../../src/behavior_pack/scripts/engine/capture_area.js";
import { createActionbar, postMessage, setProgress, setStatus, render, endAlert } from "../../src/behavior_pack/scripts/core/actionbar.js";
import {
    createFrameEncoder, headerOf, readSnapshot, dimensionAdapter, knownBlockTypes, entitySnap, shotCode, weatherWord,
    weatherOfEvent, readWeather, skyWeather, openSkyLight, shutterWeather, SKY_WX,
    WX_PROPERTY, frameHeader, cameraEntities, CAPTURE_W, CAPTURE_H, CAPTURE_SIZE, CAPTURE_RULES, ADAPTIVE_MIN_W,
    CAPTURE_OWN_BLOCKS, CAPTURE_BIOME_TINTS, CAPTURE_MATERIALS,
    ENCODE_POSITIONS, WARM_DELAY_TICKS, WARM_MS, scheduleWarmup, filmRecordSteps, PHOTO_CORE,
} from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { createFilmArea } from "../../src/behavior_pack/scripts/engine/film_area.js";
import { ENGINE } from "../../src/behavior_pack/scripts/engine/registry.js";
import {
    encodeStoreFrame, encodeFilmRecord, decodeStoreFrame, fitHeader, STORE_FRAME_MAX, STORE_RECORD_MAX, utf8Bytes, FRAME_SIZES, encodeStoreFrameW1,
    storeRecordParts,
} from "../../src/behavior_pack/scripts/core/codec.js";
import {
    frameKey, rollKey, rollInfo, storedFrames, FILM_STORE_MAX, FILM_SHARE_MAX, ORPHAN_AGE, OP_HINT_TICKS, decodeRollRecord,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, parseCam, parseFilmData } from "../../src/behavior_pack/scripts/core/item_data.js";
import { kindOf, KIND_BLOCK, KIND_ENTITY, hasFlag, FLAG_GLASS, FLAG_FOLIAGE, FLAG_EMISSIVE } from "../../src/behavior_pack/scripts/core/pixel.js";
import { zoomFov } from "../../src/behavior_pack/scripts/core/zoom.js";
import { runCapture, __materials, FULL_LIGHT } from "../../src/behavior_pack/scripts/core/capture_plan.js";
import * as photoCapture from "../../src/behavior_pack/scripts/core/photo/capture.js";
import { openFilmSteps } from "../../src/behavior_pack/scripts/core/photo/film.js";
import { PHOTO_SETTING } from "../../src/behavior_pack/scripts/core/photo/settings.js";
import { warmSteps, forget } from "../../src/behavior_pack/scripts/core/photo/tiles.js";
import { basisFromRotation, rayCamera, screenDir } from "../../src/behavior_pack/scripts/core/raymath.js";
import { QUEUE_CAP, PLAYER_CAPTURES_MAX, PLAYER_DEVELOPS_MAX } from "../../src/behavior_pack/scripts/core/queue.js";
import {
    fakeCtx, fakeEnv, fakeDimension, fakePlayer, cameraStack, parseCamKeep, FakeStack, writes, tick, tickUntil, flush,
    stageWorld, rng,
} from "./engine_capture_fakes.mjs";
import { createFakeWorld } from "./fakeworld.mjs";
import { wayBack } from "./rings.mjs";
import { assertLangArgs } from "./lang_args.mjs";
import { lineWidth, renderLine, ACTIONBAR_MAX } from "./actionbar_width.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

const SHOT = Object.freeze({ tick: 0, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });

/** A world, a player holding a camera (slot 0), film rolls in slot 1; the area. keep: unknown film fields survive item writes. */
function setup(o = {}) {
    const f = fakeCtx({ keepUnknown: o.keep === true });
    const env = fakeEnv(o.env);
    const dim = fakeDimension(f.c, o.world ?? stageWorld(), o.dim);
    const p = fakePlayer({ dim, id: o.id ?? "-100", name: o.name ?? "Alex" });
    f.c.players.push(p);
    p.inv.setItem(0, cameraStack({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: o.film ?? null }, o.keep === true));
    if (o.rolls !== 0) p.inv.setItem(1, new FakeStack("filmcam:film", o.rolls ?? 3));
    const film = createFilmArea(f.ctx, env);
    const cap = createCaptureArea(f.ctx, env, film);
    const refreshed = [];
    const orig = ENGINE.viewfinder.refreshStatus;
    ENGINE.viewfinder.refreshStatus = (pl) => { refreshed.push(pl.name); };
    const restore = () => { ENGINE.viewfinder.refreshStatus = orig; };
    return { ...f, env, dim, p, film, cap, refreshed, restore };
}
const camOf = (p, i = 0) => parseCam(p.inv.items[i]?.getDynamicProperty(CAM_DP));
const keys = (msgs) => msgs.map((m) => m.key);
const shutterSounds = (s, name = "Alex") => s.c.sounds.filter((x) => x.p === name && x.id === SHUTTER_SOUND);
/** A generator to its end. */
const drain = (g) => { for (;;) { const s = g.next(); if (s.done) return s.value; } };
/** The frame i of the film in the camera, as the store holds it: its header and 0.2.1's words of it, whichever core shot it. */
function frameOf(s, i = 0) {
    const dec = decodeStoreFrame(s.kv.get(frameKey(camOf(s.p).film.roll, i)));
    assert.equal(dec.ok, true, "the stored frame decodes");
    if (dec.film === undefined) return { header: dec.header, words: dec.words, film: null };
    const film = drain(openFilmSteps(dec.film, dec.header));
    assert.ok(film, "the film opens");
    return { header: dec.header, words: film.words, film };
}
/** Shoot and run the queue until it is empty. */
function shootAndRun(s, shot = SHOT) {
    s.cap.shutter(s.p, { ...shot, tick: s.c.tick });
    const t = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
    assert.ok(t >= 0, "the job ended");
    return t;
}
/** engine/ctx.js in small: ctx.msg, .actionbar.progress and .endAlert feed one real arbiter, rendered every tick. */
function arbiter(s) {
    const ab = createActionbar(), sent = [];
    const msg0 = s.ctx.msg;
    s.ctx.msg = (p, key, args = [], opts = {}) => { msg0(p, key, args, opts); postMessage(ab, key, s.c.tick, opts.hold, opts.soft === true, opts.alert === true); };
    s.ctx.actionbar.progress = (p, content) => { s.c.progress.push({ p: p.name, content }); setProgress(ab, content ? "progress" : null, s.c.tick); };
    const end0 = s.ctx.actionbar.endAlert;
    s.ctx.actionbar.endAlert = (p) => { end0?.(p); endAlert(ab); };
    const see = () => { const c = render(ab, s.c.tick); if (c !== undefined) sent.push([s.c.tick, c]); };
    setStatus(ab, "status");
    see();
    return { sent, see, at: (t) => sent.filter(([x]) => x === t).map(([, c]) => c) };
}

test("the first shot is taken at once: it loads a Film Roll (a new roll id) and reserves frame 0 on it in one write (n 1, code p1), 'Click! Film loaded ∙ frames left: 11', the shutter sound for the photographer; the job commits store frame → roll record and never writes the camera, with no message", () => {
    const s = setup();
    try {
        writes.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const cam = camOf(s.p);
        assert.ok(cam.film && /^[0-9a-z]{8}$/.test(cam.film.roll) && cam.film.cap === 12, "the film is loaded at once");
        assert.equal(cam.film.n, 1, "frame 0 is reserved on the film at the shutter: the camera counts it at once");
        assert.equal(cam.film.m, "p1", "with its code (plain, 1×)");
        assert.equal(writes.filter((w) => w === `item:${CAM_DP}`).length, 1, "the load and the reservation in ONE item write");
        assert.equal(s.p.inv.items[1].amount, 2, "one Film Roll taken");
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.loaded"], "'Click! Film loaded ∙ frames left: 11' — one line, in place of 'Click! Frames left: 11'");
        // v0.2 texts round: the press took frame 1, so the line counts the frames LEFT (was 'Film loaded ∙ frames: 12':
        // a child saw no 'Click!' for the roll's first shot)
        assert.deepEqual(s.c.msgs[0].args, ["11"]);
        assert.equal(renderLine({ translate: "filmcam.msg.film.loaded", with: s.c.msgs[0].args }, "en_US"), "Click! Film loaded ∙ frames left:\u00a011");
        assert.equal(renderLine({ translate: "filmcam.msg.film.loaded", with: s.c.msgs[0].args }, "ru_RU"), "Щёлк! Плёнка заправлена ∙ осталось кадров:\u00a011");
        for (const code of /** @type {const} */ (["en_US", "ru_RU"])) assert.ok(lineWidth({ translate: "filmcam.msg.film.loaded", with: s.c.msgs[0].args }, code) <= ACTIONBAR_MAX, code);
        assert.equal(s.c.msgs[0].opts.sound, "crossbow.loading.end");
        assert.equal(s.c.msgs[0].opts.hold, CLICK_HOLD_TICKS);
        assert.equal(SHUTTER_SOUND, ["filmcam", "camera", "shutter"].join("."), "the RP's shutter event (sounds/sound_definitions.json)");
        const sh = shutterSounds(s);
        assert.equal(sh.length, 1, "the photographer hears the shutter once");
        assert.equal(sh[0].opts.volume, SHUTTER_VOLUME);
        assert.equal(sh[0].opts.location, undefined, "at the player");
        assert.ok(sh[0].opts.pitch >= SHUTTER_PITCH.min && sh[0].opts.pitch <= SHUTTER_PITCH.max, `pitch ${sh[0].opts.pitch}`);
        assert.deepEqual(s.c.soundsAt, [], "never dimension.playSound (the photographer would hear it twice)");
        assert.equal(s.p.fades.length, 1, "the black fade");
        assert.deepEqual(s.refreshed, ["Alex"], "refreshStatus after the reservation: the status line counts the frame");
        const job = s.ctx.queue.jobOf(s.p.id);
        assert.ok(job && job.kind === "capture" && job.reserve === 1 && job.data.roll === cam.film.roll && job.data.i === 0, "a capture job with the roll and the reserved index, reserving one store frame");
        assert.ok(s.ctx.queue.queuedRolls().has(cam.film.roll));
        assert.equal(s.c.progress.length, 0, "no 'Exposing…' line (v0.2)");
        writes.length = 0;
        s.c.msgs.length = 0;
        const ticks = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.ok(ticks > 1, `the job ran in slices (${ticks} ticks)`);
        const roll = cam.film.roll;
        assert.deepEqual(writes.filter((w) => w.startsWith("kv:") || w === `item:${CAM_DP}`).slice(0, 2), [`kv:${frameKey(roll, 0)}`, `kv:${rollKey(roll)}`], "the commit: store frame, then the roll record");
        assert.equal(writes.filter((w) => w === `item:${CAM_DP}`).length, 0, "the commit never writes the camera (it counted the frame at the shutter)");
        assert.deepEqual(s.c.msgs, [], "nothing to say at the commit: the shot was taken long ago");
        assert.equal(s.c.progress.length, 0);
        const after = camOf(s.p);
        assert.equal(after.film.n, 1);
        assert.equal(after.film.m, "p1");
        assert.equal(after.id, "cam00001");
        assert.equal(PHOTO_CORE, "photo", "the shutter shoots with v0.3's core");
        const dec = frameOf(s);
        assert.deepEqual([dec.header.w, dec.header.h, dec.header.set], [...PHOTO_SETTING.rays, PHOTO_SETTING.id]);
        assert.ok(dec.film, "a film of v0.3");
        assert.equal(dec.header.by, "Alex");
        assert.equal(dec.header.mode, "plain");
        assert.equal(dec.header.reach, 96, "every chunk loaded: full reach");
        const rec = decodeRollRecord(s.kv.get(rollKey(roll)));
        assert.equal(rec.ok, true);
        assert.equal(rec.record.next, 1);
        assert.equal(rec.record.hold, s.p.id, "the shooter holds the roll");
        assert.equal(rec.record.byId, s.p.id);
        assert.equal(s.refreshed.length, 2, "refreshStatus after the commit");
        assert.equal(s.cap.last.outcome, "stored");
        assert.equal(s.cap.last.i, 0);
        assert.equal(s.cap.last.stats.throws, 0);
        assert.equal(s.ctx.queue.reserved(), 0, "the reservation ended with the job");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 instant shutter: three shots in a row are taken at once — 'Film loaded', then 'Click! Frames left: 10' and 9, the camera counts n 3 with three codes, three jobs reserve three store frames; a fourth answers 'Camera busy' (an alert) and changes nothing; the frames commit in shutter order to 0, 1, 2", () => {
    const s = setup();
    try {
        const modes = ["plain", "night", "thermal"], zooms = [1, 1.5, 2];
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, { ...SHOT, mode: modes[k], zoom: zooms[k], vfov: zoomFov(zooms[k]), tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.loaded", "filmcam.msg.shot.done", "filmcam.msg.shot.done"]);
        assert.deepEqual(s.c.msgs.slice(1).map((m) => m.args), [["10"], ["9"]], "frames left after each shot, at once");
        assert.ok(s.c.msgs.slice(1).every((m) => m.opts.hold === CLICK_HOLD_TICKS));
        const cam = camOf(s.p);
        assert.equal(cam.film.n, 3, "all three counted at once");
        assert.equal(cam.film.m, "p1nht2", "their codes (plain 1×, night 1.5×, thermal 2×)");
        assert.deepEqual(s.ctx.queue.jobsOf(s.p.id).map((j) => j.data.i), [0, 1, 2], "three jobs, the reserved indices in order");
        assert.equal(PLAYER_CAPTURES_MAX, 3);
        assert.equal(s.ctx.queue.reserved(), 3, "three store frames reserved");
        assert.equal(shutterSounds(s).length, 3, "three shutter sounds");
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"], "a fourth: 'Camera busy, try again'");
        assert.equal(s.c.msgs[0].opts.alert, true, "an alert");
        assert.equal(s.c.msgs[0].opts.sound, "random.click", "refusals keep random.click");
        assert.equal(camOf(s.p).film.n, 3, "nothing reserved");
        assert.equal(shutterSounds(s).length, 3, "no shutter sound for a refused shot");
        assert.equal(s.ctx.queue.jobsOf(s.p.id).length, 3);
        s.c.msgs.length = 0;
        const order = [];
        tickUntil(s.c, () => { const l = s.cap.last; if (l && order.at(-1) !== `${l.i}:${l.outcome}`) order.push(`${l.i}:${l.outcome}`); return s.ctx.queue.status().size === 0; }, 3000);
        assert.deepEqual(order, ["0:stored", "1:stored", "2:stored"], "committed in shutter order");
        const roll = cam.film.roll;
        assert.deepEqual([...rollInfo(s.store, roll).frames].sort(), [0, 1, 2]);
        for (const [i, mode] of [[0, "plain"], [1, "night"], [2, "thermal"]]) assert.equal(headerOf(s.kv.get(frameKey(roll, i))).mode, mode, `frame ${i} is the shot taken ${i + 1}${["st", "nd", "rd"][i]}`);
        assert.equal(camOf(s.p).film.n, 3);
        assert.deepEqual(s.c.msgs, [], "no message at the commits");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 the shot gap's stamp: an ACCEPTED shot puts its tick on the player's session (session.shotAt — the press router drops the shutter presses of the next 12 ticks); a refused press ('No film', 'Camera busy' past three pending) stamps nothing", () => {
    const s = setup({ rolls: 0 });
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.none"]);
        assert.equal(s.ctx.session(s.p).shotAt, undefined, "'No film': not a shot, no gap");
        s.p.inv.setItem(1, new FakeStack("filmcam:film", 2));
        s.c.tick += 5;
        const t1 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t1 });
        assert.equal(camOf(s.p).film.n, 1);
        assert.equal(s.ctx.session(s.p).shotAt, t1, "the first frame: accepted in its press tick");
        s.c.tick += 13;
        const t2 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t2 });
        assert.equal(s.ctx.session(s.p).shotAt, t2, "every accepted shot moves the stamp");
        s.c.tick += 13;
        const t3 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t3 });
        assert.equal(s.ctx.queue.jobsOf(s.p.id).length, PLAYER_CAPTURES_MAX);
        s.c.tick += 13;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // a fourth while three expose
        assert.equal(keys(s.c.msgs).at(-1), "filmcam.msg.shot.busy");
        assert.equal(s.ctx.session(s.p).shotAt, t3, "'Camera busy' is no shot: the stamp stays at the last accepted one");
        assert.equal(camOf(s.p).film.n, 3);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 the shot gap's stamp is moved by NO refusal: a full film store, the photographer's share, and a full roll whose last frame still exposes ('Camera busy') leave session.shotAt where the last accepted shot put it — a press 12 ticks after a refusal is never dropped for a shot that was not taken", () => {
    // the world cap, then the photographer's share: the store hints, nothing stamped
    const s = setup();
    try {
        s.store.rolls.set("held0001", { by: "X", byId: "x", next: 192, seen: s.c.tick, hold: "offline1", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: s.c.tick });
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.full"]);
        assert.equal(s.ctx.session(s.p).shotAt, undefined, "'The film store is full': not a shot, no gap");
        s.store.rolls.delete("held0001");
        s.store.rolls.set("mine0001", { by: "Alex", byId: s.p.id, next: 96, seen: s.c.tick, hold: s.p.id, holdName: "Alex", frames: new Set([...Array(FILM_SHARE_MAX).keys()]), wroteSeen: s.c.tick });
        s.c.tick += 3;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.full", "filmcam.msg.store.share"]);
        assert.equal(s.ctx.session(s.p).shotAt, undefined, "the photographer's share: no gap either");
        assert.equal(camOf(s.p).film, null, "nothing was loaded or reserved");
    } finally {
        s.restore();
    }
    // a full roll whose last frame still exposes: the press is refused two ticks after the accepted shot
    const f = setup({ film: { roll: "gapf0001", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        const t0 = f.c.tick;
        f.cap.shutter(f.p, { ...SHOT, tick: t0 }); // the roll's last frame
        assert.equal(f.ctx.session(f.p).shotAt, t0);
        tick(f.c, 2);
        assert.equal(f.ctx.queue.jobsOf(f.p.id).length, 1, "the frame is still exposing");
        f.c.msgs.length = 0;
        f.cap.shutter(f.p, { ...SHOT, tick: f.c.tick });
        assert.deepEqual(keys(f.c.msgs), ["filmcam.msg.shot.busy"]);
        assert.equal(f.ctx.session(f.p).shotAt, t0, "'Camera busy' on the full roll: the stamp stays at the shot that was taken");
        assert.deepEqual(f.c.errors, []);
    } finally {
        f.restore();
    }
});

test("v0.2 the sound: the photographer hears the shutter (volume 1, pitch 0.97–1.03); another player in the same dimension within 16 blocks hears it at the photographer's head (volume 0.6, the same pitch); one farther away or in another dimension hears nothing; the winder 9 ticks later for the photographer only (0.7); none after the roll's last frame", () => {
    const s = setup({ film: { roll: "snd00001", n: 10, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(10) } });
    try {
        const head = s.p.getHeadLocation();
        const at = (name, dx, dim = s.dim) => fakePlayer({ dim, id: `-${name.length}${dx}`, name, head: { x: head.x + dx, y: head.y, z: head.z } });
        const near = at("Bob", SHUTTER_HEAR_RADIUS - 1), edge = at("Eve", SHUTTER_HEAR_RADIUS), far = at("Max", SHUTTER_HEAR_RADIUS + 4);
        const nether = at("Ned", 1, { ...fakeDimension(s.c), id: "minecraft:nether" });
        s.c.players.push(near, edge, far, nether);
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const mine = shutterSounds(s);
        assert.equal(mine.length, 1);
        assert.deepEqual(Object.keys(mine[0].opts).sort(), ["pitch", "volume"], "the photographer's: at the player (no location)");
        const heard = s.c.sounds.filter((x) => x.p !== "Alex");
        assert.deepEqual(heard.map((x) => x.p).sort(), ["Bob", "Eve"], "within 16 blocks, in the same dimension");
        for (const h of heard) {
            assert.equal(h.id, SHUTTER_SOUND);
            assert.deepEqual(h.opts.location, head, "positional, at the photographer's head");
            assert.equal(h.opts.volume, SHUTTER_NEAR_VOLUME);
            assert.equal(h.opts.pitch, mine[0].opts.pitch, "one pitch for everyone");
        }
        assert.deepEqual(s.c.soundsAt, [], "never dimension.playSound");
        tick(s.c, WINDER_DELAY_TICKS - 1);
        assert.equal(s.c.sounds.filter((x) => x.id === WINDER_SOUND).length, 0, "not yet");
        tick(s.c);
        const winders = s.c.sounds.filter((x) => x.id === WINDER_SOUND);
        assert.deepEqual(winders.map((x) => [x.p, x.opts.volume]), [["Alex", WINDER_VOLUME]], `${WINDER_DELAY_TICKS} ticks later, the photographer only`);
        // the roll's last frame (index 11): no winder after it
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.equal(camOf(s.p).film.n, 12);
        assert.equal(shutterSounds(s).length, 2, "the last frame's shutter");
        tick(s.c, WINDER_DELAY_TICKS + 5);
        assert.equal(s.c.sounds.filter((x) => x.id === WINDER_SOUND).length, 1, "no winder after the roll's last frame");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

for (const photoCore of /** @type {const} */ (["photo", "plan"])) test(`the picture (the ${photoCore} core): the wool block in the middle, the glass flag through glass, the floor below; the stats count the rays (any capture size)`, () => {
    const s = setup({ env: { photoCore } });
    try {
        shootAndRun(s);
        const dec = frameOf(s), size = photoCore === "photo" ? PHOTO_SETTING.rays : [CAPTURE_W, CAPTURE_H];
        const words = dec.words, W = dec.header.w, H = dec.header.h;
        assert.deepEqual([W, H, words.length, dec.film === null], [...size, size[0] * size[1], photoCore === "plan"]);
        const at = (i, j) => words[j * W + i];
        assert.equal(kindOf(at(W / 2, H / 2)), KIND_BLOCK);
        assert.ok(dec.header.top.some(([k]) => k === "tile.white_wool.name"), "the wool counted in top");
        assert.ok(dec.header.top.some(([k]) => k === "tile.grass_block.name"), "the floor counted");
        const glassPx = [...words].filter((w) => hasFlag(w, FLAG_GLASS)).length;
        assert.ok(glassPx > 0, "pixels seen through the glass carry the glass flag");
        assert.ok(s.cap.last.stats.casts + (s.cap.last.stats.copied ?? 0) >= W * H,
            "a ray per pixel at least (a pixel the adaptive pass copied casts none)");
    } finally {
        s.restore();
    }
});

test("the capture size: CAPTURE_SIZE 160×120 (docs/v0.2-PLAN.md) once the codec stores it (area Q's FRAME_SIZES), else the codec's first size — never a frame it can't store", () => {
    assert.deepEqual({ ...CAPTURE_SIZE }, { w: 160, h: 120 });
    const known = FRAME_SIZES.some((x) => x.w === 160 && x.h === 120);
    assert.deepEqual([CAPTURE_W, CAPTURE_H], known ? [160, 120] : [FRAME_SIZES[0].w, FRAME_SIZES[0].h]);
    assert.equal(CAPTURE_W * 3, CAPTURE_H * 4, "4:3");
});

test("no Film Roll in the inventory → 'No film: put a Film Roll in your inventory' (random.click), nothing loaded, reserved or queued", () => {
    const s = setup({ rolls: 0 });
    try {
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.none"]);
        assert.equal(s.c.msgs[0].opts.sound, "random.click");
        assert.equal(camOf(s.p).film, null);
        assert.equal(s.ctx.queue.status().size, 0);
        assert.equal(shutterSounds(s).length, 0, "no shutter sound");
    } finally {
        s.restore();
    }
});

test("creative: the Film Roll loads without being consumed", () => {
    const s = setup({ rolls: 1 });
    try {
        s.c.creative.add(s.p.id);
        s.cap.shutter(s.p, SHOT);
        assert.ok(camOf(s.p).film, "loaded");
        assert.equal(s.p.inv.items[1]?.amount, 1, "the roll is still there");
    } finally {
        s.restore();
    }
});

test("a camera that was never raised (no id) gets one at the shutter, so the frames can be traced to it", () => {
    const s = setup();
    try {
        s.p.inv.setItem(0, new FakeStack(ITEM_CAMERA)); // a /give camera: no data at all
        shootAndRun(s);
        const cam = camOf(s.p);
        assert.ok(/^[0-9a-z]{8}$/.test(cam.id) && cam.film.n === 1, JSON.stringify(cam));
    } finally {
        s.restore();
    }
});

test("busy only past the limit: three jobs of the player or a full queue (16) refuse with 'Camera busy, try again' and nothing changes; a finished job frees its place at once (no relock)", () => {
    const s = setup();
    try {
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, SHOT);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"]);
        assert.equal(s.ctx.queue.status().size, 3, "still three jobs");
        // run until the first job is released: the next shot is taken in that very tick
        tickUntil(s.c, () => s.ctx.queue.jobsOf(s.p.id).length === 2);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.done"], "taken at once (v0.1 relocked the shutter 10 ticks)");
        assert.equal(camOf(s.p).film.n, 4);
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        // fill the queue with other players' jobs
        for (let k = 0; k < QUEUE_CAP; k++) s.ctx.queue.enqueue({ playerId: `other${k}`, kind: "develop", handlers: { step: () => 0, done: () => false } });
        s.c.msgs.length = 0;
        const n = camOf(s.p).film.n;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"], "a full queue");
        assert.equal(camOf(s.p).film.n, n);
        assert.ok(!s.ctx.queue.jobOf(s.p.id));
        assert.equal(lineWidth({ translate: "filmcam.msg.shot.busy" }, "en_US") <= ACTIONBAR_MAX && lineWidth({ translate: "filmcam.msg.shot.busy" }, "ru_RU") <= ACTIONBAR_MAX, true, "the busy line fits the iPad's actionbar");
        assert.ok(lineWidth({ translate: "filmcam.msg.shot.done", with: { rawtext: [{ text: "11" }] } }, "ru_RU") <= ACTIONBAR_MAX);
    } finally {
        s.restore();
    }
});

test("v0.2 shots while a film develops (captures before developments, the REAL queue): with the photographer's OWN development running, three presses are three frames (the first v0.2 limit counted the development: 'Camera busy' on the third) and the fourth is 'Camera busy'; each frame is stored before the development takes another step — the first within its own capture's ticks of the shutter, not after the development; then the development goes on from where it stood", () => {
    const s = setup();
    try {
        // how long one capture of this scene takes alone
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const alone = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.ok(alone > 1 && alone < 200, `a capture alone: ${alone} ticks`);
        // the darkroom's job as engine/darkroom_flow.js enqueues it (perKind 1), 400 ticks of work left
        let steps = 0;
        const d = s.ctx.queue.enqueue({
            playerId: s.p.id, kind: "develop", perKind: PLAYER_DEVELOPS_MAX, data: { roll: "0therr0l", frames: [] },
            handlers: { step: () => { steps += 1; s.c.ms += 20; return 0; }, done: () => steps >= 400 }, // 20 ms a step: one step a tick
        });
        assert.equal(d.ok, true);
        tick(s.c, 10);
        assert.equal(steps, 10, "the development runs");
        const shotTick = s.c.tick;
        s.c.msgs.length = 0;
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.done", "filmcam.msg.shot.done", "filmcam.msg.shot.done"], "three frames taken while the photographer's own film develops");
        assert.equal(camOf(s.p).film.n, 4);
        assert.deepEqual(s.ctx.queue.jobsOf(s.p.id).map((j) => j.kind), ["develop", "capture", "capture", "capture"], "the development and three captures: four jobs");
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(s.c.msgs.map((m) => [m.key, m.opts.alert]), [["filmcam.msg.shot.busy", true]], "the fourth: three frames of theirs are exposing");
        assert.equal(camOf(s.p).film.n, 4, "nothing taken");
        const roll = camOf(s.p).film.roll;
        // the first frame: stored one capture after its shutter, the development standing aside from the next tick
        const first = tickUntil(s.c, () => typeof s.kv.get(frameKey(roll, 1)) === "string", 3000);
        assert.ok(first >= 0 && first <= alone + 1, `frame 2 was stored ${first} ticks after its shutter (a capture alone: ${alone}; the old queue: after the development's 390 ticks)`);
        assert.ok(steps <= 11, `the development stood aside (${steps} steps)`);
        assert.equal(s.ctx.queue.status().aside?.kind, "develop");
        tickUntil(s.c, () => s.ctx.queue.jobsOf(s.p.id).length === 1, 3000);
        assert.ok([1, 2, 3].every((i) => typeof s.kv.get(frameKey(roll, i)) === "string"), "all three frames are stored");
        assert.ok(steps <= 11, "…before the development took another step");
        assert.ok(s.c.tick - shotTick <= 3 * alone + 3, `three frames in ${s.c.tick - shotTick} ticks`);
        const t = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 1000);
        assert.deepEqual([steps, t], [400, 390], "the development went on: its 390 remaining steps, none twice");
        assert.equal(s.cap.stats().lost, 0);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the commit needs no camera: the frame goes into the store under its roll at the reserved index even after the camera's film changed (that roll keeps the frame, the other roll is untouched)", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        // the film changes while the frame exposes (another roll in the camera)
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { roll: "zzzz0000", n: 0, cap: 12, by: "Alex", byId: s.p.id, m: "" } }));
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.equal(s.cap.last.outcome, "stored");
        assert.ok(typeof s.kv.get(frameKey(roll, 0)) === "string", "stored under the roll of the shot");
        assert.equal(rollInfo(s.store, "zzzz0000"), undefined, "the other roll is untouched");
        assert.deepEqual(camOf(s.p).film, { roll: "zzzz0000", n: 0, cap: 12, by: "Alex", byId: s.p.id, m: "" }, "the camera is not written");
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film" || m.key === "filmcam.msg.shot.lost_camera"));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the commit needs neither the camera nor the player: a camera on the cursor or in a chest still gets its frame (no parking); a photographer who leaves still gets theirs (the capture is keepOnLeave)", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        const held = s.p.inv.items[0];
        s.p.inv.setItem(0, undefined); // on the cursor
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.equal(s.ctx.queue.status().parked, 0, "never parked");
        assert.ok(typeof s.kv.get(frameKey(roll, 0)) === "string", "stored while the camera was away");
        s.p.inv.setItem(5, held); // back, in another slot
        assert.equal(camOf(s.p, 5).film.n, 1, "it counted the frame at the shutter");
        // the photographer leaves right after the next shot: the frame is committed all the same
        s.p.selectedSlotIndex = 5;
        s.cap.shutter(s.p, SHOT);
        s.ctx.queue.leave(s.p.id); // the queue's before.playerLeave handler (engine/queue_engine.js install)
        s.p.isValid = false;
        flush(s.c);
        assert.equal(s.ctx.queue.status().size, 1, "the capture goes on");
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.equal(s.cap.last.outcome, "stored");
        assert.ok(typeof s.kv.get(frameKey(roll, 1)) === "string", "frame 1 stored after the leave");
        assert.equal(decodeRollRecord(s.kv.get(rollKey(roll))).record.hold, s.p.id, "held by the photographer (an offline holder: never pruned automatically)");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("frame 12: the roll's last shutter → its release rewinds: an Exposed Film naming the roll (shot 12, fr 0…11, m, t0 from the first frame's header), the camera empty, 'Film finished: develop it …'", () => {
    const s = setup();
    try {
        for (let k = 0; k < 12; k++) shootAndRun(s, { ...SHOT, mode: k % 2 ? "night" : "plain", zoom: k % 3 === 2 ? 2 : 1 });
        const cam = camOf(s.p);
        assert.equal(cam.film, null, "the camera is empty after the rewind");
        const fi = s.p.inv.find((x) => x.typeId === ITEM_EXPOSED);
        assert.ok(fi >= 0, "an Exposed Film in the inventory");
        const film = parseFilmData(s.p.inv.items[fi].getDynamicProperty(FILM_DP));
        assert.equal(film.shot, 12);
        assert.deepEqual(film.fr, [...Array(12).keys()]);
        assert.equal(film.m.length, 24);
        assert.equal(film.m.slice(0, 6), "p1n1p2", "codes per frame (mode letter + zoom)");
        assert.equal(storedFrames(s.store), 12, "12 records under the roll");
        assert.equal(rollInfo(s.store, film.roll).frames.size, 12);
        const h0 = headerOf(s.kv.get(frameKey(film.roll, 0)));
        assert.equal(film.t0, h0.tick, "t0 = the first frame's shutter tick");
        assert.ok(film.t1 >= film.t0);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.film.finished" && m.opts.sound === "crossbow.loading.end"));
        assert.ok(utf8Bytes(s.p.inv.items[fi].getDynamicProperty(FILM_DP)) < 1024, "the film data stays < 1 KB");
        assert.equal(s.p.inv.items[1].amount, 2, "one roll used for 12 frames");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 the rewind waits for the roll's pending captures: the last three shutters are taken at once (n 12), a shutter or rewindRetry meanwhile does nothing ('Camera busy'), and the Exposed Film comes after the last frame is committed, with all 12 frames", () => {
    const s = setup({ film: { roll: "wait0001", n: 9, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(9) } });
    try {
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.equal(camOf(s.p).film.n, 12, "frames 9, 10, 11 reserved at once");
        assert.deepEqual(s.c.msgs.map((m) => m.args[0]), ["2", "1", "0"], "'Click! Frames left: 0' on the last");
        tick(s.c, 2);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"], "a full roll still exposing: 'Camera busy'");
        s.film.rewindRetry(s.p);
        assert.equal(camOf(s.p).film?.roll, "wait0001", "rewindRetry waits too");
        assert.equal(s.film.rewind(s.p, { index: 0 }), "pending");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "no Exposed Film while frames expose");
        let rewoundAt = -1, lastCommit = -1;
        tickUntil(s.c, () => {
            if (s.cap.last?.i === 11 && lastCommit < 0) lastCommit = s.c.tick;
            if (rewoundAt < 0 && s.p.inv.find((x) => x.typeId === ITEM_EXPOSED) >= 0) rewoundAt = s.c.tick;
            return rewoundAt >= 0;
        }, 3000);
        assert.ok(rewoundAt >= lastCommit && lastCommit > 0, `the rewind (${rewoundAt}) after the last commit (${lastCommit})`);
        const film = parseFilmData(s.p.inv.items[s.p.inv.find((x) => x.typeId === ITEM_EXPOSED)].getDynamicProperty(FILM_DP));
        assert.equal(film.roll, "wait0001");
        assert.deepEqual(film.fr, [...Array(12).keys()]);
        assert.deepEqual([9, 10, 11].map((i) => typeof s.kv.get(frameKey("wait0001", i))), ["string", "string", "string"], "the three frames are in the store");
        assert.equal(camOf(s.p).film, null);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.film.finished"));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 a full roll with ONE frame still exposing (fewer than the three jobs that fill the player's queue): the next shutter answers 'Camera busy, try again' (an alert, random.click) — not silence, not 'make room' — and uses nothing", () => {
    const s = setup({ film: { roll: "last0001", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // the roll's last frame: n 12, one job
        assert.equal(camOf(s.p).film.n, 12);
        assert.equal(s.ctx.queue.jobsOf(s.p.id).length, 1, "one capture pending: the player's queue has room");
        s.c.msgs.length = 0;
        s.c.chats.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(s.c.msgs.map((m) => [m.key, m.opts.alert, m.opts.sound]), [["filmcam.msg.shot.busy", true, "random.click"]], "the full roll's frame is still exposing");
        assert.deepEqual(s.c.chats, [], "no 'Film finished' yet");
        assert.equal(s.ctx.queue.jobsOf(s.p.id).length, 1, "nothing queued");
        assert.equal(s.p.inv.items[1].amount, 3, "no Film Roll used");
        assert.equal(shutterSounds(s).length, 1, "no shutter sound for the refused press");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "no Exposed Film before the last frame is stored");
        assert.equal(camOf(s.p).film.roll, "last0001");
        // once the frame is stored its release rewinds; the next press then loads a new roll
        tickUntil(s.c, () => s.p.inv.find((x) => x.typeId === ITEM_EXPOSED) >= 0, 3000);
        assert.equal(camOf(s.p).film, null);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.loaded"]);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 a full roll whose frames the Darkroom Table is developing in the camera (the develop job queued behind the last captures): once they are stored the release does NOT rewind under the job, a shutter press answers 'Camera busy' (not silence); after the job the pending retry gives the Exposed Film", () => {
    const s = setup({ film: { roll: "tabl0001", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        const shotTick = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // the roll's last frame
        assert.equal(camOf(s.p).film.n, 12);
        // [Develop] at the table at once: the darkroom's job (data.roll + data.camId) queues behind the capture
        let developed = false;
        const q = s.ctx.queue.enqueue({
            playerId: s.p.id, kind: "develop", perKind: PLAYER_DEVELOPS_MAX, data: { roll: "tabl0001", camId: "cam00001", frames: [] },
            handlers: { step: () => { s.c.ms += 1; return 0; }, done: () => developed }, // a step costs time: the slice ends
        });
        assert.equal(q.ok, true);
        tickUntil(s.c, () => s.cap.last?.i === 11, 3000);
        tick(s.c, 3); // the capture's release ran
        assert.equal(typeof s.kv.get(frameKey("tabl0001", 11)), "string", "the last frame is stored");
        assert.equal(camOf(s.p).film?.roll, "tabl0001", "…and the film is still in the camera: the development's commit will find it");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1);
        assert.ok(s.film.pending.has(s.p.id), "the photographer is pending: the retry rewinds after the development");
        s.c.msgs.length = 0;
        s.c.tick += 20;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(s.c.msgs.map((m) => [m.key, m.opts.alert]), [["filmcam.msg.shot.busy", true]], "a press on the full roll meanwhile: 'Camera busy, try again' (the old code said nothing)");
        assert.equal(s.ctx.session(s.p).shotAt, shotTick, "…and no shot: the shot gap's stamp stays at the roll's last frame");
        developed = true;
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 100);
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound once the development left the queue");
        assert.ok(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED) >= 0);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 the roll's last frame shot WHILE the camera's development runs (captures first: the development stands aside for it): the frame is stored first, its release does NOT rewind under the development set aside, a press answers 'Camera busy'; once the development has left, the pending retry gives the Exposed Film", () => {
    const s = setup({ film: { roll: "tabl0002", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        // [Develop] at the table first: the darkroom's job (data.roll + data.camId) is running
        let developed = false, steps = 0;
        const q = s.ctx.queue.enqueue({
            playerId: s.p.id, kind: "develop", perKind: PLAYER_DEVELOPS_MAX, data: { roll: "tabl0002", camId: "cam00001", frames: [] },
            handlers: { step: () => { s.c.ms += 1; steps += 1; return 0; }, done: () => developed },
        });
        assert.equal(q.ok, true);
        tick(s.c, 3);
        assert.equal(s.ctx.queue.status().active?.kind, "develop", "the development runs");
        const stepsBefore = steps;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // the roll's last frame
        assert.equal(camOf(s.p).film.n, 12);
        tickUntil(s.c, () => s.cap.last?.i === 11, 3000);
        assert.equal(steps, stepsBefore, "the development took no step while the frame was being exposed");
        tick(s.c, 3); // the capture's release ran
        assert.equal(typeof s.kv.get(frameKey("tabl0002", 11)), "string", "the last frame is stored");
        assert.ok(s.ctx.queue.jobs().some((j) => j.kind === "develop" && j.data?.roll === "tabl0002"), "the development is still in the queue (set aside, then resumed)");
        assert.equal(camOf(s.p).film?.roll, "tabl0002", "…and the film is still in the camera: the development's commit will find it");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1);
        assert.ok(s.film.pending.has(s.p.id), "the photographer is pending: the retry rewinds after the development");
        s.c.msgs.length = 0;
        s.c.tick += 20;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(s.c.msgs.map((m) => [m.key, m.opts.alert]), [["filmcam.msg.shot.busy", true]], "a press on the full roll meanwhile: 'Camera busy, try again'");
        developed = true;
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 100);
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound once the development left the queue");
        assert.ok(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED) >= 0);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 a shot the queue refuses after the frame was reserved (not expected: step 0 checked the same rules) gives the frame back and answers 'Camera busy'", () => {
    const s = setup({ film: { roll: "refu0001", n: 4, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(4) } });
    const enqueue = s.ctx.queue.enqueue;
    try {
        s.ctx.queue.enqueue = () => ({ ok: false, reason: "full" });
        s.cap.shutter(s.p, { ...SHOT, mode: "night", tick: s.c.tick });
        assert.equal(camOf(s.p).film.n, 4, "the reserved frame is given back: nothing counted");
        assert.equal(camOf(s.p).film.m, "p1".repeat(4), "and its code");
        assert.equal(keys(s.c.msgs).at(-1), "filmcam.msg.shot.busy");
        assert.equal(s.c.msgs.at(-1).opts.alert, true);
        s.ctx.queue.enqueue = enqueue;
        assert.equal(s.ctx.queue.status().size, 0);
        shootAndRun(s);
        assert.equal(camOf(s.p).film.n, 5, "the next shot takes the index");
        assert.deepEqual([...rollInfo(s.store, "refu0001").frames], [4]);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.ctx.queue.enqueue = enqueue;
        s.restore();
    }
});

test("v0.2 the winder is not played to a photographer who left before it (9 ticks after the shutter); the frame is stored all the same", () => {
    const s = setup({ film: { roll: "wind0001", n: 3, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(3) } });
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        s.ctx.queue.leave(s.p.id);
        s.p.isValid = false;
        tick(s.c, WINDER_DELAY_TICKS + 2);
        assert.deepEqual(s.c.sounds.filter((x) => x.id === WINDER_SOUND), [], "no winder for a player who is gone");
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.ok(typeof s.kv.get(frameKey("wind0001", 3)) === "string", "the frame is stored");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 an unknown optional film field (area P's CamFilm.dev) survives the shutter (the id write and the reservation), the commits (also a copy's), a lost frame's give-back, and is carried at the rewind: developed frames stay out of the Exposed Film's fr", () => {
    const s = setup({ keep: true, film: { roll: "keep0001", n: 4, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(4), dev: [0, 2], extra: "x" } });
    try {
        const raw = () => parseCamKeep(s.p.inv.items[0].getDynamicProperty(CAM_DP));
        // a camera without an id (the id write), then the reservation
        s.p.inv.setItem(0, cameraStack({ v: 1, id: "", mode: "plain", zoom: 1, film: { roll: "keep0001", n: 4, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(4), dev: [0, 2], extra: "x" } }, true));
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.ok(raw().id && raw().film.n === 5, JSON.stringify(raw()));
        assert.deepEqual([raw().film.dev, raw().film.extra], [[0, 2], "x"], "after the shutter");
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.deepEqual([raw().film.dev, raw().film.extra], [[0, 2], "x"], "after the commit");
        // a copy took the next index meanwhile: the commit writes the camera (n, codes)
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        rollInfo(s.store, "keep0001").next = 6; // a copy shot index 5
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.equal(s.cap.last.i, 6, "the frame went to the next free index");
        assert.equal(raw().film.n, 7);
        assert.deepEqual([raw().film.dev, raw().film.extra], [[0, 2], "x"], "after a copy's commit");
        // a lost frame gives its index back (the store full at the commit)
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        s.store.rolls.set("fill0001", { by: "X", byId: "x", next: FILM_STORE_MAX, seen: s.c.tick, hold: "x", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: s.c.tick });
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        s.store.rolls.delete("fill0001");
        assert.equal(raw().film.n, 7, "given back");
        assert.deepEqual([raw().film.dev, raw().film.extra], [[0, 2], "x"], "after the give-back");
        // the rest of the roll, then the rewind: the developed frames 0 and 2 stay out of fr
        while (raw()?.film && raw().film.n < 12) shootAndRun(s);
        const fi = s.p.inv.find((x) => x.typeId === ITEM_EXPOSED);
        assert.ok(fi >= 0, "rewound");
        const film = parseFilmData(s.p.inv.items[fi].getDynamicProperty(FILM_DP));
        assert.equal(film.shot, 12);
        assert.deepEqual(film.fr, [1, 3, 4, 5, 6, 7, 8, 9, 10, 11], "every shot frame but the developed 0 and 2");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("lost frames give their index back only when it is still the camera's last: the store full at the commit for the last of three gives 2 back (n 2), for the middle one leaves a blank frame (n stays 3)", () => {
    const s = setup({ film: { roll: "lost0001", n: 0, cap: 12, by: "Alex", byId: "-100", m: "" } });
    const fill = () => s.store.rolls.set("fill0001", { by: "X", byId: "x", next: FILM_STORE_MAX, seen: s.c.tick, hold: "x", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: s.c.tick });
    try {
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        // the store fills just before the last commit
        tickUntil(s.c, () => s.cap.last?.i === 1);
        fill();
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        s.store.rolls.delete("fill0001");
        assert.equal(s.cap.last.outcome, "refused_store");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.store.full"), "the store hint");
        assert.deepEqual([camOf(s.p).film.n, camOf(s.p).film.m], [2, "p1p1"], "the last reserved index went back");
        // now the middle one of three is lost
        s.c.msgs.length = 0;
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // indices 2, 3, 4
        tickUntil(s.c, () => s.cap.last?.i === 2);
        fill();
        tickUntil(s.c, () => s.cap.last?.outcome === "refused_store");
        s.store.rolls.delete("fill0001");
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.equal(camOf(s.p).film.n, 5, "index 3 stays spent: frame 4 was reserved after it");
        assert.deepEqual([...rollInfo(s.store, "lost0001").frames].sort(), [0, 1, 2, 4], "a blank frame at 3");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a full inventory keeps the full roll in the camera (n = 12): 'make room …', the shutter refuses with the hint and queues nothing; once a slot frees, rewindRetry rewinds", () => {
    const s = setup({ film: { roll: "full0001", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        shootAndRun(s);
        assert.equal(camOf(s.p).film.n, 12, "the camera keeps the full roll");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room" && m.opts.pitch === 0.6));
        assert.ok(s.film.pending.has(s.p.id), "pending");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "nothing dropped, nothing given");
        tick(s.c, 11);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.make_room"], "the shutter refuses with the hint");
        assert.equal(s.ctx.queue.status().size, 0);
        s.p.inv.setItem(20, undefined); // a slot frees
        s.film.rewindRetry(s.p);
        assert.equal(camOf(s.p).film, null, "rewound");
        assert.equal(s.p.inv.items[20]?.typeId, ITEM_EXPOSED);
        assert.ok(!s.film.pending.has(s.p.id));
    } finally {
        s.restore();
    }
});

test("the 12th frame with an item on the inventory cursor and one free slot (R1, decision 14): that slot is the cursor item's — 'make room …', pending, nothing given; the cursor emptied → the 40-tick retry rewinds into it", () => {
    const s = setup({ film: { roll: "curs0002", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(20, undefined); // one free slot …
        s.p.cursor = new FakeStack("filmcam:snapshot_bw"); // … that the snapshot on the cursor goes back to when the screen closes
        shootAndRun(s);
        assert.equal(camOf(s.p).film.n, 12, "the camera keeps the full roll");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room"), "'Film finished: make room …'");
        assert.ok(s.film.pending.has(s.p.id), "pending");
        assert.equal(s.p.inv.items[20], undefined, "the cursor item's slot stays free");
        s.p.cursor = undefined; // put down somewhere else: the slot is free for the Exposed Film now
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound");
        assert.equal(s.p.inv.items[20]?.typeId, ITEM_EXPOSED);
        assert.ok(!s.film.pending.has(s.p.id));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies: two cameras naming one roll — the copy reserves its own n, the commit takes i = max(n, next): the next free index, and m reads '--' for the index the other camera took", () => {
    const s = setup();
    try {
        shootAndRun(s); // camera A: frame 0
        const a = camOf(s.p);
        const copy = cameraStack({ ...a, film: { ...a.film } }); // a /clone copy (n 1)
        shootAndRun(s); // A: frame 1 (n 2)
        s.p.inv.setItem(0, copy); // now shoot with the copy (its n is still 1)
        shootAndRun(s);
        const b = camOf(s.p);
        assert.equal(b.film.n, 3, "the copy took index 2 = roll.next");
        assert.equal(b.film.m, "p1--p1", "index 1 was shot by the other camera");
        assert.deepEqual([...rollInfo(s.store, a.film.roll).frames].sort(), [0, 1, 2]);
        assert.equal(dropCode("p1n1", 1), "p1", "dropCode: the last code is cut");
        assert.equal(dropCode("p1n1t2", 1), "p1--t2", "an earlier one reads '--'");
        assert.equal(dropCode("", 0), "");
    } finally {
        s.restore();
    }
});

test("the store full at the commit (an operator change meanwhile) → refused with the store hint, the reserved frame given back (nothing counted)", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        assert.equal(camOf(s.p).film.n, 1, "reserved at the shutter");
        // the store fills while the job runs (held rolls: never pruned)
        s.store.rolls.set("fill0001", { by: "X", byId: "x", next: FILM_STORE_MAX, seen: s.c.tick, hold: "x", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: s.c.tick });
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.store.full"));
        assert.equal(camOf(s.p).film.n, 0, "given back");
        assert.equal(camOf(s.p).film.m, "");
        assert.equal(s.kv.get(frameKey(roll, 0)), undefined);
    } finally {
        s.restore();
    }
});

test("at the world cap: the shutter refuses with the store hint (+ the operators' pointer once per 12,000 ticks); an old orphan is pruned automatically and the shot goes on", () => {
    const s = setup();
    try {
        const op = fakePlayer({ dim: s.dim, id: "-200", name: "Op", head: { x: 200, y: -58, z: 200 } });
        s.c.players.push(op);
        s.c.admins.add(op.id);
        // the store is full of rolls held in an offline inventory: never pruned automatically
        s.store.rolls.set("held0001", { by: "X", byId: "x", next: 192, seen: 0, hold: "offline1", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: 0 });
        s.c.tick = ORPHAN_AGE + 5000;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.full"]);
        assert.equal(s.c.msgs[0].opts.pitch, 0.6);
        assert.equal(camOf(s.p).film, null, "nothing loaded");
        assert.equal(s.p.inv.items[1].amount, 3, "nothing consumed");
        assert.deepEqual(s.c.chats.map((m) => [m.p, m.key]), [["Op", "filmcam.msg.store.op_hint"]], "operators get the pointer");
        s.cap.shutter(s.p, SHOT);
        assert.equal(s.c.chats.length, 1, "once per 12,000 ticks");
        s.c.tick += OP_HINT_TICKS;
        s.cap.shutter(s.p, SHOT);
        assert.equal(s.c.chats.length, 2);
        // an orphan (hold "", unseen ≥ 4 h): the automatic prune frees room
        const held = s.store.rolls.get("held0001");
        held.frames = new Set([...Array(FILM_STORE_MAX - 20).keys()]);
        s.store.rolls.set("orph0001", { by: "Y", byId: "y", next: 20, seen: 10, hold: "", holdName: "", frames: new Set([...Array(20).keys()]), wroteSeen: 10 });
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.ok(!s.store.rolls.has("orph0001"), "the orphan was pruned");
        assert.ok(s.c.logs.some((l) => l.includes("orph0001")), "the pruned roll is logged");
        assert.ok(s.ctx.queue.jobOf(s.p.id), "the shot goes on");
    } finally {
        s.restore();
    }
});

test("over the photographer's share (96) → 'You have too much undeveloped film …', nothing consumed", () => {
    const s = setup();
    try {
        s.store.rolls.set("mine0001", { by: "Alex", byId: s.p.id, next: 96, seen: s.c.tick, hold: s.p.id, holdName: "Alex", frames: new Set([...Array(FILM_SHARE_MAX).keys()]), wroteSeen: s.c.tick });
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.share"]);
        assert.equal(s.p.inv.items[1].amount, 3);
        assert.ok(s.store.rolls.has("mine0001"), "a share refusal prunes nothing");
    } finally {
        s.restore();
    }
});

test("a job released by an error or the watchdog loses the frame with 'The frame was lost: try again', and the reserved frame goes back", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        assert.equal(camOf(s.p).film.n, 1);
        s.ctx.queue.jobOf(s.p.id).data.params.vfov = Number.NaN; // createCapture throws in start()
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        flush(s.c);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.capture.lost"), JSON.stringify(s.c.chats));
        assert.equal(s.cap.last.outcome, "error");
        assert.equal(camOf(s.p).film.n, 0, "no counter moved in the end");
        // the watchdog: a held job (the E2E seam) is released after 400 ticks
        s.cap.shutter(s.p, SHOT);
        s.ctx.queue.jobOf(s.p.id).data.holdUntil = Number.POSITIVE_INFINITY;
        s.c.chats.length = 0;
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 600);
        flush(s.c);
        assert.equal(s.cap.last.outcome, "watchdog");
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.capture.lost"));
        assert.equal(camOf(s.p).film.n, 0);
    } finally {
        s.restore();
    }
});

test("a photo's job is let go with the queue's: stored, broken off by an error, the watchdog or a cancel, nothing of it points back at it", () => {
    const ways = {
        stored: () => {},
        error: (_s, job) => { Object.defineProperty(job.data.cj, "next", { get() { throw new Error("a bug"); }, enumerable: false }); },
        watchdog: (_s, job) => { job.data.holdUntil = Number.POSITIVE_INFINITY; },
        cancel: (s, job) => { s.ctx.queue.cancel(job.jobId); },
    };
    for (const [name, act] of Object.entries(ways)) {
        const s = setup();
        try {
            s.cap.shutter(s.p, SHOT);
            const job = s.ctx.queue.jobOf(s.p.id);
            assert.ok(tickUntil(s.c, () => !!job.data.cj && job.data.cj.next > 100, 50) >= 0, name);
            const cj = job.data.cj;
            assert.equal(wayBack(cj), "hit.job", `${name}: in work`);
            act(s, job);
            tickUntil(s.c, () => s.ctx.queue.status().size === 0, 600);
            flush(s.c);
            assert.equal(s.cap.last.outcome, name);
            assert.equal(job.data.cj, null, name);
            assert.equal(wayBack(cj), null, name);
        } finally {
            s.restore();
        }
    }
});

test("the film's text is written in small steps after the last pixel: a tick of it ends within the budget and one step more, whatever a step takes; no step counts as a ray; what the shot and its text cost is ENGINE.capture.status()'s", () => {
    const s = setup(), { step } = s.cap.handlers;
    try {
        assert.deepEqual(s.cap.status(), { last: null }, "nothing shot yet");
        const STEP_MS = 7;
        let texts = 0, rays = 0, textMs = 0;
        /** @type {Map<number, number>} the text's ms per tick */
        const ticks = new Map();
        s.cap.handlers.step = (job) => {
            const text = job.data.text !== null, r = step(job);
            if (!text) { rays += r; return r; }
            texts++;
            s.c.ms += STEP_MS;
            textMs += STEP_MS;
            ticks.set(s.c.tick, (ticks.get(s.c.tick) ?? 0) + STEP_MS);
            if (job.data.record === undefined) assert.equal(r, TEXT_STEP);
            return r;
        };
        const at = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: at });
        const job = s.ctx.queue.jobOf(s.p.id);
        while (s.ctx.queue.status().size) tick(s.c);
        assert.ok(texts > 20, `${texts} steps of text`);
        // the budget is 20 ms a tick: a step of 7 ms may begin at 14 and end at 21, never a second one after it
        assert.ok(ticks.size >= texts / 3 - 1, `${texts} steps in ${ticks.size} ticks`);
        for (const [t, ms] of ticks) assert.ok(ms <= 20 + STEP_MS, `${ms} ms of text in tick ${t}`);
        assert.equal(s.ctx.queue.status().stats.capture.rays, rays, "the status page's rays are the shot's");
        const { shotMs, shotTicks, filmMs } = s.cap.status().last;
        // the step's own time is the fake clock's: the wrapper adds a step's ms after it ends, so the last one is not in filmMs yet
        assert.ok(Math.abs(filmMs - textMs) <= STEP_MS, `${filmMs} ms of text, ${textMs} spent`);
        assert.ok(shotMs > 0 && Math.abs(shotMs + textMs - s.ctx.queue.status().stats.capture.ms) < 1, `${shotMs} ms`);
        assert.equal(shotTicks, s.c.tick - at, "from the shutter to the stored frame");
        assert.equal(job.data.cj, null, "the shot's caches are gone when its text begins");
        assert.deepEqual(s.c.errors, []);
        // a frame that is lost says nothing about what a photo costs
        const before = s.cap.status();
        s.cap.handlers.step = () => { throw new Error("a bug"); };
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        while (s.ctx.queue.status().size) tick(s.c);
        assert.deepEqual(s.cap.status(), before);
    } finally {
        s.restore();
    }
});

test("filmRecordSteps: the text may take what four parts leave beside the header; one that does not fit even so is a RangeError — the frame is lost with 'The frame was lost', a line in the log and its number given back", () => {
    const header = { v: 1, w: 120, h: 90, by: "Ünï" }, asked = [];
    const fake = function* (h, r, room) { asked.push([h, r, room]); yield; return "F1:x"; };
    const g = filmRecordSteps(header, { rec: 5 }, (h, px) => `${JSON.stringify(h)}|${px}`, fake);
    assert.equal(g.next().done, false);
    assert.deepEqual(g.next(), { done: true, value: `${JSON.stringify(header)}|F1:x` });
    assert.deepEqual(asked, [[header, { rec: 5 }, STORE_RECORD_MAX - utf8Bytes(JSON.stringify(header)) - 26]]);
    // the longest text there is room for makes a record the store takes, one sign more does not
    const real = fitHeader({ v: 1, w: 120, h: 90, set: PHOTO_SETTING.id, by: "Ünïcödé", top: [], mobs: [], who: [] }), room = STORE_RECORD_MAX - utf8Bytes(JSON.stringify(real)) - 26;
    assert.equal(utf8Bytes(encodeFilmRecord(real, `F1:${"!".repeat(room - 3)}`)), STORE_RECORD_MAX);
    assert.throws(() => encodeFilmRecord(real, `F1:${"!".repeat(room - 2)}`), RangeError);
    const none = filmRecordSteps(header, { rec: 5 }, () => "", function* () { return null; });
    assert.throws(() => none.next(), /RangeError|bytes a frame may take/);

    const s = setup();
    try {
        const cap = createCaptureArea(s.ctx, { ...s.env, encodeFilmRecord: () => { throw new RangeError("the photo needs more"); } }, s.film);
        cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const { roll } = camOf(s.p).film;
        while (s.ctx.queue.status().size) tick(s.c);
        tick(s.c);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.capture.lost"));
        assert.ok(s.c.errors.some((e) => /the photo needs more/.test(JSON.stringify(e) + String(e[1] ?? e))), JSON.stringify(s.c.errors));
        assert.deepEqual([camOf(s.p).film.n, s.kv.get(frameKey(roll, 0)), cap.last.outcome], [0, undefined, "error"]);
    } finally {
        s.restore();
    }
});

test("useCore (tests only) sets the core of the shots from now on: a job already queued keeps its own, the answer is the core before", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.equal(s.cap.useCore("plan"), "photo");
        s.c.tick += 20;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.equal(s.cap.useCore("photo"), "plan");
        while (s.ctx.queue.status().size) tick(s.c);
        const [a, b] = [frameOf(s, 0), frameOf(s, 1)];
        assert.deepEqual([a.film === null, a.header.w, b.film === null, b.header.w], [false, PHOTO_SETTING.rays[0], true, CAPTURE_W]);
    } finally {
        s.restore();
    }
});

test("a world closed in the middle of the film's text: nothing half-written is in the store, the frame stays counted and blank, and the next session shoots on behind it", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const { roll } = camOf(s.p).film, job = s.ctx.queue.jobOf(s.p.id);
        // slow steps, so that the text takes some ticks
        const { step } = s.cap.handlers;
        s.cap.handlers.step = (j) => { if (j.data.text) s.c.ms += 7; return step(j); };
        assert.ok(tickUntil(s.c, () => job.data.text !== null, 3000) >= 0, "the text is being written");
        assert.deepEqual([...s.kv.map.keys()].filter((k) => k.startsWith("filmcam:fr|")), []);
        // the next session: the same world properties and items, a new queue
        const t = fakeCtx({ kv: new Map(s.kv.map) }), env = fakeEnv(), dim = fakeDimension(t.c, stageWorld()), p = fakePlayer({ dim, id: s.p.id, name: s.p.name });
        t.c.players.push(p);
        p.inv.setItem(0, s.p.inv.items[0]);
        const film = createFilmArea(t.ctx, env), cap = createCaptureArea(t.ctx, env, film);
        cap.shutter(p, { ...SHOT, tick: t.c.tick });
        assert.ok(tickUntil(t.c, () => t.ctx.queue.status().size === 0, 3000) >= 0);
        assert.deepEqual([camOf(p).film.roll, camOf(p).film.n, cap.last.i], [roll, 2, 1]);
        assert.deepEqual([t.kv.get(frameKey(roll, 0)), typeof t.kv.get(frameKey(roll, 1))], [undefined, "string"]);
        assert.deepEqual(t.c.errors, []);
    } finally {
        s.restore();
    }
});

test("no progress line at all (v0.2: no 'Exposing… N%' wait): nothing posts one while three frames expose", () => {
    const s = setup();
    try {
        for (let k = 0; k < 3; k++) s.cap.shutter(s.p, SHOT);
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.deepEqual(s.c.progress, []);
    } finally {
        s.restore();
    }
});

test("the shot is seen at once through the real arbiter: 'Click! Frames left: k' holds CLICK_HOLD_TICKS, then the status line (which counts the frame already); a tap past the limit is 'Camera busy' (an alert) for its 60 ticks; nothing at the commits, no progress line", () => {
    // ~5,400 rays at 0.2 ms each in 20-ms slices ≈ 54 ticks per frame
    const s = setup({ film: { roll: "seqn0001", n: 0, cap: 12, by: "Alex", byId: "-100", m: "" }, dim: { msPerRay: 0.2 } });
    try {
        const { sent, see, at } = arbiter(s);
        const t0 = s.c.tick;
        const taps = [t0, t0 + 5, t0 + 10, t0 + 15];
        for (let k = 0; k < 400 && !(s.ctx.queue.status().size === 0 && s.c.tick > t0 + 200); k++) {
            if (taps.includes(s.c.tick)) s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
            see();
            tick(s.c);
        }
        see();
        assert.equal(CLICK_HOLD_TICKS, 20);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.done", "filmcam.msg.shot.done", "filmcam.msg.shot.done", "filmcam.msg.shot.busy"], "three shots, the fourth refused; nothing at the commits");
        assert.deepEqual(s.c.msgs.slice(0, 3).map((m) => m.args[0]), ["11", "10", "9"]);
        assert.equal(at(t0).at(-1), "filmcam.msg.shot.done", "'Click!' in the shutter tick");
        assert.deepEqual(at(t0 + 5), ["filmcam.msg.shot.done"], "the second shot's at once");
        assert.deepEqual(at(t0 + 15), ["filmcam.msg.shot.busy"]);
        const during = sent.filter(([t]) => t > t0 + 15 && t < t0 + 75);
        assert.ok(during.every(([, c]) => c === "filmcam.msg.shot.busy"), `'Camera busy' held its 60 ticks: ${JSON.stringify(during)}`);
        assert.deepEqual(at(t0 + 75), ["status"], "then the status line");
        assert.ok(!sent.some(([, c]) => c === "progress"), "no progress line");
        assert.deepEqual(s.c.progress, []);
        assert.equal(camOf(s.p).film.n, 3);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a roll's first shot: 'Click! Film loaded ∙ frames left: 11' holds CLICK_HOLD_TICKS, like the 'Click!' it replaces, then the status line — through the real arbiter; nothing at the commit", () => {
    const s = setup({ dim: { msPerRay: 0.07 } });
    try {
        const { sent, see, at } = arbiter(s);
        const t0 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t0 });
        see();
        assert.ok(camOf(s.p).film, "the shot loaded the film");
        const loaded = s.c.msgs.find((m) => m.key === "filmcam.msg.film.loaded");
        assert.ok(loaded && loaded.opts.hold === CLICK_HOLD_TICKS && loaded.opts.sound === "crossbow.loading.end");
        assert.ok(!s.c.msgs.some((m) => m.key === "filmcam.msg.shot.done"), "no 'Click!' over it");
        for (let k = 0; k < 600 && s.ctx.queue.status().size > 0; k++) { tick(s.c); see(); }
        for (let k = 0; k < 80; k++) { tick(s.c); see(); }
        assert.equal(at(t0).at(-1), "filmcam.msg.film.loaded");
        assert.ok(sent.filter(([t]) => t > t0 && t < t0 + CLICK_HOLD_TICKS).length === 0, "nothing replaces it for 20 ticks");
        assert.deepEqual(at(t0 + CLICK_HOLD_TICKS), ["status"], "then the status line");
        assert.equal(s.c.msgs.length, 1, "nothing at the commit");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a press the camera takes again ends an earlier 'Camera busy' (the alert is stale): a child tapping every 10 ticks past the limit sees the next shot's 'Click!' at once, never 'Camera busy, try again' over a shot that was taken", () => {
    const s = setup({ film: { roll: "seqn0002", n: 0, cap: 12, by: "Alex", byId: "-100", m: "" }, dim: { msPerRay: 0.2 } });
    try {
        const { sent, see, at } = arbiter(s);
        let lastBusy = -1, taken = -1, shots = 0;
        for (let k = 0; k < 600 && taken < 0; k++) {
            tick(s.c);
            if (s.c.tick % 10 === 0) {
                const n = s.c.msgs.length;
                s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
                const answer = s.c.msgs.slice(n).map((m) => m.key);
                if (answer.includes("filmcam.msg.shot.busy")) lastBusy = s.c.tick;
                else if (answer.includes("filmcam.msg.shot.done") || answer.includes("filmcam.msg.film.loaded")) {
                    shots++;
                    if (lastBusy > 0) taken = s.c.tick;
                }
            }
            see();
        }
        assert.ok(shots >= 4 && lastBusy > 0 && taken > lastBusy && taken - lastBusy < 60, `a shot (${taken}) while the last 'Camera busy' (${lastBusy}) was still held`);
        for (let k = 0; k < 40; k++) { tick(s.c); see(); }
        assert.deepEqual(at(taken), ["filmcam.msg.shot.done"], `the new shot's 'Click!' at once: ${JSON.stringify(sent.filter(([t]) => t >= lastBusy))}`);
        assert.ok(sent.every(([t, c]) => t <= taken || c !== "filmcam.msg.shot.busy"), "'Camera busy' never comes back over the shot");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the shutter never throws: a broken inventory is a ctx.error, the press goes on", () => {
    const s = setup();
    try {
        s.p.inv.broken = true;
        assert.doesNotThrow(() => s.cap.shutter(s.p, SHOT));
        assert.equal(s.c.errors.length, 1);
    } finally {
        s.restore();
    }
});

test("weather: after.weatherChange stores the overworld's weather word; other dimensions are ignored; readSnapshot reads it", () => {
    const s = setup();
    try {
        s.cap.onWeather({ dimension: "overworld", newWeather: "Thunder", previousWeather: "Clear" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        s.cap.onWeather({ dimension: "nether", newWeather: "Rain" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        // the weather cycle's own change names the dimension "Overworld" (BDS 1.26.66.1): kept too
        s.cap.onWeather({ dimension: "Overworld", newWeather: "Clear", previousWeather: "Thunder" });
        assert.equal(s.kv.get(WX_PROPERTY), "clear", "a natural change (dimension \"Overworld\") is recorded");
        s.cap.onWeather({ dimension: "Overworld", newWeather: "Thunder", previousWeather: "Clear" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        s.cap.onWeather({ dimension: "Nether", newWeather: "Rain" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        assert.equal(weatherWord("Rain"), "rain");
        assert.equal(weatherWord(undefined), "clear");
        // at night the sky's light tells nothing (4 in every weather): the header takes the stored word
        s.env.timeOfDay = () => 18000;
        s.dim.getSkyLightLevel = () => 4;
        const snap = readSnapshot(s.ctx, s.env, s.p, SHOT);
        assert.equal(snap.base.wx, "thunder");
        assert.equal(snap.base.tod, 18000);
        // by day the sky of a thunderstorm (10) says the same
        s.env.timeOfDay = () => 6000;
        s.dim.getSkyLightLevel = () => 10;
        assert.equal(readSnapshot(s.ctx, s.env, s.p, SHOT).base.wx, "thunder");
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
    } finally {
        s.restore();
    }
});

test("skyWeather: by day (time 0 … 12000) the open sky's light is the weather — 15 clear, 12 rain, 10 thunder (9 at the day's ends) on BDS 1.26.66.1, the values between belong to the weather they fade from or to; at dusk, at night and at dawn, without a reading or below every weather's light: null", () => {
    assert.deepEqual(SKY_WX, { from: 0, to: 12000, clear: 14, rain: 11, thunder: 8, settled: 15 });
    // the measured table (BDS 1.26.66.1, settled weather): [time of day, clear, rain, thunder]
    for (const [tod, c, r, t] of [[0, 15, 12, 9], [50, 15, 12, 9], [100, 15, 12, 10], [500, 15, 12, 10], [6000, 15, 12, 10], [11400, 15, 12, 10], [11950, 15, 12, 9], [12000, 15, 12, 9]]) {
        assert.equal(skyWeather(tod, c), "clear", `clear at ${tod}`);
        assert.equal(skyWeather(tod, r), "rain", `rain at ${tod}`);
        assert.equal(skyWeather(tod, t), "thunder", `thunder at ${tod}`);
    }
    // outside the day the same lights mean other things (clear: 14 at 12050, 12 at 12500, 9 at 13000; night 4; dawn 12 at 23500)
    for (const [tod, light] of [[12050, 14], [12500, 12], [13000, 9], [13500, 6], [18000, 4], [22500, 6], [23500, 12], [23950, 14], [24000, 15], [-1, 15]]) {
        assert.equal(skyWeather(tod, light), null, `no weather from the sky at ${tod}`);
    }
    // a fade: clear → rain reads 15, 14, 13, 12; rain → thunder 12, 11, 10; thunder → clear 10 … 15
    assert.deepEqual([15, 14, 13, 12, 11, 10, 9, 8].map((v) => skyWeather(6000, v)), ["clear", "clear", "rain", "rain", "rain", "thunder", "thunder", "thunder"]);
    // no open sky was read (inside a block: 0), or nothing at all
    for (const light of [7, 4, 0, -1, Number.NaN, undefined, null, "15"]) assert.equal(skyWeather(6000, light), null, String(light));
    for (const tod of [Number.NaN, undefined, null, "6000"]) assert.equal(skyWeather(tod, 15), null, String(tod));
    assert.equal(skyWeather(6000, 16), "clear");
});

test("openSkyLight: the brightest of the world's top layer and the layer above it, in the overworld only; a place with no reading is skipped", () => {
    const reads = [];
    const dim = (id, f) => ({ id, getSkyLightLevel: (l) => { reads.push([l.x, l.y, l.z]); return f(l); } });
    const range = { min: -64, max: 320 }, at = { x: 8.5, y: -58.4, z: 3.5 };
    assert.equal(openSkyLight(dim("minecraft:overworld", () => 12), at, range), 12);
    assert.deepEqual(reads, [[8.5, 319, 3.5], [8.5, 320, 3.5]], "over the photographer, not at the eye (a roof, a cave)");
    assert.equal(openSkyLight(dim("minecraft:overworld", (l) => (l.y === 319 ? 0 : 15)), at, range), 15, "a block at the very top reads 0 inside it: the layer above is the sky");
    assert.equal(openSkyLight(dim("minecraft:overworld", (l) => { if (l.y === 320) throw new Error("out of the world"); return 10; }), at, range), 10, "a build that refuses the read above the world");
    assert.equal(openSkyLight(dim("minecraft:overworld", () => { throw new Error("x"); }), at, range), null);
    assert.equal(openSkyLight(dim("minecraft:overworld", () => undefined), at, range), null);
    assert.equal(openSkyLight(dim("Overworld", () => 15), at, range), 15);
    reads.length = 0;
    assert.equal(openSkyLight(dim("minecraft:nether", () => 0), at, { min: 0, max: 128 }), null, "no sky, no weather");
    assert.equal(openSkyLight(dim("minecraft:the_end", () => 0), at, { min: 0, max: 256 }), null);
    assert.equal(openSkyLight(dim("minecraft:overworld", () => 15), at, undefined), null, "no build height known");
    assert.equal(openSkyLight({ get id() { throw new Error("gone"); }, getSkyLightLevel: () => 15 }, at, range), null);
    assert.deepEqual(reads, [], "no read where there is no sky");
});

test("shutterWeather: the sky's own weather by day, else the stored word; a clear sky by day also puts 'clear' back into filmcam:wx — a night's sleep ends the rain without a weatherChange event — and rain or thunder seen in the sky never overwrite the word", () => {
    const kvOf = (word) => {
        const m = new Map(word === undefined ? [] : [[WX_PROPERTY, word]]), writes = [];
        return { m, writes, kv: { get: (k) => m.get(k), set: (k, v) => { writes.push([k, v]); m.set(k, v); } } };
    };
    // the morning after a slept-through rain: the word says rain, the sky is clear
    const a = kvOf("rain");
    assert.equal(shutterWeather({ kv: a.kv }, 100, 15), "clear");
    assert.deepEqual(a.writes, [[WX_PROPERTY, "clear"]]);
    assert.equal(shutterWeather({ kv: a.kv }, 6000, 15), "clear");
    assert.equal(a.writes.length, 1, "written once: the word is right now");
    const b = kvOf("thunder");
    assert.equal(shutterWeather({ kv: b.kv }, 3000, 15), "clear");
    assert.equal(b.m.get(WX_PROPERTY), "clear");
    // a sky still fading (14: 30 ticks into a rain, or 30 before a rain's end is complete): clear in the header, the
    // word is left — only the full light of a settled clear sky writes it
    const fading = kvOf("rain");
    assert.equal(shutterWeather({ kv: fading.kv }, 6000, 14), "clear");
    assert.deepEqual(fading.writes, []);
    assert.equal(shutterWeather({ kv: fading.kv }, 6000, 15), "clear");
    assert.deepEqual(fading.writes, [[WX_PROPERTY, "clear"]]);
    // an event the engine never fired, or a rain that began by itself before the handler read its event: the sky says so
    const c = kvOf("clear");
    assert.equal(shutterWeather({ kv: c.kv }, 6000, 12), "rain");
    assert.equal(shutterWeather({ kv: c.kv }, 6000, 10), "thunder");
    assert.equal(shutterWeather({ kv: kvOf(undefined).kv }, 6000, 12), "rain");
    const d = kvOf("thunder");
    assert.equal(shutterWeather({ kv: d.kv }, 6000, 12), "rain", "the thunder is over, the rain goes on");
    assert.deepEqual([...c.writes, ...d.writes], [], "rain or thunder from the sky: the header only (the sky is still dark for seconds after a rain's end)");
    // no word from the sky: the stored one, untouched
    for (const [tod, light] of [[18000, 4], [12500, 12], [6000, null], [Number.NaN, 15], [6000, 0]]) {
        const e = kvOf("rain");
        assert.equal(shutterWeather({ kv: e.kv }, tod, light), "rain", `${tod}, ${light}`);
        assert.deepEqual(e.writes, []);
    }
    assert.equal(shutterWeather({ kv: kvOf(undefined).kv }, 18000, 4), "clear", "nothing stored: clear");
    // a store that cannot be written or read: the header is right all the same
    assert.equal(shutterWeather({ kv: { get: () => "rain" } }, 6000, 15), "clear");
    assert.equal(shutterWeather({ kv: { get: () => "rain", set: () => { throw new Error("x"); } } }, 6000, 15), "clear");
    assert.equal(shutterWeather({ kv: { get: () => { throw new Error("x"); } } }, 6000, 12), "rain");
    assert.equal(shutterWeather({}, 6000, 12), "rain");
    assert.equal(shutterWeather({}, 18000, 4), "clear");
});

test("readSnapshot's weather: the sky over the photographer by day (read at the world's top, not at the eye), the stored word at night, in the Nether and when the time cannot be read; the morning after a slept-through rain the header says clear and filmcam:wx is clear again", () => {
    const s = setup();
    try {
        const wx = () => readSnapshot(s.ctx, s.env, s.p, SHOT).base.wx;
        const sky = (v) => { s.dim.getSkyLightLevel = (l) => (l.y >= 319 ? v : 3); }; // 3 at the eye: under a roof
        // the handler heard the rain begin; the players slept; the engine cleared the sky and fired nothing
        s.cap.onWeather({ dimension: "overworld", newWeather: "Rain", previousWeather: "Clear" });
        assert.equal(s.kv.get(WX_PROPERTY), "rain");
        s.env.timeOfDay = () => 40;
        sky(15);
        assert.equal(wx(), "clear", "the morning's picture has a clear sky");
        assert.equal(s.kv.get(WX_PROPERTY), "clear", "and the word is right for the night to come");
        s.env.timeOfDay = () => 18000;
        sky(4);
        assert.equal(wx(), "clear");
        // a rain the stored word knows nothing of (no event: two changes within 100 ticks; a world loaded in the rain)
        s.env.timeOfDay = () => 6000;
        sky(12);
        assert.equal(wx(), "rain");
        sky(10);
        assert.equal(wx(), "thunder");
        assert.equal(s.kv.get(WX_PROPERTY), "clear", "not written: the night still reads the event's word");
        s.env.timeOfDay = () => 18000;
        sky(4);
        assert.equal(wx(), "clear");
        // the Nether has no sky: the overworld's stored word (core/sky.js ignores it there)
        s.kv.set(WX_PROPERTY, "thunder");
        s.env.timeOfDay = () => 6000;
        sky(15);
        s.dim.id = "minecraft:nether";
        assert.equal(wx(), "thunder");
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        s.dim.id = "minecraft:overworld";
        // the clock cannot be read: no weather from the sky, the header's time says noon as before
        s.env.timeOfDay = () => { throw new Error("x"); };
        const snap = readSnapshot(s.ctx, s.env, s.p, SHOT);
        assert.equal(snap.base.wx, "thunder");
        assert.equal(snap.base.tod, 6000);
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        // the sky cannot be read: the stored word
        s.env.timeOfDay = () => 6000;
        s.dim.getSkyLightLevel = () => { throw new Error("x"); };
        assert.equal(wx(), "thunder");
    } finally {
        s.restore();
    }
});

test("weatherOfEvent: the overworld's weather word whatever case the event's dimension id has — a /weather command's event says \"overworld\", the weather cycle's own says \"Overworld\" (BDS 1.26.66.1); another dimension's event is null", () => {
    assert.equal(weatherOfEvent({ dimension: "overworld", newWeather: "Rain", previousWeather: "Clear" }), "rain", "a /weather command, Dimension.setWeather");
    assert.equal(weatherOfEvent({ dimension: "Overworld", newWeather: "Clear", previousWeather: "Rain" }), "clear", "the weather cycle's own change: a capital O");
    assert.equal(weatherOfEvent({ dimension: "Overworld", newWeather: "Thunder" }), "thunder");
    assert.equal(weatherOfEvent({ dimension: "minecraft:overworld", newWeather: "Thunder" }), "thunder");
    assert.equal(weatherOfEvent({ dimension: "MINECRAFT:OVERWORLD", newWeather: "Rain" }), "rain");
    assert.equal(weatherOfEvent({ dimension: "nether", newWeather: "Rain" }), null);
    assert.equal(weatherOfEvent({ dimension: "Nether", newWeather: "Rain" }), null);
    assert.equal(weatherOfEvent({ dimension: "the_end", newWeather: "Thunder" }), null);
    assert.equal(weatherOfEvent({ dimension: "TheEnd", newWeather: "Thunder" }), null);
    assert.equal(weatherOfEvent({ newWeather: "Rain" }), "rain", "no dimension named: the overworld's");
    assert.equal(weatherOfEvent({ dimension: "overworld", newWeather: "Snow" }), "clear", "an unknown weather is clear");
    assert.equal(weatherOfEvent(undefined), "clear");
    // the world DP as readSnapshot reads it
    const kv = new Map();
    const wx = weatherOfEvent({ dimension: "Overworld", newWeather: "Rain" });
    if (wx) kv.set(WX_PROPERTY, wx);
    assert.equal(readWeather({ get: (k) => kv.get(k) }), "rain");
    assert.equal(readWeather(undefined), "clear");
    assert.equal(readWeather({ get: () => { throw new Error("x"); } }), "clear");
});

for (const core of /** @type {const} */ (["photo", "plan"])) test(`readSnapshot (the ${core} core): every read of the shutter tick — pose, FOV (zoomFov when the request's is bad), clock, biome, the underwater eye and its tint, entities`, () => {
    const f = fakeCtx(), photo = core === "photo", to = (v) => (photo ? Math.round(v * 1e4) / 1e4 : v);
    const env = fakeEnv();
    const dim = fakeDimension(f.c, stageWorld(), { waterAtEye: true, biome: "minecraft:river" });
    const p = fakePlayer({ dim, rot: { x: 12.345678, y: -33.333333 }, head: { x: 8.123456, y: -58.379999, z: 8.5 } });
    const ent = (o) => ({ isValid: true, getEffect: () => undefined, getGameMode: () => "Survival", ...o });
    const sheep = ent({ typeId: "minecraft:sheep", id: "7", location: { x: 9, y: -60, z: 12 }, localizationKey: "entity.sheep.name", getAABB: () => ({ center: { x: 9, y: -59.35, z: 12 }, extent: { x: 0.45, y: 0.65, z: 0.45 } }), getComponent: (k) => (k === "minecraft:color" ? { value: 14 } : undefined), getRotation: () => ({ x: 0, y: 123.5 }) });
    const other = ent({ typeId: "minecraft:player", id: "8", name: "Bob", location: { x: 10, y: -60, z: 13 }, getAABB: () => ({ center: { x: 10, y: -59.1, z: 13 }, extent: { x: 0.3, y: 0.9, z: 0.3 } }),
        getComponent: (k) => (k === "minecraft:equippable" ? { getEquipment: () => ({ typeId: "minecraft:iron_chestplate" }) } : k === "minecraft:onfire" ? {} : undefined) });
    const broken = ent({ typeId: "minecraft:cow", id: "9", location: { x: 11, y: -60, z: 14 }, getAABB: () => { throw new Error("gone"); } });
    dim.items.push(sheep, other, broken);
    const s = readSnapshot(f.ctx, env, p, { tick: 1, mode: "night", zoom: 2, vfov: Number.NaN, tele: false }, core);
    assert.equal(s.base.vfov, photo ? to(zoomFov(2)) : Math.round(zoomFov(2) * 100) / 100, "the FOV of 2× when the request's is unusable");
    assert.equal(s.base.mode, "night");
    assert.equal(s.base.zoom, 2);
    // the new film is developed from the header's pose: its rays go out from the header's own numbers, rounded once, to 4 decimals; the
    // old core's go out unrounded, and its header rounds them to 2
    assert.deepEqual([s.base.yaw, s.base.pitch, s.base.eye], photo ? [-33.3333, 12.3457, [8.1235, -58.38, 8.5]] : [-33.33, 12.35, [8.12, -58.38, 8.5]]);
    assert.deepEqual([s.params.yaw, s.params.pitch, s.params.vfov], photo ? [s.base.yaw, s.base.pitch, s.base.vfov] : [-33.333333, 12.345678, zoomFov(2)]);
    assert.deepEqual([s.params.origin.x, s.params.origin.y, s.params.origin.z], photo ? s.base.eye : [8.123456, -58.379999, 8.5]);
    assert.deepEqual([s.base.w, s.base.h, s.base.set, s.params.w, s.params.h, s.params.air], photo
        ? [...PHOTO_SETTING.rays, PHOTO_SETTING.id, ...PHOTO_SETTING.rays, PHOTO_SETTING.air] : [CAPTURE_W, CAPTURE_H, undefined, CAPTURE_W, CAPTURE_H, undefined]);
    assert.deepEqual(s.head, p.getHeadLocation(), "the sound comes from the head itself");
    assert.equal(s.base.biome, "minecraft:river");
    assert.equal(s.base.uw, 1);
    assert.equal(s.base.tod, 6000);
    assert.equal(s.base.day, 3);
    assert.equal(s.base.moon, 2);
    assert.equal(s.base.at, 123456);
    assert.equal(s.base.by, "Alex");
    assert.deepEqual(s.params.waterTint, { red: 0.2, green: 0.3, blue: 0.9, alpha: 1 });
    assert.deepEqual(s.params.heightRange, { min: -64, max: 320 });
    assert.equal(s.params.entities.length, 2, "an entity without a box is skipped");
    assert.equal(s.params.entities[0].color, 14);
    assert.equal(s.params.entities[1].name, "Bob");
    assert.equal(s.params.entities[1].armor, "minecraft:iron_chestplate");
    assert.equal(s.params.entities[1].onFire, true);
    assert.equal(s.params.entities[0].yaw, 123.5, "the body yaw a model turns by");
    assert.equal(s.params.entities[1].yaw, undefined, "no getRotation: no yaw (that entity stays one box)");
    // the v0.2 capture rules (each off = v0.1): see-through plants and mob models on, adaptive only from 120 px wide
    assert.deepEqual(CAPTURE_RULES, { plantPass: true, mobModels: true, adaptive: true });
    assert.equal(s.params.plantPass, true);
    assert.equal(s.params.mobModels, true);
    assert.equal(s.params.adaptive, CAPTURE_W >= ADAPTIVE_MIN_W);
    assert.equal(ADAPTIVE_MIN_W, 120);
    // the colour rules without an owner question (each off = 0.2.0's result): the add-on's own blocks, the biome tints and
    // the materials (the retail calibration of 2026-12-18)
    assert.deepEqual([s.params.ownBlocks, s.params.biomeTints, s.params.materials], [CAPTURE_OWN_BLOCKS, CAPTURE_BIOME_TINTS, CAPTURE_MATERIALS]);
    assert.deepEqual([CAPTURE_OWN_BLOCKS, CAPTURE_BIOME_TINTS, CAPTURE_MATERIALS], [true, true, true]);
    // the header's fields develop's light and haze read (core/develop.js dayLight, core/sky.js skyEnv): the materials rule
    // keeps its leaf picks green in them — exactly the header's own (rounded) values
    assert.deepEqual(s.params.sky, { dim: s.base.dim, biome: s.base.biome, tod: s.base.tod, wx: s.base.wx, uw: s.base.uw, yaw: s.base.yaw, pitch: s.base.pitch });
    assert.equal(entitySnap({ typeId: "x", getAABB: () => ({ center: { x: 0 }, extent: {} }) }), null);
    assert.equal(shotCode("thermal", 1.5), "th");
    assert.equal(shotCode("plain", 8), "p8");
});

test("the frame encoder builds exactly encodeStoreFrame's v0.2 record (R1, parts declared past one property), a few hundred plane bytes per step, at every size; headerOf reads the header back, also from part 0 alone and from a v0.1 record", () => {
    const r = rng(3);
    for (const [w, h] of [[80, 60], [96, 43], [120, 90], [160, 120]]) {
        const words = new Uint32Array(w * h).map(() => Math.floor(r() * 2 ** 32));
        const header = fitHeader({ v: 1, w, h, pal: 1, mode: "plain", zoom: 1, by: "Ünïcödé", byId: "1", tick: 77, top: [["tile.stone.name", 3]], mobs: [], who: [] });
        const enc = createFrameEncoder(header, words);
        let steps = 0;
        while (!enc.step()) steps++;
        const rec = enc.record();
        assert.equal(rec, encodeStoreFrame(header, words), `${w}×${h}`);
        assert.ok(rec.includes('"px":"R1:'), "R1");
        assert.ok(steps >= Math.floor((4 * w * h) / ENCODE_POSITIONS) - 1, `sliced (${steps} steps)`);
        assert.deepEqual(headerOf(rec), header);
        const parts = storeRecordParts(rec);
        assert.equal(parts.length > 1, w * h > 4800, "noise needs more than one property past 80×60 (R1's worst case there is 25,806 chars)");
        assert.deepEqual(headerOf(parts[0]), header, "the header is in part 0");
        for (const p of parts) assert.ok(utf8Bytes(p) <= STORE_FRAME_MAX);
        assert.deepEqual(decodeStoreFrame(rec).words, words);
    }
    const v1 = encodeStoreFrameW1(fitHeader({ v: 1, w: 80, h: 60, pal: 1, mode: "plain", zoom: 1, tick: 5, top: [], mobs: [], who: [] }), new Uint32Array(4800));
    assert.equal(headerOf(v1)?.tick, 5, "a v0.1 W1 record");
    assert.throws(() => createFrameEncoder({ v: 2, w: 80, h: 60 }, new Uint32Array(4800)), RangeError);
    assert.throws(() => createFrameEncoder({ v: 1, w: 80, h: 60 }, new Uint32Array(10)), RangeError);
    assert.throws(() => createFrameEncoder({ v: 1, w: 80, h: 60 }, [...new Uint32Array(4800)].map((x, i) => (i === 7 ? -1 : x))), RangeError, "a word that is no uint32");
    assert.equal(headerOf("nonsense"), null);
    assert.equal(headerOf('{"v":1,"h":{bad,"px":"W1:"}'), null);
    assert.deepEqual(headerOf('{"v":1,"n":2,"h":{"w":1},"px":"R1:AA'), { w: 1 }, "the start of a multi-part record's part 0");
    assert.equal(headerOf('{"v":1,"n":2,"h":[1],"px":"R1:AA'), null, "a header that is no object");
});

test("frameHeader: the shutter's fields + the counters + reach and ms; lists trimmed to 1 KB", () => {
    const base = { w: CAPTURE_W, h: CAPTURE_H, mode: "plain", zoom: 1, vfov: 70, tele: 0, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 1, day: 2, moon: 3, wx: "rain", uw: 0, eye: [1, 2, 3], yaw: 4, pitch: 5, by: "A", byId: "1", at: 9, tick: 10, av: "0.1.1" };
    const big = [...Array(60)].map((_, i) => [`tile.some_long_block_name_${i}.name`, i]);
    const h = frameHeader(base, { top: big, mobs: big.slice(0, 20), who: [["Bob", 9]] }, { reach: 42.123, ms: 1234.6 });
    assert.equal(h.reach, 42.1);
    assert.equal(h.ms, 1235);
    assert.equal(h.wx, "rain");
    assert.equal(h.pal, 1);
    assert.ok(utf8Bytes(JSON.stringify(h)) <= 1024, "fits 1 KB");
    assert.ok(h.top.length < 60, "trimmed");
});

test("dimensionAdapter: rays, light and chunk probes go to the dimension; excludeTypes keeps only the ids this server knows", () => {
    const f = fakeCtx();
    const dim = fakeDimension(f.c, stageWorld());
    const env = fakeEnv({ known: (id) => id !== "minecraft:future_glass" });
    const a = dimensionAdapter(dim, env);
    a.getBlockFromRay({ x: 8.5, y: -58, z: 8.5 }, { x: 0, y: 0, z: 1 }, { maxDistance: 20, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: ["minecraft:glass", "minecraft:future_glass", "minecraft:barrier"] });
    assert.deepEqual(dim.rayOptions.at(-1).excludeTypes, ["minecraft:glass", "minecraft:barrier"]);
    const list = ["minecraft:glass"];
    assert.equal(knownBlockTypes(list, env), list, "nothing unknown: the same array");
    assert.equal(a.isChunkLoaded({ x: 0, y: 0, z: 0 }), true);
    assert.equal(a.getLightLevel({ x: 0, y: -60, z: 0 }), 15);
});

test("cameraEntities (B's visibleEntities): mobs are found; spectators, invisible ones, self and hidden types are not; the nearest n", () => {
    const f = fakeCtx();
    const dim = fakeDimension(f.c, stageWorld());
    const at = (x) => ({ x, y: -60, z: 10 });
    const ent = (o) => ({ isValid: true, getEffect: () => undefined, getGameMode: () => "Survival", ...o });
    const self = ent({ typeId: "minecraft:player", id: "1", location: at(8) });
    const sheep = ent({ typeId: "minecraft:sheep", id: "2", location: at(9) });
    const spec = ent({ typeId: "minecraft:player", id: "3", location: at(9.5), getGameMode: () => "Spectator" });
    const ghost = ent({ typeId: "minecraft:zombie", id: "4", location: at(10), getEffect: (k) => (k === "invisibility" ? {} : undefined) });
    const arrow = ent({ typeId: "minecraft:arrow", id: "5", location: at(10.5) });
    const cow = ent({ typeId: "minecraft:cow", id: "6", location: at(12) });
    const far = ent({ typeId: "minecraft:pig", id: "7", location: at(200) });
    const gone = ent({ typeId: "minecraft:chicken", id: "8", location: at(11), isValid: false });
    dim.items.push(far, cow, arrow, ghost, spec, sheep, self, gone);
    const got = cameraEntities(dim, { x: 8.5, y: -58.4, z: 10 }, 96, 64, self, ["minecraft:arrow"]).map((e) => e.typeId);
    assert.deepEqual(got, ["minecraft:sheep", "minecraft:cow"], "a mob is found (the engine's excludeGameModes would drop it)");
    assert.deepEqual(cameraEntities(dim, { x: 8.5, y: -58.4, z: 10 }, 96, 1, self, []).map((e) => e.typeId), ["minecraft:sheep"], "the nearest n");
    assert.deepEqual(cameraEntities({ getEntities: () => { throw new Error("x"); } }, { x: 0, y: 0, z: 0 }, 96, 64, null, []), [], "a failing query: none");
    // with the picture's view (v0.2): only what the picture can show — looking +z from x 8.5, the sheep and the cow at
    // z 10 are 90° off; looking +x they are ahead
    const box = (e) => ({ ...e, getAABB: () => ({ center: { x: e.location.x, y: e.location.y + 0.65, z: e.location.z }, extent: { x: 0.45, y: 0.65, z: 0.45 } }) });
    const dim2 = fakeDimension(f.c, stageWorld());
    dim2.items.push(box(far), box(cow), box(sheep), self);
    const eye = { x: 3.5, y: -58.4, z: 10 };
    assert.deepEqual(cameraEntities(dim2, eye, 96, 64, self, [], { dir: { x: 1, y: 0, z: 0 }, vfov: 60, aspect: 4 / 3 }).map((e) => e.typeId), ["minecraft:sheep", "minecraft:cow"]);
    assert.deepEqual(cameraEntities(dim2, eye, 96, 64, self, [], { dir: { x: 0, y: 0, z: 1 }, vfov: 60, aspect: 4 / 3 }), [], "looking south: nothing of them is in the picture");
});

test("readSnapshot in a crowd (v0.2): 140 chickens beside and behind the photographer, all nearer than a cow 30 blocks ahead — the cow is in the snapshot (the closest: 2 × 64 query read 64 chickens and never the cow); zoomed in, a mob outside the narrower picture is left out", () => {
    const f = fakeCtx();
    const env = fakeEnv();
    const meadow = createFakeWorld();
    meadow.fill(-40, -61, -40, 60, -61, 60, "grass_block");
    const dim = fakeDimension(f.c, meadow);
    const p = fakePlayer({ dim, rot: { x: 0, y: 0 } }); // head (8.5, −58.38, 8.5), looking south (+z), level
    const head = p.getHeadLocation();
    const mob = (typeId, id, x, z, w, h) => ({
        typeId, id, isValid: true, location: { x, y: -60, z }, getEffect: () => undefined, getGameMode: () => "Survival", getRotation: () => ({ x: 0, y: 0 }),
        getComponent: () => undefined, getAABB: () => ({ center: { x, y: -60 + h / 2, z }, extent: { x: w / 2, y: h / 2, z: w / 2 } }),
    });
    // the crowd: 90°…270° off the view direction, 2–12 blocks from the eye
    for (let i = 0; i < 140; i++) {
        const a = ((90 + (i % 19) * 10) * Math.PI) / 180, d = 2 + (i % 11);
        dim.items.push(mob("minecraft:chicken", `c${i}`, head.x + Math.sin(a) * d, head.z + Math.cos(a) * d, 0.6, 0.8));
    }
    dim.items.push(mob("minecraft:cow", "cow", head.x + 2, head.z + 30, 0.9, 1.3), mob("minecraft:pig", "pig", head.x + 20, head.z + 30, 0.9, 0.9), p);
    const s1 = readSnapshot(f.ctx, env, p, { tick: 1, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });
    assert.deepEqual(s1.params.entities.map((e) => e.id), ["cow", "pig"], "1× (60°): the cow and the pig 34° off, no chicken (none is in the picture), not the photographer");
    const s2 = readSnapshot(f.ctx, env, p, { tick: 1, mode: "plain", zoom: 2, vfov: zoomFov(2), tele: false });
    assert.deepEqual(s2.params.entities.map((e) => e.id), ["cow"], "2× (32.2°): the pig is outside the picture's cone (25.7°)");
    // the capture core draws what the snapshot holds: the cow is in the result's mob list
    const res = runCapture({ ...s1.params, w: 80, h: 60, adaptive: false }, dimensionAdapter(dim, env));
    assert.ok(res.mobs.some(([k]) => k === "entity.cow.name"), JSON.stringify(res.mobs));
    assert.ok(res.stats.entities > 0);
    // turned round, the crowd is the picture: the nearest 64 of it
    const back = fakePlayer({ dim, rot: { x: 0, y: 180 }, id: "-101" });
    const s3 = readSnapshot(f.ctx, env, back, { tick: 1, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });
    assert.equal(s3.params.entities.length, 64);
    assert.ok(s3.params.entities.every((e) => e.typeId === "minecraft:chicken" || e.typeId === "minecraft:player"));
});

test("readSnapshot asks with the picture's own view (v0.2): its pitch (a bat overhead is the picture of a photographer looking up, the cow ahead is not), its 4:3 corners (a mob in the corner 88 blocks out), the telephoto origin when the request has one — and the photographer is never among the own picture's entities", () => {
    const f = fakeCtx();
    const env = fakeEnv();
    const dim = fakeDimension(f.c, createFakeWorld());
    const head = { x: 8.5, y: -58.38, z: 8.5 };
    const mob = (typeId, id, x, y, z, w, h) => ({
        typeId, id, isValid: true, location: { x, y, z }, getEffect: () => undefined, getGameMode: () => "Survival", getRotation: () => ({ x: 0, y: 0 }),
        getComponent: () => undefined, getAABB: () => ({ center: { x, y: y + h / 2, z }, extent: { x: w / 2, y: h / 2, z: w / 2 } }),
    });
    // a photographer as the engine has one: with a box, a game mode and effects (the eye is inside the own box)
    const person = (rot, id) => {
        const p = fakePlayer({ dim, rot, id });
        return Object.assign(p, {
            getEffect: () => undefined, getGameMode: () => "Survival",
            getAABB: () => ({ center: { x: head.x, y: head.y - 1.62 + 0.9, z: head.z }, extent: { x: 0.3, y: 0.9, z: 0.3 } }),
        });
    };
    const ids = (p, shot = {}) => readSnapshot(f.ctx, env, p, { tick: 1, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false, ...shot }).params.entities.map((e) => e.id);
    const bat = mob("minecraft:bat", "bat", head.x, head.y + 30, head.z + 6, 0.5, 0.9);
    const cow = mob("minecraft:cow", "cow", head.x, -60, head.z + 30, 0.9, 1.3);
    // the corner: 96 % of the way to the picture's top left corner, 88 blocks out (42.7° off the axis: inside the 4:3
    // cone of 43.9°, outside a square picture's 39.2° even with the box's slack)
    const cam = rayCamera(basisFromRotation(0, 0), CAPTURE_W, CAPTURE_H, zoomFov(1));
    const c = screenDir(cam, -0.96, 0.96);
    const corner = mob("minecraft:parrot", "corner", head.x + c.x * 88, head.y + c.y * 88, head.z + c.z * 88, 0.5, 0.9);
    const level = person({ x: 0, y: 0 }, "-1"), up = person({ x: -70, y: 0 }, "-2"), back = person({ x: 0, y: 180 }, "-3");
    dim.items.push(bat, cow, corner, level);
    assert.deepEqual(ids(level), ["cow", "corner"], "level: the cow ahead and the mob in the corner; not the bat overhead, not the photographer");
    dim.items[3] = up;
    assert.deepEqual(ids(up), ["bat"], "looking 70° up: the bat overhead alone");
    dim.items[3] = back;
    assert.deepEqual(ids(back), [], "turned round: none of them, and never the photographer");
    assert.equal(CAPTURE_W / CAPTURE_H, 4 / 3, "the picture's aspect is the capture's");
    // the yaw as getRotation gives it: 90 faces −x (west), −90 faces +x
    const goat = mob("minecraft:goat", "goat", head.x - 20, -60, head.z, 0.9, 1.3);
    const west = person({ x: 0, y: 90 }, "-4"), east = person({ x: 0, y: -90 }, "-5");
    dim.items.length = 0;
    dim.items.push(goat, cow, west);
    assert.deepEqual(ids(west), ["goat"], "facing west: the goat 20 blocks west, not the cow to the south");
    dim.items[2] = east;
    assert.deepEqual(ids(east), [], "facing east: neither");
    // a telephoto request: the camera's own location is the origin of the query and of the cone — a mob 100 blocks from
    // the head (60 from the camera) is in the picture, one between the head and the camera is behind it
    const origin = { x: head.x, y: head.y, z: head.z + 40 };
    const far = mob("minecraft:pig", "far", head.x, -60, head.z + 100, 0.9, 0.9), between = mob("minecraft:sheep", "between", head.x, -60, head.z + 25, 0.9, 1.3);
    dim.items.length = 0;
    dim.items.push(far, between, level);
    assert.deepEqual(ids(level), ["between"], "from the eye: the far one is out of the 96 blocks");
    assert.deepEqual(ids(level, { origin }), ["far"], "from the telephoto camera 40 blocks ahead");
    assert.deepEqual(readSnapshot(f.ctx, env, level, { tick: 1, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: true, origin }).params.origin, origin);
});

test("copies, full inventory: a camera whose roll a copy filled loses the frame and is marked full (n = cap, its m kept); the next shutter refuses up front with the hint (no capture runs); a freed slot rewinds it via the pending set", () => {
    const s = setup();
    try {
        shootAndRun(s); // camera A: frame 0 (n 1)
        const a = camOf(s.p);
        const roll = a.film.roll;
        rollInfo(s.store, roll).next = 12; // a copy shot the rest of the roll meanwhile (as far as the store knows)
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(1, new FakeStack("minecraft:dirt", 64)); // the Film Rolls are gone too: no free slot at all
        tick(s.c, 11);
        s.c.chats.length = 0;
        s.c.msgs.length = 0;
        shootAndRun(s);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "the frame is lost");
        const marked = camOf(s.p);
        assert.equal(marked.film.roll, roll);
        assert.equal(marked.film.n, 12, "marked full: n = cap");
        assert.equal(marked.film.m, "p1", "its own codes kept (the copy's indices read '--')");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room"), "'Film finished: make room …'");
        assert.ok(s.film.pending.has(s.p.id), "pending: the 40-tick retry and every press retry the rewind");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "nothing given, nothing dropped");
        s.film.pendingTick();
        assert.ok(s.film.pending.has(s.p.id), "still pending while there is no room (fullCameraIndex finds it now)");
        // the next shutter refuses at step 0: no capture job, nothing lost after a 3-5 s capture
        tick(s.c, 11);
        s.c.msgs.length = 0;
        const shutters = shutterSounds(s).length;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.make_room"], "refused up front with the hint");
        assert.equal(s.ctx.queue.status().size, 0, "no capture job");
        assert.equal(shutterSounds(s).length, shutters, "no shutter sound for a refused shot");
        // a slot frees: the pending retry rewinds the whole roll
        s.p.inv.setItem(20, undefined);
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound");
        const film = parseFilmData(s.p.inv.items[20].getDynamicProperty(FILM_DP));
        assert.equal(film.roll, roll);
        assert.equal(film.shot, 12);
        assert.deepEqual(film.fr, [...Array(12).keys()], "the whole roll, the copy's frames included");
        assert.equal(film.m, "p1");
        assert.ok(!s.film.pending.has(s.p.id));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies, two rolls under one camera id: the frame goes to the roll of the shot even when the copy with another roll is selected (no false 'film was changed'); with no camera holding the roll any more it is stored all the same", () => {
    const s = setup();
    try {
        // camera X (slot 0) and its /clone copy Y (slot 4), Y re-loaded with another roll after an eject
        const other = { roll: "othr0001", n: 0, cap: 12, by: "Alex", byId: s.p.id, m: "" };
        s.p.inv.setItem(4, cameraStack({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: other }));
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // X loads a roll and shoots
        const roll = camOf(s.p, 0).film.roll;
        assert.notEqual(roll, other.roll);
        s.p.selectedSlotIndex = 4; // the player selects the copy before the commit
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), JSON.stringify(s.c.chats));
        assert.equal(camOf(s.p, 0).film.n, 1, "the frame counts in X (reserved at the shutter)");
        assert.ok(typeof s.kv.get(frameKey(roll, 0)) === "string", "stored under X's roll");
        assert.deepEqual(camOf(s.p, 4).film, other, "Y is untouched");
        assert.equal(s.cap.last.outcome, "stored");
        // no camera holds the roll any more: the frame is stored under it all the same (whatever item names the roll
        // counts it: it was reserved at the shutter)
        s.p.selectedSlotIndex = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { ...c.film, roll: "zzzz0002" } }));
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "nothing lost");
        assert.ok(typeof s.kv.get(frameKey(roll, 1)) === "string", "frame 1 under the roll of the shot");
        assert.equal(rollInfo(s.store, "zzzz0002"), undefined);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies: a copy whose roll the other camera filled meanwhile loses the frame; with frames of its own it rewinds, with none its film is unloaded", () => {
    const s = setup();
    try {
        shootAndRun(s); // the original: frame 0 → roll.next 1
        const a = camOf(s.p);
        const roll = a.film.roll;
        rollInfo(s.store, roll).next = 12; // the original shot the rest of the roll (as far as the store knows)
        // a copy made before any shot: n 0
        s.p.inv.setItem(0, cameraStack({ ...a, film: { ...a.film, n: 0, m: "" } }));
        tick(s.c, 11);
        s.c.chats.length = 0;
        shootAndRun(s);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "the frame is lost");
        assert.equal(camOf(s.p).film, null, "nothing of its own to rewind: the film is unloaded");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "no empty Exposed Film");
        // a copy with frames of its own (n 1) rewinds into an Exposed Film
        s.p.inv.setItem(0, cameraStack({ ...a, film: { ...a.film, n: 1 } }));
        tick(s.c, 11);
        shootAndRun(s);
        assert.equal(camOf(s.p).film, null);
        const fi = s.p.inv.find((x) => x.typeId === ITEM_EXPOSED);
        assert.ok(fi >= 0 && parseFilmData(s.p.inv.items[fi].getDynamicProperty(FILM_DP)).roll === roll);
    } finally {
        s.restore();
    }
});

test("a shot into chunks that are loaded but not ticking (rays come back with blocks whose getters throw, BDS 1.26.66.1): the capture completes and stores the frame, those rays are counted throws and haze, no ctx.error", () => {
    const s = setup();
    try {
        // every hit at z ≥ 16 (the stone wall at z 20) is in a chunk row that doesn't tick
        const real = s.dim.getBlockFromRay;
        s.dim.getBlockFromRay = (l, d, opt) => {
            const h = real(l, d, opt);
            if (!h || h.block.location.z < 16) return h;
            const boom = () => { throw new Error("LocationInUnloadedChunkError: Trying to access location (…) which is not in a chunk currently loaded and ticking."); };
            return { face: h.face, faceLocation: h.faceLocation, block: { get typeId() { return boom(); }, get location() { return boom(); }, get localizationKey() { return boom(); }, getComponent: boom } };
        };
        shootAndRun(s);
        assert.equal(s.cap.last.outcome, "stored");
        assert.ok(s.cap.last.stats.throws > 0, `throws ${s.cap.last.stats.throws}`);
        assert.ok(s.cap.last.stats.haze >= s.cap.last.stats.throws, "each unreadable hit is a haze pixel");
        const dec = frameOf(s);
        assert.ok(!dec.header.top.some(([k]) => /stone/.test(k)), "the unreadable wall is never counted");
        assert.deepEqual(s.c.errors, [], "no ctx.error (the job was not released with 'error')");
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.capture.lost"));
    } finally {
        s.restore();
    }
});

/** A ctx for the warm-up: what was asked of it, and a clock every step of a generator moves on by `stepMs`. */
function warmCtx() {
    const w = { ms: 0, /** @type {{ ticks: number, fn: () => void }[]} */ later: [], /** @type {Map<number, () => void>} */ runs: new Map(), /** @type {any[]} */ jobs: [], /** @type {any[]} */ errors: [] };
    const ctx = {
        later: (ticks, fn) => { w.later.push({ ticks, fn }); }, runInterval: (fn, ticks) => { assert.equal(ticks, 1); w.runs.set(7, fn); return 7; },
        clearRun: (id) => { w.runs.delete(id); }, clock: () => (w.ms += 1), error: (where, e) => { w.errors.push([where, String(e)]); }, queue: { jobs: () => w.jobs },
    };
    return { w, ctx };
}

test("what a photo needs once — the capture's tables, the tiles a development draws with — is built from WARM_DELAY_TICKS after the install on, WARM_MS a tick, not in a tick the work queue has a job for; a failure ends it with one error; engine/capture_engine.js's install calls it", () => {
    // core/photo/capture.js shows its tables to tests while it has `__materials`; without it the tiles are what can be seen
    const shown = /** @type {any} */ (photoCapture).__materials, tables = () => shown?.tables() ?? [];
    shown?.reset();
    forget();
    const { w, ctx } = warmCtx();
    scheduleWarmup(ctx, "photo");
    assert.deepEqual([w.later.map((l) => l.ticks), w.runs.size], [[WARM_DELAY_TICKS], 0], "one deferred call, nothing built yet");
    w.later[0].fn();
    assert.deepEqual([w.runs.size, tables()], [1, []]);
    w.jobs.push({});
    const before = w.ms;
    for (let t = 0; t < 5; t++) w.runs.get(7)?.();
    assert.deepEqual([tables(), w.ms], [[], before], "a photo or a development comes first");
    w.jobs.length = 0;
    let ticks = 0, longest = 0;
    while (w.runs.size && ticks < 5000) { const t0 = w.ms; w.runs.get(7)?.(); longest = Math.max(longest, w.ms - t0); ticks++; }
    assert.ok(ticks > 5 && ticks < 5000, `${ticks} ticks`); // the fake clock takes a millisecond a reading
    assert.ok(longest <= WARM_MS + 1, `${longest} ms in one tick`);
    if (shown) assert.ok(tables().length >= 6, "the capture's tables");
    assert.equal(warmSteps().next().done, true, "every tile is drawn");
    assert.deepEqual(w.errors, []);
    const bad = warmCtx();
    bad.ctx.clearRun = (id) => { bad.w.runs.delete(id); };
    bad.ctx.clock = () => { throw new Error("no clock"); };
    scheduleWarmup(bad.ctx, "photo");
    bad.w.later[0].fn();
    assert.throws(() => bad.w.runs.get(7)?.(), /no clock/); // the clock is read before anything runs: ctx.runInterval's own net takes it
    // the install (a game import keeps it out of node): it schedules the warm-up, nothing else builds the tables
    const src = readFileSync(new URL("../../src/behavior_pack/scripts/engine/capture_engine.js", import.meta.url), "utf8");
    const body = src.slice(src.indexOf("export function install"), src.indexOf("\n}\n", src.indexOf("export function install")));
    assert.match(body, /\bscheduleWarmup\(ctx\);/, "install(ctx) calls scheduleWarmup(ctx)");
    const world = readFileSync(new URL("../../src/behavior_pack/scripts/engine/capture_world.js", import.meta.url), "utf8");
    assert.match(world.slice(world.indexOf("function* photoWarmth")), /^[^}]*\bwarmCapture\(\);/, "the capture's own tables are part of it");
    assert.match(body, /\bstatus: \(\) => cap\.status\(\)/, "ENGINE.capture.status is the area's");
});

// The old core's candidate tables, when it is the one in use. Without the warm-up the first capture of a session builds them inside one pixel's
// step (the same words, one longer step: the review of 2026-12-18 found nothing tested this).
test("the materials rule's tables are built WARM_DELAY_TICKS after the capture area's install, not inside a capture (the plan core): scheduleWarmup asks ctx.later for one call ≥ 1 tick away that builds every candidate set (block words plain, foliage, emissive, both; entity words plain and emissive) and the foliage's green flags at full light", () => {
    assert.equal(CAPTURE_MATERIALS, true, "the rule is on in every shutter");
    assert.ok(Number.isInteger(WARM_DELAY_TICKS) && WARM_DELAY_TICKS >= 1, "out of the install's own tick");
    __materials.reset();
    assert.deepEqual(__materials.tables(), [], "no table before the warm-up");
    /** @type {{ ticks: number, fn: () => void }[]} */
    const later = [];
    scheduleWarmup({ ...warmCtx().ctx, later: (ticks, fn) => { later.push({ ticks, fn }); } }, "plan");
    assert.equal(later.length, 1, "one deferred call");
    assert.equal(later[0].ticks, WARM_DELAY_TICKS);
    assert.deepEqual(__materials.tables(), [], "scheduling builds nothing yet");
    later[0].fn();
    const built = new Map(__materials.tables().map((t) => [t.key, t.green]));
    for (const flags of [0, FLAG_FOLIAGE, FLAG_EMISSIVE, FLAG_FOLIAGE | FLAG_EMISSIVE]) assert.ok(built.has(flags), `block words, flags ${flags}`);
    for (const flags of [0, FLAG_EMISSIVE]) assert.ok(built.has(~flags), `entity words, flags ${flags}`);
    assert.ok((built.get(FLAG_FOLIAGE) ?? []).some((k) => String(k) === String(FULL_LIGHT) || String(k).startsWith(`${FULL_LIGHT}|`)), "the foliage's green flags at full light");
});
