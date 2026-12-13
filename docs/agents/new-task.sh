#!/usr/bin/env bash
# Create a task folder from the template (see docs/agents/PROTOCOL.md):
#   docs/agents/new-task.sh <slug> [executor=codex] ["title"=slug] [base=current branch]
# Copies docs/agents/tasks/_template/ to docs/agents/tasks/<YYYY-MM-DD>-<slug>/ and fills in
# {{TASK}} {{SLUG}} {{EXECUTOR}} {{TITLE}} {{BASE}} {{DATE}}. Run it in the main checkout, on the base branch.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
slug="${1:?usage: docs/agents/new-task.sh <slug> [executor] [title] [base]}"
executor="${2:-codex}"
title="${3:-$slug}"
base="${4:-$(git branch --show-current)}"
date="$(date +%F)"
dir="docs/agents/tasks/$date-$slug"
[[ "$slug" =~ ^[a-z0-9][a-z0-9-]*$ && "$executor" =~ ^[a-z0-9][a-z0-9-]*$ ]] \
  || { echo "slug and executor: lowercase letters, digits, dashes" >&2; exit 1; }
[[ -n "$base" ]] || { echo "detached HEAD: pass the base branch as the 4th argument" >&2; exit 1; }
[[ ! -e "$dir" ]] || { echo "$dir already exists" >&2; exit 1; }
cp -R docs/agents/tasks/_template "$dir"
python3 - "$dir" "$date-$slug" "$slug" "$executor" "$title" "$base" "$date" <<'PY'
import pathlib, sys
folder, *values = sys.argv[1:]
for f in pathlib.Path(folder).glob("*.md"):
    text = f.read_text(encoding="utf-8")
    for key, value in zip(("TASK", "SLUG", "EXECUTOR", "TITLE", "BASE", "DATE"), values):
        text = text.replace("{{" + key + "}}", value)
    f.write_text(text, encoding="utf-8")
PY
if grep -n '{{' "$dir"/*.md; then
  echo "unfilled names above — the project ones are filled when the repo is set up" >&2
  exit 1
fi
echo "created $dir: branch $executor/$slug from $base"
echo "next: write BRIEF.md and the summary in PROMPT-executor.md, commit -s, push;"
echo "      the owner pastes PROMPT-executor.md into $executor (coordination: PROMPT-coordinator.md)"
