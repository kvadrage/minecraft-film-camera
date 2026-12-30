// Sky and fog colours for developing photos (spec §9) — pure (no Minecraft imports), deterministic.
// Tests: tests/unit/sky.test.mjs.
//
// Calibrated against the retail game (v0.2.1, 2026-12-18: Android 26.70 in the emulator, software GLES — not the iPad's
// Metal; 310 poses on open plains from tod 22000 round to 14000, clear, rain and thunder, 1× and 2×, the sun anywhere in
// or out of the frame; CLAUDE.md F100–F109). The game's sky follows Minecraft's own formulas, and so does this module:
//  * The sky by the time of day: the sky brightness b = clamp(2·sunY + 0.5, 0, 1) (sunY = sunDirection(tod).y on the
//    celestial curve); the zenith colour = SKY_COLOURS[weather].zenith × b, the horizon colour = …horizon ×
//    (HORIZON_FLOOR + (1 − HORIZON_FLOOR)·b) per channel — so the clear day is one sky from tod 250 to 11750, the night
//    (b = 0) a horizon (10, 12.5, 23) over a black zenith, dusk and dawn the same formula in between, and morning tod t
//    mirrors evening (36000 − t) mod 24000 exactly (F101). Rain and thunder are neutral greys by the same formula (F105).
//  * The gradient by the ray's elevation e is a sky plane: the horizon colour up to SKY_PLANE_DEG, then toward the zenith
//    colour by s = 1 − tan(SKY_PLANE_DEG)/tan(e) (F102).
//  * The sunrise and sunset tint: the horizon colour is mixed toward Minecraft's sunrise colour with its alpha ×
//    cos⁴(θ/2), θ = the angle between the VIEW (the picture's centre ray) and the sun — once per frame, the same in every
//    column of it (F103). It fades out with the sun SUNRISE_FADE_Y under the horizon. Clear weather only.
//  * The view offset: the game subtracts one amount from R, G and B over the whole sky AND the haze —
//    VIEW_OFFSET_SCALE·max(0, cos θ − VIEW_OFFSET_COS), 51 facing the sun, nothing from θ 36.9° on — while the sun is up
//    (it fades between VIEW_OFFSET_SUN_DEG), in clear weather only; terrain never changes (F100). θ again from the
//    picture's centre ray: the header's yaw and pitch, the basis develop.js casts the sky's rays with; neither the 4:3
//    window, the zoom (1× and 2×; the telephoto was not measured) nor where the sun lies in the frame matter (the data
//    rules all three out).
//  * The sun: a white square SUN_HALF_DEG·2 = 9.66° across facing the view, smaller the farther it is from the view's
//    centre (× cos^BODY_SHRINK_POW θ, F104); around it the halo, which takes back part of the offset and adds a glow:
//    per channel add = c(ψ) + m(ψ)·offset by the angle ψ from the sun's centre (SUN_HALO, out to 21.5°), the same at
//    every time of day — at sunset too, and with the sun just under the horizon (F104).
//  * The moon: a textured square MOON_HALF_DEG·2 = 4.9° across (shrinking off the centre like the sun), the full moon's
//    8×8 texels (MOON_FACE) along its sides, ADDED to the sky as the game blends it (F108: at midnight, over a black sky,
//    the screen shows the texels themselves; at dusk and dawn the light ones clip to white and the dark ones show the sky
//    under them), with a bluish halo added (MOON_HALO_ADD at its edge, gone at MOON_HALO_END_DEG). Rain and thunder hide
//    sun and moon. Stars (sparse points) are not drawn.
//  * Nether: one uniform colour per biome = its fog colour (no sky); End: #0B080C.
//  * Haze (fog): the frame's horizon colour less the view offset (the far terrain on the game's screen fades into exactly
//    that colour, F100; in rain and thunder the grey rain horizon), with a start/end distance per dimension and, in the
//    Overworld, per weather (FOG_RANGES: the game's own fog, radial from the eye — clear 76 … 112 blocks, rain and
//    thunder 26 … 80, F106). Underwater (uw) the haze colour is a blue water fog (what haze words show), but the range
//    stays the dimension's clear one in any weather: the capture already mixed the water into every block and entity
//    albedo by its distance (§6, capture_plan.js waterMix), so a second, short water fog here would tint them twice.
//    Light is NOT here: L already holds time and weather (F21) — this is only the sky's own colour and the haze it
//    blends toward.
// The picture shows each channel on 16 levels (develop.js LEVELS): the game's own sky colours already quantize to
// CIELAB ΔE76 4–7 by clear day (F107) — where the model fits the game (the sky bands at 1× and 2×, the sun, the moon,
// the haze ranges; not the telephoto, other biomes or moon phases: never measured), no model can come closer within
// today's codes.
// Colours are [r, g, b] in 0..255 (floats allowed); directions are unit vectors (raymath.js conventions: +X east,
// +Y up, +Z south). Pictures are developed from the raw frame, so a retune here reaches every frame developed after it,
// v0.1 frames included; a developed snapshot keeps its picture (decision 21).

import { forwardFromRotation } from "./raymath.js";

export const TICKS_PER_DAY = 24000;

export const DIM_OVERWORLD = "minecraft:overworld";
export const DIM_NETHER = "minecraft:nether";
export const DIM_END = "minecraft:the_end";

/** @typedef {[number, number, number]} RGB 0..255 per channel */
/** @typedef {{x: number, y: number, z: number}} Vec3 */
/** @typedef {{ zenith: RGB, horizon: RGB }} SkyColours */

/** @param {number} r @param {number} g @param {number} b @returns {Readonly<RGB>} */
const rgb = (r, g, b) => /** @type {Readonly<RGB>} */ (Object.freeze([r, g, b]));

/**
 * The Overworld's sky colours at full sky brightness (b = 1), by weather. Retail (F101, F105): the clear day's zenith
 * (120.8, 167.3, 255) — the plains' sky colour 0x78A7FF — and horizon (170, 209, 254), measured facing away from the sun
 * (the same at every daytime tod and azimuth); settled rain a grey zenith 127.2 and horizon 102, thunder 51 and 102.
 * @type {Readonly<Record<"clear" | "rain" | "thunder", Readonly<{ zenith: Readonly<RGB>, horizon: Readonly<RGB> }>>>}
 */
export const SKY_COLOURS = Object.freeze({
    clear: Object.freeze({ zenith: rgb(120.8, 167.3, 255), horizon: rgb(170, 209, 254) }),
    rain: Object.freeze({ zenith: rgb(127.2, 127.2, 127.2), horizon: rgb(102, 102, 102) }),
    thunder: Object.freeze({ zenith: rgb(51, 51, 51), horizon: rgb(102, 102, 102) }),
});
/**
 * The sky brightness b = clamp(SKY_BRIGHTNESS_GAIN·sunY + SKY_BRIGHTNESS_BIAS, 0, 1) (Minecraft's; retail F101: every
 * measured tod's horizon within ±1 level): 1 from tod 250 to 11750, 0 from about 13700 to 22300.
 */
export const SKY_BRIGHTNESS_GAIN = 2;
export const SKY_BRIGHTNESS_BIAS = 0.5;
/**
 * The share of its colour the horizon keeps at b = 0 (Minecraft's fog colour × (0.94b + 0.06) for red and green,
 * (0.91b + 0.09) for blue; retail F101: the night horizon (10, 12, 22), dusk 13000 (71, 87, 110)).
 */
export const HORIZON_FLOOR = rgb(0.06, 0.06, 0.09);
/** The horizon colour holds up to this elevation; above it the zenith's share is 1 − tan(SKY_PLANE_DEG)/tan(e) (F102). */
export const SKY_PLANE_DEG = 7.65;
/**
 * At a pitch of exactly 0 the game draws no gradient: its whole sky is the frame's horizon colour, tint and view offset
 * as usual (F102; retail: pitch 0.000 flat, ±0.5° normal; the sun's halo on top as anywhere). A header keeps the pitch to
 * 0.01°, so a header pitch of 0 stands for |pitch| < 0.005° — in practice the exact 0 a player has after a spawn or a
 * teleport, until the view tilts (a header without a pitch develops at pitch 0, develop.js's default, and so flat too).
 * false = the gradient at every pitch.
 */
export const FLAT_SKY_AT_LEVEL_VIEW = true;

/**
 * Minecraft's sunrise and sunset colour while |sunY| ≤ SUNRISE_SUN_Y (F103): g = sunY/0.4·0.5 + 0.5, the colour
 * 255·(0.3g + 0.7, 0.7g² + 0.2, 0.2), its alpha (1 − (1 − sin πg)·0.99)²; under the horizon the alpha fades by
 * clamp(1 + sunY/SUNRISE_FADE_Y, 0, 1) — gone with the sun 3.7° under (retail: w 0.92 … 0.06 at −0.24° … −3.47°).
 */
export const SUNRISE_SUN_Y = 0.4;
export const SUNRISE_FADE_Y = 0.065;

/**
 * The view offset (F100): VIEW_OFFSET_SCALE·max(0, cos θ − VIEW_OFFSET_COS) is taken from R, G and B of the whole sky
 * and the haze, θ = the angle between the view and the sun — retail −51 at θ 0, −45 at 12°, −29 at 24°, −12 at 32°,
 * −2 at 36°, 0 from 37° on (rms 0.26 levels over 55 poses, at 1× and 2×, the sun inside, outside or off the window).
 * It fades with the sun's elevation from 0 at VIEW_OFFSET_SUN_DEG[0] to full at VIEW_OFFSET_SUN_DEG[1] (degrees;
 * retail: about half at −0.24°, none from −1° on). Clear weather only: none in rain or thunder, none toward the moon.
 */
export const VIEW_OFFSET_SCALE = 255;
export const VIEW_OFFSET_COS = 0.8;
export const VIEW_OFFSET_SUN_DEG = Object.freeze([-0.9, 0.3]);

/** The sun is a square (retail: 158 px at 1×, 316 at 2× = 9.66° across, hard edges, F104); half its side, in degrees. */
export const SUN_HALF_DEG = 4.83;
/**
 * The sun's square shrinks with the angle θ between the view and it: half its side = SUN_HALF_DEG·cos(θ)^BODY_SHRINK_POW
 * (retail, measured in the sun's own plane: 4.83 at θ 0, 4.70 at 12°, 4.54 at 18°, 4.32 at 24°, 3.80 at 33.7°, 3.68 at
 * 35.8°, within 0.02° of the law; the same at 1× and 2×, in every direction from the centre and at every tod — F104).
 * The moon is assumed to do the same (measured near the centre only: 2.40 at 10°).
 */
export const BODY_SHRINK_POW = 1.28;
/**
 * The game draws the sun white (255 in every channel of the screen), at every time of day — while its centre is above the
 * true horizon: with the sun 3.47° under it (tod 13000) the rays its square would reach above the horizon show only its
 * glow on the client (111–115, 118–122, 119–121 facing west: the fix round's re-walk, F127), while at 4.56° up (tod 12500)
 * its square shows whole, its bottom row under the horizon too (F126). The moon is drawn alike (not measured setting).
 */
export const SUN_RGB = rgb(255, 255, 255);
/**
 * The sun's halo (F104), by ψ = the angle from the sun's centre (degrees): rows [ψ, cRG, mRG, cB, mB] — red and green
 * get cRG + mRG·offset, blue cB + mB·offset, added to the sky (which already lost the offset): near the sun the offset is
 * taken back and a glow added, the same at every time of day (retail, least squares over 45,000 grid samples of the
 * clear poses within 21° of the sun, 1° rings, rms 2.2–3.4 levels on red and green — the game's halo is a blocky
 * texture —, 0.7–1.8 on blue). Linear between the rows; the first row's values up to the sun's edge, nothing beyond the
 * last.
 * @type {ReadonlyArray<readonly number[]>}
 */
export const SUN_HALO = Object.freeze([
    [5.5, 30.67, 0.945, 12.47, 0.37], [6.5, 25.77, 0.901, 10.04, 0.373], [7.5, 20.49, 0.879, 7.38, 0.373],
    [8.5, 17.32, 0.765, 6.5, 0.31], [9.5, 11.81, 0.731, 4.06, 0.301], [10.5, 7.27, 0.69, 2.04, 0.286],
    [11.5, 4.02, 0.62, 0.55, 0.263], [12.5, 1.67, 0.526, -0.31, 0.216], [13.5, 0.22, 0.427, -0.86, 0.178],
    [14.5, -0.9, 0.335, -0.9, 0.126], [15.5, -0.93, 0.232, -0.56, 0.069], [16.5, -0.89, 0.158, -0.25, 0.033],
    [17.5, -0.77, 0.105, -0.12, 0.016], [18.5, -0.38, 0.057, 0, 0.005], [19.5, -0.12, 0.024, 0, 0.002],
    [20.5, 0, 0.012, 0, 0], [21.5, 0, 0, 0, 0],
].map((r) => Object.freeze(r)));
/** Beyond this angle from the sun's centre there is no halo (the table's last row). */
export const SUN_HALO_END_DEG = 21.5;

/** The moon is a square too (retail: the full moon's face 80 px at 1× = 4.9° across, F108); half its side, in degrees, facing the view. */
export const MOON_HALF_DEG = 2.45;
/**
 * The full moon's texel colours: the screen's own values at midnight with the moon at the zenith, over a black sky — so
 * exactly what the game adds to the sky (F108: at tod 13000 the texel (80, 86, 102) over the sky (71, 87, 110) shows
 * (151, 173, 212), the light texels clip to white).
 */
export const MOON_TEXELS = Object.freeze([
    rgb(217, 228, 255), rgb(175, 184, 204), rgb(144, 151, 165), rgb(116, 125, 147), rgb(95, 103, 122), rgb(80, 86, 102),
]);
/**
 * The full moon's 8×8 face: MOON_TEXELS indices, row 0 along +v (its path's forward side: west at the zenith), column 0
 * at −u (north) — read off the retail screen at tod 18000 (the moon at the zenith).
 * @type {ReadonlyArray<ReadonlyArray<number>>}
 */
export const MOON_FACE = Object.freeze([
    [0, 0, 0, 0, 2, 0, 5, 4],
    [0, 2, 1, 0, 0, 0, 4, 4],
    [0, 2, 1, 0, 1, 0, 3, 4],
    [0, 1, 1, 2, 1, 0, 5, 5],
    [2, 0, 0, 2, 1, 1, 4, 4],
    [0, 1, 1, 1, 1, 0, 3, 4],
    [3, 5, 4, 4, 4, 3, 5, 4],
    [4, 4, 4, 5, 4, 4, 4, 4],
].map((r) => Object.freeze(r)));
/**
 * The moon's halo: MOON_HALO_ADD added at its edge, fading linearly with the angle from its centre to nothing at
 * MOON_HALO_END_DEG (retail, the full moon at tod 18000: (16, 23, 40) at its edge, (10, 15, 27) at 4.5°, gone by 9°).
 */
export const MOON_HALO_ADD = rgb(16, 23, 40);
export const MOON_HALO_END_DEG = 9;

/** @typedef {{ readonly start: number, readonly end: number }} FogRange */
/**
 * Fog ranges in blocks: no haze before start, full fog colour at end (haze blend, §9), by the distance from the eye. The
 * Overworld's are the retail game's own fog at the client's render distance of 7 chunks (F106), radial (the same at the
 * picture's centre and its sides):
 *  * `overworld`, clear weather: terrain unchanged out to 76 blocks, then linear to the horizon colour (less the view
 *    offset) at 112. A host at simulation distance 4 (the iPad) lets the capture resolve terrain out to 64–80 blocks (the
 *    ticking chunks, F46; depth code 28 = 73.7 blocks): it stays clear, as on the game's screen (v0.2.0 hazed it from 48
 *    blocks).
 *  * `weather`, rain and thunder with a dry eye: linear from 26 blocks to the grey rain horizon at 80 — 102 by day, 95 at
 *    sunset, (6, 6, 9) at night; rain and thunder alike (6 retail poses, rms 0.5–1.3 % of the way).
 * The far pixels the capture cannot resolve (haze words) are the haze colour — but core/develop.js draws one just above
 * the horizon as the sky along its ray (HAZE_SKY_MAX_DY: its sun and moon) and one below it as the frame's ground hazed
 * at its flat distance (groundOf; 0.2.1's fix round). Under water the dimension's clear range holds in any weather (see
 * the header).
 * @type {Readonly<Record<"overworld" | "weather" | "nether" | "end", FogRange>>}
 */
export const FOG_RANGES = Object.freeze({
    overworld: Object.freeze({ start: 76, end: 112 }),
    weather: Object.freeze({ start: 26, end: 80 }),
    nether: Object.freeze({ start: 12, end: 64 }),
    end: Object.freeze({ start: 64, end: 160 }),
});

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
/**
 * The underwater haze's day level in the Overworld = the sky brightness b × the share of the open sky's light the weather
 * leaves by day (F61, settled: 15 clear, 12 rain, 10 thunder of 15) — so clear water follows the time of day alone, and
 * rain and thunder dim it like the light, not like their zenith greys (thunder's 51 would make it a third darker). Not
 * measured on a client: no retail sample under water in rain or thunder.
 * @type {Readonly<Record<"clear" | "rain" | "thunder", number>>}
 */
export const WATER_DAY_LIGHT = Object.freeze({ clear: 1, rain: 12 / 15, thunder: 10 / 15 });

const DEG = Math.PI / 180;
const TAN_PLANE = Math.tan(SKY_PLANE_DEG * DEG);
const COS_HALO_END = Math.cos(SUN_HALO_END_DEG * DEG);
const COS_MOON_HALO_END = Math.cos(MOON_HALO_END_DEG * DEG);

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
 * How lit the moon disc is: 1 at phase 0 (full), 0 at phase 4 (new), by cos (MoonPhaseCount 8) — the full moon's texels
 * and halo are added × this (only the full moon was measured, F108). Unknown → 1.
 * @param {unknown} phase
 * @returns {number}
 */
export function moonIllumination(phase) {
    if (typeof phase !== "number" || !Number.isFinite(phase)) return 1;
    const p = ((Math.round(phase) % 8) + 8) % 8;
    return (1 + Math.cos((p * Math.PI) / 4)) / 2;
}

/**
 * The sky brightness of a time of day: clamp(2·sunY + 0.5, 0, 1) (see SKY_BRIGHTNESS_GAIN).
 * @param {number} tod
 * @returns {number} 0..1
 */
export function skyBrightness(tod) {
    return clamp(SKY_BRIGHTNESS_GAIN * sunDirection(tod).y + SKY_BRIGHTNESS_BIAS, 0, 1);
}

/**
 * The Overworld's zenith and horizon colours at a time of day in a weather, before the sunrise tint and the view
 * offset (the sky facing away from the sun): SKY_COLOURS scaled by the sky brightness (F101, F105).
 * @param {number} tod
 * @param {unknown} wx
 * @returns {SkyColours}
 */
export function skyColours(tod, wx) {
    const c = SKY_COLOURS[normWeather(wx)], b = skyBrightness(tod);
    /** @type {RGB} */
    const zenith = [c.zenith[0] * b, c.zenith[1] * b, c.zenith[2] * b];
    /** @type {RGB} */
    const horizon = [0, 0, 0];
    for (let k = 0; k < 3; k++) horizon[k] = c.horizon[k] * (HORIZON_FLOOR[k] + (1 - HORIZON_FLOOR[k]) * b);
    return { zenith, horizon };
}

/**
 * Minecraft's sunrise / sunset colour and its alpha at a time of day (SUNRISE_SUN_Y, SUNRISE_FADE_Y); alpha 0 when the
 * sun is more than 0.4 of its height from the horizon or SUNRISE_FADE_Y under it.
 * @param {number} tod
 * @returns {{ rgb: RGB, alpha: number }}
 */
export function sunriseColour(tod) {
    const f = sunDirection(tod).y;
    if (f < -SUNRISE_SUN_Y || f > SUNRISE_SUN_Y) return { rgb: [0, 0, 0], alpha: 0 };
    const g = (f / SUNRISE_SUN_Y) * 0.5 + 0.5;
    let alpha = (1 - (1 - Math.sin(Math.PI * g)) * 0.99) ** 2;
    if (f < 0) alpha *= clamp(1 + f / SUNRISE_FADE_Y, 0, 1);
    return { rgb: [255 * (0.3 * g + 0.7), 255 * (0.7 * g * g + 0.2), 255 * 0.2], alpha };
}

/**
 * The view offset of a frame: VIEW_OFFSET_SCALE·max(0, cos θ − VIEW_OFFSET_COS), faded by the sun's elevation (F100).
 * The caller passes 0 for weather other than clear.
 * @param {number} cosTheta cos of the angle between the view and the sun
 * @param {number} sunY the sun direction's y
 * @returns {number} 0 … 51
 */
export function viewOffset(cosTheta, sunY) {
    const el = Math.asin(clamp(sunY, -1, 1)) / DEG;
    const [off, full] = VIEW_OFFSET_SUN_DEG;
    return VIEW_OFFSET_SCALE * Math.max(0, cosTheta - VIEW_OFFSET_COS) * clamp((el - off) / (full - off), 0, 1);
}

/**
 * Everything development needs about the sky of one frame, computed once per frame.
 * @typedef {{
 *   dim: string, tod: number, wx: "clear" | "rain" | "thunder", uw: boolean,
 *   uniform: RGB | null, zenith: RGB, horizon: RGB, flat: boolean, view: Vec3, cosView: number, offset: number,
 *   sun: Vec3, sunHalf: number, moon: Vec3, moonHalf: number, moonLight: number, discs: boolean,
 *   fog: RGB, fogStart: number, fogEnd: number
 * }} SkyEnv
 *   horizon: the frame's horizon colour, the sunrise tint mixed in by the view; flat: no gradient (a level view,
 *   FLAT_SKY_AT_LEVEL_VIEW); view: the picture's centre ray; cosView: cos of its angle to the sun; offset: the view offset
 *   taken from the whole sky and the haze; sunHalf, moonHalf: half the side of the sun's and the moon's squares in this
 *   frame (bodyHalf).
 */

/**
 * The sky of a frame header (fields dim, biome, tod, wx, moon, uw, yaw, pitch; all optional: Overworld, noon, clear,
 * full moon, dry eye, yaw 0, pitch 0 — develop.js's defaults). The view is the picture's centre ray, from the header's
 * yaw and pitch as develop.js casts the frame's rays (the vfov does not matter at 1× and 2×, F100).
 * @param {{ dim?: unknown, biome?: unknown, tod?: unknown, wx?: unknown, moon?: unknown, uw?: unknown, yaw?: unknown, pitch?: unknown }} h
 * @returns {SkyEnv}
 */
export function skyEnv(h) {
    const dim = normDim(h.dim);
    const tod = normTod(h.tod);
    const wx = dim === DIM_OVERWORLD ? normWeather(h.wx) : "clear";
    const uw = h.uw === true || h.uw === 1;
    const sun = sunDirection(tod);
    const moon = moonDirection(tod);
    const num = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const view = forwardFromRotation(num(h.yaw), num(h.pitch));
    const cosView = clamp(view.x * sun.x + view.y * sun.y + view.z * sun.z, -1, 1);
    /** @type {RGB | null} */
    let uniform = null;
    /** @type {RGB} */
    let zenith = [0, 0, 0];
    /** @type {RGB} */
    let horizon = [0, 0, 0];
    let offset = 0;
    /** @type {FogRange} */
    let range = FOG_RANGES.overworld;
    if (dim === DIM_NETHER) {
        const biome = typeof h.biome === "string" ? h.biome : "";
        const c = Object.prototype.hasOwnProperty.call(NETHER_FOG, biome) ? NETHER_FOG[biome] : NETHER_DEFAULT;
        uniform = [c[0], c[1], c[2]];
        zenith = [c[0], c[1], c[2]];
        horizon = [c[0], c[1], c[2]];
        range = FOG_RANGES.nether;
    } else if (dim === DIM_END) {
        uniform = [END_SKY[0], END_SKY[1], END_SKY[2]];
        zenith = [END_SKY[0], END_SKY[1], END_SKY[2]];
        horizon = [END_SKY[0], END_SKY[1], END_SKY[2]];
        range = FOG_RANGES.end;
    } else {
        const c = skyColours(tod, wx);
        zenith = c.zenith;
        horizon = c.horizon;
        if (wx === "clear") {
            const rise = sunriseColour(tod);
            const w = rise.alpha * ((1 + cosView) / 2) ** 2; // cos⁴(θ/2)
            if (w > 0) horizon = mixRgb(horizon, rise.rgb, w);
            offset = viewOffset(cosView, sun.y);
        } else if (!uw) {
            range = FOG_RANGES.weather; // the game's rain fog (F106); an eye under water keeps the clear range
        }
    }
    /** @type {RGB} */
    let fog = [Math.max(0, horizon[0] - offset), Math.max(0, horizon[1] - offset), Math.max(0, horizon[2] - offset)];
    if (uw) {
        // only the colour: the capture already tinted blocks and entities by their water distance (§6)
        const dayLevel = dim === DIM_OVERWORLD ? skyBrightness(tod) * WATER_DAY_LIGHT[wx] : 0.3;
        fog = mixRgb(WATER_FOG_NIGHT, WATER_FOG_DAY, dayLevel);
    }
    return {
        dim, tod, wx, uw, uniform, zenith, horizon, flat: FLAT_SKY_AT_LEVEL_VIEW && num(h.pitch) === 0, view, cosView, offset,
        sun, sunHalf: bodyHalf(SUN_HALF_DEG, cosView), moon, moonHalf: bodyHalf(MOON_HALF_DEG, -cosView),
        moonLight: moonIllumination(h.moon),
        discs: dim === DIM_OVERWORLD && wx === "clear",
        fog, fogStart: range.start, fogEnd: range.end,
    };
}

/**
 * Half the side of a sky body's square in a frame: full facing the view, × cos(θ)^BODY_SHRINK_POW off its centre (F104);
 * 0 behind the view (never in a picture).
 * @param {number} half the body's half side facing the view (SUN_HALF_DEG, MOON_HALF_DEG)
 * @param {number} cosTheta cos of the angle between the view and the body
 * @returns {number}
 */
export function bodyHalf(half, cosTheta) {
    return cosTheta > 0 ? half * Math.min(1, cosTheta) ** BODY_SHRINK_POW : 0;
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
 * A ray's place on a square body (the sun, the moon) of half side `halfDeg`: in the plane through the body square to its
 * direction, u along north–south (z) and v along the body's path in the east–west plane (z × body), both as fractions
 * of tan(halfDeg) — inside the square when |u| ≤ 1 and |v| ≤ 1; null for a ray facing away from it.
 * @param {Vec3} dir unit ray
 * @param {Vec3} body unit direction to the sun or moon (in the x–y plane)
 * @param {number} halfDeg
 * @returns {{ u: number, v: number } | null}
 */
export function squareUV(dir, body, halfDeg) {
    const c = dir.x * body.x + dir.y * body.y + dir.z * body.z;
    if (!(c > 0)) return null;
    const lim = Math.tan(halfDeg * DEG) * c;
    return { u: dir.z / lim, v: (-dir.x * body.y + dir.y * body.x) / lim };
}

/**
 * Whether a ray meets a square body (the sun, the moon) of half side `halfDeg` (see squareUV).
 * @param {Vec3} dir unit ray
 * @param {Vec3} body unit direction to the sun or moon (in the x–y plane)
 * @param {number} halfDeg
 * @returns {boolean}
 */
export function inSquare(dir, body, halfDeg) {
    const q = squareUV(dir, body, halfDeg);
    return q !== null && Math.abs(q.u) <= 1 && Math.abs(q.v) <= 1;
}

/**
 * The zenith's share at a ray: 0 up to SKY_PLANE_DEG of elevation, then 1 − tan(SKY_PLANE_DEG)/tan(e) (F102).
 * @param {Vec3} dir unit ray
 * @returns {number} 0..1
 */
export function planeShare(dir) {
    const h = Math.hypot(dir.x, dir.z);
    if (!(dir.y > TAN_PLANE * h)) return 0;
    return h > 0 ? 1 - (TAN_PLANE * h) / dir.y : 1;
}

/**
 * The sun's halo at ψ degrees from its centre: [cRG, mRG, cB, mB] interpolated in SUN_HALO (the first row's up to it,
 * zeros beyond the last).
 * @param {number} psi
 * @returns {readonly number[]}
 */
export function sunHalo(psi) {
    const t = SUN_HALO;
    if (!(psi > t[0][0])) return t[0].slice(1);
    for (let k = 1; k < t.length; k++) {
        if (psi <= t[k][0]) {
            const a = t[k - 1], b = t[k], f = (psi - a[0]) / (b[0] - a[0]);
            return [lerp(a[1], b[1], f), lerp(a[2], b[2], f), lerp(a[3], b[3], f), lerp(a[4], b[4], f)];
        }
    }
    return [0, 0, 0, 0];
}

/**
 * The full moon's texel at a place on its square (u, v in −1…1, see squareUV).
 * @param {number} u @param {number} v
 * @returns {Readonly<RGB>}
 */
export function moonTexel(u, v) {
    const n = MOON_FACE.length;
    const i = clamp(Math.floor(((u + 1) / 2) * n), 0, n - 1), j = clamp(Math.floor(((1 - v) / 2) * n), 0, n - 1);
    return MOON_TEXELS[MOON_FACE[j][i]];
}

/**
 * The sky colour along a unit ray: the horizon-to-zenith gradient by the ray's elevation (none in a level view: env.flat),
 * less the frame's view offset;
 * then, in clear Overworld weather, the sun's halo (added) and square (white), the moon's halo and face (both added) —
 * a body's square only while its centre is above the true horizon (SUN_RGB), its halo always.
 * Uniform skies (Nether, End) ignore the direction. Every channel 0..255.
 * @param {SkyEnv} env
 * @param {Vec3} dir
 * @returns {RGB}
 */
export function skyColorAt(env, dir) {
    if (env.uniform) return [env.uniform[0], env.uniform[1], env.uniform[2]];
    const s = env.flat ? 0 : planeShare(dir), off = env.offset;
    let r = lerp(env.horizon[0], env.zenith[0], s) - off;
    let g = lerp(env.horizon[1], env.zenith[1], s) - off;
    let b = lerp(env.horizon[2], env.zenith[2], s) - off;
    if (env.discs) {
        const sun = env.sun, cs = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
        if (cs > COS_HALO_END) {
            if (sun.y > 0 && inSquare(dir, sun, env.sunHalf)) return [SUN_RGB[0], SUN_RGB[1], SUN_RGB[2]];
            const h = sunHalo(Math.acos(Math.min(1, cs)) / DEG);
            const rg = h[0] + h[1] * off;
            r += rg;
            g += rg;
            b += h[2] + h[3] * off;
        }
        const moon = env.moon, light = env.moonLight, cm = dir.x * moon.x + dir.y * moon.y + dir.z * moon.z;
        if (light > 0 && cm > COS_MOON_HALO_END) {
            const q = moon.y > 0 ? squareUV(dir, moon, env.moonHalf) : null;
            if (q && Math.abs(q.u) <= 1 && Math.abs(q.v) <= 1) {
                // added, as the game blends it (F108): over dusk's sky the light texels clip to white
                const t = moonTexel(q.u, q.v);
                r += t[0] * light;
                g += t[1] * light;
                b += t[2] * light;
            } else {
                const psi = Math.acos(Math.min(1, cm)) / DEG;
                const f = light * clamp(1 - (psi - env.moonHalf) / (MOON_HALO_END_DEG - env.moonHalf), 0, 1);
                r += MOON_HALO_ADD[0] * f;
                g += MOON_HALO_ADD[1] * f;
                b += MOON_HALO_ADD[2] * f;
            }
        }
    }
    return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255)];
}
