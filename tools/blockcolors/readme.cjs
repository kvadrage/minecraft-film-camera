// Generates README.md from blocks.json / mapcolors.json. Run after build.js: node readme.js
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const blocks = require('./blocks.json');
const mc = require('./mapcolors.json');
const name = id => mc[id].name;
const short = k => k.replace(/^minecraft:/, '');
const E = Object.entries(blocks);
const count = f => E.filter(([, v]) => f(v)).length;

const bySrc = {};
for (const [k, v] of E) (bySrc[v.src] = bySrc[v.src] || []).push(short(k));
const byKind = {};
for (const [, v] of E) byKind[v.kind] = (byKind[v.kind] || 0) + 1;

const fmt = (k) => { const v = blocks['minecraft:' + k]; return `${k} -> ${v.c} ${name(v.c)}${v.note ? ' (' + v.note + ')' : ''}`; };
const guesses = bySrc.guess.filter(k => !/^element_\d+$/.test(k));
const elements = bySrc.guess.filter(k => /^element_\d+$/.test(k));

const ruleSections = Object.keys(bySrc).filter(s => s.startsWith('rule:')).sort().map(s => {
  const list = bySrc[s];
  return `- \`${s}\` (${list.length}): ${list.join(', ')}`;
}).join('\n');

const md = `# Bedrock block id -> map colour table (data)

Generated ${new Date().toISOString().slice(0, 10)} by \`build.js\` + \`readme.js\` in this folder (inputs: \`mapcolors.src.js\`, \`ids.txt\`).

## Sources
- Base colours and block lists: https://minecraft.wiki/w/Map_item_format (section "Color table" > "Base colors"; also "Tints" and "Map colors"), read from the raw wikitext (\`?action=raw\`) on 2026-12-12.
- Newer/unknown blocks (shape, light, map colour): https://minecraft.wiki/w/Golden_Dandelion (map colour 7), https://minecraft.wiki/w/Icicle, https://minecraft.wiki/w/Ice_Crystal, https://minecraft.wiki/w/Sulfur_Spike, https://minecraft.wiki/w/Potent_Sulfur, https://minecraft.wiki/w/Shelf_Mushroom, https://minecraft.wiki/w/Red_Shrub, https://minecraft.wiki/w/Disc_Press, https://minecraft.wiki/w/Allow_and_Deny, https://minecraft.wiki/w/Border
- Block ids: \`MinecraftBlockTypes\` in \`node_modules/@minecraft/vanilla-data/lib/mojang-block.d.ts\` (@minecraft/vanilla-data 1.26.60). 1466 ids; identical to the runtime enum in \`lib/index.js\`.

## Files
- \`mapcolors.json\`: \`[{id, name, rgb:[r,g,b], wikiBlocks:[...]}]\`, 62 entries (0-61). Id 0 NONE has \`rgb:[0,0,0]\` and \`transparent:true\`. (BE)/(JE) in wikiBlocks = the wiki's {{only|be}}/{{only|je}} markers.
- \`blocks.json\`: \`{"minecraft:<id>": {c, kind, hot, src, [tint], [top], [wiki], [biome], [note]}}\` for all 1466 ids.
  - \`c\`: base map colour id (index into mapcolors.json).
  - \`kind\`: \`solid\` (opaque; the ray stops) | \`glass\` (see-through; multiply by colour only if \`tint:true\`) | \`invisible\` (the ray ignores it) | \`liquid\` | \`plant\` (partial/sparse/passable geometry: vegetation, rails, wires, signs, buttons, heads, candles, chains, rods; the renderer may treat it as a probabilistic hit or as see-through) | \`emissive\` (the block's own surface glows: render it unlit or bright).
  - \`hot\`: true if the block visibly emits light (about level 7 or more and the light comes from the block's surface) or is physically hot. Lava is \`liquid\`+hot; lit furnaces, lit redstone ore, crying obsidian and end portal are \`solid\`+hot.
  - \`tint\`: on glass-kind blocks only. Plain glass, glass panes and iron/copper bars are \`tint:false\`; stained glass, panes, tinted glass, ice, frosted ice, slime and honey are \`tint:true\`.
  - \`top\`: a different colour for the top face (logs: end grain; bamboo block).
  - \`wiki\`: present when \`c\` differs from the wiki's colour for this block. In practice it is always \`0\`: the wiki says NONE (transparent on maps), but a camera sees the block.
  - \`biome\`: \`grass\` | \`foliage\` | \`water\`: Bedrock biome-tints these on maps (wiki "Tints"). The engine's \`minecraft:map_color\` exists only on these; \`c\` is the fallback.
- Map shades (wiki "Map colors"): shade ids \`base*4 + 0..3\` multiply rgb by 180, 220, 255, 135 (/255). \`rgb\` here is the 255 (unshaded) value.

## Counts
- Total ids: ${E.length} (none omitted; build fails on a missing or duplicate id).
- By src: wiki ${bySrc.wiki.length}, rule ${E.length - bySrc.wiki.length - bySrc.guess.length}, guess ${bySrc.guess.length} (${elements.length} Education element blocks + ${guesses.length} others).
${Object.keys(bySrc).filter(s => s.startsWith('rule:')).sort().map(s => `  - ${s}: ${bySrc[s].length}`).join('\n')}
- By kind: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(', ')}.
- hot: ${count(v => v.hot)}; tint:true: ${count(v => v.tint)}; biome-tinted: ${count(v => v.biome)}; NONE overridden (\`wiki:0\`): ${count(v => v.wiki === 0)}.

\`src: "wiki"\` covers exact name matches and Bedrock aliases of the same block: legacy ids (reeds = sugar cane, web = cobweb, hardened_clay = terracotta, grass_path = dirt path, dirt_with_roots = rooted dirt, mob_spawner, noteblock, waterlily, deadbush, lit_pumpkin = jack o'lantern, melon_block, slime, magma, brick_block, quartz_ore, silver_glazed_terracotta, normal_stone_* = stone slab/stairs, stone_stairs = cobblestone stairs, standing_sign/wall_sign/trapdoor/fence_gate/wooden_* = oak, darkoak_*), \`*_double_slab\` = the slab, wall/standing signs = sign, \`lit_*\` = the unlit block, and the members of families the wiki lists ("all variants, slabs, stairs, walls", the 16 dye colours, copper stages, corals). Bedrock-specific wiki colours are used where the wiki gives them ({{only|be}}).

## Guesses (${bySrc.guess.length})
Education element blocks: element_0 .. element_118 (${elements.length}) -> 22 COLOR_LIGHT_GRAY (one generic colour).
Others (${guesses.length}):
${guesses.map(k => '- ' + fmt(k)).join('\n')}

## Rule-based assignments
${ruleSections}

Rules:
- \`none-visible\`: the wiki puts it in NONE (buttons, stained glass panes, iron/copper bars and chains, ladder, repeaters, comparators); \`c\` is its material colour (planks, stone, dye, iron, copper stage).
- \`copper-stage\`: copper blocks the wiki does not name (chiseled, bulb, chest, door, grate, golem statue, oxidised lightning rods) take the stage colour: unoxidised 15, exposed 44, weathered 56, oxidized 55. Waxed is the same as unwaxed.
- \`be-copper-trapdoor\`: the wiki says Bedrock copper trapdoors are METAL, "including waxed and weathered variants". The oxidized ones are assumed to be METAL too.
- \`leaves-java\`: the wiki lists leaves as PLANT for Java only. Oak, jungle, acacia, dark oak and mangrove leaves are biome-tinted in Bedrock (\`biome:foliage\`); spruce, birch and azalea leaves are not tinted, and PLANT is assumed for them.
- \`be-tint-java-fallback\`: short grass, fern and vine are tinted in Bedrock; \`c\` is the Java PLANT colour.
- \`be-none-java-colour\`: Bedrock maps give NONE (pink petals, pointed dripstone, redstone lamp); \`c\` is the Java colour.
- \`wood-family-unlisted\`: a family member missing from the wiki list (acacia, bamboo, crimson and warped hanging signs; crimson and warped shelves) takes the family planks/stem colour.
- \`flame-colour\`: soul torch -> soul fire colour; redstone torch -> block of redstone colour.
- \`education-hard-glass\` / \`education-alias\`: Education Edition hardened glass and underwater TNT take the colours of normal glass and TNT.
- \`bed-colour-unknown\`: Bedrock has one \`bed\` id (the colour is in the block entity); red is assumed. Wiki: head = WOOL, foot = dye colour.
- \`bamboo-block-side\`: a note in the wiki's PLANT row says the side of a block of bamboo is PLANT; the top is set to bamboo yellow.
- \`piston-head\`: the Bedrock piston-arm collision blocks use STONE (the Java piston head's colour).
- \`pale-moss-family\`: pale hanging moss is not in the table; it takes the pale moss colour.

## Caveats
- **Logs.** The task's premise is inverted. Java maps use the *top* (end-grain) colour for vertical logs (axis=y), which the wiki calls "log (vertical)", and the bark colour only for horizontal logs ("log (side)"). This table puts the bark colour in \`c\`, because a camera mostly sees trunks from the side, and the end-grain colour in \`top\`. Wood blocks (\`*_wood\`) follow the wiki, which for most families gives the planks colour, not bark. Example: oak_wood = WOOD 13.
- **How the data was transcribed.** The block lists were read through a summarising fetch tool, not copied byte for byte. The 62 RGB values match the Java MapColor constants exactly. Edition markers were re-checked with targeted queries for every contested block: copper trapdoor, heavy core, frogspawn, the crimson/warped slabs, acacia, shulker boxes, sculk sensor, redstone lamp, pointed dripstone, pink petals, hanging roots, lodestone, infested blocks, pale oak, bamboo, cherry, poplar and glass. The list entries can still have small omissions.
- **The wiki gives conflicting rows for heavy core**: METAL (JE), CLAY (BE), and STONE with no marker. CLAY (BE) is used.
- **Bedrock differences applied** (from the wiki's BE markers): infested blocks STONE (not CLAY), except infested deepslate (DEEPSLATE); lodestone SNOW; heavy core CLAY; sculk sensor BLACK; purple shulker box COLOR_PURPLE; stripped acacia wood GRAY; crimson/warped pressure plate, sign, slab, trapdoor and fence NETHER/CYAN; copper trapdoors METAL; hanging roots PLANT; pink petals, pointed dripstone and redstone lamp NONE (overridden; see rules).
- **Biome-tinted blocks** (\`biome\` field): grass_block, short_grass, fern (grass); oak, jungle, acacia, dark_oak and mangrove leaves, and vine (foliage); water and flowing_water (water); live corals, coral fans and wall fans (grass, as the wiki says). The wiki excludes tall grass and large fern from tinting. Whether dead corals are tinted is unclear; they are not flagged here.
- **Colour depends on state**: wheat (ripe = 18), candles and candle cakes (lit), copper bulbs (lit), campfires (extinguished), respawn anchor (charged), sea pickle (in water), cave vines (berries are separate ids), logs (axis; see \`top\`).
- **Colour is in a block entity**: bed (red assumed), banners (all WOOD per the wiki), item frames.
- **Map colour is not the visual colour**: kelp and seagrass are WATER (blue), fire and lava are FIRE (pure 255,0,0), glowstone is SAND, and lanterns, including copper lanterns, are METAL. For emissive rendering you may want a separate warm glow colour.
- **Judgement calls for kind**: ice, frosted ice, slime and honey are translucent, so \`glass\` with tint; packed and blue ice are solid. Leaves are \`solid\`. Iron and copper bars are \`glass\` with \`tint:false\` (see-through). Spawner and trial spawner cages are solid. Carpets, pressure plates and snow layers are solid; leaf litter, pink petals and wildflowers are plant. Heads, heavy core, flower pot, brewing stand, candles, lightning rods, chains, scaffolding and chorus are plant. trip_wire is invisible.
- **Not in this typings version**: \`invisible_bedrock\` (asked about, but absent from MinecraftBlockTypes 1.26.60), \`end_gateway\`, and the Java-only or upcoming entries in the wiki (void/cave air, chiseled soulshale, brittle ice, packed ice bricks, snow bricks, test block, test instance block).
- **Bedrock-only ids with no Java map colour** are all rule or guess: the Education Edition blocks (element_0-118, element_constructor, compound_creator, lab_table, material_reducer, chemical_heat, camera, allow, deny, border_block, hard_* glass, colored_torch_*, underwater_torch, underwater_tnt), frame and glow_frame (entities in Java), unknown, disc_press (upcoming, Bedrock-only), and the piston-arm collision blocks.
- **2026 content** (poplar, sulfur, cinnabar, potent sulfur, icicle, ice crystal, shelf mushroom, red shrub, straw bed, golden dandelion, wool/concrete slabs and stairs) uses the current wiki table. Those entries may change as the features ship (the wiki marks icicle as "upcoming BE 27.0").
`;
fs.writeFileSync(path.join(DIR, 'README.md'), md);
console.log('README written', md.length, 'chars');
