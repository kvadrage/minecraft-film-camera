// Film Camera — engine/capture_area.js: area B, the shutter, the capture job and its commit (spec §6; decisions 14,
// 21, 23–25; F21–F25). No @minecraft/server import: ctx (engine/ctx.js), a CaptureEnv (engine/capture_env.js) and the
// film area (engine/film_area.js) come in, so node:test drives it with fakes (tests/unit/engine_capture.test.mjs).
// engine/capture_engine.js installs it.
//
// shutter(player, shot) — ENGINE.capture.shutter, A's reducer effect while raised, run in the press tick (normal mode):
//   0  the player has a job (or the 10-tick relock), or the queue is full → 'Camera busy, try again'. A full roll
//      waiting for room → retry the rewind; still no room → 'Film finished: make room for the Exposed Film'.
//   0b room in the world film store for one more frame (stored + reserved + 1 ≤ 192, the photographer's share ≤ 96),
//      else the automatic prune (core ensureRoom, after a fresh scan); still full → the store hints (+ the operators'
//      pointer once per 12,000 ticks). Nothing is consumed.
//   1  no film loaded → take one Film Roll from the 36 slots (creative: not consumed), a new roll id → 'Film loaded ∙
//      frames: 12' (held only CLICK_HOLD_TICKS, like 'Click!'); no Film Roll → 'No film: put a Film Roll in your
//      inventory'.
//   2  every read of this tick (engine/capture_world.js readSnapshot): the pose, FOV, clock, weather, biome, entities.
//   3  the public shutter sound at the head (SHUTTER_SOUND, everyone nearby), the black fade, 'Click!' (held only
//      CLICK_HOLD_TICKS, then 'Exposing… N%' until the commit).
//   4  ctx.queue.enqueue a "capture" job: reserve 1, data.roll (the prune never touches it); 'Exposing… 0%' at once.
//   'Camera busy, try again' is an actionbar alert: the commit's 'Click! Frames left: k' waits behind it; the next press
//   the camera takes ends it (ctx.actionbar.endAlert), so that press's answer shows at once.
// The job, in the shared slice (docs/engine-plan.md §8): start() = createCapture on the stored reads; step() = one
// pixel (its rays), then the W1 record a few rows at a time; finish() = the compare-and-set commit:
//   the camera by camId AND roll (selected slot, then the 36; a copy with the same id but another roll never takes the
//   frame), else by camId alone (its other roll = 'The frame was lost: the film was changed'); not found = on the
//   cursor or in a chest → PARK: retried every 10 ticks for 200, then 'The frame was lost: the camera left your
//   inventory'; core commitStoreFrame allocates i = max(n, roll.next), re-checks the room and writes the store frame,
//   then the roll record; then the camera (n = i + 1, m code) and its lore (ctx.items.updateCam), 'Click! Frames left:
//   k', ENGINE.viewfinder.refreshStatus; i + 1 = cap → the rewind. A lost frame moves no counter. A roll a copy filled
//   meanwhile ('full'): the frame is lost and the camera is marked full (n = cap), so the full-roll path takes over.

import { ENGINE } from "./registry.js";
import { readSnapshot, dimensionAdapter, frameHeader, createFrameEncoder, shotCode, weatherWord, WX_PROPERTY } from "./capture_world.js";
import { FILM_MSG, FILM_SOUND, findCameraOf } from "./film_area.js";
import { createCapture, stepCapture, captureDone, captureProgress, captureResult } from "../core/capture_plan.js";
import { QUEUE_CAP } from "../core/queue.js";
import { ensureRoom, commitStoreFrame, newRollId, rollInfo, setCode, FILM_CAP } from "../core/film_store.js";
import { ITEM_CAMERA, ITEM_FILM } from "../core/item_data.js";
import { newCamId } from "../core/viewfinder.js";
import { tr } from "../text.js";

/**
 * The shutter sound: public, at the photographer's head, volume 0.7 (spec §6 step 3; §11: the only public sound of a
 * shot). Spec §6: 'random.click' until the retail walk (P9, §14) hears 'camera.take_picture' — the server validates no
 * sound names, so this is a build constant, not a runtime fallback; whether the iPad and PS5 clients know
 * camera.take_picture is unverified (spikes/stage1 FINDINGS 'Left unsettled'), and a sound a client doesn't know is
 * silent for everyone. P9 hears it → set "camera.take_picture" here (one public sound, no second layer).
 */
export const SHUTTER_SOUND = "random.click";
export const SHUTTER_VOLUME = 0.7;
/** The black fade of the shutter (seconds; skipped in telephoto, spec §6 step 3). */
export const SHUTTER_FADE = Object.freeze({ fadeInTime: 0.1, holdTime: 0.05, fadeOutTime: 0.35 });
/** A camera not found at the commit (the inventory cursor, a chest): retried this often, this long (spec §6). */
export const CURSOR_RETRY_EVERY = 10;
export const CURSOR_RETRY_TICKS = 200;
/**
 * 'Click!' holds the actionbar this long, then 'Exposing… N%' shows until the commit (beta walk 2026-12-13: a photo takes
 * ~3.4 s on the retail scene and the 3-s 'Click!' hid the progress — the camera seemed idle). A roll's first shot posts
 * 'Film loaded ∙ frames: 12' instead of 'Click!', with the same hold (re-walk 2026-12-13: its 60 ticks hid the whole
 * progress). core/actionbar.js BRIEF_HOLD_TICKS.
 */
export const CLICK_HOLD_TICKS = 20;

/** Lang keys (spec §13). */
export const CAPTURE_MSG = Object.freeze({
    click: "filmcam.msg.shot.click",
    exposing: "filmcam.msg.shot.exposing",
    done: "filmcam.msg.shot.done",
    busy: "filmcam.msg.shot.busy",
    lostCamera: "filmcam.msg.shot.lost_camera",
    lostFilm: "filmcam.msg.shot.lost_film",
    lost: "filmcam.capture.lost",
    loaded: "filmcam.msg.film.loaded",
    noFilm: "filmcam.msg.film.none",
    storeFull: "filmcam.msg.store.full",
    share: "filmcam.msg.store.share",
});

/**
 * @typedef {import("./capture_env.js").CaptureEnv} CaptureEnv
 * @typedef {import("./film_area.js").FilmArea} FilmArea
 * @typedef {import("./registry.js").ShotRequest} ShotRequest
 * @typedef {import("../core/queue.js").Job} Job
 * @typedef {import("../core/capture_plan.js").CaptureJob} CaptureJob
 * @typedef {import("../core/capture_plan.js").CaptureStats} CaptureStats
 * @typedef {Object} CaptureData  job.data of a capture job (everything read at the shutter, plus the job's state)
 * @property {string} roll the roll the frame goes to (the prune skips it: ctx.queue.queuedRolls)
 * @property {string} byId the roll's photographer (share reservations: ctx.queue.reserved)
 * @property {string} camId the camera the commit looks for
 * @property {string} code the per-frame code (mode letter + zoom character)
 * @property {import("./capture_world.js").HeaderBase} base
 * @property {import("../core/capture_plan.js").CaptureParams} params
 * @property {any} dim the Dimension of the shot
 * @property {number} shutterTick
 * @property {CaptureJob | null} cj
 * @property {ReturnType<typeof createFrameEncoder> | null} enc
 * @property {Record<string, any>} [header] the frame header (after the last pixel)
 * @property {string | undefined} record the finished store record
 * @property {number} startMs
 * @property {number} startTick
 * @property {number} ms wall time of the capture (start → last pixel)
 * @property {number} [retryUntil] the commit's cursor retries end here
 * @property {number} [nextTry] the next commit retry
 * @property {CaptureStats} [stats]
 */
/**
 * The last finished capture (diagnostics: /filmcam:debug lines and the E2E checks).
 * @typedef {{ roll: string, i: number, outcome: string, stats: CaptureStats | undefined, ms: number, ticks: number,
 *   startTick: number, endTick: number, shutterTick: number, header: Record<string, any> | undefined }} LastCapture
 */

/**
 * @param {any} ctx engine/ctx.js (or a fake with the same members)
 * @param {CaptureEnv} env
 * @param {FilmArea} film
 */
export function createCaptureArea(ctx, env, film) {
    /** Block ids outside block_colors_v1 already logged (once each, spec §6). @type {Set<string>} */
    const unknownLogged = new Set();
    /** @type {LastCapture | null} */
    let last = null;
    let commits = 0, lost = 0;

    /** @param {any} player */
    const refresh = (player) => {
        try {
            ENGINE.viewfinder.refreshStatus(player);
        } catch (e) {
            ctx.error("B refreshStatus", e);
        }
    };
    /** 'Camera busy, try again' as an alert: the commit's 'Click! Frames left' a few ticks later must not hide it. @param {any} player */
    const busy = (player) => ctx.msg(player, CAPTURE_MSG.busy, [], { ...FILM_SOUND.busy, alert: true });
    /** @param {any} player @param {"store" | "share"} reason */
    function refuseStore(player, reason) {
        ctx.msg(player, reason === "share" ? CAPTURE_MSG.share : CAPTURE_MSG.storeFull, [], FILM_SOUND.refuse);
        if (reason === "store") film.opHint();
    }
    /** @param {any} player @param {CaptureData} d @param {string} outcome @param {number} i */
    function remember(player, d, outcome, i) {
        const endTick = ctx.now();
        last = {
            roll: d.roll, i, outcome, stats: d.stats, ms: d.ms, ticks: endTick - d.startTick, startTick: d.startTick, endTick,
            shutterTick: d.shutterTick, header: d.header,
        };
        if (outcome === "stored") commits++;
        else lost++;
        ctx.dbg(`capture ${outcome}: roll ${d.roll} frame ${i} for ${player?.name ?? "?"} — ${d.ms} ms, ${last.ticks} ticks, ${d.stats?.casts ?? 0} rays, ${d.stats?.throws ?? 0} throws`);
    }

    /** The job handlers (one object per job: they close over nothing but the area). */
    const handlers = {
        /** O(1): the capture core on the reads of the shutter tick (docs/engine-plan.md §8). @param {Job} job */
        start(job) {
            const d = /** @type {CaptureData} */ (job.data);
            d.cj = createCapture(d.params, dimensionAdapter(d.dim, env));
            d.startMs = ctx.clock();
            d.startTick = ctx.now();
        },
        /** One pixel (its rays); after the last pixel, the record ENCODE_ROWS rows per step (0 rays). @param {Job} job */
        step(job) {
            const d = /** @type {CaptureData} */ (job.data);
            if (d.cj && !captureDone(d.cj)) {
                const cj = d.cj;
                const rays = stepCapture(cj, 1);
                if (captureDone(cj)) {
                    d.ms = ctx.clock() - d.startMs;
                    const res = captureResult(cj);
                    d.stats = res.stats;
                    const fresh = res.stats.unknown.filter((id) => !unknownLogged.has(id));
                    if (fresh.length) {
                        for (const id of fresh) unknownLogged.add(id);
                        ctx.log(`photo: block ids without a colour (map_color or mid-grey): ${fresh.join(", ")}`);
                    }
                    d.header = frameHeader(d.base, res, { reach: res.stats.reachMin, ms: d.ms });
                    d.enc = createFrameEncoder(d.header, res.words);
                    d.cj = null; // the words live on in the encoder; drop the caches
                }
                return rays;
            }
            if (d.enc && d.record === undefined && d.enc.step()) d.record = d.enc.record();
            return 0;
        },
        /** No work left: the record exists. @param {Job} job */
        done(job) {
            return /** @type {CaptureData} */ (job.data).record !== undefined;
        },
        /** Pace the cursor retries. @param {Job} job */
        wait(job) {
            const d = /** @type {CaptureData} */ (job.data);
            return d.nextTry !== undefined && ctx.now() < d.nextTry;
        },
        /** The compare-and-set commit (false = park: the camera is not in the inventory right now). @param {Job} job */
        finish(job) {
            return commit(job);
        },
        /**
         * 'Exposing… 40%' (0 % before start(), 99 % while the record is encoded); nothing once the picture is finished (a
         * parked commit waits silently). @param {Job} job
         */
        progress(job) {
            const d = /** @type {CaptureData} */ (job.data);
            if (d.record !== undefined) return null;
            const p = d.cj ? captureProgress(d.cj) : d.enc ? 1 : 0;
            return tr(CAPTURE_MSG.exposing, `${Math.min(99, Math.floor(p * 100))}%`);
        },
        /** Exactly once. An error or the watchdog loses the frame: tell the photographer. @param {Job} job @param {string} reason */
        released(job, reason) {
            if (reason !== "error" && reason !== "watchdog") return;
            const d = /** @type {CaptureData} */ (job.data);
            const p = ctx.playerById(job.playerId);
            remember(p, d, reason, -1);
            if (p && ctx.valid(p)) ctx.chat(p, CAPTURE_MSG.lost, [], FILM_SOUND.refuse);
        },
    };

    /**
     * The commit (spec §6 Commit), in the tick of the last step or a later retry. true = the job ends.
     * @param {Job} job
     */
    function commit(job) {
        const d = /** @type {CaptureData} */ (job.data);
        const now = ctx.now();
        const player = ctx.playerById(job.playerId);
        if (!player || !ctx.valid(player)) {
            remember(player, d, "left", -1);
            return true; // the frame is discarded
        }
        // the camera with this id AND this roll first: a copy with the same id holding another roll (an eject and a new
        // film on one of two /clone copies) must not take the frame, nor make it 'lost' while the right one is here
        const found = findCameraOf(ctx, player, d.camId, d.roll) ?? ctx.items.findCamera(player, d.camId);
        if (!found) {
            if (d.retryUntil === undefined) d.retryUntil = now + CURSOR_RETRY_TICKS;
            if (now >= d.retryUntil) {
                remember(player, d, "lost_camera", -1);
                ctx.chat(player, CAPTURE_MSG.lostCamera, [], FILM_SOUND.refuse);
                return true;
            }
            d.nextTry = now + CURSOR_RETRY_EVERY;
            return false;
        }
        d.nextTry = undefined;
        const cam = ctx.items.readCam(found.slot);
        if (!cam || !cam.film || cam.film.roll !== d.roll) {
            remember(player, d, "lost_film", -1);
            ctx.chat(player, CAPTURE_MSG.lostFilm, [], FILM_SOUND.refuse);
            return true;
        }
        const f = cam.film;
        const owner = rollInfo(ctx.store, d.roll)?.byId ?? f.byId;
        const others = (/** @type {Job} */ j) => j.jobId !== job.jobId;
        const r = commitStoreFrame(ctx.store, {
            roll: d.roll, itemN: f.n, cap: f.cap, frame: /** @type {string} */ (d.record), by: f.by, byId: f.byId,
            playerId: player.id, playerName: player.name, now,
            reservedOthers: ctx.queue.reserved(others),
            reservedShareOthers: ctx.queue.reserved((j) => others(j) && j.data?.byId === owner),
        });
        if (r.ok === false) {
            remember(player, d, `refused_${r.reason}`, -1);
            if (r.reason === "full") {
                // a copy of this camera filled the roll meanwhile (spec §7 Copies): the frame is lost. The camera is
                // marked full (n = cap, its m kept: the copy's indices read '--', their titles come from the headers),
                // so the full-roll path takes over — the rewind now, or with no room the shutter's step 0 refusal, the
                // pending set and the sweep (a camera left at n < cap would run every later capture to the end only to
                // lose it here). A copy that shot nothing of its own has nothing to rewind: its film is unloaded (the
                // next shot loads a new roll).
                ctx.chat(player, CAPTURE_MSG.lostFilm, [], FILM_SOUND.refuse);
                if (f.n >= 1) {
                    ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.film && c.film.roll === d.roll && c.film.n < c.film.cap
                        ? { ...c, film: { ...c.film, n: c.film.cap } } : null));
                    if (rewindFull(player, { camId: d.camId, index: found.index, roll: d.roll }) !== "done") refresh(player);
                } else {
                    ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.film && c.film.roll === d.roll && c.film.n === 0 ? { ...c, film: null } : null));
                    refresh(player);
                }
            } else refuseStore(player, r.reason);
            return true;
        }
        const w = ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.film && c.film.roll === d.roll
            ? { ...c, film: { ...c.film, n: Math.max(c.film.n, r.i + 1), m: setCode(c.film.m, r.i, d.code) } }
            : null));
        if (!w || !w.film) {
            // stored, not counted: a later commit reuses or a reload reconciles the index (spec §6 write order)
            remember(player, d, "uncounted", r.i);
            ctx.log(`capture: frame ${d.roll}|${r.i} stored, but the camera could not be updated`);
            return true;
        }
        remember(player, d, "stored", r.i);
        ctx.msg(player, CAPTURE_MSG.done, [String(Math.max(0, w.film.cap - w.film.n))]);
        refresh(player);
        if (w.film.n >= w.film.cap) rewindFull(player, { camId: d.camId, index: found.index, roll: d.roll });
        return true;
    }

    /**
     * The rewind of a full roll (the commit of the last frame, the shutter's step 0); no room → the hint and the
     * pending set (retried on every press, at every lower, every 40 ticks).
     * @param {any} player @param {import("./film_area.js").CameraRef} ref
     */
    function rewindFull(player, ref) {
        const r = film.rewind(player, ref);
        if (r === "noroom") {
            film.addPending(player.id);
            ctx.msg(player, FILM_MSG.makeRoom, [], FILM_SOUND.refuse);
        }
        return r;
    }

    /**
     * ENGINE.capture.shutter (spec §6 steps 0–4). Never throws (a failure is a ctx.error, the press goes on).
     * @param {any} player
     * @param {ShotRequest} shot
     */
    function shutter(player, shot) {
        try {
            shutterSteps(player, shot);
        } catch (e) {
            ctx.error("B shutter", e);
        }
    }

    /** @param {any} player @param {ShotRequest} shot */
    function shutterSteps(player, shot) {
        if (!ctx.valid(player)) return;
        // 0: one job per player (and the relock after it), at most QUEUE_CAP jobs: refuse before anything is used
        if (ctx.queue.isBusy(player.id) || ctx.queue.status().size >= QUEUE_CAP) {
            busy(player);
            return;
        }
        // the camera takes this press: an earlier 'Camera busy' (an alert) is stale and must not cover this press's own
        // answer ('Click!', 'Film loaded', 'No film' …) — a child tapping fast heard the shot and read 'busy'
        ctx.actionbar.endAlert(player);
        const index = ctx.items.selected(player);
        let slot = ctx.items.slot(player, index);
        if (ctx.items.typeOf(slot) !== ITEM_CAMERA) return; // not holding the camera: the viewfinder lowers it
        let cam = ctx.items.readCam(slot);
        if (!cam) {
            ctx.dbg(`shutter: ${player.name}'s camera data is unreadable: left alone`);
            return;
        }
        // 0: a full roll waiting for room → retry the rewind; still no room → the hint
        if (cam.film && cam.film.n >= cam.film.cap) {
            const r = rewindFull(player, { camId: cam.id, index, roll: cam.film.roll });
            if (r !== "done") return;
            slot = ctx.items.slot(player, index);
            cam = ctx.items.readCam(slot);
            if (!cam || ctx.items.typeOf(slot) !== ITEM_CAMERA) return;
        }
        // the commit finds the camera by its id: a camera without one (never raised by the viewfinder) gets one now
        if (!cam.id) {
            const id = newCamId(env.rng);
            cam = ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.id ? null : { ...c, id })) ?? ctx.items.readCam(slot);
            if (!cam || !cam.id) return;
        }
        // 0b + 1: the film (loaded, or a Film Roll to load) and room for one more frame
        let rollIndex = -1;
        if (!cam.film) {
            rollIndex = ctx.items.findIndex(player, ITEM_FILM);
            if (rollIndex < 0) {
                ctx.msg(player, CAPTURE_MSG.noFilm, [], FILM_SOUND.busy);
                return;
            }
        }
        const byId = cam.film ? cam.film.byId : String(player.id);
        const now = ctx.now();
        const room = ensureRoom(ctx.store, {
            byId, now, reserved: ctx.queue.reserved(),
            reservedShare: ctx.queue.reserved((/** @type {Job} */ j) => j.kind === "capture" && j.data?.byId === byId),
            queuedRolls: ctx.queue.queuedRolls(), rescan: () => film.rescanAll(),
        });
        for (const p of room.pruned) ctx.log(`the film store was full: pruned roll ${p.roll} (${p.by || "unknown photographer"}, frames ${p.frames}, unseen ${p.unseenHours} h)`);
        if (room.ok === false) {
            refuseStore(player, room.reason);
            return;
        }
        let loaded = false;
        if (!cam.film) {
            const creative = ctx.isCreative(player);
            if (!creative && !ctx.items.takeOne(player, rollIndex, ITEM_FILM)) {
                ctx.msg(player, CAPTURE_MSG.noFilm, [], FILM_SOUND.busy);
                return;
            }
            const filmData = { roll: newRollId(ctx.store, env.rng), n: 0, cap: FILM_CAP, by: String(player.name), byId: String(player.id), m: "" };
            const w = ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.film ? null : { ...c, film: filmData }));
            if (!w || !w.film) {
                if (!creative) ctx.items.give(player, env.newItem(ITEM_FILM, 1)); // the roll goes back
                ctx.dbg(`shutter: ${player.name}'s camera could not take the film`);
                return;
            }
            cam = w;
            loaded = true;
            // as brief as 'Click!' (which it replaces on this shot): the exposure's progress shows after it
            ctx.msg(player, CAPTURE_MSG.loaded, [String(FILM_CAP)], { sound: FILM_SOUND.roll, hold: CLICK_HOLD_TICKS });
        }
        const f = /** @type {import("../core/item_data.js").CamFilm} */ (cam.film);
        // 2: every read of the shutter tick
        const snap = readSnapshot(ctx, env, player, shot);
        // 3: feedback (the public shutter at the head — everyone nearby, the photographer included; 'Click!' unless
        // 'Film loaded' is showing)
        ctx.soundAt(snap.dim, snap.head, SHUTTER_SOUND, { volume: SHUTTER_VOLUME });
        if (!shot?.tele) {
            try {
                player.camera.fade({ fadeTime: SHUTTER_FADE, fadeColor: { red: 0, green: 0, blue: 0 } });
            } catch { /* a client without the fade: the sound and the message are enough */ }
        }
        if (!loaded) ctx.msg(player, CAPTURE_MSG.click, [], { hold: CLICK_HOLD_TICKS });
        // 4: the job (reserves one store frame until it is released)
        /** @type {CaptureData} */
        const data = {
            roll: f.roll, byId: f.byId, camId: cam.id, code: shotCode(snap.base.mode, snap.base.zoom), base: snap.base,
            params: snap.params, dim: snap.dim, shutterTick: now, cj: null, enc: null, record: undefined,
            startMs: 0, startTick: now, ms: 0,
        };
        const q = ctx.queue.enqueue({ playerId: String(player.id), kind: "capture", reserve: 1, data, handlers });
        if (q.ok === false) busy(player);
        // 'Exposing… 0%' at once: a job waiting behind another player's still shows the camera at work after 'Click!'
        // (the queue updates the line from the job's first slice and clears it at the release)
        else ctx.actionbar.progress(player, handlers.progress(q.job));
        if (loaded) refresh(player);
    }

    return {
        shutter,
        commit,
        handlers,
        /** after.weatherChange: the overworld's weather into the world DP filmcam:wx (F22: no event at load). @param {any} ev */
        onWeather(ev) {
            if (ev && typeof ev.dimension === "string" && !ev.dimension.endsWith("overworld")) return;
            ctx.kv.set(WX_PROPERTY, weatherWord(ev?.newWeather));
        },
        /** The last finished capture (or null), and the counts since the start. */
        get last() {
            return last;
        },
        stats: () => ({ commits, lost }),
    };
}

/** @typedef {ReturnType<typeof createCaptureArea>} CaptureArea */
