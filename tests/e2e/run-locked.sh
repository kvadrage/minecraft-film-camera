#!/usr/bin/env bash
# tests/e2e/run.sh under the Mac's shared E2E locks (docs/agents/PROTOCOL.md) — run.sh itself takes none:
#
#   E2E_SLOT=4 BDS_VERSION=1.26.70.3 tests/e2e/run-locked.sh [--nocheats|--bots|--keep|…]   # every flag goes to run.sh
#   E2E_OWNER="sky builder" E2E_SLOT=6 tests/e2e/run-locked.sh                              # names the holder
#
# 1. The slot's lock /tmp/bedrock-locks/filmcam-e2e-s<N> (no E2E_SLOT: filmcam-e2e) is taken at once by an atomic mkdir.
#    Held = another run uses this slot's data and container: the script prints its owner and exits 3 (take another
#    slot). It never removes a lock it did not take.
# 2. Then a run token /tmp/bedrock-locks/filmcam-run-1..3 — at most three BDS at once on this Mac (Docker ~7.7 GiB,
#    ~0.9 GiB per BDS). With all three held it waits, polling every E2E_LOCK_POLL seconds (30), for at most
#    E2E_LOCK_WAIT seconds (10800 = 3 h); none by then: exit 4 (the slot's lock is released).
# 3. run.sh runs in the foreground, with this environment (BDS_VERSION, E2E_SLOT, E2E_FILTER … pass through); its exit
#    code is this script's.
# Both locks are removed when this script ends: normally, on an error, on Ctrl-C or a kill — after run.sh has ended,
# since a token stands for a running BDS. A SIGKILL leaves them behind: each owner file names the pid, and PROTOCOL.md
# says when such a lock is stale.
# Tests (npm test): tests/unit/run_locked.test.mjs, with E2E_LOCK_DIR and E2E_RUN_SH pointing at a temp dir and a stub.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
L="${E2E_LOCK_DIR:-/tmp/bedrock-locks}"
RUN_SH="${E2E_RUN_SH:-$HERE/run.sh}"
POLL="${E2E_LOCK_POLL:-30}"
WAIT="${E2E_LOCK_WAIT:-10800}"
SLOT="${E2E_SLOT:-}"
WHO="${E2E_OWNER:-${USER:-agent}}"
SLOT_LOCK="$L/filmcam-e2e${SLOT:+-s$SLOT}"
TOKEN=""
GOT_SLOT=0

stamp() { date -u +%FT%TZ; }
owner_line() { echo "$WHO pid $$ $(stamp) E2E_SLOT=${SLOT:-classic} BDS_VERSION=${BDS_VERSION:-1.26.66.1} $*"; }
release() {
  [[ -n "$TOKEN" ]] && rm -rf "$TOKEN"
  [[ $GOT_SLOT == 1 ]] && rm -rf "$SLOT_LOCK"
  TOKEN=""
  GOT_SLOT=0
}
trap release EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$L" || { echo "run-locked: cannot make $L" >&2; exit 5; }
if ! mkdir "$SLOT_LOCK" 2>/dev/null; then
  echo "run-locked: the slot lock $SLOT_LOCK is held: $(cat "$SLOT_LOCK/owner" 2>/dev/null || echo '(no owner file)')" >&2
  echo "run-locked: take another E2E_SLOT, or wait for that run to end (a stale lock: docs/agents/PROTOCOL.md)" >&2
  exit 3
fi
GOT_SLOT=1
owner_line "$*" > "$SLOT_LOCK/owner"

waited=0
said=0
while [[ -z "$TOKEN" ]]; do
  for n in 1 2 3; do
    if mkdir "$L/filmcam-run-$n" 2>/dev/null; then
      TOKEN="$L/filmcam-run-$n"
      owner_line "$*" > "$TOKEN/owner"
      break
    fi
  done
  [[ -n "$TOKEN" ]] && break
  if [[ $said == 0 ]]; then
    echo "run-locked: all three run tokens are held, waiting (at most ${WAIT} s):" >&2
    for n in 1 2 3; do echo "  filmcam-run-$n: $(cat "$L/filmcam-run-$n/owner" 2>/dev/null || echo '(no owner file)')" >&2; done
    said=1
  fi
  if awk -v w="$waited" -v m="$WAIT" 'BEGIN { exit !(w >= m) }'; then
    echo "run-locked: no run token within ${WAIT} s — nothing ran" >&2
    exit 4
  fi
  sleep "$POLL"
  waited=$(awk -v w="$waited" -v p="$POLL" 'BEGIN { print w + p }')
done

echo "== run-locked: $(basename "$SLOT_LOCK") + $(basename "$TOKEN") taken $(stamp); running $(basename "$RUN_SH") $*" >&2
"$RUN_SH" "$@"
rc=$?
echo "== run-locked: $(basename "$RUN_SH") exit $rc at $(stamp); both locks released" >&2
exit $rc
