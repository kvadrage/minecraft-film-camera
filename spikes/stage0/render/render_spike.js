// Stage-0 RENDER spike for Film Camera — throwaway, never part of the shipped pack (docs/DESIGN.md, "Этап 0").
// Runs in the rendering scene (tools/client-emu/scene.sh with SCENE_BP_DIR/SCENE_RP_DIR from spikes/stage0/render/build.sh)
// next to main.js. Console: `scriptevent filmcam_r:op {"op":"…",…}` → log `FILMCAM_R {…}`. Acts on the first player.
import { world, system, HudElement, InputPermissionCategory, MolangVariableMap, TextPrimitive } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

const say = (o) => console.warn("FILMCAM_R " + JSON.stringify(o));
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const P = () => world.getPlayers()[0];
const PALETTE16 = [
    [16, 16, 20], [70, 70, 75], [128, 128, 128], [190, 190, 190], [245, 245, 245], [120, 168, 255],
    [40, 90, 220], [40, 80, 30], [110, 170, 70], [110, 75, 45], [200, 170, 110], [200, 50, 40],
    [230, 140, 40], [240, 220, 60], [240, 160, 170], [130, 60, 170],
];
const CODES = { normal: "§f§c§1", nv: "§f§c§2", ir: "§f§c§3", w43: "§f§c§4", w43nv: "§f§c§5", w43ir: "§f§c§6" };
const PAL16S = [[16, 16, 18], [64, 64, 68], [128, 128, 128], [192, 192, 192], [245, 245, 245], [34, 80, 30], [80, 150, 50], [150, 210, 90], [30, 50, 150], [120, 170, 250], [110, 75, 45], [215, 195, 140], [120, 50, 160], [190, 40, 40], [230, 130, 40], [240, 220, 60]];
const near16s = (c) => { let bi = 0, bd = Infinity; PAL16S.forEach((p, i) => { const d = (p[0] - c[0]) ** 2 * 0.3 + (p[1] - c[1]) ** 2 * 0.59 + (p[2] - c[2]) ** 2 * 0.11; if (d < bd) { bd = d; bi = i; } }); return bi; };
const ch = (cp) => String.fromCharCode(cp);
let heatJob;
let lastPhoto;

// A rough block colour table for the spike only (the product gets a full generated table).
const BLOCK = {
    "minecraft:stone": [125, 125, 125], "minecraft:sand": [219, 207, 163], "minecraft:dirt": [134, 96, 67],
    "minecraft:oak_log": [109, 85, 50], "minecraft:glass": null, "minecraft:lava": [207, 92, 20], "minecraft:torch": [255, 210, 80],
    "minecraft:campfire": [230, 120, 40], "minecraft:magma": [140, 60, 20], "minecraft:bedrock": [60, 60, 60],
    "minecraft:oak_planks": [162, 130, 78], "minecraft:cobblestone": [110, 110, 110], "minecraft:snow": [250, 250, 250],
};
const WOOL = { white: [234, 236, 237], red: [161, 39, 35], orange: [240, 118, 19], yellow: [248, 198, 39], lime: [112, 185, 25], light_blue: [58, 175, 217], blue: [53, 57, 157], purple: [121, 42, 172], magenta: [189, 68, 179], black: [21, 21, 26] };
const MOB = { "minecraft:cow": [70, 50, 40], "minecraft:pig": [240, 160, 160], "minecraft:sheep": [235, 235, 235], "minecraft:villager_v2": [150, 100, 70], "minecraft:player": [60, 90, 160], "minecraft:zombie": [60, 120, 70], "minecraft:armor_stand": [170, 140, 100] };
function blockColor(b) {
    const mc = b.getComponent("minecraft:map_color");
    if (mc) { const c = mc.tintedColor; return [c.red * 255, c.green * 255, c.blue * 255]; }
    const w = /^minecraft:(\w+)_wool$/.exec(b.typeId);
    if (w && WOOL[w[1]]) return WOOL[w[1]];
    if (b.typeId in BLOCK) return BLOCK[b.typeId];
    return [150, 150, 150];
}
const nearest = (c) => { let bi = 0, bd = Infinity; PALETTE16.forEach((p, i) => { const d = (p[0] - c[0]) ** 2 * 0.3 + (p[1] - c[1]) ** 2 * 0.59 + (p[2] - c[2]) ** 2 * 0.11; if (d < bd) { bd = d; bi = i; } }); return bi; };

/** Ray photo w×h from the player's eye; returns palette indices. Glass is see-through (re-cast behind it). */
function shoot(p, w, h, fov, maxD, raw) {
    const d = p.dimension, eye = p.getHeadLocation(), rot = p.getRotation();
    const yaw = (rot.y * Math.PI) / 180, pitch = (rot.x * Math.PI) / 180;
    const fwd = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
    const right = norm({ x: -Math.cos(yaw), y: 0, z: -Math.sin(yaw) }), up = cross(right, fwd);
    const th = Math.tan((fov * Math.PI) / 360), aspect = w / h;
    const ents = d.getEntities({ location: eye, maxDistance: maxD }).filter((e) => e.id !== p.id).map((e) => {
        let box; try { box = e.getAABB(); } catch { box = undefined; }
        const c = box ? box.center : e.location, x = box ? box.extent : { x: 0.3, y: 0.9, z: 0.3 };
        const cy = box ? c.y : e.location.y + 0.9;
        return { min: { x: c.x - x.x, y: cy - x.y, z: c.z - x.z }, max: { x: c.x + x.x, y: cy + x.y, z: c.z + x.z }, color: MOB[e.typeId] ?? [200, 60, 200] };
    });
    const t = world.getTimeOfDay(), k = t < 12000 ? 1 : t < 13000 ? 1 - (t - 12000) / 1000 : t < 23000 ? 0 : (t - 23000) / 1000;
    const sky = mix([10, 12, 30], [120, 168, 255], k);
    const out = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const sx = ((i + 0.5) / w * 2 - 1) * th * aspect, sy = (1 - (j + 0.5) / h * 2) * th;
        const dir = norm({ x: fwd.x + right.x * sx + up.x * sy, y: fwd.y + right.y * sx + up.y * sy, z: fwd.z + right.z * sx + up.z * sy });
        let color = sky, dist = Infinity, from = eye, travelled = 0;
        for (let hop = 0; hop < 4; hop++) {
            let hit;
            try { hit = d.getBlockFromRay(from, dir, { maxDistance: maxD - travelled, includeLiquidBlocks: true }); } catch { hit = undefined; }
            if (!hit) break;
            const b = hit.block, loc = { x: b.location.x + hit.faceLocation.x, y: b.location.y + hit.faceLocation.y, z: b.location.z + hit.faceLocation.z };
            const c = blockColor(b);
            if (c === null) { from = { x: loc.x + dir.x * 1.01, y: loc.y + dir.y * 1.01, z: loc.z + dir.z * 1.01 }; travelled = len(sub(from, eye)); continue; }
            dist = len(sub(loc, eye));
            const shade = { Up: 1, Down: 0.55, North: 0.8, South: 0.8, East: 0.65, West: 0.65 }[hit.face] ?? 0.8;
            color = c.map((v) => v * shade);
            break;
        }
        for (const e of ents) { const tt = rayBox(eye, dir, e.min, e.max); if (tt !== null && tt < dist) { dist = tt; color = e.color; } }
        if (dist !== Infinity) color = mix(color, sky, Math.min(1, Math.max(0, (dist - maxD * 0.55) / (maxD * 0.45))));
        out.push(raw ? near256(color) : nearest(color));
    }
    return out;
}

const PAL256 = (() => { const lv = [0, 51, 102, 153, 204, 255], p = []; for (const r of lv) for (const g of lv) for (const b of lv) p.push([r, g, b]); for (let i = 0; i < 40; i++) { const v = Math.round(8 + i * 6.2); p.push([v, v, v]); } return p; })();
function near256(c) { let bi = 0, bd = Infinity; PAL256.forEach((p, i) => { const d = (p[0] - c[0]) ** 2 * 0.3 + (p[1] - c[1]) ** 2 * 0.59 + (p[2] - c[2]) ** 2 * 0.11; if (d < bd) { bd = d; bi = i; } }); return bi; }
const GRAY4 = [[20, 20, 22], [95, 95, 100], [170, 170, 172], [240, 240, 240]];
function encode(px, w, h, enc) {
    const rows = [];
    if (enc === "e8") { // 2x2 greys
        const g = (i) => { const c = PALETTE16[i], l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; return l < 58 ? 0 : l < 133 ? 1 : l < 205 ? 2 : 3; };
        for (let j = 0; j + 1 < h; j += 2) { let s = ""; for (let i = 0; i + 1 < w; i += 2) s += ch(0xe800 + g(px[j * w + i]) * 64 + g(px[j * w + i + 1]) * 16 + g(px[(j + 1) * w + i]) * 4 + g(px[(j + 1) * w + i + 1])); rows.push(s); }
        return rows;
    }
    if (/^e[567]$/.test(enc)) {
        const base = { e5: 0xe500, e6: 0xe600, e7: 0xe700 }[enc];
        for (let j = 0; j + 1 < h; j += 2) { let s = ""; for (let i = 0; i < w; i++) s += ch(base + px[j * w + i] * 16 + px[(j + 1) * w + i]); rows.push(s); }
        return rows;
    }
    if (enc === "single") {
        for (let j = 0; j < h; j++) { let s = ""; for (let i = 0; i < w; i++) s += ch(0xe200 + px[j * w + i]); rows.push(s); }
    } else {
        const base = enc === "half" ? 0xe300 : 0xe400;
        for (let j = 0; j + 1 < h; j += 2) { let s = ""; for (let i = 0; i < w; i++) s += ch(base + px[j * w + i] * 16 + px[(j + 1) * w + i]); rows.push(s); }
    }
    return rows;
}

function show(p, title, body) {
    const f = new ActionFormData().title(title).body(body).button("OK");
    const tryShow = (n) => f.show(p).then((r) => { if (r.canceled && r.cancelationReason === "UserBusy" && n > 0) system.runTimeout(() => tryShow(n - 1), 10); });
    tryShow(20);
}

const OPS = {
    who: () => { const p = P(); return p ? { name: "(player)", loc: vec(p.location), rot: p.getRotation(), fov: typeof p.camera.setFov } : "no player"; },
    /** Viewfinder overlay by the title text (JSON UI), NV/IR effects, HUD hiding, movement lock. */
    vf(o) {
        const p = P(), mode = o.mode;
        if (mode === "off") {
            p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 });
            p.removeEffect("night_vision");
            p.onScreenDisplay.resetHudElementsVisibility();
            p.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true);
            return "off";
        }
        p.onScreenDisplay.setTitle(CODES[mode], { fadeInDuration: 0, stayDuration: 20 * 60 * 30, fadeOutDuration: 0 });
        if (/nv|ir/.test(mode)) p.addEffect("night_vision", 20 * 60 * 30, { amplifier: 0, showParticles: false });
        else p.removeEffect("night_vision");
        if (o.hud !== false) p.onScreenDisplay.hideAllExcept([HudElement.TouchControls]);
        if (o.lock !== false) p.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false);
        return mode;
    },
    title(o) { P().onScreenDisplay.setTitle(o.text, { fadeInDuration: 0, stayDuration: o.stay ?? 200, fadeOutDuration: 0 }); return "ok"; },
    fov(o) {
        const p = P();
        if (o.clear) { p.runCommand("camera @s fov_clear"); return "clear"; }
        if (o.api && typeof p.camera.setFov === "function") {
            try { p.camera.setFov({ fov: o.fov, easeOptions: { easeTime: o.ease ?? 0.25 } }); return "api ok"; } catch (e) { return "api error: " + err(e); }
        }
        return p.runCommand(`camera @s fov_set ${o.fov} ${o.ease ?? 0.25} linear`).successCount;
    },
    /** Heat markers for this player only: particles inside every nearby entity's box, every 3 ticks. */
    heat(o) {
        if (heatJob !== undefined) { system.clearRun(heatJob); heatJob = undefined; }
        if (!o.on) return "off";
        heatJob = system.runInterval(() => {
            const p = P(); if (!p) return;
            for (const e of p.dimension.getEntities({ location: p.location, maxDistance: o.radius ?? 32 })) {
                if (e.id === p.id || !e.getComponent("minecraft:health") || e.typeId === "minecraft:armor_stand") continue;
                let box; try { box = e.getAABB(); } catch { continue; }
                const hot = e.typeId === "minecraft:player" ? { red: 1, green: 1, blue: 0.85 } : { red: 1, green: 0.45, blue: 0.05 };
                const m = new MolangVariableMap(); m.setColorRGB("variable.color", hot); m.setFloat("variable.size", o.size ?? 0.45);
                const c = box.center, x = box.extent;
                for (let a = -1; a <= 1; a++) for (let b = -2; b <= 2; b++) {
                    try { p.spawnParticle("filmcam:heat", { x: c.x + a * x.x * 0.6, y: c.y + b * x.y * 0.4, z: c.z + a * x.z * 0.6 }, m); } catch { /* unloaded */ }
                }
            }
        }, o.every ?? 3);
        return "on";
    },
    /** Telephoto test: a free camera pushed d blocks ahead along the view, re-aimed every tick from the head rotation. */
    tele(o) {
        if (globalThis.__tele !== undefined) { system.clearRun(globalThis.__tele); globalThis.__tele = undefined; P().camera.clear(); }
        if (!o.d) return "off";
        let n = 0;
        globalThis.__tele = system.runInterval(() => {
            const p = P(); if (!p) return;
            const eye = p.getHeadLocation(), dir = p.getViewDirection(), rot = p.getRotation();
            let dist = o.d;
            try { const h = p.dimension.getBlockFromRay(eye, dir, { maxDistance: o.d + 1 }); if (h) dist = Math.max(0, Math.min(o.d, len(sub({ x: h.block.location.x + h.faceLocation.x, y: h.block.location.y + h.faceLocation.y, z: h.block.location.z + h.faceLocation.z }, eye)) - 1.5)); } catch { /* */ }
            const loc = { x: eye.x + dir.x * dist, y: eye.y + dir.y * dist, z: eye.z + dir.z * dist };
            p.camera.setCamera("minecraft:free", { location: loc, rotation: { x: rot.x, y: rot.y } });
            if (n++ % 20 === 0) say({ tele: { rot, dist: Math.round(dist * 10) / 10 } });
        }, 1);
        return "on";
    },
    glyphs() {
        const row0 = [...Array(16).keys()].map((i) => ch(0xe200 + i)).join("");
        const row1 = [...Array(16).keys()].map((i) => ch(0xe210 + i)).join("");
        const row2 = [...Array(16).keys()].map((i) => ch(0xe220 + i)).join("");
        const grid = (n, cp) => Array.from({ length: 3 }, () => ch(cp).repeat(n)).join("\n");
        const body = ["full 16:", row0, row0, "half 16:", row1, row1, "border 16:", row2, row2,
            "full x32:", grid(32, 0xe205), "full x48:", grid(48, 0xe208), "full x64:", grid(64, 0xe206),
            "pairs half x64:", grid(64, 0xe300 + 5 * 16 + 8), "pairs full x48:", grid(48, 0xe400 + 5 * 16 + 8)].join("§r\n");
        show(P(), "Glyph test", body);
        return "shown";
    },
    photo(o) {
        const p = P(), w = o.w ?? 48, h = o.h ?? 28;
        const t0 = Date.now();
        lastPhoto = { w, h, px: shoot(p, w, h, o.fov ?? 70, o.max ?? 64) };
        const ms = Date.now() - t0;
        const rows = encode(lastPhoto.px, w, h, o.enc ?? "half");
        show(p, `Photo ${w}x${h} ${o.enc ?? "half"}`, rows.join("\n"));
        return { ms, rows: rows.length, cols: w };
    },
    glyphs2() {
        const run = (base, n, step) => Array.from({ length: n }, (_, i) => ch(base + ((i * step) & 255))).join("");
        const body = ["E2 full:", run(0xe200, 6, 1), "", "E5 16/10:", run(0xe500 + 5 * 16, 6, 17), run(0xe500 + 8 * 16, 6, 17), "",
            "E6 512:", run(0xe600 + 5 * 16, 6, 17), run(0xe600 + 8 * 16, 6, 17), "", "E7 1024 20x40:", run(0xe700 + 5 * 16, 12, 17), run(0xe700 + 8 * 16, 12, 17), "",
            "E8 1024 2x2:", run(0xe800, 12, 37), run(0xe800 + 100, 12, 37), "", "end"].join("\n");
        show(P(), "Glyph geometry v2", body);
        return "shown";
    },
    /** 1 pixel per glyph (E9, 256 colours). where: "hudq" (HUD, scale 0.25), "hudh" (HUD, 0.5), "form" (scaled form), "plain" (normal form). */
    photo256(o) {
        const p = P(), w = o.w ?? 72, h = o.h ?? 40;
        const t0 = Date.now();
        const px = shoot(p, w, h, o.fov ?? 70, o.max ?? 64, true);
        const ms = Date.now() - t0;
        const rows = []; for (let j = 0; j < h; j++) { let s = ""; for (let i = 0; i < w; i++) s += ch(0xe900 + px[j * w + i]); rows.push(s); }
        const text = rows.join("\n");
        if (o.where === "hudq" || o.where === "hudh") {
            p.onScreenDisplay.setTitle((o.where === "hudq" ? "§p§q" : "§p§h") + text, { fadeInDuration: 0, stayDuration: 20 * 60, fadeOutDuration: 0 });
        } else if (o.where === "form") show(p, "§p§qPhoto " + w + "x" + h, text);
        else show(p, "Photo " + w + "x" + h, text);
        return { ms, chars: text.length };
    },
    /** Wall picture via TextPrimitive (API 2.8.0): a ray photo (E9, 1 glyph = 1 pixel) placed d blocks ahead, facing the player. */
    wall(o) {
        const p = P(), w = o.w ?? 48, h = o.h ?? 27;
        const px = shoot(p, w, h, o.fov ?? 70, o.max ?? 64, true);
        const base = o.f5 ? 0xf500 : 0xe900;
        const rows = []; for (let j = 0; j < h; j++) { let s = ""; for (let i = 0; i < w; i++) s += ch(base + px[j * w + i]); rows.push(s); }
        const eye = p.getHeadLocation(), dir = p.getViewDirection(), rot = p.getRotation(), d = o.d ?? 5;
        const loc = { x: eye.x + dir.x * d, y: eye.y + (o.dy ?? 0), z: eye.z + dir.z * d };
        const t = new TextPrimitive(loc, rows.join("\n"));
        t.useRotation = o.useRotation ?? true;
        t.rotation = { x: o.pitch ?? 0, y: (rot.y + (o.yawAdd ?? 180)) % 360, z: 0 };
        t.scale = o.scale ?? 0.25;
        t.depthTest = o.depth ?? true;
        if (o.bg) t.backgroundColorOverride = { red: o.bg[0], green: o.bg[1], blue: o.bg[2], alpha: o.bg[3] };
        world.primitiveShapesManager.addText(t, p.dimension);
        return { chars: rows.join("\n").length, maxShapes: world.primitiveShapesManager.maxShapes, loc: vec(loc), yaw: t.rotation.y };
    },
    wallglyph(o) {
        const p = P(), eye = p.getHeadLocation(), dir = p.getViewDirection(), rot = p.getRotation(), d = o.d ?? 4;
        const sample = [[...Array(16).keys()].map((i) => ch(0xe200 + i)).join(""), "plain text Ok", [...Array(32).keys()].map((i) => ch(0xe900 + i * 7)).join("")].join("\n");
        const t = new TextPrimitive({ x: eye.x + dir.x * d, y: eye.y + 1, z: eye.z + dir.z * d }, sample);
        t.useRotation = true; t.rotation = { x: 0, y: (rot.y + (o.yawAdd ?? 180)) % 360, z: 0 }; t.scale = o.scale ?? 0.5; t.depthTest = true;
        world.primitiveShapesManager.addText(t, p.dimension);
        return "added";
    },
    wallclear() { world.primitiveShapesManager.removeAll(); return "cleared"; },
    /** R2: wool pillars at radius r around the player at horizontal angles (deg, right = +), plus vertical markers ahead. */
    calib(o) {
        const p = P(), d = p.dimension, base = p.location, yaw0 = (p.getRotation().y * Math.PI) / 180, r = o.r ?? 24;
        const angles = o.angles ?? [0, 10, 20, 30, 35, 40, 45, 50, 55, 60, 65];
        const cols = ["white", "red", "orange", "yellow", "lime", "green", "cyan", "light_blue", "blue", "purple", "magenta", "pink", "black"];
        const fwd = (a) => ({ x: -Math.sin(yaw0 + a), z: Math.cos(yaw0 + a) });
        angles.forEach((deg, i) => {
            for (const side of deg === 0 ? [1] : [1, -1]) {
                const a = (-side * deg * Math.PI) / 180, f = fwd(a); // right of the view = negative yaw offset in Bedrock
                for (let y = 0; y < 3; y++) d.setBlockType({ x: Math.floor(base.x + f.x * r), y: Math.floor(base.y) + y, z: Math.floor(base.z + f.z * r) }, `minecraft:${cols[i % cols.length]}_wool`);
            }
        });
        // vertical markers on the centre line: elevation angles 20/30/35/40 deg
        [20, 30, 35, 40].forEach((e, i) => { const f = fwd(0), h = Math.round(Math.tan((e * Math.PI) / 180) * r); d.setBlockType({ x: Math.floor(base.x + f.x * r), y: Math.floor(base.y + 1.62) + h, z: Math.floor(base.z + f.z * r) }, `minecraft:${["red", "lime", "blue", "black"][i]}_concrete`); });
        return { r, angles };
    },
    /** R3: 80x60 capture shown as fine (F5, scaled label; title or body marker) or simple (F6, 36x27 box filter). */
    view(o) {
        const p = P(), W = 80, H = 60;
        const t0 = Date.now();
        const px = shoot(p, W, H, o.fov ?? 70, o.max ?? 64, true);
        const ms = Date.now() - t0;
        if (o.tier === "simple") {
            const w = 36, h = 27, cols = [];
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
                let r = 0, g = 0, b = 0, n = 0;
                for (let y = Math.floor(j * H / h); y < Math.floor((j + 1) * H / h); y++) for (let x = Math.floor(i * W / w); x < Math.floor((i + 1) * W / w); x++) { const c = PAL256[px[y * W + x]]; r += c[0]; g += c[1]; b += c[2]; n++; }
                cols.push(near16s([r / n, g / n, b / n]));
            }
            const rows = []; for (let j = 0; j < h; j += 2) { let s = ""; for (let i = 0; i < w; i++) s += ch(0xf600 + cols[j * w + i] * 16 + (j + 1 < h ? cols[(j + 1) * w + i] : 0)); rows.push(s); }
            show(p, "Simple 36x27", rows.join("\n") + "\n ");
            return { ms, tier: "simple" };
        }
        const rows = []; for (let j = 0; j < H; j++) { let s = ""; for (let i = 0; i < W; i++) s += ch(0xf500 + px[j * W + i]); rows.push(s); }
        const body = (o.bodyMarker ? "§f§c§p" : "") + rows.join("\n");
        show(p, (o.titleMarker === false ? "" : "§f§c§p") + "Fine 80x60", body);
        return { ms, tier: "fine", chars: body.length };
    },
    text() { show(P(), "Text test", ["plain line one", "plain line two §r", "glyph line " + ch(0xe205).repeat(3)].join("\n")); return "shown"; },
    reshow(o) { if (!lastPhoto) return "no photo"; show(P(), `Photo ${o.enc}`, encode(lastPhoto.px, lastPhoto.w, lastPhoto.h, o.enc).join("\n")); return "shown"; },
    build() {
        const p = P(), d = p.dimension, base = p.location, rot = p.getRotation();
        const yaw = (rot.y * Math.PI) / 180, f = { x: -Math.sin(yaw), z: Math.cos(yaw) }, r = { x: -Math.cos(yaw), z: -Math.sin(yaw) };
        const at = (fw, rt, up) => ({ x: Math.floor(base.x + f.x * fw + r.x * rt), y: Math.floor(base.y) + up, z: Math.floor(base.z + f.z * fw + r.z * rt) });
        const put = (fw, rt, up, t) => { try { d.setBlockType(at(fw, rt, up), t); } catch { /* */ } };
        for (let rt = -8; rt <= 8; rt++) for (let up = 0; up < 6; up++) put(16, rt, up, "minecraft:white_wool");
        ["red", "orange", "yellow", "lime", "light_blue", "blue", "purple", "magenta", "black"].forEach((c, i) => { put(15, -8 + i * 2, 2, `minecraft:${c}_wool`); put(15, -8 + i * 2, 3, `minecraft:${c}_wool`); });
        for (let fw = 6; fw <= 10; fw++) for (let rt = -7; rt <= -3; rt++) put(fw, rt, -1, "minecraft:water");
        for (let fw = 6; fw <= 8; fw++) for (let rt = 3; rt <= 5; rt++) put(fw, rt, -1, "minecraft:lava");
        for (let up = 0; up < 4; up++) put(11, 6, up, "minecraft:oak_log");
        for (let fw = 10; fw <= 12; fw++) for (let rt = 5; rt <= 7; rt++) for (let up = 3; up <= 5; up++) if (!(fw === 11 && rt === 6 && up === 3)) put(fw, rt, up, "minecraft:oak_leaves");
        put(5, 0, 0, "minecraft:glass"); put(5, 0, 1, "minecraft:glass");
        put(9, -1, 0, "minecraft:torch");
        const mobs = [["minecraft:cow", 8, -1], ["minecraft:pig", 9, 2], ["minecraft:sheep", 10, 0], ["minecraft:villager_v2", 12, -3]];
        for (const [t, fw, rt] of mobs) { try { const l = at(fw, rt, 0); d.spawnEntity(t, { x: l.x + 0.5, y: l.y, z: l.z + 0.5 }); } catch (e) { say({ spawnError: err(e) }); } }
        return "built";
    },
};

function vec(v) { return { x: Math.round(v.x * 10) / 10, y: Math.round(v.y * 10) / 10, z: Math.round(v.z * 10) / 10 }; }
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
function len(a) { return Math.hypot(a.x, a.y, a.z); }
function norm(a) { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; }
function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
function mix(a, b, t) { return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t); }
function rayBox(o, d, mn, mx) {
    let t0 = 0, t1 = Infinity;
    for (const a of ["x", "y", "z"]) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < mn[a] || o[a] > mx[a]) return null; continue; }
        let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) return null;
    }
    return t0;
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_r:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: "bad json " + err(e) }); return; }
    system.run(() => { try { say({ op: o.op, result: OPS[o.op](o) }); } catch (e) { say({ op: o.op, error: err(e) }); } });
});
world.afterEvents.worldLoad.subscribe(() => console.warn("FILMCAM_R_LOADED"));
