// S7 player-state executors (§2 raise/restore): locks, HUD, title, FOV, fade, clearVelocity, hurt cancel, particles, sounds.
// Works on simulated players (API read-backs) and on bots (the packets are logged by the bot runner).
import { world, system, InputPermissionCategory, HudElement, HudVisibility, MolangVariableMap, EasingType } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, tryIt, sleep, vec, EVENTS, CANCEL, Y, r3 } from "./s1_core.js";

const CATS = ["Movement", "Jump", "Sneak", "Camera", "LateralMovement", "Mount", "Dismount"];
const permState = (p) => Object.fromEntries(CATS.map((c) => [c, tryIt(() => p.inputPermissions.isPermissionCategoryEnabled(InputPermissionCategory[c])).v]));
const ALL_HUD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

Object.assign(OPS, {
    s7_locks(o) {
        const p = mustPlayer(o.player);
        const res = { before: permState(p) };
        const n0 = EVENTS.length;
        res.set = ["Movement", "Jump", "Sneak"].map((c) => tryIt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory[c], false)));
        res.locked = permState(p);
        if (o.keep) return res;
        res.unset = ["Movement", "Jump", "Sneak"].map((c) => tryIt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true)));
        res.after = permState(p);
        res.events = EVENTS.slice(n0).filter((e) => e.kind === "after.inputPerm");
        // only Movement: do Jump/Sneak read as disabled too ("Movement implies the others")?
        tryIt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false));
        res.onlyMovement = permState(p);
        tryIt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true));
        return res;
    },
    s7_unlock(o) {
        const p = mustPlayer(o.player);
        ["Movement", "Jump", "Sneak"].forEach((c) => tryIt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory[c], true)));
        return permState(p);
    },

    s7_hud(o) {
        const p = mustPlayer(o.player);
        const sd = p.onScreenDisplay;
        const res = { before: tryIt(() => sd.getHiddenHudElements()).v };
        const H = ALL_HUD.filter((e) => e !== HudElement.TouchControls && !(res.before ?? []).includes(e));
        res.hide = tryIt(() => sd.setHudVisibility(HudVisibility.Hide, H));
        res.hidden = tryIt(() => sd.getHiddenHudElements()).v;
        res.forced = Object.fromEntries([4, 5, 11, 3].map((e) => [e, tryIt(() => sd.isForcedHidden(e)).v]));
        if (o.keep) return res;
        res.reset = tryIt(() => sd.setHudVisibility(HudVisibility.Reset, H));
        res.afterReset = tryIt(() => sd.getHiddenHudElements()).v;
        // a foreign hide (another add-on hid Crosshair before us) survives our Reset of our own list
        tryIt(() => sd.setHudVisibility(HudVisibility.Hide, [HudElement.Crosshair]));
        const before2 = sd.getHiddenHudElements();
        const H2 = ALL_HUD.filter((e) => e !== HudElement.TouchControls && !before2.includes(e));
        sd.setHudVisibility(HudVisibility.Hide, H2);
        sd.setHudVisibility(HudVisibility.Reset, H2);
        res.foreignKept = sd.getHiddenHudElements();
        sd.setHudVisibility(HudVisibility.Reset, [HudElement.Crosshair]);
        res.hideAllExcept = tryIt(() => { sd.hideAllExcept([HudElement.TouchControls]); const h = sd.getHiddenHudElements(); sd.resetHudElementsVisibility(); return h; });
        return res;
    },

    async s7_title(o) {
        const p = mustPlayer(o.player);
        const sd = p.onScreenDisplay;
        const res = {};
        for (const code of ["§f§c§1", "§f§c§2", "§f§c§3"]) res[code] = tryIt(() => sd.setTitle(code, { fadeInDuration: 0, stayDuration: 12000, fadeOutDuration: 0 }));
        await sleep(2);
        res.hide = tryIt(() => sd.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }));
        res.stay36000 = tryIt(() => sd.setTitle("§f§c§1", { fadeInDuration: 0, stayDuration: 36000, fadeOutDuration: 0 }));
        res.stayBig = tryIt(() => sd.setTitle("x", { fadeInDuration: 0, stayDuration: 2 ** 31, fadeOutDuration: 0 }));
        res.stayNeg = tryIt(() => sd.setTitle("x", { fadeInDuration: 0, stayDuration: -1, fadeOutDuration: 0 }));
        res.stayFrac = tryIt(() => sd.setTitle("x", { fadeInDuration: 0, stayDuration: 2.5, fadeOutDuration: 0 }));
        res.missingField = tryIt(() => sd.setTitle("x", { stayDuration: 20 }));
        res.empty = tryIt(() => sd.setTitle(""));
        res.final = tryIt(() => sd.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }));
        res.actionbar = tryIt(() => sd.setActionBar({ rawtext: [{ text: "2× ∙ " }, { translate: "filmcam.mode.night" }] }));
        return res;
    },

    async s7_fov(o) {
        const p = mustPlayer(o.player);
        const res = {};
        const lin = { easeTime: 0.15, easeType: EasingType.Linear };
        for (const f of o.fovs ?? [70, 50.05, 38.59, 30, 110]) { res["fov" + f] = tryIt(() => p.camera.setFov({ fov: f, easeOptions: lin })); await sleep(o.gap ?? 4); }
        res.fov29 = tryIt(() => p.camera.setFov({ fov: 29.9 }));
        res.fov111 = tryIt(() => p.camera.setFov({ fov: 110.1 }));
        res.noArg = tryIt(() => p.camera.setFov());
        res.emptyObj = tryIt(() => p.camera.setFov({}));
        res.noEaseType = tryIt(() => p.camera.setFov({ fov: 60, easeOptions: { easeTime: 0.25 } }));
        await sleep(o.gap ?? 4);
        res.clearCmd = tryIt(() => p.runCommand("camera @s fov_clear").successCount);
        await sleep(o.gap ?? 4);
        res.cameraClear = tryIt(() => p.camera.clear());
        return res;
    },

    async s7_fade(o) {
        const p = mustPlayer(o.player);
        const res = {};
        res.shutter = tryIt(() => p.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 }, fadeTime: { fadeInTime: 0.1, holdTime: 0.05, fadeOutTime: 0.35 } }));
        await sleep(15);
        res.over10s = tryIt(() => p.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 }, fadeTime: { fadeInTime: 11, holdTime: 0.05, fadeOutTime: 0.35 } }));
        res.color2 = tryIt(() => p.camera.fade({ fadeColor: { red: 2, green: 0, blue: 0 }, fadeTime: { fadeInTime: 0.1, holdTime: 0.05, fadeOutTime: 0.35 } }));
        res.noTime = tryIt(() => p.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 } }));
        return res;
    },

    async s7_velocity(o) {
        const p = mustPlayer(o.player);
        const res = {};
        res.knock = tryIt(() => p.applyKnockback({ x: 2, z: 0 }, 0.4));
        await sleep(1);
        res.velBefore = vec(p.getVelocity());
        res.clear = tryIt(() => p.clearVelocity());
        res.velAfter = vec(p.getVelocity());
        await sleep(1);
        res.velNextTick = vec(p.getVelocity());
        res.impulse = tryIt(() => p.applyImpulse({ x: 1, y: 0, z: 0 }));
        return res;
    },

    /** a raised attacker's hits are cancelled in world.beforeEvents.entityHurt (victim = a cow or another player) */
    async s7_hurt(o) {
        const a = mustPlayer(o.attacker);
        const d = dim();
        const res = {};
        const victim = o.victim ? mustPlayer(o.victim) : d.spawnEntity("minecraft:cow", { x: a.location.x + 1.5, y: a.location.y, z: a.location.z });
        await sleep(5);
        a.lookAtEntity?.(victim);
        const hp = () => tryIt(() => victim.getComponent("minecraft:health").currentValue).v;
        res.hp0 = hp();
        CANCEL.hurtFrom = new Set([a.name]);
        const n0 = EVENTS.length;
        res.attack1 = tryIt(() => a.attackEntity(victim));
        await sleep(15);
        res.hp1 = hp();
        CANCEL.hurtFrom = new Set();
        res.attack2 = tryIt(() => a.attackEntity(victim));
        await sleep(15);
        res.hp2 = hp();
        res.events = EVENTS.slice(n0).filter((e) => e.kind.includes("entityHurt"));
        if (!o.victim) tryIt(() => victim.remove());
        return res;
    },

    /** particle for one viewer vs for the dimension; sounds via dimension.playSound and player.playSound */
    s7_particle(o) {
        const p = mustPlayer(o.player);
        const at = { x: p.location.x + 2, y: p.location.y + 1, z: p.location.z };
        const m = new MolangVariableMap();
        m.setColorRGB("variable.color", { red: 1, green: 0.45, blue: 0.05 });
        m.setFloat("variable.size", 0.3);
        return {
            viewer: tryIt(() => p.spawnParticle("filmcam:heat", at, m)),
            dimension: o.dimToo ? tryIt(() => dim().spawnParticle("minecraft:basic_flame_particle", at)) : undefined,
            unknown: tryIt(() => p.spawnParticle("filmcam:does_not_exist", at)),
        };
    },
    s7_sound(o) {
        const p = mustPlayer(o.player);
        const at = p.location;
        const out = {};
        for (const s of o.sounds ?? ["camera.take_picture", "random.click", "item.spyglass.use", "item.spyglass.stop_using", "crossbow.loading.end", "ui.cartography_table.take_result", "block.itemframe.add_item", "block.itemframe.remove_item", "filmcam.no_such_sound"]) {
            out[s] = o.mode === "player" ? tryIt(() => p.playSound(s, { volume: 0.7, pitch: 1 })) : tryIt(() => dim().playSound(s, at, { volume: 0.7 }));
        }
        return out;
    },

    /** the whole raise → restore sequence of §2, for packet capture on a bot */
    async s7_raise(o) {
        const p = mustPlayer(o.player);
        const res = {};
        res.locks = OPS.s7_locks({ player: o.player, keep: true }).locked;
        res.vel = tryIt(() => p.clearVelocity());
        res.hud = OPS.s7_hud({ player: o.player, keep: true }).hidden;
        res.fov = tryIt(() => p.camera.setFov({ fov: 70, easeOptions: { easeTime: 0.15, easeType: EasingType.Linear } }));
        res.title = tryIt(() => p.onScreenDisplay.setTitle("§f§c§2", { fadeInDuration: 0, stayDuration: 12000, fadeOutDuration: 0 }));
        res.nv = tryIt(() => p.addEffect("night_vision", 600, { amplifier: 0, showParticles: false }));
        res.sound = tryIt(() => p.playSound("item.spyglass.use"));
        await sleep(o.hold ?? 20);
        // restore
        res.r_clear = tryIt(() => p.camera.clear());
        res.r_fov = tryIt(() => p.runCommand("camera @s fov_clear").successCount);
        res.r_nv = tryIt(() => p.removeEffect("night_vision"));
        res.r_title = tryIt(() => p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }));
        res.r_hud = tryIt(() => p.onScreenDisplay.setHudVisibility(HudVisibility.Reset, ALL_HUD.filter((e) => e !== 3)));
        res.r_locks = OPS.s7_unlock({ player: o.player });
        res.r_sound = tryIt(() => p.playSound("item.spyglass.stop_using"));
        return res;
    },
});
