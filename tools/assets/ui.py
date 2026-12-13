"""The optional JSON UI layers (spec §2 "Overlay", §9 "Tiers" Fine): modifications of two vanilla screens only.

    ui/hud_screen.json   root_panel gets filmcam_vf: one child per live mode, a horizontal stack [mask | 4:3 window |
                         mask], visible while #hud_title_text_string equals that mode's code (F4: an image bound to the
                         title text shows a full-screen overlay per player; hide it with the title '§r').
                         hud_title_text/title_frame/title_background and .../title get a view binding that hides them
                         while the title is one of the overlay codes or TITLE_CLEAR '§r' (the dark title box behind
                         a codes-only title, stage-0 frame docs/stage0/01; restore step 4 sends '§r' for 1 tick at
                         every lower, so without it the box would flicker each time the camera goes down).
    ui/server_form.json  long_form_scrolling_content gets filmcam_pic in front: an opaque dark image (PIC_BACK, the
                         size of its child) holding filmcam_pic_text, the form body (#form_text) at font_scale_factor
                         0.24, no shadow, white; filmcam_pic is visible while the form title starts with FINE_MARKER
                         ('%.9s': retail R3 showed '%.Ns' counts UTF-8 bytes, '§' = 2; the '%.6s' half is kept and
                         harmless). The body label (vanilla long_form_scrolling_content/label_offset_panel/main_label —
                         nested, there is no top-level main_label) gets the inverse binding, so the fine viewer shows
                         the 80-glyph rows scaled to 192 GUI px and every other form is unchanged. The backing: every
                         F5 glyph has a 1-texel gap after it (F10), so at 0.24 the picture has a 2-screen-px column
                         gap every 12 px; without an opaque image those gaps showed the world through the form's
                         translucent body (retail R3, spikes/render-p2 FINDINGS fix 5) — now they are a uniform dark
                         grid. The image keeps the label's verified geometry (["100%", "default"] inside it).
                         The label centres its lines (text_alignment center): the body is ~201 GUI px wide and a
                         picture row 192, so a left-aligned picture left ~9 GUI px of the dark backing on its right
                         only (the integration walk on retail 1.26.70.3); every row is 80 glyphs of advance 10, so
                         centring moves the whole picture as one block, ~4.5 GUI px of backing on each side.

Every vanilla element is touched only through "modifications" (insert a control, append bindings); every control
of ours is named filmcam_*. The codes and bindings below are the strings of src/behavior_pack/scripts/core/ui_codes.js
(CODE_PREFIX, VF_CODE, FINE_MARKER, TITLE_CLEAR, HUD_TITLE_BINDING, FORM_TITLE_BINDING, equalsExpr, prefixExpr);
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
TITLE_CLEAR = "§r"
HUD_TITLE_BINDING = "#hud_title_text_string"
FORM_TITLE_BINDING = "#title_text"
assert all(c.startswith(CODE_PREFIX) for c in (*VF_CODE.values(), FINE_MARKER))
assert tuple(VF_CODE) == overlay.MODES
# -- core/glyphs.js --------------------------------------------------------------------------------------
FINE_SCALE = 0.24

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


def server_form():
    fine = prefix_expr(FORM_TITLE_BINDING, FINE_MARKER)
    return {
        "namespace": "server_form",
        "long_form_scrolling_content": insert_controls("insert_front", "filmcam_pic@server_form.filmcam_pic"),
        BODY_LABEL: append_bindings({"binding_name": FORM_TITLE_BINDING}, visible_when(not_expr(fine))),
        # the backing: as wide as the body, as tall as its child (the label's verified size), drawn under the label
        "filmcam_pic": {
            "type": "image",
            "texture": PIC_BACK["texture"],
            "keep_ratio": False,
            "size": ["100%", "100%c"],
            "offset": [2, 2],
            "controls": [{"filmcam_pic_text@server_form.filmcam_pic_text": {}}],
            "bindings": [{"binding_name": FORM_TITLE_BINDING}, visible_when(fine)],
        },
        "filmcam_pic_text": {
            "type": "label",
            "text": FORM_TEXT_BINDING,
            "font_scale_factor": FINE_SCALE,
            "shadow": False,
            "size": ["100%", "default"],
            "color": [1, 1, 1],
            "text_alignment": "center",  # every row is equally wide: the picture is centred on the backing
            "layer": 1,  # one above the backing image (a child's layer is relative to its parent)
            "bindings": [{"binding_name": FORM_TEXT_BINDING}],
        },
    }


def pic_back():
    """The fine picture's backing texture: one opaque dark colour."""
    n = PIC_BACK["size"]
    return Img(n, n, PIC_BACK["color"])


def build(rp):
    rp = Path(rp)
    pic_back().png(rp / (PIC_BACK["texture"] + ".png"))
    write_json(rp / FILES[0], hud_screen())
    write_json(rp / FILES[1], server_form())
