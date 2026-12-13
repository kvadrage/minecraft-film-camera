// Sky and fog colours for developing photos (spec §9) — pure (no Minecraft imports), deterministic.
// Tests: tests/unit/sky.test.mjs.
//
//  * Overworld: zenith / horizon / sunset-glow keyframes over the time of day (getTimeOfDay 0..24000: 0 = 06:00,
//    6000 noon, 12000 sunset, 18000 midnight, 23000 sunrise), interpolated linearly with a wrap at 24000. The colours
//    follow the classic Bedrock sky (biome sky 0x78A7FF, day fog 0xC0D8FF, orange sunrise/sunset glow toward the
//    sun, dark navy night). Research C5 (atmospherics.json) is not in the repo: these keyframes are the stand-in —
//    replace the numbers, not the code, when C5's values are at hand (a change alters only new snapshots, §9).
//  * Sun and moon discs from tod: the sun moves in the east–west plane (rises at +X, noon at the zenith, sets at −X),
//    the moon is opposite; the moon dims with its phase (0 full … 4 new). Rain and thunder hide both.
//  * Rain desaturates and darkens (thunder more); weather renders only in the Overworld. Weather only colours the sky
//    (§6 step 2, F21): it never changes the haze range, so a lit block before fogStart develops the same in any
//    weather; beyond it the haze colour (the desaturated horizon) follows the sky.
//  * Nether: one uniform colour per biome = its fog colour (no sky); End: #0B080C.
//  * Haze (fog): the horizon colour without the glow, with a start/end distance per dimension. Underwater (uw) the
//    haze colour is a blue water fog (what haze words show), but the range stays the dimension's: the capture
//    already mixed the water into every block and entity albedo by its distance (§6, capture_plan.js waterMix), so
//    a second, short water fog here would tint them twice. Light is NOT here: L already holds time and weather
//    (F21) — this is only the sky's own colour and the haze it blends toward.
// Colours are [r, g, b] in 0..255 (floats allowed); directions are unit vectors (raymath.js conventions: +X east,
// +Y up, +Z south).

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
    { t: 0, zenith: [96, 140, 222], horizon: [214, 186, 168], glow: [255, 160, 90], glowA: 0.6 }, // 06:00 sunrise
    { t: 1000, zenith: [120, 167, 255], horizon: [192, 216, 255], glow: GLOW, glowA: 0 }, // day
    { t: 11000, zenith: [120, 167, 255], horizon: [192, 216, 255], glow: GLOW, glowA: 0 }, // late afternoon
    { t: 12000, zenith: [90, 122, 204], horizon: [214, 176, 160], glow: [255, 140, 70], glowA: 0.65 }, // 18:00 sunset
    { t: 13000, zenith: [24, 30, 64], horizon: [62, 48, 76], glow: [200, 90, 60], glowA: 0.3 }, // dusk
    { t: 14000, zenith: [6, 8, 20], horizon: [16, 18, 36], glow: GLOW, glowA: 0 }, // night
    { t: 22000, zenith: [6, 8, 20], horizon: [16, 18, 36], glow: GLOW, glowA: 0 }, // before dawn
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

/** Weather: desaturation (0..1) and brightness factor. Unknown weather = clear (§6). */
export const WEATHER = Object.freeze({
    clear: Object.freeze({ desat: 0, dim: 1 }),
    rain: Object.freeze({ desat: 0.6, dim: 0.78 }),
    thunder: Object.freeze({ desat: 0.8, dim: 0.55 }),
});

/** Disc sizes (angular radius, degrees) and colours. */
export const SUN_RADIUS_DEG = 8;
export const MOON_RADIUS_DEG = 5.5;
export const SUN_RGB = /** @type {RGB} */ (Object.freeze([255, 248, 214]));
export const MOON_RGB = /** @type {RGB} */ (Object.freeze([214, 222, 236]));
/** A soft halo out to HALO_SCALE radii, at most HALO_A of the disc colour. */
export const HALO_SCALE = 2.2;
export const SUN_HALO_A = 0.4;
export const MOON_HALO_A = 0.18;
/** The zenith colour is reached at this height of the ray (dir.y); below it the horizon blends in. */
export const GRADIENT_TOP = 0.6;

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
 * Rain desaturates toward the colour's own grey and darkens; clear returns the colour unchanged.
 * @param {ArrayLike<number>} rgb
 * @param {unknown} wx
 * @returns {RGB}
 */
export function applyWeather(rgb, wx) {
    const w = WEATHER[normWeather(wx)];
    const y = luma(rgb);
    return [
        lerp(rgb[0], y, w.desat) * w.dim,
        lerp(rgb[1], y, w.desat) * w.dim,
        lerp(rgb[2], y, w.desat) * w.dim,
    ];
}

/**
 * Direction to the sun: tod 0 east horizon (+X), 6000 zenith, 12000 west horizon (−X), 18000 straight down.
 * @param {number} tod
 * @returns {Vec3}
 */
export function sunDirection(tod) {
    const a = (normTod(tod) / TICKS_PER_DAY) * 2 * Math.PI;
    return { x: Math.cos(a), y: Math.sin(a), z: 0 };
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
        zenith = applyWeather(k.zenith, wx);
        horizon = applyWeather(k.horizon, wx);
        glow = applyWeather(k.glow, wx);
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
 * A disc's contribution along a ray: 1 inside the disc, a fading halo out to HALO_SCALE radii, 0 beyond.
 * @param {Vec3} dir unit ray
 * @param {Vec3} body unit direction to the sun or moon
 * @param {number} radiusDeg
 * @param {number} haloA
 * @returns {number} 0..1
 */
export function discWeight(dir, body, radiusDeg, haloA) {
    const c = clamp(dir.x * body.x + dir.y * body.y + dir.z * body.z, -1, 1);
    const ang = Math.acos(c) / DEG;
    if (ang <= radiusDeg) return 1;
    const outer = radiusDeg * HALO_SCALE;
    if (ang >= outer) return 0;
    const f = 1 - (ang - radiusDeg) / (outer - radiusDeg);
    return haloA * f * f;
}

/**
 * The sky colour along a unit ray: the horizon-to-zenith gradient by the ray's height, the sunset glow on the side
 * of the sun, then the sun and moon discs (above the horizon only, clear weather only). Uniform skies (Nether, End)
 * ignore the direction.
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
    const t = clamp(dir.y / GRADIENT_TOP, 0, 1) ** 0.7;
    let c = mixRgb(horizon, env.zenith, t);
    if (env.discs) {
        if (env.sun.y > -Math.sin(SUN_RADIUS_DEG * DEG)) {
            const w = discWeight(dir, env.sun, SUN_RADIUS_DEG, SUN_HALO_A);
            if (w > 0) c = mixRgb(c, SUN_RGB, w);
        }
        if (env.moonLight > 0 && env.moon.y > -Math.sin(MOON_RADIUS_DEG * DEG)) {
            const w = discWeight(dir, env.moon, MOON_RADIUS_DEG, MOON_HALO_A) * env.moonLight;
            if (w > 0) c = mixRgb(c, MOON_RGB, w);
        }
    }
    return c;
}
