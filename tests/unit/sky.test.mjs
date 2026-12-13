// src/behavior_pack/scripts/core/sky.js — run: node --test tests/unit/sky.test.mjs
// Spec §9: sky gradient keyframes by dimension, time and weather; sun/moon disc from tod; Nether biome fog colours;
// End #0B080C; rain desaturates; haze blends toward the horizon colour by depth. Weather only colours the sky (§6
// step 2): never the haze range. Under water the capture already mixed the water in (§6): only the haze colour changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    TICKS_PER_DAY, DIM_OVERWORLD, DIM_NETHER, DIM_END, OVERWORLD_KEYS, NETHER_FOG, NETHER_DEFAULT, END_SKY,
    FOG_RANGES, WATER_FOG_DAY, WATER_FOG_NIGHT, SUN_RGB, MOON_RGB, SUN_RADIUS_DEG, MOON_RADIUS_DEG, HALO_SCALE,
    normDim, isSkyless, normWeather, normTod, skyKeyframe, applyWeather, sunDirection, moonDirection, moonIllumination,
    skyEnv, fogFraction, discWeight, skyColorAt, mixRgb, luma,
} from "../../src/behavior_pack/scripts/core/sky.js";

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

test("the sun moves in the east–west plane: east horizon at 0, zenith at 6000, west at 12000, below at 18000; the moon is opposite", () => {
    const near = (v, w) => Math.abs(v.x - w.x) < 1e-12 && Math.abs(v.y - w.y) < 1e-12 && Math.abs(v.z - w.z) < 1e-12;
    assert.ok(near(sunDirection(0), { x: 1, y: 0, z: 0 }));
    assert.ok(near(sunDirection(6000), { x: 0, y: 1, z: 0 }));
    assert.ok(near(sunDirection(12000), { x: -1, y: 0, z: 0 }));
    assert.ok(near(sunDirection(18000), { x: 0, y: -1, z: 0 }));
    for (const t of [0, 3000, 13000, 21000]) {
        const s = sunDirection(t), m = moonDirection(t);
        assert.ok(near(m, { x: -s.x, y: -s.y, z: -s.z }));
        assert.ok(Math.abs(Math.hypot(s.x, s.y, s.z) - 1) < 1e-12);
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

test("discs: the sun at noon straight up, the full moon at midnight, a halo that fades, nothing in the rain or below the horizon", () => {
    const noon = skyEnv({ tod: 6000 });
    assert.deepEqual(skyColorAt(noon, UP), [...SUN_RGB]);
    assert.equal(discWeight(UP, UP, SUN_RADIUS_DEG, 0.4), 1);
    const inside = ray(90 - SUN_RADIUS_DEG * 0.9), halo = ray(90 - SUN_RADIUS_DEG * 1.5), out = ray(90 - SUN_RADIUS_DEG * HALO_SCALE * 1.05);
    assert.equal(discWeight(inside, UP, SUN_RADIUS_DEG, 0.4), 1);
    const hw = discWeight(halo, UP, SUN_RADIUS_DEG, 0.4);
    assert.ok(hw > 0 && hw < 0.4, `halo ${hw}`);
    assert.equal(discWeight(out, UP, SUN_RADIUS_DEG, 0.4), 0);
    const midnight = skyEnv({ tod: 18000, moon: 0 });
    assert.deepEqual(skyColorAt(midnight, UP), [...MOON_RGB]);
    const newMoon = skyEnv({ tod: 18000, moon: 4 });
    const noDisc = skyColorAt(newMoon, UP);
    assert.ok(close(noDisc, newMoon.zenith), "new moon: just the sky");
    assert.ok(luma(skyColorAt(skyEnv({ tod: 18000, moon: 2 }), UP)) < luma(MOON_RGB), "a half moon is dimmer");
    const rain = skyEnv({ tod: 6000, wx: "rain" });
    assert.ok(close(skyColorAt(rain, UP), rain.zenith), "rain hides the sun");
    // the sun at midnight is straight down: a downward ray (which capture never calls sky) gets no sun
    assert.ok(!close(skyColorAt(midnight, { x: 0, y: -1, z: 0 }), [...SUN_RGB], 1));
    assert.ok(MOON_RADIUS_DEG < SUN_RADIUS_DEG);
});

test("gradient: the horizon colour low, the zenith colour from GRADIENT_TOP up, brighter toward the horizon by day", () => {
    const env = skyEnv({ tod: 3000 }); // mid-morning, sun east and up, no glow
    assert.equal(env.glowA, 0);
    const westLow = skyColorAt(env, ray(0, -1, 0));
    assert.ok(close(westLow, env.horizon));
    const west70 = skyColorAt(env, ray(70, -1, 0));
    assert.ok(close(west70, env.zenith), "above 0.6 of the height: the zenith colour");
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
    // the moon rises opposite the sun: at 12000 it sits on the east horizon
    assert.ok(close(skyColorAt(env, ray(2, 1, 0)), [...MOON_RGB], 1e-6));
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
