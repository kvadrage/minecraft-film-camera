#!/usr/bin/env bash
# Rebuild the spike variant and hot-reload the scripts (changed files only; new files or command changes need run.sh).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
"$here/build.sh" >/dev/null
FROM=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"$here/../../tests/e2e/bds-cmd.sh" reload
FROM=$FROM "$here/waitlog.sh" "FILMCAM_S1_LOADED" 120 | cut -c1-120
