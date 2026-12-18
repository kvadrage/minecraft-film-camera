#!/usr/bin/env bash
# Build dist/FilmCamera-v<version>.mcaddon from src/behavior_pack + src/resource_pack.
# Double-click the result (or open it with Minecraft) to import the addon.
#
#   tools/build-mcaddon.sh           # refuses to build if the versions disagree (a pack description
#                                    # that does not name the version too), or if src/ changed since
#                                    # the tag of this version was released
#   tools/build-mcaddon.sh --force   # build anyway (local experiments only — never ship that; the
#                                    # version check still runs)
#
# A changed build needs a higher version: devices keep a pack by uuid + version (the same version is
# refused on import as a duplicate), and a higher one is added beside the old one, not over it — a
# world keeps the version it names until it is switched by hand (CLAUDE.md F90–F92).
# tools/bump-version.mjs <x.y.z> puts a new version into every place at once.
set -euo pipefail
cd "$(dirname "$0")/.."
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1
# The guard below needs the git tags: outside a git repository it would pass silently.
if ! git rev-parse --git-dir >/dev/null 2>&1 && [[ $FORCE != 1 ]]; then
  echo "error: not a git repository — the version guard needs the tags (git init + commit; --force = local experiment)" >&2
  exit 1
fi

# Every place that carries the version must agree.
python3 -I - <<'EOF'
import json, re, sys
bp = json.load(open("src/behavior_pack/manifest.json"))
rp = json.load(open("src/resource_pack/manifest.json"))
v = bp["header"]["version"]
s = ".".join(map(str, v))
bad = []
for m in bp["modules"]:
    if m["version"] != v: bad.append(f'BP module {m["type"]}: {m["version"]}')
if rp["header"]["version"] != v: bad.append(f'RP header: {rp["header"]["version"]}')
for m in rp["modules"]:
    if m["version"] != v: bad.append(f'RP module {m["type"]}: {m["version"]}')
for d in bp.get("dependencies", []):
    if d.get("uuid") == rp["header"]["uuid"] and d["version"] != v: bad.append(f'BP -> RP dependency: {d["version"]}')
js = re.search(r'export const VERSION = "([^"]+)"', open("src/behavior_pack/scripts/main.js").read())
if not js or js.group(1) != s: bad.append(f'main.js VERSION: {js and js.group(1)}')
pkg = json.load(open("package.json"))["version"]
if pkg != s: bad.append(f'package.json: {pkg}')
try:
    lock = json.load(open("package-lock.json"))
    for where, got in (("package-lock.json", lock.get("version")), ('package-lock.json packages[""]', lock.get("packages", {}).get("", {}).get("version"))):
        if got != s: bad.append(f'{where}: {got}')
except FileNotFoundError:
    bad.append("package-lock.json: missing")
# Both packs' descriptions name the version: after an import a world's pack list can show the world's old pack and the
# new one as two identical entries (name, icon — no version anywhere); the description in their drop-downs is expected
# to tell them apart (not yet seen on a client: 0.1.2 and 0.2.0 had the same description).
named = re.compile(r"(?<![\d.])" + re.escape(s) + r"(?!\.?\d)")
for name, man in (("BP", bp), ("RP", rp)):
    desc = man["header"].get("description")
    if not isinstance(desc, str) or not named.search(desc): bad.append(f"{name} description does not name {s}: {desc!r}")
if bad:
    sys.exit("error: version mismatch (BP header is %s):\n  " % s + "\n  ".join(bad))
EOF

# Release hygiene: pack icons (the same picture in BP and RP, no watermark), no scaffold placeholders left.
for p in behavior_pack resource_pack; do
  if [[ ! -s "src/$p/pack_icon.png" && $FORCE != 1 ]]; then
    echo "error: src/$p/pack_icon.png is missing (the same picture in BP and RP; --force = local experiment)" >&2
    exit 1
  fi
done
if [[ -s src/behavior_pack/pack_icon.png && -s src/resource_pack/pack_icon.png ]] && ! cmp -s src/behavior_pack/pack_icon.png src/resource_pack/pack_icon.png; then
  echo "warning: the BP and RP pack_icon.png differ" >&2
fi
if grep -Eq '"you"|github\.com/you/repo|you@example\.com' src/behavior_pack/manifest.json src/resource_pack/manifest.json README.md 2>/dev/null && [[ $FORCE != 1 ]]; then
  echo "error: scaffold placeholders left (manifest metadata authors/url, README contact) — fill them in" >&2
  exit 1
fi

VERSION=$(python3 -c 'import json;print(".".join(map(str,json.load(open("src/behavior_pack/manifest.json"))["header"]["version"])))')
OUT="dist/FilmCamera-v$VERSION.mcaddon"

# A version is handed out once any tag names it — the release v0.5.1 or a pre-release like v0.5.1-beta. Devices keep
# a pack of the same version (imported or sent by a server), so changed sources need a new version.
for TAG in $(git tag -l "v$VERSION" "v$VERSION-*" 2>/dev/null); do
  if ! git diff --quiet "$TAG" -- src/ || [[ -n "$(git ls-files --others --exclude-standard -- src/)" ]]; then
    if [[ $FORCE != 1 ]]; then
      echo "error: src/ differs from tag $TAG, but the version is still $VERSION." >&2
      echo "       Bump the version: node tools/bump-version.mjs <x.y.z> (every place at once) — devices ignore a" >&2
      echo "       re-import of the same version. Use --force only for a local experiment." >&2
      exit 1
    fi
    echo "warning: --force: building $VERSION from sources that differ from tag $TAG" >&2
  fi
done

mkdir -p dist
rm -f "$OUT"
TMP=$(mktemp -d)
cp -R src/behavior_pack "$TMP/FilmCamera_BP"
cp -R src/resource_pack "$TMP/FilmCamera_RP"
find "$TMP" -name '.DS_Store' -delete
chmod -R u=rwX,go=rX "$TMP" # readable by everyone (BDS on Linux often runs as another user)
(cd "$TMP" && zip -qr -X "$OLDPWD/$OUT" FilmCamera_BP FilmCamera_RP)
rm -rf "$TMP"
echo "$OUT"
