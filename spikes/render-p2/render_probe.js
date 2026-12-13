// P2 RENDER probe for Film Camera — throwaway, never part of the shipped pack (spikes/render-p2/FINDINGS.md).
// spikes/render-p2/build.sh puts it into .build/bp (src/behavior_pack + this file + probe_pic.js + an entry that
// imports main.js and this file); the RP is src/resource_pack as it is. Runs in tools/client-emu/scene.sh's scene.
// Console: `scriptevent filmcam_r:op {"op":"…",…}` → one log line `FILMCAM_R {…}`. Acts on the first player.
// Ops: who, give, slot, vf, clear, title, fine, simple, text, form, place, at, look, heat, cmd.
import { world, system, ItemStack, BlockPermutation, MolangVariableMap, HudElement, HudVisibility } from "@minecraft/server";
import { VF_CODE, VF_TITLE_OPTIONS, TITLE_CLEAR, TITLE_CLEAR_OPTIONS, fineTitle } from "./core/ui_codes.js";
import { captionCard, shortCaption } from "./core/caption.js";
import { heatOf, entitySpawns, markerColor, PARTICLE_ID } from "./core/thermal.js";
import { tr } from "./text.js";
import { actionForm, show } from "./forms.js";
import { HEADER, fineBody, simpleBody } from "./probe_pic.js";

const say = (o) => console.warn("FILMCAM_R " + JSON.stringify(o));
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const P = () => world.getPlayers()[0];
const r1 = (v) => Math.round(v * 10) / 10;
const vec = (v) => ({ x: r1(v.x), y: r1(v.y), z: r1(v.z) });
const hex = (s) => [...s].map((c) => (c.codePointAt(0) ?? 0).toString(16)).join(" ");

/** All 12 items: the first 9 land in the hotbar. */
const ITEMS = [
    ["filmcam:camera", 1], ["filmcam:film", 8], ["filmcam:exposed_film", 1], ["filmcam:snapshot_color", 1],
    ["filmcam:night_developer", 3], ["filmcam:ir_developer", 3], ["filmcam:darkroom_table", 4], ["filmcam:photo_frame", 8],
    ["filmcam:handbook", 1], ["filmcam:snapshot_bw", 1], ["filmcam:snapshot_night", 1], ["filmcam:snapshot_ir", 1],
];
/** Spec §2 raise step 4: every HUD element except TouchControls. */
const HIDE = [
    HudElement.PaperDoll, HudElement.Armor, HudElement.ToolTips, HudElement.Crosshair, HudElement.Hotbar, HudElement.Health,
    HudElement.ProgressBar, HudElement.Hunger, HudElement.AirBubbles, HudElement.HorseHealth, HudElement.StatusEffects,
    HudElement.ItemText,
];
/** Viewer buttons (spec §9), most used first. */
const pictureBtn = (tier) => tr("filmcam.msg.menu.btn.picture", tr(`filmcam.tier.${tier}`));
const BUTTONS = {
    negatives: (tier) => [tr("filmcam.msg.viewer.btn.next"), tr("filmcam.msg.viewer.btn.prev"), tr("filmcam.msg.viewer.btn.details"), pictureBtn(tier)],
    frame: (tier) => [tr("filmcam.msg.viewer.btn.take"), tr("filmcam.msg.viewer.btn.details"), pictureBtn(tier)],
    snapshot: (tier) => [tr("filmcam.msg.viewer.btn.details"), pictureBtn(tier)],
};
const viewerTitle = (process = "color") => tr("filmcam.msg.viewer.title", "3", "12", tr(`filmcam.process.${process}`), tr("filmcam.mode.plain"));

/** Shows an ActionForm through forms.js (UserBusy retry) and logs how it closed. */
function present(p, tag, title, body, kind, tier) {
    const make = BUTTONS[kind] ?? BUTTONS.negatives;
    const form = actionForm(title, body, make(tier).map((text) => ({ text })));
    show(form, p, (m) => say({ tag, log: m })).then((r) => {
        say({ tag, closed: r === undefined ? "none" : r.canceled ? `canceled ${String(r.cancelationReason)}` : `selection ${String(r.selection)}` });
    });
}

let site; // the courtyard origin of the last `place`
let heatJob;

const OPS = {
    who() {
        const p = P();
        if (!p) return "no player";
        return { name: "(player)", loc: vec(p.location), rot: p.getRotation(), gm: p.getGameMode(), perm: p.playerPermissionLevel, slot: p.selectedSlotIndex, site: site ?? null };
    },
    /** The 12 filmcam items into slots 0–11 (clear: empty the inventory first). */
    give(o) {
        const p = P(), inv = p.getComponent("minecraft:inventory").container;
        if (o.clear) inv.clearAll();
        ITEMS.forEach(([id, n], i) => inv.setItem(i, new ItemStack(id, n)));
        p.selectedSlotIndex = o.slot ?? 0;
        return ITEMS.map(([id]) => id.slice(8));
    },
    slot(o) { P().selectedSlotIndex = o.i ?? 0; return o.i ?? 0; },
    /** Overlay: setTitle(VF_CODE[mode], VF_TITLE_OPTIONS); hud: also hide the HUD (raise step 4); nv: night vision. */
    vf(o) {
        const p = P(), code = VF_CODE[o.mode];
        if (!code) return `unknown mode ${o.mode}`;
        p.onScreenDisplay.setTitle(code, VF_TITLE_OPTIONS);
        if (o.hud) p.onScreenDisplay.setHudVisibility(HudVisibility.Hide, HIDE);
        if (o.nv && o.mode !== "plain") p.addEffect("night_vision", 12000, { amplifier: 0, showParticles: false });
        if (o.nv === false || o.mode === "plain") p.removeEffect("night_vision");
        return { mode: o.mode, code: hex(code), hud: !!o.hud, nv: !!o.nv };
    },
    /** setTitle(TITLE_CLEAR, TITLE_CLEAR_OPTIONS) (restore step 4); also resets our HUD hide and night vision. */
    clear(o) {
        const p = P();
        p.onScreenDisplay.setTitle(TITLE_CLEAR, TITLE_CLEAR_OPTIONS);
        if (o.hud !== false) p.onScreenDisplay.setHudVisibility(HudVisibility.Reset, HIDE);
        if (o.nv !== false) p.removeEffect("night_vision");
        return { code: hex(TITLE_CLEAR) };
    },
    /** Any HUD title (text as given). */
    title(o) {
        P().onScreenDisplay.setTitle(o.text, { fadeInDuration: 0, stayDuration: o.stay ?? 200, fadeOutDuration: 0 });
        return { code: hex(o.text) };
    },
    /** Fine viewer: title ui_codes.fineTitle(caption) (caption "raw" = the viewer's RawMessage title), body = fine rows. */
    fine(o) {
        const p = P(), process = o.process ?? "color";
        const caption = o.caption === "raw" ? viewerTitle(process) : o.caption === "short" ? shortCaption(HEADER, process) : (o.caption ?? "Test caption");
        const title = fineTitle(caption, o.exact === true);
        const body = fineBody(process);
        present(p, "fine", title, body, o.kind ?? "negatives", "fine");
        return { title: typeof title === "string" ? hex(title) : "rawtext", chars: body.length, lines: body.split("\n").length };
    },
    /** Simple viewer: the plain-form F6 picture (36×27). */
    simple(o) {
        const p = P(), process = o.process ?? "color", body = simpleBody(process);
        present(p, "simple", o.title ?? viewerTitle(process), body, o.kind ?? "negatives", "simple");
        return { chars: body.length, lines: body.split("\n").length };
    },
    /** Text tier: the caption card. */
    text(o) {
        const p = P(), process = o.process ?? "color";
        present(p, "text", o.title ?? viewerTitle(process), captionCard(HEADER, { process }), o.kind ?? "snapshot", "text");
        return "shown";
    },
    /** Any title over the fine body (the '%.Ns' tests). */
    form(o) {
        present(P(), "form", o.title, o.body ?? fineBody(o.process ?? "color"), o.kind ?? "snapshot", "fine");
        return { title: typeof o.title === "string" ? hex(o.title) : "rawtext" };
    },
    /**
     * A courtyard around the player (origin = the player's block): four stone walls 5 wide × 3 high at distance r
     * (default 5), each with Photo Frames on its inner side at eye row y+1 in pic states 0–4 (S wall: face north,
     * N wall: south, E wall: west, W wall: east — all 20 permutations), a Darkroom Table on the ground at (3, 0, 3)
     * and one floating at (-3, 2, 3) (its bottom face).
     */
    place(o) {
        const p = P(), d = p.dimension, R = o.r ?? 5;
        const O = { x: Math.floor(p.location.x), y: Math.floor(p.location.y), z: Math.floor(p.location.z) };
        site = O;
        const at = (x, y, z) => ({ x: O.x + x, y: O.y + y, z: O.z + z });
        d.runCommand(`fill ${O.x - R - 2} ${O.y} ${O.z - R - 2} ${O.x + R + 2} ${O.y + 5} ${O.z + R + 2} air`);
        const walls = [
            { face: "north", wall: (i) => [i, R], cell: (i) => [i, R - 1] },
            { face: "south", wall: (i) => [i, -R], cell: (i) => [i, -R + 1] },
            { face: "west", wall: (i) => [R, i], cell: (i) => [R - 1, i] },
            { face: "east", wall: (i) => [-R, i], cell: (i) => [-R + 1, i] },
        ];
        const errors = [];
        for (const w of walls) {
            for (let i = -2; i <= 2; i++) {
                const [wx, wz] = w.wall(i), [cx, cz] = w.cell(i);
                for (let y = 0; y < 3; y++) d.setBlockType(at(wx, y, wz), "minecraft:stone");
                try {
                    d.getBlock(at(cx, 1, cz)).setPermutation(BlockPermutation.resolve("filmcam:photo_frame", { "minecraft:block_face": w.face, "filmcam:pic": i + 2 }));
                } catch (e) { errors.push(`${w.face} ${i + 2}: ${err(e)}`); }
            }
        }
        d.setBlockType(at(3, 0, 3), "filmcam:darkroom_table");
        d.setBlockType(at(-3, 2, 3), "filmcam:darkroom_table");
        p.teleport({ x: O.x + 0.5, y: O.y, z: O.z + 0.5 }, { rotation: { x: 0, y: 0 } });
        return { origin: O, r: R, errors };
    },
    /** Teleport relative to the courtyard origin (or the player's block), with a rotation. */
    at(o) {
        const p = P(), O = site ?? { x: Math.floor(p.location.x), y: Math.floor(p.location.y), z: Math.floor(p.location.z) };
        const loc = { x: O.x + (o.x ?? 0) + 0.5, y: O.y + (o.y ?? 0), z: O.z + (o.z ?? 0) + 0.5 };
        p.teleport(loc, { rotation: { x: o.pitch ?? 0, y: o.yaw ?? 0 } });
        return vec(loc);
    },
    look(o) { P().setRotation({ x: o.pitch ?? 0, y: o.yaw ?? 0 }); return "ok"; },
    /**
     * Heat markers for this player only (spec §5, F6): every `every` ticks, filmcam:heat particles coloured with
     * MolangVariableMap.setColorRGB('variable.color') — a row of the four heat-class swatches 5 blocks ahead
     * (cold, warm, player, hot from left to right) and, like the thermal view, 1–4 points inside each nearby mob's
     * AABB. mobs: also spawn a cow and a pig 6 blocks ahead first.
     */
    heat(o) {
        if (heatJob !== undefined) { system.clearRun(heatJob); heatJob = undefined; }
        if (!o.on) return "off";
        const p0 = P(), eye = p0.getHeadLocation(), dir = p0.getViewDirection();
        const f = { x: dir.x, z: dir.z }, fl = Math.hypot(f.x, f.z) || 1;
        f.x /= fl; f.z /= fl;
        const right = { x: -f.z, z: f.x };
        const ahead = (dist, side, up) => ({ x: eye.x + f.x * dist + right.x * side, y: eye.y + up, z: eye.z + f.z * dist + right.z * side });
        if (o.mobs) {
            for (const [t, side] of [["minecraft:cow", -1.5], ["minecraft:pig", 1.5]]) {
                try { p0.dimension.spawnEntity(t, { ...ahead(6, side, 0), y: Math.floor(p0.location.y) }); } catch (e) { say({ spawnError: err(e) }); }
            }
        }
        const swatches = ["cold", "warm", "player", "hot"].map((heat, k) => ({ heat, loc: ahead(5, (k - 1.5) * 0.9, 0.6) }));
        let seed = 1;
        const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        heatJob = system.runInterval(() => {
            const p = P();
            if (!p) return;
            const m = new MolangVariableMap();
            for (const s of swatches) {
                const c = markerColor(s.heat);
                m.setColorRGB("variable.color", { red: c[0], green: c[1], blue: c[2] });
                m.setFloat("variable.size", 0.35);
                try { p.spawnParticle(PARTICLE_ID, s.loc, m); } catch { /* unloaded */ }
            }
            for (const e of p.dimension.getEntities({ location: p.location, maxDistance: 24 })) {
                if (e.id === p.id || e.typeId === "minecraft:armor_stand" || !e.getComponent("minecraft:health")) continue;
                let box;
                try { box = e.getAABB(); } catch { continue; }
                for (const s of entitySpawns(heatOf({ typeId: e.typeId }), box, rng)) {
                    m.setColorRGB("variable.color", { red: s.rgb[0], green: s.rgb[1], blue: s.rgb[2] });
                    m.setFloat("variable.size", s.size);
                    try { p.spawnParticle(PARTICLE_ID, { x: s.x, y: s.y, z: s.z }, m); } catch { /* unloaded */ }
                }
            }
        }, o.every ?? 3);
        return { swatches: swatches.map((s) => s.heat) };
    },
    /** A command as the player (time, weather, gamemode …). */
    cmd(o) { return P().runCommand(o.c).successCount; },
};

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_r:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: `bad json ${err(e)}` }); return; }
    system.run(() => {
        try {
            const fn = OPS[o.op];
            if (!fn) { say({ op: o.op, error: "unknown op" }); return; }
            if (o.op !== "who" && !P()) { say({ op: o.op, result: "no player" }); return; }
            say({ op: o.op, result: fn(o) });
        } catch (e) { say({ op: o.op, error: err(e) }); }
    });
});
world.afterEvents.worldLoad.subscribe(() => console.warn("FILMCAM_R_LOADED"));
