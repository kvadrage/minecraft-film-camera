// v0.2 RENDER spike probe — throwaway, never part of the shipped pack (spikes/stage2/render/FINDINGS.md).
// build.sh puts it into .build/bp (src/behavior_pack's content with THIS file as the only script entry, plus the
// generated r2_pics.js / r2_dyn.js / r2_variants.js). Runs in tools/client-emu/scene.sh's scene.
// Console: `scriptevent filmcam_r2:op {"op":"…",…}` → log lines `FILMCAM_R2 {…}`. Acts on the first player.
// Ops: who, show, alpha, mix, limit, bench, build, at, hud, free, clear, time, cmd.
import { world, system, HudElement, HudVisibility } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { PICS } from "./r2_pics.js";
import { DYN } from "./r2_dyn.js";
import { VARIANTS, ALPHAS } from "./r2_variants.js";

const say = (o) => console.warn("FILMCAM_R2 " + JSON.stringify(o));
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const P = () => world.getPlayers()[0];
const TRAIL = "\n ";
const C12 = 0xe200;

/** Decoded pictures: name → { w, h, kind, px: Uint16Array (c12 colour or f5 index) }. */
const cache = new Map();
function picture(name) {
    if (cache.has(name)) return cache.get(name);
    const p = DYN[name] ?? PICS[name];
    if (!p) return undefined;
    const n = p.w * p.h, px = new Uint16Array(n), step = p.kind === "c12" ? 3 : 2;
    for (let i = 0; i < n; i++) px[i] = parseInt(p.data.substr(i * step, step), 16);
    const out = { w: p.w, h: p.h, kind: p.kind, px };
    cache.set(name, out);
    return out;
}

/** 12-bit colour → its negative look: 1 = plain inversion, 2 = inversion under an orange film base (C-41-like). */
function negate(c, mode) {
    const r = 15 - (c >> 8), g = 15 - ((c >> 4) & 15), b = 15 - (c & 15);
    if (mode === 2) return (Math.round(r) << 8) | (Math.round((g * 10) / 15) << 4) | Math.round((b * 6) / 15);
    return (r << 8) | (g << 4) | b;
}

/** The glyph body of a picture: h lines of w glyphs + TRAIL. */
function bodyOf(p, neg = 0) {
    const rows = new Array(p.h), codes = new Array(p.w), base = p.kind === "c12" ? C12 : 0xf500;
    for (let y = 0; y < p.h; y++) {
        const o = y * p.w;
        for (let x = 0; x < p.w; x++) codes[x] = base + (neg && p.kind === "c12" ? negate(p.px[o + x], neg) : p.px[o + x]);
        rows[y] = String.fromCharCode(...codes);
    }
    return rows.join("\n") + TRAIL;
}

const utf8 = (s) => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0) ?? 0; n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };

/** Shows an ActionForm and logs show/close times (Date.now(): the Docker clock = the Mac clock). No UserBusy retry. */
function present(tag, title, body, buttons) {
    const p = P(), f = new ActionFormData().title(title).body(body);
    for (const b of buttons) f.button(b);
    const t0 = Date.now();
    say({ tag, ev: "show", t: t0, tick: system.currentTick, chars: body.length, bytes: utf8(body) });
    f.show(p).then((r) => say({ tag, ev: "closed", t: Date.now(), open_ms: Date.now() - t0, canceled: r.canceled, reason: r.cancelationReason, sel: r.selection }))
        .catch((e) => say({ tag, ev: "error", e: err(e) }));
}

const titleOf = (v, cap) => `${VARIANTS[v].marker}§r${cap}`;

let site;
let freeCam = false;

const OPS = {
    who() {
        const p = P();
        if (!p) return "no player";
        const l = p.location;
        return { loc: [l.x, l.y, l.z].map((v) => Math.round(v * 10) / 10), rot: p.getRotation(), gm: p.getGameMode(), site: site ?? null, pics: Object.keys(DYN).length };
    },
    /** A picture in a variant: {pic, v, neg?: 0|1|2, cap?, btns?: n}. */
    show(o) {
        const p = picture(o.pic);
        if (!p) return `no picture ${o.pic}`;
        const v = o.v ?? (p.kind === "f5" ? "p" : "e");
        if (!VARIANTS[v]) return `no variant ${v}`;
        const t0 = Date.now(), body = bodyOf(p, o.neg ?? 0), build = Date.now() - t0;
        const btns = ["Next", "Previous", "Details", "Close"].slice(0, o.btns ?? 2);
        // mark: flip day ↔ night in the same tick as show() — both packets leave together, so the sky change in a
        // screen recording marks the moment the form request reached the client (timing.py)
        if (o.mark) world.setTimeOfDay(world.getTimeOfDay() < 12000 ? 18000 : 6000);
        present(`${o.pic}/${v}${o.neg ? `/neg${o.neg}` : ""}`, titleOf(v, o.cap ?? `${p.w}x${p.h} ${v}${o.neg ? " neg" : ""}`), body, btns);
        return { w: p.w, h: p.h, v, scale: VARIANTS[v].scale, build_ms: build, glyphs: p.w * p.h };
    },
    /**
     * The alpha-threshold page F2 at variant c (scale 1): part 0 = alpha rows 0–7, part 1 = rows 8–15; then a line of the
     * 10-wide ink (F2 col 2), a line of the 16-wide ink (col 3) and a line of F5 glyphs (shipped 9×10 ink) for scale.
     */
    alpha(o) {
        const part = o.part ?? 0, n = o.n ?? 12, lines = [];
        for (let k = part * 8; k < part * 8 + 8; k++) {
            let s = "";
            for (let i = 0; i < n; i++) s += String.fromCharCode(0xf200 + k * 16 + (i & 1));
            lines.push(s);
        }
        lines.push(String.fromCharCode(0xf202).repeat(n), String.fromCharCode(0xf203).repeat(n));
        let f5 = "";
        for (let i = 0; i < n; i++) f5 += String.fromCharCode(0xf500 + (i & 1 ? 40 : 200));
        lines.push(f5);
        present(`alpha${part}`, titleOf(o.v ?? "c", `alpha ${ALPHAS.slice(part * 8, part * 8 + 8).join(",")}`), lines.join("\n") + TRAIL, ["Close"]);
        return { lines: lines.length, alphas: ALPHAS.slice(part * 8, part * 8 + 8) };
    },
    /** Page mixing: lines of glyphs cycling through 23 pages (E2–F1, F2, F3, F4, F5, F6, F7, F8). shuffle: page = (x + y) % 23. */
    mix(o) {
        const pages = [];
        for (let pg = 0xe2; pg <= 0xf8; pg++) pages.push(pg);
        const W = o.w ?? 69, H = o.h ?? 60, rows = [];
        for (let y = 0; y < H; y++) {
            const codes = [];
            for (let x = 0; x < W; x++) {
                const pg = pages[o.shuffle ? (x + y) % pages.length : x % pages.length];
                const i = pg === 0xf2 ? 16 * (y % 16) : (y * 4 + x) & 255;
                codes.push((pg << 8) + i);
            }
            rows.push(String.fromCharCode(...codes));
        }
        present(`mix${o.shuffle ? "S" : ""}`, titleOf(o.v ?? "e", `mix ${pages.length} pages${o.shuffle ? " shuffled" : ""}`), rows.join("\n") + TRAIL, ["Close"]);
        return { pages: pages.length, w: W, h: H };
    },
    /** A plain text form (the baseline for timing.py): no glyph picture, the vanilla body label. */
    text(o) {
        if (o.mark) world.setTimeOfDay(world.getTimeOfDay() < 12000 ? 18000 : 6000);
        present("text", "Plain text", "A plain form body.\nTwo lines of text.", ["Next", "Close"]);
        return "shown";
    },
    /** A synthetic w×h colour body (hue × value + grey ramp), any size: the limit test. */
    limit(o) {
        const W = o.w ?? 240, H = o.h ?? 180, codes = new Array(W), rows = [];
        const t0 = Date.now();
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const v = 1 - 0.7 * (y / H), h6 = (x / W) * 6, i = Math.floor(h6) % 6, f = h6 - Math.floor(h6);
                const q = v * (1 - f), t = v * f;
                const [r, g, b] = [[v, t, 0], [q, v, 0], [0, v, t], [0, q, v], [t, 0, v], [v, 0, q]][i];
                codes[x] = C12 + (Math.round(r * 15) << 8) + (Math.round(g * 15) << 4) + Math.round(b * 15);
            }
            rows[y] = String.fromCharCode(...codes);
        }
        const body = rows.join("\n") + TRAIL;
        if (o.mark) world.setTimeOfDay(world.getTimeOfDay() < 12000 ? 18000 : 6000);
        present(`limit${W}x${H}`, titleOf(o.v ?? "f", `limit ${W}x${H}`), body, ["Close"]);
        return { w: W, h: H, glyphs: W * H, build_ms: Date.now() - t0, bytes: utf8(body) };
    },
    /** Script cost: building the glyph body from a decoded picture, n times each; JSON size of the body. */
    bench(o) {
        const n = o.n ?? 20, out = {};
        for (const name of o.pics ?? ["chart80", "chart120", "chart160", "grad240"]) {
            const p = picture(name);
            if (!p) continue;
            let body = "";
            const t0 = Date.now();
            for (let i = 0; i < n; i++) body = bodyOf(p, i & 1);
            out[name] = { ms_per_body: (Date.now() - t0) / n, chars: body.length, utf8: utf8(body), json: JSON.stringify(body).length };
        }
        return out;
    },
    /** The stage-0 diorama (spikes/stage0/render/render_spike.js build) ahead of the player, plus a few more blocks. */
    build() {
        const p = P(), d = p.dimension, base = p.location, rot = p.getRotation();
        site = { x: base.x, y: base.y, z: base.z, yaw: rot.y };
        const yaw = (rot.y * Math.PI) / 180, f = { x: -Math.sin(yaw), z: Math.cos(yaw) }, r = { x: -Math.cos(yaw), z: -Math.sin(yaw) };
        const at = (fw, rt, up) => ({ x: Math.floor(base.x + f.x * fw + r.x * rt), y: Math.floor(base.y) + up, z: Math.floor(base.z + f.z * fw + r.z * rt) });
        const put = (fw, rt, up, t) => { try { d.setBlockType(at(fw, rt, up), t); } catch { /* */ } };
        for (let rt = -8; rt <= 8; rt++) for (let up = 0; up < 6; up++) put(16, rt, up, "minecraft:white_wool");
        ["red", "orange", "yellow", "lime", "light_blue", "blue", "purple", "magenta", "black"].forEach((c, i) => { put(15, -8 + i * 2, 2, `minecraft:${c}_wool`); put(15, -8 + i * 2, 3, `minecraft:${c}_wool`); });
        for (let fw = 6; fw <= 10; fw++) for (let rt = -7; rt <= -3; rt++) put(fw, rt, -1, "minecraft:water");
        for (let fw = 6; fw <= 8; fw++) for (let rt = 3; rt <= 5; rt++) put(fw, rt, -1, "minecraft:lava");
        for (let up = 0; up < 4; up++) put(11, 6, up, "minecraft:oak_log");
        for (let fw = 10; fw <= 12; fw++) for (let rt = 5; rt <= 7; rt++) for (let up = 3; up <= 5; up++) if (!(fw === 11 && rt === 6 && up === 3)) put(fw, rt, up, "minecraft:oak_leaves");
        for (let rt = -10; rt <= -9; rt++) for (let up = 0; up < 3; up++) put(13, rt, up, "minecraft:oak_planks");
        put(12, -10, 3, "minecraft:bricks"); put(12, -9, 3, "minecraft:bricks");
        put(9, -1, 0, "minecraft:torch");
        put(4, 3, 0, "minecraft:poppy"); put(4, 4, 0, "minecraft:dandelion"); put(5, -2, 0, "minecraft:blue_orchid");
        const mobs = [["minecraft:cow", 8, -1], ["minecraft:pig", 9, 2], ["minecraft:sheep", 10, 0], ["minecraft:villager_v2", 12, -3]];
        for (const [t, fw, rt] of mobs) { try { const l = at(fw, rt, 0); d.spawnEntity(t, { x: l.x + 0.5, y: l.y, z: l.z + 0.5 }); } catch (e) { say({ spawnError: err(e) }); } }
        return { site };
    },
    /** Teleport back to the build site (or offsets), with a rotation. */
    at(o) {
        const p = P(), s = site ?? { x: p.location.x, y: p.location.y, z: p.location.z, yaw: 0 };
        p.teleport({ x: s.x + (o.x ?? 0), y: s.y + (o.y ?? 0), z: s.z + (o.z ?? 0) }, { rotation: { x: o.pitch ?? 0, y: o.yaw ?? s.yaw } });
        return "ok";
    },
    /** hide: every HUD element incl. the touch controls (the reference screenshot); else reset. */
    hud(o) {
        const all = [HudElement.PaperDoll, HudElement.Armor, HudElement.ToolTips, HudElement.TouchControls, HudElement.Crosshair, HudElement.Hotbar,
            HudElement.Health, HudElement.ProgressBar, HudElement.Hunger, HudElement.AirBubbles, HudElement.HorseHealth, HudElement.StatusEffects, HudElement.ItemText];
        P().onScreenDisplay.setHudVisibility(o.hide ? HudVisibility.Hide : HudVisibility.Reset, all);
        return o.hide ? "hidden" : "reset";
    },
    /** A free camera at the player's eye with the player's rotation (no first-person hand in the picture); off: clear. */
    free(o) {
        const p = P();
        if (o.off) { p.camera.clear(); freeCam = false; return "cleared"; }
        const e = p.getHeadLocation(), r = p.getRotation();
        p.camera.setCamera("minecraft:free", { location: e, rotation: { x: r.x, y: r.y } });
        freeCam = true;
        return { eye: [e.x, e.y, e.z].map((v) => Math.round(v * 100) / 100), rot: r };
    },
    /**
     * HUD photo: the picture as the HUD title text (marker + '§r' + rows), shown by the hud_screen label filmcam_hp until
     * the title changes (the binding keeps the last text, F4). {pic, neg?, mark?}. Logs the title length.
     */
    hudpic(o) {
        const p = picture(o.pic);
        if (!p) return `no picture ${o.pic}`;
        const text = `${VARIANTS.h.marker}§r` + bodyOf(p, o.neg ?? 0);
        if (o.mark) world.setTimeOfDay(world.getTimeOfDay() < 12000 ? 18000 : 6000);
        const t0 = Date.now();
        P().onScreenDisplay.setTitle(text, { fadeInDuration: 0, stayDuration: o.stay ?? 100, fadeOutDuration: 0 });
        say({ tag: `hud/${o.pic}`, ev: "title", t: t0, chars: text.length, bytes: utf8(text), call_ms: Date.now() - t0 });
        return { w: p.w, h: p.h, chars: text.length, bytes: utf8(text) };
    },
    clear() { const p = P(); p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 }); return "ok"; },
    time(o) { world.setTimeOfDay(o.t ?? 6000); return o.t ?? 6000; },
    cmd(o) { return P().runCommand(o.c).successCount; },
};

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_r2:op") return;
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
world.afterEvents.worldLoad.subscribe(() => {
    console.warn("[FilmCamera] v0.2.0 loaded (render spike probe)");
    say({ loaded: true, pics: Object.keys(PICS).length, dyn: Object.keys(DYN).length, variants: Object.keys(VARIANTS).length });
});
