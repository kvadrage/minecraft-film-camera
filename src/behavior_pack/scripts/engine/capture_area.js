// Film Camera — engine/capture_area.js: the shutter, the capture job and its commit (spec §6; decisions 14, 21, 23–25;
// F21–F25; v0.2 docs/v0.2-PLAN.md S — the instant shutter, the capture queue, the sound). No @minecraft/server import:
// ctx (engine/ctx.js), a CaptureEnv (engine/capture_env.js) and the film area (engine/film_area.js) come in, so
// node:test drives it with fakes (tests/unit/engine_capture.test.mjs). engine/capture_engine.js installs it.
//
// shutter(player, shot) — ENGINE.capture.shutter, the viewfinder's reducer effect while raised, run in the press tick
// (normal mode). v0.2: the shot is taken AT ONCE ('Click!' and the shutter sound in the press tick, no 'Exposing…'
// wait); the frame is reserved on the film in that tick and exposes in the background:
//   0  the player already has PLAYER_CAPTURES_MAX (3) frames exposing — a development of theirs at the Darkroom Table
//      does not count: captures run before developments (core/queue.js) — or the queue is full (QUEUE_CAP 16) →
//      'Camera busy, try again' (an alert). A full roll (n = cap): while frames of it are still exposing — or being
//      developed in the camera at the Darkroom Table — its rewind waits → 'Camera busy'; else the rewind now; no
//      room → 'Film finished: make room for the Exposed Film'.
//   0b room in the world film store for one more frame (stored + reserved + 1 ≤ 192, the photographer's share ≤ 96),
//      else the automatic prune (core ensureRoom, after a fresh scan); still full → the store hints (+ the operators'
//      pointer once per 12,000 ticks). Nothing is consumed.
//   1  no film loaded → a Film Roll from the 36 slots (creative: not consumed), a new roll id → this shot takes its first
//      frame: 'Click! Film loaded ∙ frames left: 11' (held CLICK_HOLD_TICKS, in place of 'Click! Frames left: 11'); no
//      Film Roll → 'No film: put a Film Roll in your inventory'.
//   2  every read of this tick (engine/capture_world.js readSnapshot): the pose, FOV, clock, weather, biome, entities.
//   2b the frame is RESERVED on the film: the camera's n + 1 and the frame's code, one item write (the status line, the
//      lore and the viewers count it at once; a film loaded by this shot is written with it).
//   3  the shutter sound: the photographer hears SHUTTER_SOUND (player.playSound, volume 1, pitch 0.97–1.03); every
//      other player in the same dimension within 16 blocks hears it at the photographer's head (volume 0.6) — never
//      dimension.playSound, the photographer would hear it twice; the winder WINDER_DELAY_TICKS later, photographer
//      only, not on the roll's last frame; the black fade; 'Click! Frames left: k' (held CLICK_HOLD_TICKS) — on a roll's
//      first shot 'Click! Film loaded ∙ frames left: k' (the retail walk: 'Film loaded ∙ frames: 12' alone hid the shot).
//   4  ctx.queue.enqueue a "capture" job: reserve 1 store frame, data.roll + data.i (the reserved index: the prune
//      never touches the roll, area P's viewer shows the frame as being exposed), perKind 3 (three captures of the
//      player, whatever else they have queued), keepOnLeave (the job needs nothing of the player after this tick).
//      The shot is ACCEPTED now: its tick goes onto the player's session (session.shotAt) — the press router ignores
//      every shutter press of the next SHOT_GAP_TICKS (core/press.js: a double tap takes one frame, not two).
//   Far land (v0.3): the shutter only decides whether the picture may look for it (core/far_read.js farRefusal: a clear
//      Overworld, a dry eye, "Capture load" not Light → rays to 108 blocks); nothing of it is read in this tick.
//   'Camera busy, try again' is an actionbar alert; the next press the camera takes ends it (ctx.actionbar.endAlert),
//   so that press's 'Click!' shows at once.
// The job, in the shared slice (docs/engine-plan.md §8; the queue takes a capture before any development and sets a
// running development aside for it, so the job starts within a tick or two of the shutter unless other captures are
// ahead or a starving development has its turn — at most DEVELOP_TURN_TICKS, three seconds; its budget is 20 ms per tick,
// backing off to 10 / 5): start() = createCapture on the stored reads, of the core PHOTO_CORE names (engine/capture_world.js);
// step() = one pixel (its rays), then the store record in small steps (the new core: the film's text); finish() = the commit — the store frame at the reserved index (core commitStoreFrame: i = max(i,
// roll.next), so a copy of the camera that took the index meanwhile never loses its frame to ours), then the roll
// record. A picture that may look for far land gets an adapter that reads land asleep (engine/far_reader.js): start()
// opens it, the first steps read the tints near the eye, the last ray deletes its copies (before the encoding), released()
// deletes them on every other way out, a slow timer what a mistake forgets. Not one sleeping block could be read: the
// picture starts again as it was before 0.3. The commit needs neither the camera nor the player: the camera counted the frame at the shutter, so a
// camera on the cursor or in a chest, or a photographer who left, still gets the frame. A copy that took the index:
// the frame goes to the next index and the camera, when it is in the inventory, counts it there (the reserved index
// reads '--'). A lost frame (the store full at the commit, an error, the watchdog, a copy filled the roll) gives its
// index back when it is the camera's last one (no counter moved, as in v0.1); an earlier one stays a blank frame.
// released() (after the job left the queue): the roll's last frame — once no frame of a full roll is exposing any
// more, the rewind (engine/film_area.js; no room → the hint and the pending set).

import { ENGINE } from "./registry.js";
import {
    readSnapshot, dimensionAdapter, frameHeader, createFrameEncoder, filmRecordSteps, shotCode, weatherOfEvent, farOutlook, PHOTO_CORE, WX_PROPERTY,
} from "./capture_world.js";
import { createFarLand, sweepCopies } from "./far_reader.js";
import { FILM_MSG, FILM_SOUND, findCameraOf, pendingCaptures } from "./film_area.js";
import * as plan from "../core/capture_plan.js";
import * as photo from "../core/photo/capture.js";
import { encodeFilmRecord } from "../core/codec.js";
import { farVerdict } from "../core/far_read.js";
import { REACH_MAX, FAR_REACH } from "../core/reach.js";
import { QUEUE_CAP, PLAYER_CAPTURES_MAX } from "../core/queue.js";
import { ensureRoom, commitStoreFrame, newRollId, rollInfo, setCode, FILM_CAP, SKIPPED_CODE } from "../core/film_store.js";
import { ITEM_CAMERA, ITEM_FILM } from "../core/item_data.js";
import { newCamId } from "../core/viewfinder.js";

/**
 * Our sound event "filmcam.camera.<name>" (RP sounds/sound_definitions.json). Built, never written as a quoted
 * "filmcam." literal: the lang tests take every such literal in the scripts for a lang key (docs/engine-plan.md §1).
 * @param {string} name
 */
const cameraSound = (name) => ["filmcam", "camera", name].join(".");
/**
 * The shutter (v0.2 wish 4; spikes/stage2/sound: variant A "classic", three takes) and the film winder (the lever,
 * three takes): files sounds/filmcam/shutter_1..3.wav and winder_1..3.wav (mono).
 */
export const SHUTTER_SOUND = cameraSound("shutter");
export const WINDER_SOUND = cameraSound("winder");
/** The photographer's shutter: full volume, a pitch in [min, max] (the takes vary a little more). */
export const SHUTTER_VOLUME = 1;
export const SHUTTER_PITCH = Object.freeze({ min: 0.97, max: 1.03 });
/** Every other player in the same dimension within SHUTTER_HEAR_RADIUS blocks hears it at the photographer's head. */
export const SHUTTER_NEAR_VOLUME = 0.6;
export const SHUTTER_HEAR_RADIUS = 16;
/** The winder: this many ticks after the shutter, the photographer only, not on the roll's last frame. */
export const WINDER_DELAY_TICKS = 9;
export const WINDER_VOLUME = 0.7;
/** The black fade of the shutter (seconds; skipped in telephoto, spec §6 step 3). */
export const SHUTTER_FADE = Object.freeze({ fadeInTime: 0.1, holdTime: 0.05, fadeOutTime: 0.35 });
/**
 * 'Click! Frames left: k' and a roll's first 'Click! Film loaded ∙ frames left: 11' hold the actionbar this long, then the
 * viewfinder's status line ('Film: 3/12', which already counts the frame) shows again. core/actionbar.js BRIEF_HOLD_TICKS.
 */
export const CLICK_HOLD_TICKS = 20;

/**
 * What a step of the film's text answers to the queue (core/queue.js runSlice): no ray, and as much work as the clock is read after —
 * such a step takes up to a few ms, a pixel a twentieth of one.
 */
export const TEXT_STEP = Object.freeze({ rays: 0, work: 16 });

/** The copies of far land whose picture is gone are looked for this often while a picture's land is open (nothing should leave one). */
export const FAR_SWEEP_TICKS = 6000;

/** Lang keys (spec §13). */
export const CAPTURE_MSG = Object.freeze({
    done: "filmcam.msg.shot.done",
    busy: "filmcam.msg.shot.busy",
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
 * @typedef {import("../core/far_read.js").FarWord} FarWord
 * @typedef {import("./far_reader.js").FarLand} FarLand
 * @typedef {plan.CaptureJob | photo.CaptureJob} CaptureJob
 * @typedef {plan.CaptureStats} CaptureStats
 * @typedef {Object} CaptureData  job.data of a capture job (everything read at the shutter, plus the job's state)
 * @property {string} roll the roll the frame goes to (the prune skips it: ctx.queue.queuedRolls)
 * @property {number} i the frame index reserved on the film at the shutter (the camera's n before it)
 * @property {number} cap the roll's frames
 * @property {string} by the roll's photographer (a new roll record)
 * @property {string} byId the roll's photographer's id (share reservations: ctx.queue.reserved)
 * @property {string} playerName the shooter's name (the roll record's holder)
 * @property {string} camId the camera that took the frame
 * @property {string} code the per-frame code (mode letter + zoom character)
 * @property {import("./capture_world.js").HeaderBase} base
 * @property {import("./capture_world.js").CaptureParams} params
 * @property {any} dim the Dimension of the shot
 * @property {FarWord | null} farWord why the picture does not look for far land; null: it does — after its last pixel, what
 *   became of it
 * @property {FarLand | null} far its far land while the rays are cast (engine/far_reader.js)
 * @property {import("./far_reader.js").FarStats} [farStats]
 * @property {number} shutterTick
 * @property {CaptureJob | null} cj
 * @property {ReturnType<typeof createFrameEncoder> | null} enc the old core's store record in the making
 * @property {Generator<undefined, string> | null} text the new core's
 * @property {Record<string, any>} [header] the frame header (after the last pixel)
 * @property {string | undefined} record the finished store record
 * @property {number} startMs
 * @property {number} startTick
 * @property {number} ms wall time of the capture (start → last pixel)
 * @property {number} shotMs script time up to the last pixel
 * @property {number} filmMs script time of the store record
 * @property {number} [holdUntil] E2E seam: the job waits until this tick (the watchdog test stalls a capture)
 * @property {CaptureStats} [stats]
 */
/**
 * The last finished capture (diagnostics: /filmcam:debug lines and the E2E checks).
 * @typedef {{ roll: string, i: number, outcome: string, stats: CaptureStats | undefined, ms: number, ticks: number,
 *   startTick: number, endTick: number, shutterTick: number, header: Record<string, any> | undefined,
 *   far: FarWord | null, farStats: import("./far_reader.js").FarStats | undefined }} LastCapture
 */

/**
 * The film's code string without frame i's code: cut when it is the last code (indices past m read '--'), else '--'.
 * @param {string} m @param {number} i
 */
export function dropCode(m, i) {
    const s = typeof m === "string" ? m : "";
    return s.length <= 2 * i + 2 ? s.slice(0, 2 * i) : setCode(s, i, SKIPPED_CODE);
}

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
    /** What the last stored shot cost (/filmcam:status). @type {import("./registry.js").CaptureStatus["last"]} */
    let cost = null;
    let commits = 0, lost = 0;
    /** The core of the next shot (capture_world.js PHOTO_CORE; tests: useCore). @type {"photo" | "plan"} */
    let core = env.photoCore ?? PHOTO_CORE;
    /** The pictures stored since the start with far land in them and without, and the last one's word. */
    const farSeen = { with: 0, without: 0, last: /** @type {FarWord | null} */ (null) };
    /** The far land whose copies may still exist, and the job each belongs to. @type {Map<FarLand, string>} */
    const lands = new Map();
    let farSwept = false, farTimer = false;
    /** The colours of blocks outside the table, read awake by any picture so far (core/far_read.js createTintMemory). */
    const foreignColors = new Map();

    /** @param {any} player */
    const refresh = (player) => {
        try {
            ENGINE.viewfinder.refreshStatus(player);
        } catch (e) {
            ctx.error("B refreshStatus", e);
        }
    };
    /** 'Camera busy, try again' as an alert: a message of the frames still exposing must not hide it. @param {any} player */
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
            shutterTick: d.shutterTick, header: d.header, far: d.farWord, farStats: d.farStats,
        };
        if (outcome === "stored") {
            commits++;
            cost = { shotMs: d.shotMs, shotTicks: endTick - d.shutterTick, filmMs: d.filmMs };
            farSeen.last = d.farWord;
            farSeen[d.farWord === "far" ? "with" : "without"]++;
        } else lost++;
        ctx.dbg(`capture ${outcome}: roll ${d.roll} frame ${i} (reserved ${d.i}) for ${player?.name ?? d.playerName} — ${d.ms} ms, ${last.ticks} ticks, script ${d.shotMs} + ${d.filmMs} ms, ${d.stats?.casts ?? 0} rays, ${d.stats?.throws ?? 0} throws; far land: ${d.farWord ?? "not finished"}${d.farStats ? ` ${JSON.stringify(d.farStats)}` : ""}`);
    }
    /** The player is online (a capture outlives its photographer's leave). @param {any} p */
    const online = (p) => !!p && ctx.valid(p);
    /**
     * An accepted shot: its tick onto the player's session. The press router (engine/press_engine.js) reads it for the
     * shot gap — no other shutter press of this player counts for SHOT_GAP_TICKS (core/press.js).
     * @param {any} player @param {number} now
     */
    function markShot(player, now) {
        try {
            ctx.session(player).shotAt = now;
        } catch (e) {
            ctx.error("B shot mark", e);
        }
    }

    /**
     * A lost frame gives its reserved index back when it is still the camera's last one (n = i + 1: no counter moved,
     * as in v0.1); with frames reserved after it, it stays a blank frame. Only a camera in the photographer's inventory.
     * @param {any} player @param {CaptureData} d
     */
    function unreserve(player, d) {
        if (!online(player)) return;
        const found = findCameraOf(ctx, player, d.camId, d.roll);
        if (!found) return;
        const w = ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.film && c.film.roll === d.roll && c.film.n === d.i + 1
            ? { ...c, film: { ...c.film, n: d.i, m: String(c.film.m).slice(0, 2 * d.i) } } : null));
        if (w) refresh(player);
    }

    /**
     * The rewind of a full roll (the shutter's step 0, the last frame's release); no room → the hint and the pending
     * set (retried on every press, at every lower, every 40 ticks). While frames of the roll still expose: "pending".
     * @param {any} player @param {import("./film_area.js").CameraRef} ref
     */
    function rewindFull(player, ref) {
        const r = film.rewind(player, ref);
        if (r === "noroom") {
            film.addPending(player.id);
            ctx.msg(player, FILM_MSG.makeRoom, [], FILM_SOUND.refuse);
        } else if (r === "pending") film.addPending(player.id);
        return r;
    }

    /**
     * After a job of the roll left the queue: once no frame of the roll is exposing any more and the camera's roll is
     * full, the rewind (docs/v0.2-PLAN.md S: the rewind waits for the roll's pending captures).
     * @param {any} player @param {CaptureData} d
     */
    function rewindWhenDone(player, d) {
        if (!online(player) || pendingCaptures(ctx, d.roll) > 0) return;
        const found = findCameraOf(ctx, player, d.camId, d.roll);
        if (!found) return; // on the cursor, in a chest: the sweep, the spawn scan or the next press finds it full
        const c = ctx.items.readCam(found.slot);
        if (c && c.film && c.film.n >= c.film.cap) rewindFull(player, { camId: d.camId, index: found.index, roll: d.roll });
    }

    // ── far land (docs/v0.3-DESIGN.md; engine/far_reader.js) ──
    /** @param {FarLand} land */
    function closeLand(land) {
        if (land.close() === 0) lands.delete(land);
    }
    /** Closes the land of a picture that left the queue without doing so, and tries a failed deletion again. */
    function sweepLands() {
        farTimer = false;
        const alive = new Set(ctx.queue.jobs().map((/** @type {Job} */ j) => j.jobId));
        for (const [land, jobId] of [...lands]) if (!alive.has(jobId)) closeLand(land);
        if (lands.size) watchLands();
    }
    function watchLands() {
        if (farTimer) return;
        farTimer = true;
        ctx.later(FAR_SWEEP_TICKS, sweepLands, "B far copies");
    }
    /**
     * The far land of a picture that may look for it, or null: this game gives no copies. No copy is made yet.
     * @param {Job} job @param {CaptureData} d
     */
    function openLand(job, d) {
        const structures = env.structures?.(), height = d.params.heightRange;
        if (!structures || !height) return null;
        if (!farSwept) {
            farSwept = true;
            try {
                const n = sweepCopies(structures);
                if (n) ctx.dbg(`${n} copies of far land left by an earlier start deleted`);
            } catch (e) {
                ctx.error("B far sweep", e);
            }
        }
        const land = createFarLand({
            dim: d.dim, base: dimensionAdapter(d.dim, env), eye: d.params.origin, height, structures, name: `${ctx.now()}_${job.jobId}`,
            foreign: foreignColors, now: () => ctx.now(),
        });
        lands.set(land, job.jobId);
        watchLands();
        return land;
    }
    /** The job's own core (a shot of the new one names its setting). @param {CaptureData} d */
    const isPhoto = (d) => d.base.set !== undefined;
    /** @param {CaptureData} d @param {import("./capture_world.js").CaptureParams} params @param {import("./capture_world.js").CaptureWorld} world @returns {CaptureJob} */
    const newCapture = (d, params, world) => (isPhoto(d)
        ? photo.createCapture(/** @type {Parameters<typeof photo.createCapture>[0]} */ (params), world)
        : plan.createCapture(params, world));
    /** Lets go of the job's core and its caches. @param {CaptureData} d */
    function endCore(d) {
        if (d.cj && isPhoto(d)) photo.endCapture(/** @type {photo.CaptureJob} */ (d.cj));
        d.cj = null;
    }
    /**
     * The picture over the ticking land alone, as before 0.3. In clear weather the sleeping land begins long before the fog has it: drawn as fog it would be
     * a ghost, so there it is not asked for either. @param {CaptureData} d
     */
    const nearCapture = (d) => newCapture(d, { ...d.params, maxReach: REACH_MAX, landReach: d.base.wx === "clear" ? 0 : d.params.landReach }, dimensionAdapter(d.dim, env));
    /**
     * The last ray is cast, or far land is given up (no words): its copies go at once.
     * @param {CaptureData} d @param {number} reachMin @param {ArrayLike<number>} [words]
     */
    function endLand(d, reachMin, words) {
        const land = d.far;
        if (!land) return;
        d.far = null;
        d.farStats = land.stats;
        d.farWord = farVerdict({ ...land.stats, failed: land.failed, reachMin, maxReach: d.params.maxReach ?? FAR_REACH, words });
        closeLand(land);
    }

    /** The job handlers (one object for every job: they close over nothing but the area). */
    const handlers = {
        /**
         * The capture core on the reads of the shutter tick (docs/engine-plan.md §8), over an adapter that also reads far land
         * where the picture may look for it. O(1) but for the chunk test (F187: some 200 columns).
         * @param {Job} job
         */
        start(job) {
            const d = /** @type {CaptureData} */ (job.data);
            if (d.farWord === null) {
                d.far = openLand(job, d);
                if (!d.far) d.farWord = "error";
            }
            d.cj = d.far ? newCapture(d, d.params, d.far.adapter) : nearCapture(d);
            if (d.far && d.cj.allLoaded && d.far.stats.asleepColumns === 0) d.far.skipPrepare();
            d.startMs = ctx.clock();
            d.startTick = ctx.now();
        },
        /**
         * With far land first one chunk column's tints; then one pixel (its rays); after the last pixel, the record: a step of
         * the film's text, or ENCODE_POSITIONS plane bytes of the old core's (0 rays). @param {Job} job
         */
        step(job) {
            const d = /** @type {CaptureData} */ (job.data);
            if (d.cj) {
                if (d.far?.preparing) return d.far.prepare();
                const cj = d.cj, own = /** @type {typeof plan} */ (isPhoto(d) ? photo : plan);
                const rays = own.stepCapture(/** @type {plan.CaptureJob} */ (cj), 1);
                if (d.far?.failed) {
                    // not one sleeping block could be read: the whole picture again, the one of before 0.3
                    endLand(d, 0);
                    endCore(d);
                    d.cj = nearCapture(d);
                } else if (own.captureDone(/** @type {plan.CaptureJob} */ (cj))) {
                    d.ms = ctx.clock() - d.startMs;
                    const shot = isPhoto(d) ? photo.captureResult(/** @type {photo.CaptureJob} */ (cj)) : null, res = shot ?? plan.captureResult(/** @type {plan.CaptureJob} */ (cj));
                    endLand(d, res.stats.reachMin, res.words);
                    d.stats = res.stats;
                    const fresh = res.stats.unknown.filter((id) => !unknownLogged.has(id));
                    if (fresh.length) {
                        for (const id of fresh) unknownLogged.add(id);
                        ctx.log(`photo: block ids without a colour (map_color or mid-grey): ${fresh.join(", ")}`);
                    }
                    d.header = frameHeader(d.base, shot ? shot.counters : /** @type {plan.CaptureResult} */ (res), { reach: res.stats.reachMin, ms: d.ms });
                    if (shot) d.text = filmRecordSteps(d.header, shot, env.encodeFilmRecord ?? encodeFilmRecord);
                    else d.enc = createFrameEncoder(d.header, res.words);
                    endCore(d); // what was shot lives on in the record's steps; drop the caches
                    d.shotMs = ctx.queue.spent(job.jobId);
                }
                return rays;
            }
            if (d.text) {
                const s = d.text.next();
                if (s.done) {
                    d.record = s.value;
                    d.text = null;
                }
            } else if (d.enc?.step()) {
                d.record = d.enc.record();
                d.enc = null;
            }
            if (d.record === undefined) return isPhoto(d) ? TEXT_STEP : 0;
            d.filmMs = ctx.queue.spent(job.jobId) - d.shotMs;
            return 0;
        },
        /** No work left: the record exists. @param {Job} job */
        done(job) {
            return /** @type {CaptureData} */ (job.data).record !== undefined;
        },
        /** E2E seam only (holdUntil): nothing in play holds a capture. @param {Job} job */
        wait(job) {
            const h = /** @type {CaptureData} */ (job.data).holdUntil;
            return h !== undefined && ctx.now() < h;
        },
        /** The commit (never parks: it needs neither the camera nor the player). @param {Job} job */
        finish(job) {
            commit(job);
            return true;
        },
        /**
         * Exactly once, after the job left the queue. A frame that wasn't stored is lost: its index goes back if it is
         * the camera's last; an error or the watchdog tells the photographer. Then the roll's rewind, if this was the
         * last frame of a full roll still exposing. @param {Job} job @param {string} reason
         */
        released(job, reason) {
            const d = /** @type {CaptureData} */ (job.data);
            const p = ctx.playerById(job.playerId);
            if (d.far) closeLand(d.far); // an error, the watchdog, a cancel: the last ray never came
            endCore(d);
            if (reason !== "done") {
                remember(p, d, reason, -1);
                unreserve(p, d);
                if (online(p) && (reason === "error" || reason === "watchdog")) ctx.chat(p, CAPTURE_MSG.lost, [], FILM_SOUND.refuse);
            }
            rewindWhenDone(p, d);
        },
    };

    /**
     * The commit (spec §6 Commit; v0.2: into the store only — the camera counted the frame at the shutter), in the tick of
     * the last step. Returns whether the frame was stored.
     * @param {Job} job
     */
    function commit(job) {
        const d = /** @type {CaptureData} */ (job.data);
        const now = ctx.now();
        const player = ctx.playerById(job.playerId);
        const owner = rollInfo(ctx.store, d.roll)?.byId ?? d.byId;
        const others = (/** @type {Job} */ j) => j.jobId !== job.jobId;
        const r = commitStoreFrame(ctx.store, {
            roll: d.roll, itemN: d.i, cap: d.cap, frame: /** @type {string} */ (d.record), by: d.by, byId: d.byId,
            playerId: String(job.playerId), playerName: d.playerName, now,
            reservedOthers: ctx.queue.reserved(others),
            reservedShareOthers: ctx.queue.reserved((j) => others(j) && j.data?.byId === owner),
        });
        if (r.ok === false) {
            remember(player, d, `refused_${r.reason}`, -1);
            if (r.reason === "full") {
                // a copy of this camera filled the roll meanwhile (spec §7 Copies): the frame is lost. The camera is
                // marked full (n = cap; the reserved index reads '--', a copy's frame is there), so the full-roll path
                // takes over once nothing of the roll exposes any more (released → the rewind; with no room the
                // shutter's step 0 refusal, the pending set and the sweep). A copy that had shot nothing of its own
                // (i = 0) has nothing to rewind: its film is unloaded (the next shot loads a new roll).
                if (online(player)) {
                    ctx.chat(player, CAPTURE_MSG.lostFilm, [], FILM_SOUND.refuse);
                    const found = findCameraOf(ctx, player, d.camId, d.roll);
                    if (found) {
                        ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (!c.film || c.film.roll !== d.roll ? null
                            : d.i === 0 ? { ...c, film: null } : { ...c, film: { ...c.film, n: c.film.cap, m: dropCode(c.film.m, d.i) } }));
                        refresh(player);
                    }
                }
            } else {
                unreserve(player, d);
                if (online(player)) refuseStore(player, r.reason);
            }
            return false;
        }
        if (r.i !== d.i && online(player)) {
            // a copy took the reserved index meanwhile: the frame went to the next free one (never over another frame);
            // the camera counts it there and its reserved index reads '--' (a copy's frame is there)
            const found = findCameraOf(ctx, player, d.camId, d.roll);
            if (found) {
                ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.film && c.film.roll === d.roll
                    ? { ...c, film: { ...c.film, n: Math.min(c.film.cap, Math.max(c.film.n, r.i + 1)), m: setCode(setCode(c.film.m, d.i, SKIPPED_CODE), r.i, d.code) } }
                    : null));
            }
        }
        remember(player, d, "stored", r.i);
        if (online(player)) refresh(player);
        return true;
    }

    /**
     * Room in the queue for one more capture of this player: fewer than PLAYER_CAPTURES_MAX captures of theirs (their
     * development, waiting or set aside, is not counted), fewer than QUEUE_CAP jobs in all (the same rules
     * ctx.queue.enqueue applies with perKind; checked first so nothing is used for a refused shot).
     * @param {any} player
     */
    function queueRoom(player) {
        const mine = ctx.queue.jobsOf(String(player.id)).filter((/** @type {Job} */ j) => j.kind === "capture").length;
        return mine < PLAYER_CAPTURES_MAX && ctx.queue.jobs().length < QUEUE_CAP;
    }

    /**
     * The shutter sound (docs/v0.2-PLAN.md S): the photographer at full volume (player.playSound: at the player), every
     * other player in the same dimension within SHUTTER_HEAR_RADIUS at the photographer's head — one pitch for all.
     * @param {any} player @param {any} dim @param {{ x: number, y: number, z: number }} head
     */
    function shutterSound(player, dim, head) {
        const pitch = SHUTTER_PITCH.min + (SHUTTER_PITCH.max - SHUTTER_PITCH.min) * env.rng();
        ctx.sound(player, SHUTTER_SOUND, { volume: SHUTTER_VOLUME, pitch });
        const dimId = dim?.id;
        for (const other of ctx.players()) {
            let near = false;
            try {
                if (other.id === player.id || !ctx.valid(other) || other.dimension?.id !== dimId) continue;
                const l = other.getHeadLocation ? other.getHeadLocation() : other.location;
                near = (l.x - head.x) ** 2 + (l.y - head.y) ** 2 + (l.z - head.z) ** 2 <= SHUTTER_HEAR_RADIUS ** 2;
            } catch { /* gone */ }
            if (near) ctx.sound(other, SHUTTER_SOUND, { location: head, volume: SHUTTER_NEAR_VOLUME, pitch });
        }
    }

    /**
     * ENGINE.capture.shutter (spec §6 steps 0–4, v0.2). Never throws (a failure is a ctx.error, the press goes on).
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
        // 0: at most PLAYER_CAPTURES_MAX frames of a player expose at once, QUEUE_CAP jobs in all: refuse before
        // anything is used
        if (!queueRoom(player)) {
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
        // 0: a full roll — its frames still exposing come first (the rewind waits for them); then the rewind, or the hint
        if (cam.film && cam.film.n >= cam.film.cap) {
            if (pendingCaptures(ctx, cam.film.roll) > 0) {
                busy(player);
                return;
            }
            const r = rewindFull(player, { camId: cam.id, index, roll: cam.film.roll });
            // "pending" here: the table is developing this film in the camera (the rewind waits for that job too)
            if (r === "pending") busy(player);
            if (r !== "done") return;
            slot = ctx.items.slot(player, index);
            cam = ctx.items.readCam(slot);
            if (!cam || ctx.items.typeOf(slot) !== ITEM_CAMERA) return;
        }
        // the frames are traced back to the camera by its id: a camera without one (never raised) gets one now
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
        // 2: every read of the shutter tick (before anything is used: a read that fails costs nothing)
        const snap = readSnapshot(ctx, env, player, shot, core);
        const code = shotCode(snap.base.mode, snap.base.zoom);
        // 1 + 2b: the frame reserved on the film (n + 1, its code) — with a film this shot loads, in the same write
        const camId = /** @type {string} */ (cam.id);
        /** @type {any} */
        let w;
        let loaded = false;
        let i = 0;
        if (!cam.film) {
            const creative = ctx.isCreative(player);
            if (!creative && !ctx.items.takeOne(player, rollIndex, ITEM_FILM)) {
                ctx.msg(player, CAPTURE_MSG.noFilm, [], FILM_SOUND.busy);
                return;
            }
            const filmData = { roll: newRollId(ctx.store, env.rng), n: 1, cap: FILM_CAP, by: String(player.name), byId: String(player.id), m: setCode("", 0, code) };
            w = ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.film ? null : { ...c, film: filmData }));
            if (!w || !w.film) {
                if (!creative) ctx.items.give(player, env.newItem(ITEM_FILM, 1)); // the roll goes back
                ctx.dbg(`shutter: ${player.name}'s camera could not take the film`);
                return;
            }
            loaded = true;
        } else {
            const f = cam.film;
            i = f.n;
            w = ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.film && c.film.roll === f.roll && c.film.n === i
                ? { ...c, film: { ...c.film, n: i + 1, m: setCode(c.film.m, i, code) } } : null));
            if (!w || !w.film) {
                ctx.dbg(`shutter: ${player.name}'s camera could not reserve frame ${i}`);
                return;
            }
        }
        const f = /** @type {import("../core/item_data.js").CamFilm} */ (w.film);
        // 3: the shot, at once — the sound, the fade, 'Click!' (with 'Film loaded' on a roll's first shot: it took frame 1)
        shutterSound(player, snap.dim, snap.head);
        if (!shot?.tele) {
            try {
                player.camera.fade({ fadeTime: SHUTTER_FADE, fadeColor: { red: 0, green: 0, blue: 0 } });
            } catch { /* a client without the fade: the sound and the message are enough */ }
        }
        const left = String(Math.max(0, f.cap - f.n));
        if (loaded) ctx.msg(player, CAPTURE_MSG.loaded, [left], { sound: FILM_SOUND.roll, hold: CLICK_HOLD_TICKS });
        else ctx.msg(player, CAPTURE_MSG.done, [left], { hold: CLICK_HOLD_TICKS });
        if (f.n < f.cap) {
            ctx.later(WINDER_DELAY_TICKS, () => {
                if (ctx.valid(player)) ctx.sound(player, WINDER_SOUND, { volume: WINDER_VOLUME });
            }, "B winder");
        }
        // 4: the job (reserves one store frame until it is released)
        /** @type {CaptureData} */
        const data = {
            roll: f.roll, i, cap: f.cap, by: f.by, byId: f.byId, playerName: String(player.name), camId, code,
            base: snap.base, params: snap.params, dim: snap.dim, farWord: snap.far, far: null, shutterTick: now, cj: null, enc: null, text: null, record: undefined,
            startMs: 0, startTick: now, ms: 0, shotMs: 0, filmMs: 0,
        };
        const q = ctx.queue.enqueue({
            playerId: String(player.id), kind: "capture", reserve: 1, perKind: PLAYER_CAPTURES_MAX, keepOnLeave: true, data, handlers,
        });
        if (q.ok === false) {
            // not expected (step 0 checked the same rules in this tick): the frame is not taken after all
            unreserve(player, data);
            busy(player);
            return;
        }
        markShot(player, now);
        refresh(player);
    }

    return {
        shutter,
        commit,
        handlers,
        /**
         * after.weatherChange: the overworld's weather into the world DP filmcam:wx (F22: no event at load). The event of
         * a /weather command names the dimension "overworld", the weather cycle's own change "Overworld" (BDS 1.26.66.1):
         * capture_world.js weatherOfEvent reads both. @param {any} ev
         */
        onWeather(ev) {
            const wx = weatherOfEvent(ev);
            if (wx) ctx.kv.set(WX_PROPERTY, wx);
        },
        /** The last finished capture (or null), and the counts since the start. */
        get last() {
            return last;
        },
        stats: () => ({ commits, lost }),
        /** Tests only: the core of the shots from now on (jobs already queued keep theirs). @param {"photo" | "plan"} next @returns {"photo" | "plan"} the one before */
        useCore(next) {
            const before = core;
            core = next;
            return before;
        },
        /** ENGINE.capture.status: what the last stored shot cost. @returns {import("./registry.js").CaptureStatus} */
        status: () => ({ last: cost }),
        /**
         * Far land for the status page: the pictures stored since the start with it and without, the last one's word and
         * numbers, the copies that exist now — and for a player what a picture in their direction would find (farOutlook).
         * @param {any} [player] @returns {FarStatus}
         */
        farStatus(player) {
            let open = 0;
            for (const land of lands.keys()) open += land.open;
            return {
                ...farSeen, stats: last?.farStats, reach: last?.header?.reach, open,
                ahead: player ? farOutlook(ctx, env, player) : undefined,
            };
        },
    };
}

/**
 * @typedef {{ with: number, without: number, last: FarWord | null, stats?: import("./far_reader.js").FarStats, reach?: number, open: number,
 *   ahead?: number | FarWord }} FarStatus
 */
/** @typedef {ReturnType<typeof createCaptureArea>} CaptureArea */
