#!/usr/bin/env bash
# S1 + S6 (+ a short S5 light check) on one BDS build: BDS_VERSION=1.26.70.3 spikes/stage1/battery.sh
# Starts the server (run.sh), runs the ops, writes spikes/stage1/logs/battery-<version>.txt.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
out="$here/logs/battery-$BDS_VERSION.txt"
"$here/run.sh" > "$out.boot" 2>&1 || { cat "$out.boot"; exit 1; }
{
echo "# battery on BDS $BDS_VERSION $(date -u +%FT%TZ)"
grep -A50 "content log" "$out.boot" | grep -v "TRANSPORT\|NetherNet\|nethernet\|connection type\|how_to\|ERROR\] *$\|=====" 
op() { echo "## $1"; "$here/op.sh" "$1" "${2:-120}" 2>/dev/null; }
op '{"op":"sim","name":"S1A","x":40,"z":8}'
op '{"op":"s1_types"}'
for id in camera film exposed_film snapshot_bw snapshot_color snapshot_night snapshot_ir night_developer ir_developer darkroom_table photo_frame; do
  "$here/cmd.sh" "give S1A filmcam:$id" 1 | grep -E "Gave|rror|No targets|Unknown" | sed 's/^.*\] /## give: /'
done
for r in camera film darkroom_table photo_frame night_developer ir_developer ir_developer_coal; do
  "$here/cmd.sh" "recipe give S1A filmcam:${r}_recipe" 1 | grep -E "recipe|rror" | sed 's/^.*\] /## recipe: /'
done
"$here/cmd.sh" "recipe give S1A filmcam:nope_recipe" 1 | grep -E "recipe|rror" | sed 's/^.*\] /## recipe(control): /'
op '{"op":"s1_preset","player":"S1A"}'
op '{"op":"s1_frameperm"}'
op '{"op":"s1_blocks"}'
op '{"op":"s6_scene"}'
sleep 2
op '{"op":"s6_passable"}'
op '{"op":"s6_water"}'
op '{"op":"s6_filter"}'
op '{"op":"s6_maxdist"}'
op '{"op":"s6_unloaded"}'
sleep 4
op '{"op":"s6_water2"}'
op '{"op":"s6_stage"}'
op '{"op":"sim","name":"S6A","x":2,"z":10,"yaw":-90,"pitch":5}'
sleep 2
op '{"op":"s6_cost","player":"S6A"}'
op '{"op":"s6_idle","ticks":100}'
for a in '"driver":"interval","budget":5' '"driver":"interval","budget":2.5' '"driver":"plain","every":16' '"driver":"busy","budget":5'; do
  FROM=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
  "$here/op.sh" "{\"op\":\"s6_driver\",\"player\":\"S6A\",$a}" 2>/dev/null >/dev/null
  echo "## driver $a"; FROM=$FROM "$here/waitlog.sh" 's6_driver_done' 300 | sed 's/.*FILMCAM_S1 //'
done
FROM=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"$here/op.sh" '{"op":"s6_capture","player":"S6A","budget":5}' 2>/dev/null >/dev/null
echo "## capture (busy-wait, spec §6) 5 ms"; FROM=$FROM "$here/waitlog.sh" 's6_capture_done' 300 | sed 's/.*FILMCAM_S1 //'
op '{"op":"s5_scene"}'
"$here/cmd.sh" "time set 6000" 1 >/dev/null; op '{"op":"s5_read","label":"noon"}'
"$here/cmd.sh" "time set 18000" 1 >/dev/null; op '{"op":"s5_read","label":"midnight"}'
op '{"op":"s5_edges"}'
op '{"op":"removeSims"}'
} > "$out" 2>&1
echo "wrote $out"; grep -c '"error"' "$out" | sed 's/^/ops with errors: /'
