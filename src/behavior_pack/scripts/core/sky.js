// Sky and fog colours for developing photos (spec §9) — pure (no Minecraft imports), deterministic.
// Tests: tests/unit/sky.test.mjs.
//
//  * Overworld: zenith / horizon / sunset-glow keyframes over the time of day (getTimeOfDay 0..24000: 0 = 06:00,
//    6000 noon, 12000 sunset, 18000 midnight, 23000 sunrise), interpolated linearly with a wrap at 24000.
//    Calibrated against the retail game (2026-12-17, the first retail walk of v0.2: Android 26.70 against BDS 1.26.70.3,
//    the same pose photographed and seen on screen, the screen's sky sampled by the elevation of its rays): the clear day
//    (tod 1300) is a zenith (101, 146, 226) over a horizon band (142, 181, 226) that holds up to 8° above the horizon and
//    gives way to the zenith colour as 1 − e^−(elevation − 8°)/8° (within ±2 per channel from 2° to 34°); midnight (tod
//    18000) is one colour (10, 13, 23) from the zenith to the horizon. The keyframes without a retail sample keep their
//    proportions: sunrise and sunset are their v0.1 colours scaled per channel like the day key (the day key's new / old),
//    dusk and dawn are left as they were (v0.1's colours followed the classic Bedrock sky: biome sky 0x78A7FF, day fog
//    0xC0D8FF — the screen shows them darker, the zenith ×0.84–0.89, the horizon ×0.74–0.89).
//    No dither (the owner disliked the grain): the 16 levels per channel leave a few contour lines in a smooth sky — the
//    retuned day sky spans one level of blue and three of red and green (v0.1's: four of red, the lavender came from
//    red and green stepping apart under a full blue).
//  * Sun and moon from tod on Minecraft's celestial curve (celestialAngle: the game's own easing, which puts the morning
//    sun higher than a linear angle — tod 1300: 32° on the curve, 32.3° measured on the retail screen, 19.5° linear); the
//    sun moves in the east–west plane (rises at +X, noon at the zenith, sets at −X), the moon is opposite and dims with
//    its phase (0 full … 4 new). Both are SQUARES as the game draws them (the sun 8.6° across, measured; the moon in
//    v0.1's proportion to it), with their sides along north–south and along their path. Around the sun the sky brightens
//    as in the game: up to SUN_HALO_ADD added at its edge, fading linearly to nothing SUN_HALO_END_DEG from its centre
//    (measured: +64 red and green, +26 blue at the edge, gone by 15.5°). Rain and thunder hide both.
//  * Rain desaturates and darkens, the zenith nearly to a grey, the horizon less (retail, rain at tod 1300: zenith
//    (124, 126, 129), horizon (123, 138, 154)); thunder keeps v0.1's proportion to rain. Weather renders only in the
//    Overworld. Weather only colours the sky (§6 step 2, F21): it never changes the haze range, so a lit block before
//    fogStart develops the same in any weather; beyond it the haze colour (the desaturated horizon) follows the sky.
//  * Nether: one uniform colour per biome = its fog colour (no sky); End: #0B080C.
//  * Haze (fog): the horizon colour without the glow, with a start/end distance per dimension. Underwater (uw) the
//    haze colour is a blue water fog (what haze words show), but the range stays the dimension's: the capture
//    already mixed the water into every block and entity albedo by its distance (§6, capture_plan.js waterMix), so
//    a second, short water fog here would tint them twice. Light is NOT here: L already holds time and weather
//    (F21) — this is only the sky's own colour and the haze it blends toward.
// Colours are [r, g, b] in 0..255 (floats allowed); directions are unit vectors (raymath.js conventions: +X east,
// +Y up, +Z south). Pictures are developed from the raw frame, so a retune here reaches every frame developed after it,
// v0.1 frames included; a developed snapshot keeps its picture (decision 21).

export const TICKS_PER_DAY = 24000;

export const DIM_OVERWORLD = "minecraft:overworld";
export const DIM_NETHER = "minecraft:nether";
export const DIM_END = "minecraft:the_end";

/** @typedef {[number, number, number]} RGB 0..255 per channel */
/** @typedef {{x: number, y: number, z: number}} Vec3 */
/**
 * One keyframe: zenith and horizon colours, and the sunset glow (colour + strength 0..1) the horizon takes on
 * toward the sun.
 * @typedef {{ t: number, zenith: RGB, horizon: RGB, glow: RGB, glowA: number }} SkyKey
 */

const GLOW = /** @type {RGB} */ ([255, 150, 80]);

/** Overworld keyframes, sorted by t (ticks of getTimeOfDay). @type {ReadonlyArray<Readonly<SkyKey>>} */
export const OVERWORLD_KEYS = Object.freeze(/** @type {SkyKey[]} */ ([
    // v0.1 [96, 140, 222] / [214, 186, 168] scaled like the day key
    { t: 0, zenith: [81, 122, 197], horizon: [158, 156, 149], glow: [255, 160, 90], glowA: 0.6 }, // 06:00 sunrise
    { t: 1000, zenith: [101, 146, 226], horizon: [142, 181, 226], glow: GLOW, glowA: 0 }, // day (retail, tod 1300)
    { t: 11000, zenith: [101, 146, 226], horizon: [142, 181, 226], glow: GLOW, glowA: 0 }, // late afternoon
    // v0.1 [90, 122, 204] / [214, 176, 160] scaled like the day key
    { t: 12000, zenith: [76, 107, 181], horizon: [158, 147, 142], glow: [255, 140, 70], glowA: 0.65 }, // 18:00 sunset
    { t: 13000, zenith: [24, 30, 64], horizon: [62, 48, 76], glow: [200, 90, 60], glowA: 0.3 }, // dusk
    { t: 14000, zenith: [10, 13, 23], horizon: [10, 13, 23], glow: GLOW, glowA: 0 }, // night (retail, tod 18000)
    { t: 22000, zenith: [10, 13, 23], horizon: [10, 13, 23], glow: GLOW, glowA: 0 }, // before dawn
    { t: 23000, zenith: [28, 36, 78], horizon: [78, 60, 84], glow: [220, 110, 70], glowA: 0.3 }, // dawn
]).map((k) => Object.freeze(k)));

/** Nether biome fog colours (= the whole sky there). @type {Readonly<Record<string, RGB>>} */
export const NETHER_FOG = Object.freeze({
    "minecraft:hell": /** @type {RGB} */ ([51, 8, 8]), // nether wastes #330808
    "minecraft:crimson_forest": /** @type {RGB} */ ([51, 3, 3]), // #330303
    "minecraft:warped_forest": /** @type {RGB} */ ([26, 5, 26]), // #1A051A
    "minecraft:soulsand_valley": /** @type {RGB} */ ([27, 71, 69]), // #1B4745
    "minecraft:basalt_deltas": /** @type {RGB} */ ([104, 95, 112]), // #685F70
});
/** Nether biomes not in NETHER_FOG (custom biomes) use the nether wastes colour. */
export const NETHER_DEFAULT = /** @type {RGB} */ (Object.freeze([51, 8, 8]));
/** The End's sky #0B080C (spec §9). */
export const END_SKY = /** @type {RGB} */ (Object.freeze([11, 8, 12]));

/** Underwater haze colour, by day and by night (mixed by the day level). */
export const WATER_FOG_DAY = /** @type {RGB} */ (Object.freeze([40, 82, 160]));
export const WATER_FOG_NIGHT = /** @type {RGB} */ (Object.freeze([8, 14, 36]));

/** @typedef {{ readonly start: number, readonly end: number }} FogRange */
/**
 * Fog ranges in blocks: no haze before start, full fog colour at end (haze blend, §9). The same in any weather and
 * under water (see the header).
 * @type {Readonly<Record<"overworld" | "nether" | "end", FogRange>>}
 */
export const FOG_RANGES = Object.freeze({
    overworld: Object.freeze({ start: 48, end: 104 }),
    nether: Object.freeze({ start: 12, end: 64 }),
    end: Object.freeze({ start: 64, end: 160 }),
});

/**
 * Weather: desaturation (0..1) toward the colour's own grey and brightness factor, for the zenith (desat, dim) and for
 * the horizon and the glow (hDesat, hDim). Rain from the retail screen (tod 1300, the day key's colours → the rain's):
 * zenith 0.96 / 0.89, horizon 0.54 / 0.78. Thunder (no retail sample) keeps v0.1's proportion to rain (desat ×4/3, at
 * most 1; dim ×0.705). Unknown weather = clear (§6).
 */
export const WEATHER = Object.freeze({
    clear: Object.freeze({ desat: 0, dim: 1, hDesat: 0, hDim: 1 }),
    rain: Object.freeze({ desat: 0.96, dim: 0.89, hDesat: 0.54, hDim: 0.78 }),
    thunder: Object.freeze({ desat: 1, dim: 0.63, hDesat: 0.72, hDim: 0.55 }),
});

/**
 * The sun and the moon are squares (retail: the sun 8.6° across at tod 1300; the moon in v0.1's proportion to the sun,
 * 5.5 : 8); half their side, in degrees of angle from the centre to the middle of a side.
 */
export const SUN_HALF_DEG = 4.3;
export const MOON_HALF_DEG = 3;
/** The game draws the sun white (255 in every channel of the screen); the moon pale blue-grey. */
export const SUN_RGB = /** @type {RGB} */ (Object.freeze([255, 255, 255]));
export const MOON_RGB = /** @type {RGB} */ (Object.freeze([214, 222, 236]));
/**
 * The sun's halo: SUN_HALO_ADD added to the sky at the sun's edge, fading linearly with the angle from the sun's centre
 * to nothing at SUN_HALO_END_DEG (retail, tod 1300, measured along the sun's row: +64 / +64 / +26 at 4.5°, +29 / +29 /
 * +11 at 10°, gone by 15.5°).
 */
export const SUN_HALO_ADD = /** @type {RGB} */ (Object.freeze([64, 64, 26]));
export const SUN_HALO_END_DEG = 15.5;
/** The moon's faint halo: at most MOON_HALO_A of the moon colour, out to MOON_HALO_END_DEG (no retail sample: v0.1's). */
export const MOON_HALO_A = 0.18;
export const MOON_HALO_END_DEG = 6.6;
/**
 * The sky's gradient by the ray's elevation: the horizon colour up to HORIZON_BAND_DEG, then toward the zenith colour as
 * 1 − e^−(elevation − HORIZON_BAND_DEG)/GRADIENT_DEG (retail, clear and rain at tod 1300).
 */
export const HORIZON_BAND_DEG = 8;
export const GRADIENT_DEG = 8;

const DEG = Math.PI / 180;

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** @param {number} a @param {number} b @param {number} t */
const lerp = (a, b, t) => a + (b - a) * t;
/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b @param {number} t @returns {RGB} */
export const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
/** Rec. 601 luma of a 0..255 colour (0..255). @param {ArrayLike<number>} c */
export const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/**
 * The canonical dimension id ("minecraft:overworld" | "minecraft:nether" | "minecraft:the_end"); ids without the
 * namespace are accepted; anything unknown (custom dimensions) counts as the Overworld.
 * @param {unknown} dim
 * @returns {string}
 */
export function normDim(dim) {
    const s = typeof dim === "string" ? dim.toLowerCase() : "";
    const bare = s.startsWith("minecraft:") ? s.slice(10) : s;
    if (bare === "nether") return DIM_NETHER;
    if (bare === "the_end" || bare === "end") return DIM_END;
    return DIM_OVERWORLD;
}

/**
 * Dimensions whose sky light S is always 0 (F21: the Nether; the End likewise): development uses the higher
 * brightness floor there (§9).
 * @param {unknown} dim
 * @returns {boolean}
 */
export function isSkyless(dim) {
    const d = normDim(dim);
    return d === DIM_NETHER || d === DIM_END;
}

/**
 * The weather word: "clear" | "rain" | "thunder" (any letter case, as WeatherType gives it); unknown → clear.
 * @param {unknown} wx
 * @returns {"clear" | "rain" | "thunder"}
 */
export function normWeather(wx) {
    const s = typeof wx === "string" ? wx.toLowerCase() : "";
    return s === "rain" || s === "thunder" ? s : "clear";
}

/**
 * Time of day folded into [0, 24000); a non-number reads as noon (6000).
 * @param {unknown} tod
 * @returns {number}
 */
export function normTod(tod) {
    if (typeof tod !== "number" || !Number.isFinite(tod)) return 6000;
    const t = tod % TICKS_PER_DAY;
    return t < 0 ? t + TICKS_PER_DAY : t;
}

/**
 * The Overworld keyframe at a time of day, interpolated between its neighbours (wrapping 23000 → 24000 = 0).
 * @param {number} tod
 * @returns {SkyKey}
 */
export function skyKeyframe(tod) {
    const t = normTod(tod);
    const keys = OVERWORLD_KEYS;
    let i = keys.length - 1;
    for (let k = 0; k < keys.length; k++) if (keys[k].t <= t) i = k;
    const a = keys[i];
    const b = keys[(i + 1) % keys.length];
    const tb = b.t > a.t ? b.t : b.t + TICKS_PER_DAY;
    const ta = a.t <= t ? a.t : a.t - TICKS_PER_DAY;
    const f = tb === ta ? 0 : (t - ta) / (tb - ta);
    return {
        t,
        zenith: mixRgb(a.zenith, b.zenith, f),
        horizon: mixRgb(a.horizon, b.horizon, f),
        glow: mixRgb(a.glow, b.glow, f),
        glowA: lerp(a.glowA, b.glowA, f),
    };
}

/**
 * Rain desaturates toward the colour's own grey and darkens; clear returns the colour unchanged. `part` "horizon" (the
 * horizon band, the glow and so the haze) takes the weather's horizon factors, anything else the zenith's.
 * @param {ArrayLike<number>} rgb
 * @param {unknown} wx
 * @param {"zenith" | "horizon"} [part]
 * @returns {RGB}
 */
export function applyWeather(rgb, wx, part = "zenith") {
    const w = WEATHER[normWeather(wx)];
    const desat = part === "horizon" ? w.hDesat : w.desat, dim = part === "horizon" ? w.hDim : w.dim;
    const y = luma(rgb);
    return [lerp(rgb[0], y, desat) * dim, lerp(rgb[1], y, desat) * dim, lerp(rgb[2], y, desat) * dim];
}

/**
 * Minecraft's celestial angle of a time of day, 0..1 (0 = the sun at the zenith, 0.25 = the west horizon, 0.5 = straight
 * down, 0.75 = the east horizon): f = frac(tod/24000 − 0.25), then f += (1 − (cos(f·π) + 1)/2 − f)/3 — the game's own
 * easing, which lifts the morning sun and lowers the evening one (tod 0: 12.4° above the east horizon, 1300: 32.0°,
 * 12000: 12.4° above the west horizon).
 * @param {number} tod
 * @returns {number}
 */
export function celestialAngle(tod) {
    let f = normTod(tod) / TICKS_PER_DAY - 0.25;
    if (f < 0) f += 1;
    return f + (1 - (Math.cos(f * Math.PI) + 1) / 2 - f) / 3;
}

/**
 * Direction to the sun on the celestial curve: (−sin 2πf, cos 2πf, 0), f = celestialAngle(tod) — it rises in the east
 * (+X), stands at the zenith at 6000, sets in the west (−X), and points straight down at 18000.
 * @param {number} tod
 * @returns {Vec3}
 */
export function sunDirection(tod) {
    const a = celestialAngle(tod) * 2 * Math.PI;
    return { x: -Math.sin(a), y: Math.cos(a), z: 0 };
}

/** The moon is opposite the sun. @param {number} tod @returns {Vec3} */
export function moonDirection(tod) {
    const s = sunDirection(tod);
    return { x: -s.x, y: -s.y, z: -s.z };
}

/**
 * How lit the moon disc is: 1 at phase 0 (full), 0 at phase 4 (new), by cos (MoonPhaseCount 8). Unknown → 1.
 * @param {unknown} phase
 * @returns {number}
 */
export function moonIllumination(phase) {
    if (typeof phase !== "number" || !Number.isFinite(phase)) return 1;
    const p = ((Math.round(phase) % 8) + 8) % 8;
    return (1 + Math.cos((p * Math.PI) / 4)) / 2;
}

/**
 * Everything development needs about the sky of one frame, computed once per frame.
 * @typedef {{
 *   dim: string, tod: number, wx: "clear" | "rain" | "thunder", uw: boolean,
 *   uniform: RGB | null, zenith: RGB, horizon: RGB, glow: RGB, glowA: number,
 *   sun: Vec3, moon: Vec3, moonLight: number, discs: boolean,
 *   fog: RGB, fogStart: number, fogEnd: number
 * }} SkyEnv
 */

/**
 * The sky of a frame header (fields dim, biome, tod, wx, moon, uw; all optional: Overworld, noon, clear, full moon,
 * dry eye).
 * @param {{ dim?: unknown, biome?: unknown, tod?: unknown, wx?: unknown, moon?: unknown, uw?: unknown }} h
 * @returns {SkyEnv}
 */
export function skyEnv(h) {
    const dim = normDim(h.dim);
    const tod = normTod(h.tod);
    const wx = dim === DIM_OVERWORLD ? normWeather(h.wx) : "clear";
    const uw = h.uw === true || h.uw === 1;
    const sun = sunDirection(tod);
    const moon = moonDirection(tod);
    /** @type {RGB | null} */
    let uniform = null;
    /** @type {RGB} */
    let zenith = [0, 0, 0];
    /** @type {RGB} */
    let horizon = [0, 0, 0];
    /** @type {RGB} */
    let glow = [0, 0, 0];
    let glowA = 0;
    /** @type {FogRange} */
    let range = FOG_RANGES.overworld;
    if (dim === DIM_NETHER) {
        const biome = typeof h.biome === "string" ? h.biome : "";
        const c = Object.prototype.hasOwnProperty.call(NETHER_FOG, biome) ? NETHER_FOG[biome] : NETHER_DEFAULT;
        uniform = [c[0], c[1], c[2]];
        zenith = horizon = glow = uniform;
        range = FOG_RANGES.nether;
    } else if (dim === DIM_END) {
        uniform = [END_SKY[0], END_SKY[1], END_SKY[2]];
        zenith = horizon = glow = uniform;
        range = FOG_RANGES.end;
    } else {
        const k = skyKeyframe(tod);
        zenith = applyWeather(k.zenith, wx, "zenith");
        horizon = applyWeather(k.horizon, wx, "horizon");
        glow = applyWeather(k.glow, wx, "horizon");
        glowA = wx === "clear" ? k.glowA : k.glowA * 0.3;
    }
    let fog = horizon;
    if (uw) {
        // only the colour: the capture already tinted blocks and entities by their water distance (§6)
        const dayLevel = dim === DIM_OVERWORLD ? clamp(luma(zenith) / luma(OVERWORLD_KEYS[1].zenith), 0, 1) : 0.3;
        fog = mixRgb(WATER_FOG_NIGHT, WATER_FOG_DAY, dayLevel);
    }
    return {
        dim, tod, wx, uw, uniform, zenith, horizon, glow, glowA, sun, moon,
        moonLight: moonIllumination(h.moon),
        discs: dim === DIM_OVERWORLD && wx === "clear",
        fog, fogStart: range.start, fogEnd: range.end,
    };
}

/**
 * The haze fraction at a distance: 0 before fogStart, 1 from fogEnd, linear in between.
 * @param {SkyEnv} env
 * @param {number} d distance in blocks
 * @returns {number}
 */
export function fogFraction(env, d) {
    if (!(d > env.fogStart)) return 0;
    if (d >= env.fogEnd) return 1;
    return (d - env.fogStart) / (env.fogEnd - env.fogStart);
}

/**
 * Whether a ray meets a square body (the sun, the moon) of half side `halfDeg`: in the plane through the body square to
 * its direction, |u| and |v| ≤ tan(halfDeg) — u along north–south (z), v along the body's path in the east–west plane.
 * @param {Vec3} dir unit ray
 * @param {Vec3} body unit direction to the sun or moon (in the x–y plane)
 * @param {number} halfDeg
 * @returns {boolean}
 */
export function inSquare(dir, body, halfDeg) {
    const c = dir.x * body.x + dir.y * body.y + dir.z * body.z;
    if (!(c > 0)) return false;
    const lim = Math.tan(halfDeg * DEG) * c;
    // v: the axis along the path, z × body = (−body.y, body.x, 0)
    return Math.abs(dir.z) <= lim && Math.abs(-dir.x * body.y + dir.y * body.x) <= lim;
}

/**
 * A halo's share along a ray: 1 at the body's edge (halfDeg from its centre), falling linearly with the angle from its
 * centre to 0 at endDeg; 1 nearer than halfDeg, 0 beyond endDeg.
 * @param {Vec3} dir unit ray
 * @param {Vec3} body unit direction to the sun or moon
 * @param {number} halfDeg
 * @param {number} endDeg
 * @returns {number} 0..1
 */
export function haloWeight(dir, body, halfDeg, endDeg) {
    const c = clamp(dir.x * body.x + dir.y * body.y + dir.z * body.z, -1, 1);
    const ang = Math.acos(c) / DEG;
    if (ang <= halfDeg) return 1;
    if (ang >= endDeg) return 0;
    return 1 - (ang - halfDeg) / (endDeg - halfDeg);
}

/**
 * The share of the zenith colour at a ray: 0 in the horizon band (elevation ≤ HORIZON_BAND_DEG), then
 * 1 − e^−(elevation − HORIZON_BAND_DEG)/GRADIENT_DEG (retail, see the header).
 * @param {Vec3} dir unit ray
 * @returns {number} 0..1
 */
export function zenithShare(dir) {
    const e = Math.asin(clamp(dir.y, -1, 1)) / DEG - HORIZON_BAND_DEG;
    return e > 0 ? 1 - Math.exp(-e / GRADIENT_DEG) : 0;
}

/**
 * The sky colour along a unit ray: the horizon-to-zenith gradient by the ray's elevation, the sunset glow on the side
 * of the sun, then the sun's halo and the sun and moon squares (above the horizon only, clear weather only). Uniform
 * skies (Nether, End) ignore the direction.
 * @param {SkyEnv} env
 * @param {Vec3} dir
 * @returns {RGB}
 */
export function skyColorAt(env, dir) {
    if (env.uniform) return [env.uniform[0], env.uniform[1], env.uniform[2]];
    let horizon = env.horizon;
    if (env.glowA > 0) {
        const h = Math.hypot(dir.x, dir.z);
        const sh = Math.hypot(env.sun.x, env.sun.z);
        const toward = h > 1e-9 && sh > 1e-9 ? (dir.x * env.sun.x + dir.z * env.sun.z) / (h * sh) : 0;
        // the glow is strongest toward the sun, a little of it all around
        const w = env.glowA * (0.25 + 0.75 * Math.max(0, toward) ** 2);
        horizon = mixRgb(horizon, env.glow, w);
    }
    let c = mixRgb(horizon, env.zenith, zenithShare(dir));
    if (env.discs) {
        if (env.sun.y > -Math.sin(SUN_HALO_END_DEG * DEG)) {
            if (inSquare(dir, env.sun, SUN_HALF_DEG)) return [SUN_RGB[0], SUN_RGB[1], SUN_RGB[2]];
            const w = haloWeight(dir, env.sun, SUN_HALF_DEG, SUN_HALO_END_DEG);
            if (w > 0) c = [Math.min(255, c[0] + SUN_HALO_ADD[0] * w), Math.min(255, c[1] + SUN_HALO_ADD[1] * w), Math.min(255, c[2] + SUN_HALO_ADD[2] * w)];
        }
        if (env.moonLight > 0 && env.moon.y > -Math.sin(MOON_HALO_END_DEG * DEG)) {
            if (inSquare(dir, env.moon, MOON_HALF_DEG)) c = mixRgb(c, MOON_RGB, env.moonLight);
            else {
                // v0.1's soft halo: MOON_HALO_A × (the linear share)²
                const f = haloWeight(dir, env.moon, MOON_HALF_DEG, MOON_HALO_END_DEG);
                if (f > 0) c = mixRgb(c, MOON_RGB, MOON_HALO_A * f * f * env.moonLight);
            }
        }
    }
    return c;
}
