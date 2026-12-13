// Builds mapcolors.json and blocks.json. Run: node tools/blockcolors/build.cjs  (from any cwd)
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const MC = require('./mapcolors.src.cjs');

// ---- mapcolors.json -------------------------------------------------------
const mapcolors = MC.map(([id, name, rgb, wikiBlocks]) => {
  const e = { id, name, rgb: rgb || [0, 0, 0], wikiBlocks };
  if (!rgb) e.transparent = true;
  return e;
});
fs.writeFileSync(path.join(DIR, 'mapcolors.json'), JSON.stringify(mapcolors, null, 1) + '\n');

// ---- ids ------------------------------------------------------------------
const ids = fs.readFileSync(path.join(DIR, 'ids.txt'), 'utf8').trim().split('\n').map(s => s.replace(/^minecraft:/, ''));
const idSet = new Set(ids);
const has = id => idSet.has(id);

// colour ids
const C = {};
for (const [id, name] of MC) C[name] = id;
const { NONE, GRASS, SAND, WOOL, FIRE, ICE, METAL, PLANT, SNOW, CLAY, DIRT, STONE, WATER, WOOD, QUARTZ,
  COLOR_ORANGE: ORANGE, COLOR_MAGENTA: MAGENTA, COLOR_LIGHT_BLUE: LBLUE, COLOR_YELLOW: YELLOW, COLOR_LIGHT_GREEN: LIME,
  COLOR_PINK: PINK, COLOR_GRAY: GRAY, COLOR_LIGHT_GRAY: LGRAY, COLOR_CYAN: CYAN, COLOR_PURPLE: PURPLE, COLOR_BLUE: BLUE,
  COLOR_BROWN: BROWN, COLOR_GREEN: GREEN, COLOR_RED: RED, COLOR_BLACK: BLACK, GOLD, DIAMOND, LAPIS, EMERALD, PODZOL, NETHER,
  TERRACOTTA_ORANGE: T_ORANGE, TERRACOTTA_YELLOW: T_YELLOW, TERRACOTTA_PINK: T_PINK, TERRACOTTA_GRAY: T_GRAY,
  TERRACOTTA_LIGHT_GRAY: T_LGRAY, TERRACOTTA_CYAN: T_CYAN, TERRACOTTA_BROWN: T_BROWN, TERRACOTTA_RED: T_RED,
  CRIMSON_NYLIUM, CRIMSON_STEM, CRIMSON_HYPHAE, WARPED_NYLIUM, WARPED_STEM, WARPED_HYPHAE, WARPED_WART_BLOCK,
  DEEPSLATE, RAW_IRON, GLOW_LICHEN } = C;

// ---- output helpers -------------------------------------------------------
const out = {};
function S(id, c, src, o = {}) {
  if (!has(id)) throw new Error('not a Bedrock id: ' + id);
  if (out[id]) throw new Error('duplicate assignment: ' + id);
  if (typeof c !== 'number' || c < 0 || c > 61) throw new Error('bad colour for ' + id);
  const e = { c, kind: o.kind || 'solid', hot: !!o.hot, src };
  if (o.tint !== undefined) e.tint = o.tint;
  if (o.top !== undefined && o.top !== c) e.top = o.top;
  if (o.wiki !== undefined && o.wiki !== c) e.wiki = o.wiki;
  if (o.biome) e.biome = o.biome;
  if (o.note) e.note = o.note;
  out[id] = e;
}
const SI = (id, ...a) => { if (has(id)) S(id, ...a); };           // set if the id exists
const W = (id, c, o) => S(id, c, 'wiki', o);
const NV = (id, c, o = {}) => S(id, c, 'rule:none-visible', { kind: 'plant', ...o, wiki: NONE }); // wiki NONE, visible to a camera
const G = (id, c, o) => S(id, c, 'guess', o);
const PL = { kind: 'plant' };
const EM = { kind: 'emissive', hot: true };

// ---- dye colour families --------------------------------------------------
const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const DYEC = [SNOW, ORANGE, MAGENTA, LBLUE, YELLOW, LIME, PINK, GRAY, LGRAY, CYAN, PURPLE, BLUE, BROWN, GREEN, RED, BLACK];
const CAKE = QUARTZ; // guess: cake top is off-white frosting
DYES.forEach((d, i) => {
  const c = DYEC[i];
  for (const x of ['wool', 'wool_slab', 'wool_double_slab', 'wool_stairs', 'carpet', 'concrete', 'concrete_slab',
    'concrete_double_slab', 'concrete_stairs', 'concrete_powder']) W(`${d}_${x}`, c);
  W(`${d}_shulker_box`, c, d === 'purple' ? { note: 'BE: COLOR_PURPLE (JE uses TERRACOTTA_PURPLE)' } : {});
  W(d === 'light_gray' ? 'silver_glazed_terracotta' : `${d}_glazed_terracotta`, c);
  W(`${d}_stained_glass`, c, { kind: 'glass', tint: true });
  NV(`${d}_stained_glass_pane`, c, { kind: 'glass', tint: true });
  S(`hard_${d}_stained_glass`, c, 'rule:education-hard-glass', { kind: 'glass', tint: true });
  S(`hard_${d}_stained_glass_pane`, c, 'rule:education-hard-glass', { kind: 'glass', tint: true, wiki: NONE });
  W(`${d}_candle`, d === 'white' ? WOOL : c, { kind: 'plant', note: 'lit state glows (light 3/candle)' });
  G(`${d}_candle_cake`, CAKE, { wiki: NONE, note: 'cake is NONE on maps' });
  W(`${d}_terracotta`, C['TERRACOTTA_' + d.toUpperCase().replace('LIME', 'LIGHT_GREEN')]);
});

// ---- wood families --------------------------------------------------------
// P planks/family, S log side (bark), T log top (= Java's colour for a vertical log), Wd wood block,
// SS stripped log side, ST stripped log top, SW stripped wood
const WOODS = {
  oak:      { P: WOOD,   S: PODZOL, T: WOOD,   Wd: WOOD,   SS: WOOD,   SW: WOOD,   L: PLANT, biome: 'foliage' },
  spruce:   { P: PODZOL, S: BROWN,  T: PODZOL, Wd: PODZOL, SS: PODZOL, SW: PODZOL, L: PLANT },
  birch:    { P: SAND,   S: QUARTZ, T: SAND,   Wd: SAND,   SS: SAND,   SW: SAND,   L: PLANT },
  jungle:   { P: DIRT,   S: PODZOL, T: DIRT,   Wd: DIRT,   SS: DIRT,   SW: DIRT,   L: PLANT, biome: 'foliage' },
  acacia:   { P: ORANGE, S: STONE,  T: ORANGE, Wd: GRAY,   SS: ORANGE, SW: GRAY,   L: PLANT, biome: 'foliage' },
  dark_oak: { P: BROWN,  S: BROWN,  T: BROWN,  Wd: BROWN,  SS: BROWN,  SW: BROWN,  L: PLANT, biome: 'foliage' },
  mangrove: { P: RED,    S: PODZOL, T: RED,    Wd: RED,    SS: RED,    SW: RED,    L: PLANT, biome: 'foliage' },
  cherry:   { P: C.TERRACOTTA_WHITE, S: T_GRAY, T: C.TERRACOTTA_WHITE, Wd: T_GRAY, SS: T_PINK, ST: C.TERRACOTTA_WHITE, SW: T_PINK, L: PINK },
  pale_oak: { P: QUARTZ, S: STONE,  T: QUARTZ, Wd: STONE,  SS: QUARTZ, SW: QUARTZ, L: METAL },
  poplar:   { P: LGRAY,  S: PODZOL, T: LGRAY,  Wd: PODZOL, SS: LGRAY,  SW: LGRAY },
};
for (const [w, f] of Object.entries(WOODS)) {
  const oak = w === 'oak', dark = w === 'dark_oak';
  const n = {
    planks: `${w}_planks`, stairs: `${w}_stairs`, slab: `${w}_slab`, dslab: `${w}_double_slab`, fence: `${w}_fence`,
    gate: oak ? 'fence_gate' : `${w}_fence_gate`, door: oak ? 'wooden_door' : `${w}_door`,
    trapdoor: oak ? 'trapdoor' : `${w}_trapdoor`, plate: oak ? 'wooden_pressure_plate' : `${w}_pressure_plate`,
    ssign: oak ? 'standing_sign' : dark ? 'darkoak_standing_sign' : `${w}_standing_sign`,
    wsign: oak ? 'wall_sign' : dark ? 'darkoak_wall_sign' : `${w}_wall_sign`,
    hsign: `${w}_hanging_sign`, shelf: `${w}_shelf`, button: oak ? 'wooden_button' : `${w}_button`,
  };
  for (const k of ['planks', 'stairs', 'slab', 'dslab', 'fence', 'gate', 'door', 'trapdoor', 'plate', 'shelf']) W(n[k], f.P);
  W(n.ssign, f.P, PL); W(n.wsign, f.P, PL);
  if (w === 'acacia') S(n.hsign, f.P, 'rule:wood-family-unlisted', { kind: 'plant', note: 'acacia hanging sign not in the wiki list; family planks colour' });
  else W(n.hsign, f.P, PL);
  NV(n.button, f.P);
  W(`${w}_log`, f.S, f.T !== f.S ? { top: f.T, note: 'c = bark (side) colour; top = end grain (Java maps use top for vertical logs)' } : {});
  W(`${w}_wood`, f.Wd, w === 'acacia' ? { note: 'BE/JE acacia wood = COLOR_GRAY' } : {});
  W(`stripped_${w}_log`, f.SS, f.ST !== undefined ? { top: f.ST, note: 'c = side; top = end grain' } : {});
  W(`stripped_${w}_wood`, f.SW, w === 'acacia' ? { note: 'BE: COLOR_GRAY (JE: COLOR_ORANGE)' } : {});
  // leaves
  if (f.L !== undefined) {
    if (f.L === PLANT) S(`${w}_leaves`, PLANT, 'rule:leaves-java', f.biome ? { biome: 'foliage', note: 'BE: biome foliage tint (use runtime map_color); PLANT is the Java fallback' } : { note: 'wiki lists leaves as PLANT (JE); not biome-tinted in BE' });
    else W(`${w}_leaves`, f.L);
  }
  // saplings
  if (w === 'mangrove') W('mangrove_propagule', PLANT, PL);
  else if (w === 'cherry') W('cherry_sapling', PINK, PL);
  else if (w === 'pale_oak') W('pale_oak_sapling', METAL, PL);
  else W(`${w}_sapling`, PLANT, PL);
}
// poplar leaves (three colours)
W('orange_poplar_leaves', ORANGE); W('yellow_poplar_leaves', YELLOW); W('red_poplar_leaves', RED);
// azalea leaves
S('azalea_leaves', PLANT, 'rule:leaves-java', { note: 'wiki lists leaves as PLANT (JE); not biome-tinted in BE' });
S('azalea_leaves_flowered', PLANT, 'rule:leaves-java', { note: 'wiki lists leaves as PLANT (JE); not biome-tinted in BE' });

// nether woods
for (const [w, stem, hyph, beAlt] of [['crimson', CRIMSON_STEM, CRIMSON_HYPHAE, NETHER], ['warped', WARPED_STEM, WARPED_HYPHAE, CYAN]]) {
  for (const x of ['planks', 'stairs', 'door', 'fence_gate', 'stem']) W(`${w}_${x}`, stem);
  W(`stripped_${w}_stem`, stem);
  W(`${w}_hyphae`, hyph); W(`stripped_${w}_hyphae`, hyph);
  const beNote = { note: `BE-only colour (JE: ${w === 'crimson' ? 'CRIMSON_STEM' : 'WARPED_STEM'})` };
  for (const x of ['pressure_plate', 'slab', 'double_slab', 'trapdoor', 'fence']) W(`${w}_${x}`, beAlt, beNote);
  W(`${w}_standing_sign`, beAlt, { ...PL, ...beNote }); W(`${w}_wall_sign`, beAlt, { ...PL, ...beNote });
  S(`${w}_hanging_sign`, stem, 'rule:wood-family-unlisted', { kind: 'plant', note: 'not in wiki list; family stem/planks colour' });
  S(`${w}_shelf`, stem, 'rule:wood-family-unlisted', { note: 'not in wiki list; family stem/planks colour' });
  NV(`${w}_button`, stem);
}
W('crimson_fungus', NETHER, PL); W('crimson_roots', NETHER, PL); W('crimson_nylium', CRIMSON_NYLIUM); W('weeping_vines', NETHER, PL);
W('warped_fungus', CYAN, PL); W('warped_roots', CYAN, PL); W('warped_nylium', WARPED_NYLIUM); W('twisting_vines', CYAN, PL);
W('nether_sprouts', CYAN, PL); W('warped_wart_block', WARPED_WART_BLOCK); W('nether_wart_block', RED);

// bamboo
for (const x of ['planks', 'stairs', 'slab', 'double_slab', 'fence', 'fence_gate', 'door', 'trapdoor', 'pressure_plate', 'shelf', 'mosaic', 'mosaic_slab', 'mosaic_double_slab', 'mosaic_stairs']) W(`bamboo_${x}`, YELLOW);
W('bamboo_standing_sign', YELLOW, PL); W('bamboo_wall_sign', YELLOW, PL);
S('bamboo_hanging_sign', YELLOW, 'rule:wood-family-unlisted', { kind: 'plant', note: 'not in wiki list; family planks colour' });
NV('bamboo_button', YELLOW);
W('stripped_bamboo_block', YELLOW);
S('bamboo_block', PLANT, 'rule:bamboo-block-side', { top: YELLOW, note: 'wiki PLANT-row note: side of block of bamboo is PLANT; top = bamboo planks colour' });
W('bamboo', PLANT, { kind: 'plant' });
W('bamboo_sapling', WOOD, PL);

// ---- copper ---------------------------------------------------------------
const STAGE = { '': ORANGE, exposed: T_LGRAY, weathered: WARPED_STEM, oxidized: WARPED_NYLIUM };
for (const id of ids) {
  const m = id.replace(/^waxed_/, '');
  const sm = m.match(/^(exposed|weathered|oxidized)_(.*)$/);
  const stage = sm ? sm[1] : '';
  const base = sm ? sm[2] : m;
  // normalise base name: copper_block appears as 'copper' when prefixed (exposed_copper) or waxed (waxed_copper)
  const b = (base === 'copper') ? 'copper_block' : base;
  const c = STAGE[stage];
  const isCopper = ['copper_block', 'cut_copper', 'cut_copper_slab', 'cut_copper_stairs', 'double_cut_copper_slab',
    'chiseled_copper', 'copper_bulb', 'copper_chest', 'copper_door', 'copper_golem_statue', 'copper_grate', 'copper_lantern',
    'copper_trapdoor', 'copper_bars', 'copper_chain', 'lightning_rod'].includes(b);
  if (!isCopper) continue;
  const st = stage || 'unoxidised';
  switch (b) {
    case 'copper_block': case 'cut_copper': case 'cut_copper_slab': case 'cut_copper_stairs': case 'double_cut_copper_slab':
      W(id, c); break;
    case 'lightning_rod':
      if (stage) S(id, c, 'rule:copper-stage', { kind: 'plant', note: `wiki lists lightning rod as COLOR_ORANGE; ${st} stage colour applied` });
      else W(id, c, { kind: 'plant' });
      break;
    case 'copper_trapdoor':
      if (stage === 'oxidized') S(id, METAL, 'rule:be-copper-trapdoor', { note: 'BE copper trapdoors are METAL (wiki: incl. waxed/weathered variants); oxidized assumed same' });
      else W(id, METAL, { note: 'BE-only: copper trapdoors are METAL' });
      break;
    case 'copper_lantern':
      W(id, METAL, { ...EM, note: 'wiki "lanterns" = METAL' }); break;
    case 'copper_bars':
      NV(id, c, { kind: 'glass', tint: false, note: `${st} copper colour` }); break;
    case 'copper_chain':
      NV(id, c, { kind: 'plant', note: `${st} copper colour` }); break;
    case 'copper_bulb':
      S(id, c, 'rule:copper-stage', { note: 'lit state glows (15/12/8/4 by stage)' }); break;
    case 'copper_golem_statue':
      S(id, c, 'rule:copper-stage', { kind: 'plant' }); break;
    default: // chiseled, chest, door, grate
      S(id, c, 'rule:copper-stage');
  }
}
W('copper_ore', STONE); W('deepslate_copper_ore', DEEPSLATE); W('raw_copper_block', ORANGE);

// ---- corals ----------------------------------------------------------------
for (const [k, c] of [['tube', BLUE], ['brain', PINK], ['bubble', PURPLE], ['fire', RED], ['horn', YELLOW]]) {
  W(`${k}_coral_block`, c);
  const t = { kind: 'plant', biome: 'grass', note: 'BE: corals/coral fans take the biome grass tint (wiki); c = Java colour' };
  W(`${k}_coral`, c, t); W(`${k}_coral_fan`, c, t); W(`${k}_coral_wall_fan`, c, t);
  W(`dead_${k}_coral_block`, GRAY);
  W(`dead_${k}_coral`, GRAY, PL); W(`dead_${k}_coral_fan`, GRAY, PL); W(`dead_${k}_coral_wall_fan`, GRAY, PL);
}

// ---- infested / stone families ---------------------------------------------
for (const x of ['stone', 'cobblestone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'])
  W(`infested_${x}`, STONE, { note: 'BE: infested blocks are STONE (JE: CLAY)' });
W('infested_deepslate', DEEPSLATE);

const stoneFam = ['stone', 'normal_stone_slab', 'normal_stone_double_slab', 'normal_stone_stairs', 'andesite', 'andesite_slab', 'andesite_double_slab',
  'andesite_stairs', 'andesite_wall', 'polished_andesite', 'polished_andesite_slab', 'polished_andesite_double_slab', 'polished_andesite_stairs',
  'cobblestone', 'cobblestone_slab', 'cobblestone_double_slab', 'stone_stairs', 'cobblestone_wall', 'mossy_cobblestone', 'mossy_cobblestone_slab',
  'mossy_cobblestone_double_slab', 'mossy_cobblestone_stairs', 'mossy_cobblestone_wall', 'stone_bricks', 'stone_brick_slab', 'stone_brick_double_slab',
  'stone_brick_stairs', 'stone_brick_wall', 'mossy_stone_bricks', 'mossy_stone_brick_slab', 'mossy_stone_brick_double_slab', 'mossy_stone_brick_stairs',
  'mossy_stone_brick_wall', 'cracked_stone_bricks', 'chiseled_stone_bricks', 'smooth_stone', 'smooth_stone_slab', 'smooth_stone_double_slab',
  'bedrock', 'gold_ore', 'iron_ore', 'coal_ore', 'lapis_ore', 'diamond_ore', 'redstone_ore', 'emerald_ore', 'dispenser', 'dropper',
  'furnace', 'smoker', 'blast_furnace', 'stone_pressure_plate', 'ender_chest', 'observer', 'stonecutter_block', 'piston', 'sticky_piston',
  'gravel', 'suspicious_gravel', 'cauldron', 'hopper', 'crafter', 'vault', 'trial_spawner', 'mob_spawner'];
for (const id of stoneFam) W(id, STONE, id === 'stone_stairs' ? { note: 'BE stone_stairs = cobblestone stairs' } : {});
W('lit_furnace', STONE, { hot: true, note: 'lit variant (light 13)' });
W('lit_smoker', STONE, { hot: true, note: 'lit variant (light 13)' });
W('lit_blast_furnace', STONE, { hot: true, note: 'lit variant (light 13)' });
W('lit_redstone_ore', STONE, { hot: true, note: 'lit variant (light 9)' });
S('piston_arm_collision', STONE, 'rule:piston-head', { note: 'BE piston head collision block; Java piston head is STONE' });
S('sticky_piston_arm_collision', STONE, 'rule:piston-head', { note: 'BE piston head collision block; Java piston head is STONE' });
NV('stone_button', STONE);
NV('polished_blackstone_button', BLACK);

// deepslate family
for (const id of ids) {
  if (/^(cobbled_|polished_|chiseled_|cracked_)?deepslate($|_)/.test(id) && !out[id]) {
    if (id === 'lit_deepslate_redstone_ore') continue;
    W(id, DEEPSLATE);
  }
}
W('lit_deepslate_redstone_ore', DEEPSLATE, { hot: true, note: 'lit variant (light 9)' });
W('reinforced_deepslate', DEEPSLATE);

// generic "all variants" families by prefix
const famRules = [
  [/^(chiseled_|cut_|smooth_)?sandstone/, SAND], [/^(cut_|smooth_)sandstone/, SAND],
  [/^(chiseled_|cut_|smooth_)?red_sandstone/, ORANGE],
  [/^(polished_)?blackstone|^polished_blackstone|^chiseled_polished_blackstone|^cracked_polished_blackstone/, BLACK],
  [/^(chiseled_|polished_)?tuff/, T_GRAY],
  [/^(chiseled_|polished_)?cinnabar/, RED],
  [/^(chiseled_|polished_)?sulfur(?!_spike)/, YELLOW],
  [/^(chiseled_)?resin_brick|^chiseled_resin_bricks/, T_ORANGE],
  [/^(chiseled_|smooth_)?quartz_(block|bricks|pillar|slab|double_slab|stairs)$|^smooth_quartz/, QUARTZ],
  [/^purpur_/, MAGENTA],
  [/^(granite|polished_granite)/, DIRT],
  [/^(diorite|polished_diorite)/, QUARTZ],
  [/^mud_brick/, T_LGRAY],
  [/^(end_bricks|end_brick_|end_stone_brick)/, SAND],
  [/^brick_/, RED],
  [/^(nether_brick|chiseled_nether_bricks|cracked_nether_bricks)/, NETHER],
  [/^red_nether_brick/, NETHER],
  [/^prismarine_brick/, DIAMOND], [/^dark_prismarine/, DIAMOND],
  [/^prismarine($|_slab|_double_slab|_stairs|_wall)/, CYAN],
];
for (const id of ids) {
  if (out[id]) continue;
  for (const [re, c] of famRules) if (re.test(id)) { W(id, c); break; }
}

// ---- liquids ------------------------------------------------------------------
W('water', WATER, { kind: 'liquid', biome: 'water' });
W('flowing_water', WATER, { kind: 'liquid', biome: 'water' });
W('lava', FIRE, { kind: 'liquid', hot: true });
W('flowing_lava', FIRE, { kind: 'liquid', hot: true });
W('bubble_column', WATER, { kind: 'liquid' });

// ---- invisible -------------------------------------------------------------
W('air', NONE, { kind: 'invisible' });
W('barrier', NONE, { kind: 'invisible' });
W('structure_void', NONE, { kind: 'invisible' });
W('trip_wire', NONE, { kind: 'invisible', note: 'thin string; treated as invisible' });
for (let i = 0; i < 16; i++) W(`light_block_${i}`, NONE, { kind: 'invisible', note: 'invisible light source' });

// ---- glass ------------------------------------------------------------------
W('glass', NONE, { kind: 'glass', tint: false });
W('glass_pane', NONE, { kind: 'glass', tint: false });
S('hard_glass', NONE, 'rule:education-hard-glass', { kind: 'glass', tint: false });
S('hard_glass_pane', NONE, 'rule:education-hard-glass', { kind: 'glass', tint: false });
W('tinted_glass', GRAY, { kind: 'glass', tint: true });
NV('iron_bars', METAL, { kind: 'glass', tint: false, note: 'thin bars: see-through' });
W('ice', ICE, { kind: 'glass', tint: true, note: 'translucent' });
W('frosted_ice', ICE, { kind: 'glass', tint: true, note: 'translucent' });
W('slime', GRASS, { kind: 'glass', tint: true, note: 'translucent' });
W('honey_block', ORANGE, { kind: 'glass', tint: true, note: 'translucent' });

// ---- emissive -------------------------------------------------------------
W('fire', FIRE, EM);
W('soul_fire', LBLUE, EM);
W('glowstone', SAND, EM);
W('sea_lantern', QUARTZ, EM);
W('shroomlight', RED, EM);
W('ochre_froglight', SAND, EM);
W('verdant_froglight', GLOW_LICHEN, EM);
W('pearlescent_froglight', PINK, EM);
W('lit_pumpkin', ORANGE, { ...EM, note: "jack o'lantern" });
W('lantern', METAL, EM);
W('soul_lantern', METAL, { ...EM, note: 'wiki "lanterns" = METAL' });
W('campfire', PODZOL, { ...EM, note: 'default state lit; extinguished state is not hot' });
W('soul_campfire', PODZOL, { ...EM, note: 'default state lit; extinguished state is not hot' });
W('magma', NETHER, EM);
W('beacon', DIAMOND, EM);
W('conduit', DIAMOND, { ...EM, note: 'glows when active' });
S('redstone_lamp', T_ORANGE, 'rule:be-none-java-colour', { wiki: NONE, note: 'BE map colour NONE; Java colour used' });
S('lit_redstone_lamp', T_ORANGE, 'rule:be-none-java-colour', { ...EM, wiki: NONE, note: 'BE map colour NONE; Java colour used' });
G('torch', GOLD, { ...EM, wiki: NONE, note: 'flame colour' });
S('soul_torch', LBLUE, 'rule:flame-colour', { ...EM, wiki: NONE, note: 'soul fire colour' });
S('redstone_torch', FIRE, 'rule:flame-colour', { ...EM, wiki: NONE, note: 'block of redstone colour' });
G('unlit_redstone_torch', RED, { kind: 'plant', wiki: NONE });
G('copper_torch', LIME, { ...EM, wiki: NONE, note: 'green flame' });
G('underwater_torch', GOLD, { ...EM, wiki: NONE, note: 'Education Edition' });
G('colored_torch_red', FIRE, { ...EM, wiki: NONE, note: 'Education Edition' });
G('colored_torch_green', EMERALD, { ...EM, wiki: NONE, note: 'Education Edition' });
G('colored_torch_blue', LAPIS, { ...EM, wiki: NONE, note: 'Education Edition' });
G('colored_torch_purple', MAGENTA, { ...EM, wiki: NONE, note: 'Education Edition' });
G('end_rod', QUARTZ, { ...EM, wiki: NONE });
G('portal', PURPLE, { ...EM, wiki: NONE, note: 'nether portal; translucent' });
W('end_portal', BLACK, { hot: true, note: 'light 15 but looks black' });
W('crying_obsidian', BLACK, { hot: true, note: 'light 10' });
W('cave_vines_body_with_berries', PLANT, { kind: 'plant', hot: true, note: 'glow berries (light 14)' });
W('cave_vines_head_with_berries', PLANT, { kind: 'plant', hot: true, note: 'glow berries (light 14)' });
W('glow_lichen', GLOW_LICHEN, { kind: 'plant', hot: true, note: 'light 7' });

// ---- biome-tinted in BE ------------------------------------------------------
W('grass_block', GRASS, { biome: 'grass', note: 'BE: biome grass tint (use runtime map_color)' });
S('short_grass', PLANT, 'rule:be-tint-java-fallback', { kind: 'plant', biome: 'grass', note: 'wiki PLANT is JE; BE uses biome grass tint' });
S('fern', PLANT, 'rule:be-tint-java-fallback', { kind: 'plant', biome: 'grass', note: 'wiki PLANT is JE; BE uses biome grass tint' });
S('vine', PLANT, 'rule:be-tint-java-fallback', { kind: 'plant', biome: 'foliage', note: 'wiki PLANT is JE; BE uses biome foliage tint' });

// ---- plants (PLANT colour) -----------------------------------------------------
for (const id of ['allium', 'azure_bluet', 'blue_orchid', 'cornflower', 'dandelion', 'lily_of_the_valley', 'oxeye_daisy', 'poppy',
  'orange_tulip', 'pink_tulip', 'red_tulip', 'white_tulip', 'wither_rose', 'torchflower', 'lilac', 'peony', 'rose_bush', 'sunflower',
  'pitcher_plant', 'tall_grass', 'large_fern', 'reeds', 'waterlily', 'cocoa', 'carrots', 'potatoes', 'beetroot', 'sweet_berry_bush',
  'melon_stem', 'pumpkin_stem', 'cave_vines', 'spore_blossom', 'azalea', 'flowering_azalea', 'big_dripleaf', 'small_dripleaf_block',
  'wildflowers', 'bush', 'firefly_bush', 'torchflower_crop', 'pitcher_crop', 'hanging_roots'])
  W(id, PLANT, PL);
W('golden_dandelion', PLANT, { kind: 'plant', note: 'map colour 7 per its own wiki page (newer than the base table)' });
W('wheat', PLANT, { kind: 'plant', note: 'ages 6-7 (ripe) are COLOR_YELLOW (18)' });
W('cactus', PLANT);
S('pink_petals', PLANT, 'rule:be-none-java-colour', { kind: 'plant', wiki: NONE, note: 'BE map colour NONE; Java PLANT used' });
S('pale_hanging_moss', LGRAY, 'rule:pale-moss-family', { kind: 'plant', note: 'not in wiki table; pale moss block/carpet colour' });

// ---- remaining explicit assignments ---------------------------------------
const rest = {
  // [colour, opts]
  sand: [SAND], suspicious_sand: [SAND], end_stone: [SAND], bone_block: [SAND],
  turtle_egg: [SAND, PL], scaffolding: [SAND, PL], candle: [SAND, { kind: 'plant', note: 'plain candle; lit state glows' }],
  frog_spawn: [SAND, PL],
  web: [WOOL, PL], mushroom_stem: [WOOL],
  tnt: [FIRE], redstone_block: [FIRE],
  packed_ice: [ICE], blue_ice: [ICE], ice_crystal: [ICE, { kind: 'plant', note: 'light 4' }], icicle: [ICE, PL],
  iron_block: [METAL], iron_door: [METAL], brewing_stand: [METAL, PL], heavy_weighted_pressure_plate: [METAL],
  iron_trapdoor: [METAL], anvil: [METAL], chipped_anvil: [METAL], damaged_anvil: [METAL], grindstone: [METAL],
  closed_eyeblossom: [METAL, PL],
  snow: [SNOW], snow_layer: [SNOW], powder_snow: [SNOW], lodestone: [SNOW, { note: 'BE: SNOW (JE: METAL)' }],
  clay: [CLAY], heavy_core: [CLAY, { kind: 'plant', note: 'BE: CLAY; half-size block' }],
  dirt: [DIRT], coarse_dirt: [DIRT], farmland: [DIRT], grass_path: [DIRT], dirt_with_roots: [DIRT], jukebox: [DIRT],
  brown_mushroom_block: [DIRT], packed_mud: [DIRT],
  kelp: [WATER, { kind: 'plant', note: 'map colour is WATER' }], seagrass: [WATER, { kind: 'plant', note: 'map colour is WATER' }],
  noteblock: [WOOD], bookshelf: [WOOD], chiseled_bookshelf: [WOOD], chest: [WOOD], crafting_table: [WOOD], trapped_chest: [WOOD],
  daylight_detector: [WOOD], daylight_detector_inverted: [WOOD], loom: [WOOD], barrel: [WOOD], cartography_table: [WOOD],
  fletching_table: [WOOD], lectern: [WOOD], smithing_table: [WOOD], composter: [WOOD], deadbush: [WOOD, PL],
  petrified_oak_slab: [WOOD], petrified_oak_double_slab: [WOOD], beehive: [WOOD],
  standing_banner: [WOOD, { kind: 'plant', note: 'all banner colours map to WOOD' }], wall_banner: [WOOD, { kind: 'plant', note: 'all banner colours map to WOOD' }],
  target: [QUARTZ],
  red_sand: [ORANGE], pumpkin: [ORANGE], carved_pumpkin: [ORANGE], hardened_clay: [ORANGE, { note: 'plain terracotta' }],
  honeycomb_block: [ORANGE], creaking_heart: [ORANGE], open_eyeblossom: [ORANGE, PL],
  sponge: [YELLOW], wet_sponge: [YELLOW], hay_block: [YELLOW], bee_nest: [YELLOW], short_dry_grass: [YELLOW, PL],
  tall_dry_grass: [YELLOW, PL], sulfur_spike: [YELLOW, PL], straw_bed: [YELLOW],
  melon_block: [LIME],
  cactus_flower: [PINK, PL],
  dried_ghast: [GRAY],
  structure_block: [LGRAY], jigsaw: [LGRAY], pale_moss_carpet: [LGRAY], pale_moss_block: [LGRAY],
  calibrated_sculk_sensor: [CYAN],
  undyed_shulker_box: [PURPLE], mycelium: [PURPLE], chorus_plant: [PURPLE, PL], chorus_flower: [PURPLE, PL],
  repeating_command_block: [PURPLE], amethyst_block: [PURPLE], budding_amethyst: [PURPLE],
  amethyst_cluster: [PURPLE, { kind: 'plant', note: 'light 5' }], large_amethyst_bud: [PURPLE, PL], medium_amethyst_bud: [PURPLE, PL],
  small_amethyst_bud: [PURPLE, PL],
  soul_sand: [BROWN], command_block: [BROWN], brown_mushroom: [BROWN, PL], soul_soil: [BROWN], leaf_litter: [BROWN, PL],
  end_portal_frame: [GREEN], chain_command_block: [GREEN], sea_pickle: [GREEN, { kind: 'plant', note: 'glows when in water' }],
  moss_carpet: [GREEN], moss_block: [GREEN], dried_kelp_block: [GREEN],
  red_mushroom_block: [RED], nether_wart: [RED, PL], enchanting_table: [RED], red_mushroom: [RED, PL], sniffer_egg: [RED],
  obsidian: [BLACK], dragon_egg: [BLACK], coal_block: [BLACK], basalt: [BLACK], polished_basalt: [BLACK], smooth_basalt: [BLACK],
  netherite_block: [BLACK], ancient_debris: [BLACK], respawn_anchor: [BLACK, { note: 'glows when charged' }],
  gilded_blackstone: [BLACK], sculk: [BLACK], sculk_vein: [BLACK, PL], sculk_catalyst: [BLACK], sculk_shrieker: [BLACK],
  sculk_sensor: [BLACK, { note: 'BE: COLOR_BLACK (JE: COLOR_CYAN)' }],
  gold_block: [GOLD], light_weighted_pressure_plate: [GOLD], bell: [GOLD], raw_gold_block: [GOLD], potent_sulfur: [GOLD],
  diamond_block: [DIAMOND],
  lapis_block: [LAPIS], emerald_block: [EMERALD],
  podzol: [PODZOL], mangrove_roots: [PODZOL], muddy_mangrove_roots: [PODZOL],
  netherrack: [NETHER], nether_gold_ore: [NETHER], quartz_ore: [NETHER],
  calcite: [C.TERRACOTTA_WHITE],
  resin_block: [T_ORANGE], resin_clump: [T_ORANGE, PL],
  shelf_mushroom: [T_YELLOW, PL],
  mud: [T_CYAN],
  dripstone_block: [T_BROWN],
  decorated_pot: [T_RED],
  red_shrub: [CRIMSON_NYLIUM, PL],
  raw_iron_block: [RAW_IRON],
};
for (const [id, [c, o]] of Object.entries(rest)) W(id, c, o || {});

S('pointed_dripstone', T_BROWN, 'rule:be-none-java-colour', { kind: 'plant', wiki: NONE, note: 'BE map colour NONE; Java TERRACOTTA_BROWN used' });
S('bed', RED, 'rule:bed-colour-unknown', { note: 'BE has one bed id (colour in block entity); wiki: head = WOOL, foot = dye colour; red assumed' });
S('underwater_tnt', FIRE, 'rule:education-alias', { note: 'Education Edition TNT variant' });

// wiki-NONE blocks that a camera sees: material-derived colours
NV('ladder', WOOD, { note: 'wooden' });
S('powered_repeater', STONE, 'rule:none-visible', { wiki: NONE, note: 'smooth stone base' });
S('unpowered_repeater', STONE, 'rule:none-visible', { wiki: NONE, note: 'smooth stone base' });
S('powered_comparator', STONE, 'rule:none-visible', { wiki: NONE, note: 'smooth stone base' });
S('unpowered_comparator', STONE, 'rule:none-visible', { wiki: NONE, note: 'smooth stone base' });
// wiki-NONE blocks: appearance guesses
G('rail', WOOD, { kind: 'plant', wiki: NONE, note: 'iron rails on wooden ties' });
G('golden_rail', GOLD, { kind: 'plant', wiki: NONE });
G('detector_rail', STONE, { kind: 'plant', wiki: NONE });
G('activator_rail', RED, { kind: 'plant', wiki: NONE });
G('redstone_wire', NETHER, { kind: 'plant', wiki: NONE, note: 'unpowered dust is dark red' });
G('lever', STONE, { kind: 'plant', wiki: NONE });
G('tripwire_hook', WOOD, { kind: 'plant', wiki: NONE });
G('flower_pot', T_RED, { kind: 'plant', wiki: NONE });
G('cake', CAKE, { wiki: NONE });
G('candle_cake', CAKE, { wiki: NONE });
G('iron_chain', GRAY, { kind: 'plant', wiki: NONE, note: 'dark iron chain' });
G('skeleton_skull', WOOL, { kind: 'plant', wiki: NONE });
G('wither_skeleton_skull', BLACK, { kind: 'plant', wiki: NONE });
G('zombie_head', GREEN, { kind: 'plant', wiki: NONE });
G('creeper_head', GRASS, { kind: 'plant', wiki: NONE });
G('dragon_head', BLACK, { kind: 'plant', wiki: NONE });
G('player_head', PODZOL, { kind: 'plant', wiki: NONE, note: 'Steve skin' });
G('piglin_head', RAW_IRON, { kind: 'plant', wiki: NONE });
// not in the wiki table at all
G('frame', PODZOL, { kind: 'plant', note: 'item frame (entity in JE)' });
G('glow_frame', GLOW_LICHEN, { kind: 'plant', note: 'glow item frame (entity in JE)' });
G('disc_press', DIRT, { note: 'BE-only, upcoming (Music on the Move add-on); appearance unknown' });
G('unknown', LGRAY, { note: 'BE placeholder block' });
G('allow', LIME, { note: 'Education/world-builder' });
G('deny', RED, { note: 'Education/world-builder' });
G('border_block', RED, { note: 'Education/world-builder; wall-shaped, red particles' });
G('camera', GRAY, { note: 'Education Edition camera block' });
G('chemical_heat', STONE, { note: 'Education Edition heat block' });
G('compound_creator', LGRAY, { note: 'Education Edition' });
G('element_constructor', LGRAY, { note: 'Education Edition' });
G('lab_table', LGRAY, { note: 'Education Edition' });
G('material_reducer', LGRAY, { note: 'Education Edition' });
for (let i = 0; i <= 118; i++) G(`element_${i}`, LGRAY, { note: 'Education Edition element block; one generic colour' });

// ---- completeness ------------------------------------------------------------
const missing = ids.filter(id => !out[id]);
if (missing.length) { console.error('MISSING', missing.length, missing.join(' ')); process.exit(1); }
const sorted = {};
for (const id of ids) sorted['minecraft:' + id] = out[id];
fs.writeFileSync(path.join(DIR, 'blocks.json'), '{\n' + Object.entries(sorted).map(([k, v]) => ' ' + JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') + '\n}\n');

// stats
const bySrc = {}, byKind = {};
for (const v of Object.values(out)) {
  const s = v.src.startsWith('rule:') ? v.src : v.src; bySrc[s] = (bySrc[s] || 0) + 1;
  byKind[v.kind] = (byKind[v.kind] || 0) + 1;
}
const stats = {
  total: ids.length,
  wiki: Object.values(out).filter(v => v.src === 'wiki').length,
  rule: Object.values(out).filter(v => v.src.startsWith('rule:')).length,
  guess: Object.values(out).filter(v => v.src === 'guess').length,
  bySrc, byKind,
  hot: Object.values(out).filter(v => v.hot).length,
  tint: Object.values(out).filter(v => v.tint).length,
  biome: Object.values(out).filter(v => v.biome).length,
};
fs.writeFileSync(path.join(DIR, 'stats.json'), JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats, null, 1));
