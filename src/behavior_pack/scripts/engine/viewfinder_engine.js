// Film Camera — engine/viewfinder_engine.js: area A, the viewfinder (spec §2, §3, §4 without telephoto, §5; phase P3).
// Owner: the viewfinder agent (docs/engine-plan.md). This file only wires the real platform — the server-ui forms
// (forms.js) and the MolangVariableMap of the heat particle — into engine/vf_engine.js, which holds the whole engine
// without a @minecraft/server import (node:test drives it: tests/unit/engine_viewfinder.test.mjs).
//
// Implements (implement("viewfinder", …) inside install): raise, shutter, menu, refreshStatus, isRaised, release, fix,
// status. Keeps ctx.session(player).vf = the core/viewfinder.js reducer state, replaced after every step (the press
// engine reads it inside before-events). Calls ENGINE.capture.shutter (the shutter effect), ENGINE.film.rewindRetry
// (every lower), ENGINE.film.eject, ENGINE.viewer.tierOf / cycleTier, ENGINE.book.openChapter(player, "camera") (menu).
// Reads input only through ctx.input (the E2E seams). install() reads nothing of the world (early execution).

import { MolangVariableMap } from "@minecraft/server";
import { show, actionForm } from "../forms.js";
import { NOT_VISIBLE_TYPES } from "./ctx.js";
import { createViewfinder } from "./vf_engine.js";

/**
 * The heat particle's variables: variable.color (r, g, b in 0…1) and variable.size (spec §5, F6).
 * @param {readonly number[]} rgb
 * @param {number} size
 */
function heatVariables(rgb, size) {
    const m = new MolangVariableMap();
    m.setColorRGB("variable.color", { red: rgb[0], green: rgb[1], blue: rgb[2] });
    m.setFloat("variable.size", size);
    return m;
}

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    createViewfinder(ctx, { show, actionForm, molang: heatVariables, notVisibleTypes: NOT_VISIBLE_TYPES }).install();
}
