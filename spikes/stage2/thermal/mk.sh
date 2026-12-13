#!/usr/bin/env bash
# mk.sh OUT.jpg WIDTH NAME[@x,y,w,h] … — montage for the owner: each full-res capture NAME.png of the client-emu captures
# dir (private), optionally cropped (full-res x,y,w,h), resized to WIDTH, stacked with a white gap (scratchpad
# montage.py, no Pillow), saved as JPEG q82.
set -euo pipefail
S=/private/tmp/claude-501/s/527577041868/scratchpad
CAP="$(cat /Users/alex/Dev/minecraft-film-camera/tools/client-emu/.local-path)/captures/filmcam"
T="$(mktemp -d "$S/v02/thermal/.mt-XXXX")"
out="$1"; W="$2"; shift 2; parts=(); n=0
for spec in "$@"; do
  n=$((n+1)); name="${spec%%@*}"; cur="$CAP/$name.png"
  if [[ "$spec" == *"@"* ]]; then IFS=, read -r x y w h <<< "${spec#*@}"; sips -c "$h" "$w" --cropOffset "$y" "$x" "$cur" --out "$T/p$n-c.png" >/dev/null; cur="$T/p$n-c.png"; fi
  sips --resampleWidth "$W" "$cur" --out "$T/p$n-r.png" >/dev/null; parts+=("$T/p$n-r.png")
done
python3 "$S/montage.py" "$T/out.png" "${parts[@]}"
sips -s format jpeg -s formatOptions 82 "$T/out.png" --out "$out" >/dev/null
rm -rf "$T"
echo "$out $(sips -g pixelWidth -g pixelHeight "$out" | tail -2 | awk '{print $2}' | tr '\n' 'x')"
