"""The thermal marker particle "filmcam:heat" (spec §5 "Thermal markers"; F6; core/thermal.js PARTICLE_ID).

    particles/filmcam_heat.json          format 1.10.0, material particles_add (additive), no lighting component;
                                         tint from variable.color (MolangVariableMap.setColorRGB), billboard size
                                         from variable.size (setFloat; core/thermal.js sets it: v0.2 = the marker's
                                         angle x its own distance)
    textures/particle/filmcam/heat.png   a 16x16 white DISC (v0.2): alpha 1 out to r 4.5 of 8 texels, then linear down
                                         to 0 at r 7.5 (the tint colours it)

The particle JSON is the stage-0 spike's, which rendered on retail 1.26.70.3 (docs/stage0/03-thermal.jpg): one particle
per spawn, 0.3 s life, so the 3-tick emission (0.15 s) keeps a mob glowing without stacking up. The texture is the
stage-2 thermal spike's "heat_b" (spikes/stage2/thermal/make_rp.py disc(), seen on retail 1.26.70.3): flatter and
brighter than v0.1's soft dot (alpha (1 - d)^1.2), so a marker fills the angle core/thermal.js gives it — the spike
measured the projected markers' sizes with this disc; with the soft dot far blobs read smaller.
"""
from pathlib import Path

from png import Img, write_json

IDENTIFIER = "filmcam:heat"
TEXTURE = "textures/particle/filmcam/heat"
JSON_FILE = "particles/filmcam_heat.json"
FORMAT_VERSION = "1.10.0"


DISC_FULL = 4.5  # texels from the centre (8, 8): alpha 1 up to here
DISC_EDGE = 7.5  # ... linear down to 0 here (the texture's corners and its outermost half texel stay clear)


def disc_alpha(r):
    """The disc's alpha (0..1) at r texels from the centre."""
    if r <= DISC_FULL:
        return 1.0
    if r >= DISC_EDGE:
        return 0.0
    return (DISC_EDGE - r) / (DISC_EDGE - DISC_FULL)


def heat_texture():
    im = Img(16, 16)
    for y in range(16):
        for x in range(16):
            r = ((x + 0.5 - 8) ** 2 + (y + 0.5 - 8) ** 2) ** 0.5
            a = disc_alpha(r)
            if a > 0:
                im.put(x, y, (255, 255, 255, round(255 * a)))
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
