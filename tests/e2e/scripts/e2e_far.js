// E2E tests of far land (docs/v0.3-DESIGN.md, build order steps 1 and 4): pictures whose far part lies in chunks that are in
// memory without ticking, through the real shutter and queue. Test names start with "capture: far land", so the filter
// "capture:" runs them with the capture area.
//
// A simulated player loads no chunk. Land asleep is made with ticking areas: a ticking chunk keeps its neighbours in memory,
// in x three to either side when its x is even, else two; in z three when its z is odd, else two (F175). Two strips one chunk
// wide run away from the photographer to the left and right of the view and hold everything between and around them; the
// photographer's own circle (chunk distance² ≤ 17) ticks what of it is near. The scene stands where neither ticks.
import { world, system, BlockPermutation, GameMode } from "@minecraft/server";
import { M, test, check, info, waitFor, sleep, dim, cmd, Y, ZONES, spawnSim, persist, engineErrorCount, engineErrorsSince } from "./e2e_harness.js";
import { camera, filmRolls, openFrame } from "./e2e_fixtures.js";
import { settledClearSky } from "./e2e_capture.js";
import { __captureTest } from "./engine/capture_engine.js";
import { MC_ENV } from "./engine/capture_env.js";
import { dimensionAdapter } from "./engine/capture_world.js";
import { createFarLand } from "./engine/far_reader.js";
import { FAR_COPY_PREFIX, TINT_BASE, PLAINS_TINT, FIXED_TINT, tintKind } from "./core/far_read.js";
import { FAR_REACH } from "./core/reach.js";
import { readFrame, deleteRoll } from "./core/film_store.js";
import { kindOf, depthOf, depthCode, unpackPixel, KIND_BLOCK, KIND_HAZE, KIND_SKY } from "./core/pixel.js";
import { LAND } from "./core/photo/surface.js";
import { blockIdsV1 } from "./data/block_colors_v1.js";
import { basisFromRotation, rayCamera, rayDir } from "./core/raymath.js";
import { zoomFov } from "./core/zoom.js";

/** The photographer's chunk: x odd and z even, so that the strips three chunks beside it have an even x and end in an odd z. */
const C = -31, D = -30, AT = Object.freeze({ x: C * 16 + 8, z: D * 16 + 15 });
const AT_FEET = Object.freeze({ x: AT.x, y: Y, z: AT.z });
const STRIPS = [C - 3, C + 3];
/** The strips' rows; they hold three rows more, D + 8 the last. */
const ROWS = Object.freeze([D - 1, D + 5]);
/** The box whose chunks tick while the scene is built, and for the picture of the same land awake (99 chunks: an area holds 100 at most). */
const VIEW = Object.freeze({ x0: (C - 5) * 16, x1: (C + 5) * 16 + 15, z0: (D - 1) * 16, z1: (D + 7) * 16 + 15 });
/** … and with it the one chunk of the eighth row that holds a tower (OUTSIDE, below). */
const EIGHTH = Object.freeze({ x0: (C + 1) * 16, x1: (C + 1) * 16 + 15, z0: (D + 8) * 16, z1: (D + 8) * 16 + 15 });
/** Both tick. */
const viewTicks = async () => { const a = await area("view", VIEW.x0, VIEW.z0, VIEW.x1, VIEW.z1); return await area("eighth", EIGHTH.x0, EIGHTH.z0, EIGHTH.x1, EIGHTH.z1) && a; };
const noView = () => { noArea("view"); noArea("eighth"); };
/** Wool towers 5 × 5 × 16 round their middle: colour, blocks to the right of and ahead of the photographer (it looks along +z). */
const TOWERS = Object.freeze([["red", -30, 52], ["yellow", 5, 80], ["blue", -12, 99]]);
/** One more, 109 blocks out, two by two and tall: past FAR_REACH a ray only learns that land is there (0.3.1) … */
const PAST = Object.freeze({ r: 54, a: 95 });
/**
 * … and three more for which land the game draws there (core/reach.js landDrawn, 0.3.3; the photographer stands at 8.5, 15.5 in its chunk).
 * BEYOND, 113 blocks out and seven chunks ahead by the chunks' count: its chunk's middle is 104.5 blocks ahead, inside the square, so it is land (0.3.2: sky).
 * OUTSIDE, 117 blocks out in the eighth chunk: the middle of that one is 120.5 blocks ahead, outside the square, so its place is sky, though its cubes are
 * within their limit. TALL, at the side in the seventh chunk, 46 blocks high: its two lower cubes are 122.3 and 123.7 blocks from the eye, the third 127.0,
 * past LAND_CUBES 125.9: land up to y -33, sky above.
 */
const BEYOND = Object.freeze({ r: 30, a: 109 }), OUTSIDE = Object.freeze({ r: 16, a: 118 }), TALL = Object.freeze({ r: 63, a: 104, top: 45 });
/** All four as boxes: from and to, to the right of and ahead of the photographer, and the top above the ground. */
const FOUR = Object.freeze({
    past: [PAST.r, PAST.a, PAST.r + 1, PAST.a + 1, 39],
    beyond: [BEYOND.r - 2, BEYOND.a - 2, BEYOND.r + 2, BEYOND.a + 2, 15],
    outside: [OUTSIDE.r - 2, OUTSIDE.a - 2, OUTSIDE.r + 2, OUTSIDE.a + 2, 15],
    tall: [TALL.r, TALL.a, TALL.r + 3, TALL.a + 3, TALL.top],
});
/** All four, of a block or taken away. @param {string | null} id */
function farthest(id) {
    for (const [r0, a0, r1, a1, top] of Object.values(FOUR)) fill(AT.x + r0, Y, AT.z + a0, AT.x + r1, Y + top, AT.z + a1, id ?? "air");
}
/** Whether a cell lies in one of them. @param {any} l @param {readonly number[]} box */
const inBox = (l, [r0, a0, r1, a1, top]) => !!l && l.x >= AT.x + r0 && l.x <= AT.x + r1 && l.z >= AT.z + a0 && l.z <= AT.z + a1 && l.y >= Y && l.y <= Y + top;
const areaName = (/** @type {string} */ n) => `e2e_fl_${n}`;
const fill = (x0, y0, z0, x1, y1, z1, id) => cmd(`fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${id}`);
/**
 * Single blocks in far land: name, [x, z, y] from the photographer's feet, type, states. Chunk columns begin at x 8 and 24
 * and at z 65 and 81: the bed lies over the edge of two.
 */
const CELLS = Object.freeze([
    ["bed, foot", [20, 64, 0], "bed", { direction: 0, head_piece_bit: false }],
    ["bed, head", [20, 65, 0], "bed", { direction: 0, head_piece_bit: true }],
    ["door, lower half", [30, 66, 0], "wooden_door", { upper_block_bit: false }],
    ["door, upper half", [30, 66, 1], "wooden_door", { upper_block_bit: true }],
    ["sunflower, lower half", [23, 70, 0], "sunflower", { upper_block_bit: false }],
    ["sunflower, upper half", [23, 70, 1], "sunflower", { upper_block_bit: true }],
    ["stairs", [24, 68, 0], "oak_stairs", { weirdo_direction: 2, upside_down_bit: true }],
    ["chest", [38, 68, 0], "chest", {}],
    ["leaves", [39, 80, 0], "oak_leaves", { persistent_bit: true }],
    ["water", [36, 72, -1], "water", {}],
    ["structure void", [34, 70, 0], "structure_void", {}],
    ["a block outside the colour table", [32, 71, 0], "filmcam:darkroom_table", {}],
]);
const fullId = (/** @type {string} */ id) => (id.includes(":") ? id : `minecraft:${id}`);
/** Another block of that type, behind the photographer in a chunk that ticks. */
const NEAR_TABLE = Object.freeze({ x: AT.x + 2, y: Y, z: AT.z - 6 });
const mapColor = (/** @type {any} */ b) => { const c = b?.getComponent("minecraft:map_color")?.tintedColor; return c && [c.red, c.green, c.blue]; };
const cellAt = (/** @type {readonly number[]} */ [r, a, u]) => ({ x: AT.x + r, y: Y + u, z: AT.z + a });

const ourCopies = () => world.structureManager.getWorldStructureIds().filter((id) => id.startsWith(FAR_COPY_PREFIX));
const ticks = (x, z) => { try { return dim.isChunkLoaded({ x, y: Y, z }) === true; } catch { return false; } };
/** "t" ticks, "a" in memory asleep, "." not in memory. */
function columnOf(cx, cz) {
    const x = cx * 16 + 8, z = cz * 16 + 8;
    if (ticks(x, z)) return "t";
    try { return dim.getBlockFromRay({ x: x + 0.5, y: 319, z: z + 0.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 400 }) ? "a" : "."; } catch { return "."; }
}
const grid = () => {
    const rows = [];
    for (let cz = D + 9; cz >= D - 5; cz--) { let r = ""; for (let cx = C - 8; cx <= C + 8; cx++) r += columnOf(cx, cz); rows.push(r); }
    return rows;
};
async function area(name, x0, z0, x1, z1) {
    cmd(`tickingarea add ${x0} -64 ${z0} ${x1} -40 ${z1} ${areaName(name)} true`);
    return !!await waitFor(() => ticks(x0 + 1, z0 + 1) && ticks(x1 - 1, z1 - 1) && ticks(x0 + 1, z1 - 1) && ticks(x1 - 1, z0 + 1), 900, 5);
}
const noArea = (name) => cmd(`tickingarea remove ${areaName(name)}`);

/** The scene, asleep: strips, towers, single blocks. Returns what the single blocks said awake; undefined: it did not load. */
async function sleepingScene() {
    let ok = true;
    for (const [i, cx] of STRIPS.entries()) ok = await area(`strip${i}`, cx * 16, ROWS[0] * 16, cx * 16 + 15, ROWS[1] * 16 + 15) && ok;
    ok = await viewTicks() && ok;
    if (!check("the strips and the view load and tick", ok, grid())) return undefined;
    for (const [colour, r, a] of TOWERS) fill(AT.x + r - 2, Y, AT.z + a - 2, AT.x + r + 2, Y + 15, AT.z + a + 2, `${colour}_wool`);
    farthest("white_wool");
    for (const [, at, id, states] of CELLS) dim.getBlock(cellAt(at))?.setPermutation(BlockPermutation.resolve(fullId(id), states));
    dim.getBlock(NEAR_TABLE)?.setType(CELLS[11][2]);
    await sleep(10);
    const awake = CELLS.map(([name, at]) => {
        const b = /** @type {any} */ (dim.getBlock(cellAt(at)));
        return { name, type: b?.typeId, states: JSON.stringify(b?.permutation.getAllStates()), key: b?.localizationKey, wet: b?.isWaterlogged, colour: mapColor(b) };
    });
    if (!check("the single blocks stand", awake.every((b, i) => b.type === fullId(CELLS[i][2])), awake)) return undefined;
    // the four towers past the reach, each at two opposite corners: a picture in which one of them is sky must not owe that to a fill that did nothing
    const four = Object.entries(FOUR).map(([name, [r0, a0, r1, a1, top]]) => [name, dim.getBlock({ x: AT.x + r0, y: Y, z: AT.z + a0 })?.typeId, dim.getBlock({ x: AT.x + r1, y: Y + top, z: AT.z + a1 })?.typeId]);
    if (!check("the four towers past the reach stand, the one in the eighth chunk too", four.every(([, low, high]) => low === "minecraft:white_wool" && high === "minecraft:white_wool"), four)) return undefined;
    return awake;
}
/** The first hit on a cell among rays from its sides and from above: a door is thin, a flower stands off its cell's middle. */
function hitOn(adapter, l) {
    for (const o of [0.5, 0.2, 0.8, 0.35, 0.65]) for (const d of [{ x: 0, y: -1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }]) {
        const from = { x: l.x + (d.x ? 0.5 - 0.9 * d.x : o), y: l.y + (d.y ? 1.4 : 0.3), z: l.z + (d.z ? 0.5 - 0.9 * d.z : o) };
        const h = adapter.getBlockFromRay(from, d, { maxDistance: 3, includeLiquidBlocks: true, includePassableBlocks: true });
        if (h && h.block.location.x === l.x && h.block.location.y === l.y && h.block.location.z === l.z) return h;
    }
    return undefined;
}
async function cleanScene() {
    if (await viewTicks()) {
        for (const [, r, a] of TOWERS) fill(AT.x + r - 2, Y, AT.z + a - 2, AT.x + r + 2, Y + 15, AT.z + a + 2, "air");
        farthest(null);
        cmd(`setblock ${NEAR_TABLE.x} ${NEAR_TABLE.y} ${NEAR_TABLE.z} air`);
        for (const [name, at] of [...CELLS].reverse()) { const l = cellAt(at); cmd(`setblock ${l.x} ${l.y} ${l.z} ${name === "water" ? "grass_block" : "air"}`); }
        await sleep(5);
        for (const e of dim.getEntities({ type: "minecraft:item", location: { x: AT.x, y: Y, z: AT.z }, maxDistance: 130 })) e.remove();
    }
    for (const n of ["view", "eighth", "strip0", "strip1"]) noArea(n);
    await sleep(5);
}
async function photographer(name) {
    const sim = spawnSim(name, AT.x, AT.z, 0, GameMode.Creative);
    sim.teleport({ x: AT.x + 0.5, y: Y, z: AT.z + 0.5 }, { dimension: dim, rotation: { x: 0, y: 0 } });
    camera(sim, { slot: 0 });
    filmRolls(sim, 4, 1);
    return sim;
}
const shot = () => ({ tick: system.currentTick, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });
const cam = (sim) => M.ctx.items.readCam(M.ctx.items.slot(sim, 0));
const towerColumns = () => TOWERS.flatMap(([, r, a]) => [[-2, -2], [2, 2]].map(([i, j]) => [AT.x + r + i, AT.z + a + j]));

/** k shutters of each photographer in one tick, then every tick until the queue is empty: the frames and what was seen. */
async function shootAll(sims, k = 1, act = (_t) => {}) {
    const e0 = engineErrorCount(), n0 = sims.map((s) => cam(s)?.film?.n ?? 0), t0 = system.currentTick, ms0 = Date.now(), q0 = { ...M.ctx.queue.status().stats.capture };
    const before = ourCopies().length;
    for (const s of sims) for (let i = 0; i < k; i++) M.ENGINE.capture.shutter(s, shot());
    const inShutter = ourCopies().length - before, pending = M.ctx.queue.status().size, rolls = sims.map((s) => M.ctx.queue.jobsOf(String(s.id))[0]?.data?.roll);
    let woke = 0, most = 0, seen = 0;
    const cols = towerColumns();
    const done = await waitFor(() => {
        seen++;
        if (cols.some(([x, z]) => ticks(x, z))) woke++;
        most = Math.max(most, ourCopies().length);
        act(system.currentTick - t0);
        return M.ctx.queue.status().size === 0;
    }, 4000, 1);
    const t = system.currentTick - t0, ms = Date.now() - ms0, q1 = M.ctx.queue.status().stats.capture;
    await sleep(12);
    /** @type {any[][]} */
    const frames = sims.map(() => []);
    for (let i = 0; i < sims.length; i++) for (let j = 0; j < k; j++) {
        const d = await openFrame(readFrame(M.ctx.store, rolls[i], n0[i] + j));
        frames[i].push(d.ok ? d : null);
    }
    return { done: !!done, frames, rolls, pending, inShutter, woke, seen, most, left: ourCopies().length, ticks: t, tps: Math.round(t / Math.max(0.001, ms / 1000) * 10) / 10,
        cpuMs: Math.round(q1.ms - q0.ms), rays: q1.rays - q0.rays, errors: engineErrorsSince(e0), last: __captureTest.area()?.last, far: __captureTest.area()?.farStatus(sims[0]) };
}
/** The word at the middle of a tower, 8 blocks up (or `up`), and its pixel. */
function towerWord(f, [, r, a], up = 8) {
    const { header: h, words } = f, eye = { x: h.eye[0], y: h.eye[1], z: h.eye[2] }, c = rayCamera(basisFromRotation(h.yaw, h.pitch), h.w, h.h, h.vfov);
    const to = { x: AT.x + r + 0.5 - eye.x, y: Y + up - eye.y, z: AT.z + a - 2 - eye.z }, len = Math.hypot(to.x, to.y, to.z);
    let best = -2, at = 0;
    for (let j = 0; j < h.h; j++) for (let i = 0; i < h.w; i++) { const d = rayDir(c, i, j), dot = (d.x * to.x + d.y * to.y + d.z * to.z) / len; if (dot > best) { best = dot; at = j * h.w + i; } }
    return { word: words[at], len, at };
}
/** The cell the ray of a picture's pixel meets, cast by the game itself from the picture's eye, however far: land asleep names its cell too (and nothing else). */
function cellMet(f, at) {
    const h = f.header, c = rayCamera(basisFromRotation(h.yaw, h.pitch), h.w, h.h, h.vfov);
    try { const l = dim.getBlockFromRay({ x: h.eye[0], y: h.eye[1], z: h.eye[2] }, rayDir(c, at % h.w, Math.floor(at / h.w)), { maxDistance: 250 })?.block.location; return l && { x: l.x, y: l.y, z: l.z }; } catch (e) { return { error: String(e).slice(0, 80) }; }
}
const showsTowers = (f) => !!f && TOWERS.every((t) => { const { word, len } = towerWord(f, t); return kindOf(word) === KIND_BLOCK && Math.abs(depthOf(word) - depthCode(len)) <= 1; });
/** The pixels whose ray only learned that land is there. */
const landPixels = (f) => (f?.film ? [...f.film.rec.sid].flatMap((id, k) => (f.film.rec.surfaces[id].tag === LAND && kindOf(f.words[k]) === KIND_HAZE ? [k] : [])) : []);
const brief = (r) => ({ ...r, frames: undefined, errors: r.errors, last: r.last && { ticks: r.last.ticks, outcome: r.last.outcome, stats: r.last.stats, farStats: r.last.farStats, far: r.last.far } });

test("capture: far land — towers 60, 80 and 100 blocks away in chunks that are in memory without ticking are in the picture (their chunks tick in no tick of it, the same chunks are in memory before and after, no copy is left); the same land awake gives the same words; a burst of three, six pictures of two photographers, a stop in the middle", async () => {
    /** @type {any[]} */
    let rolls = [];
    try {
        const awake = await sleepingScene();
        if (!awake) return;
        const sim = await photographer("filmcam_far");
        const sky = await settledClearSky(AT_FEET); // no far land in the rain, and a world may still have some from its last run
        check("a settled clear sky first", sky.ok === true, sky);
        noView();
        await sleep(60);
        const g0 = grid();
        info("chunks: t ticks, a in memory asleep, . not in memory (far row first, the photographer in the middle column)", g0);
        check("the towers stand in land that is in memory and does not tick", towerColumns().every(([x, z]) => !ticks(x, z) && columnOf(x >> 4, z >> 4) === "a"), g0);
        check("the game itself does not say what stands there: a sleeping block's type throws", (() => {
            const h = hitOn(dim, cellAt(CELLS[7][1]));
            if (!h || h.block.isValid) return false;
            try { return !h.block.typeId; } catch { return true; }
        })());

        // the reader over the real engine: type and states of single blocks on section edges
        const land = createFarLand({ dim, base: dimensionAdapter(dim, MC_ENV), eye: sim.getHeadLocation(), height: dim.heightRange, structures: MC_ENV.structures(), name: "e2e" });
        const table = hitOn(land.adapter, NEAR_TABLE);
        if (table) land.adapter.mapColor(table);
        const asleep = CELLS.map(([name, at]) => {
            try {
                const b = hitOn(land.adapter, cellAt(at))?.block;
                return { name, type: b?.typeId, states: JSON.stringify(b?.permutation.getAllStates()), key: b?.localizationKey, wet: b?.isWaterlogged };
            } catch (e) { return { name, error: String(e).slice(0, 100) }; }
        });
        // a structure void's states are not asked: a copy leaves the block out, and the picture looks through it by its type
        const wrong = asleep.map((a, i) => ({ asleep: a, awake: awake[i] })).filter(({ asleep: a, awake: w }) => a.type !== w.type || (a.states !== w.states && a.type !== "minecraft:structure_void") || a.key !== w.key || a.wet !== w.wet);
        check("a bed, a door and a tall flower over two cells, stairs, a chest, leaves and water, a structure void and a block of an add-on, some on the edges of chunk sections: asleep each gives the type, states, name and waterlogging it gives awake", wrong.length === 0 && land.stats.air === 0 && land.stats.lost === 0, { wrong, stats: land.stats });
        const seen = mapColor(hitOn(land.adapter, cellAt(CELLS[11][1]))?.block), own = awake[11].colour;
        check("…the block outside the colour table has the map_color a block of its type gave awake", !!own && table?.block.isValid === true && JSON.stringify(seen) === JSON.stringify(own), { asleep: seen, awake: own });
        check("…the reader's copies are deleted when it closes", land.open > 0 && land.close() === 0 && ourCopies().length === 0, ourCopies());

        // one picture
        const a = await shootAll([sim]), fa = a.frames[0][0];
        rolls.push(...a.rolls);
        info("one picture", brief(a));
        check("one picture: stored, no engine error, no ray threw; no copy in the shutter's tick, some while it exposes, none after", a.done && !!fa && a.errors.length === 0 && a.last?.stats?.throws === 0 && a.inShutter === 0 && a.most > 0 && a.left === 0, brief(a));
        check(`…it shows the three towers, each at its own depth, and its reach is ${FAR_REACH}`, showsTowers(fa) && fa.header.reach === FAR_REACH, fa && { reach: fa.header.reach, top: fa.header.top, at: TOWERS.map((t) => { const { word, len } = towerWord(fa, t); return [t[0], len, unpackPixel(word)]; }) });
        const past = landPixels(fa), p = towerWord(fa, ["", PAST.r, PAST.a + 2]), b7 = towerWord(fa, ["", BEYOND.r, BEYOND.a]), out = [8, 12].map((up) => towerWord(fa, ["", OUTSIDE.r, OUTSIDE.a], up));
        const tall = [8, 20, 36, 42].map((up) => towerWord(fa, ["", TALL.r + 1.5, TALL.a + 2], up)), isLand = (/** @type {any} */ q) => kindOf(q.word) === KIND_HAZE && depthOf(q.word) === 31 && past.includes(q.at);
        const said = (/** @type {any} */ q) => ({ ...unpackPixel(q.word), len: q.len, land: past.includes(q.at) });
        // a pixel that is sky where a tower stands: its own ray does meet the tower (asked of the game now, the land still asleep), so the rule left it out, not a miss
        const skyOver = (/** @type {any} */ q, /** @type {keyof typeof FOUR} */ t) => kindOf(q.word) === KIND_SKY && inBox(cellMet(fa, q.at), FOUR[t]), metBy = (/** @type {any} */ q) => ({ ...said(q), met: cellMet(fa, q.at) });
        info("the towers past the reach", { pixels: past.length, word: unpackPixel(p.word), len: p.len, beyond: said(b7), outside: out.map(said), tall: tall.map(said), land: a.last?.stats?.land, casts: a.last?.stats?.casts });
        check("…of the tower 109 blocks away it knows that land is there and how far, and nothing else", past.length > 20 && isLand(p) && past.every((k) => depthOf(fa.words[k]) >= 30), { past: past.length, p: unpackPixel(p.word), len: p.len });
        check("…the tower 113 blocks away is land too: seven chunks ahead by the chunks' count, but the middle of its chunk is 104.5 blocks from the photographer, inside the square", isLand(b7), said(b7));
        check("…the tower 117 blocks away in the eighth chunk is sky, as on the game's screen: outside the square, though its cubes are near enough and the pixels' own rays meet it", out.every((q) => skyOver(q, "outside")), out.map(metBy));
        check("…the tall tower at the side is land as high as its cubes are near enough (to y -33) and sky above, where the pixels' own rays meet it too", isLand(tall[0]) && isLand(tall[1]) && skyOver(tall[2], "tall") && skyOver(tall[3], "tall"), tall.map(metBy));
        check("…'air' never stood where a ray had hit, no copy was refused, the status page's word is far", a.far?.last === "far" && a.last?.farStats?.air === 0 && a.last.farStats.refused === 0 && a.last.farStats.lost === 0 && a.last.farStats.drawn > 0, a.far);
        check(`…the status page's look ahead: ${FAR_REACH} blocks this way`, a.far?.ahead === FAR_REACH, a.far?.ahead);
        check("…the towers' chunks ticked in no tick of it", a.woke === 0 && a.seen > 1, { woke: a.woke, of: a.seen });
        const g1 = grid();
        check("…the same chunks tick, sleep and are missing as before", JSON.stringify(g1) === JSON.stringify(g0), { before: g0, after: g1 });

        // a burst of three
        const b = await shootAll([sim], 3);
        info("a burst of three", brief(b));
        check("a burst of three: three pending, all stored with the same words as the first picture, no copy left, nothing woken", b.pending === 3 && b.done && b.frames[0].every((f) => f && f.header.reach === FAR_REACH && f.words.every((w, i) => w === fa?.words[i])) && b.left === 0 && b.woke === 0 && b.errors.length === 0, brief(b));

        // a stop in the middle
        let stopped = 0;
        const s = await shootAll([sim], 1, () => { if (!stopped && ourCopies().length > 1) { stopped = ourCopies().length; M.ctx.queue.cancel(M.ctx.queue.jobOf(sim.id).jobId); } });
        check("a picture stopped while it holds copies: none is left", stopped > 1 && s.done && s.left === 0 && __captureTest.area()?.farStatus().open === 0, { stopped, ...brief(s) });

        // two photographers, three pictures each
        const mate = await photographer("filmcam_far2");
        await sleep(20);
        const q = await shootAll([sim, mate], 3);
        rolls.push(...q.rolls);
        info("six pictures", brief(q));
        check("six pictures of two photographers: all stored with the towers, no copy left, TPS ≥ 19", q.pending === 6 && q.done && q.frames.flat().every(showsTowers) && q.left === 0 && q.errors.length === 0 && q.tps >= 19, brief(q));
        mate.remove();
        await sleep(20);
        check("…and the chunks are still as before", JSON.stringify(grid()) === JSON.stringify(g0), grid());

        // the same view awake
        if (!check("the whole view ticks", await viewTicks())) return;
        await sleep(10);
        const before = __captureTest.area().farStatus(), w = await shootAll([sim]), fw = w.frames[0][0];
        let differ = 0;
        /** @type {any[]} */
        const some = [];
        for (let i = 0; i < (fw?.words.length ?? 0); i++) if (fw.words[i] !== fa?.words[i]) { differ++; if (some.length < 6) some.push([i % fw.header.w, Math.floor(i / fw.header.w), unpackPixel(fa.words[i]), unpackPixel(fw.words[i])]); }
        info("the same view awake", { ...brief(w), differ, some });
        check("…it shows the towers in land that ticks and no ray met land asleep: the status page counts it with far land", w.far?.last === "far" && w.last?.farStats?.drawn === 0 && w.far.with === before.with + 1 && w.far.without === before.without, { before, after: w.far });
        check("…and it met the same land past the reach as asleep", JSON.stringify(landPixels(fw)) === JSON.stringify(landPixels(fa)) && landPixels(fw).length > 20, { asleep: landPixels(fa).length, awake: landPixels(fw).length });
        check(`the same land awake: the towers, reach ${FAR_REACH}, no copy made — and every word of the picture is the one it had asleep`, showsTowers(fw) && fw.header.reach === FAR_REACH && w.most === 0 && differ === 0 && JSON.stringify(fw.header.top) === JSON.stringify(fa?.header.top), { differ, some, reach: fw?.header.reach });
    } finally {
        for (const r of new Set(rolls)) try { if (r) deleteRoll(M.ctx.store, r); } catch { /* gone */ }
        await cleanScene();
    }
}, { nocheats: true });

test("capture: far land — the colours it borrows (core/far_read.js) are the game's own: the base colour of every tinted block, the plains' tints, birch and spruce leaves", async () => {
    const z = ZONES.capture, l = { x: z.x0 + 8, y: Y + 1, z: z.z0 + 8 };
    const rgb = (c) => (c ? [c.red, c.green, c.blue] : null);
    /** @type {Record<string, any>} */
    const read = {};
    const place = { "minecraft:vine": 'vine ["vine_direction_bits"=1]' };
    /** Scripts never read flowing_water, not even of water on its way (BDS 1.26.66.1): it is water with a depth. */
    const standsAs = (id) => (id === "minecraft:flowing_water" ? "minecraft:water" : id);
    const ids = [...blockIdsV1().filter((id) => tintKind(id)), ...Object.keys(FIXED_TINT)];
    try {
        fill(l.x, l.y, l.z + 1, l.x, l.y, l.z + 1, "stone"); // the vine's wall
        for (const id of ids) {
            const leaves = id.endsWith("_leaves");
            cmd(`setblock ${l.x} ${l.y} ${l.z} ${leaves ? `${id.slice(10)} ["persistent_bit"=true]` : place[id] ?? id.slice(10)}`);
            const b = dim.getBlock(l), m = b?.getComponent("minecraft:map_color");
            read[id] = { is: b?.typeId, base: rgb(m?.color), tinted: rgb(m?.tintedColor) };
            cmd(`setblock ${l.x} ${l.y} ${l.z} air`);
        }
        info("map_color", read);
        const near = (a, b) => !!a && a.every((v, i) => Math.abs(v - b[i]) < 1e-6); // the game's are 32-bit numbers
        const off = Object.entries(read).filter(([id, r]) => {
            if (r.is !== standsAs(id)) return true; // it does not stand: nothing was compared
            const fixed = FIXED_TINT[id];
            if (fixed) return !near(r.tinted, fixed);
            const base = TINT_BASE[id] ?? [1, 1, 1], t = PLAINS_TINT[/** @type {string} */ (tintKind(id))];
            return !near(r.tinted, base.map((v, i) => v * t[i]));
        });
        check(`every one of ${ids.length} within a millionth`, ids.length >= 28 && off.length === 0, off);
    } finally {
        cmd(`fill ${l.x} ${l.y} ${l.z} ${l.x} ${l.y} ${l.z + 1} air`);
    }
});

persist("capture: far land — a copy that exists when the server goes down is not in the world afterwards", {
    async a() {
        const z = ZONES.capture, name = `${FAR_COPY_PREFIX}persist`, { manager, saveMode } = MC_ENV.structures(); // the add-on's own save mode
        manager.createFromWorld(name, dim, { x: z.x0, y: Y - 1, z: z.z0 }, { x: z.x0 + 17, y: Y + 10, z: z.z0 + 17 }, { saveMode, includeEntities: false });
        check("phase A: a copy exists, in memory", ourCopies().includes(name), ourCopies());
    },
    async b() {
        check("phase B: it is gone", ourCopies().length === 0, ourCopies());
    },
});
