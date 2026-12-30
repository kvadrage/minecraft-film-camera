// Film Camera — engine/book_flow.js: area E, the Camera Handbook's forms (spec §11 Camera Handbook, §3 controls, §13).
// No @minecraft/server import: the forms come in as `ui` (scripts/forms.js: show / actionForm / messageForm — the E2E's
// scripted player swaps their classes), everything else through ctx (tests/unit/engine_book.test.mjs drives fakes).
//
// Pages are core/guide_content.js data (title, ≤ 6 body lines, buttons with a `go`), built from the code's OWN tables
// (guideRules below: the zoom ladder the game offers, the modes, frames per roll, each photographer's room in the film
// store, the darkroom's costs and 'As shot' table, the viewers' picture tiers, and — v0.2 — the frames one player may
// have finishing at once, the thermal view's limits and whether a creative flyer may raise the camera), so the
// handbook can't drift from the game.
// Each page is one ActionForm (title + body + buttons only); a pressed button plays the page-turn sound for the reader
// only (F27) and follows its `go`:
//   main → the five chapters for everyone · chapter → its pages ([Next], [Other controls] on the camera's controls
//   page, [Back]) · settings → everyone sees the values; operators get a button per listed option and [Reset to defaults].
// Settings writes go through engine/settings_engine.js: the operator's rights are re-checked right before every write,
// a toggle's target is computed from the values the page SHOWED (compare-and-set), the reset asks first (MessageForm:
// Cancel first, Reset second); each change confirms in chat ('Coordinates on snapshots: On') and the page comes back.
// Every flow is async: callers attach .catch (a failure is a ctx.error, never an unhandled rejection).

import { mainPage, chapterPage, settingsPage, resetConfirm, pageBody, inputKindOf, CHAPTERS } from "../core/guide_content.js";
import { telephotoEnabled, optionById, valueKey } from "../core/settings.js";
import { zoomLadder } from "../core/zoom.js";
import { MODES } from "../core/viewfinder.js";
import { FILM_CAP, FILM_SHARE_MAX } from "../core/film_store.js";
import { COSTS, AS_SHOT, FRAMES_PER_PORTION } from "../core/darkroom.js";
import { PLAYER_CAPTURES_MAX } from "../core/queue.js";
import { supported } from "../core/standing.js";
import { XRAY_SPAN, XRAY_RANGE, XRAY_PLAYERS } from "../core/thermal.js";
import { createSettingsWriter } from "./settings_engine.js";
import { MENU_ZOOM, SNEAK_SHOOTS } from "./vf_engine.js";
import { TIERS as VIEWER_TIERS } from "./viewer_pages.js";

/** The reader-only page-turn sound of every handbook button (spec §11, §13). */
export const PAGE_TURN = "item.book.page_turn";
/**
 * The camera's fallbacks as the build ships them, so the camera chapter describes the controls and the camera menu
 * the game really has (spec §3 Fallbacks): area A's build constants in engine/vf_engine.js (MENU_ZOOM — the R5 menu
 * zoom; SNEAK_SHOOTS — the R1 Sneak shutter). vf_engine.js imports no @minecraft/server, so the unit tests still load
 * this module.
 */
export const VF_FALLBACKS = Object.freeze({ menuZoom: MENU_ZOOM, sneakShoots: SNEAK_SHOOTS });
/**
 * The viewers' picture tiers in the order their [Picture: …] button cycles them — the viewers' OWN table
 * (engine/viewer_pages.js TIERS; v0.2: Fine and Text, v0.1's Simple is retired). viewer_pages.js imports no
 * @minecraft/server either.
 */
export const TIERS = Object.freeze(/** @type {string[]} */ ([...VIEWER_TIERS]));
/**
 * v0.2: may a player hovering in Creative flight raise the camera? Asked of the rule itself (core/standing.js
 * supported(), owner wish 2) — about a flyer off the ground, not gliding, in Creative — so the handbook's line goes when
 * the rule does.
 * @param {(s: { isOnGround: boolean, isFlying: boolean, isGliding: boolean, creative: boolean }) => unknown} [rule] tests pass other rules
 */
export const creativeFlightOf = (rule = supported) => rule({ isOnGround: false, isFlying: true, isGliding: false, creative: true }) === true;
export const CREATIVE_FLIGHT = creativeFlightOf();

/**
 * @typedef {import("../core/guide_content.js").GuideRules} GuideRules
 * @typedef {import("../core/guide_content.js").Page} Page
 * @typedef {import("../core/guide_content.js").PageButton} PageButton
 * @typedef {import("../core/guide_content.js").Go} Go
 * @typedef {import("../core/guide_content.js").InputKind} InputKind
 * @typedef {import("./registry.js").ChapterId} ChapterId
 * @typedef {import("./settings_engine.js").SettingsCtx} SettingsCtx
 */
/**
 * The forms layer (scripts/forms.js, or fakes).
 * @typedef {{
 *   show: (form: any, player: any, log?: (m: string) => void) => Promise<any>,
 *   actionForm: (title: any, body: any, buttons: { text: any, icon?: string }[]) => any,
 *   messageForm: (title: any, body: any, b1: any, b2: any) => any,
 * }} FormsUi
 */
/**
 * The slice of ctx the book uses.
 * @typedef {SettingsCtx & {
 *   input: { mode(player: any): string | undefined },
 *   valid(player: any): boolean,
 *   sound(player: any, id: string, o?: { pitch?: number, volume?: number }): void,
 *   chat(player: any, key: string, args?: any[], opts?: any): void,
 *   error(where: string, err: unknown): void,
 * }} BookCtx
 */

/**
 * The handbook's rules from the code's own tables (core/guide_content.js GuideRules).
 * @param {{ settings: { get(): Record<string, any>, features: Readonly<import("../core/settings.js").Features> } }} ctx
 * @param {{ menuZoom: boolean, sneakShoots: boolean }} [fallbacks] the camera's build fallbacks (tests pass others)
 * @returns {GuideRules}
 */
export function guideRules(ctx, fallbacks = VF_FALLBACKS) {
    return {
        zoomSteps: zoomLadder(telephotoEnabled(ctx.settings.get(), ctx.settings.features)),
        modes: [...MODES],
        filmFrames: FILM_CAP,
        shareFrames: FILM_SHARE_MAX, // the reader's own room (the shutter's per-photographer cap), not the world's
        framesPerPortion: FRAMES_PER_PORTION,
        costs: COSTS,
        asShot: AS_SHOT,
        tiers: TIERS,
        menuZoom: fallbacks.menuZoom === true,
        sneakShoots: fallbacks.sneakShoots === true,
        captures: PLAYER_CAPTURES_MAX, // frames of one player finishing at once (the instant shutter's limit)
        creativeFlight: CREATIVE_FLIGHT,
        thermal: { span: XRAY_SPAN, range: XRAY_RANGE, players: XRAY_PLAYERS },
    };
}

/** @param {unknown} c @returns {c is ChapterId} */
export const isChapter = (c) => typeof c === "string" && CHAPTERS.some((x) => x.id === c);

/**
 * @param {BookCtx} ctx
 * @param {FormsUi} ui
 * @param {{ nameOf?: (id: string) => any, writer?: ReturnType<typeof createSettingsWriter> }} [o]
 *   nameOf: item id → its name as a RawMessage (book.js: {translate: ItemStack.localizationKey}); writer: tests
 */
export function createBook(ctx, ui, o = {}) {
    const writer = o.writer ?? createSettingsWriter(ctx);
    const log = (/** @type {string} */ m) => ctx.log(m);

    /** The page context for one reader, read now. @param {any} player @param {InputKind} [kind] */
    function guide(player, kind) {
        return {
            rules: guideRules(ctx),
            kind: kind ?? inputKindOf(ctx.input.mode(player)),
            nameOf: o.nameOf,
            values: ctx.settings.get(),
            isAdmin: ctx.isAdmin(player),
            features: ctx.settings.features,
        };
    }

    /**
     * Show a page; the pressed button (with the page-turn sound), or undefined when closed, busy past the retries,
     * or answered with anything that isn't one of its buttons (a forged index).
     * @param {any} player @param {Page} page
     * @returns {Promise<PageButton | undefined>}
     */
    async function present(player, page) {
        const form = ui.actionForm(page.title, pageBody(page), page.buttons.map((b) => (b.icon ? { text: b.label, icon: b.icon } : { text: b.label })));
        const r = await ui.show(form, player, log);
        if (!r || r.canceled || !Number.isInteger(r.selection)) return undefined;
        const b = page.buttons[r.selection];
        if (!b || !ctx.valid(player)) return undefined;
        ctx.sound(player, PAGE_TURN);
        return b;
    }

    /** @param {any} player */
    async function openMain(player) {
        const b = await present(player, mainPage());
        if (b) await follow(player, b.go, undefined);
    }

    /**
     * One page of a chapter (the settings chapter is its own page; an unknown chapter opens the main page).
     * @param {any} player @param {unknown} chapter @param {number} [page] @param {InputKind} [kind] the controls shown
     */
    async function openChapter(player, chapter, page = 0, kind) {
        if (chapter === "settings") return openSettings(player);
        if (!isChapter(chapter)) return openMain(player);
        const b = await present(player, chapterPage(chapter, page, guide(player, kind)));
        if (b) await follow(player, b.go, undefined);
    }

    /** The settings page as this reader may see it (values for everyone, buttons for operators). @param {any} player */
    async function openSettings(player) {
        const g = guide(player);
        const b = await present(player, settingsPage(g));
        if (b) await follow(player, b.go, g.values);
    }

    /**
     * An option button: rights re-checked, the target from the values the page showed, saved, confirmed in chat; the
     * settings page comes back with the values stored now.
     * @param {any} player @param {string} id @param {Record<string, any>} shown
     */
    async function changeOption(player, id, shown) {
        const r = writer.toggle(player, id, shown);
        if (r.ok) {
            ctx.chat(player, r.opt.label, [{ translate: valueKey(r.opt, r.value) }]);
        } else if ("error" in r && r.error === "rights") {
            ctx.chat(player, "filmcam.cmd.no_access");
        }
        return openSettings(player);
    }

    /** [Reset to defaults]: a MessageForm first (button1 Cancel → 0, button2 Reset → 1). @param {any} player */
    async function confirmReset(player) {
        const c = resetConfirm();
        const r = await ui.show(ui.messageForm(c.title, c.body, c.no, c.yes), player, log);
        if (!ctx.valid(player)) return;
        if (r && !r.canceled && r.selection === 1) {
            const w = writer.reset(player);
            if (w.ok) ctx.chat(player, "filmcam.settings.reset_done");
            else ctx.chat(player, "filmcam.cmd.no_access");
        }
        return openSettings(player);
    }

    /**
     * Follow a button's go.
     * @param {any} player @param {Go} go @param {Record<string, any> | undefined} shown the settings the page showed
     */
    async function follow(player, go, shown) {
        switch (go.to) {
            case "main": return openMain(player);
            case "chapter": return openChapter(player, go.chapter, go.page, go.kind);
            case "option": return optionById(go.option) ? changeOption(player, go.option, shown ?? ctx.settings.get()) : openSettings(player);
            case "reset": return confirmReset(player);
            default: return undefined;
        }
    }

    return {
        openMain,
        openChapter,
        openSettings,
        /** The rules the pages are built from (diagnostics, tests). */
        rules: () => guideRules(ctx),
    };
}
