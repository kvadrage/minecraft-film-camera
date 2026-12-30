"""The optional JSON UI layers (spec §2 "Overlay", §9 "Tiers" Fine): modifications of two vanilla screens only.

    ui/hud_screen.json   root_panel gets filmcam_vf: one child per live mode, a horizontal stack [mask | 4:3 window |
                         mask], visible while #hud_title_text_string equals that mode's code (F4: an image bound to the
                         title text shows a full-screen overlay per player; hide it with the title '§r').
                         hud_title_text/title_frame/title_background and .../title get a view binding that hides them
                         while the title is one of the overlay codes or TITLE_CLEAR '§r' (the dark title box behind
                         a codes-only title, stage-0 frame docs/stage0/01; restore step 4 sends '§r' for 1 tick at
                         every lower, so without it the box would flicker each time the camera goes down).
    ui/server_form.json  long_form_scrolling_content gets one picture control per picture width in front (v0.2:
                         filmcam_pic_<w> for w = 80, 96, 120, 160 and since v0.3 240 — core/glyphs.js PICTURE_SCALES): an opaque dark
                         image (PIC_BACK, the size of its first child) holding TWO labels of the form body
                         (#form_text) at that width's font_scale_factor (0.24, 0.2, 0.16, 0.12, 0.08: every picture 192 GUI
                         px wide), no shadow, white, centred (text_alignment center: every row is w glyphs of advance
                         10, so centring moves the whole picture as one block). Label A sits in the image; label B in
                         a zero-height holder panel (size [100%, 0], anchored top-left) shifted right by half an
                         advance (5 x scale GUI px), so each label's 1-texel advance gaps (F10) fall on the other
                         label's ink: no dark columns (the stage-2 render spike, retail 1.26.70.3: one label leaves a
                         dark column after every pixel at 0.24 and 0.16; the holder must have zero height, an image
                         sized "100%c" adds up its children's heights). filmcam_pic_<w> is visible while the form
                         title starts with that width's marker (core/ui_codes.js PICTURE_MARKERS = FINE_MARKER + one
                         code, '%.12s': retail R3 showed '%.Ns' counts UTF-8 bytes, '§' = 2; the character half is
                         kept and harmless; the render spike showed 16 such 12-byte markers on retail). The body label
                         (vanilla long_form_scrolling_content/label_offset_panel/main_label — nested, there is no
                         top-level main_label) is hidden while the title starts with FINE_MARKER (v0.1's expression,
                         retail R3), the prefix of every picture marker, so every other form is unchanged. The backing keeps the world from showing through the form's
                         translucent body under the picture (retail R3, spikes/render-p2 FINDINGS fix 5).

Every vanilla element is touched only through "modifications" (insert a control, append bindings); every control
of ours is named filmcam_*. The codes and bindings below are the strings of src/behavior_pack/scripts/core/ui_codes.js
(CODE_PREFIX, VF_CODE, FINE_MARKER, PICTURE_MARKERS, TITLE_CLEAR, HUD_TITLE_BINDING, FORM_TITLE_BINDING, equalsExpr,
prefixExpr);
tests/unit/rp_ui.test.mjs compares them. Vanilla paths are those of Mojang/bedrock-samples v1.26.70.3 (a nested element
is addressed "parent/child/…", as the hud title elements are). Unverified on retail: the 4:3 stack with "fill" masks
and the title-box hide (probe R1), the scaled picture label and the '%.Ns' prefix count (probe R3; both passed on retail
1.26.70.3, 2026-12-13 — the backing image behind the label is newer and not seen on retail yet). The stage-0 spike
that rendered had full-screen images bound the same way. Also for R1/R3: neither vanilla main_label nor
hud_title_text/title_frame/title_background/title has a "bindings" array in 1.26.70.3, and our modifications
insert_back into "bindings" — the probes must show that a modification creates a missing array; if not, set
"bindings" directly on those path keys (nothing vanilla is lost) and allow that in the modifications-only test.
R3 also has to show that the hidden main_label leaves no blank space in its "100%c" label_offset_panel (else the fine
viewer's buttons sit below an empty block the height of the full-size glyph rows).
"""
from pathlib import Path

import overlay
from png import Img, write_json

# -- core/ui_codes.js ------------------------------------------------------------------------------------
CODE_PREFIX = "§f§c"
VF_CODE = {"plain": "§f§c§1", "night": "§f§c§2", "thermal": "§f§c§3"}
FINE_MARKER = "§f§c§p"
PICTURE_MARKERS = {80: FINE_MARKER + "§0", 96: FINE_MARKER + "§1", 120: FINE_MARKER + "§2", 160: FINE_MARKER + "§3",
                   240: FINE_MARKER + "§4"}
TITLE_CLEAR = "§r"
HUD_TITLE_BINDING = "#hud_title_text_string"
FORM_TITLE_BINDING = "#title_text"
assert all(c.startswith(CODE_PREFIX) for c in (*VF_CODE.values(), *PICTURE_MARKERS.values()))
assert tuple(VF_CODE) == overlay.MODES
# -- core/glyphs.js --------------------------------------------------------------------------------------
PICTURE_SCALES = {80: 0.24, 96: 0.2, 120: 0.16, 160: 0.12, 240: 0.08}
FINE_ADVANCE = 10
assert sorted(PICTURE_SCALES) == sorted(PICTURE_MARKERS)
assert all(round(w * FINE_ADVANCE * k, 6) == 192 for w, k in PICTURE_SCALES.items())

FORM_TEXT_BINDING = "#form_text"
# the fine picture's backing: opaque, dark, uniform (stretched to the label's size: keep_ratio false)
PIC_BACK = {"texture": "textures/ui/filmcam/pic_back", "size": 16, "color": (20, 20, 20, 255)}
# the vanilla form body label (bedrock-samples v1.26.70.3 ui/server_form.json): nested, not a top-level element
BODY_LABEL = "long_form_scrolling_content/label_offset_panel/main_label"
PREFIX = "filmcam_"
FILES = ("ui/hud_screen.json", "ui/server_form.json")


def equals_expr(binding, code):
    """ui_codes.equalsExpr: (#binding = 'code')."""
    return f"({binding} = '{code}')"


def prefix_expr(binding, code):
    """ui_codes.prefixExpr: (('%.Ns' * #binding) = 'code'). Retail R3 (1.26.70.3): '%.Ns' keeps the first N UTF-8
    BYTES ('§' = 2), so the byte slice ('%.9s' for '§f§c§p') is the one that matches; a code with multi-byte characters
    still gets both slices joined by 'or' (the character slice never matches there and does no harm)."""
    def one(n):
        return f"(('%.{n}s' * {binding}) = '{code}')"
    chars, nbytes = len(code), len(code.encode("utf-8"))
    return one(chars) if chars == nbytes else f"({one(chars)} or {one(nbytes)})"


def not_expr(expr):
    return f"(not {expr})"


def visible_when(expr):
    return {"binding_type": "view", "source_property_name": expr, "target_property_name": "#visible"}


def insert_controls(operation, *refs):
    return {"modifications": [{"array_name": "controls", "operation": operation, "value": [{ref: {}} for ref in refs]}]}


def append_bindings(*bindings):
    return {"modifications": [{"array_name": "bindings", "operation": "insert_back", "value": list(bindings)}]}


def any_title_of_ours_expr():
    """(#hud_title_text_string = '§f§c§1') or … for every overlay code, then TITLE_CLEAR: true while one of our
    titles is shown. Exact equalities instead of the spec's "starts with CODE_PREFIX" ('%.4s'): the HUD title of ours
    is always one of these codes, and an equality does not depend on how the client counts '§' in '%.Ns' (probe R3).
    TITLE_CLEAR '§r' renders nothing either, but would show the empty dark box for its 1-tick stay."""
    codes = [VF_CODE[m] for m in overlay.MODES] + [TITLE_CLEAR]
    return "(" + " or ".join(equals_expr(HUD_TITLE_BINDING, c) for c in codes) + ")"


def hud_screen():
    not_ours = not_expr(any_title_of_ours_expr())
    hud = {
        "namespace": "hud",
        "root_panel": insert_controls("insert_back", "filmcam_vf@hud.filmcam_vf"),
        "hud_title_text/title_frame/title_background": append_bindings({"binding_name": HUD_TITLE_BINDING}, visible_when(not_ours)),
        "hud_title_text/title_frame/title": append_bindings({"binding_name": HUD_TITLE_BINDING}, visible_when(not_ours)),
        "filmcam_vf": {
            "type": "panel",
            "size": ["100%", "100%"],
            "layer": 1,
            "controls": [{f"filmcam_vf_{mode}@hud.filmcam_vf_{mode}": {}} for mode in overlay.MODES],
        },
        "filmcam_vf_mask": {
            "type": "image",
            "texture": overlay.TEXTURES["mask"],
            "size": ["fill", "100%"],
            "keep_ratio": False,
        },
    }
    for mode in overlay.MODES:
        hud[f"filmcam_vf_{mode}"] = {
            "type": "stack_panel",
            "orientation": "horizontal",
            "size": ["100%", "100%"],
            "controls": [
                {"filmcam_vf_mask_left@hud.filmcam_vf_mask": {}},
                {"filmcam_vf_window": {
                    "type": "image",
                    "texture": overlay.TEXTURES[mode],
                    "size": list(overlay.WINDOW_SIZE),
                    "keep_ratio": False,
                }},
                {"filmcam_vf_mask_right@hud.filmcam_vf_mask": {}},
            ],
            "bindings": [{"binding_name": HUD_TITLE_BINDING}, visible_when(equals_expr(HUD_TITLE_BINDING, VF_CODE[mode]))],
        }
    return hud


def picture_label(scale, offset=None):
    """One picture label: the form body at `scale`, white, no shadow, centred; B gets the half-advance offset."""
    lab = {
        "type": "label",
        "text": FORM_TEXT_BINDING,
        "font_scale_factor": scale,
        "shadow": False,
        "size": ["100%", "default"],
        "color": [1, 1, 1],
        "text_alignment": "center",  # every row is equally wide: the picture is centred on the backing
        "layer": 1,  # one above the backing image (a child's layer is relative to its parent)
        "bindings": [{"binding_name": FORM_TEXT_BINDING}],
    }
    if offset is not None:
        lab.update({"offset": [offset, 0], "anchor_from": "top_left", "anchor_to": "top_left"})
    return lab


def server_form():
    widths = sorted(PICTURE_SCALES)
    shown = {w: prefix_expr(FORM_TITLE_BINDING, PICTURE_MARKERS[w]) for w in widths}
    # every picture marker starts with FINE_MARKER: the body hides with v0.1's expression (seen on retail, R3)
    any_picture = prefix_expr(FORM_TITLE_BINDING, FINE_MARKER)
    ui = {
        "namespace": "server_form",
        "long_form_scrolling_content": insert_controls("insert_front", *(f"filmcam_pic_{w}@server_form.filmcam_pic_{w}" for w in widths)),
        BODY_LABEL: append_bindings({"binding_name": FORM_TITLE_BINDING}, visible_when(not_expr(any_picture))),
    }
    for w in widths:
        scale = PICTURE_SCALES[w]
        name = f"filmcam_pic_{w}"
        # the backing: as wide as the body, as tall as label A (the holder has zero height), drawn under the labels
        ui[name] = {
            "type": "image",
            "texture": PIC_BACK["texture"],
            "keep_ratio": False,
            "size": ["100%", "100%c"],
            "offset": [2, 2],
            "controls": [{f"{name}_a@server_form.{name}_a": {}}, {f"{name}_hold@server_form.{name}_hold": {}}],
            "bindings": [{"binding_name": FORM_TITLE_BINDING}, visible_when(shown[w])],
        }
        ui[f"{name}_a"] = picture_label(scale)
        ui[f"{name}_hold"] = {
            "type": "panel",
            "size": ["100%", 0],
            "layer": 2,
            "anchor_from": "top_left",
            "anchor_to": "top_left",
            "controls": [{f"{name}_b@server_form.{name}_b": {}}],
        }
        ui[f"{name}_b"] = picture_label(scale, round(FINE_ADVANCE * scale / 2, 4))
    return ui


def pic_back():
    """The fine picture's backing texture: one opaque dark colour."""
    n = PIC_BACK["size"]
    return Img(n, n, PIC_BACK["color"])


def build(rp):
    rp = Path(rp)
    pic_back().png(rp / (PIC_BACK["texture"] + ".png"))
    write_json(rp / FILES[0], hud_screen())
    write_json(rp / FILES[1], server_form())
