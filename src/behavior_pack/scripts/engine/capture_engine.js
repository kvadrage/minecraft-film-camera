// Film Camera — engine/capture_engine.js: area B, the capture (spec §6; phase P4).
// Owner: the capture-and-film agent (docs/engine-plan.md §2, §11 B). The logic is engine/capture_area.js and
// engine/capture_world.js (no game import, unit-tested); this file wires it into the engine:
//
//   implement("capture", …)             shutter: A's reducer effect while raised (§6 steps 0–4, the job on ctx.queue, the
//                                       commit); farStatus: far land in the pictures, status: what the last shot cost
//                                       (both for the status page, E)
//   after.weatherChange                 the overworld's weather into the world DP filmcam:wx (the frame header's wx)
//   20 ticks after the install          the tables a photo needs once (engine/capture_world.js scheduleWarmup), a few ms a
//                                       tick, so no capture builds one inside a pixel's step
// The film side (loading, the rewind, the store-full prune and hints) is the film area of engine/film_engine.js.

import { implement } from "./registry.js";
import { MC_ENV } from "./capture_env.js";
import { filmArea } from "./film_engine.js";
import { createCaptureArea } from "./capture_area.js";
import { scheduleWarmup } from "./capture_world.js";

/** @type {import("./capture_area.js").CaptureArea | null} */
let area = null;

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const cap = createCaptureArea(ctx, MC_ENV, filmArea(ctx));
    area = cap;
    implement("capture", { shutter: (player, shot) => cap.shutter(player, shot), farStatus: (player) => cap.farStatus(player), status: () => cap.status() });
    ctx.on("after.weatherChange", (/** @type {any} */ ev) => cap.onWeather(ev), "B");
    scheduleWarmup(ctx);
}

/** E2E only (tests/e2e/scripts/e2e_capture.js): the capture area of this script instance. */
export const __captureTest = { area: () => area };
