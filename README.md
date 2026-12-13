# Film Camera

A Minecraft Bedrock Edition add-on. (One paragraph: what it adds and why it is fun.)

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**
> Free add-on. Contact: kvadrage@gmail.com · [Issues](https://github.com/kvadrage/minecraft-film-camera/issues)

## ⚠️ Read this first

- (What it changes in a world, what could surprise a player, what is never touched.)
- **Achievements are switched off for good in any world that has this add-on** (true for every add-on that isn't
  from the Marketplace). Try it in a new world or a copy.

## Features

- (…)

## Install

Download `FilmCamera-v<version>.mcaddon` from the [latest release](https://github.com/kvadrage/minecraft-film-camera/releases/latest) (betas are
pre-releases: `/releases/latest` skips them). Or build it: `tools/build-mcaddon.sh` → `dist/FilmCamera-v<version>.mcaddon`.
Requires Bedrock **1.21.100** or newer. No experiments, no cheats.

- **Windows, Android, ChromeOS:** open the `.mcaddon` file — Minecraft imports it.
- **iPhone/iPad:** download the file in Safari, open it in the **Files** app (Downloads), tap **Share → Minecraft**
  (if Minecraft isn't listed, tap *More*). Tapping the file alone only shows a preview. Email doesn't work: Gmail
  refuses `.mcaddon` attachments — send the release link instead.
- Then *World settings → Behavior packs → Film Camera → Activate* (its resource pack comes with it). If the import says
  *duplicate pack*, that version is already installed — just activate it. A newer version replaces the old one;
  the same version number is never replaced.
- **Xbox, PlayStation, Switch:** join a world hosted on a PC/phone/tablet that has the add-on.

## Development

```
npm install                     # typings (tsc only; the game needs nothing)
npm test                        # unit tests: lang files, names, text helpers, RP assets
npm run typecheck
tests/e2e/run.sh                # headless BDS 1.26.13.1 in Docker: full suite + restart
tests/e2e/run.sh --nocheats     # cheats off
tests/e2e/run.sh --bots         # real-client bots (bedrock-protocol), cheats off
tools/playtest/start.sh         # LAN server for a phone/tablet
tools/build-mcaddon.sh          # dist/FilmCamera-v<version>.mcaddon (refuses an unbumped version)
```

Built with the `bedrock-addon-pipeline` playbook (unit tests, headless BDS end-to-end tests with simulated players,
a scripted player, real-client bots, a real rendering client, a beta tester).

## License

Apache-2.0 — see `LICENSE`.
