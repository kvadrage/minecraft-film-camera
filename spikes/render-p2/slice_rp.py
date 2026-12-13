#!/usr/bin/env python3
"""slice_rp.py <src_rp> <out_rp> — the '%.Ns' counting probe (R3): a copy of the resource pack whose
ui/server_form.json gets five more labels at the front of the form body, each visible when one slice of the form
title equals a probe code the add-on never sends ('§f§c§q', '§f§c'):
  S3  ('%.3s' * #title_text) = '§f§c§q'  — '§x' pairs counted as one unit
  S6  ('%.6s' * #title_text) = '§f§c§q'  — characters (code points)
  S9  ('%.9s' * #title_text) = '§f§c§q'  — UTF-8 bytes
  P4  ('%.4s' * #title_text) = '§f§c'    — characters
  P6  ('%.6s' * #title_text) = '§f§c'    — UTF-8 bytes
A form titled '§f§c§qSlice test' then shows which slices matched. Everything else is the source pack unchanged."""
import json, shutil, sys
src, out = sys.argv[1], sys.argv[2]
shutil.rmtree(out, ignore_errors=True)
shutil.copytree(src, out)
path = f"{out}/ui/server_form.json"
ui = json.load(open(path, encoding="utf-8"))
probes = [("s3", 3, "§f§c§q"), ("s6", 6, "§f§c§q"), ("s9", 9, "§f§c§q"), ("p4", 4, "§f§c"), ("p6", 6, "§f§c")]
ui["long_form_scrolling_content"]["modifications"].append({
    "array_name": "controls", "operation": "insert_front",
    "value": [{f"filmcam_probe_{k}@server_form.filmcam_probe_{k}": {}} for k, _, _ in probes],
})
for k, n, code in probes:
    ui[f"filmcam_probe_{k}"] = {
        "type": "label", "text": f"PROBE {k.upper()} MATCHED",
        "color": [1, 0.85, 0.2], "size": ["100%", "default"],
        "bindings": [{"binding_name": "#title_text"}, {
            "binding_type": "view",
            "source_property_name": f"(('%.{n}s' * #title_text) = '{code}')",
            "target_property_name": "#visible",
        }],
    }
json.dump(ui, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print("slice probe RP:", out)
