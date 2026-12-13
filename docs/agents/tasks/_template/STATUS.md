---
task: "{{TASK}}"
executor: "{{EXECUTOR}}"
state: todo
branch: "{{EXECUTOR}}/{{SLUG}}"
base: "{{BASE}}"
updated: "{{DATE}}"
next: the executor starts from PROMPT-executor.md
blocked_on: none
resources: none
---
<!-- state: todo | researching | experimenting | blocked | review | done | dropped
     updated: UTC time, e.g. 2026-12-13T09:00:00Z.   blocked_on: none | Q2 (owner) | Q3 (claude)
     resources: what this task holds right now,
                e.g. "lock emulator-5570; filmcam-x-{{EXECUTOR}}-render TCP+UDP 19155" -->

## Log (newest first)
- {{DATE}} — brief written by Claude Code.
