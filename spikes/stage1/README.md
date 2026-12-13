# Stage-1 spikes (throwaway — never part of the shipped pack)

Headless checks S1–S10 of `docs/v0.1-SPEC.md` §16 on real Bedrock Dedicated Servers in Docker. Results, evidence and
the proposed facts F15+ / spec changes: `FINDINGS.md`. Raw evidence: `logs/`.

Hold the lock `/tmp/bedrock-locks/filmcam-e2e` (docs/agents/PROTOCOL.md) for every run. Everything uses this project's
container `filmcam-bds` (bots on UDP 19143) and the BDS builds already in `tests/e2e/.data-*`; nothing is downloaded.
The E2E world (`filmcam-e2e`) is never touched: the spikes run on `filmcam-s1` (a copy of it, made on first use, with the
same Beta-APIs experiment that simulated players need) and `filmcam-s1-noexp` (a fresh world without experiments).

## Files

| File | What |
|---|---|
| `gen_pack.py` | Generates the S1 content overlay into `pack/bp` + `pack/rp` (items 1.21.120, blocks 1.21.100 incl. the 20 photo-frame permutations, recipes 1.20.10, camera preset, heat particle, placeholder textures, lang lines). Run once after editing it. |
| `pack_control/` | A deliberately broken item + block (`CONTROL=1`): proves the console content log reports errors. |
| `build.sh` | `tests/e2e/build_test_pack.py` output + `pack/bp` + `scripts/*.js` → `tests/e2e/.build/filmcam_bp`; `src/resource_pack` + `pack/rp` → `.build/filmcam_rp`. `NOEXP=1`: production-like manifest (no gametest), entry `main.js` + `s1_noexp.js`. `FRAME_INTERACT=1`: the frame component also registers `onPlayerInteract`. |
| `compose.s1.yml` | Override for `tests/e2e/docker-compose.yml`: world `S1_LEVEL`, the RP mounted as a development resource pack. |
| `run.sh` | Build + (re)start `filmcam-bds` on the spike world. `BDS_VERSION=` (default 1.26.66.1), `BOTS=1` (cheats off, RakNet), `NOEXP=1`, `FRAME_INTERACT=1`, `CONTROL=1`; `run.sh stop`. Writes `logs/boot-<version>-<world>[-bots][-fi].txt` and prints content-log errors. |
| `reload.sh` | Rebuild + `/reload` (changed script files only; new files or command changes need `run.sh`). |
| `op.sh '{"op":…}' [timeout]` | One spike op via `scriptevent filmcam_s1:op`; prints the `FILMCAM_S1` answer, appends it to `logs/ops-<version>.jsonl`. |
| `cmd.sh '<console command>'` / `waitlog.sh '<regex>'` | Console command with its log lines / wait for a log line. |
| `battery.sh` | S1 + S6 (+ a short S5 light check) on one build → `logs/battery-<version>.txt`. |
| `scripts/` | `s1_core.js` (ops dispatcher, event log, cancel rules, restricted-mode probe), `s1_startup.js` (frame component + the §11 commands), `s1_content.js` (S1), `s2_itemdata.js`, `s3_s10.js`, `s4_nv.js`, `s5_light.js`, `s6_rays.js`, `s7_state.js`, `s8_interact.js`, `s1_noexp.js`. |
| `bot/s1_bots.mjs` | Real-client bots (imports `tests/e2e/bot/lib.mjs` + `items.mjs` read-only): `s9`, `s10`, `s3`, `late`, `s7`, `s7cam`, `s8`, `probe` → `logs/bots-1.26.66.1.jsonl`. |

## Rerun

```sh
L=/tmp/bedrock-locks/filmcam-e2e; mkdir "$L" && echo "<who> $(date)" > "$L/owner"
python3 -I spikes/stage1/gen_pack.py                     # only after editing the overlay

# S1 on each build (+ S6 + a short S5 check): content log, ItemTypes/BlockTypes, /give receipts, /recipe ids, preset
for v in 1.26.30.5 1.26.66.1 1.26.70.3; do BDS_VERSION=$v spikes/stage1/battery.sh; done
for v in 1.26.30.5 1.26.66.1 1.26.70.3; do NOEXP=1 BDS_VERSION=$v spikes/stage1/run.sh; done   # no experiments
CONTROL=1 spikes/stage1/run.sh                           # negative control: the content log shows errors

# S2, S4, S5, S6 details, S7/S8 on simulated players (BDS 1.26.66.1, cheats on)
spikes/stage1/run.sh
spikes/stage1/op.sh '{"op":"sim","name":"S2A","x":40,"z":10}'
spikes/stage1/op.sh '{"op":"s2_slot","player":"S2A"}'          # also s2_lore, s2_additem, s2_chest, s2_stackable
spikes/stage1/op.sh '{"op":"s2_drop","player":"S2A"}' 120
spikes/stage1/op.sh '{"op":"s2_vframe","player":"S2A","kind":"minecraft:glow_frame","x":54,"dist":3}' 120   # and minecraft:frame
spikes/stage1/op.sh '{"op":"s2_persist_a"}'; spikes/stage1/run.sh; spikes/stage1/op.sh '{"op":"s2_persist_b"}'
#   frames across a restart: s2_vframe … "phase":"put" → run.sh → … "phase":"take"
spikes/stage1/op.sh '{"op":"sim","name":"S4A","x":30,"z":14}'
spikes/stage1/op.sh '{"op":"s4_basic","player":"S4A"}' 120     # also s4_order, s4_infinite, s4_foreign (+"potion":true), s4_overlay, s4_milk
spikes/stage1/op.sh '{"op":"s5_scene"}'
spikes/stage1/cmd.sh 'time set 18000'; spikes/stage1/op.sh '{"op":"s5_read","label":"midnight"}'   # also noon, 13000, weather rain/thunder
#   weatherChange at load: /weather thunder, run.sh, then op events {"kinds":["weather"]} and an s5_read at noon
spikes/stage1/cmd.sh 'execute in nether run tickingarea add circle 8 64 8 1 s1_nether true'
spikes/stage1/op.sh '{"op":"s5_nether_scan"}'; spikes/stage1/op.sh '{"op":"s5_edges"}'
spikes/stage1/op.sh '{"op":"s6_stage"}'; spikes/stage1/op.sh '{"op":"sim","name":"S6A","x":2,"z":10,"yaw":-90,"pitch":5}'
spikes/stage1/op.sh '{"op":"s6_driver","player":"S6A","driver":"interval","budget":5}'   # then: waitlog.sh s6_driver_done
#   drivers: interval (runInterval + Date.now budget), plain (runJob, yield every N), busy (runJob, §6 "yield until the tick changes")
spikes/stage1/op.sh '{"op":"sim","name":"S7A","x":20,"z":14}'
spikes/stage1/op.sh '{"op":"s7_locks","player":"S7A"}'          # also s7_hud, s7_title, s7_fov, s7_fade, s7_velocity, s7_hurt, s7_particle, s7_sound
spikes/stage1/op.sh '{"op":"s8_scene"}'; spikes/stage1/op.sh '{"op":"sim","name":"S8A","x":26,"z":1}'
spikes/stage1/op.sh '{"op":"s8_useon","player":"S8A","target":"door","cancel":true}'   # targets door|grass|table|frame, "item":"none" = empty hand
spikes/stage1/op.sh '{"op":"s8_setblock","mode":"replace"}'      # modes replace|destroy|fill|filldestroy|clone|script|perm|water|player|survival
spikes/stage1/op.sh '{"op":"s8_support","mode":"destroy","player":"S8A"}'   # also s8_place, s8_pic, s8_piston, s8_tnt

# S3, S7 packets, S8 real taps, S9, S10 with real clients (BDS 1.26.66.1 only: bedrock-protocol knows ≤ 1.26.60)
BOTS=1 spikes/stage1/run.sh                              # FRAME_INTERACT=1 for the onPlayerInteract variant
BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s1_bots.mjs s9,s10
BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s1_bots.mjs s3     # wait ~15 s between runs: the same bot names re-join
BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s1_bots.mjs s7,s7cam,s8,probe,late

spikes/stage1/run.sh stop; python3 tests/e2e/build_test_pack.py   # back to the plain E2E build
rm -rf "$L"
```

Watchdog warnings appear only with explicit thresholds: append `script-watchdog-enable=true`,
`script-watchdog-spike-threshold=100`, `script-watchdog-slow-threshold=10` to `tests/e2e/.data-<v>/server.properties`
for the run and remove them afterwards (the stage-1 run did; see FINDINGS S6).

Leftovers after a run (all in ignored dirs): the worlds `tests/e2e/.data-*/worlds/filmcam-s1*` (safe to delete),
`spikes/stage1/.build/`. `run.sh` sets `level-name` through the compose env; `tests/e2e/run.sh` sets it back.
