# Bedrock block id -> map colour table (data)

Generated 2026-12-13 by `build.js` + `readme.js` in this folder (inputs: `mapcolors.src.js`, `ids.txt`).

## Sources
- Base colours and block lists: https://minecraft.wiki/w/Map_item_format (section "Color table" > "Base colors"; also "Tints" and "Map colors"), read from the raw wikitext (`?action=raw`) on 2026-12-12.
- Newer/unknown blocks (shape, light, map colour): https://minecraft.wiki/w/Golden_Dandelion (map colour 7), https://minecraft.wiki/w/Icicle, https://minecraft.wiki/w/Ice_Crystal, https://minecraft.wiki/w/Sulfur_Spike, https://minecraft.wiki/w/Potent_Sulfur, https://minecraft.wiki/w/Shelf_Mushroom, https://minecraft.wiki/w/Red_Shrub, https://minecraft.wiki/w/Disc_Press, https://minecraft.wiki/w/Allow_and_Deny, https://minecraft.wiki/w/Border
- Block ids: `MinecraftBlockTypes` in `node_modules/@minecraft/vanilla-data/lib/mojang-block.d.ts` (@minecraft/vanilla-data 1.26.60). 1466 ids; identical to the runtime enum in `lib/index.js`.

## Files
- `mapcolors.json`: `[{id, name, rgb:[r,g,b], wikiBlocks:[...]}]`, 62 entries (0-61). Id 0 NONE has `rgb:[0,0,0]` and `transparent:true`. (BE)/(JE) in wikiBlocks = the wiki's {{only|be}}/{{only|je}} markers.
- `blocks.json`: `{"minecraft:<id>": {c, kind, hot, src, [tint], [top], [wiki], [biome], [note]}}` for all 1466 ids.
  - `c`: base map colour id (index into mapcolors.json).
  - `kind`: `solid` (opaque; the ray stops) | `glass` (see-through; multiply by colour only if `tint:true`) | `invisible` (the ray ignores it) | `liquid` | `plant` (partial/sparse/passable geometry: vegetation, rails, wires, signs, buttons, heads, candles, chains, rods; the renderer may treat it as a probabilistic hit or as see-through) | `emissive` (the block's own surface glows: render it unlit or bright).
  - `hot`: true if the block visibly emits light (about level 7 or more and the light comes from the block's surface) or is physically hot. Lava is `liquid`+hot; lit furnaces, lit redstone ore, crying obsidian and end portal are `solid`+hot.
  - `tint`: on glass-kind blocks only. Plain glass, glass panes and iron/copper bars are `tint:false`; stained glass, panes, tinted glass, ice, frosted ice, slime and honey are `tint:true`.
  - `top`: a different colour for the top face (logs: end grain; bamboo block).
  - `wiki`: present when `c` differs from the wiki's colour for this block. In practice it is always `0`: the wiki says NONE (transparent on maps), but a camera sees the block.
  - `biome`: `grass` | `foliage` | `water`: Bedrock biome-tints these on maps (wiki "Tints"). The engine's `minecraft:map_color` exists only on these; `c` is the fallback.
- Map shades (wiki "Map colors"): shade ids `base*4 + 0..3` multiply rgb by 180, 220, 255, 135 (/255). `rgb` here is the 255 (unshaded) value.

## Counts
- Total ids: 1466 (none omitted; build fails on a missing or duplicate id).
- By src: wiki 1117, rule 173, guess 176 (119 Education element blocks + 57 others).
  - rule:bamboo-block-side: 1
  - rule:be-copper-trapdoor: 2
  - rule:be-none-java-colour: 4
  - rule:be-tint-java-fallback: 3
  - rule:bed-colour-unknown: 1
  - rule:copper-stage: 54
  - rule:education-alias: 1
  - rule:education-hard-glass: 34
  - rule:flame-colour: 2
  - rule:leaves-java: 9
  - rule:none-visible: 53
  - rule:pale-moss-family: 1
  - rule:piston-head: 2
  - rule:wood-family-unlisted: 6
- By kind: plant 251, solid 1072, invisible 20, emissive 36, glass 82, liquid 5.
- hot: 48; tint:true: 69; biome-tinted: 26; NONE overridden (`wiki:0`): 119.

`src: "wiki"` covers exact name matches and Bedrock aliases of the same block: legacy ids (reeds = sugar cane, web = cobweb, hardened_clay = terracotta, grass_path = dirt path, dirt_with_roots = rooted dirt, mob_spawner, noteblock, waterlily, deadbush, lit_pumpkin = jack o'lantern, melon_block, slime, magma, brick_block, quartz_ore, silver_glazed_terracotta, normal_stone_* = stone slab/stairs, stone_stairs = cobblestone stairs, standing_sign/wall_sign/trapdoor/fence_gate/wooden_* = oak, darkoak_*), `*_double_slab` = the slab, wall/standing signs = sign, `lit_*` = the unlit block, and the members of families the wiki lists ("all variants, slabs, stairs, walls", the 16 dye colours, copper stages, corals). Bedrock-specific wiki colours are used where the wiki gives them ({{only|be}}).

## Guesses (176)
Education element blocks: element_0 .. element_118 (119) -> 22 COLOR_LIGHT_GRAY (one generic colour).
Others (57):
- activator_rail -> 28 COLOR_RED
- allow -> 19 COLOR_LIGHT_GREEN (Education/world-builder)
- black_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- blue_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- border_block -> 28 COLOR_RED (Education/world-builder; wall-shaped, red particles)
- brown_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- cake -> 14 QUARTZ
- camera -> 21 COLOR_GRAY (Education Edition camera block)
- candle_cake -> 14 QUARTZ
- chemical_heat -> 11 STONE (Education Edition heat block)
- colored_torch_blue -> 32 LAPIS (Education Edition)
- colored_torch_green -> 33 EMERALD (Education Edition)
- colored_torch_purple -> 16 COLOR_MAGENTA (Education Edition)
- colored_torch_red -> 4 FIRE (Education Edition)
- compound_creator -> 22 COLOR_LIGHT_GRAY (Education Edition)
- copper_torch -> 19 COLOR_LIGHT_GREEN (green flame)
- creeper_head -> 1 GRASS
- cyan_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- deny -> 28 COLOR_RED (Education/world-builder)
- detector_rail -> 11 STONE
- disc_press -> 10 DIRT (BE-only, upcoming (Music on the Move add-on); appearance unknown)
- dragon_head -> 29 COLOR_BLACK
- element_constructor -> 22 COLOR_LIGHT_GRAY (Education Edition)
- end_rod -> 14 QUARTZ
- flower_pot -> 50 TERRACOTTA_RED
- frame -> 34 PODZOL (item frame (entity in JE))
- glow_frame -> 61 GLOW_LICHEN (glow item frame (entity in JE))
- golden_rail -> 30 GOLD
- gray_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- green_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- iron_chain -> 21 COLOR_GRAY (dark iron chain)
- lab_table -> 22 COLOR_LIGHT_GRAY (Education Edition)
- lever -> 11 STONE
- light_blue_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- light_gray_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- lime_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- magenta_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- material_reducer -> 22 COLOR_LIGHT_GRAY (Education Edition)
- orange_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- piglin_head -> 60 RAW_IRON
- pink_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- player_head -> 34 PODZOL (Steve skin)
- portal -> 24 COLOR_PURPLE (nether portal; translucent)
- purple_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- rail -> 13 WOOD (iron rails on wooden ties)
- red_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- redstone_wire -> 35 NETHER (unpowered dust is dark red)
- skeleton_skull -> 3 WOOL
- torch -> 30 GOLD (flame colour)
- tripwire_hook -> 13 WOOD
- underwater_torch -> 30 GOLD (Education Edition)
- unknown -> 22 COLOR_LIGHT_GRAY (BE placeholder block)
- unlit_redstone_torch -> 28 COLOR_RED
- white_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- wither_skeleton_skull -> 29 COLOR_BLACK
- yellow_candle_cake -> 14 QUARTZ (cake is NONE on maps)
- zombie_head -> 27 COLOR_GREEN

## Rule-based assignments
- `rule:bamboo-block-side` (1): bamboo_block
- `rule:be-copper-trapdoor` (2): oxidized_copper_trapdoor, waxed_oxidized_copper_trapdoor
- `rule:be-none-java-colour` (4): lit_redstone_lamp, pink_petals, pointed_dripstone, redstone_lamp
- `rule:be-tint-java-fallback` (3): fern, short_grass, vine
- `rule:bed-colour-unknown` (1): bed
- `rule:copper-stage` (54): chiseled_copper, copper_bulb, copper_chest, copper_door, copper_golem_statue, copper_grate, exposed_chiseled_copper, exposed_copper_bulb, exposed_copper_chest, exposed_copper_door, exposed_copper_golem_statue, exposed_copper_grate, exposed_lightning_rod, oxidized_chiseled_copper, oxidized_copper_bulb, oxidized_copper_chest, oxidized_copper_door, oxidized_copper_golem_statue, oxidized_copper_grate, oxidized_lightning_rod, waxed_chiseled_copper, waxed_copper_bulb, waxed_copper_chest, waxed_copper_door, waxed_copper_golem_statue, waxed_copper_grate, waxed_exposed_chiseled_copper, waxed_exposed_copper_bulb, waxed_exposed_copper_chest, waxed_exposed_copper_door, waxed_exposed_copper_golem_statue, waxed_exposed_copper_grate, waxed_exposed_lightning_rod, waxed_oxidized_chiseled_copper, waxed_oxidized_copper_bulb, waxed_oxidized_copper_chest, waxed_oxidized_copper_door, waxed_oxidized_copper_golem_statue, waxed_oxidized_copper_grate, waxed_oxidized_lightning_rod, waxed_weathered_chiseled_copper, waxed_weathered_copper_bulb, waxed_weathered_copper_chest, waxed_weathered_copper_door, waxed_weathered_copper_golem_statue, waxed_weathered_copper_grate, waxed_weathered_lightning_rod, weathered_chiseled_copper, weathered_copper_bulb, weathered_copper_chest, weathered_copper_door, weathered_copper_golem_statue, weathered_copper_grate, weathered_lightning_rod
- `rule:education-alias` (1): underwater_tnt
- `rule:education-hard-glass` (34): hard_black_stained_glass, hard_black_stained_glass_pane, hard_blue_stained_glass, hard_blue_stained_glass_pane, hard_brown_stained_glass, hard_brown_stained_glass_pane, hard_cyan_stained_glass, hard_cyan_stained_glass_pane, hard_glass, hard_glass_pane, hard_gray_stained_glass, hard_gray_stained_glass_pane, hard_green_stained_glass, hard_green_stained_glass_pane, hard_light_blue_stained_glass, hard_light_blue_stained_glass_pane, hard_light_gray_stained_glass, hard_light_gray_stained_glass_pane, hard_lime_stained_glass, hard_lime_stained_glass_pane, hard_magenta_stained_glass, hard_magenta_stained_glass_pane, hard_orange_stained_glass, hard_orange_stained_glass_pane, hard_pink_stained_glass, hard_pink_stained_glass_pane, hard_purple_stained_glass, hard_purple_stained_glass_pane, hard_red_stained_glass, hard_red_stained_glass_pane, hard_white_stained_glass, hard_white_stained_glass_pane, hard_yellow_stained_glass, hard_yellow_stained_glass_pane
- `rule:flame-colour` (2): redstone_torch, soul_torch
- `rule:leaves-java` (9): acacia_leaves, azalea_leaves, azalea_leaves_flowered, birch_leaves, dark_oak_leaves, jungle_leaves, mangrove_leaves, oak_leaves, spruce_leaves
- `rule:none-visible` (53): acacia_button, bamboo_button, birch_button, black_stained_glass_pane, blue_stained_glass_pane, brown_stained_glass_pane, cherry_button, copper_bars, copper_chain, crimson_button, cyan_stained_glass_pane, dark_oak_button, exposed_copper_bars, exposed_copper_chain, gray_stained_glass_pane, green_stained_glass_pane, iron_bars, jungle_button, ladder, light_blue_stained_glass_pane, light_gray_stained_glass_pane, lime_stained_glass_pane, magenta_stained_glass_pane, mangrove_button, orange_stained_glass_pane, oxidized_copper_bars, oxidized_copper_chain, pale_oak_button, pink_stained_glass_pane, polished_blackstone_button, poplar_button, powered_comparator, powered_repeater, purple_stained_glass_pane, red_stained_glass_pane, spruce_button, stone_button, unpowered_comparator, unpowered_repeater, warped_button, waxed_copper_bars, waxed_copper_chain, waxed_exposed_copper_bars, waxed_exposed_copper_chain, waxed_oxidized_copper_bars, waxed_oxidized_copper_chain, waxed_weathered_copper_bars, waxed_weathered_copper_chain, weathered_copper_bars, weathered_copper_chain, white_stained_glass_pane, wooden_button, yellow_stained_glass_pane
- `rule:pale-moss-family` (1): pale_hanging_moss
- `rule:piston-head` (2): piston_arm_collision, sticky_piston_arm_collision
- `rule:wood-family-unlisted` (6): acacia_hanging_sign, bamboo_hanging_sign, crimson_hanging_sign, crimson_shelf, warped_hanging_sign, warped_shelf

Rules:
- `none-visible`: the wiki puts it in NONE (buttons, stained glass panes, iron/copper bars and chains, ladder, repeaters, comparators); `c` is its material colour (planks, stone, dye, iron, copper stage).
- `copper-stage`: copper blocks the wiki does not name (chiseled, bulb, chest, door, grate, golem statue, oxidised lightning rods) take the stage colour: unoxidised 15, exposed 44, weathered 56, oxidized 55. Waxed is the same as unwaxed.
- `be-copper-trapdoor`: the wiki says Bedrock copper trapdoors are METAL, "including waxed and weathered variants". The oxidized ones are assumed to be METAL too.
- `leaves-java`: the wiki lists leaves as PLANT for Java only. Oak, jungle, acacia, dark oak and mangrove leaves are biome-tinted in Bedrock (`biome:foliage`); spruce, birch and azalea leaves are not tinted, and PLANT is assumed for them.
- `be-tint-java-fallback`: short grass, fern and vine are tinted in Bedrock; `c` is the Java PLANT colour.
- `be-none-java-colour`: Bedrock maps give NONE (pink petals, pointed dripstone, redstone lamp); `c` is the Java colour.
- `wood-family-unlisted`: a family member missing from the wiki list (acacia, bamboo, crimson and warped hanging signs; crimson and warped shelves) takes the family planks/stem colour.
- `flame-colour`: soul torch -> soul fire colour; redstone torch -> block of redstone colour.
- `education-hard-glass` / `education-alias`: Education Edition hardened glass and underwater TNT take the colours of normal glass and TNT.
- `bed-colour-unknown`: Bedrock has one `bed` id (the colour is in the block entity); red is assumed. Wiki: head = WOOL, foot = dye colour.
- `bamboo-block-side`: a note in the wiki's PLANT row says the side of a block of bamboo is PLANT; the top is set to bamboo yellow.
- `piston-head`: the Bedrock piston-arm collision blocks use STONE (the Java piston head's colour).
- `pale-moss-family`: pale hanging moss is not in the table; it takes the pale moss colour.

## Caveats
- **Logs.** The task's premise is inverted. Java maps use the *top* (end-grain) colour for vertical logs (axis=y), which the wiki calls "log (vertical)", and the bark colour only for horizontal logs ("log (side)"). This table puts the bark colour in `c`, because a camera mostly sees trunks from the side, and the end-grain colour in `top`. Wood blocks (`*_wood`) follow the wiki, which for most families gives the planks colour, not bark. Example: oak_wood = WOOD 13.
- **How the data was transcribed.** The block lists were read through a summarising fetch tool, not copied byte for byte. The 62 RGB values match the Java MapColor constants exactly. Edition markers were re-checked with targeted queries for every contested block: copper trapdoor, heavy core, frogspawn, the crimson/warped slabs, acacia, shulker boxes, sculk sensor, redstone lamp, pointed dripstone, pink petals, hanging roots, lodestone, infested blocks, pale oak, bamboo, cherry, poplar and glass. The list entries can still have small omissions.
- **The wiki gives conflicting rows for heavy core**: METAL (JE), CLAY (BE), and STONE with no marker. CLAY (BE) is used.
- **Bedrock differences applied** (from the wiki's BE markers): infested blocks STONE (not CLAY), except infested deepslate (DEEPSLATE); lodestone SNOW; heavy core CLAY; sculk sensor BLACK; purple shulker box COLOR_PURPLE; stripped acacia wood GRAY; crimson/warped pressure plate, sign, slab, trapdoor and fence NETHER/CYAN; copper trapdoors METAL; hanging roots PLANT; pink petals, pointed dripstone and redstone lamp NONE (overridden; see rules).
- **Biome-tinted blocks** (`biome` field): grass_block, short_grass, fern (grass); oak, jungle, acacia, dark_oak and mangrove leaves, and vine (foliage); water and flowing_water (water); live corals, coral fans and wall fans (grass, as the wiki says). The wiki excludes tall grass and large fern from tinting. Whether dead corals are tinted is unclear; they are not flagged here.
- **Colour depends on state**: wheat (ripe = 18), candles and candle cakes (lit), copper bulbs (lit), campfires (extinguished), respawn anchor (charged), sea pickle (in water), cave vines (berries are separate ids), logs (axis; see `top`).
- **Colour is in a block entity**: bed (red assumed), banners (all WOOD per the wiki), item frames.
- **Map colour is not the visual colour**: kelp and seagrass are WATER (blue), fire and lava are FIRE (pure 255,0,0), glowstone is SAND, and lanterns, including copper lanterns, are METAL. For emissive rendering you may want a separate warm glow colour.
- **Judgement calls for kind**: ice, frosted ice, slime and honey are translucent, so `glass` with tint; packed and blue ice are solid. Leaves are `solid`. Iron and copper bars are `glass` with `tint:false` (see-through). Spawner and trial spawner cages are solid. Carpets, pressure plates and snow layers are solid; leaf litter, pink petals and wildflowers are plant. Heads, heavy core, flower pot, brewing stand, candles, lightning rods, chains, scaffolding and chorus are plant. trip_wire is invisible.
- **Not in this typings version**: `invisible_bedrock` (asked about, but absent from MinecraftBlockTypes 1.26.60), `end_gateway`, and the Java-only or upcoming entries in the wiki (void/cave air, chiseled soulshale, brittle ice, packed ice bricks, snow bricks, test block, test instance block).
- **Bedrock-only ids with no Java map colour** are all rule or guess: the Education Edition blocks (element_0-118, element_constructor, compound_creator, lab_table, material_reducer, chemical_heat, camera, allow, deny, border_block, hard_* glass, colored_torch_*, underwater_torch, underwater_tnt), frame and glow_frame (entities in Java), unknown, disc_press (upcoming, Bedrock-only), and the piston-arm collision blocks.
- **2026 content** (poplar, sulfur, cinnabar, potent sulfur, icicle, ice crystal, shelf mushroom, red shrub, straw bed, golden dandelion, wool/concrete slabs and stairs) uses the current wiki table. Those entries may change as the features ship (the wiki marks icicle as "upcoming BE 27.0").
