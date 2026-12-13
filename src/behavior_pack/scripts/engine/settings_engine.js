// Film Camera — engine/settings_engine.js: area E, the world settings writer (spec §11 Settings registry, decision 15).
// No @minecraft/server import: everything goes through ctx (tests/unit/engine_book.test.mjs drives a fake ctx).
//
// Reading is the foundation's: ctx.settings.get() holds the values loaded at world load (one world dynamic property
// filmcam:settings, core/settings.js parseStored: only non-defaults stored, unknown keys kept, unreadable → defaults +
// one log line). Writing is E's, and only through this writer: the handbook's settings page (engine/book_flow.js) and
// /filmcam:set (engine/cmd_run.js) validate with core/settings.js exactly like the loader (stepOption / setOption /
// applyWords / resetValues), the operator's rights are re-checked right before every write (a player who lost them
// since the page was shown changes nothing), then ctx.settings.save(values) stores the property and emits
// "settings.changed" — applied at once: captions read captionCoords at their next render (area C), the work queue reads
// captureLoad when its next job starts, telephoto (inert in v0.1: FEATURES.telephoto false) on the next tick (area A).
// Every call runs in normal mode (ctx.run from a command callback; the book's async form flow).

import { listedOptions, setOption, stepOption, applyWords, resetValues, settingsText, listedChanged } from "../core/settings.js";

/**
 * @typedef {import("../core/settings.js").ChangeOk} ChangeOk
 * @typedef {import("../core/settings.js").ChangeErr} ChangeErr
 * @typedef {ChangeOk | ChangeErr | { ok: false, error: "rights" }} WriteResult
 * @typedef {import("../core/settings.js").SettingsValues} SettingsValues
 */

/**
 * The slice of ctx the writer uses (the real ctx, or a fake in unit tests).
 * @typedef {Object} SettingsCtx
 * @property {{ get(): Readonly<SettingsValues>, save(values: Record<string, any>): void, features: Readonly<import("../core/settings.js").Features> }} settings
 * @property {(player: any) => boolean} isAdmin
 * @property {(m: string) => void} log
 */

/**
 * @param {SettingsCtx} ctx
 */
export function createSettingsWriter(ctx) {
    const features = () => ctx.settings.features;
    /** A player must be an operator right now; undefined = a trusted source (the console, a command block, an NPC). */
    const allowed = (/** @type {any} */ player) => player === undefined || ctx.isAdmin(player);
    /**
     * Store a validated change (nothing is written when the value was already that).
     * @param {ChangeOk | ChangeErr} r
     * @returns {WriteResult}
     */
    function commit(r) {
        if (r.ok && r.changed) ctx.settings.save(r.values);
        return r;
    }
    return {
        /** The current values (a frozen copy). */
        values: () => ctx.settings.get(),
        /** The options the book, the command and the status page list (telephoto only while the build ships it). */
        options: () => listedOptions(features()),
        /**
         * The book's toggle (bool) / cycle (choice) button, pressed on a page that showed `shown`: the target is the
         * step from what the reader SAW (compare-and-set), applied to the values stored now.
         * @param {any} player @param {string} id @param {Record<string, any>} [shown]
         * @returns {WriteResult}
         */
        toggle(player, id, shown) {
            if (!allowed(player)) return { ok: false, error: "rights" };
            const target = stepOption(shown ?? ctx.settings.get(), id, features());
            if (!target.ok) return target;
            return commit(setOption(ctx.settings.get(), id, target.value, features()));
        },
        /**
         * /filmcam:set <setting> <value>: both words validated like the loader, any letter case ('Unknown word: %s').
         * @param {any} player @param {unknown} settingWord @param {unknown} valueWord
         * @returns {WriteResult}
         */
        words(player, settingWord, valueWord) {
            if (!allowed(player)) return { ok: false, error: "rights" };
            return commit(applyWords(ctx.settings.get(), settingWord, valueWord, features()));
        },
        /**
         * [Reset to defaults] (after its MessageForm confirmation): every listed option back to its default.
         * @param {any} player
         * @returns {{ ok: true, values: SettingsValues, changed: boolean } | { ok: false, error: "rights" }}
         */
        reset(player) {
            if (!allowed(player)) return { ok: false, error: "rights" };
            const cur = ctx.settings.get();
            const values = resetValues(cur, features());
            const changed = listedChanged(cur, values, features());
            if (changed) ctx.settings.save(values);
            return { ok: true, values, changed };
        },
    };
}

/**
 * main.js (the settings install, before the book's): one log line per real change, so a beta log shows when an
 * operator changed a world setting. No ENGINE functions (ENGINE.settings is empty on purpose).
 * @param {SettingsCtx & { on(name: string, fn: (...args: any[]) => void, tag?: string): () => void }} ctx
 */
export function install(ctx) {
    ctx.on("settings.changed", (/** @type {any} */ values, /** @type {any} */ previous) => {
        if (listedChanged(values, previous, ctx.settings.features)) ctx.log(`world settings: ${settingsText(values, ctx.settings.features)}`);
    }, "E");
}
