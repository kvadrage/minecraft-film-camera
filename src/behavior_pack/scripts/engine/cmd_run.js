// Film Camera — engine/cmd_run.js: area E, what every /filmcam: command does (spec §11 Commands; F30). No
// @minecraft/server import: scripts/commands.js registers the commands and turns each origin into a CmdSource, these
// handlers run inside the command callback (tests/unit/engine_book_cmd.test.mjs drives them with a fake ctx).
//
// Rules (CLAUDE.md verified facts):
//  * Callbacks run in restricted (read-only) mode: they only READ (memory, the stores' indexes, ENGINE status
//    functions) and answer; every write, form and chat line goes through ctx.run (normal mode, end of the tick).
//  * Script-run commands bypass the engine's own rights check: every GameDirectors handler checks isAdmin itself for
//    every source that is not trusted (engine/cmd_origin.js: the console, command blocks, non-player entities and NPC
//    buttons are trusted; a player never; an unknown source type without a player is refused), and the deferred write
//    checks it AGAIN (rights can change in between). /filmcam:fix is an Any command (F30: Members may use it).
//  * Player parameters are names (or @s): F30 — @a/@p are refused by the engine even for Operators with cheats off, an
//    unknown name arrives as an empty array → 'No such player'; with cheats on a selector matching several players is
//    refused here ('Name one player'), so a command behaves the same in every world.
//  * Enum values are NOT enforced by the engine (F30): every word is lower-cased and validated here, with the same
//    validator as the handbook (core/settings.js) → 'Unknown word: %s'.
//  * Players get translated chat or a form (lang keys); the console gets one plain English line (the result message).
//    An answer that needs a write (release, book, prune) predicts the outcome for the console from a read, or says
//    where the result goes (the log), because the result message is returned before the deferred write runs. A
//    player's answer in chat is `told`: the command then reports Success with no message (engine/cmd_origin.js — a
//    Failure without a message prints an empty red line on real clients).
//  * Deviation from spec §13 (for the owner): cmd.no_player / cmd.bad_word / cmd.pruned reach a PLAYER as chat lines,
//    not as a one-button form — a form shown right after a slash command waits until the chat closes (touch: always,
//    the UserBusy retry), so on the iPad and the PS5 a chat line is the quicker answer; pages with real content
//    (status, inspect, the frame list, the prune dry run) are forms. The console gets the English lines as specified.
//  * /filmcam:frames n means number n of the LIST THIS OPERATOR WAS SHOWN (the keys and what each line showed are kept
//    in the session bag ctx.session(p).e.frameList): a frame emptied or changed since then is refused, never a
//    neighbour that moved up into its number (spec §0, §11: a stale answer does nothing).
//  * /filmcam:frames also lists the Photo Frame records this version CANNOT READ (a later version's after a return to
//    this one; core/frames.js: play never changes them) after the readable ones, marked as such: for those "n" deletes
//    the record — the one deliberate way to clear one (D: ENGINE.frames.adminTake answers "cleared").

import { ENGINE, planStatus } from "./registry.js";
import { storeStatus, rollStatus, readFrame, ORPHAN_AGE, PRUNE_MIN_HOURS } from "../core/film_store.js";
import { frameStatus, frameList, FRAME_MAX } from "../core/frames.js";
import { matchSetting, matchValue, valueKey, valueWord, settingsText } from "../core/settings.js";
import { parseCam, parseFilmData, camUndeveloped, devList, CAM_DP, FILM_DP, SNAP_DP, PIC_DP, ITEM_CAMERA, ITEM_EXPOSED } from "../core/item_data.js";
import { decodeSnapshot, frameFormat, p3Size, pictureFormat, utf8Bytes } from "../core/codec.js";
import { openPictureSteps } from "../core/photo/picture_text.js";
import { CAPTURE_RAY_MS_LIGHT } from "../core/queue.js";
import { tr, lines, durationRaw } from "../text.js";
import { createSettingsWriter } from "./settings_engine.js";
import { statusLines, statusLine, inspectLines, framesLines, framesLine, pruneLines, pruneLine, hoursTicks } from "./cmd_text.js";

/** A P3 picture opened at once (tens of ms: for one operator's page, never a viewer's), or null. @param {string} pic */
function opened(pic) {
    const job = openPictureSteps(pic);
    for (;;) {
        const r = job.next();
        if (r.done) return r.value;
    }
}

/**
 * The answer to ENGINE.frames.adminTake's FrameResult (area D; core/frames.js commitFrame "take" with admin), mapped
 * outcome by outcome — never D's message keys passed through blindly:
 *   ok → 'Snapshot taken from Photo Frame %s'; "rights" (D re-checks isAdmin: e.g. an NPC button a Member clicked) →
 *   'Only operators can do this.'; "inv_full" → 'Make room in your inventory' (in chat with the refusal click, as the
 *   pre-check: every answer of the command is a chat line, review R6);
 *   ok "cleared" (a record this version could not read, deleted at the operator's word) → 'Deleted the record of Photo
 *   Frame %s that could not be read'; "unreadable" / "readable" (the record is not what the list said any more) →
 *   'Photo Frame %s changed since the list: list them again';
 *   "gone" / "empty" / "stale" / anything else → 'That Photo Frame holds no snapshot now'.
 * @param {{ ok?: boolean, outcome?: string } | undefined} r
 * @returns {{ kind: "taken" | "cleared" | "changed" | "rights" | "inv_full" | "empty", key: string }}
 */
export function framesTakeAnswer(r) {
    const o = r && typeof r.outcome === "string" ? r.outcome : "";
    if (r && r.ok === true) return o === "cleared" ? { kind: "cleared", key: "filmcam.cmd.frames.cleared" } : { kind: "taken", key: "filmcam.cmd.frames.taken" };
    if (o === "rights") return { kind: "rights", key: "filmcam.cmd.no_access" };
    if (o === "inv_full") return { kind: "inv_full", key: "filmcam.msg.inv.full" };
    if (o === "unreadable" || o === "readable") return { kind: "changed", key: "filmcam.cmd.frames.changed" };
    return { kind: "empty", key: "filmcam.cmd.frames.empty" };
}

/** Command enum names (registered in scripts/commands.js; an Enum parameter's name is its enum's name). */
export const SETTING_ENUM = "filmcam:setting";
export const VALUE_ENUM = "filmcam:value";
export const ONOFF_ENUM = "filmcam:onoff";
/** /filmcam:fix at most once per this many ticks per player (spec §11). */
export const FIX_GAP = 20;
/** The pages' one button: the game's own [OK] (vanilla gui.ok: "OK", RU «ОК»). */
export const OK_KEY = "gui.ok";
/** The refusal click of 'Make room in your inventory' (spec §13 inv.full: random.click at pitch 0.6). */
const INV_FULL_SOUND = Object.freeze({ sound: "random.click", pitch: 0.6 });
/** The answers of /filmcam:fix per ENGINE.viewfinder.fix result (registry.js FixResult). */
export const FIX_KEYS = Object.freeze({
    session: "filmcam.cmd.fix.session",
    marker: "filmcam.cmd.fix.marker",
    title: "filmcam.cmd.fix.title",
});
const SNAPSHOT_TYPES = new Set(["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"]);

/**
 * Who ran a command (scripts/commands.js builds it with engine/cmd_origin.js sourceOf) and the handler's answer.
 * @typedef {import("./cmd_origin.js").CmdSource} CmdSource
 * @typedef {import("./cmd_origin.js").CmdResult} CmdResult
 *   message: the console's English line (players: undefined); told: the player got the answer in chat
 * @typedef {{ key: string, by: string, byId: string, bytes: number, unreadable: boolean }} ShownFrame one line of the
 *   frame list as shown (unreadable: a record this version cannot read — "n" deletes it)
 */
/**
 * @typedef {{ give(player: any, by?: string): "given" | "pending" }} HandbookApi
 * @typedef {{
 *   show: (form: any, player: any, log?: (m: string) => void) => Promise<any>,
 *   actionForm: (title: any, body: any, buttons: { text: any, icon?: string }[]) => any,
 * }} CmdUi
 */

/**
 * @param {any} ctx the real ctx (engine/ctx.js) or a fake with the members used here
 * @param {{ ui: CmdUi, handbook: HandbookApi, writer?: ReturnType<typeof createSettingsWriter> }} deps
 */
export function createCommands(ctx, deps) {
    const writer = deps.writer ?? createSettingsWriter(ctx);
    const log = (/** @type {string} */ m) => ctx.log(m);
    /** @param {string} [message] @returns {CmdResult} */
    const ok = (message) => ({ ok: true, message });
    /** @param {string} [message] @returns {CmdResult} */
    const fail = (message) => ({ ok: false, message });

    /**
     * Defer a step to normal mode (end of this tick); its failures are ctx.errors.
     * @param {string} tag @param {() => void} fn
     */
    const later = (tag, fn) => ctx.run(fn, `E ${tag}`);
    /**
     * An answer: a player gets a chat line (deferred), the console the English text.
     * @param {CmdSource} src @param {boolean} success @param {string} key @param {any[]} args @param {string} english
     * @returns {CmdResult}
     */
    function answer(src, success, key, args, english) {
        const p = src.player;
        if (p) {
            later("answer", () => {
                if (ctx.valid(p)) ctx.chat(p, key, args);
            });
            return { ok: success, told: true };
        }
        return { ok: success, message: english };
    }
    /** @param {CmdSource} src @param {unknown} word */
    const badWord = (src, word) => answer(src, false, "filmcam.msg.cmd.bad_word", [String(word ?? "")], `Unknown word: ${String(word ?? "")}`);
    /** @param {CmdSource} src */
    const playerOnly = (src, what) => fail(`Run it as a player: ${what}`);

    /**
     * May this source run it now (rights re-read every time)? Trusted sources (cmd_origin.js) yes; a player only as an
     * operator; anything else (an unknown source type without a player) no.
     * @param {CmdSource} src
     */
    const mayRun = (src) => src.trusted === true || (!!src.player && ctx.valid(src.player) && ctx.isAdmin(src.player) === true);
    /**
     * A GameDirectors command's own guard (script-run commands bypass the engine's): undefined = go on; else the
     * refusal to return — a player is told in chat ('still starting' / 'Only operators can do this.'), the console
     * (or another source without a player) gets the reason in English.
     * @param {CmdSource} src
     * @returns {CmdResult | undefined}
     */
    function guard(src) {
        const p = src.player;
        if (!ctx.ready) {
            if (!p) return fail("Film Camera is still starting: try again in a moment");
            later("not ready", () => ctx.valid(p) && ctx.chat(p, "filmcam.cmd.not_ready"));
            return { ok: false, told: true };
        }
        if (mayRun(src)) return undefined;
        if (!p) return fail("Only operators can run this command");
        later("refusal", () => ctx.valid(p) && ctx.chat(p, "filmcam.cmd.no_access"));
        return { ok: false, told: true };
    }
    /** Rights again, right before a deferred write. @param {CmdSource} src */
    const stillAllowed = (src) => mayRun(src);
    /** The settings writer's player: undefined for a trusted source (no rights check). @param {CmdSource} src */
    const writerPlayer = (src) => (src.trusted ? undefined : src.player);

    /**
     * A player parameter as a list of live players (F30: an unknown name → []).
     * @param {unknown} targets
     * @returns {any[]}
     */
    function toPlayers(targets) {
        const list = targets === undefined || targets === null ? [] : Array.isArray(targets) ? targets : [targets];
        return list.filter((p) => {
            try {
                return p && p.typeId === "minecraft:player" && ctx.valid(p);
            } catch {
                return false;
            }
        });
    }
    /** One target, or a refusal. @param {CmdSource} src @param {unknown} targets */
    function oneTarget(src, targets) {
        const list = toPlayers(targets);
        if (!list.length) return { refusal: answer(src, false, "filmcam.msg.cmd.no_player", [], "No such player") };
        if (list.length > 1) return { refusal: answer(src, false, "filmcam.cmd.one_player", [], "Name one player") };
        return { target: list[0] };
    }

    /**
     * A reading that must never break a status page: its value, or undefined (logged once as a failure).
     * @template T @param {string} what @param {() => T} fn @returns {T | undefined}
     */
    function read(what, fn) {
        try {
            return fn();
        } catch (e) {
            ctx.error(`E status ${what}`, e);
            return undefined;
        }
    }
    /**
     * The film store's numbers (core storeStatus: the frame caps and, v0.2, the byte budget) plus how many stored frames
     * the budget still counts by estimate (a frame's exact bytes are known from its commit in this session or from a
     * measurement; after a world load the others count FRAME_BYTES_EST or PART_BYTES_EST per part — RollEntry.bytes).
     * @param {number} now
     */
    function storeData(now) {
        const st = storeStatus(ctx.store, now);
        let estimated = 0;
        for (const e of ctx.store.rolls.values()) for (const i of e.frames) if (!e.bytes?.has(i)) estimated++;
        return { ...st, estimated };
    }
    /**
     * Everything the status shows, read now (reads only: safe inside the callback; with a `player`, only in the deferred page:
     * the far land in their direction is looked for with rays).
     * @param {any} [player]
     */
    function statusData(player) {
        const now = ctx.now();
        const queue = read("queue", () => ctx.queue.status());
        const active = queue?.active;
        const aside = queue?.aside; // a development set aside for captures (the queue runs captures first)
        const settings = ctx.settings.get();
        return {
            version: ctx.version,
            uptime: Math.max(0, now - ctx.readyTick),
            vf: read("viewfinder", () => ENGINE.viewfinder.status()),
            queue,
            activeName: active ? read("player", () => ctx.playerById(active.playerId)?.name) : undefined,
            asideName: aside ? read("player", () => ctx.playerById(aside.playerId)?.name) : undefined,
            // v0.2, the instant shutter: the frames still being exposed (capture jobs in the queue) and the time per tick
            // a capture job that starts now gets — the pacer's 20 / 10 / 5 ms, or 5 with the world setting captureLoad
            // light (queue.captureRayMs says so too; the page shows it only while frames are being exposed: idle it is no
            // live number)
            exposing: read("queue jobs", () => (typeof ctx.queue?.jobs === "function" ? ctx.queue.jobs().filter((/** @type {any} */ j) => j && j.kind === "capture").length : undefined)),
            captureMs: queue ? (settings.captureLoad === "light" ? CAPTURE_RAY_MS_LIGHT : queue.captureRayMs) : undefined,
            store: read("store", () => storeData(now)),
            unseenAge: ORPHAN_AGE,
            frames: read("frames", () => frameStatus(ctx.frames)),
            far: read("far land", () => ENGINE.capture.farStatus(player)),
            // v0.3: what the last photo cost since the start (null: none yet)
            lastShot: read("last shot", () => ENGINE.capture.status().last),
            lastDevelop: read("last development", () => ENGINE.darkroom.status().last),
            worldBytes: read("world bytes", () => ctx.kv.totalBytes()),
            settings,
            features: ctx.settings.features,
            debug: ctx.debug === true,
            failures: ctx.health.errorCount,
            stubs: planStatus().filter((p) => !p.implemented).map((p) => p.path),
        };
    }
    /**
     * Show a page of lines with [OK] (deferred; rights re-checked first).
     * @param {CmdSource} src @param {any} title @param {() => any[]} body built at show time
     */
    function page(src, title, body) {
        const p = src.player;
        later("page", () => {
            if (!stillAllowed(src) || !p || !ctx.valid(p)) return;
            deps.ui.show(deps.ui.actionForm(title, lines(...body()), [{ text: tr(OK_KEY) }]), p, log).catch((e) => ctx.error("E page", e));
        });
    }

    /**
     * The frame indices of a roll that are still being exposed: what its capture jobs in THE work queue reserved at
     * the shutter (area S: kind "capture", data.roll, data.i), until each commits or is released.
     * @param {string} roll
     * @returns {Set<number>}
     */
    function exposingOf(roll) {
        /** @type {Set<number>} */
        const out = new Set();
        const jobs = read("queue jobs", () => (typeof ctx.queue?.jobs === "function" ? ctx.queue.jobs() : []));
        for (const j of jobs ?? []) if (j && j.kind === "capture" && j.data && j.data.roll === roll && Number.isInteger(j.data.i)) out.add(j.data.i);
        return out;
    }

    /**
     * /filmcam:inspect: what the held item carries (reads only).
     * @param {any} player
     * @returns {import("./cmd_text.js").InspectData}
     */
    function inspectData(player) {
        const slot = ctx.items.mainhand(player);
        const typeId = ctx.items.typeOf(slot);
        if (!slot || !typeId) return null;
        /** @type {{ id: string, bytes: number, v?: number }[]} */
        const props = [];
        for (const id of read("props", () => slot.getDynamicPropertyIds()) ?? []) {
            const v = ctx.items.readDP(slot, id);
            /** @type {{ id: string, bytes: number, v?: number }} */
            const prop = { id, bytes: typeof v === "string" ? utf8Bytes(v) : 8 };
            if (typeof v === "string" && v.startsWith("{")) {
                try {
                    const o = JSON.parse(v);
                    if (o && typeof o === "object" && Number.isInteger(o.v)) prop.v = o.v; // the schema version
                } catch { /* not JSON: shown without a version */ }
            }
            props.push(prop);
        }
        props.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const nameKey = read("item", () => slot.getItem()?.localizationKey);
        let amount = 1;
        try {
            amount = slot.amount;
        } catch { /* unreadable */ }
        /** @type {NonNullable<import("./cmd_text.js").InspectData>} */
        const d = { typeId, nameKey, amount, props, kind: "other" };
        const now = ctx.now();
        /**
         * The item's roll, frame by frame (v0.2): `listed` — the shot frames the item still answers for — are stored (a
         * record in the film store), being exposed (no record yet, and a capture job of the roll names the index:
         * engine/capture_area.js data.roll / data.i, the frame reserved at the shutter until its commit) or lost (no
         * record and no job: a frame whose capture failed or never finished, or one pruned or developed from a copy —
         * the viewers' blank frame); `dev` — the frames it marks as developed — are named apart, never as blank.
         * @param {string} roll @param {number[]} listed @param {number[]} dev
         */
        const rollOf = (roll, listed, dev) => {
            const r = read("roll", () => rollStatus(ctx.store, roll, listed, now));
            if (!r) return undefined;
            const online = r.hold ? ctx.playerById(r.hold) : undefined;
            // the holder's name only — an offline holder's stored name ("" unknown), never the raw player id (review R9)
            const holder = r.hold ? (online ? String(online.name) : r.holdName) : "";
            const noRecord = new Set(r.blank);
            const jobs = exposingOf(roll);
            const kept = listed.filter((i) => !noRecord.has(i));
            return {
                roll, known: r.known, stored: r.stored, kept, dev, formats: kept.map((i) => read("frame", () => frameFormat(readFrame(ctx.store, roll, i))) ?? null),
                exposing: r.blank.filter((i) => jobs.has(i)), blank: r.blank.filter((i) => !jobs.has(i)),
                seenAge: r.seenAge, holder, offline: !!r.hold && !online,
            };
        };
        if (typeId === ITEM_CAMERA) {
            d.kind = "camera";
            d.cam = parseCam(ctx.items.readDP(slot, CAM_DP));
            const f = d.cam?.film;
            // a camera's film: frames 0 … n − 1, without those developed in the camera (CamFilm.dev, the darkroom's marks)
            if (f) d.roll = rollOf(f.roll, camUndeveloped(f), devList(f.dev, f.cap).filter((i) => i < f.n));
        } else if (typeId === ITEM_EXPOSED) {
            d.kind = "exposed";
            const film = (d.film = parseFilmData(ctx.items.readDP(slot, FILM_DP)));
            // an Exposed Film lists what is left to develop (fr) and carries the camera's marks (FilmData.dev: developed
            // before the rewind). A shot frame in neither left the film at the table — developed there, or dropped as
            // blank by a commit (core/darkroom.js commitTail drops both): the item can't tell which, so it is named in
            // no line ('To develop: N ∙ shot: M' counts them)
            if (film) d.roll = rollOf(film.roll, film.fr, devList(film.dev, film.cap));
        } else if (SNAPSHOT_TYPES.has(typeId)) {
            d.kind = "snapshot";
            const snapRaw = ctx.items.readDP(slot, SNAP_DP), picRaw = ctx.items.readDP(slot, PIC_DP);
            if (typeof snapRaw === "string" || typeof picRaw === "string") {
                const dec = read("snapshot", () => decodeSnapshot(snapRaw, picRaw));
                // a P3 is only looked over by the codec: opened here, so that 'readable' is true of it as of the others
                const opens = dec?.ok === true && (dec.format !== "P3" || !!read("picture", () => opened(dec.pic)));
                const size = p3Size(picRaw);
                /** @type {Record<string, any> | null} */
                let snap = null;
                try {
                    snap = typeof snapRaw === "string" ? JSON.parse(snapRaw) : null;
                } catch { /* damaged */ }
                d.snap = {
                    ok: opens,
                    p: typeof snap?.p === "string" ? snap.p : undefined,
                    roll: typeof snap?.roll === "string" ? snap.roll : undefined,
                    fr: Number.isInteger(snap?.fr) ? snap?.fr : undefined,
                    devBy: typeof snap?.dev?.by === "string" ? snap.dev.by : undefined,
                    day: typeof snap?.dev?.day === "number" ? snap.dev.day : undefined,
                    format: pictureFormat(picRaw), // null: not one this version knows
                    w: size ? size.w : snap?.h?.w, h: size ? size.h : snap?.h?.h,
                };
            }
        }
        return d;
    }

    return {
        /** /filmcam:status: a form for players, one English line for the console. @param {CmdSource} src */
        status(src) {
            const refusal = guard(src);
            if (refusal) return refusal;
            if (src.player) {
                const p = src.player;
                page(src, tr("filmcam.status.title"), () => statusLines(statusData(p)));
                return ok();
            }
            return ok(statusLine(statusData()));
        },

        /** /filmcam:release <player>: lower that player's camera (A restores). @param {CmdSource} src @param {unknown} targets */
        release(src, targets) {
            const refusal = guard(src);
            if (refusal) return refusal;
            const t = oneTarget(src, targets);
            if (!t.target) return /** @type {CmdResult} */ (t.refusal);
            const target = t.target, name = String(target.name);
            const raised = read("raised", () => ENGINE.viewfinder.isRaised(target)) === true;
            later("release", () => {
                if (!stillAllowed(src) || !ctx.valid(target)) return;
                const lowered = ENGINE.viewfinder.release(target) === true;
                if (src.player && ctx.valid(src.player)) ctx.chat(src.player, lowered ? "filmcam.cmd.release.done" : "filmcam.cmd.release.none", [name]);
                else log(`/filmcam:release ${name}: ${lowered ? "camera lowered" : "no camera raised"}`);
            });
            return ok(src.player ? undefined : `${name}: ${raised ? "lowering the camera" : "no camera raised"}`);
        },

        /** /filmcam:inspect: the held item's data (players only). @param {CmdSource} src */
        inspect(src) {
            const refusal = guard(src);
            if (refusal) return refusal;
            const p = src.player;
            if (!p) return playerOnly(src, "it reads the item in your hand");
            page(src, tr("filmcam.cmd.inspect.title"), () => inspectLines(inspectData(p)));
            return ok();
        },

        /**
         * /filmcam:set [setting value]: no words lists the values; one word shows that one; two set it (rights
         * re-checked in the write).
         * @param {CmdSource} src @param {unknown} settingWord @param {unknown} valueWordIn
         */
        set(src, settingWord, valueWordIn) {
            const refusal = guard(src);
            if (refusal) return refusal;
            const features = ctx.settings.features;
            if (settingWord === undefined) {
                const p = src.player;
                if (p) {
                    later("set list", () => {
                        if (!ctx.valid(p)) return;
                        const values = ctx.settings.get();
                        for (const o of writer.options()) ctx.chat(p, o.label, [{ translate: valueKey(o, values[o.id]) }]);
                    });
                }
                return ok(p ? undefined : settingsText(ctx.settings.get(), features));
            }
            const opt = matchSetting(settingWord, features);
            if (!opt) return badWord(src, settingWord);
            if (valueWordIn === undefined) {
                const cur = ctx.settings.get()[opt.id];
                return answer(src, true, opt.label, [{ translate: valueKey(opt, cur) }], `${opt.id}=${valueWord(opt, cur)}`);
            }
            const value = matchValue(opt, valueWordIn);
            if (value === undefined) return badWord(src, valueWordIn);
            later("set", () => {
                if (!stillAllowed(src)) return;
                const r = writer.words(writerPlayer(src), settingWord, valueWordIn);
                const p = src.player;
                if (!p || !ctx.valid(p)) return;
                if (r.ok) ctx.chat(p, r.opt.label, [{ translate: valueKey(r.opt, r.value) }]);
                else if ("error" in r && r.error === "rights") ctx.chat(p, "filmcam.cmd.no_access");
                else ctx.chat(p, "filmcam.msg.cmd.bad_word", ["word" in r ? r.word : ""]);
            });
            return ok(src.player ? undefined : `${opt.id}=${valueWord(opt, value)}`);
        },

        /** /filmcam:book [player]: a Camera Handbook for that player (or yourself). @param {CmdSource} src @param {unknown} targets */
        book(src, targets) {
            const refusal = guard(src);
            if (refusal) return refusal;
            let target;
            if (targets === undefined) {
                if (!src.player) return fail("Name a player: /filmcam:book <player>");
                target = src.player;
            } else {
                const t = oneTarget(src, targets);
                if (!t.target) return /** @type {CmdResult} */ (t.refusal);
                target = t.target;
            }
            const name = String(target.name);
            const by = src.player ? String(src.player.name) : undefined;
            later("book", () => {
                if (!stillAllowed(src) || !ctx.valid(target)) return;
                const r = deps.handbook.give(target, by);
                const p = src.player;
                if (p && ctx.valid(p) && p.id !== target.id) ctx.chat(p, r === "given" ? "filmcam.cmd.book.done" : "filmcam.cmd.book.waiting", [name]);
                if (!p) log(`/filmcam:book ${name}: ${r === "given" ? "given" : "inventory full, pending"}`);
            });
            return ok(src.player ? undefined : `Camera Handbook for ${name} (a full inventory gets it when there is room)`);
        },

        /**
         * /filmcam:frames [n]: the list (a page for a player: its lines are remembered as what that operator saw; one
         * English line for the console); with n, number n OF THE LIST THIS OPERATOR WAS SHOWN: its snapshot goes to the
         * operator's inventory (refused when full, or from the console) and the frame empties (D:
         * ENGINE.frames.adminTake). A frame emptied, taken or re-hung since the list was shown is refused (spec §0
         * compare-and-set): the numbers never shift onto another frame.
         * The list goes on with the records this version cannot read (core frameList's `unreadable`): n on such a line
         * DELETES that record (no snapshot can be made of it; no free slot is needed) → 'Deleted the record of Photo
         * Frame %s that could not be read'.
         * @param {CmdSource} src @param {unknown} n
         */
        frames(src, n) {
            const refusal = guard(src);
            if (refusal) return refusal;
            if (n === undefined) {
                if (src.player) {
                    const p = src.player;
                    page(src, tr("filmcam.cmd.frames.title"), () => {
                        const list = read("frames", () => frameList(ctx.frames, { unreadable: true })) ?? [];
                        /** @type {ShownFrame[]} */
                        const shown = list.map((x) => ({ key: x.key, by: x.by, byId: x.byId, bytes: x.bytes, unreadable: x.unreadable === true }));
                        ctx.session(p).e.frameList = shown; // memory only: what this operator's numbers mean
                        return framesLines(list, FRAME_MAX);
                    });
                    return ok();
                }
                return ok(framesLine(read("frames", () => frameList(ctx.frames, { unreadable: true })) ?? [], FRAME_MAX));
            }
            if (!src.player) return playerOnly(src, "the snapshot goes to your inventory");
            const p = src.player;
            const k = typeof n === "number" ? n : NaN;
            /** @type {ShownFrame[] | undefined} */
            const shown = ctx.session(p).e.frameList;
            if (!Array.isArray(shown)) return answer(src, false, "filmcam.cmd.frames.list_first", [], "List the Photo Frames first: /filmcam:frames");
            if (!Number.isInteger(k) || k < 1 || k > shown.length) return answer(src, false, "filmcam.cmd.frames.bad", [String(n)], `There is no Photo Frame number ${String(n)} (${shown.length} listed)`);
            const want = shown[k - 1];
            later("frames take", () => {
                if (!stillAllowed(src) || !ctx.valid(p)) return;
                const cur = (read("frames", () => frameList(ctx.frames, { unreadable: true })) ?? []).find((x) => x.key === want.key);
                if (!cur) {
                    ctx.chat(p, "filmcam.cmd.frames.empty"); // emptied (or its frame removed) since the list
                    return;
                }
                if (cur.byId !== want.byId || cur.by !== want.by || cur.bytes !== want.bytes || (cur.unreadable === true) !== want.unreadable) {
                    ctx.chat(p, "filmcam.cmd.frames.changed", [String(k)]); // another snapshot hangs there now
                    return;
                }
                if (!want.unreadable && !ctx.items.hasFreeSlot(p)) { // a record that can't be read is deleted: nothing is given
                    ctx.chat(p, "filmcam.msg.inv.full", [], INV_FULL_SOUND); // in chat, like the command's other answers
                    return;
                }
                const r = ENGINE.frames.adminTake(p, want.key);
                if (!ctx.valid(p)) return;
                const out = framesTakeAnswer(r);
                if (out.kind === "inv_full") ctx.chat(p, out.key, [], INV_FULL_SOUND);
                else ctx.chat(p, out.key, out.kind === "taken" || out.kind === "cleared" || out.kind === "changed" ? [String(k)] : []);
            });
            return ok();
        },

        /**
         * /filmcam:prune [hours]: without hours a dry run (a page / a log line); with hours (≥ 0.25) the rolls unseen
         * that long are deleted (B: ENGINE.film.prune, after a fresh scan) → 'Pruned rolls: %s ∙ frames: %s'.
         * @param {CmdSource} src @param {unknown} hours
         */
        prune(src, hours) {
            const refusal = guard(src);
            if (refusal) return refusal;
            const minRaw = durationRaw(hoursTicks(PRUNE_MIN_HOURS));
            const h = hours === undefined ? null : typeof hours === "number" ? hours : NaN;
            if (h !== null && (!Number.isFinite(h) || h < PRUNE_MIN_HOURS)) return answer(src, false, "filmcam.cmd.prune.min", [minRaw], `The age must be at least ${PRUNE_MIN_HOURS} h`);
            later("prune", () => {
                if (!stillAllowed(src)) return;
                const r = ENGINE.film.prune(h);
                const p = src.player;
                if (!r || r.ok !== true) {
                    if (p && ctx.valid(p)) ctx.chat(p, "filmcam.cmd.prune.min", [minRaw]);
                    else log(`/filmcam:prune: refused (at least ${PRUNE_MIN_HOURS} h)`);
                    return;
                }
                if (!p) log(`/filmcam:prune: ${pruneLine(r)}`);
                else if (!ctx.valid(p)) return;
                else if (r.dryRun) deps.ui.show(deps.ui.actionForm(tr("filmcam.cmd.prune.title"), lines(...pruneLines(r)), [{ text: tr(OK_KEY) }]), p, log).catch((e) => ctx.error("E prune page", e));
                else ctx.chat(p, "filmcam.msg.cmd.pruned", [String(r.rolls.length), String(r.frames)]);
            });
            return ok(src.player ? undefined : h === null ? "Film store dry run: the list follows in the log" : `Pruning rolls unseen for ${h} h: the result follows in the log`);
        },

        /** /filmcam:debug <on|off>: the debug log (memory only, ends on restart). @param {CmdSource} src @param {unknown} word */
        debug(src, word) {
            const refusal = guard(src);
            if (refusal) return refusal;
            const w = typeof word === "string" ? word.trim().toLowerCase() : "";
            if (w !== "on" && w !== "off") return badWord(src, word);
            ctx.debug = w === "on"; // memory only: allowed in the callback
            return answer(src, true, "filmcam.status.debug", [tr(w === "on" ? "filmcam.settings.on" : "filmcam.settings.off")], `debug ${w}`);
        },

        /**
         * /filmcam:fix (Any, F30): exactly restore(marker) for the caller (A: ENGINE.viewfinder.fix); once per FIX_GAP
         * ticks per player. Nothing else is reset (a Member can't lift a lock someone else set).
         * @param {CmdSource} src
         */
        fix(src) {
            const p = src.player;
            if (!p) return playerOnly(src, "it restores your own view");
            if (!ctx.ready) return answer(src, false, "filmcam.cmd.not_ready", [], "Film Camera is still starting: try again in a moment");
            const e = ctx.session(p).e;
            const now = ctx.now();
            if (typeof e.fixAt === "number" && now >= e.fixAt && now - e.fixAt < FIX_GAP) return answer(src, false, "filmcam.cmd.fix.wait", [], "wait");
            e.fixAt = now; // memory only
            later("fix", () => {
                if (!ctx.valid(p)) return;
                const r = ENGINE.viewfinder.fix(p);
                const key = r === "session" ? FIX_KEYS.session : r === "marker" ? FIX_KEYS.marker : FIX_KEYS.title;
                ctx.chat(p, key);
            });
            return ok();
        },
    };
}
