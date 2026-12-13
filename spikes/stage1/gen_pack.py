#!/usr/bin/env python3
"""Stage-1 spike S1: generate the throwaway content overlay (docs/v0.1-SPEC.md §1, §12, §0 format versions).

Writes spikes/stage1/pack/bp/** and spikes/stage1/pack/rp/** (committed so the content can be reviewed as files).
Never part of the shipped pack: src/ is not touched. spikes/stage1/build.sh merges it into the E2E test build.

  python3 -I spikes/stage1/gen_pack.py
"""
import json
import shutil
import struct
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
BP = HERE / "pack" / "bp"
RP = HERE / "pack" / "rp"

ITEM_FV = "1.21.120"   # §0: items "1.21.120" (menu_category none works with /give only from 1.21.120)
BLOCK_FV = "1.21.100"  # §0: blocks "1.21.100"
RECIPE_FV = "1.20.10"  # §0: recipes "1.20.10" (tags ["crafting_table"] + unlock)

# §1 / §13: lang-key rule = the English name without spaces; en_US gives the spaced value
NAMES = {
    "FilmCamera": ("Film Camera", "Фотоаппарат"),
    "FilmRoll": ("Film Roll", "Фотоплёнка"),
    "ExposedFilm": ("Exposed Film", "Отснятая плёнка"),
    "Snapshot": ("Snapshot", "Снимок"),
    "DarkroomTable": ("Darkroom Table", "Проявочный стол"),
    "PhotoFrame": ("Photo Frame", "Фоторамка"),
    "NightDeveloper": ("Night Developer", "Ночной проявитель"),
    "InfraredDeveloper": ("Infrared Developer", "ИК-проявитель"),
}
ACTIONS = {
    "filmcam.action.camera": ("Aim / Shoot", "Навести / Снять"),
    "filmcam.action.look": ("Look", "Смотреть"),
}


def write(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def png(path: Path, w: int, h: int, fn):
    rows = []
    for y in range(h):
        rows.append(b"\0" + b"".join(bytes(fn(x, y)) for x in range(w)))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def flat(c):
    return lambda x, y: (*c, 255)


def item(ident, name, category, *, stack=None, interact=None, icon=None, placer=None):
    comps = {
        "minecraft:icon": icon or ident.split(":")[1].replace("filmcam_", "filmcam_"),
        "minecraft:display_name": {"value": name},
    }
    if stack is not None:
        comps["minecraft:max_stack_size"] = stack
    if interact:
        comps["minecraft:interact_button"] = interact
    if placer:
        comps["minecraft:block_placer"] = {"block": placer, "replace_block_item": True}
    return {
        "format_version": ITEM_FV,
        "minecraft:item": {
            "description": {"identifier": ident, "menu_category": {"category": category}},
            "components": comps,
        },
    }


ITEMS = [
    # id, name key, category, stack, interact, icon
    ("filmcam:camera", "FilmCamera", "equipment", 1, "filmcam.action.camera", "filmcam_camera"),
    ("filmcam:film", "FilmRoll", "items", 16, None, "filmcam_film"),
    ("filmcam:exposed_film", "ExposedFilm", "none", 1, "filmcam.action.look", "filmcam_exposed_film"),
    ("filmcam:snapshot_bw", "Snapshot", "none", 1, "filmcam.action.look", "filmcam_snapshot_bw"),
    ("filmcam:snapshot_color", "Snapshot", "none", 1, "filmcam.action.look", "filmcam_snapshot_color"),
    ("filmcam:snapshot_night", "Snapshot", "none", 1, "filmcam.action.look", "filmcam_snapshot_night"),
    ("filmcam:snapshot_ir", "Snapshot", "none", 1, "filmcam.action.look", "filmcam_snapshot_ir"),
    ("filmcam:night_developer", "NightDeveloper", "items", 16, None, "filmcam_night_developer"),
    ("filmcam:ir_developer", "InfraredDeveloper", "items", 16, None, "filmcam_ir_developer"),
]

FACES = [("north", 0), ("west", 90), ("south", 180), ("east", 270)]  # §1: north 0, west 90, south 180, east 270
PICS = ["empty", "bw", "color", "night", "ir"]


def darkroom_block():
    return {
        "format_version": BLOCK_FV,
        "minecraft:block": {
            "description": {"identifier": "filmcam:darkroom_table", "menu_category": {"category": "items"}},
            "components": {
                "minecraft:display_name": "DarkroomTable",
                "minecraft:geometry": "minecraft:geometry.full_block",
                # §1 literally: material_instances up/side/down (S1 checks whether "side" is a valid face name)
                "minecraft:material_instances": {
                    "up": {"texture": "filmcam_dt_top", "render_method": "opaque"},
                    "side": {"texture": "filmcam_dt_side", "render_method": "opaque"},
                    "down": {"texture": "filmcam_dt_bottom", "render_method": "opaque"},
                },
                "minecraft:light_emission": 3,
                "minecraft:map_color": "#7A2A2A",
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 2.5},
            },
        },
    }


def frame_block():
    perms = []
    for face, rot in FACES:
        for i, pic in enumerate(PICS):
            perms.append({
                "condition": f"q.block_state('minecraft:block_face') == '{face}' && q.block_state('filmcam:pic') == {i}",
                "components": {
                    "minecraft:transformation": {"rotation": [0, rot, 0]},
                    "minecraft:material_instances": {
                        "*": {"texture": "filmcam_pf_border", "render_method": "alpha_test"},
                        "picture": {"texture": f"filmcam_pf_{pic}", "render_method": "alpha_test"},
                    },
                },
            })
    return {
        "format_version": BLOCK_FV,
        "minecraft:block": {
            "description": {
                "identifier": "filmcam:photo_frame",
                "menu_category": {"category": "items"},
                "states": {"filmcam:pic": {"values": {"min": 0, "max": 4}}},
                "traits": {"minecraft:placement_position": {"enabled_states": ["minecraft:block_face"]}},
            },
            "components": {
                "minecraft:display_name": "PhotoFrame",
                "minecraft:geometry": "geometry.filmcam.photo_frame",
                "minecraft:material_instances": {
                    "*": {"texture": "filmcam_pf_border", "render_method": "alpha_test"},
                    "picture": {"texture": "filmcam_pf_empty", "render_method": "alpha_test"},
                },
                "minecraft:collision_box": False,
                "minecraft:selection_box": {"origin": [-7, 1, 7], "size": [14, 14, 1]},
                "minecraft:light_dampening": 0,
                "minecraft:destructible_by_explosion": False,
                "minecraft:movable": {"movement_type": "immovable"},
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 0.3},
                "minecraft:placement_filter": {"conditions": [{"allowed_faces": ["side"]}]},
                "minecraft:map_color": "#8B6A3E",
                "filmcam:photo_frame": {},
            },
            "permutations": perms,
        },
    }


def shaped(ident, pattern, key, result, count=1, unlock=None):
    return {
        "format_version": RECIPE_FV,
        "minecraft:recipe_shaped": {
            "description": {"identifier": ident},
            "tags": ["crafting_table"],
            "pattern": pattern,
            "key": key,
            "unlock": unlock or [{"item": v["item"]} for v in key.values() if "item" in v][:2],
            "result": {"item": result, "count": count},
        },
    }


def shapeless(ident, ingredients, result, count=1):
    return {
        "format_version": RECIPE_FV,
        "minecraft:recipe_shapeless": {
            "description": {"identifier": ident},
            "tags": ["crafting_table"],
            "ingredients": [{"item": i} for i in ingredients],
            "unlock": [{"item": ingredients[0]}],
            "result": {"item": result, "count": count},
        },
    }


RECIPES = {
    "camera": shaped("filmcam:camera_recipe", ["IRI", "IGI"],
                     {"I": {"item": "minecraft:iron_ingot"}, "R": {"item": "minecraft:redstone"}, "G": {"item": "minecraft:glass_pane"}},
                     "filmcam:camera"),
    "film": shapeless("filmcam:film_recipe", ["minecraft:paper", "minecraft:paper", "minecraft:paper", "minecraft:iron_nugget"],
                      "filmcam:film"),
    "darkroom_table": shaped("filmcam:darkroom_table_recipe", ["RB", "##", "##"],
                             {"R": {"item": "minecraft:red_stained_glass_pane"}, "B": {"item": "minecraft:glass_bottle"},
                              "#": {"tag": "minecraft:planks"}},
                             "filmcam:darkroom_table",
                             unlock=[{"item": "minecraft:red_stained_glass_pane"}, {"item": "minecraft:glass_bottle"}]),
    "photo_frame": shaped("filmcam:photo_frame_recipe", ["SSS", "SPS", "SSS"],
                          {"S": {"item": "minecraft:stick"}, "P": {"item": "minecraft:paper"}}, "filmcam:photo_frame"),
    "night_developer": shapeless("filmcam:night_developer_recipe",
                                 ["minecraft:glass_bottle", "minecraft:glow_ink_sac", "minecraft:golden_carrot"],
                                 "filmcam:night_developer", 3),
    "ir_developer": shapeless("filmcam:ir_developer_recipe",
                              ["minecraft:glass_bottle", "minecraft:blaze_powder", "minecraft:redstone"],
                              "filmcam:ir_developer", 3),
    "ir_developer_coal": shapeless("filmcam:ir_developer_coal_recipe",
                                   ["minecraft:glass_bottle", "minecraft:redstone", "minecraft:coal"],
                                   "filmcam:ir_developer", 3),
}

PRESET = {
    "format_version": "1.19.50",
    "minecraft:camera_preset": {
        "identifier": "filmcam:telephoto",
        "inherit_from": "minecraft:free",
        "player_effects": True,
        "listener": "player",
    },
}

PARTICLE = {  # the stage-0 heat particle (verified on retail, F6)
    "format_version": "1.10.0",
    "particle_effect": {
        "description": {"identifier": "filmcam:heat",
                        "basic_render_parameters": {"material": "particles_add", "texture": "textures/particle/filmcam/heat"}},
        "components": {
            "minecraft:emitter_rate_instant": {"num_particles": 1},
            "minecraft:emitter_lifetime_once": {"active_time": 0},
            "minecraft:emitter_shape_point": {},
            "minecraft:particle_lifetime_expression": {"max_lifetime": 0.3},
            "minecraft:particle_appearance_billboard": {
                "size": ["variable.size ?? 0.35", "variable.size ?? 0.35"], "facing_camera_mode": "rotate_xyz",
                "uv": {"texture_width": 16, "texture_height": 16, "uv": [0, 0], "uv_size": [16, 16]}},
            "minecraft:particle_appearance_tinting": {"color": ["variable.color.r", "variable.color.g", "variable.color.b", 1.0]},
        },
    },
}

FRAME_GEO = {  # a 14x14x1 px plate against the south edge of the cell, its picture face looking north (rotation 0)
    "format_version": "1.12.0",
    "minecraft:geometry": [{
        "description": {"identifier": "geometry.filmcam.photo_frame", "texture_width": 16, "texture_height": 16,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": [{
            "name": "frame", "pivot": [0, 0, 0],
            "cubes": [
                {"origin": [-7, 1, 7], "size": [14, 14, 1], "uv": {
                    "north": {"uv": [1, 1], "uv_size": [14, 14], "material_instance": "picture"},
                    "south": {"uv": [1, 1], "uv_size": [14, 14]},
                    "east": {"uv": [0, 1], "uv_size": [1, 14]}, "west": {"uv": [0, 1], "uv_size": [1, 14]},
                    "up": {"uv": [1, 0], "uv_size": [14, 1]}, "down": {"uv": [1, 15], "uv_size": [14, 1]}}},
            ],
        }],
    }],
}

PIC_COLORS = {"empty": (200, 190, 170), "bw": (120, 120, 120), "color": (90, 150, 210), "night": (60, 170, 80), "ir": (220, 110, 40)}


def main():
    for d in (BP, RP):
        if d.exists():
            shutil.rmtree(d)
    # ── BP ──
    for ident, name, cat, stack, interact, icon in ITEMS:
        write(BP / "items" / f"{ident.split(':')[1]}.json", item(ident, name, cat, stack=stack, interact=interact, icon=icon))
    write(BP / "items" / "darkroom_table.json",
          item("filmcam:darkroom_table", "DarkroomTable", "items", stack=64, icon="filmcam_darkroom_table", placer="filmcam:darkroom_table"))
    write(BP / "items" / "photo_frame.json",
          item("filmcam:photo_frame", "PhotoFrame", "items", stack=16, icon="filmcam_photo_frame", placer="filmcam:photo_frame"))
    write(BP / "blocks" / "darkroom_table.json", darkroom_block())
    write(BP / "blocks" / "photo_frame.json", frame_block())
    for k, r in RECIPES.items():
        write(BP / "recipes" / f"{k}.json", r)
    write(BP / "cameras" / "presets" / "filmcam_tele.json", PRESET)

    # ── RP (placeholder art, namespaced folders only) ──
    item_tex = {}
    for _, _, _, _, _, icon in ITEMS + [(None, None, None, None, None, "filmcam_darkroom_table"),
                                        (None, None, None, None, None, "filmcam_photo_frame")]:
        name = icon.replace("filmcam_", "")
        item_tex[icon] = {"textures": f"textures/items/filmcam/{name}"}
        h = sum(map(ord, name))
        png(RP / "textures" / "items" / "filmcam" / f"{name}.png", 16, 16,
            lambda x, y, h=h: (h * 37 % 256, h * 91 % 256, h * 53 % 256, 255 if 2 <= x < 14 and 2 <= y < 14 else 0))
    write(RP / "textures" / "item_texture.json",
          {"resource_pack_name": "filmcam", "texture_name": "atlas.items", "texture_data": item_tex})
    terrain = {}
    for key, col in (("dt_top", (60, 40, 35)), ("dt_side", (122, 42, 42)), ("dt_bottom", (90, 70, 50)), ("pf_border", (139, 106, 62))):
        terrain[f"filmcam_{key}"] = {"textures": f"textures/blocks/filmcam/{key}"}
        png(RP / "textures" / "blocks" / "filmcam" / f"{key}.png", 16, 16, flat(col))
    for pic, col in PIC_COLORS.items():
        terrain[f"filmcam_pf_{pic}"] = {"textures": f"textures/blocks/filmcam/pf_{pic}"}
        png(RP / "textures" / "blocks" / "filmcam" / f"pf_{pic}.png", 16, 16, flat(col))
    write(RP / "textures" / "terrain_texture.json",
          {"resource_pack_name": "filmcam", "texture_name": "atlas.terrain", "padding": 8, "num_mip_levels": 4, "texture_data": terrain})
    png(RP / "textures" / "particle" / "filmcam" / "heat.png", 16, 16,
        lambda x, y: (255, 255, 255, int(255 * max(0.0, 1 - (((x - 7.5) ** 2 + (y - 7.5) ** 2) ** 0.5 / 8)) ** 1.2)))
    write(RP / "particles" / "filmcam_heat.json", PARTICLE)
    write(RP / "models" / "blocks" / "filmcam_photo_frame.geo.json", FRAME_GEO)
    write(RP / "blocks.json", {"format_version": [1, 1, 0],
                               "filmcam:darkroom_table": {"sound": "wood"},
                               "filmcam:photo_frame": {"sound": "wood"}})
    # lang lines appended to the src lang files by build.sh
    en = [f"{k}={v[0]}" for k, v in NAMES.items()] + [f"{k}={v[0]}" for k, v in ACTIONS.items()]
    ru = [f"{k}={v[1]}" for k, v in NAMES.items()] + [f"{k}={v[1]}" for k, v in ACTIONS.items()]
    (RP / "texts").mkdir(parents=True, exist_ok=True)
    (RP / "texts" / "en_US.add").write_text("\n".join(en) + "\n", encoding="utf-8")
    (RP / "texts" / "en_GB.add").write_text("\n".join(en) + "\n", encoding="utf-8")
    (RP / "texts" / "ru_RU.add").write_text("\n".join(ru) + "\n", encoding="utf-8")
    print(f"wrote {BP} and {RP}")


if __name__ == "__main__":
    main()
