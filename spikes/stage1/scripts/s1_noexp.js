// Stage-1 spike S1, no-experiment variant: a fresh world without experiments and a manifest without
// @minecraft/server-gametest (production-like). Prints FILMCAM_S1_NOEXP_DONE with the type lookups.
import { world, system, ItemTypes, BlockTypes, ItemStack, BlockPermutation } from "@minecraft/server";
import { STARTUP_INFO } from "./s1_startup.js";

export const ITEM_IDS = ["filmcam:camera", "filmcam:film", "filmcam:exposed_film", "filmcam:snapshot_bw", "filmcam:snapshot_color",
    "filmcam:snapshot_night", "filmcam:snapshot_ir", "filmcam:night_developer", "filmcam:ir_developer", "filmcam:darkroom_table", "filmcam:photo_frame"];
export const BLOCK_IDS = ["filmcam:darkroom_table", "filmcam:photo_frame"];
const err = (e) => String(e && e.message ? e.message : e).slice(0, 200);

world.afterEvents.worldLoad.subscribe(() => system.runTimeout(() => {
    const items = {}, blocks = {};
    for (const id of ITEM_IDS) {
        let stack;
        try { const s = new ItemStack(id); stack = { key: s.localizationKey, max: s.maxAmount }; } catch (e) { stack = "error: " + err(e); }
        items[id] = { type: !!ItemTypes.get(id), stack };
    }
    for (const id of BLOCK_IDS) {
        let perm;
        try { perm = BlockPermutation.resolve(id).getAllStates(); } catch (e) { perm = "error: " + err(e); }
        blocks[id] = { type: !!BlockTypes.get(id), states: perm };
    }
    console.warn(`FILMCAM_S1_NOEXP_DONE ${JSON.stringify({ items, blocks, startup: STARTUP_INFO })}`);
}, 20));
