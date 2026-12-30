#!/usr/bin/env bash
# Take a spike photo and write it as a PNG: spikes/stage0/photo.sh <name> '{"op":"photo","player":"P1",...}' [scale]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../tests/e2e/.build/spike-$1.png"
PARTS=1 "$here/op.sh" "$2" 120 > "$here/../../tests/e2e/.build/spike-$1.jsonl"
python3 -I "$here/hex2png.py" "$here/../../tests/e2e/.build/spike-$1.jsonl" "$out" "${3:-12}"
tail -1 "$here/../../tests/e2e/.build/spike-$1.jsonl"
