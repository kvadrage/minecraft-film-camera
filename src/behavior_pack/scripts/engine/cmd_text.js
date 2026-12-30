// Film Camera — engine/cmd_text.js: area E, the texts of the /filmcam: commands (spec §11 Commands, §13): the status
// page and its console line, the held-item inspection, the Photo Frame list, the film store's prune list. Pure (no
// @minecraft/server import): plain data in; RawMessages with lang keys out for players (the RP translates them for
// the reader), plain English out for the server console (CustomCommandResult.message, logs). Unit-tested in
// tests/unit/engine_book_cmd.test.mjs. Never the word "Error" in a console text (tests/e2e/run.sh greps for it).

import { tr, cat, BULLET, NBSP, durationRaw, durationText, TICKS_PER_SECOND } from "../text.js";
import { listedOptions, optionLine, valueWord } from "../core/settings.js";
import { dimensionName, modeName, processName, zoomText } from "../core/caption.js";

/**
 * @typedef {import("../core/settings.js").Features} Features
 * @typedef {{ jobs: number, ms: number, maxMs: number, rays: number, errors: number }} KindStats
 * @typedef {{
 *   size: number, waiting: number, parked: number, reserved?: number,
 *   active: { jobId: string, playerId: string, kind: string, age: number } | null,
 *   aside?: { jobId: string, playerId: string, kind: string, age: number, waited: number } | null,
 *   stats?: Record<string, KindStats>, lastTickRays?: number, lastTickMs?: number, captureRayMs?: number,
 * }} QueueStatusLike
 * @typedef {{
 *   version: string,
 *   uptime: number,
 *   vf?: { raised: number, names: string[], particlesPerSecond: number },
 *   queue?: QueueStatusLike,
 *   activeName?: string,
 *   asideName?: string,
 *   exposing?: number,
 *   captureMs?: number,
 *   store?: { frames: number, max: number, rolls: number, unseen: number, bytes?: number, budgetBytes?: number, bytesMax?: number, estimated?: number },
 *   unseenAge: number,
 *   frames?: { frames: number, max: number, bytes: number },
 *   far?: import("./capture_area.js").FarStatus | null,
 *   lastShot?: import("./registry.js").CaptureStatus["last"],
 *   lastDevelop?: import("./registry.js").DarkroomStatus["last"],
 *   worldBytes?: number,
 *   settings: Record<string, any>,
 *   features: Readonly<Features>,
 *   debug: boolean,
 *   failures: number,
 *   stubs: string[],
 * }} StatusData
 *   Every reading may be missing (it threw): the page shows "?" for it, never fails. unseenAge: ORPHAN_AGE in ticks.
 *   queue (engine/queue_engine.js status()): the work queue runs captures before developments, so a development that
 *   has started may be SET ASIDE for captures — queue.aside (it is counted in queue.waiting; waited: the ticks it has
 *   stood aside this time), with its player's name in asideName: the page names it on a line of its own under the
 *   active job's, 'Paused while frames are being exposed: development ∙ Ann ∙ 2 s'.
 *   exposing: capture jobs in the work queue — frames still finishing after the instant shutter (v0.2); captureMs: the
 *   time per tick a capture job that starts now gets (the pacer's 20 / 10 / 5 ms, 5 with captureLoad light) — shown
 *   only while exposing > 0: with no capture in the queue it is no live number (idle, the queue reports what the next
 *   capture will get: 20 ms, 5 at light — engine/queue_engine.js status()).
 *   lastShot, lastDevelop (v0.3): what the last photo and the last developed frame cost since the start; null: none yet.
 *   store (core storeStatus; v0.2): budgetBytes of bytesMax is the film store's BYTE BUDGET beside the frame caps — what
 *   the shutter's room check counts (F36 bytes of the frame records: exact for frames committed or measured in this
 *   session, the rest by estimate) against FILM_STORE_BYTES_MAX; estimated: how many stored frames still count by
 *   estimate (the page says so, never shows an estimate as a measured size). store.bytes is v0.1's flat estimate
 *   (FRAME_BYTES_EST per frame), no longer shown. The world's real total is worldBytes (getDynamicPropertyTotalByteCount).
 */

/** The inline separator: a no-break space before "∙", so a wrapped line never starts with it (it reads as a bullet). */
const SEP = `${NBSP}∙ `;
/** @param {number | undefined} n */
const num = (n) => (typeof n === "number" && Number.isFinite(n) ? String(Math.round(n * 10) / 10) : "?");
/** Whole milliseconds as a RawMessage ('1234 ms', units from the lang). @param {number | undefined} n */
export const msRaw = (n) => tr("filmcam.status.ms", typeof n === "number" && Number.isFinite(n) ? String(Math.round(n)) : "?");
/** Bytes as kilobytes with one decimal ('5.2 KB'). @param {number | undefined} bytes */
export function kbText(bytes) {
    return typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? String(Math.round(bytes / 102.4) / 10) : "?";
}
/** @param {number | undefined} bytes */
export const kbRaw = (bytes) => tr("filmcam.status.kb", kbText(bytes));
/** Bytes ('156 B'). @param {number} bytes */
export const bytesRaw = (bytes) => tr("filmcam.status.bytes", num(bytes));
/** A job kind's word. @type {Readonly<Record<string, string>>} */
export const KIND_KEYS = Object.freeze({ capture: "filmcam.status.kind.capture", develop: "filmcam.status.kind.develop" });
/** @param {string} kind */
const kindRaw = (kind) => (Object.prototype.hasOwnProperty.call(KIND_KEYS, kind) ? tr(KIND_KEYS[kind]) : { text: kind });
/** Far land in a picture (core/far_read.js FarWord): the page's word and the console's. @type {Readonly<Record<string, string>>} */
export const FAR_KEYS = Object.freeze({
    far: "filmcam.status.far.yes", missing: "filmcam.status.far.missing", near: "filmcam.status.far.near", weather: "filmcam.status.far.weather",
    place: "filmcam.status.far.place", light: "filmcam.status.far.light", error: "filmcam.status.far.error",
});
/** @type {Readonly<Record<string, string>>} */
const FAR_WORDS = Object.freeze({
    far: "far", missing: "not loaded", near: "nothing far in view", weather: "bad weather", place: "not in this place", light: "capture load is light", error: "failed",
});
/**
 * 'Photos with far land: 3 ∙ without: 1 ∙ last one: not loaded' (v0.3; '—' before the first photo) and, for a player, what a
 * photo in the direction they face would find: 'Far land this way: 108 (in blocks)', or why it would not look.
 * @param {StatusData["far"]} f
 */
export function farRaw(f) {
    const out = [tr("filmcam.status.far", num(f?.with), num(f?.without), f?.last ? tr(FAR_KEYS[f.last]) : f ? "—" : "?")];
    if (f?.ahead !== undefined) out.push(tr("filmcam.status.far_ahead", typeof f.ahead === "number" ? tr("filmcam.status.far.blocks", num(f.ahead)) : tr(FAR_KEYS[f.ahead])));
    return out;
}
/** The console's part: the counts, the last photo's numbers and the copies alive now. @param {StatusData["far"]} f */
function farText(f) {
    if (!f) return "far land ?";
    const s = f.stats;
    const numbers = s ? ` (sleeping rays ${num(s.drawn)}, unread ${num(s.lost)}, copies ${num(s.copies)}, "air" answers ${num(s.air)}, shortest reach ${num(f.reach)})` : "";
    return `photos with far land ${num(f.with)}, without ${num(f.without)}, last ${f.last ? FAR_WORDS[f.last] : "none"}${numbers}, copies now ${num(f.open)}`;
}
/**
 * 'Last photo: shot 1210 ms, development 1650 ms' (v0.3; the script time of each — the one way to time a tablet): '—' for
 * one that has not happened since the start, '?' for one that could not be read.
 * @param {StatusData} d
 */
export function lastPhotoRaw(d) {
    const part = (/** @type {number | null | undefined} */ ms) => (ms === null ? "—" : msRaw(ms));
    return tr("filmcam.status.last_photo", part(d.lastShot === null ? null : d.lastShot?.shotMs), part(d.lastDevelop === null ? null : d.lastDevelop?.developMs));
}
/** The console's part, with the ticks and the film text's own share. @param {StatusData} d */
function lastPhotoText(d) {
    const s = d.lastShot, v = d.lastDevelop, ms = (/** @type {number} */ n) => num(Math.round(n));
    const shot = s ? `${ms(s.shotMs)} ms in ${num(s.shotTicks)} ticks (film text ${ms(s.filmMs)} ms)` : s === null ? "none" : "?";
    return `last photo: shot ${shot}, development ${v ? `${ms(v.developMs)} ms in ${num(v.developTicks)} ticks` : v === null ? "none" : "?"}`;
}
/** On / Off in the reader's language (the settings' own words). @param {boolean} on */
export const onOffRaw = (on) => tr(on ? "filmcam.settings.on" : "filmcam.settings.off");
/** Frames are being exposed now (a readable count above zero): only then is a capture's time per tick a live number. @param {StatusData} d */
const exposingNow = (d) => typeof d.exposing === "number" && d.exposing > 0;
/**
 * 'Frames being exposed: 2 ∙ capture time per tick: 20 ms'; with none in the queue 'Frames being exposed: 0' alone
 * (no live number then: see StatusData).
 * @param {StatusData} d
 */
export function exposingRaw(d) {
    const frames = tr("filmcam.status.exposing", num(d.exposing));
    return exposingNow(d) ? cat(frames, SEP, tr("filmcam.status.capture_ms", msRaw(d.captureMs))) : frames;
}
/**
 * The film store's byte budget: '812.4/4996.9 KB' — used of allowed, like the page's 'frames 3/192' — and, while some
 * frames are still counted by estimate, ' ∙ frames sized by estimate: N'.
 * @param {StatusData["store"]} s
 */
export function storeDataRaw(s) {
    const used = tr("filmcam.status.kb", `${kbText(s?.budgetBytes)}/${kbText(s?.bytesMax)}`);
    return s && typeof s.estimated === "number" && s.estimated > 0 ? cat(used, SEP, tr("filmcam.status.store_est", String(s.estimated))) : used;
}

/** Average and longest ms of one job kind. @param {KindStats | undefined} s */
function kindNumbers(s) {
    if (!s || !(s.jobs > 0)) return { jobs: s ? s.jobs : 0, avg: 0, max: s ? s.maxMs : 0 };
    return { jobs: s.jobs, avg: s.ms / s.jobs, max: s.maxMs };
}

/**
 * The status page body, line by line (spec §11: version, raised players, queue and the active job's age, average/max
 * capture ms, rays per tick, particles per second, frames/FRAME_MAX, the film store, the world's property bytes, the
 * settings; plus the debug log, failures since the start and areas not ready, for the beta). v0.2: the frames still
 * being exposed — while there are any, with a capture's time per tick — and the film store's byte budget
 * (used/allowed) instead of v0.1's 'about … KB' estimate.
 * @param {StatusData} d
 * @returns {any[]} RawMessages (scripts/text.js lines() joins them)
 */
export function statusLines(d) {
    /** @type {any[]} */
    const out = [tr("filmcam.status.version", d.version), tr("filmcam.status.uptime", durationRaw(d.uptime))];
    out.push(tr("filmcam.status.raised", d.vf ? num(d.vf.raised) : "?"));
    if (d.vf && d.vf.names.length) out.push(tr("filmcam.status.raised_by", d.vf.names.join(", ")));
    const q = d.queue;
    out.push(tr("filmcam.status.queue", q ? num(q.size) : "?", q ? num(q.waiting) : "?", q ? num(q.parked) : "?"));
    if (q && q.active) {
        out.push(tr("filmcam.status.active", kindRaw(q.active.kind), d.activeName ?? q.active.playerId, durationRaw(q.active.age)));
    } else out.push(tr("filmcam.status.active_none"));
    if (q && q.aside) out.push(tr("filmcam.status.aside", kindRaw(q.aside.kind), d.asideName ?? q.aside.playerId, durationRaw(q.aside.waited)));
    out.push(exposingRaw(d));
    const cap = kindNumbers(q?.stats?.capture), dev = kindNumbers(q?.stats?.develop);
    out.push(tr("filmcam.status.captures", num(cap.jobs), msRaw(cap.avg), msRaw(cap.max)));
    out.push(...farRaw(d.far));
    out.push(tr("filmcam.status.developments", num(dev.jobs), msRaw(dev.avg), msRaw(dev.max)));
    out.push(lastPhotoRaw(d));
    out.push(tr("filmcam.status.rays", num(q?.lastTickRays), msRaw(q?.lastTickMs)));
    out.push(tr("filmcam.status.particles", d.vf ? num(d.vf.particlesPerSecond) : "?"));
    const f = d.frames;
    out.push(tr("filmcam.status.frames", f ? num(f.frames) : "?", f ? num(f.max) : "?", kbRaw(f?.bytes)));
    const s = d.store;
    out.push(tr("filmcam.status.store", s ? num(s.frames) : "?", s ? num(s.max) : "?", s ? num(s.rolls) : "?"));
    out.push(tr("filmcam.status.store_old", durationRaw(d.unseenAge), s ? num(s.unseen) : "?", storeDataRaw(s)));
    out.push(tr("filmcam.status.world", kbRaw(d.worldBytes)));
    for (const o of listedOptions(d.features)) out.push(cat(BULLET, optionLine(o, d.settings[o.id])));
    out.push(tr("filmcam.status.debug", onOffRaw(d.debug)));
    out.push(tr("filmcam.status.failures", num(d.failures)));
    if (d.stubs.length) out.push(tr("filmcam.status.not_ready", d.stubs.join(", ")));
    return out;
}

/**
 * The status as one plain English line (the server console).
 * @param {StatusData} d
 */
export function statusLine(d) {
    const q = d.queue;
    const cap = kindNumbers(q?.stats?.capture), dev = kindNumbers(q?.stats?.develop);
    const active = q && q.active ? `${q.active.kind} of ${d.activeName ?? q.active.playerId} for ${durationText(q.active.age)}` : "none";
    const aside = q && q.aside ? `, ${q.aside.kind} of ${d.asideName ?? q.aside.playerId} set aside for captures for ${durationText(q.aside.waited)}` : "";
    const parts = [
        `Film Camera v${d.version}`,
        `running ${durationText(d.uptime)}`,
        `raised ${d.vf ? num(d.vf.raised) : "?"}${d.vf && d.vf.names.length ? ` (${d.vf.names.join(", ")})` : ""}`,
        `queue ${q ? num(q.size) : "?"} (waiting ${q ? num(q.waiting) : "?"}, parked ${q ? num(q.parked) : "?"}), active ${active}${aside}`,
        `frames being exposed ${num(d.exposing)}${exposingNow(d) ? ` at ${num(d.captureMs)} ms per tick` : ""}`,
        `captures ${num(cap.jobs)} avg ${num(Math.round(cap.avg))} ms max ${num(Math.round(cap.max))} ms`,
        farText(d.far),
        `developments ${num(dev.jobs)} avg ${num(Math.round(dev.avg))} ms max ${num(Math.round(dev.max))} ms`,
        lastPhotoText(d),
        `last tick ${num(q?.lastTickRays)} rays ${num(q?.lastTickMs)} ms`,
        `particles/s ${d.vf ? num(d.vf.particlesPerSecond) : "?"}`,
        `photo frames ${d.frames ? `${num(d.frames.frames)}/${num(d.frames.max)}` : "?"} (${kbText(d.frames?.bytes)} KB)`,
        `store frames ${d.store ? `${num(d.store.frames)}/${num(d.store.max)}` : "?"}, rolls ${d.store ? num(d.store.rolls) : "?"}, unseen ${durationText(d.unseenAge)} ${d.store ? num(d.store.unseen) : "?"}, data ${kbText(d.store?.budgetBytes)}/${kbText(d.store?.bytesMax)} KB${d.store && typeof d.store.estimated === "number" && d.store.estimated > 0 ? ` (frames sized by estimate: ${d.store.estimated})` : ""}`,
        `world data ${kbText(d.worldBytes)} KB`,
        settingsLine(d.settings, d.features),
        `debug ${d.debug ? "on" : "off"}`,
        `failures ${num(d.failures)}`,
    ];
    if (d.stubs.length) parts.push(`not ready: ${d.stubs.join(", ")}`);
    return parts.join("; ");
}

/** "captionCoords=off captureLoad=normal" (core settingsText). @param {Record<string, any>} values @param {Readonly<Features>} features */
function settingsLine(values, features) {
    return listedOptions(features).map((o) => `${o.id}=${valueWord(o, values[o.id])}`).join(" ");
}

// ── /filmcam:inspect ───────────────────────────────────────────────────────────

/**
 * What /filmcam:inspect read from the held item (cmd_run.js reads, this formats).
 * @typedef {{
 *   typeId: string, nameKey?: string, amount: number,
 *   props: { id: string, bytes: number, v?: number }[],
 *   kind: "camera" | "exposed" | "snapshot" | "other",
 *   cam?: import("../core/item_data.js").CamData | null,
 *   film?: import("../core/item_data.js").FilmData | null,
 *   snap?: { ok: boolean, p?: string, roll?: string, fr?: number, devBy?: string, day?: number, w?: number, h?: number, format?: string | null } | null,
 *   roll?: { roll: string, known: boolean, stored: number, kept?: number[], dev?: number[], exposing?: number[], blank: number[], formats?: (string | null)[],
 *     seenAge: number | null, holder: string, offline?: boolean },
 * } | null} InspectData
 *   null = an empty hand; props: every dynamic property with its UTF-8 bytes and its schema version (a JSON "v");
 *   cam / film / snap null = present but unreadable; roll.holder: the holder's name ("" = nobody, or an offline
 *   holder whose name is unknown — never a player id); roll.offline: the holder is not online.
 *   roll, frame by frame (v0.2; indices): kept — the item's frames with a record in the film store; dev — developed
 *   while the film was in the camera (the item's own marks: CamFilm.dev / FilmData.dev); exposing — no record yet, a
 *   capture job of the roll names the frame (the instant shutter's frame finishing in the background); blank — no
 *   record and no job: lost (a failed or unfinished capture, pruned, or developed from a copy). A camera's four lists
 *   cover its frames 0 … n − 1; an Exposed Film's cover fr and dev — a frame that left fr at the table (developed
 *   there, or dropped as blank) is in none. roll.stored counts every record of the roll (a copy's frames too).
 *   snap.format (v0.3): "P1", "P2", "P3", or null for one this version does not know; w and h are the picture's own (a
 *   P3's is larger than the header's, the size it was shot at). roll.formats: the kept frames' ("W1", "R1", "F1", null).
 */

/**
 * The roll's holder for the 'Last seen' line: an online player's name, an offline holder as '%s (offline)' in the
 * reader's language ('—' without a stored name; review R9: the English word and the raw id were in a translated
 * page), or 'nobody'.
 * @param {{ holder: string, offline?: boolean }} r
 */
function holderRaw(r) {
    if (r.offline === true) return tr("filmcam.cmd.inspect.offline", r.holder || "—");
    return r.holder ? r.holder : tr("filmcam.cmd.inspect.nobody");
}

/** 'F1 ×4, R1 ×1' — how many of each, in the order met; "?" for one this version does not know. @param {(string | null)[]} formats */
function formatList(formats) {
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const f of formats) counts.set(f ?? "?", (counts.get(f ?? "?") ?? 0) + 1);
    return [...counts].map(([f, n]) => `${f}${NBSP}×${n}`).join(", ");
}

/** Frame indices as people count them (1-based), or "—". @param {number[]} ix */
const indexList = (ix) => (ix.length ? ix.map((i) => String(i + 1)).join(", ") : "—");

/**
 * The inspection page's lines: the item, each property's bytes ('Data: <id> v<N> — <bytes>'), its data, and for a
 * camera's or exposed film's roll: frames stored, then each frame by its NUMBER — stored, developed, being exposed, lost
 * ('Stored frame numbers: 4': a list, never a count; v0.2: a developed frame or one still finishing after the instant
 * shutter read as 'blank' before) — last seen, the holder (spec §11).
 * @param {InspectData} d
 * @returns {any[]}
 */
export function inspectLines(d) {
    if (!d) return [tr("filmcam.cmd.inspect.none")];
    /** @type {any[]} */
    const out = [tr("filmcam.cmd.inspect.item", d.nameKey ? { translate: d.nameKey } : d.typeId, d.amount > 1 ? `${d.typeId}${NBSP}×${d.amount}` : d.typeId)];
    // 'Data: filmcam:cam v1 — 155 B' (a bare '∙ filmcam:cam v1: 155 B' under the item line read as its wrapped end)
    for (const p of d.props) out.push(tr("filmcam.cmd.inspect.data", p.v === undefined ? p.id : `${p.id} v${p.v}`, bytesRaw(p.bytes)));
    if (!d.props.length && d.kind !== "camera") {
        out.push(tr("filmcam.cmd.inspect.nodata")); // a fresh camera reads as the defaults; anything else has nothing
        return out;
    }
    if (d.kind === "other") return out; // not ours: the properties are listed, not interpreted
    if (d.kind === "camera") {
        if (d.cam === null) out.push(tr("filmcam.cmd.inspect.damaged"));
        else if (d.cam) {
            out.push(tr("filmcam.cmd.inspect.camera", d.cam.id || "—", modeName(d.cam.mode), zoomText(d.cam.zoom)));
            out.push(d.cam.film ? tr("filmcam.cmd.inspect.film", String(d.cam.film.n), String(d.cam.film.cap), d.cam.film.by || "—") : tr("filmcam.cmd.inspect.nofilm"));
        }
    } else if (d.kind === "exposed") {
        if (!d.film) out.push(tr("filmcam.cmd.inspect.damaged"));
        else out.push(tr("filmcam.cmd.inspect.exposed", String(d.film.fr.length), String(d.film.shot), d.film.by || "—"));
    } else if (d.kind === "snapshot") {
        const s = d.snap;
        if (!s || !s.ok) out.push(tr("filmcam.cmd.inspect.damaged"));
        if (s && s.p !== undefined) {
            out.push(tr("filmcam.cmd.inspect.snapshot", processName(s.p) ?? s.p, s.roll ?? "—", s.fr === undefined ? "—" : String(s.fr + 1)));
            out.push(tr("filmcam.cmd.inspect.developed", s.devBy || "—", s.day === undefined ? "—" : String(s.day)));
            if (s.ok) out.push(tr("filmcam.cmd.inspect.picture", num(s.w), num(s.h), s.format ?? "?", tr("filmcam.cmd.inspect.readable")));
        }
    }
    const r = d.roll;
    if (r) {
        out.push(tr("filmcam.cmd.inspect.roll", r.roll, String(r.stored)));
        if (!r.known) out.push(tr("filmcam.cmd.inspect.not_stored"));
        out.push(tr("filmcam.cmd.inspect.kept", indexList(r.kept ?? [])));
        out.push(tr("filmcam.cmd.inspect.dev", indexList(r.dev ?? [])));
        out.push(tr("filmcam.cmd.inspect.exposing", indexList(r.exposing ?? [])));
        out.push(tr("filmcam.cmd.inspect.blank", indexList(r.blank)));
        if (r.formats?.length) out.push(tr("filmcam.cmd.inspect.formats", formatList(r.formats)));
        if (r.known) out.push(tr("filmcam.cmd.inspect.seen", durationRaw(r.seenAge ?? 0), holderRaw(r)));
    }
    return out;
}

// ── /filmcam:frames ────────────────────────────────────────────────────────────

/**
 * @typedef {{ n: number, key: string, dim: string, x: number, y: number, z: number, by: string, byId: string, bytes: number, unreadable?: true }} FrameEntry
 *   core/frames.js frameList() entries; unreadable: a record this version cannot read (frameList's `unreadable` option:
 *   listed after the others, in no cap) — "n" on such a line deletes the record
 */

/**
 * The list as the operator's page (n, dimension, x y z, hanger, size), then the records this version cannot read
 * (n, dimension, x y z, 'can't be read', size) with what "n" does to them.
 * @param {FrameEntry[]} list @param {number} max
 */
export function framesLines(list, max) {
    const full = list.filter((e) => !e.unreadable), odd = list.filter((e) => e.unreadable);
    /** @type {any[]} */
    const out = [tr("filmcam.cmd.frames.head", String(full.length), String(max))];
    if (!full.length) out.push(tr("filmcam.cmd.frames.none"));
    for (const e of full) out.push(tr("filmcam.cmd.frames.line", String(e.n), dimensionName(e.dim), `${e.x} ${e.y} ${e.z}`, e.by || "—", kbRaw(e.bytes)));
    if (full.length) out.push(tr("filmcam.cmd.frames.hint"));
    for (const e of odd) out.push(tr("filmcam.cmd.frames.unreadable", String(e.n), dimensionName(e.dim), `${e.x} ${e.y} ${e.z}`, kbRaw(e.bytes)));
    if (odd.length) out.push(tr("filmcam.cmd.frames.hint_unreadable"));
    return out;
}

/** At most this many frames in one console answer (the page lists them all). */
export const CONSOLE_LIST_MAX = 40;
/** The list in plain English for the console. @param {FrameEntry[]} list @param {number} max */
export function framesLine(list, max) {
    const full = list.filter((e) => !e.unreadable), odd = list.filter((e) => e.unreadable);
    const where = (/** @type {FrameEntry} */ e) => `${e.n} ${e.dim.replace(/^minecraft:/, "")} ${e.x} ${e.y} ${e.z}`;
    let out = `photo frames with a snapshot ${full.length}/${max}`;
    if (full.length) {
        const shown = full.slice(0, CONSOLE_LIST_MAX).map((e) => `${where(e)} ${e.by || "-"} ${kbText(e.bytes)} KB`);
        const more = full.length > CONSOLE_LIST_MAX ? `; and ${full.length - CONSOLE_LIST_MAX} more` : "";
        out += `: ${shown.join("; ")}${more}`;
    }
    if (odd.length) out += `; records this version can't read ${odd.length}: ${odd.slice(0, CONSOLE_LIST_MAX).map((e) => `${where(e)} ${kbText(e.bytes)} KB`).join("; ")}`;
    return out;
}

// ── /filmcam:prune ─────────────────────────────────────────────────────────────

/**
 * @typedef {import("../core/film_store.js").PruneEntry} PruneEntry
 * @typedef {{ ok: true, dryRun: boolean, minAge: number, rolls: PruneEntry[], frames: number }} PruneOk
 */

/** One roll: id ∙ photographer ∙ frames ∙ unseen for ∙ held by X (offline). @param {PruneEntry} r */
function pruneEntry(r) {
    const line = tr("filmcam.cmd.prune.entry", r.roll, r.by || "—", String(r.frames), durationRaw(r.unseenTicks));
    return r.hold ? cat(line, SEP, tr("filmcam.cmd.prune.held", r.holdName || r.hold)) : line;
}

/**
 * An age in ticks as the hours /filmcam:prune takes ('4', '2.5'), rounded UP to 1/100 h: typed back, the command never
 * reaches a roll younger than the page listed (a smaller number deletes more). "?" for a broken reading.
 * @param {number} ticks
 */
export function hoursText(ticks) {
    if (typeof ticks !== "number" || !Number.isFinite(ticks) || ticks < 0) return "?";
    return String(Math.ceil((ticks / (3600 * TICKS_PER_SECOND)) * 100 - 1e-6) / 100);
}

/**
 * The dry run's page: how many rolls / frames are that old, each roll, how to delete exactly them — 'Delete them:
 * /filmcam:prune 4' with the page's own age (review R7: '<hours>' invited a smaller number, which deletes more).
 * @param {PruneOk} r
 */
export function pruneLines(r) {
    /** @type {any[]} */
    const out = [tr("filmcam.cmd.prune.dry", durationRaw(r.minAge), String(r.rolls.length), String(r.frames))];
    for (const e of r.rolls) out.push(cat(BULLET, pruneEntry(e)));
    if (r.rolls.length) out.push(tr("filmcam.cmd.prune.how", hoursText(r.minAge)));
    return out;
}

/** The prune in plain English (console, logs). @param {PruneOk} r */
export function pruneLine(r) {
    const list = r.rolls.slice(0, CONSOLE_LIST_MAX).map((e) => `${e.roll} ${e.by || "-"} ${e.frames} frames unseen ${durationText(e.unseenTicks)}${e.hold ? ` held by ${e.holdName || e.hold} (offline)` : ""}`);
    const head = r.dryRun
        ? `dry run: rolls unseen for ${durationText(r.minAge)} or more: ${r.rolls.length}, frames ${r.frames}`
        : `Pruned rolls: ${r.rolls.length}, frames: ${r.frames}`;
    return list.length ? `${head}: ${list.join("; ")}${r.rolls.length > CONSOLE_LIST_MAX ? "; …" : ""}` : head;
}

/** Hours as ticks (the smallest prune age as a duration: 'The age must be at least 15 min'). @param {number} hours */
export const hoursTicks = (hours) => Math.round(hours * 3600 * TICKS_PER_SECOND);
