// Film Camera v0.2 spike (sound) — BDS only: a simulated player, so player.playSound has a Player to play to.
// build.sh TARGET=bds adds this file and the @minecraft/server-gametest dependency (the E2E world has Beta APIs).
import { world, GameMode } from "@minecraft/server";
import * as gt from "@minecraft/server-gametest";
import { addOps } from "./sound_probe.js";

let sim;
addOps({
    sim() {
        if (sim && sim.isValid) return { already: true };
        const dim = world.getDimension("overworld");
        const s = world.getDefaultSpawnLocation();
        sim = gt.spawnSimulatedPlayer({ x: Math.floor(s.x) + 0.5, y: -60, z: Math.floor(s.z) + 0.5, dimension: dim },
            "SoundSim", GameMode.Creative);
        return { spawned: true, players: world.getPlayers().length };
    },
});
