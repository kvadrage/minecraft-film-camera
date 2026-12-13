"""The thermal marker particle "filmcam:heat" (spec §5 "Thermal markers"; F6; core/thermal.js PARTICLE_ID).

    particles/filmcam_heat.json          format 1.10.0, material particles_add (additive), no lighting component;
                                         tint from variable.color (MolangVariableMap.setColorRGB), billboard size
                                         from variable.size (setFloat; core/thermal.js clamps it to 0.15..0.6)
    textures/particle/filmcam/heat.png   a 16x16 white dot with a soft radial alpha (the tint colours it)

Exactly the stage-0 spike's particle that rendered on retail 1.26.70.3 (docs/stage0/03-thermal.jpg): one particle per
spawn, 0.3 s life, so the 3-tick emission (0.15 s) keeps a mob glowing without stacking up.
"""
from pathlib import Path

from png import Img, write_json

IDENTIFIER = "filmcam:heat"
TEXTURE = "textures/particle/filmcam/heat"
JSON_FILE = "particles/filmcam_heat.json"
FORMAT_VERSION = "1.10.0"


def heat_texture():
    im = Img(16, 16)
    for y in range(16):
        for x in range(16):
            d = ((x - 7.5) ** 2 + (y - 7.5) ** 2) ** 0.5 / 8
            if d < 1:
                im.put(x, y, (255, 255, 255, int(255 * (1 - d) ** 1.2)))
    return im


def particle_json():
    return {
        "format_version": FORMAT_VERSION,
        "particle_effect": {
            "description": {
                "identifier": IDENTIFIER,
                "basic_render_parameters": {"material": "particles_add", "texture": TEXTURE},
            },
            "components": {
                "minecraft:emitter_rate_instant": {"num_particles": 1},
                "minecraft:emitter_lifetime_once": {"active_time": 0},
                "minecraft:emitter_shape_point": {},
                "minecraft:particle_lifetime_expression": {"max_lifetime": 0.3},
                "minecraft:particle_appearance_billboard": {
                    "size": ["variable.size ?? 0.35", "variable.size ?? 0.35"],
                    "facing_camera_mode": "rotate_xyz",
                    "uv": {"texture_width": 16, "texture_height": 16, "uv": [0, 0], "uv_size": [16, 16]},
                },
                "minecraft:particle_appearance_tinting": {
                    "color": ["variable.color.r", "variable.color.g", "variable.color.b", 1.0],
                },
            },
        },
    }


def build(rp):
    rp = Path(rp)
    heat_texture().png(rp / (TEXTURE + ".png"))
    write_json(rp / JSON_FILE, particle_json())
