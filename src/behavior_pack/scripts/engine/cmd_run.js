// Film Camera — engine/cmd_run.js: area E, what every /filmcam: command does (spec §11 Commands; F30). No
// @minecraft/server import: scripts/commands.js registers the commands and turns each origin into a CmdSource, these
// handlers run inside the command callback (tests/unit/engine_book_cmd.test.mjs drives them with a fake ctx).
//
// Rules (CLAUDE.md verified facts):
//  * Callbacks run in restricted (read-only) mode: they only READ (memory, the stores' indexes, ENGINE status
//    functions) and answer; every write, form and chat line goes through ctx.run (normal mode, end of the tick).
//  * Script-run commands bypass the engine's own rights check: every GameDirectors handler checks isAdmin itself for a
//    player source (an NPC button an operator set up, the console and command blocks are trusted), and the deferred
//    write checks it AGAIN (rights can change in between). /filmcam:fix is an Any command (F30: Members may use it).
//  * Player parameters are names (or @s): F30 — @a/@p are refused by the engine even for Operators with cheats off, an
//    unknown name arrives as an empty array → 'No such player'; with cheats on a selector matching several players is
//    refused here ('Name one player'), so a command behaves the same in every world.
//  * Enum values are NOT enforced by the engine (F30): every word is lower-cased and validated here, with the same
//    validator as the handbook (core/settings.js) → 'Unknown word: %s'.
//  * Players get translated chat or a form (lang keys); the console gets one plain English line (the result message).
//    An answer that needs a write (release, book, prune) predicts the outcome for the console from a read, or says
//    where the result goes (the log), because the result message is returned before the deferred write runs.

import { ENGINE, planStatus } from "./registry.js";
import { storeStatus, rollStatus, ORPHAN_AGE, PRUNE_MIN_HOURS } from "../core/film_store.js";
import { frameStatus, frameList, FRAME_MAX } from "../core/frames.js";
import { matchSetting, matchValue, valueKey, valueWord, settingsText } from "../core/settings.js";
import { parseCam, parseFilmData, CAM_DP, FILM_DP, SNAP_DP, PIC_DP, ITEM_CAMERA, ITEM_EXPOSED } from "../core/item_data.js";
import { decodeSnapshot, utf8Bytes } from "../core/codec.js";
import { tr, lines, durationRaw } from "../text.js";
import { createSettingsWriter } from "./settings_engine.js";
import { statusLines, statusLine, inspectLines, framesLines, framesLine, pruneLines, pruneLine, hoursTicks } from "./cmd_text.js";

/** Command enum names (registered in scripts/commands.js; an Enum parameter's name is its enum's name). */
export const SETTING_ENUM = "filmcam:setting";
export const VALUE_ENUM = "filmcam:value";
export const ONOFF_ENUM = "filmcam:onoff";
/** /filmcam:fix at most once per this many ticks per player (spec §11). */
export const FIX_GAP = 20;
/** The answers of /filmcam:fix per ENGINE.viewfinder.fix result (registry.js FixResult). */
export const FIX_KEYS = Object.freeze({
    session: "filmcam.cmd.fix.session",
    marker: "filmcam.cmd.fix.marker",
    title: "filmcam.cmd.fix.title",
});
const SNAPSHOT_TYPES = new Set(["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"]);

/**
 * Who ran a command (scripts/commands.js builds it from the CustomCommandOrigin).
 * @typedef {{ player: any | undefined, kind: "player" | "npc" | "console" | "block" | "entity", trusted: boolean }} CmdSource
 *   player: the player who typed it (or clicked the NPC button); trusted: a source an operator set up (the server
 *   console, a command block, an NPC button) — no rights check
 * @typedef {{ ok: boolean, message?: string }} CmdResult  message: the console's English line (players: undefined)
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
            return { ok: success };
        }
        return { ok: success, message: english };
    }
    /** @param {CmdSource} src @param {unknown} word */
    const badWord = (src, word) => answer(src, false, "filmcam.msg.cmd.bad_word", [String(word ?? "")], `Unknown word: ${String(word ?? "")}`);
    /** @param {CmdSource} src */
    const playerOnly = (src, what) => fail(`Run it as a player: ${what}`);

    /**
     * A refused command's result: the player was told in chat; the console gets the reason (it is refused only before
     * the world is ready).
     * @param {CmdSource} src
     */
    const refused = (src) => fail(src.player ? undefined : "Film Camera is still starting: try again in a moment");
    /**
     * A GameDirectors command's own guard (script-run commands bypass the engine's): false = refused (told).
     * @param {CmdSource} src
     */
    function allowed(src) {
        if (!ctx.ready) {
            const p = src.player;
            if (p) later("not ready", () => ctx.valid(p) && ctx.chat(p, "filmcam.cmd.not_ready"));
            return false;
        }
        if (!src.player || src.trusted || ctx.isAdmin(src.player)) return true;
        const p = src.player;
        later("refusal", () => ctx.valid(p) && ctx.chat(p, "filmcam.cmd.no_access"));
        return false;
    }
    /** Rights again, right before a deferred write. @param {CmdSource} src */
    const stillAllowed = (src) => !src.player || src.trusted || (ctx.valid(src.player) && ctx.isAdmin(src.player));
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
    /** Everything the status shows, read now (reads only: safe inside the callback). */
    function statusData() {
        const now = ctx.now();
        const queue = read("queue", () => ctx.queue.status());
        const active = queue?.active;
        return {
            version: ctx.version,
            uptime: Math.max(0, now - ctx.readyTick),
            vf: read("viewfinder", () => ENGINE.viewfinder.status()),
            queue,
            activeName: active ? read("player", () => ctx.playerById(active.playerId)?.name) : undefined,
            store: read("store", () => storeStatus(ctx.store, now)),
            unseenAge: ORPHAN_AGE,
            frames: read("frames", () => frameStatus(ctx.frames)),
            worldBytes: read("world bytes", () => ctx.kv.totalBytes()),
            settings: ctx.settings.get(),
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
            if (!stillAllowed(src)) return;
            deps.ui.show(deps.ui.actionForm(title, lines(...body()), [{ text: tr("filmcam.status.ok") }]), p, log).catch((e) => ctx.error("E page", e));
        });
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
        /** @param {string} roll @param {number[]} listed */
        const rollOf = (roll, listed) => {
            const r = read("roll", () => rollStatus(ctx.store, roll, listed, now));
            if (!r) return undefined;
            const online = r.hold ? ctx.playerById(r.hold) : undefined;
            const holder = r.hold ? (online ? online.name : `${r.holdName || r.hold} (offline)`) : "";
            return { roll, known: r.known, stored: r.stored, blank: r.blank, seenAge: r.seenAge, holder };
        };
        if (typeId === ITEM_CAMERA) {
            d.kind = "camera";
            d.cam = parseCam(ctx.items.readDP(slot, CAM_DP));
            const f = d.cam?.film;
            if (f) d.roll = rollOf(f.roll, [...Array(f.n).keys()]);
        } else if (typeId === ITEM_EXPOSED) {
            d.kind = "exposed";
            d.film = parseFilmData(ctx.items.readDP(slot, FILM_DP));
            if (d.film) d.roll = rollOf(d.film.roll, d.film.fr);
        } else if (SNAPSHOT_TYPES.has(typeId)) {
            d.kind = "snapshot";
            const snapRaw = ctx.items.readDP(slot, SNAP_DP), picRaw = ctx.items.readDP(slot, PIC_DP);
            if (typeof snapRaw === "string" || typeof picRaw === "string") {
                const dec = read("snapshot", () => decodeSnapshot(snapRaw, picRaw));
                /** @type {Record<string, any> | null} */
                let snap = null;
                try {
                    snap = typeof snapRaw === "string" ? JSON.parse(snapRaw) : null;
                } catch { /* damaged */ }
                d.snap = {
                    ok: !!dec && dec.ok === true,
                    p: typeof snap?.p === "string" ? snap.p : undefined,
                    roll: typeof snap?.roll === "string" ? snap.roll : undefined,
                    fr: Number.isInteger(snap?.fr) ? snap?.fr : undefined,
                    devBy: typeof snap?.dev?.by === "string" ? snap.dev.by : undefined,
                    day: typeof snap?.dev?.day === "number" ? snap.dev.day : undefined,
                    w: snap?.h?.w, h: snap?.h?.h,
                };
            }
        }
        return d;
    }

    return {
        /** /filmcam:status: a form for players, one English line for the console. @param {CmdSource} src */
        status(src) {
            if (!allowed(src)) return refused(src);
            if (src.player) {
                page(src, tr("filmcam.status.title"), () => statusLines(statusData()));
                return ok();
            }
            return ok(statusLine(statusData()));
        },

        /** /filmcam:release <player>: lower that player's camera (A restores). @param {CmdSource} src @param {unknown} targets */
        release(src, targets) {
            if (!allowed(src)) return refused(src);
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
            if (!allowed(src)) return refused(src);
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
            if (!allowed(src)) return refused(src);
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
            if (!allowed(src)) return refused(src);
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
         * /filmcam:frames [n]: the list; with n that frame's snapshot goes to the operator's inventory (refused when
         * full, or from the console) and the frame empties (D: ENGINE.frames.adminTake).
         * @param {CmdSource} src @param {unknown} n
         */
        frames(src, n) {
            if (!allowed(src)) return refused(src);
            const list = read("frames", () => frameList(ctx.frames)) ?? [];
            if (n === undefined) {
                if (src.player) {
                    page(src, tr("filmcam.cmd.frames.title"), () => framesLines(read("frames", () => frameList(ctx.frames)) ?? [], FRAME_MAX));
                    return ok();
                }
                return ok(framesLine(list, FRAME_MAX));
            }
            const k = typeof n === "number" ? n : NaN;
            if (!Number.isInteger(k) || k < 1 || k > list.length) return answer(src, false, "filmcam.cmd.frames.bad", [String(n)], `There is no Photo Frame number ${String(n)} (${list.length} listed)`);
            if (!src.player) return playerOnly(src, "the snapshot goes to your inventory");
            const p = src.player, key = list[k - 1].key;
            later("frames take", () => {
                if (!stillAllowed(src)) return;
                if (!ctx.items.hasFreeSlot(p)) {
                    ctx.msg(p, "filmcam.msg.inv.full", [], { sound: "random.click", pitch: 0.6 });
                    return;
                }
                const r = ENGINE.frames.adminTake(p, key);
                if (!ctx.valid(p)) return;
                if (r && r.ok) ctx.chat(p, "filmcam.cmd.frames.taken", [String(k)]);
                else if (r && r.msg && typeof r.msg.key === "string") ctx.chat(p, r.msg.key, r.msg.args ?? []);
                else ctx.chat(p, "filmcam.cmd.frames.empty");
            });
            return ok();
        },

        /**
         * /filmcam:prune [hours]: without hours a dry run (a page / a log line); with hours (≥ 0.25) the rolls unseen
         * that long are deleted (B: ENGINE.film.prune, after a fresh scan) → 'Pruned rolls: %s ∙ frames: %s'.
         * @param {CmdSource} src @param {unknown} hours
         */
        prune(src, hours) {
            if (!allowed(src)) return refused(src);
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
                else if (r.dryRun) deps.ui.show(deps.ui.actionForm(tr("filmcam.cmd.prune.title"), lines(...pruneLines(r)), [{ text: tr("filmcam.status.ok") }]), p, log).catch((e) => ctx.error("E prune page", e));
                else ctx.chat(p, "filmcam.msg.cmd.pruned", [String(r.rolls.length), String(r.frames)]);
            });
            return ok(src.player ? undefined : h === null ? "Film store dry run: the list follows in the log" : `Pruning rolls unseen for ${h} h: the result follows in the log`);
        },

        /** /filmcam:debug <on|off>: the debug log (memory only, ends on restart). @param {CmdSource} src @param {unknown} word */
        debug(src, word) {
            if (!allowed(src)) return refused(src);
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
