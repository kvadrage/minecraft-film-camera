// A film becomes a picture: the film is read (film.js), its rays are drawn finer (enlarge.js), the light, the haze and the sky are set up for the frame
// (picture.js, air.js; processes.js for all but colour), the thin things and the mobs join it (compose.js), and every pixel is painted with our own patterns
// (patterns.js) and gets its code (palette.js). A generator: every step is small, so the darkroom's job and the viewers cut the work between ticks as they like.
// All of a picture's state is in its own objects, so developments may take turns. Pure, no Minecraft imports.
import { settingOf } from "./settings.js";
import { openFilmSteps } from "./film.js";
import { frameGround, moreSoft, picturePixels, preparePicture, softPixels } from "./picture.js";
import { enlargeRows, hillSteps, holeSteps, leafSteps, moreTables, startEnlarge } from "./enlarge.js";
import { BEST, createCompose, endCompose, painterOf, stepCompose } from "./compose.js";
import * as patterns from "./patterns.js";
import { bedSteps, blendSteps, crownSteps, lampSteps } from "./air.js";
import { PROCESSES } from "./processes.js";

/** What picture.js asks for a colour, by process. Plain objects: an engine without JIT reads them faster than a module's namespace. */
const surfaces = { ...patterns }, shapes = { painterOf };
const DRAWN = Object.freeze(Object.fromEntries(Object.entries(PROCESSES).map(([name, how]) => [name, { surfaces, shapes, air: how.air }])));
/** Rows and pixels a step takes. */
const ENLARGE_ROWS = 1, PIXELS = 60;

/**
 * A film developed, in small steps.
 * @param {string} px the store record's text "F1:..." @param {Record<string, any>} header the record's
 * @param {"color" | "bw" | "night" | "ir" | "negative"} process any other: a RangeError
 * @param {readonly [number, number]} [size] w x h, else the picture size of the film's own setting (a negative's: processes.js NEGATIVE)
 * @returns {Generator<undefined, { codes: Uint16Array, w: number, h: number } | null>} null: the film cannot be read (damaged, or a setting this version does not know)
 */
export function* developSteps(px, header, process, size) {
    if (!Object.hasOwn(PROCESSES, process)) throw new RangeError("developSteps: " + process);
    const film = yield* openFilmSteps(px, header); if (film === null) return null;   // first: a header that is none has no `set` to read
    const set = settingOf(header.set); if (set === undefined) return null;
    const how = PROCESSES[process], [w, h] = size ?? how.size ?? set.picture;
    yield; const ground = how.heat ? null : frameGround(film, header); yield;
    let frame = film, hd = header;
    if (w !== header.w) {
        const E = startEnlarge(film, header, w, h); do yield; while (moreTables(E)); yield* holeSteps(E); yield* hillSteps(E); yield* leafSteps(E);
        for (let y = 0; y < h; y += ENLARGE_ROWS) { enlargeRows(E, y, Math.min(h, y + ENLARGE_ROWS)); yield; }
        frame = E.out; hd = E.header;
    }
    const P = preparePicture(frame, hd, DRAWN[process], { ground, air: how.light ?? set.air });
    /** @type {any} */ let S = null;
    try {
        yield;
        if (!how.heat) { while (moreSoft(P)) yield; yield* blendSteps(P); yield; yield* bedSteps(P); yield; yield* crownSteps(P); yield* lampSteps(P, film.cells); yield; if (how.ahead) { yield* how.ahead(P); yield; } }
        S = createCompose(P, film.cells, film.beasts, how.deep === undefined ? BEST : { ...BEST, deep: how.deep }); do yield; while (stepCompose(S));
        const codes = new Uint16Array(w * h);
        if (how.heat) yield* how.heat(P, codes);
        else {
            for (let k = 0; k < codes.length; k += PIXELS) { picturePixels(P, codes, k, Math.min(codes.length, k + PIXELS)); yield; }
            for (let k = 0; k < codes.length; k += PIXELS) { softPixels(P, codes, k, Math.min(codes.length, k + PIXELS)); yield; }
        }
        return { codes, w, h };
    } finally {   // done, given up (the caller's return()) or broken off by an error
        if (S !== null) endCompose(S); P.p.frame = null;   // no ring is left: the tables go as soon as the caller lets the picture's state go
    }
}
