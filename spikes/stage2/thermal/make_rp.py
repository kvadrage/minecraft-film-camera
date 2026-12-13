#!/usr/bin/env python3
"""SPIKE v0.2 thermal: the RP overlay — two extra heat particles for the retail look (no Pillow, byte-stable).
   filmcam:heat_b    a flatter, brighter disc (alpha 255 out to r 4.5 of 8, soft to r 7.5) — the "after" marker
   filmcam:heat_ring a ring (r 4–7) with a faint centre — a candidate look for a target seen THROUGH blocks
   fogs filmcam:thermal_fog (dark navy, fixed 6 → 48 blocks) and filmcam:thermal_fog_near (2 → 24): a "cold" world
   behind the warm markers, pushed per player by the probe's `fog` op
Writes rp_overlay/particles/*.json and rp_overlay/textures/particle/filmcam/*.png (copied over src/resource_pack by build.sh).
"""
import json, math, struct, zlib, pathlib
HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "rp_overlay"

def png(path, w, h, rgba):
    raw = b"".join(b"\0" + bytes(rgba[y * w * 4:(y + 1) * w * 4]) for y in range(h))
    def ch(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw, 9)) + ch(b"IEND", b""))

def tex(alpha_of_r):
    px = []
    for y in range(16):
        for x in range(16):
            r = math.hypot(x + 0.5 - 8, y + 0.5 - 8)
            a = max(0, min(255, round(255 * alpha_of_r(r))))
            px += [255, 255, 255, a]
    return px

def disc(r):
    if r <= 4.5: return 1.0
    if r >= 7.5: return 0.0
    return (7.5 - r) / 3.0

def ring(r):
    core = 0.18 if r < 3.5 else 0.0
    if 4.0 <= r <= 6.0: return 1.0
    if 3.0 < r < 4.0: return max(core, r - 3.0)
    if 6.0 < r < 7.5: return (7.5 - r) / 1.5
    return core

def particle(ident, texture):
    return {"format_version": "1.10.0", "particle_effect": {
        "description": {"identifier": ident, "basic_render_parameters": {"material": "particles_add", "texture": texture}},
        "components": {
            "minecraft:emitter_rate_instant": {"num_particles": 1},
            "minecraft:emitter_lifetime_once": {"active_time": 0},
            "minecraft:emitter_shape_point": {},
            "minecraft:particle_lifetime_expression": {"max_lifetime": 0.3},
            "minecraft:particle_appearance_billboard": {
                "size": ["variable.size ?? 0.35", "variable.size ?? 0.35"], "facing_camera_mode": "rotate_xyz",
                "uv": {"texture_width": 16, "texture_height": 16, "uv": [0, 0], "uv_size": [16, 16]}},
            "minecraft:particle_appearance_tinting": {"color": ["variable.color.r", "variable.color.g", "variable.color.b", 1.0]},
        }}}

def fog(ident, color, start, end):
    """A fixed-distance fog for the thermal view (`/fog @s push <id> filmcam_th`): the world fades to a dark colour."""
    layer = {"fog_start": start, "fog_end": end, "fog_color": color, "render_distance_type": "fixed"}
    return {"format_version": "1.16.100", "minecraft:fog_settings": {
        "description": {"identifier": ident},
        "distance": {"air": layer, "weather": layer}}}

for ident, color, start, end in (("filmcam:thermal_fog", "#0B1030", 6, 48), ("filmcam:thermal_fog_near", "#0B1030", 2, 24)):
    path = OUT / f"fogs/{ident.split(':')[1]}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(fog(ident, color, start, end), indent=2) + "\n")

for name, fn in (("heat_b", disc), ("heat_ring", ring)):
    png(OUT / f"textures/particle/filmcam/{name}.png", 16, 16, tex(fn))
    (OUT / f"particles/filmcam_{name}.json").parent.mkdir(parents=True, exist_ok=True)
    (OUT / f"particles/filmcam_{name}.json").write_text(json.dumps(particle(f"filmcam:{name}", f"textures/particle/filmcam/{name}"), indent=2) + "\n")
print("rp_overlay written")
