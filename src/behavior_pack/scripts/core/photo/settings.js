// The photo's settings. rays: the size the world is asked at; picture: the size drawn and stored (larger than the rays: the record is enlarged by geometry, not
// by pixels, enlarge.js); air: the options of the light (corner_light.js, air.js). A film keeps its setting's id in the header (`set`) and is developed as it was
// shot: an id never changes its meaning (append only), and an unknown one is not readable, never developed with another setting.
/**
 * @typedef {{ softFoot: number, levels: boolean, guess: boolean, ripple: number }} AirOptions softFoot: a face gets light of its own at each corner while a
 *   pixel covers at most this part of a block; levels: the four corners' light levels are kept; guess: at night the torch light hidden under the sky's level is
 *   looked for; ripple: the water's crests, 0 none
 * @typedef {Readonly<{ id: number, rays: readonly [number, number], picture: readonly [number, number], air: Readonly<AirOptions> }>} PhotoSetting
 */
/** @param {number} id @param {[number, number]} rays @param {[number, number]} picture @param {AirOptions} air @returns {PhotoSetting} */
const setting = (id, rays, picture, air) => Object.freeze({ id, rays: Object.freeze(rays), picture: Object.freeze(picture), air: Object.freeze(air) });
/**
 * finest: the large picture from as many rays as 0.2.1's; two thirds more casts for a gain one has to look for. cheaper: 0.2.1's picture size from fewer rays, the
 * only one that keeps the whole photo to about a second at the iPad version's prices. middle: the large picture from the fewer rays.
 */
export const SETTINGS = Object.freeze({
    finest: setting(1, [160, 120], [240, 180], { softFoot: 0.34, levels: true, guess: true, ripple: 0.16 }),
    cheaper: setting(2, [120, 90], [160, 120], { softFoot: 0.17, levels: false, guess: false, ripple: 0 }),
    middle: setting(3, [120, 90], [240, 180], { softFoot: 0.34, levels: true, guess: true, ripple: 0.16 }),
});
/** What the shutter takes today. */
export const PHOTO_SETTING = SETTINGS.middle;
/** @param {unknown} id a film header's `set` @returns {PhotoSetting | undefined} no fallback */
export const settingOf = (id) => Object.values(SETTINGS).find((s) => s.id === id);
