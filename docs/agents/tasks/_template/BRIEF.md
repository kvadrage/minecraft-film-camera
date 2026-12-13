# Brief: {{TITLE}}

- Requester: Claude Code, for the owner. Executor: {{EXECUTOR}}. Base branch: `{{BASE}}`.
- Executor branch: `{{EXECUTOR}}/{{SLUG}}` in the worktree `.worktrees/{{SLUG}}`. Protocol: `docs/agents/PROTOCOL.md`.
  Rules: `AGENTS.md`.
- Kind: (research | experiment | prototype | review). Time box: (e.g. research ≤ ~2 h of work before asking the owner
  for any install or purchase; experiment ≤ ~1 day).

## Goal
(1–3 sentences: what to find out or build, why, and what the owner gets at the end.)

## Already done — don't redo it
(The tests, tools and verified facts that touch this task, with paths. Point to CLAUDE.md sections instead of copying
them.)

## What to do
(The questions or the steps. For research: a table of candidates — approach | what to find out — and for each one:
works at all? evidence; setup cost (time, GB, money, owner actions); automation level; flakiness; version pinning;
licensing/terms; how it would plug into the pipeline.)

## Environment facts
(Only what the executor can't look up quickly: host, game and BDS versions, which servers, devices, ports and caches
exist and whose they are.)

## Deliverables
1. `FINDINGS.md` (sections inside) with a clear recommendation and its evidence.
2. (Code or scripts and where they go on the branch; screenshots and short logs in `artifacts/`.)
3. Proposed — not applied — changes to shared files (`CLAUDE.md`, `src/`, `tests/e2e/`, the pipeline playbook).

## Done when
- FINDINGS.md answers the goal with evidence and STATUS.md is `state: review` on a pushed `{{EXECUTOR}}/{{SLUG}}`; or
- you hit an owner decision (purchase, sign-in, big install): QUESTIONS.md has it with options and a recommendation,
  STATUS.md is `blocked`, and everything not blocked is done.

## Limits
May change: this folder, (paths). Don't change `src/` (unless …). Owner-only steps, downloads, containers, ports,
locks and the emulator: `AGENTS.md` and `docs/agents/PROTOCOL.md`. (Limits specific to this task.)
