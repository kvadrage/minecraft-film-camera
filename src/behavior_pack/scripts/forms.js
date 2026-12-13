// Forms (server-ui) — the thin layer every page of the add-on goes through.
//
// Patterns verified on Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §5, §12):
//  * action forms use ONLY title + body + buttons (all text in the body): with header/label/divider a
//    button's index would depend on how a client counts elements;
//  * show() resolves `canceled` with UserBusy while the chat or another screen is open (always right after
//    a slash command on touch devices): retry every 5 ticks for up to 60 s, tell the player once;
//  * the E2E test build swaps the classes for recording fakes (useFormClasses) = the scripted player — so every form
//    of the add-on is built here (actionForm, messageForm, modalForm), never with server-ui's classes directly;
//  * re-check rights before every write a form triggers, not only when a page opens.

import { system } from "@minecraft/server";
import { ActionFormData, ModalFormData, MessageFormData, FormCancelationReason } from "@minecraft/server-ui";
import { tr, NS } from "./text.js";

const REAL_UI = { ActionFormData, ModalFormData, MessageFormData };
let UI = REAL_UI;
/** @param {typeof REAL_UI | undefined} ui fakes with the same methods, or undefined for the real ones */
export function useFormClasses(ui) {
    UI = ui ?? REAL_UI;
}

const BUSY_RETRIES = 240; // × 5 ticks = 60 s
const BUSY_HINT_AFTER = 6; // then tell the player once to close the chat
const sleep = (ticks) => new Promise((r) => system.runTimeout(() => r(undefined), ticks));

/**
 * Show a form; wait while the player's screen is busy.
 * @param {any} form @param {any} player @param {(msg: string) => void} [log]
 */
export async function show(form, player, log = () => {}) {
    for (let i = 0; i < BUSY_RETRIES; i++) {
        let r;
        try {
            r = await form.show(player);
        } catch (e) {
            log(`form not shown: ${e}`);
            return undefined; // player left, server stopping, …
        }
        if (r.canceled && r.cancelationReason === FormCancelationReason.UserBusy) {
            if (i === BUSY_HINT_AFTER) {
                try {
                    player.sendMessage(tr(`${NS}.form.close_chat`));
                } catch { /* player left */ }
            }
            await sleep(5);
            continue;
        }
        return r;
    }
    return undefined;
}

/**
 * An action form: title + body + buttons, nothing else. Button labels carry no colour codes;
 * mark a current choice with the button's icon (a vanilla texture path verified in bedrock-samples).
 * @param {any} title RawMessage @param {any} body RawMessage
 * @param {{ text: any, icon?: string }[]} buttons
 */
export function actionForm(title, body, buttons) {
    const f = new UI.ActionFormData().title(title).body(body);
    for (const b of buttons) {
        if (b.icon) f.button(b.text, b.icon);
        else f.button(b.text);
    }
    return f;
}

/** A yes/no question. server-ui: button1 → selection 0, button2 → selection 1. */
export function messageForm(title, body, button1, button2) {
    return new UI.MessageFormData().title(title).body(body).button1(button1).button2(button2);
}

/**
 * @typedef {{ type: "dropdown", label: any, items: any[], default?: number }
 *   | { type: "toggle", label: any, default?: boolean }
 *   | { type: "slider", label: any, min: number, max: number, step?: number, default?: number }
 *   | { type: "text", label: any, placeholder?: any, default?: string }} ModalField
 *   label / items / placeholder: strings or RawMessages; default: the preselected value (dropdown: an item index)
 */

/**
 * A modal form (the darkroom's [Change process or frames], spec §8: one dropdown + one toggle per frame) on the same
 * swappable classes as the other forms, so the scripted player records and answers it. Only input fields, no
 * label / header / divider elements: the answer's formValues then holds exactly one value per field, in order
 * (validate it like any forged answer, e.g. core/darkroom.js parseChangeAnswer).
 * @param {any} title RawMessage
 * @param {ModalField[]} fields
 * @param {any} [submit] the submit button's text (RawMessage); the game's own "Submit" when omitted
 */
export function modalForm(title, fields, submit) {
    const f = new UI.ModalFormData().title(title);
    // options objects only when there is something in them (no explicit undefined arguments to the native builders)
    for (const x of fields) {
        if (x.type === "dropdown") {
            if (x.default === undefined) f.dropdown(x.label, x.items);
            else f.dropdown(x.label, x.items, { defaultValueIndex: x.default });
        } else if (x.type === "toggle") {
            if (x.default === undefined) f.toggle(x.label);
            else f.toggle(x.label, { defaultValue: x.default });
        } else if (x.type === "slider") {
            /** @type {{ defaultValue?: number, valueStep?: number }} */
            const o = {};
            if (x.default !== undefined) o.defaultValue = x.default;
            if (x.step !== undefined) o.valueStep = x.step;
            if (Object.keys(o).length) f.slider(x.label, x.min, x.max, o);
            else f.slider(x.label, x.min, x.max);
        } else if (x.type === "text") {
            if (x.default === undefined) f.textField(x.label, x.placeholder ?? "");
            else f.textField(x.label, x.placeholder ?? "", { defaultValue: x.default });
        } else throw new TypeError(`modalForm: unknown field type ${String(/** @type {any} */ (x).type)}`);
    }
    if (submit !== undefined) f.submitButton(submit);
    return f;
}
