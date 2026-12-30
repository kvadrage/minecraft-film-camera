#!/usr/bin/env python3
"""Build the TEST variant of the behavior pack into tests/e2e/.build/filmcam_bp.

The test variant is the real pack (src/behavior_pack) plus:
  * every tests/e2e/scripts/*.js (e2e_entry.js, the harness, the fixtures, one test file per area)
  * a manifest whose script entry is e2e_entry.js and that also depends on
    @minecraft/server-gametest (needed for simulated players).
With E2E_ENDURANCE set (run.sh --endurance) the entry also loads e2e_endurance.js, which gets that value as its OPTIONS
and @minecraft/debug-utilities (the script engine's own memory figures).

Simulated players only show up as real Player objects in packs that themselves bind
@minecraft/server-gametest, so the tests must live inside the same pack as the addon.
Never ship this build.
"""
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = ROOT / "src" / "behavior_pack"
OUT = HERE / os.environ.get("E2E_BUILD", ".build") / "filmcam_bp"   # run.sh sets E2E_BUILD per slot

server_version = sys.argv[1] if len(sys.argv) > 1 else None

# Overwrite files in place (the directory is bind-mounted into the running server, and
# BDS's /reload cannot find modules whose files were deleted and re-created).
OUT.mkdir(parents=True, exist_ok=True)
wanted = set()


def put(src: Path, dst: Path):
    dst.parent.mkdir(parents=True, exist_ok=True)
    data = src.read_bytes()
    if not dst.exists() or dst.read_bytes() != data:
        with open(dst, "wb") as fh:  # rewrite the existing inode
            fh.write(data)
    wanted.add(dst.resolve())


for src in SRC.rglob("*"):
    if src.is_file() and src.name != ".DS_Store":
        put(src, OUT / src.relative_to(SRC))
for js in (HERE / "scripts").glob("*.js"):
    put(js, OUT / "scripts" / js.name)

manifest = json.loads((SRC / "manifest.json").read_text())
manifest["header"]["name"] = manifest["header"]["name"] + " (E2E TEST BUILD)"
for module in manifest["modules"]:
    if module["type"] == "script":
        module["entry"] = "scripts/e2e_entry.js"
deps = manifest["dependencies"] = [d for d in manifest["dependencies"] if "uuid" not in d]  # RP not needed headless
if server_version:
    for d in deps:
        if d.get("module_name") == "@minecraft/server":
            d["version"] = server_version
deps.append({"module_name": "@minecraft/server-gametest", "version": "1.0.0-beta"})
endurance = os.environ.get("E2E_ENDURANCE")
if endurance:
    deps.append({"module_name": "@minecraft/debug-utilities", "version": "1.0.0-beta"})
    with open(OUT / "scripts" / "e2e_entry.js", "a") as fh:
        fh.write('import "./e2e_endurance.js";\n')
    options = OUT / "scripts" / "e2e_endurance_options.js"
    options.write_text(f"export const OPTIONS = {json.dumps(endurance)};\n")
    wanted.add(options.resolve())
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=4))
wanted.add((OUT / "manifest.json").resolve())
for f in sorted(OUT.rglob("*"), reverse=True):  # drop files that no longer exist in src
    if f.is_file() and f.resolve() not in wanted:
        f.unlink()
    elif f.is_dir() and not any(f.iterdir()):
        f.rmdir()

print(f"built {OUT} (uuid {manifest['header']['uuid']} v{manifest['header']['version']})")
