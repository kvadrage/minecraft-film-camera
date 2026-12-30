// Stage-2 capture spike — the three sample scenes, built deterministically on a FLAT world (grass top at y = −61, the
// E2E / client-emu scene worlds), so the same scenes can be rebuilt anywhere (e.g. the retail-client scene for a
// screenshot reference). Pure geometry here; cap_spike.js places the blocks.
//
//   plains  rolling grass hills, ~40 oak/birch trees, flowers, short grass, a pond, a path, 3 sheep — noon
//   house   a planked house with a gable roof, windows, door, flower beds, lamp post, campfire; a cow and a pig 3.5–4
//           blocks from the camera — noon
//   night   the same house from the front-left at time 14000 (moon up in the east): torches, lanterns, campfire,
//           glowing windows
// Regions (two 10×10-chunk ticking areas): R1 x −80…79, z −64…95 (plains); R2 x −80…79, z 96…255 (house).

export const G = -61; // the flat world's grass top; feet stand at G + 1
export const EYE = 1.62; // a standing player's head height above the feet (Player.getHeadLocation)

export const REGIONS = Object.freeze([
    { name: "cap_r1", x0: -80, x1: 79, z0: -64, z1: 95 },
    { name: "cap_r2", x0: -80, x1: 79, z0: 96, z1: 255 },
]);

const HILLS = [
    [-48, 38, 10, 17], [52, 72, 13, 22], [24, -18, 4, 9], [-62, -30, 6, 14],
    [-24, 205, 11, 26], [44, 232, 15, 30], [70, 160, 9, 18], [-66, 150, 8, 16],
];
export const POND = Object.freeze({ x: -12, z: 14, r: 6.5 });
const YARD = { x0: -22, x1: 22, z0: 98, z1: 140 };

const gauss = (x, z, cx, cz, a, s) => a * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (2 * s * s));
function yardMask(x, z) {
    const dx = Math.max(YARD.x0 - x, 0, x - YARD.x1), dz = Math.max(YARD.z0 - z, 0, z - YARD.z1);
    return Math.min(1, Math.hypot(dx, dz) / 8);
}
const pondDist = (x, z) => Math.hypot(x - POND.x, z - POND.z);
const pondMask = (x, z) => Math.min(1, Math.max(0, (pondDist(x, z) - POND.r) / 6));
function rawH(x, z) {
    let h = 0;
    for (const [cx, cz, a, s] of HILLS) h += gauss(x, z, cx, cz, a, s);
    h += 1.1 * Math.sin(x / 9.3) * Math.cos(z / 11.7) + 0.6 * Math.sin((x + z) / 7.1);
    return h * yardMask(x, z) * pondMask(x, z);
}
/** The grass top y of a column. */
export const H = (x, z) => G + Math.max(0, Math.round(rawH(x, z)));
export const inPond = (x, z) => pondDist(x, z) < POND.r;
/** The path: two columns wide, x = round(6 + 4·sin(z/17)), z −52…117 (to the house door at the end). */
export function onPath(x, z) {
    if (z < -52 || z > 117) return false;
    if (z >= 100) return x === 0 || x === 1; // straight to the door
    const px = Math.round(6 + 4 * Math.sin(z / 17));
    return x === px || x === px + 1;
}

/** a deterministic hash of a column → [0, 1) */
export function hash2(x, z, salt = 0) {
    let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// [x, z, trunk height, kind]
export const TREES = Object.freeze([
    [-30, -30, 5, "oak"], [-18, -8, 6, "oak"], [12, -25, 5, "oak"], [30, 5, 5, "oak"], [-40, 10, 6, "oak"],
    [-55, 30, 5, "oak"], [-35, 45, 6, "oak"], [20, 30, 5, "oak"], [45, 40, 6, "oak"], [38, 20, 5, "oak"],
    [-5, 40, 5, "oak"], [8, 60, 6, "oak"], [-20, 70, 5, "oak"], [60, 50, 5, "oak"], [-65, 60, 6, "oak"],
    [28, 80, 5, "oak"], [-8, -15, 6, "birch"], [16, 10, 6, "birch"], [-28, 25, 7, "birch"], [50, 15, 6, "birch"],
    [2, 25, 6, "birch"], [-48, -10, 6, "birch"], [-70, 5, 5, "oak"], [68, -10, 6, "oak"], [-58, 80, 5, "birch"],
    [-14, 127, 5, "oak"], [13, 129, 6, "oak"], [-25, 140, 5, "oak"], [22, 150, 6, "oak"], [-8, 160, 5, "oak"],
    [6, 175, 6, "oak"], [-40, 170, 6, "oak"], [35, 185, 5, "oak"], [0, 200, 6, "oak"], [-30, 215, 5, "oak"],
    [25, 215, 6, "oak"], [-18, 110, 6, "birch"], [18, 104, 6, "birch"], [-35, 125, 7, "birch"], [40, 130, 6, "birch"],
]);

/** Leaves and logs of a tree at (x, z) on the terrain: [[x, y, z, "log"|"leaves"]]. */
export function treeBlocks(x, z, h) {
    const y0 = H(x, z) + 1;
    const out = [];
    for (let k = 0; k < h; k++) out.push([x, y0 + k, z, "log"]);
    const top = y0 + h - 1;
    for (const [dy, r, corners] of [[-2, 2, false], [-1, 2, false], [0, 1, true], [1, 1, false]]) {
        for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
                if (dx === 0 && dz === 0 && dy <= 0) continue; // the trunk
                const corner = Math.abs(dx) === r && Math.abs(dz) === r;
                if (corner && !(corners && hash2(x + dx, z + dz, top + dy) < 0.5)) continue;
                if (dy === 1 && Math.abs(dx) + Math.abs(dz) > 1) continue; // a plus on top
                out.push([x + dx, top + dy, z + dz, "leaves"]);
            }
        }
    }
    return out;
}

/** Columns kept free of ground plants (trunks, the house yard path, cameras). */
export function plantFree(x, z) {
    for (const p of Object.values(POSES)) if (Math.hypot(x - p.at[0], z - p.at[1]) < 2.5) return true;
    if (x >= -6 && x <= 6 && z >= 116 && z <= 126) return true; // the house and its beds
    return false;
}

export const FLOWERS = Object.freeze(["minecraft:poppy", "minecraft:dandelion", "minecraft:oxeye_daisy", "minecraft:cornflower",
    "minecraft:azure_bluet", "minecraft:allium"]);

// ── the house (R2): x −4…4, z 118…124, front wall (door, windows) at z 118 facing the camera (north) ─────────────
export const HOUSE = Object.freeze({ x0: -4, x1: 4, z0: 118, z1: 124 });

/** Every block of the house scene: [x, y, z, typeId, states?]. Lights only for the night (all placed always). */
export function houseBlocks() {
    const out = [];
    const { x0, x1, z0, z1 } = HOUSE;
    const put = (x, y, z, t, s) => out.push([x, y, z, t, s]);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const edge = x === x0 || x === x1 || z === z0 || z === z1;
        put(x, G, z, edge ? "minecraft:cobblestone" : "minecraft:oak_planks");
        for (let y = G + 1; y <= G + 3; y++) {
            if (!edge) { put(x, y, z, "minecraft:air"); continue; }
            const corner = (x === x0 || x === x1) && (z === z0 || z === z1);
            put(x, y, z, corner ? "minecraft:oak_log" : "minecraft:oak_planks");
        }
    }
    // windows (panes), front and sides; glowstone behind the front windows (lit rooms at night)
    for (const x of [-2, 2]) { put(x, G + 2, z0, "minecraft:glass_pane"); put(x, G + 2, z0 + 1, "minecraft:glowstone"); }
    for (const z of [121]) { put(x0, G + 2, z, "minecraft:glass_pane"); put(x1, G + 2, z, "minecraft:glass_pane"); }
    // the door at x 0 facing north
    put(0, G + 1, z0, "minecraft:wooden_door", { "minecraft:cardinal_direction": "north", upper_block_bit: false, open_bit: false, door_hinge_bit: false });
    put(0, G + 2, z0, "minecraft:wooden_door", { "minecraft:cardinal_direction": "north", upper_block_bit: true, open_bit: false, door_hinge_bit: false });
    // gable roof, ridge along x: stairs rising toward the ridge (z 121); gable ends planks
    for (let k = 0; k <= 3; k++) {
        const y = G + 4 + k;
        for (let x = x0 - 1; x <= x1 + 1; x++) {
            put(x, y, z0 - 1 + k, "minecraft:spruce_stairs", { weirdo_direction: 2, upside_down_bit: false }); // ascending south
            put(x, y, z1 + 1 - k, "minecraft:spruce_stairs", { weirdo_direction: 3, upside_down_bit: false }); // ascending north
        }
        for (let z = z0 + k; z <= z1 - k; z++) {
            put(x0, y, z, "minecraft:oak_planks");
            put(x1, y, z, "minecraft:oak_planks");
        }
    }
    for (let x = x0 - 1; x <= x1 + 1; x++) put(x, G + 8, 121, "minecraft:spruce_planks");
    // chimney
    for (let y = G + 4; y <= G + 9; y++) put(3, y, 122, "minecraft:cobblestone");
    // flower beds along the front wall, the path from the door
    for (const x of [-3, -2, -1, 1, 2, 3]) put(x, G + 1, z0 - 1, x % 2 ? "minecraft:poppy" : "minecraft:dandelion");
    // torches on the front wall beside the door (in the cells north of the wall, facing north)
    put(-1, G + 2, z0 - 1, "minecraft:torch", { torch_facing_direction: "north" });
    put(1, G + 2, z0 - 1, "minecraft:torch", { torch_facing_direction: "north" });
    // lamp post and campfire in the yard
    put(-3, G + 1, 113, "minecraft:oak_fence");
    put(-3, G + 2, 113, "minecraft:oak_fence");
    put(-3, G + 3, 113, "minecraft:lantern", { hanging: false });
    put(4, G + 1, 112, "minecraft:campfire", { extinguished: false, "minecraft:cardinal_direction": "north" });
    // a small fence piece and hay at the right
    for (let z = 112; z <= 116; z++) put(7, G + 1, z, "minecraft:oak_fence");
    put(6, G + 1, 114, "minecraft:hay_block");
    return out;
}

// ── poses: camera origin = the head of a player standing at `at`, rotation yaw/pitch; clock tod ─────────────────
const pose = (x, z, yaw, pitch, tod, extra = {}) => ({ at: [x, z], yaw, pitch, tod, ...extra });
export const POSES = Object.freeze({
    plains: pose(0.5, -55.5, 0, 6, 6000),
    house: pose(0.5, 106.5, 0, 6, 6000),
    night: pose(-7.5, 110.5, -58, -6, 14000),
});

/** The camera origin of a pose (head of a standing player). */
export function originOf(p) {
    const x = p.at[0], z = p.at[1];
    return { x, y: H(Math.floor(x), Math.floor(z)) + 1 + EYE, z };
}

/** Entities of the scenes: [typeId, x, z, scene] (frozen with slowness 255). */
export const MOBS = Object.freeze([
    ["minecraft:cow", -1.5, 110.5, "house"],
    ["minecraft:pig", 1.8, 110.0, "house"],
    ["minecraft:sheep", -10.5, -30.5, "plains"],
    ["minecraft:sheep", 6.5, -20.5, "plains"],
    ["minecraft:sheep", 25.5, -5.5, "plains"],
]);
