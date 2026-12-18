// src/behavior_pack/scripts/core/sky.js — run: node --test tests/unit/sky.test.mjs
// Spec §9: sky gradient keyframes by dimension, time and weather; sun/moon from tod; Nether biome fog colours;
// End #0B080C; rain desaturates; haze blends toward the horizon colour by depth. Weather only colours the sky (§6
// step 2): never the haze range. Under water the capture already mixed the water in (§6): only the haze colour changes.
// 2026-12-17 (the first retail walk of v0.2): the day, rain and midnight skies, the sun's place, shape and halo against
// what the retail game showed at the same pose (RETAIL below).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    TICKS_PER_DAY, DIM_OVERWORLD, DIM_NETHER, DIM_END, OVERWORLD_KEYS, NETHER_FOG, NETHER_DEFAULT, END_SKY,
    FOG_RANGES, WATER_FOG_DAY, WATER_FOG_NIGHT, SUN_RGB, MOON_RGB, SUN_HALF_DEG, MOON_HALF_DEG, SUN_HALO_ADD, SUN_HALO_END_DEG,
    MOON_HALO_END_DEG, MOON_HALO_A, HORIZON_BAND_DEG, WEATHER,
    normDim, isSkyless, normWeather, normTod, skyKeyframe, applyWeather, sunDirection, moonDirection, moonIllumination,
    celestialAngle, skyEnv, fogFraction, inSquare, haloWeight, zenithShare, skyColorAt, mixRgb, luma,
} from "../../src/behavior_pack/scripts/core/sky.js";

/**
 * What the retail game showed (Android 26.70 against BDS 1.26.70.3, the emulator, 2026-12-17; the walk's screenshots,
 * plains, a flat world): the screen's sky colour by the elevation of its rays (the screen mapped onto the picture's
 * rays at the same pose: yaw −90, pitch −8, the 60° picture = the 1080 rows of the screen), median over the columns
 * x 560–900 resp. 1380–1640 away from the sun (≥ 16° from it). Clear sky: sk-020-A5-raised, tod 1300; rain:
 * 097-rain-raised, the same pose and time; midnight: 134-night-plain (tod 18000), every row of the window's sky.
 * The sun: sk-020, its square 1122…1277 × 55…204 on screen, centre at 32.3° elevation; its halo along the sun's row.
 * Values 0..255 per channel.
 */
const RETAIL = Object.freeze({
    clear: [[3, 142, 181, 226], [6, 142, 181, 226], [8.1, 142, 181, 226], [9, 137, 177, 226], [9.9, 133, 173, 226], [10.8, 129, 170, 226],
        [12.5, 124, 166, 226], [14.3, 120, 162, 226], [16.7, 115, 158, 226], [19.8, 111, 155, 226], [23.7, 107, 152, 226],
        [27.4, 105, 150, 226], [31, 103, 148, 226]],
    rain: [[3, 123, 138, 154], [6.4, 123, 138, 154], [9.9, 124, 135, 149], [13.4, 124, 132, 142], [17.8, 124, 130, 137],
        [21.8, 124, 129, 134], [26.5, 124, 128, 132], [31.6, 124, 127, 131]],
    midnight: [10, 13, 23],
    sunElevation: 32.3,
    sunWidthDeg: 8.5,
    // degrees from the sun's centre → the screen's red (green within 1 of it, blue ≈ 0.4 of the excess) at 29–36° elevation
    halo: [[5, 167], [6, 157], [7, 151], [8, 144], [9, 138], [10, 132], [11, 125], [12, 119], [13, 114], [14, 109], [15, 106], [17, 103], [20, 103]],
});

const DEG = Math.PI / 180;
const UP = { x: 0, y: 1, z: 0 };
const close = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);
const sat = (c) => Math.max(...c) - Math.min(...c);
/** A unit ray at elevation e (degrees) toward azimuth vector (ax, az). */
const ray = (e, ax = 1, az = 0) => {
    const h = Math.cos(e * DEG), n = Math.hypot(ax, az);
    return { x: (h * ax) / n, y: Math.sin(e * DEG), z: (h * az) / n };
};

test("keyframes are sorted, inside one day, valid colours, frozen", () => {
    assert.equal(TICKS_PER_DAY, 24000);
    let prev = -1;
    for (const k of OVERWORLD_KEYS) {
        assert.ok(k.t > prev && k.t < 24000, `t ${k.t}`);
        prev = k.t;
        for (const c of [k.zenith, k.horizon, k.glow]) assert.ok(c.length === 3 && c.every((v) => v >= 0 && v <= 255));
        assert.ok(k.glowA >= 0 && k.glowA <= 1);
        assert.ok(Object.isFrozen(k));
    }
    assert.ok(Object.isFrozen(OVERWORLD_KEYS) && Object.isFrozen(NETHER_FOG) && Object.isFrozen(FOG_RANGES));
});

test("skyKeyframe: exact at the keys, linear between them, wrapping from 23000 over midnight-of-ticks to 0", () => {
    for (const k of OVERWORLD_KEYS) {
        const got = skyKeyframe(k.t);
        assert.ok(close(got.zenith, k.zenith) && close(got.horizon, k.horizon) && close(got.glow, k.glow), `t ${k.t}`);
        assert.equal(got.glowA, k.glowA);
    }
    const [a, b] = [OVERWORLD_KEYS[3], OVERWORLD_KEYS[4]];
    const mid = skyKeyframe((a.t + b.t) / 2);
    assert.ok(close(mid.zenith, mixRgb(a.zenith, b.zenith, 0.5)));
    // the wrap: halfway between the last key (23000) and the first (0 = 24000)
    const last = OVERWORLD_KEYS[OVERWORLD_KEYS.length - 1], first = OVERWORLD_KEYS[0];
    const wrap = skyKeyframe(23500);
    assert.ok(close(wrap.horizon, mixRgb(last.horizon, first.horizon, 0.5)));
    // continuity across the day boundary and across keys
    for (const t of [0, 1000, 12000, 13000, 23000]) {
        const before = skyKeyframe(t - 0.01), after = skyKeyframe(t + 0.01);
        assert.ok(close(before.zenith, after.zenith, 0.05) && close(before.horizon, after.horizon, 0.05), `t ${t}`);
    }
    assert.deepEqual(skyKeyframe(24000 + 6000), skyKeyframe(6000), "days fold");
});

test("normTod folds any number into one day; a non-number is noon", () => {
    assert.equal(normTod(0), 0);
    assert.equal(normTod(24000), 0);
    assert.equal(normTod(30000), 6000);
    assert.equal(normTod(-1000), 23000);
    assert.equal(normTod(undefined), 6000);
    assert.equal(normTod(NaN), 6000);
    assert.equal(normTod("6000"), 6000);
});

test("day, sunset and night look as they should: bright blue day, warm sunset horizon, dark night", () => {
    const noon = skyKeyframe(6000), sunset = skyKeyframe(12000), night = skyKeyframe(18000), dawn = skyKeyframe(0);
    assert.ok(noon.zenith[2] > noon.zenith[0] && noon.horizon[2] > noon.horizon[0], "blue by day");
    assert.ok(luma(noon.horizon) > luma(noon.zenith), "the horizon is paler than the zenith");
    assert.ok(sunset.horizon[0] > sunset.horizon[2] && dawn.horizon[0] > dawn.horizon[2], "warm horizon at sunset and sunrise");
    assert.ok(sunset.glowA > 0.3 && noon.glowA === 0 && night.glowA === 0);
    assert.ok(luma(night.zenith) < luma(noon.zenith) / 8, "night is dark");
    assert.ok(luma(night.zenith) > 0, "but not pure black");
});

test("retail, clear day (tod 1300): the zenith colour over a horizon band that holds to 8°, every sampled elevation within 3 of the screen", () => {
    const env = skyEnv({ tod: 1300, wx: "clear" });
    assert.deepEqual([...env.zenith], [101, 146, 226]);
    assert.deepEqual([...env.horizon], [142, 181, 226]);
    for (const [e, ...want] of RETAIL.clear) {
        // north, 58° and more from the sun (east, 32° up): no halo, no glow (none at 1300)
        const got = skyColorAt(env, ray(e, 0, -1));
        assert.ok(got.every((v, k) => Math.abs(v - want[k]) <= 3), `${e}°: ${got.map(Math.round)} vs the screen's ${want}`);
    }
    // the band and the gradient's shape
    assert.equal(zenithShare(ray(HORIZON_BAND_DEG - 0.5)), 0);
    assert.ok(zenithShare(ray(90)) > 0.99 && zenithShare(ray(30)) > 0.9 && zenithShare(ray(12)) < 0.5);
    // the 16 levels: the day sky (low to high) spans one level of blue and at most three of red and green — the old one
    // stepped red over four levels under a full blue (the lavender band)
    const L16 = [0, 4, 12, 23, 35, 49, 65, 81, 99, 119, 139, 160, 182, 206, 230, 255];
    const levels = (c) => c.map((v) => L16.reduce((b, l, k) => (Math.abs(l - v) < Math.abs(L16[b] - v) ? k : b), 0));
    const seen = [new Set(), new Set(), new Set()];
    for (let e = 3; e <= 90; e += 0.5) levels(skyColorAt(env, ray(e, 0, -1))).forEach((k, c) => seen[c].add(k));
    assert.deepEqual(seen.map((x) => x.size <= 3), [true, true, true], `levels per channel: ${seen.map((x) => [...x])}`);
    assert.equal(seen[2].size, 1, "one level of blue");
});

test("retail, rain at tod 1300: the zenith nearly grey, the horizon less desaturated — within 3 of the screen; thunder keeps v0.1's proportion to rain", () => {
    const env = skyEnv({ tod: 1300, wx: "rain" });
    for (const [e, ...want] of RETAIL.rain) {
        const got = skyColorAt(env, ray(e, 0, -1));
        assert.ok(got.every((v, k) => Math.abs(v - want[k]) <= 3), `${e}°: ${got.map(Math.round)} vs the screen's ${want}`);
    }
    assert.equal(env.discs, false, "no sun in the rain");
    // thunder: v0.1 had desat 0.8 vs 0.6 and dim 0.55 vs 0.78 for rain — the same ratios on the retail rain
    const r = WEATHER.rain, t = WEATHER.thunder;
    assert.equal(t.desat, Math.min(1, Math.round(r.desat * (0.8 / 0.6) * 100) / 100));
    assert.equal(t.hDesat, Math.round(r.hDesat * (0.8 / 0.6) * 100) / 100);
    assert.equal(t.dim, Math.round(r.dim * (0.55 / 0.78) * 100) / 100);
    assert.equal(t.hDim, Math.round(r.hDim * (0.55 / 0.78) * 100) / 100);
});

test("retail, midnight (tod 18000): one colour from the zenith to the horizon; the keyframes without a sample keep their proportions", () => {
    const env = skyEnv({ tod: 18000, moon: 4 });
    for (const e of [3, 10, 30, 60, 89]) assert.ok(close(skyColorAt(env, ray(e, 0, -1)), RETAIL.midnight), `${e}°`);
    // sunrise and sunset: v0.1's colours scaled per channel like the day key; dusk and dawn as v0.1 had them
    const day0 = { zenith: [120, 167, 255], horizon: [192, 216, 255] }, day1 = OVERWORLD_KEYS[1];
    /** @type {Record<number, number[][]>} */
    const v01 = { 0: [[96, 140, 222], [214, 186, 168]], 12000: [[90, 122, 204], [214, 176, 160]], 13000: [[24, 30, 64], [62, 48, 76]], 23000: [[28, 36, 78], [78, 60, 84]] };
    let checked = 0;
    for (const k of OVERWORLD_KEYS) {
        const old = v01[k.t];
        if (!old) continue;
        const scale = k.t === 0 || k.t === 12000;
        for (const [part, c] of /** @type {["zenith" | "horizon", number][]} */ ([["zenith", 0], ["horizon", 1]])) {
            const want = old[c].map((v, i) => (scale ? Math.round((v * day1[part][i]) / day0[part][i]) : v));
            assert.deepEqual([...k[part]], want, `t ${k.t} ${part}`);
            checked++;
        }
    }
    assert.equal(checked, 8);
});

test("weather: rain desaturates and darkens, thunder more; clear and unknown weather change nothing", () => {
    const c = [120, 167, 255];
    assert.deepEqual(applyWeather(c, "clear"), c);
    assert.deepEqual(applyWeather(c, "Clear"), c);
    assert.deepEqual(applyWeather(c, "snowstorm"), c, "unknown = clear (§6)");
    assert.deepEqual(applyWeather(c, undefined), c);
    const rain = applyWeather(c, "Rain"), thunder = applyWeather(c, "thunder");
    assert.ok(sat(rain) < sat(c) && sat(thunder) < sat(rain));
    assert.ok(luma(rain) < luma(c) && luma(thunder) < luma(rain));
    assert.deepEqual([normWeather("RAIN"), normWeather("Thunder"), normWeather(""), normWeather(3)], ["rain", "thunder", "clear", "clear"]);
    // the env applies it to the Overworld only
    const dry = skyEnv({ tod: 6000 }), wet = skyEnv({ tod: 6000, wx: "rain" });
    assert.ok(sat(wet.zenith) < sat(dry.zenith) && sat(wet.horizon) < sat(dry.horizon));
    assert.equal(wet.discs, false);
    // weather only colours the sky (§6 step 2): the haze range stays, only its colour (the horizon) follows the rain
    for (const wx of ["rain", "thunder"]) {
        const e = skyEnv({ tod: 6000, wx });
        assert.deepEqual([e.fogStart, e.fogEnd], [dry.fogStart, dry.fogEnd], `${wx}: the same haze range as clear`);
        assert.deepEqual([e.fogStart, e.fogEnd], [FOG_RANGES.overworld.start, FOG_RANGES.overworld.end]);
        assert.deepEqual(e.fog, e.horizon, `${wx}: the haze is the (desaturated) horizon`);
        assert.ok(sat(e.fog) < sat(dry.fog));
    }
    const nether = skyEnv({ dim: "minecraft:nether", biome: "minecraft:hell", wx: "thunder" });
    assert.equal(nether.wx, "clear");
    assert.deepEqual(nether.fog, [...NETHER_FOG["minecraft:hell"]]);
});

test("dimensions: ids with and without the namespace; custom dimensions count as the Overworld; skyless = Nether, End", () => {
    assert.equal(normDim("minecraft:overworld"), DIM_OVERWORLD);
    assert.equal(normDim("nether"), DIM_NETHER);
    assert.equal(normDim("minecraft:the_end"), DIM_END);
    assert.equal(normDim("The_End"), DIM_END);
    assert.equal(normDim("mypack:moon"), DIM_OVERWORLD);
    assert.equal(normDim(undefined), DIM_OVERWORLD);
    assert.deepEqual([isSkyless("minecraft:nether"), isSkyless("minecraft:the_end"), isSkyless("minecraft:overworld"), isSkyless("x:y")], [true, true, false, false]);
});

test("Nether: one uniform colour per biome (its fog colour), unknown biomes like the nether wastes; End #0B080C", () => {
    assert.deepEqual([...NETHER_FOG["minecraft:hell"]], [0x33, 0x08, 0x08]);
    assert.deepEqual([...NETHER_FOG["minecraft:crimson_forest"]], [0x33, 0x03, 0x03]);
    assert.deepEqual([...NETHER_FOG["minecraft:warped_forest"]], [0x1a, 0x05, 0x1a]);
    assert.deepEqual([...NETHER_FOG["minecraft:soulsand_valley"]], [0x1b, 0x47, 0x45]);
    assert.deepEqual([...NETHER_FOG["minecraft:basalt_deltas"]], [0x68, 0x5f, 0x70]);
    assert.deepEqual([...END_SKY], [0x0b, 0x08, 0x0c]);
    for (const [biome, want] of [...Object.entries(NETHER_FOG), ["mypack:ash", NETHER_DEFAULT], [undefined, NETHER_DEFAULT]]) {
        const env = skyEnv({ dim: "minecraft:nether", biome, tod: 6000 });
        for (const d of [UP, ray(10), ray(45, 0, 1), ray(80, -1, 1)]) assert.deepEqual(skyColorAt(env, d), [...want], String(biome));
        assert.deepEqual(env.fog, [...want]);
        assert.equal(env.discs, false, "no sun in the Nether");
    }
    const end = skyEnv({ dim: "minecraft:the_end", tod: 6000 });
    for (const d of [UP, ray(20)]) assert.deepEqual(skyColorAt(end, d), [11, 8, 12]);
    assert.equal(end.discs, false);
    // the env never aliases the frozen tables
    const e = skyEnv({ dim: "minecraft:nether", biome: "minecraft:hell" });
    e.fog[0] = 999;
    assert.equal(NETHER_FOG["minecraft:hell"][0], 0x33);
});

test("the sun on Minecraft's celestial curve: 12.4° over the east horizon at 0, the zenith at 6000, 12.4° over the west at 12000, straight down at 18000 — at 1300 32.0° (the retail screen: 32.3°); the moon is opposite", () => {
    const near = (v, w) => Math.abs(v.x - w.x) < 1e-12 && Math.abs(v.y - w.y) < 1e-12 && Math.abs(v.z - w.z) < 1e-12;
    const elev = (t) => Math.asin(sunDirection(t).y) / DEG;
    assert.equal(celestialAngle(6000), 0);
    assert.equal(celestialAngle(18000), 0.5);
    assert.ok(Math.abs(celestialAngle(0) - 0.78451) < 1e-4 && Math.abs(celestialAngle(12000) - 0.21549) < 1e-4);
    assert.ok(near(sunDirection(6000), { x: 0, y: 1, z: 0 }));
    assert.ok(near(sunDirection(18000), { x: 0, y: -1, z: 0 }));
    assert.ok(sunDirection(0).x > 0.97 && Math.abs(elev(0) - 12.43) < 0.01, "sunrise: up in the east");
    assert.ok(sunDirection(12000).x < -0.97 && Math.abs(elev(12000) - 12.43) < 0.01, "sunset: still up in the west");
    assert.ok(Math.abs(elev(1300) - 32.0) < 0.05 && Math.abs(elev(1300) - RETAIL.sunElevation) < 0.5, `tod 1300: ${elev(1300)}°`);
    // a linear angle (v0.1) put it at 19.5°, 12.8° below the screen's
    assert.ok(Math.abs((1300 / 24000) * 360 - 19.5) < 0.01);
    for (const t of [0, 1300, 3000, 13000, 21000]) {
        const s = sunDirection(t), m = moonDirection(t);
        assert.ok(near(m, { x: -s.x, y: -s.y, z: -s.z }));
        assert.ok(Math.abs(Math.hypot(s.x, s.y, s.z) - 1) < 1e-12 && s.z === 0, "the east–west plane");
    }
    // the curve goes round once a day, never backwards, and stays within 0.036 of the linear angle (the easing's most)
    let prev = celestialAngle(6000);
    for (let t = 6250; t <= 29750; t += 250) {
        const f = celestialAngle(t), g = (t - 6000) / 24000;
        assert.ok(Math.abs(f - g) < 0.036, `tod ${t}: ${f} near the linear ${g}`);
        assert.ok(f > prev, `tod ${t}`);
        prev = f;
    }
});

test("moon phases: full 1, new 0, quarters 0.5; unknown = full", () => {
    assert.equal(moonIllumination(0), 1);
    assert.ok(Math.abs(moonIllumination(4)) < 1e-12);
    assert.ok(Math.abs(moonIllumination(2) - 0.5) < 1e-12);
    assert.ok(Math.abs(moonIllumination(6) - 0.5) < 1e-12);
    assert.equal(moonIllumination(8), 1);
    assert.equal(moonIllumination(undefined), 1);
});

test("the sun and the moon are squares (the sun 8.6° across, as the retail screen shows it) with their sides north–south and along their path; the full moon at midnight; nothing in the rain or below the horizon", () => {
    const noon = skyEnv({ tod: 6000 });
    assert.deepEqual(skyColorAt(noon, UP), [...SUN_RGB]);
    assert.deepEqual([...SUN_RGB], [255, 255, 255], "white, as on the screen");
    assert.ok(Math.abs(2 * SUN_HALF_DEG - RETAIL.sunWidthDeg) < 0.3, "its width: the screen's");
    // at noon the sun is UP: its sides run along z (north–south) and x (its path)
    const off = (ax, az) => { const v = { x: Math.tan(ax * DEG), y: 1, z: Math.tan(az * DEG) }; const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
    assert.ok(inSquare(off(0, 0), UP, SUN_HALF_DEG) && inSquare(off(4.2, 0), UP, SUN_HALF_DEG) && inSquare(off(0, -4.2), UP, SUN_HALF_DEG));
    assert.ok(!inSquare(off(4.4, 0), UP, SUN_HALF_DEG) && !inSquare(off(0, 4.4), UP, SUN_HALF_DEG));
    assert.ok(inSquare(off(4.2, 4.2), UP, SUN_HALF_DEG), "its corner, 5.9° from the centre: a square, not a disc");
    assert.ok(!inSquare(off(-4.4, 4.4), UP, SUN_HALF_DEG));
    assert.ok(!inSquare({ x: 0, y: -1, z: 0 }, UP, SUN_HALF_DEG), "the opposite direction is never in it");
    // at tod 1300 (the sun east, 32° up): its sides are vertical and horizontal to a camera facing it
    const env = skyEnv({ tod: 1300 }), s = env.sun;
    const at = (du, dv) => { // du: degrees north–south, dv: degrees along its path
        const pv = { x: -s.y, y: s.x, z: 0 };
        const v = { x: s.x + Math.tan(dv * DEG) * pv.x, y: s.y + Math.tan(dv * DEG) * pv.y, z: Math.tan(du * DEG) };
        const n = Math.hypot(v.x, v.y, v.z);
        return { x: v.x / n, y: v.y / n, z: v.z / n };
    };
    assert.deepEqual(skyColorAt(env, at(4.2, 4.2)), [...SUN_RGB]);
    assert.notDeepEqual(skyColorAt(env, at(4.4, 0)), [...SUN_RGB]);
    assert.notDeepEqual(skyColorAt(env, at(0, -4.4)), [...SUN_RGB]);
    // the moon: a smaller square in v0.1's proportion (5.5 : 8), the full one at midnight straight up
    assert.ok(Math.abs(MOON_HALF_DEG / SUN_HALF_DEG - 5.5 / 8) < 0.02);
    const midnight = skyEnv({ tod: 18000, moon: 0 });
    assert.deepEqual(skyColorAt(midnight, UP), [...MOON_RGB]);
    assert.ok(inSquare(off(2.9, 2.9), UP, MOON_HALF_DEG) && !inSquare(off(3.1, 0), UP, MOON_HALF_DEG));
    const newMoon = skyEnv({ tod: 18000, moon: 4 });
    assert.ok(close(skyColorAt(newMoon, UP), newMoon.zenith), "new moon: just the sky");
    assert.ok(luma(skyColorAt(skyEnv({ tod: 18000, moon: 2 }), UP)) < luma(MOON_RGB), "a half moon is dimmer");
    const halo = skyColorAt(midnight, ray(90 - (MOON_HALF_DEG + MOON_HALO_END_DEG) / 2, 0, 1));
    assert.ok(luma(halo) > luma(midnight.zenith) && luma(halo) < luma(MOON_RGB) / 2, "a faint moon halo");
    assert.ok(close(skyColorAt(midnight, ray(90 - MOON_HALO_END_DEG - 0.2, 0, 1)), midnight.zenith, 1e-9), "none beyond it");
    const rain = skyEnv({ tod: 6000, wx: "rain" });
    assert.ok(close(skyColorAt(rain, UP), rain.zenith, 0.01), "rain hides the sun");
    // the sun at midnight is straight down: a downward ray (which capture never calls sky) gets no sun
    assert.ok(!close(skyColorAt(midnight, { x: 0, y: -1, z: 0 }), [...SUN_RGB], 1));
});

test("retail: the sun's halo — the sky brightens toward the sun as on the screen (red within 6 of it from 5° to 20° from the sun's centre), green like red, blue about 0.4 of the excess; a smaller, softer halo than v0.1's 17.6°", () => {
    const env = skyEnv({ tod: 1300 }), s = env.sun;
    // along the sun's row (north–south of it, at its elevation)
    const at = (deg) => ({ x: s.x * Math.cos(deg * DEG), y: s.y * Math.cos(deg * DEG), z: Math.sin(deg * DEG) });
    for (const [deg, red] of RETAIL.halo) {
        const c = skyColorAt(env, at(deg));
        assert.ok(Math.abs(c[0] - red) <= 6, `${deg}°: red ${c[0].toFixed(1)} vs the screen's ${red}`);
        const base = mixRgb(env.horizon, env.zenith, zenithShare(at(deg)));
        assert.ok(Math.abs(c[1] - base[1] - (c[0] - base[0])) < 1e-9, "green gets what red gets");
        assert.ok(Math.abs((c[2] - base[2]) - 0.4 * (c[0] - base[0])) <= 1, "blue about 0.4 of it");
    }
    assert.equal(haloWeight(at(SUN_HALO_END_DEG + 0.1), s, SUN_HALF_DEG, SUN_HALO_END_DEG), 0);
    assert.ok(SUN_HALO_END_DEG < 8 * 2.2, "inside v0.1's 17.6°");
    assert.deepEqual([...SUN_HALO_ADD], [64, 64, 26]);
});

test("the sky's bodies as skyColorAt draws them: the moon's square is MOON_HALF_DEG (not the sun's), its halo v0.1's MOON_HALO_A × (the linear share)²; a sun just under the horizon still lights the sky above it with its halo (the halo's reach, not the horizon, is the gate); a rainy sunset's glow takes the horizon's weather factors", () => {
    // the full moon straight up at midnight: its square by skyColorAt, along both of its axes
    const midnight = skyEnv({ tod: 18000, moon: 0 });
    const tilt = (ax, az) => { const v = { x: Math.tan(ax * DEG), y: 1, z: Math.tan(az * DEG) }; const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
    for (const [ax, az] of [[MOON_HALF_DEG - 0.2, 0], [0, MOON_HALF_DEG - 0.2], [MOON_HALF_DEG - 0.2, MOON_HALF_DEG - 0.2]]) {
        assert.deepEqual(skyColorAt(midnight, tilt(ax, az)), [...MOON_RGB], `${ax}, ${az}: the moon`);
    }
    for (const [ax, az] of [[MOON_HALF_DEG + 0.3, 0], [0, MOON_HALF_DEG + 0.3], [SUN_HALF_DEG - 0.2, 0]]) {
        assert.notDeepEqual(skyColorAt(midnight, tilt(ax, az)), [...MOON_RGB], `${ax}, ${az}: beyond the moon's side`);
    }
    // its halo: half way from its side to MOON_HALO_END_DEG (measured from its centre) a quarter of MOON_HALO_A
    const mid = (MOON_HALF_DEG + MOON_HALO_END_DEG) / 2;
    assert.ok(close(skyColorAt(midnight, ray(90 - mid, 0, 1)), mixRgb(midnight.zenith, MOON_RGB, MOON_HALO_A * 0.25), 1e-9), "the moon's halo: (½)² of MOON_HALO_A");
    // the sun about 2° under the west horizon: no square in the picture (the capture's sky starts above 2.9°), but its
    // halo still brightens the sky above the horizon toward it, as up to SUN_HALO_END_DEG from its centre
    let tod = 12000;
    while (Math.asin(sunDirection(tod).y) / DEG > -2) tod += 10;
    const dusk = skyEnv({ tod, moon: 0 }), s = dusk.sun;
    assert.ok(s.y < 0 && s.y > -Math.sin(3 * DEG), `the sun ${Math.asin(s.y) / DEG}° at tod ${tod}`);
    const above = ray(5, -1, 0); // 5° up, toward the west: about 7° from the sun's centre
    const share = haloWeight(above, s, SUN_HALF_DEG, SUN_HALO_END_DEG);
    assert.ok(share > 0.5, `the halo's share there: ${share}`);
    const plain = { ...dusk, discs: false }, lit = skyColorAt(dusk, above), base = skyColorAt(plain, above);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(lit[k] - Math.min(255, base[k] + SUN_HALO_ADD[k] * share)) < 1e-9, `channel ${k}: the halo added`);
    // a rainy sunset: the glow takes the weather's horizon factors (like the horizon band and the haze it colours)
    const rainy = skyEnv({ tod: 12000, wx: "rain" }), key = skyKeyframe(12000);
    assert.ok(close(rainy.glow, applyWeather(key.glow, "rain", "horizon"), 1e-9), "the glow: the horizon's factors");
    assert.ok(!close(rainy.glow, applyWeather(key.glow, "rain", "zenith"), 1), "not the zenith's");
});

test("gradient: the horizon colour in the band, the zenith colour high up, darker with height by day", () => {
    const env = skyEnv({ tod: 3000 }); // mid-morning, sun east and up, no glow
    assert.equal(env.glowA, 0);
    const westLow = skyColorAt(env, ray(0, -1, 0));
    assert.ok(close(westLow, env.horizon));
    assert.ok(close(skyColorAt(env, ray(HORIZON_BAND_DEG - 1, -1, 0)), env.horizon), "the band");
    const west70 = skyColorAt(env, ray(70, -1, 0));
    assert.ok(close(west70, env.zenith, 0.05), "high up: the zenith colour (within 0.05: e^−62/8 of the horizon is left)");
    let prev = Infinity;
    for (let e = 0; e <= 40; e += 5) {
        const l = luma(skyColorAt(env, ray(e, -1, 1)));
        assert.ok(l <= prev + 1e-9, `elevation ${e}`);
        prev = l;
    }
});

test("sunset glow: the horizon toward the sun is redder than the horizon away from it", () => {
    const env = skyEnv({ tod: 12000 }); // the sun at the west horizon (−X)
    assert.ok(env.glowA > 0);
    // west-by-south-west, 31° off the sun: outside the disc and its halo
    const west = skyColorAt(env, ray(2, -1, 0.6)), north = skyColorAt(env, ray(2, 0, -1)), south = skyColorAt(env, ray(2, 0, 1));
    const southEast = skyColorAt(env, ray(2, 1, 3));
    assert.ok(west[0] - west[2] > north[0] - north[2], "warmer toward the sun");
    assert.ok(close(north, south, 1e-6) && close(north, southEast, 1e-6), "beyond 90° from the sun only the all-round part");
    // the moon rises opposite the sun: at 13000 (the sun 3.5° under the west horizon) it stands 3.5° over the east one
    const dusk = skyEnv({ tod: 13000, moon: 0 });
    assert.ok(Math.abs(Math.asin(dusk.moon.y) / DEG - 3.5) < 0.1);
    assert.ok(close(skyColorAt(dusk, ray(3.5, 1, 0)), [...MOON_RGB], 1e-6));
});

test("fog: none before fogStart, all fog colour from fogEnd, linear between; underwater a blue haze colour, same range", () => {
    const env = skyEnv({ tod: 6000 });
    assert.equal(env.fogStart, FOG_RANGES.overworld.start);
    assert.equal(fogFraction(env, 0), 0);
    assert.equal(fogFraction(env, env.fogStart), 0);
    assert.equal(fogFraction(env, env.fogEnd), 1);
    assert.equal(fogFraction(env, 1000), 1);
    assert.ok(Math.abs(fogFraction(env, (env.fogStart + env.fogEnd) / 2) - 0.5) < 1e-12);
    assert.equal(fogFraction(env, NaN), 0);
    assert.deepEqual(env.fog, env.horizon, "the haze is the horizon colour");
    const uw = skyEnv({ tod: 6000, uw: 1 });
    assert.equal(uw.uw, true);
    // the capture already mixed the water into the albedo by distance (§6): no second, shorter water fog here
    assert.deepEqual([uw.fogStart, uw.fogEnd], [env.fogStart, env.fogEnd], "under water the haze range is the dimension's");
    for (const d of [0, 2, 8, 20, env.fogStart]) assert.equal(fogFraction(uw, d), 0, `no haze at ${d} blocks under water`);
    assert.ok(uw.fog[2] > uw.fog[0], "blue water");
    assert.ok(close(uw.fog, [...WATER_FOG_DAY]), "the day water colour at noon");
    assert.deepEqual([uw.zenith, uw.horizon], [env.zenith, env.horizon], "the sky itself is unchanged");
    const uwNight = skyEnv({ tod: 18000, uw: true });
    assert.ok(luma(uwNight.fog) < luma(uw.fog), "darker water at night");
    assert.ok(close(uwNight.fog, mixRgb(WATER_FOG_NIGHT, WATER_FOG_DAY, luma(uwNight.zenith) / luma(OVERWORLD_KEYS[1].zenith))));
    const uwRain = skyEnv({ tod: 6000, wx: "rain", uw: 1 });
    assert.deepEqual([uwRain.fogStart, uwRain.fogEnd], [env.fogStart, env.fogEnd], "rain under water: still the same range");
    const uwNether = skyEnv({ dim: "nether", uw: 1 });
    assert.deepEqual([uwNether.fogStart, uwNether.fogEnd], [FOG_RANGES.nether.start, FOG_RANGES.nether.end]);
    assert.equal(skyEnv({ tod: 6000, uw: "yes" }).uw, false, "uw is 1 or true only");
    const nether = skyEnv({ dim: "nether" }), end = skyEnv({ dim: "the_end" });
    assert.ok(nether.fogEnd < env.fogEnd && end.fogStart > env.fogStart);
});

test("skyEnv with an empty header: Overworld, noon, clear, full moon, dry", () => {
    const env = skyEnv({});
    assert.deepEqual([env.dim, env.tod, env.wx, env.uw, env.moonLight, env.discs], [DIM_OVERWORLD, 6000, "clear", false, 1, true]);
    assert.equal(env.uniform, null);
});
