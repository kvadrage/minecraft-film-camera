// Film Camera — engine/capture_engine.js: area B, the capture (spec §6; phase P4).
// Owner: the capture-and-film agent (docs/engine-plan.md §2, §11 B). The logic is engine/capture_area.js and
// engine/capture_world.js (no game import, unit-tested); this file wires it into the engine:
//
//   implement("capture", { shutter })   A's reducer effect while raised: §6 steps 0–4, the job on ctx.queue, the commit
//   after.weatherChange                 the overworld's weather into the world DP filmcam:wx (the frame header's wx)
//   20 ticks after the install          the materials rule's candidate tables (core/capture_plan.js warmMaterials),
//                                       so no capture builds one inside a pixel's step
// The film side (loading, the rewind, the store-full prune and hints) is the film area of engine/film_engine.js.

import { implement } from "./registry.js";
import { MC_ENV } from "./capture_env.js";
import { filmArea } from "./film_engine.js";
import { createCaptureArea } from "./capture_area.js";
import { CAPTURE_MATERIALS } from "./capture_world.js";
import { warmMaterials } from "../core/capture_plan.js";

/** Ticks after the install before the materials rule's tables are built (out of the load's own busy ticks). */
const WARM_DELAY_TICKS = 20;

/** @type {import("./capture_area.js").CaptureArea | null} */
let area = null;

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const cap = createCaptureArea(ctx, MC_ENV, filmArea(ctx));
    area = cap;
    implement("capture", { shutter: (player, shot) => cap.shutter(player, shot) });
    ctx.on("after.weatherChange", (/** @type {any} */ ev) => cap.onWeather(ev), "B");
    if (CAPTURE_MATERIALS) ctx.later(WARM_DELAY_TICKS, () => warmMaterials(), "B warm");
}

/** E2E only (tests/e2e/scripts/e2e_capture.js): the capture area of this script instance. */
export const __captureTest = { area: () => area };
