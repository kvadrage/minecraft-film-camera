// A film becomes a picture: the film is read (film.js), its rays are drawn finer (enlarge.js), the light, the haze and the sky are set up for the frame
// (picture.js, air.js), the thin things and the mobs join it (compose.js), and every pixel is painted with our own patterns (patterns.js) and gets its code
// (palette.js). A generator: every step is small, so the darkroom's job and the viewers cut the work between ticks as they like. Pure, no Minecraft imports.
import { settingOf } from "./settings.js";
import { openFilmSteps } from "./film.js";
import { frameGround, moreSoft, picturePixels, preparePicture, softPixels } from "./picture.js";
import { enlargeRows, moreTables, startEnlarge } from "./enlarge.js";
import { createCompose, endCompose, painterOf, stepCompose } from "./compose.js";
import * as patterns from "./patterns.js";
import * as air from "./air.js";

/** What picture.js asks for a colour. Plain objects: an engine without JIT reads them faster than a module's namespace. */
const DRAWN = Object.freeze({ surfaces: { ...patterns }, shapes: { painterOf }, air: { ...air } });
/** Rows and pixels a step takes. */
const ENLARGE_ROWS = 1, PIXELS = 60;

/**
 * A film developed, in small steps.
 * @param {string} px the store record's text "F1:..." @param {Record<string, any>} header the record's
 * @param {"color" | "bw" | "night" | "ir" | "negative"} process only "color" is drawn so far (docs/v0.3-PLAN.md, section 5: the others are area C's)
 * @param {readonly [number, number]} [size] w x h, else the picture size of the film's own setting
 * @returns {Generator<undefined, { codes: Uint16Array, w: number, h: number } | null>} null: the film cannot be read (damaged, or a setting this version does not know)
 */
export function* developSteps(px, header, process, size) {
    if (process !== "color") throw new RangeError("developSteps: " + process);
    const film = yield* openFilmSteps(px, header); if (film === null) return null;   // first: a header that is none has no `set` to read
    const set = settingOf(header.set); if (set === undefined) return null;
    yield; const ground = frameGround(film, header), [w, h] = size ?? set.picture; yield;
    let frame = film, hd = header;
    if (w !== header.w) {
        const E = startEnlarge(film, header, w, h); do yield; while (moreTables(E));
        for (let y = 0; y < h; y += ENLARGE_ROWS) { enlargeRows(E, y, Math.min(h, y + ENLARGE_ROWS)); yield; }
        frame = E.out; hd = E.header;
    }
    const P = preparePicture(frame, hd, DRAWN, { ground, air: set.air }); do yield; while (moreSoft(P));
    yield* air.blendSteps(P); yield;
    const S = createCompose(P, film.cells, film.beasts); do yield; while (stepCompose(S));
    const codes = new Uint16Array(w * h);
    for (let k = 0; k < codes.length; k += PIXELS) { picturePixels(P, codes, k, Math.min(codes.length, k + PIXELS)); yield; }
    for (let k = 0; k < codes.length; k += PIXELS) { softPixels(P, codes, k, Math.min(codes.length, k + PIXELS)); yield; }
    endCompose(S); P.p.frame = null;   // no ring is left: the tables go as soon as the caller lets the picture's state go
    return { codes, w, h };
}
