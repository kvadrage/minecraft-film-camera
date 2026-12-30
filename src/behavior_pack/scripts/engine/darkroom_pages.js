// Film Camera — engine/darkroom_pages.js: area C, the Darkroom Table's pages (spec §8, §13) — pure: no
// @minecraft/server import, node:test loads it (tests/unit/engine_darkroom.test.mjs). core/darkroom.js plans;
// this module turns a plan (DarkroomPage) into what the player reads; engine/darkroom_flow.js shows it.
//
// Page D1 (ActionForm, title Darkroom Table; counts as 'Label: N' or 'Name ×N', §13 — ×N only for items):
//   Exposed Film ∙ frames: 9 ∙ Alex
//   Process: As shot                 (the choice, as the [Change process or frames] dropdown names it)
//   ∙ Full color — frames: 6         (one line per process with its frames; another choice: 'Process: Black & White'
//   ∙ Night enhancement — frames: 3   and '∙ Black & White — frames: 9' — the retail walk: on one line the count
//                                     wrapped alone, 'Process: As shot (Full color — frames:' / '3)')
//   Costs: Red Dye ×2, Yellow Dye ×2, Blue Dye or Lapis Lazuli ×2   (creative: 'Creative mode: developing is free';
//                                                                    left out when a fallback below is offered)
//   You have everything. | Missing: Blue Dye or Lapis Lazuli ×1    (alternatives always named)
//   In Full color: Red Dye ×3, Yellow Dye ×3, Blue Dye or Lapis Lazuli ×3   (only with [Develop in Full color])
//   In Black & White: Ink Sac or Black Dye ×3                               (only with [Develop in Black & White])
//   Room for snapshots: 5        (only when the capacity limits the plan)
//   Blank frames: 2              (only when there are any)
//   Damaged frames: 1            (only when there are any: records the viewers or a develop job found undecodable)
//   an all-blank film: 'All frames on this film are blank' and only [Discard the film]; nothing but blank and damaged
//   frames: their counts, 'They stay on the film: a newer Film Camera version may develop them' and only [View negatives] —
//   a record that exists is kept, readable or not (core/darkroom.js `kept`; v0.1.2 offered [Discard the film] here)
//   the player's own develop job still queued or running: 'Developing… wait for the snapshots' and [View negatives]
//   a camera's film (v0.2): first line 'Film in the camera ∙ frames: 3 ∙ Alex' (its shot frames not developed yet:
//   the ones to develop — those still being exposed too — and the blank ones, which 'Blank frames: N' counts);
//   nothing to develop now: 'Nothing to develop yet' (+ the blank and damaged counts, and the 'They stay on the
//   film…' line with damaged ones) and [View negatives] (the camera's frames)
// Buttons in core/darkroom.js's order: [Develop snapshots: N] [Develop in Full color] [Develop in Black & White]
// [Change process or frames] [View negatives] / [Discard the film]. The two fallbacks show only when 'As shot' is
// unaffordable (a Night-view or Thermal frame needs a developer), each with its costs as a body line ('In Full color:
// …', the As-shot line's cost text). No [Close]: the form's X closes it.
// Item names are {translate: <the item's localizationKey>} — the engine passes nameOf(typeId) (ItemStack's own key, so
// every language gets the game's own word).

import { tr, cat, lines, NBSP, BULLET } from "../text.js";
import { processName, modeName, zoomText } from "../core/caption.js";
import { zoomFromCode } from "../core/zoom.js";
import { changeForm } from "../core/darkroom.js";

/** Lang keys of the darkroom pages. */
export const KEYS = Object.freeze({
    table: "DarkroomTable",                         // the item name: the forms' title
    film: "filmcam.msg.dark.film",                  // Exposed Film ∙ frames: %s ∙ %s
    process: "filmcam.msg.dark.process",            // Process: %s
    costs: "filmcam.msg.dark.costs",                // Costs: %s
    ok: "filmcam.msg.dark.ok",                      // You have everything.
    missing: "filmcam.msg.dark.missing",            // Missing: %s
    room: "filmcam.msg.dark.room",                  // Room for snapshots: %s
    blank: "filmcam.msg.dark.blank",                // Blank frames: %s
    allBlank: "filmcam.msg.dark.all_blank",         // All frames on this film are blank
    or: "filmcam.msg.dark.or",                      // %s or %s
    choice: "filmcam.msg.dark.choice",              // Process (the dropdown's label)
    frame: "filmcam.msg.dark.frame",                // Frame %s ∙ %s ∙ %s (a toggle)
    free: "filmcam.dark.free",                      // Creative mode: developing is free
    choose: "filmcam.dark.choose",                  // Which film do you want to develop?
    damaged: "filmcam.dark.damaged",                // Damaged frames: %s
    wait: "filmcam.dark.wait",                      // Developing… wait for the snapshots
    asShot: "filmcam.process.as_shot",              // As shot
    colorCosts: "filmcam.dark.color_costs",         // In Full color: %s (the colour fallback's costs)
    bwCosts: "filmcam.dark.bw_costs",               // In Black & White: %s (the B/W fallback's costs)
    processFrames: "filmcam.dark.process_frames",   // %s — frames: %s (a process and how many frames it develops)
    camFilm: "filmcam.dark.cam_film",               // Film in the camera ∙ frames: %s ∙ %s (v0.2)
    nothing: "filmcam.dark.nothing",                // Nothing to develop yet (v0.2: a camera's film)
    kept: "filmcam.dark.kept",                      // They stay on the film: a newer Film Camera version may develop them
    btnDevelop: "filmcam.msg.dark.btn.develop",     // Develop snapshots: %s
    btnColor: "filmcam.msg.dark.btn.color",         // Develop in Full color
    btnBw: "filmcam.msg.dark.btn.bw",               // Develop in Black & White
    btnChange: "filmcam.msg.dark.btn.change",       // Change process or frames
    btnNegatives: "filmcam.msg.dark.btn.negatives", // View negatives
    btnDiscard: "filmcam.msg.dark.btn.discard",     // Discard the film
});
export const LIST_SEP = ", ";

/**
 * @typedef {import("../core/darkroom.js").DarkroomPage} DarkroomPage
 * @typedef {import("../core/darkroom.js").Need} Need
 * @typedef {import("../core/darkroom.js").ProcessCount} ProcessCount
 * @typedef {import("../core/darkroom.js").Choice} Choice
 * @typedef {(typeId: string) => string} NameOf  an item id → its lang key (ItemStack.localizationKey)
 * @typedef {"develop" | "color" | "bw" | "change" | "negatives" | "discard"} D1Button
 * @typedef {import("../forms.js").ModalField} ModalField
 */

/** @param {any[]} parts @returns {any} */
function joined(parts) {
    /** @type {any[]} */
    const out = [];
    parts.forEach((p, i) => {
        if (i) out.push(LIST_SEP);
        out.push(p);
    });
    return cat(...out);
}

/** 'Name ×N' — always with its count in the costs and missing lines (§13), a no-break space before ×. @param {any} name @param {number} n */
export function counted(name, n) {
    return cat(name, `${NBSP}×${Math.max(0, Math.floor(n))}`);
}

/**
 * An item and its alternatives: 'Ink Sac or Black Dye' (dark.or, nested for more than two).
 * @param {readonly string[]} ids @param {NameOf} nameOf
 */
export function alternatives(ids, nameOf) {
    const names = ids.map((id) => tr(nameOf(id)));
    return names.slice(1).reduce((acc, n) => tr(KEYS.or, acc, n), names[0] ?? { text: "—" });
}

/** 'Red Dye ×2, Yellow Dye ×2, Blue Dye or Lapis Lazuli ×2'. @param {readonly Need[]} needs @param {NameOf} nameOf */
export function needList(needs, nameOf) {
    return joined(needs.map((n) => counted(alternatives(n.ids, nameOf), n.count)));
}

/** A dropdown entry / process name of a choice. @param {Choice} c */
export function choiceName(c) {
    return c === "as_shot" ? tr(KEYS.asShot) : processName(c) ?? { text: c };
}

/**
 * 'Full color — frames: 6': a process and its frame count ('×N' counts the items of the costs line, battery 2026-12-13);
 * the lang puts a no-break space between 'frames:' and N, so the count never wraps alone.
 * @param {ProcessCount} c
 */
export function processFrames(c) {
    return tr(KEYS.processFrames, processName(c.process) ?? { text: c.process }, String(Math.max(0, Math.floor(c.count))));
}

/**
 * The process lines: 'Process: <the choice>' ('As shot', 'Black & White' — the dropdown's own word), then one line per
 * process with the frames it develops, '∙ Full color — frames: 6', '∙ Night enhancement — frames: 3' (none without
 * counts). The retail walk (2026-12-17): on ONE line, 'Process: As shot (Full color — frames: 3)' wrapped so that '3)'
 * — in Russian 'кадров: 12)' — stood alone on the next line.
 * @param {DarkroomPage} page
 * @returns {any[]} RawMessages, one per line
 */
export function processLines(page) {
    return [tr(KEYS.process, choiceName(page.choice.process)), ...page.counts.map((c) => cat(BULLET, processFrames(c)))];
}

/**
 * The body of page D1.
 * @param {DarkroomPage} page
 * @param {NameOf} nameOf
 */
export function d1Body(page, nameOf) {
    const out = [tr(page.camera ? KEYS.camFilm : KEYS.film, String(page.frames), page.by || "—")];
    if (page.developing) {
        out.push(tr(KEYS.wait));
        return lines(...out);
    }
    if (page.nothing) {
        out.push(tr(KEYS.nothing));
        if (page.blank.length) out.push(tr(KEYS.blank, String(page.blank.length)));
        if (page.damaged.length) out.push(tr(KEYS.damaged, String(page.damaged.length)), tr(KEYS.kept));
        return lines(...out);
    }
    if (page.allBlank) {
        out.push(tr(KEYS.allBlank));
        return lines(...out);
    }
    if (!page.live.length) {
        // nothing to develop: blank and damaged frames only — the damaged ones keep their records and the film
        if (page.blank.length) out.push(tr(KEYS.blank, String(page.blank.length)));
        out.push(tr(KEYS.damaged, String(page.damaged.length)), tr(KEYS.kept));
        return lines(...out);
    }
    out.push(...processLines(page));
    if (page.develop.length) {
        if (page.creative) out.push(tr(KEYS.free));
        else {
            // no As shot costs next to the fallbacks: 'Missing' names what As shot lacks and each fallback's line its
            // own costs (re-walk 2026-12-13: the Russian page wrapped to ~16 lines and pushed every button off a phone)
            if (page.needs.length && !page.color && !page.bw) out.push(tr(KEYS.costs, needList(page.needs, nameOf)));
            out.push(page.missing.length ? tr(KEYS.missing, needList(page.missing, nameOf)) : tr(KEYS.ok));
        }
    }
    // what each one-tap fallback costs (they show only when 'As shot' is unaffordable, never in creative)
    if (page.color) out.push(tr(KEYS.colorCosts, needList(page.color.needs, nameOf)));
    if (page.bw) out.push(tr(KEYS.bwCosts, needList(page.bw.needs, nameOf)));
    if (page.room !== null) out.push(tr(KEYS.room, String(page.room)));
    if (page.blank.length) out.push(tr(KEYS.blank, String(page.blank.length)));
    if (page.damaged.length) out.push(tr(KEYS.damaged, String(page.damaged.length)));
    return lines(...out);
}

/**
 * The buttons of page D1, in core/darkroom.js's order.
 * @param {DarkroomPage} page
 * @returns {{ id: D1Button, text: any }[]}
 */
export function d1Buttons(page) {
    return page.buttons.map((id) => {
        switch (id) {
            case "develop":
                return { id, text: tr(KEYS.btnDevelop, String(page.develop.length)) };
            case "color":
                return { id, text: tr(KEYS.btnColor) };
            case "bw":
                return { id, text: tr(KEYS.btnBw) };
            case "change":
                return { id, text: tr(KEYS.btnChange) };
            case "negatives":
                return { id, text: tr(KEYS.btnNegatives) };
            default:
                return { id, text: tr(KEYS.btnDiscard) };
        }
    });
}

/**
 * The zoom of a per-frame code as text ('2×'), '—' when unknown.
 * @param {string} code
 */
export function zoomLabel(code) {
    const z = typeof code === "string" && code.length === 2 ? zoomFromCode(code[1]) : undefined;
    return z === undefined ? "—" : zoomText(z);
}

/**
 * [Change process or frames] (spec §8): exactly one dropdown (As shot | Black & White | Full color | Night enhancement |
 * Infrared) and one toggle per remaining frame ('Frame 3 ∙ Night view ∙ 2×', on while selected).
 * @param {DarkroomPage} page
 * @returns {{ form: ReturnType<typeof changeForm>, title: any, fields: ModalField[] }}
 */
export function changePage(page) {
    const form = changeForm(page);
    /** @type {ModalField[]} */
    const fields = [{ type: "dropdown", label: tr(KEYS.choice), items: form.choices.map(choiceName), default: Math.max(0, form.choice) }];
    for (const f of form.frames) {
        fields.push({ type: "toggle", label: tr(KEYS.frame, String(f.number), f.mode ? modeName(f.mode) : { text: "—" }, zoomLabel(f.code)), default: f.on });
    }
    return { form, title: tr(KEYS.btnChange), fields };
}

/**
 * The film chooser when the inventory holds several exposed films and none is in the hand: one button per film,
 * 'Exposed Film ∙ frames: 9 ∙ Alex'.
 * @param {{ slot: number, frames: number, by: string }[]} films
 */
export function chooserPage(films) {
    return {
        title: tr(KEYS.table),
        body: tr(KEYS.choose),
        buttons: films.map((f) => ({ slot: f.slot, text: tr(KEYS.film, String(f.frames), f.by || "—") })),
    };
}
