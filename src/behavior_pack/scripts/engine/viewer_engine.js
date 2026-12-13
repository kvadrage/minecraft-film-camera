// Film Camera — engine/viewer_engine.js: area C, negatives and the snapshot viewer (spec §7 Negatives, §9; phase P5).
// Owner: the viewer-and-darkroom agent (docs/engine-plan.md §11 C).
//
// install(ctx) builds the viewers (engine/viewer_flow.js, over the forms of scripts/forms.js: the scripted player
// swaps their classes) and implements ENGINE.viewer:
//   openNegatives(player, press)  a press with an exposed film (in the air or on a plain block)
//   openSnapshot(player, press)   a press with a snapshot
//   openFrame(player, view)       area D: a full Photo Frame tapped ([Take the snapshot] first when view.canTake)
//   tierOf(player) / cycleTier(player)  the camera menu's [Picture: …] (area A); the preference filmcam:pref.tier
//   openCameraFrames(player)      v0.2, the camera menu's [View frames] (area T): the frames of the held camera's film
// The pages: engine/viewer_pages.js (pure). The darkroom (engine/darkroom_engine.js, also area C) opens the
// negatives of the film on the table through getViewer().openNegativesOf and shares damageLog (frames whose store
// record does not decode: the darkroom never plans or charges them).

import * as forms from "../forms.js";
import { implement } from "./registry.js";
import { createViewer } from "./viewer_flow.js";
import { createDamageLog } from "./darkroom_job.js";

/** @type {ReturnType<typeof createViewer> | undefined} */
let viewer;

/** The frames whose store record does not decode, world-wide, in memory: the viewers and the darkroom share it. */
export const damageLog = createDamageLog();

/** The viewers (after install), for the darkroom's [View negatives] and the E2E. */
export function getViewer() {
    return viewer;
}

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const v = createViewer(ctx, { show: forms.show, actionForm: forms.actionForm }, { damaged: damageLog });
    viewer = v;
    implement("viewer", {
        openNegatives: (player, press) => v.openNegatives(player, press),
        openSnapshot: (player, press) => v.openSnapshot(player, press),
        openFrame: (player, view) => v.openFrame(player, view),
        tierOf: (player) => v.tierOf(player),
        cycleTier: (player) => v.cycleTier(player),
        openCameraFrames: (player) => v.openCameraFrames(player),
    });
}
