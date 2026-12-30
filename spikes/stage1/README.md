# Stage-1 spikes (throwaway — never part of the shipped pack)

Headless checks S1–S16 (S11–S16 added 2026-12-13) of `docs/v0.1-SPEC.md` §16 on real Bedrock Dedicated Servers in Docker. Results, evidence and
the proposed facts F15+ / spec changes: `FINDINGS.md` (S11–S16: the verified write-up "Stage 1b — S11–S16" at its end, facts F32–F43,
owner questions). Raw evidence: `logs/`.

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
| `run.sh` | Build + (re)start `filmcam-bds` on the spike world. `BDS_VERSION=` (default 1.26.66.1), `BOTS=1` (cheats off, RakNet), `NOEXP=1`, `FRAME_INTERACT=1`, `CONTROL=1`, `RUN_TAG=x`, `S1_LEVEL=<world>` (a fresh copy of `filmcam-s1` for S14, S16 and the verification pass: `filmcam-s14`, `filmcam-s16`, `filmcam-vfy`); `run.sh stop`. Writes `logs/boot-<version>-<world>[-bots][-fi][-x].txt` and prints content-log errors. |
| `reload.sh` | Rebuild + `/reload` (changed script files only; new files or command changes need `run.sh`). |
| `op.sh '{"op":…}' [timeout]` | One spike op via `scriptevent filmcam_s1:op`; prints the `FILMCAM_S1` answer, appends it to `logs/ops-<version>.jsonl` (`OPS_TAG=x`: `ops-<version>-x.jsonl`). |
| `cmd.sh '<console command>'` / `waitlog.sh '<regex>'` | Console command with its log lines / wait for a log line. |
| `battery.sh` | S1 + S6 (+ a short S5 light check) on one build → `logs/battery-<version>.txt`. |
| `scripts/` | `s1_core.js` (ops dispatcher, event log, cancel rules, restricted-mode probe), `s1_startup.js` (frame component + the §11 commands), `s1_content.js` (S1), `s2_itemdata.js`, `s3_s10.js`, `s4_nv.js`, `s5_light.js`, `s6_rays.js`, `s7_state.js`, `s8_interact.js`, `s1_noexp.js`. S11+ (2026-12-13): `s11_invchange.js` (S11), `s12_s15_slots.js` (S12, S15), `s13_interval.js` (S13), `s14_store.js` + `s14_codec.js` (S14: the world store at scale; the codec file is pure and imports `core/codec.js`, `core/develop.js`, `core/film_store.js` of the built pack), `s16_storage.js` (S16: storage paths byte for byte, what a script can read, container-open events, scan costs; also logs blockContainerOpened/Closed and interact events into its own log, op `s16_open_log`). `s1_entry.js` imports every module, so each spike boot also runs S14's per-tick Date.now observer (one 1-tick interval) and prints `FILMCAM_S14_BOOT`. |
| `bot/s1_bots.mjs` | Real-client bots (imports `tests/e2e/bot/lib.mjs` + `items.mjs` read-only): `s9`, `s10`, `s3`, `late`, `s7`, `s7cam`, `s8`, `probe` → `logs/bots-1.26.66.1.jsonl`. |
| `bot/s15_bots.mjs` | S15 with a real client: client-side hotbar changes against the server-side pin → `logs/bots-1.26.66.1-s15.jsonl`. |
| `bot/s14_bots.mjs '<op json>' [baseline-s] [tail-s] [label]` | S14 with a real client: a bot 4.5 blocks from the stage records every packet (name, size) before, during and after one op (`s14_fill`, `s14_cycles`) → `logs/bots-1.26.66.1-s14.jsonl`; the op's answer → `logs/ops-1.26.66.1-s14.jsonl`. |
| `bot/s16_bots.mjs [open,ender,cursor,anvil,pot]` | S16 with a real client: container opens (which events fire), the ender chest and the cursor filled through item_stack_request, an anvil rename attempt (`ANVIL_VARIANT` = hotbar, cursor or none), a held camera/film tapped into a decorated pot and a shelf → `logs/bots-1.26.66.1-s16.jsonl`. Block network ids from minecraft-data's blockStates.json (getAllStates() lists legacy aliases). Wait ~15 s between runs. |
| `s16_summary.py` | S16: prints `logs/s16-summary.txt` from the raw answers (last good answer per op). |
| `s14_restart.sh <label>` | S14: `docker stop -t ${S14_STOP_T:-300}` + `docker start` of the running container (no rebuild) and the shutdown/boot times from the BDS log → `logs/s14-restarts-<version>.txt` (`S14_WORLD_DIR=<world dir>` adds the size of its `db/`). |
| `s14_dbwatch.py <world dir> [s]` | S14: watches `<world>/db` and level.dat from the host (nothing runs in the container) and prints every change with a UTC ms timestamp — shows the 30-s full-blob autosaves. |
| `scripts/v_verify.js` | Verification pass over S11–S16 (2026-12-13): `v_bc` (byte count with a non-ASCII key), `v_dp_write`/`v_dp_check` (world properties of exactly N UTF-8 bytes of mixed 1–4-byte characters, checked by exact string equality — the SIGKILL durability test), `v_dp_clear`, `v_r1` (R1 round trip on every W1 store frame in the world + noise frames), `v_ender` (ContainerSlot vs getItem on the ender inventory), `v_shulker_break` (a real filled shulker box item: entity, inventory, chest; with `s16_shulker_write` of `s16_storage.js` it shows the build difference). Loaded on every spike boot (one import line in `s1_entry.js`). Results: `logs/verify-s11s16-summary.txt` (the verifier's own summary), `logs/ops-<version>-verify.jsonl`, `logs/verify-*`; write-up: FINDINGS "Stage 1b". |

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

# S11, S12, S13, S15 (2026-12-13): simulated players on 1.26.66.1 and 1.26.30.5 (S11, S12's slot event, S13, S15 also on 1.26.70.3)
export OPS_TAG=s11s15; RUN_TAG=s11s15 spikes/stage1/run.sh     # BDS_VERSION=1.26.30.5 / 1.26.70.3 for the other builds
spikes/stage1/op.sh '{"op":"sim","name":"S11A","x":44,"z":30}'
spikes/stage1/op.sh '{"op":"s11_writes","player":"S11A","build":"1.26.66.1"}' 120
spikes/stage1/op.sh '{"op":"s13_throw","throwAt":3,"runs":8}'        # also "every":true,"runs":40 / "kind":"string"|"type" / "interval":5
spikes/stage1/op.sh '{"op":"s13_clear"}'                             # clearRun inside, cross-interval in one tick, restart inside
spikes/stage1/op.sh '{"op":"sim","name":"S13A","x":40,"z":30}'
spikes/stage1/op.sh '{"op":"s13_start_baseline"}'; spikes/stage1/op.sh '{"op":"s13_slot_start","player":"S13A"}'; spikes/stage1/op.sh '{"op":"s13_cmd_start"}'
tests/e2e/bds-cmd.sh 'scriptevent filmcam_s13:start console1'; spikes/stage1/op.sh '{"op":"s13_results"}'
spikes/stage1/op.sh '{"op":"s13_long","ms":120,"runs":8,"interval":1}' 120   # also ms 60 / 300 (interval 4) / 1500
#   ms 12000 = the default watchdog: BDS shuts down after a 10 s hang (run it last)
spikes/stage1/op.sh '{"op":"sim","name":"S12A","x":48,"z":30}'
spikes/stage1/op.sh '{"op":"s12_cost","player":"S12A","calls":10000,"callsBig":1000,"rounds":5}' 300
spikes/stage1/op.sh '{"op":"s12_slotevent","player":"S12A"}' 120
spikes/stage1/op.sh '{"op":"sim","name":"S15A","x":52,"z":30}'
spikes/stage1/op.sh '{"op":"s15_pin","player":"S15A"}' 120          # and "deferred":true
BOTS=1 RUN_TAG=s15 spikes/stage1/run.sh; BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s15_bots.mjs

# S14 (2026-12-13): the world store at gallery scale on a FRESH copy of filmcam-s1 per build (deleted afterwards)
D=$(realpath tests/e2e/.data-1.26.30.5)/worlds; cp -R "$D/filmcam-s1" "$D/filmcam-s14"; echo filmcam-s14 > "$D/filmcam-s14/levelname.txt"
export BDS_VERSION=1.26.30.5 S1_LEVEL=filmcam-s14 OPS_TAG=s14 RUN_TAG=s14-b0 S14_WORLD_DIR="$D/filmcam-s14"   # 1.26.66.1: add BOTS=1
spikes/stage1/run.sh
python3 -I spikes/stage1/s14_dbwatch.py "$S14_WORLD_DIR" 1 > /tmp/dbwatch.txt &                       # the 30-s blob writes
spikes/stage1/op.sh '{"op":"s14_info"}'; spikes/stage1/op.sh '{"op":"s14_limits"}' 120               # 32,767-B values, keys, byte count
spikes/stage1/op.sh '{"op":"s14_bench","label":"empty"}' 120
spikes/stage1/op.sh '{"op":"s14_prep","phase":1,"n":192}' 900       # S6 stage + sim S14A + 192 real captures → records (R1 ratio)
spikes/stage1/op.sh '{"op":"s14_fill"}' 300                          # 1.26.66.1: BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s14_bots.mjs '{"op":"s14_fill"}' 20 15 fill1
spikes/stage1/op.sh '{"op":"s14_bench","label":"6 MB"}' 120
spikes/stage1/op.sh '{"op":"s14_mark","label":"idle1"}'; sleep 185; spikes/stage1/op.sh '{"op":"s14_ticks","mark":"idle1"}'   # autosave ticks
spikes/stage1/op.sh '{"op":"s14_mark","label":"save1"}'; spikes/stage1/cmd.sh 'save hold'; spikes/stage1/cmd.sh 'save query'
spikes/stage1/cmd.sh 'save resume'; spikes/stage1/op.sh '{"op":"s14_ticks","mark":"save1"}'
spikes/stage1/s14_restart.sh "after fill 1"; spikes/stage1/op.sh '{"op":"s14_verify"}' 300       # byte-exact + load time
spikes/stage1/op.sh '{"op":"s14_prep","phase":2}' 600; spikes/stage1/op.sh '{"op":"s14_fill"}' 300   # doubled (mirrored read-back)
#   … bench / idle / save hold / s14_restart.sh / s14_verify again, then 600 cycles at 1 Hz (answers early; waits for s14_cycles_done):
F=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 )); spikes/stage1/op.sh '{"op":"s14_cycles","n":600}'; FROM=$F spikes/stage1/waitlog.sh s14_cycles_done 700
spikes/stage1/s14_restart.sh "after cycles"; spikes/stage1/op.sh '{"op":"s14_verify"}' 300
spikes/stage1/op.sh '{"op":"s14_clear"}'; spikes/stage1/s14_restart.sh "store cleared"            # same world, empty store
spikes/stage1/run.sh stop; kill %1; rm -rf "$D/filmcam-s14"
#   logs/s14-summary.txt was printed by a one-off inline Python script (not in the kit) from logs/ops-<v>-s14.jsonl,
#   logs/s14-restarts-<v>.txt and logs/bots-1.26.66.1-s14.jsonl

# VERIFY (2026-12-13): a FRESH copy filmcam-vfy per build (all three; deleted afterwards). The spike ops above re-run unchanged
# with OPS_TAG=verify, plus the independent checks of scripts/v_verify.js. Write-up: FINDINGS "Stage 1b — S11–S16".
D=$(realpath tests/e2e/.data-1.26.66.1)/worlds; cp -R "$D/filmcam-s1" "$D/filmcam-vfy"; echo filmcam-vfy > "$D/filmcam-vfy/levelname.txt"
export BDS_VERSION=1.26.66.1 S1_LEVEL=filmcam-vfy OPS_TAG=verify RUN_TAG=verify S14_WORLD_DIR="$D/filmcam-vfy"
BOTS=1 spikes/stage1/run.sh                                         # 1.26.30.5 / 1.26.70.3: that version in D and BDS_VERSION, no BOTS=1
python3 -I spikes/stage1/s14_dbwatch.py "$S14_WORLD_DIR" 1 > /tmp/vfy-dbwatch.txt &        # shows each 30-s autosave blob
spikes/stage1/op.sh '{"op":"s14_limits"}' 120; spikes/stage1/op.sh '{"op":"v_bc"}'               # value limit; the byte count with a Cyrillic key
#   s14_prep {phase:1} + s14_fill as in the S14 block (1.26.66.1: through bot/s14_bots.mjs), then:
spikes/stage1/op.sh '{"op":"v_r1"}' 300                                                          # R1 round trip on every stored W1 frame
spikes/stage1/op.sh '{"op":"v_dp_write","set":"A","n":8,"bytes":32767,"seed":77}'                 # survives everything below
spikes/stage1/op.sh '{"op":"v_dp_write","set":"C","n":4,"bytes":32767,"seed":91}'                 # wait for the next autosave blob in the watcher, then:
spikes/stage1/op.sh '{"op":"v_dp_write","set":"B","n":4,"bytes":32767,"seed":55}'                 # and kill BEFORE the next autosave:
F=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 )); docker kill filmcam-bds; docker start filmcam-bds; FROM=$F spikes/stage1/waitlog.sh FILMCAM_S1_LOADED 300
spikes/stage1/op.sh '{"op":"v_dp_check","set":"B","n":4,"bytes":32767,"seed":55}'                 # B missing (0/4) …
spikes/stage1/op.sh '{"op":"v_dp_check","set":"C","n":4,"bytes":32767,"seed":91}'                 # … C and A exact
spikes/stage1/op.sh '{"op":"v_dp_check","set":"A","n":8,"bytes":32767,"seed":77}'; spikes/stage1/op.sh '{"op":"s14_verify"}' 300
spikes/stage1/op.sh '{"op":"v_dp_clear"}'
spikes/stage1/op.sh '{"op":"s16_ender"}' 120; spikes/stage1/op.sh '{"op":"v_ender","player":"S16A"}'   # s16_ender spawns S16A
spikes/stage1/op.sh '{"op":"v_shulker_break"}' 120; spikes/stage1/op.sh '{"op":"s16_shulker_write"}' 120   # the shulker box ITEM, by build
spikes/stage1/run.sh stop; kill %1; rm -rf "$D/filmcam-vfy"

# S16 (2026-12-13): storage paths and sweep visibility on a FRESH copy of filmcam-s1 (deleted afterwards), sims + one bot, BDS 1.26.66.1
D=$(realpath tests/e2e/.data-1.26.66.1)/worlds; cp -R "$D/filmcam-s1" "$D/filmcam-s16"; echo filmcam-s16 > "$D/filmcam-s16/levelname.txt"
export BDS_VERSION=1.26.66.1 S1_LEVEL=filmcam-s16 RUN_TAG=s16 BOTS=1 OPS_TAG=s16; spikes/stage1/run.sh
spikes/stage1/op.sh '{"op":"s16_items"}'; spikes/stage1/op.sh '{"op":"s16_vis"}' 120; spikes/stage1/op.sh '{"op":"s16_itemvis"}'
spikes/stage1/op.sh '{"op":"s16_entvis"}'; spikes/stage1/op.sh '{"op":"s16_ender"}' 120
spikes/stage1/op.sh '{"op":"s16_shulker","mode":"break"}' 120          # and "mode":"destroy"; on 1.26.70.3 it fails (kit note): use s16_shulker_write / v_shulker_break
spikes/stage1/op.sh '{"op":"s16_bundle"}' 120; spikes/stage1/op.sh '{"op":"s16_hopper","variant":"script"}' 120   # and "variant":"entities"
spikes/stage1/op.sh '{"op":"s16_dropper","variant":"pickup","dx":-38,"dz":-30}' 120    # and "variant":"chest"; inside the E2E ticking area
spikes/stage1/op.sh '{"op":"s16_death","run":2,"dx":-22,"dz":-24}' 180; spikes/stage1/op.sh '{"op":"s16_clone"}' 120
spikes/stage1/op.sh '{"op":"s16_structure"}' 180; spikes/stage1/op.sh '{"op":"s16_scan_cost","calls":300}' 300
for n in 0 30 150; do spikes/stage1/op.sh "{\"op\":\"s16_entity_cost\",\"n\":$n}" 300; done
spikes/stage1/op.sh '{"op":"s16_pot","target":"pot","kind":"cam","breakIt":true}' 120   # also kind film; target shelf with
#   "states":{"minecraft:cardinal_direction":"north","powered_shelf_type":0,"powered_bit":false} (the front toward the sim)
spikes/stage1/op.sh '{"op":"s16_open_sim"}' 120; spikes/stage1/op.sh '{"op":"s16_armorstand"}' 120
BOT_PROTOCOL=1.26.60 node spikes/stage1/bot/s16_bots.mjs open,ender,cursor,pot      # then (each ~15 s apart): … anvil
python3 -I spikes/stage1/s16_summary.py > spikes/stage1/logs/s16-summary.txt
spikes/stage1/run.sh stop; rm -rf "$D/filmcam-s16"
#   scenes that need redstone or item physics stay inside the E2E ticking area (x 0..95, z 0..31): FINDINGS S16, kit note 4

spikes/stage1/run.sh stop; python3 tests/e2e/build_test_pack.py   # back to the plain E2E build
rm -rf "$L"
```

Watchdog warnings appear only with explicit thresholds: append `script-watchdog-enable=true`,
`script-watchdog-spike-threshold=100`, `script-watchdog-slow-threshold=10` to `tests/e2e/.data-<v>/server.properties`
for the run and remove them afterwards (the stage-1 run did; see FINDINGS S6).

Leftovers after a run (all in ignored dirs): the worlds `tests/e2e/.data-*/worlds/filmcam-s1*` (safe to delete),
`spikes/stage1/.build/`. `run.sh` sets `level-name` through the compose env; `tests/e2e/run.sh` sets it back. The fresh copies
`filmcam-s14`, `filmcam-s16` and `filmcam-vfy` are deleted at the end of their blocks (delete them by hand after an aborted run);
the data dirs' `server.properties` keep the last run's `level-name` and, after `BOTS=1`, `allow-cheats=false` — the compose env
overrides both on every start.
