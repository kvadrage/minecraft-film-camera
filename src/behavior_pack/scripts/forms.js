// Forms (server-ui) — the thin layer every page of the add-on goes through.
//
// Patterns verified on Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §5, §12):
//  * action forms use ONLY title + body + buttons (all text in the body): with header/label/divider a
//    button's index would depend on how a client counts elements;
//  * show() resolves `canceled` with UserBusy while the chat or another screen is open (always right after
//    a slash command on touch devices): retry every 5 ticks for up to 60 s, tell the player once;
//  * the E2E test build swaps the classes for recording fakes (useFormClasses) = the scripted player;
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
