# Film Camera vX.Y — design (copy to docs/vX.Y-DESIGN.md)

Write this BEFORE a feature whenever the owner has decisions to make (skill `bedrock-addon-pipeline` §1). The owner
reads it (often on a phone): short sections, a recommendation per question, the arguments against it.

## Goal (2–3 sentences, in the player's words)

## Constraints
- Script API 2.1.0 / server-ui 2.0.0, Bedrock 1.21.100+ (the owner's devices: see CLAUDE.md "Tech stack").
- What must keep working (worlds, saved data, earlier versions' items).

## Questions for the owner
### Q1 — <question>
- **Options:** A) … B) … C) …
- **Recommendation:** A, because …
- **Against A:** …
- **How we would verify it:** unit / E2E on BDS / bots / the rendering client / the beta tester
- **Decision (owner, date):** …

## Design (after the decisions)
- Data (one versioned JSON dynamic property per object: format, migration from earlier versions)
- Events and read-only contexts (what is deferred with `system.run`)
- UI (forms: title + body + buttons; lang keys; icons verified in bedrock-samples)
- Commands (GameDirectors, cheatsRequired:false, own isAdmin guard)

## Test plan
- Pure modules + unit tests; E2E checks (names); scripted-player pages; bot checks; rendering-client pages;
  what stays for the beta tester (QUESTIONS.md V-items).

## Risks / unknowns to verify on BDS first
