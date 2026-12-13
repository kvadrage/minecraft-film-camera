// Stage-0 spike: which methods a pack bound to the PRODUCTION module versions (no gametest beta dependency) sees.
// Loaded by `SPIKE_NOGT=1 spikes/stage0/run.sh` instead of spike.js; logs FILMCAM_SPIKE_API {...} once the world loads.
import * as mc from "@minecraft/server";
import * as ui from "@minecraft/server-ui";

function names(cls) {
    const out = new Set();
    for (let p = cls && cls.prototype; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const k of Object.getOwnPropertyNames(p)) if (k !== "constructor") out.add(k);
    }
    return [...out].sort();
}
mc.world.afterEvents.worldLoad.subscribe(() => {
    const pick = (cls, re) => names(cls).filter((k) => re.test(k));
    const res = {
        camera: names(mc.Camera),
        dimension: pick(mc.Dimension, /ray|light|weather|particle|sound|topmost/i),
        player: pick(mc.Player, /particle|effect|aabb|property|velocity|sprint|ground|fly|glid|swim|water|fall|climb|riding|input/i),
        entity: pick(mc.Entity, /aabb|property|override/i),
        itemStack: pick(mc.ItemStack, /dynamic|lore/i),
        block: pick(mc.Block, /light|map|component/i),
        screen: names(mc.ScreenDisplay),
        exports: Object.keys(mc).filter((k) => /Fov|Light|Weather|Map|Sign|Aabb|AABB|Override|Hud|Input/i.test(k)).sort(),
        ui: Object.keys(ui).sort(),
    };
    console.warn("FILMCAM_SPIKE_API " + JSON.stringify(res));
});
