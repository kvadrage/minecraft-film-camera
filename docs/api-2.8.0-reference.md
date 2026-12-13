# Script API 2.8.0 reference for Film Camera v0.1

Generated 2026-12-12 by the `addon-api-audit` workflow (references only; each built from the 2.8.0 typings in
`node_modules/@minecraft/server/index.d.ts`, line numbers refer to that file). Engine facts verified on a server or
the retail client are in CLAUDE.md "Verified facts" — those win over anything here. Treat "uncertainties" as
things to check on BDS before relying on them.

# REFERENCE "view": the viewfinder APIs in @minecraft/server 2.8.0 (Camera, FOV, free camera, fade, ScreenDisplay, HUD)

**Typings used.** TO is `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts`. Its header (line 18) says `"version": "2.8.0"`, so it is the stable module: every member below is **stable** for a manifest that declares `2.8.0`, and nothing here is beta. FROM is the 2.1.0 file at `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts`.

**What I checked.** I diffed every declaration below between the two files with comments stripped (script in `/private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-view/extract.mjs`).
- Only three Camera members are new: `attachToEntity`, `playAnimation` and `setFov`.
- Four types are new: `CameraFovOptions`, `CameraAttachOptions`, the spline/animation types and `EntityAttachPoint`.
- Everything else matches 2.1.0 exactly. The one difference is doc wording: "read-only mode" became "restricted-execution mode", which means the same thing.
- No server-ui member is involved, and server-ui stays 2.0.0.

**Execution modes.**
- No member below has the note "can be called in early-execution mode", so do not call any of them at module load. Call them only after `world.afterEvents.worldLoad` and on a live Player.
- Every method below has the note "can't be called in restricted-execution mode". The `isValid` getters are the only exception.

## 1. Camera (TO line 6058; FROM line 4702)

| Member (verbatim, TO line) | In FROM 2.1.0? | Notes |
|---|---|---|
| `readonly isValid: boolean;` (6067) | yes (4711) | Read-only. True when the owning player is loaded and valid. |
| `attachToEntity(attachCameraOptions?: CameraAttachOptions): void;` (6079) | **no** | "Attaches the camera to a non-player entity". Not needed for v0.1. |
| `clear(): void;` (6091) | yes (4723) | Ends any camera set/ease and returns the player to their normal perspective. The doc does not say whether it also resets a custom FOV (open question). |
| `fade(fadeCameraOptions?: CameraFadeOptions): void;` (6103) | yes (4735) | A full-screen colour that fades in, holds, then fades out. |
| `playAnimation(splineType: CatmullRomSpline \| LinearSpline, cameraAnimationOptions: AnimationOptions): void;` (6110) | **no** | Spline camera paths. Not needed for v0.1. |
| `setCamera(cameraPreset: string, setOptions?: CameraFixedBoomOptions \| CameraSetFacingOptions \| CameraSetLocationOptions \| CameraSetPosOptions \| CameraSetRotOptions \| CameraTargetOptions): void;` (6123–6131, written over several lines in the file) | yes (4748) | `cameraPreset` is an "Identifier of a camera preset file defined within JSON". |
| `setDefaultCamera(cameraPreset: string, easeOptions?: EaseOptions): void;` (6148) | yes (4773) | Resets position and rotation to the preset's JSON values. `minecraft:free` defaults to 0,0,0, which puts the camera underground, so do not use this for the telephoto. |
| `setFov(fovCameraOptions?: CameraFovOptions): void;` (6155) | **no** in the typings | At runtime it exists even under a 2.1.0 manifest on 1.26.13.1 (verified F1). Throws below 30 (verified). |

There is no FOV clear or getter in 2.8.0. `setCameraWithEase` exists only behind the experimental moniker. `addShake` and `stopShaking` appear on today's stable Learn page but are **absent from the 2.8.0 typings**, so do not call them under a 2.8.0 manifest. Source: https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/camera

Accessors on Player and Entity:
- `Player.camera` is `readonly camera: Camera;` (TO 16356, FROM 12924). "@throws This property can throw when used."
- `Player.onScreenDisplay` is `readonly onScreenDisplay: ScreenDisplay;` (TO 16452, FROM 13013). Same throw note.
- Entity getters, all present in FROM too:
  - `getHeadLocation(): Vector3;` (9098)
  - `getRotation(): Vector2;` (9129). Returns `x` = pitch and `y` = yaw in degrees.
  - `getViewDirection(): Vector3;` (9177)

## 2. Option types (TO lines; all identical in FROM unless marked new)

```ts
export interface CameraFovOptions {            // 22792 — NEW (not in FROM)
    easeOptions?: EaseOptions;                 // 22793
    fov?: number;                              // 22799  "Set a value for the field of view."
}
export interface CameraSetRotOptions {         // 22819 (FROM 18043)
    easeOptions?: EaseOptions;  location?: Vector3;  rotation: Vector2;
}
export interface CameraSetPosOptions {         // 22813 (FROM 18037)
    easeOptions?: EaseOptions;  facingLocation: Vector3;  location?: Vector3;
}
export interface CameraSetLocationOptions {    // 22808 (FROM 18032)
    easeOptions?: EaseOptions;  location: Vector3;
}
export interface CameraSetFacingOptions {      // 22802 (FROM 18026)
    easeOptions?: EaseOptions;  facingEntity: Entity;  location?: Vector3;
}
export interface CameraTargetOptions {         // 22828 (FROM 18052) free-camera focus target
    offsetFromTargetCenter?: Vector3;  targetEntity: Entity;
}
export interface CameraFixedBoomOptions {      // 22773 (FROM 18010) third-person boom only
    entityOffset?: Vector3;  viewOffset?: Vector2;
}
export interface CameraAttachOptions {         // 22711 — NEW
    entity: Entity;  locator: EntityAttachPoint;   // EntityAttachPoint enum: 704 — NEW
}
export interface CameraFadeOptions {           // 22730 (FROM 17967)
    fadeColor?: RGB;                           // 22736
    fadeTime?: CameraFadeTimeOptions;          // 22742 "Time in seconds ..."
}
export interface CameraFadeTimeOptions {       // 22748 (FROM 17985) — all REQUIRED, seconds
    fadeInTime: number;  fadeOutTime: number;  holdTime: number;   // 22754 / 22760 / 22766
}
export interface RGB { blue: number; green: number; red: number; } // 24642 (FROM 19455) "Valid values are between 0 and 1.0."
```

**The script API has no `player_effects` or `listener` option.** No option type contains them, and grepping the 2.8.0 typings for `player_effects|listener` finds nothing. They exist only in a camera preset JSON (section 4).

**`setCamera` union and tsc.** tsc accepts one object that holds both `rotation` and `facingLocation`, because an excess property is allowed if any union member has it. I confirmed this with `probe.ts` in the scratch directory. Which one the engine applies is not specified, so never mix `rotation`, `facingLocation`, `facingEntity` and `targetEntity` in one call. For the telephoto use exactly `{ location, rotation }`; this is the shape verified in the retail spike. tsc does reject `{ easeOptions }` alone and typos such as `rotaton`.

## 3. Easing

```ts
export interface EaseOptions {                 // 23067 (FROM 18205)
    easeTime?: number;                         // 23073 "Time for the ease operation." (no unit in typings; seconds per the docs)
    easeType?: EasingType;                     // 23079
}
export enum EasingType {                       // 642 (FROM 513), identical 32 values, PascalCase strings:
  InBack, InBounce, InCirc, InCubic, InElastic, InExpo, InOutBack, InOutBounce, InOutCirc, InOutCubic, InOutElastic,
  InOutExpo, InOutQuad, InOutQuart, InOutQuint, InOutSine, InQuad, InQuart, InQuint, InSine, Linear, OutBack,
  OutBounce, OutCirc, OutCubic, OutElastic, OutExpo, OutQuad, OutQuart, OutQuint, OutSine, Spring   // e.g. Linear = 'Linear'
}
```

- **Script vs command spelling.** Scripts use `'InOutSine'`, while `/camera … fov_set 40 0.25 in_out_sine` uses snake_case.
- **Units are mixed across these APIs:**
  - `easeTime`, `fadeTime.*` and `AnimationOptions.totalTimeSeconds` (22368) are in **seconds**.
  - `TitleDisplayOptions` durations are in **ticks**.
  - `TicksPerSecond = 20` is exported at TO 25625 (FROM 20074).
- **Ease behaviour** (https://learn.microsoft.com/en-us/minecraft/creator/documents/cameracommandintroduction):
  - An ease always starts from where the camera is now. An interrupted ease restarts from the in-between position.
  - Eased transitions *to* `minecraft:first_person`, `third_person` or `third_person_front` are not allowed. To leave the telephoto smoothly, ease the free camera back to the head position, then call `clear()`.

## 4. The `minecraft:free` preset and the JSON-only fields

Source for this section: https://learn.microsoft.com/en-us/minecraft/creator/documents/cameracommandintroduction. Camera presets have needed no experiment since 1.20.30 (https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.20.30).

- **Built-in presets.** 1.26.70.3 ships `minecraft:control_scheme_camera`, `first_person`, `fixed_boom`, `follow_orbit`, `free`, `third_person` and `third_person_front` (https://github.com/Mojang/bedrock-samples/blob/main/metadata/vanilladata_modules/mojang-camera-presets.json, tag v1.26.70.3).
- **Use string literals.** This project has no bundler, so `@minecraft/vanilla-data`'s `MinecraftCameraPresetsTypes` cannot be imported at runtime. Write `"minecraft:free"`.
- **Free camera ignores player effects.** "the minecraft:free Preset (and any presets based on it …) will not by default use the state of the player when the game is rendered", and that includes **night vision** and blindness. Add `"player_effects": true` to a custom preset to enable it.
  - Consequence: the verified night-vision fact (F5, a first-person view) does **not** carry over to the telephoto (a free camera). Night vision combined with 4×/8× needs a custom preset.
- **Audio follows the camera.** Since 1.20.10 the audio listener is the camera position, so in the telephoto sounds are placed N blocks ahead of the player. Add `"listener": "player"` to keep the player's ears.
- **Input is first-person.** While the free camera is active, "user input will be handled as if the player is in the first-person camera view", so taps still break, place or attack from the player's own ray, not the camera's.
- **Default position.** A preset keeps position/rotation overrides for the session, and `minecraft:free` defaults to 0,0,0. Always pass `location` and `rotation`.
- **Pitch range.** `rot_x` (pitch) must stay within [-90, 90]. `getRotation().x` is always inside that range.
- **Custom presets inherit only from `minecraft:free`** or from other custom presets.

Custom preset for v0.1. The folder is BP `cameras/presets/` (Learn's tutorial writes `Cameras/Presets`; which casing a Linux BDS accepts is unverified):

```json
{ "format_version": "1.19.50",
  "minecraft:camera_preset": { "identifier": "filmcam:tele", "inherit_from": "minecraft:free",
                               "player_effects": true, "listener": "player" } }
```

Then call `p.camera.setCamera("filmcam:tele", { location, rotation })`.

Related verified facts from the sibling project, retail 1.26.70.3 (`/Users/alex/Dev/minecraft-security-cams/CLAUDE.md`, "Verified facts"):
- `setCamera` works for a Member with cheats off, and each player's camera is separate.
- The camera view and a hidden HUD **survive death and respawn**, so clear them on death. After a rejoin or a server restart the view is normal again.
- `setCamera` re-centres the chunk publisher on the camera.
- Rotation convention: yaw 180 = N, 0 = S, −90 = E, 90 = W; pitch > 0 looks down.

**FOV facts.**
- Verified in this project: below 30 the API throws "Custom FOV must be within [30.0, 110.0]", while `/camera fov_set` clamps silently.
- The `/camera` reference gives `fov_set <fov_value: float> [fovEaseTime: float] [fovEaseType: Easing]`, `fov_clear [fovEaseTime: float] [fovEaseType: Easing]` and permission level Game Directors with cheats required (https://learn.microsoft.com/en-us/minecraft/creator/reference/content/commandsreference/examples/commands/camera). A script's `runCommand` bypasses both (verified F12).
- The command defaults for fade are 1 s in, 0.5 s hold and 1 s out. Each phase is at most 10 s. A fade shorter than 0.5 s in total gets a longer hold. A fade started during another one keeps the colour of the fade in progress. The command takes colours 0–255; script `RGB` takes **0–1.0**.

## 5. ScreenDisplay (TO 19327; FROM 15337 — same members)

| Member (verbatim, TO line) | In FROM? | Throws (Learn) |
|---|---|---|
| `readonly isValid: boolean;` (19335) | yes (15345) | — |
| `getHiddenHudElements(): HudElement[];` (19344) | yes (15354) | InvalidEntityError |
| `hideAllExcept(hudElements?: HudElement[]): void;` (19353) | yes (15363) | InvalidEntityError |
| `isForcedHidden(hudElement: HudElement): boolean;` (19362) | yes (15372) | InvalidEntityError |
| `resetHudElementsVisibility(): void;` (19371) | yes (15381) | InvalidEntityError |
| `setActionBar(text: (RawMessage \| string)[] \| RawMessage \| string): void;` (19387) | yes (15397) | InvalidEntityError, RawMessageError |
| `setHudVisibility(visible: HudVisibility, hudElements?: HudElement[]): void;` (19404) | yes (15414) | InvalidEntityError |
| `setTitle(title: (RawMessage \| string)[] \| RawMessage \| string, options?: TitleDisplayOptions): void;` (19475) | yes (15487) | ArgumentOutOfBoundsError, InvalidEntityError, RawMessageError |
| `updateSubtitle(subtitle: (RawMessage \| string)[] \| RawMessage \| string): void;` (19515) | yes (15527) | InvalidEntityError, RawMessageError. Works only "if the subtitle was previously displayed via the setTitle method". |

Throw lists come from https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/screendisplay.

```ts
export interface TitleDisplayOptions {         // 25032 (FROM 19723) — the three durations are REQUIRED, in TICKS
    fadeInDuration: number;                    // 25040
    fadeOutDuration: number;                   // 25048
    stayDuration: number;                      // 25057
    subtitle?: (RawMessage | string)[] | RawMessage | string;   // 25063
}
export enum HudElement { PaperDoll = 0, Armor = 1, ToolTips = 2, TouchControls = 3, Crosshair = 4, Hotbar = 5, Health = 6,
  ProgressBar = 7, Hunger = 8, AirBubbles = 9, HorseHealth = 10, StatusEffects = 11, ItemText = 12 }  // 1986 (FROM 1724)
export enum HudVisibility { Hide = 0, Reset = 1 }   // 2006 (FROM 1744) — there is no "Show": Reset returns to default,
                                                    // and an element the player hid in settings stays hidden.
```

- The **title and action bar are not HudElements.**
- Verified in the sibling project (retail): the action bar shows with `hideAllExcept([TouchControls])` and fades after about 3 s, so refresh it every ~40 ticks.
- Hiding `TouchControls` removes the jump and sneak buttons, so always keep it.
- `StatusEffects` hides the night-vision icon, which is useful while the overlay is on.
- `setTitle('')` "Will clear the title". Per verified F4, a title clear does **not** hide the title-bound overlay, so hide it with `"§r"`, never with `''`.

## 6. Where these calls are allowed (restricted-execution)

- Restricted (defer with `system.run`):
  - `world.beforeEvents.itemUse` (22274)
  - `world.beforeEvents.playerLeave` (22312). After the leave the client is gone anyway.
  - Custom-command callbacks (CLAUDE.md / playbook §4).
- Allowed directly:
  - `world.afterEvents.itemUse` (21999), `playerSpawn` (22137), `entityDie` (21831)
  - `system.run*` callbacks
- `ItemCustomComponent.onUse` (around 24120): the typings do not say either way, so wrap it in `system.run`.

## 7. Recipes (2.8.0 signatures only)

```js
import { system, EasingType, HudElement, HudVisibility } from "@minecraft/server";
// FOV zoom — never below 30, never above 110 (throws); no API clear in 2.8.0:
p.camera.setFov({ fov: Math.min(110, Math.max(30, fov)), easeOptions: { easeTime: 0.25, easeType: EasingType.InOutSine } });
p.runCommand("camera @s fov_clear 0.2 linear");            // restore (script bypasses cheats/rights)
// Telephoto tick (CameraSetRotOptions): ray-clamped distance n, head rotation
const h = p.getHeadLocation(), d = p.getViewDirection(), r = p.getRotation();
p.camera.setCamera("filmcam:tele", { location: { x: h.x + d.x * n, y: h.y + d.y * n, z: h.z + d.z * n }, rotation: { x: r.x, y: r.y } });
// HUD: snapshot, then restore only what WE hid (resetHudElementsVisibility() would also undo other packs' / maps' hides)
const ALL = [0,1,2,3,4,5,6,7,8,9,10,11,12];               // explicit: don't rely on reverse-mapping of the native enum
const before = new Set(p.onScreenDisplay.getHiddenHudElements());
p.onScreenDisplay.hideAllExcept([HudElement.TouchControls]);
const ours = ALL.filter(e => e !== HudElement.TouchControls && !before.has(e));   // persist with the session marker
p.onScreenDisplay.setHudVisibility(HudVisibility.Reset, ours);                  // on exit
// Overlay (verified F4 technique): show / hide
p.onScreenDisplay.setTitle(CODE, { fadeInDuration: 0, stayDuration: 36000, fadeOutDuration: 0 });
p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 });
// Shutter blink — 0..1 colours, >= 0.5 s in total or the engine lengthens the hold
p.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 }, fadeTime: { fadeInTime: 0.1, holdTime: 0.1, fadeOutTime: 0.3 } });
```

**Exit and cleanup order** (taken from the sibling spec): `camera.clear()` → `fov_clear` → HUD reset of `ours` → overlay `"§r"` → remove our night vision. Run it on exit, on death (or a non-initial `playerSpawn`), and on every initial spawn, guarded by `isValid` and try/catch.

**Telephoto geometry.** Moving the camera forward N blocks makes a subject D blocks away look D/(D−N) times bigger. A target zoom of m therefore needs N = (1 − 1/m)·D_hit. Combine it with FOV 30 for an extra ~2× instead of pushing the camera further, since cameras far from the player are "not a supported scenario" (Learn intro).

## 8. Pitfalls tsc cannot see
1. **Night vision in the telephoto.** `minecraft:free` drops night vision, so you need a `player_effects` preset.
2. **Audio in the telephoto.** Sounds come from the camera unless the preset sets `"listener": "player"`.
3. **FOV limits.** `setFov` throws outside [30, 110]. Do not call `setFov()` with no `fov` expecting a reset.
4. **Colour scale.** `fade` colours are 0–1. Passing 255 typechecks.
5. **Title durations.** They are ticks, while ease and fade times are seconds. All three durations are required.
6. **Restricted mode.** Calls from before-events and command callbacks throw, so wrap them in `system.run`.
7. **`setDefaultCamera("minecraft:free")` and `setCamera("minecraft:free")` without a location** put the camera at 0,0,0 or at the last override.
8. **Hidden HUD and the camera survive death**, so clear them on death (sibling-verified).
9. **Free-camera input.** Input stays first-person, so a shutter tap can still hit what is in front of the player.

### Uncertainties (view)

- setFov() / setFov({}) with no fov, and fov > 110: does it throw, do nothing, or reset the FOV (an API-only fov_clear)? Cheapest check: a BDS 1.26.30+ script calls each variant on a simulated player inside try/catch and logs the error message. For the reset question, a bedrock-protocol bot logs the camera_instruction packet each call sends.
- Does camera.clear() also clear a custom FOV? And does a custom FOV still apply while minecraft:free or filmcam:tele is active, so FOV 30 can stack with the telephoto? Cheapest check: a bot on BDS logs the camera_instruction packets for setFov → setCamera → clear. The visual effect needs one retail-client frame pair (FOV 30 + free camera vs free camera alone).
- Does the custom FOV survive death/respawn, a rejoin within one server run, and a server restart? There is no getter. Cheapest check: a real-client walk. A bot only shows whether the server re-sends anything. The sibling project verified this for the camera view and the HUD, not for the FOV.
- Which folder casing loads custom presets on Linux BDS (cameras/presets vs Cameras/Presets)? Do 'player_effects': true and 'listener': 'player' load at format_version 1.19.50 without content-log errors? What does setCamera do with an unknown preset id (throw or silent)? Cheapest check: a BDS 1.26.30 smoke with both folder variants; read the content log, call setCamera('filmcam:tele', {location, rotation}) in try/catch, and run /camera @s set filmcam:tele from the console.
- Does night vision render through filmcam:tele with player_effects: true, and stay dark without it, as the docs say? Cheapest check: a retail-client scene at night with the telephoto, two screenshots.
- Do per-tick setCamera calls cause a network_chunk_publisher_update every tick (the sibling project's F7 says setCamera re-centres the publisher)? Is the telephoto smoother with easeOptions {easeTime ~0.1, easeType Linear} than with a snap? Cheapest check: a bot counts the publisher and camera packets per second on BDS. Smoothness needs a retail-client recording.
- What are the defaults when EaseOptions omits easeType or easeTime? Cheapest check: a bot logs the ease fields of camera_instruction for setFov({fov, easeOptions:{easeTime:0.25}}).
- Which TitleDisplayOptions values throw ArgumentOutOfBoundsError (negative, fractional, very large such as 36000 or 2^31)? What happens at runtime when a required duration is missing in JS? Cheapest check: a BDS script loops over the values on a simulated player inside try/catch.
- Does setTitle('') behave like /title clear, leaving the title-bound overlay up as F4 found for clear? Does updateSubtitle restart the title's stay timer or disturb the #hud_title_text_string binding, which would let the subtitle carry zoom and frame-count info? Cheapest check: a retail-client walk with the overlay RP.
- Does getHiddenHudElements()/isForcedHidden() report only elements a script or command forced hidden (not the player's own settings)? Do they work on a SimulatedPlayer? Cheapest check: a BDS script calls hideAllExcept([3]) on a simulated player, then reads both getters and logs them.
- CameraFadeOptions from a script: with any phase over 10 s or colour components over 1.0, does it throw or clamp? Cheapest check: a BDS script in try/catch. The 0.5 s minimum blink needs a retail-client recording.
- Does ItemCustomComponent.onUse run in restricted-execution mode? The typings say nothing. Cheapest check: a BDS simulated player uses the item; onUse probes a harmless setDynamicProperty and setFov in try/catch (the playbook's read-only probe).
- Is the setFov value vertical or horizontal FOV? Is the 1.5×/2× zoom relative to the player's FOV slider, which scripts cannot read? Cheapest check: retail-client screenshots at slider 60 and 90 with setFov 40, then measure a known object's size.

# REFERENCE "input": @minecraft/server 2.8.0, controls and item-use events (Film Camera v0.1)

TO = `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts` (2.8.0). FROM = `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts` (2.1.0). server-ui 2.0.0 is the same package on both sides and has no input members, so nothing changes there.

## Headline
- **Every member in this brief is stable in 2.8.0, and 2.1.0 already had each one with an identical signature.** I diffed each declaration with a script. The only changes are in doc comments: "can't be called in read-only mode" became "can't be called in restricted-execution mode", and `HotbarEventOptions.allowedSlots` gained `Bounds: [0, 8]`.
- **The stable package has no beta members** (no "beta" text anywhere in the 2.8.0 typings).
- **Checked with tsc.** I wrote a probe that uses all of the APIs below. Against TO it compiles with 0 errors. Against FROM it gets 7 errors, all on members that are new in 2.8.0: `ControlScheme`, `EntitySwingSource`, `HeldItemOption`, `playerSwingStart`, `get/setControlScheme`. The probe is `/private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-input/tc/probe.js`, with `tsconfig.json` (TO) and `tsconfig.from.json` (FROM). It also confirms three typings facts (`@ts-expect-error`):
  - `InputButton` has no `Use` member.
  - The item custom-component hook `onReleaseUse` is not in 2.8.0 stable. Microsoft Learn marks it pre-release: https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/itemcustomcomponent
  - `ItemUseBeforeEvent.itemStack` can be assigned (it is not readonly).

**Legend:**
- **R**: readonly property.
- **EE**: the typings say "can be called / read in early-execution mode".
- **RX**: "can't be called / edited in restricted-execution mode". You cannot use it inside a before-event callback; defer it with `system.run`.
- **F:** the line number in FROM.

## 1. Enums
| Enum | TO line | Members (verbatim) | F: |
|---|---|---|---|
| `export enum ButtonState` | 190 | `Pressed = 'Pressed'`, `Released = 'Released'` | 119 |
| `export enum InputButton` | 2029 | `Jump = 'Jump'` (2036), `Sneak = 'Sneak'` (2048) | 1767 |
| `export enum InputMode` | 2054 | `Gamepad` 2060, `KeyboardAndMouse` 2066, `MotionController` 2072, `Touch` 2078 | 1792 |
| `export enum InputPermissionCategory` | 2087 | `Camera = 1` 2093, `Movement = 2` 2101, `LateralMovement = 4` 2109, `Sneak = 5` 2116, `Jump = 6` 2123, `Mount = 7` 2129, `Dismount = 8` 2138, `MoveForward = 9` 2144, `MoveBackward = 10` 2150, `MoveLeft = 11` 2156, `MoveRight = 12` 2162 | 1825 |

Notes on the enums:
- **Sneak on touch is a pulse.** The doc for `InputButton.Sneak` (2037-2047) says: on touch it is "only be pressed for 1 tick or less and then it will be released immediately", and "Dismounting a horse or exiting a boat will not send a Sneak button change event".
- **Movement implies the others.** The doc for `Movement` (2096-2100) says disabling it "is equivalent to disabling jump, sneak, lateral movement, mount, and dismount".
- **Leave `Camera` (1) enabled.** The viewfinder needs head rotation, and the telephoto mode depends on it (verified fact F3).
- There is no category 3. The network lock bits are `1 << category` (Movement 4, Sneak 32, Jump 64), verified in the sibling V-Cams project: `/Users/alex/Dev/minecraft-security-cams/CLAUDE.md:223-225`.

## 2. Player / Entity members
| Signature (verbatim) | TO line | Notes | F: |
|---|---|---|---|
| `readonly inputInfo: InputInfo;` | 16386 | R. No throws note on the getter; the members of `InputInfo` throw. | 12954 |
| `readonly inputPermissions: PlayerInputPermissions;` | 16392 | R | 12960 |
| `selectedSlotIndex: number;` | 16464 | Writable, RX. The typings give no range or throws. Hotbar is 0–8 (see the `HotbarEventOptions` bounds). | 13025 |
| `isSneaking: boolean;` (on `Entity`) | 8519 | Writable, RX for writes; reading is not restricted. | 6827 |
| `readonly isJumping: boolean;` | 16422 | R, "@throws". True while jump is held. | 12990 |
| `getControlScheme(): ControlScheme;` | 16540 | **New since 2.1.0.** Throws `InvalidEntityError`. | — |
| `setControlScheme(controlScheme?: ControlScheme): void;` | 16785 | **New.** RX. No argument resets to the camera's default. Throws `InvalidArgumentError` if the current camera does not allow the scheme. | — |
| `export enum ControlScheme` | 281 | **New.** `CameraRelative`, `CameraRelativeStrafe`, `LockedPlayerRelativeStrafe`, `PlayerRelative`, `PlayerRelativeStrafe` | — |

Microsoft Learn says the default scheme for every built-in preset, `minecraft:free` included, is "locked player relative strafe" (https://learn.microsoft.com/en-us/minecraft/creator/documents/controlschemes). That matches F3 (swipes still rotate the player during telephoto). Leave the scheme alone, and call `setControlScheme()` only to undo a change.

## 3. `export class InputInfo` (TO 13361, F: 10894)
- `readonly lastInputModeUsed: InputMode;` (13373). R. Throws `EngineError`, `InvalidEntityError`.
- `readonly touchOnlyAffectsHotbar: boolean;` (13383). R. Throws `InvalidEntityError`. Its doc says only "Whether the player touch input only affects the touchbar or not." The meaning is unclear (see uncertainties).
- `getButtonState(button: InputButton): ButtonState;` (13391). Throws `EngineError`, `InvalidEntityError`. Microsoft Learn: "If a player presses and releases a button really fast this may not ever be set to true. To capture all button state changes, use PlayerButtonInputAfterEvent" (https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/inputinfo).
- `getMovementVector(): Vector2;` (13397). Throws `InvalidEntityError`. `Vector2 {x, y}` is at 25069. No range is documented.

None of these four has an RX note, so by the typings they may be read inside before-events (unverified).

## 4. `export class PlayerInputPermissions` (TO 17580, F: 14049)
- `isPermissionCategoryEnabled(permissionCategory: InputPermissionCategory): boolean;` (17590). **RX even though it is a read.** Throws.
- `setPermissionCategory(permissionCategory: InputPermissionCategory, isEnabled: boolean): void;` (17600). RX. Throws.

The `/inputpermission` command takes the same categories in snake_case (`movement`, `lateral_movement`, `move_forward`, …). It needs cheats and Game Directors level: https://learn.microsoft.com/en-us/minecraft/creator/commands/commands/inputpermission

## 5. Button input
| Item | TO line | F: |
|---|---|---|
| `readonly playerButtonInput: PlayerButtonInputAfterEventSignal;` on `WorldAfterEvents` (EE property; doc: "fires when an InputButton state is changed") | 22032 | 17409 |
| `export class PlayerButtonInputAfterEvent`: `readonly button: InputButton;` 17097, `readonly newButtonState: ButtonState;` 17103, `readonly player: Player;` 17109 | 17090 | 13565 |
| `subscribe(callback: (arg0: PlayerButtonInputAfterEvent) => void, options?: InputEventOptions): (arg0: PlayerButtonInputAfterEvent) => void;` (RX + EE) | 17127 | 13590 |
| `unsubscribe(callback: (arg0: PlayerButtonInputAfterEvent) => void): void;` (RX + EE) | 17141 | |
| `export interface InputEventOptions { buttons?: InputButton[]; state?: ButtonState; }` (fields at 24006 and 24013) | 23999 | 18950 |

## 6. Input-mode and permission-change events (stable, all in FROM)
- `readonly playerInputModeChange: PlayerInputModeChangeAfterEventSignal;` (22068, EE; F: 17445).
  - Event class at 17466: `readonly newInputModeUsed: InputMode;` (17473), `readonly player: Player;`, `readonly previousInputModeUsed: InputMode;` (17485).
  - `subscribe(callback: (arg0: PlayerInputModeChangeAfterEvent) => void): (arg0: PlayerInputModeChangeAfterEvent) => void;` (17503, RX + EE). No options.
- `readonly playerInputPermissionCategoryChange: PlayerInputPermissionCategoryChangeAfterEventSignal;` (22076, EE; F: 17453).
  - Event class at 17523: `readonly category: InputPermissionCategory;` (17530), `readonly enabled: boolean;` (17536), `readonly player: Player;`.
  - `subscribe(callback: (arg0: PlayerInputPermissionCategoryChangeAfterEvent) => void): (arg0: PlayerInputPermissionCategoryChangeAfterEvent) => void;` (17561, RX + EE).

## 7. Hotbar
- `readonly playerHotbarSelectedSlotChange: PlayerHotbarSelectedSlotChangeAfterEventSignal;` (22060, EE; F: 17437).
- `export class PlayerHotbarSelectedSlotChangeAfterEvent` (17398; F: 13867):
  - `readonly itemStack?: ItemStack;` 17405 (the item in the new slot)
  - `readonly newSlotSelected: number;` 17411
  - `readonly player: Player;` 17417
  - `readonly previousSlotSelected: number;` 17423
- `subscribe(callback: (arg0: PlayerHotbarSelectedSlotChangeAfterEvent) => void, options?: HotbarEventOptions): (arg0: PlayerHotbarSelectedSlotChangeAfterEvent) => void;` (17446, RX + EE).
- `export interface HotbarEventOptions { allowedSlots?: number[]; }` (23983; field at 23991 "Bounds: [0, 8]"; F: 18934).
- Related, also in FROM: `readonly playerInventoryItemChange` (22101). Its event (17923) has `beforeItemStack?`, `inventoryType`, `itemStack?`, `player`, `slot`. It catches the camera leaving the selected slot without a slot change (dropped, moved, cleared).

## 8. Item-use events (all stable; all in FROM with identical shape)
| Signal property (EE) | TO line | Event class (TO line): fields verbatim | `subscribe` line (RX + EE) | F: |
|---|---|---|---|---|
| `WorldBeforeEvents.itemUse: ItemUseBeforeEventSignal` | 22274 | `ItemUseBeforeEvent extends ItemUseAfterEvent` (15301): `cancel: boolean;` 15308 | 15329. Its callback "is called with restricted-execution privilege" | 17625 |
| `WorldAfterEvents.itemUse: ItemUseAfterEventSignal` | 21999 | `ItemUseAfterEvent` (15254): `itemStack: ItemStack;` 15261 (**not readonly**), `readonly source: Player;` 15267 | 15284 | 17376 |
| `itemStartUse: ItemStartUseAfterEventSignal` | 21960 | `ItemStartUseAfterEvent` (14965): `readonly itemStack: ItemStack;` 14972, `readonly source: Player;` 14978, `readonly useDuration: number;` 14985 | 15004 | 17337 |
| `itemStopUse: ItemStopUseAfterEventSignal` | 21980 | `ItemStopUseAfterEvent` (15091): `readonly itemStack?: ItemStack;` 15100 (undefined after a dimension teleport), `readonly source: Player;` 15106, `readonly useDuration: number;` 15113 | 15133 | 17357 |
| `itemReleaseUse: ItemReleaseUseAfterEventSignal` | 21952 | `ItemReleaseUseAfterEvent` (14380): `readonly itemStack?: ItemStack;` 14387, `readonly source: Player;` 14393, `readonly useDuration: number;` 14400 | 14419 | 17329 |
| `itemCompleteUse: ItemCompleteUseAfterEventSignal` | 21943 | `ItemCompleteUseAfterEvent` (13624): `readonly itemStack: ItemStack;` 13631, `readonly source: Player;` 13637, `readonly useDuration: number;` 13644 | 13663 | 17320 |

Every `subscribe` above has the form `subscribe(callback: (arg0: X) => void): (arg0: X) => void;` and none takes options.

- **The `useDuration` field** is documented the same way in all four use events: "the time, in ticks, for the remaining duration left before the charge completes its cycle."
- **Start/Stop/Release/Complete need a use duration.** They are documented for "chargeable" items. For a custom item that means `minecraft:use_modifiers` with `use_duration` (seconds, format ≥ 1.20.50; renamed from `chargeable`): https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_use_modifiers
  - The same page lists a new `start_using` field that needs format 1.26.30. Its text says `on_attack`, but its choices table says `if_first`, so the page contradicts itself.
- **The class doc for `ItemUseAfterEvent` is a stale copy-paste.** It says "used on a block … triggers an entity interaction". The world-property doc (21994) says "fires when an item is successfully used by a player".
- **Adjacent, unchanged:** the item custom component (`ItemCustomComponent`, 24073) has `onUse?` (24119) and `onCompleteUse?` (24091). Registering it needs `system.beforeEvents.startup`.

## 9. Adjacent members new since 2.1.0 (stable in 2.8.0)
- **Swing event:** `WorldAfterEvents.playerSwingStart: PlayerSwingStartAfterEventSignal` (22143, EE).
  - Event (18253): `readonly heldItemStack?: ItemStack;` 18261, `readonly player: Player;` 18267, `readonly swingSource: EntitySwingSource;` 18274.
  - `subscribe(callback: (arg0: PlayerSwingStartAfterEvent) => void, options?: PlayerSwingEventOptions): (arg0: PlayerSwingStartAfterEvent) => void;` (18295, RX + EE).
  - `PlayerSwingEventOptions { heldItemOption?: HeldItemOption; swingSource?: EntitySwingSource; }` (24366).
  - `EntitySwingSource` (1490) members: `Attack`, `Build`, `DropItem`, `Event`, `Interact`, `Mine`, `None`, `ThrowItem`, `UseItem`. `HeldItemOption` (1971): `AnyItem`, `NoItem`.
- **Cancellable hurt:** `WorldBeforeEvents.entityHurt` (22240). `EntityHurtBeforeEvent` has `cancel`, writable `damage`, `damageSource`, `hurtEntity`. It can cancel hits from a player who is in the viewfinder; in 2.1.0 attacks could not be cancelled.
- **Batch writes:** `ContainerSlot.setDynamicProperties(values: Record<string, boolean | number | string | Vector3 | undefined>): void;` (6987, new). `setDynamicProperty` (7006) existed before. The held item's slot comes from `EntityEquippableComponent.getEquipmentSlot(equipmentSlot: EquipmentSlot): ContainerSlot;` (10258). This writes the camera's state without copying 32 KB photo strings back with `setItem`.

## 10. Item JSON for the camera (Microsoft Learn)
- `"minecraft:interact_button": true | "<lang key>"` shows the touch use button. Learn: "A boolean or string that determines if the interact button is shown in touch controls, and what text is displayed on the button." https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_interact_button. V-Cams verified on retail that a custom lang key renders.
- `"minecraft:max_stack_size": 1` (format ≥ 1.20.10) is required, because item dynamic properties fail on stackable items. https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_max_stack_size
- An optional shutter cooldown: `"minecraft:cooldown": {"category": "...", "duration": <s>}`. Its `type` field needs format ≥ 1.21.130 (https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_cooldown). It pairs with `Player.startItemCooldown(cooldownCategory: string, tickDuration: number): void;` (16900, RX, Bounds [0, 32767]) and `getItemCooldown(cooldownCategory: string): number;` (16558).
- **Do not add `minecraft:use_modifiers` for tap-to-aim.** It turns the use into a hold, with slowdown and the Start/Stop events, and its effect on `itemUse` is unverified.

## 11. What tsc can't see: coding rules for the viewfinder
1. **Subscribe at module top level.** All the signals above allow subscribing in early execution. Touch players and locks only after `worldLoad` (`main.js` already fails closed until then).
2. **Defer writes from before-events.** Inside the `beforeEvents.itemUse` / `playerInteractWith*` callbacks, set only `cancel` and record into Maps. Run `setPermissionCategory`, `isPermissionCategoryEnabled` (a read, but RX), `selectedSlotIndex =`, `isSneaking =`, `setControlScheme`, `startItemCooldown` and slot writes through `system.run`.
3. **Handle all three paths for one press.**
   - The same press reaches the script as `afterEvents.itemUse` when the player uses the item in the air or taps the touch interact button.
   - Aimed at a block within reach, it arrives as `beforeEvents.playerInteractWithBlock` instead (17694: `block`, `blockFace`, `cancel`, `faceLocation`, `isFirstEvent`, `itemStack?`, `player`), never `itemUse`. This is verified in the playbook §4: `/Users/alex/.claude/skills/bedrock-addon-pipeline/references/pipeline.md:189-190`.
   - Aimed at a mob, it plausibly arrives as `beforeEvents.playerInteractWithEntity` (17852: `cancel`, `itemStack?`, `player`, `target`; no `isFirstEvent`).
   - While the player is in the viewfinder, cancel those interactions when the held item is `filmcam:camera`, and treat them as the shutter. Otherwise a chest, door or villager reacts.
   - Outside the viewfinder, deciding which blocks the camera takes over is a product choice. The darkroom table and photo frame should keep their own UI.
4. **Debounce presses.** `itemUse` has no `isFirstEvent`.
   - A tap is a new press only if at least ~10 ticks passed since the player's last one (the playbook pattern). For block taps, use `isFirstEvent` or the same tick gap; simulated players always send `false`.
   - Ignore shutter presses for ~10 ticks after entering the viewfinder, so the press that aimed does not also fire the shutter.
5. **Exit on Sneak.**
   - Subscribe with `{ buttons: [InputButton.Sneak], state: ButtonState.Pressed }`. Do not poll `getButtonState`: a touch sneak is a 1-tick pulse.
   - V-Cams verified on retail 1.26.70.3 (touch) that with Movement + Jump + Sneak locked, sneak still fires Pressed + Released in the same tick, and jump fires Pressed then Released 3 ticks later (`minecraft-security-cams/CLAUDE.md:178-181`). Jump makes a natural second exit.
   - Refuse to aim while riding: dismounting sends no Sneak event (typings 2045-2046).
6. **"Sneak + Use = camera menu".** Touch sneak is a toggle and its button state is a 1-tick pulse. At use time, test `player.isSneaking`, not `getButtonState(Sneak)`.
7. **Lock movement without disturbing other add-ons.**
   - Lock `Movement` (2) only if `isPermissionCategoryEnabled` says it is enabled. Record exactly what you locked in a versioned player dynamic-property marker (requirement R11) and restore exactly that. Never unlock blindly: other add-ons and adventure maps set their own locks.
   - V-Cams verified that locks survive death and respawn but not a rejoin or a server restart, so restore and clear the lock on death, dimension change, game-mode change, and on spawn when the marker is present.
   - Optional: use `playerInputPermissionCategoryChange` to notice when someone else (for example `/inputpermission`) re-enables movement mid-viewfinder.
8. **Read the joystick for zoom and mode.**
   - Poll `getMovementVector()` every 1–2 ticks for viewers only. It reads the stick while Movement is locked: V-Cams retail, touch, free camera, forward y≈+0.73, **left x≈+0.77, right x≈−0.76** (`minecraft-security-cams/CLAUDE.md:203-204`).
   - So "mode ←" is x > +t. Touch never reaches 1.0, so use thresholds around 0.5 with hysteresis (re-arm below ~0.25), and step once per push.
   - Check `player.isValid` first: the getters throw `InvalidEntityError` after the player leaves.
9. **Exit when the camera leaves the hand.** Use `playerHotbarSelectedSlotChange`, plus `playerInventoryItemChange` or a mainhand `typeId` check every few ticks for viewers as a safety net.
   - If you choose to pin the slot instead, set `selectedSlotIndex` back in the after-event, which is not restricted. Guard against re-entry, because it is unknown whether a script set fires the event.
   - Before any `system.run` slot write, re-check that `slot.typeId === "filmcam:camera"`: the slot may hold a different item by then.
10. **Hints per device.** Choose actionbar hint lang keys from `inputInfo.lastInputModeUsed` and refresh them on `playerInputModeChange`. The getter can throw `EngineError`, so wrap it in try and fall back to neutral wording.
11. **Do not mutate `ev.itemStack`** (writable in the typings). It is a copy, and assigning to it is undocumented. Write the camera's state (frames left, film) through `getEquipmentSlot(EquipmentSlot.Mainhand)` → `setDynamicProperty` / `setDynamicProperties` inside `system.run`.

Minimal wiring (compiles against TO; see probe.js):
```js
world.afterEvents.playerButtonInput.subscribe(onSneak, { buttons: [InputButton.Sneak], state: ButtonState.Pressed });
world.afterEvents.itemUse.subscribe(onUseAir);                       // air + touch interact button
world.beforeEvents.playerInteractWithBlock.subscribe(onUseBlock);    // same press aimed at a block: cancel + treat as press
world.beforeEvents.playerInteractWithEntity.subscribe(onUseEntity);
world.afterEvents.playerHotbarSelectedSlotChange.subscribe(onSlot);
world.afterEvents.playerInputModeChange.subscribe(onMode);
// enter (outside restricted mode):
const ip = p.inputPermissions;
const lock = ip.isPermissionCategoryEnabled(InputPermissionCategory.Movement);
if (lock) ip.setPermissionCategory(InputPermissionCategory.Movement, false); // remember `lock` in the marker
```

### Uncertainties (input)

- Does afterEvents.itemUse repeat while RMB is held or the touch interact button is long-pressed, for a plain non-stackable custom item with no use_modifiers? Typings and docs are silent and itemUse has no isFirstEvent. Bots cannot hold a button (they send discrete inventory_transaction packets). Cheapest: the retail scene (Android 1.26.70.3) with a script that logs system.currentTick on each itemUse during one long press; ask the owner for one RMB hold on Windows.
- Does itemUse (and the touch interact button) still fire with InputPermissionCategory.Movement locked, and while a minecraft:free telephoto camera is active? Is the interact button visible after onScreenDisplay.hideAllExcept([HudElement.TouchControls])? Locks and the camera act on the client, so headless runs cannot settle this. Cheapest: one retail-scene walk that logs itemUse and playerInteractWithBlock in FOV mode and in telephoto mode.
- With ONLY Movement locked (as in spikes/stage0/render), does sneak still fire playerButtonInput Pressed, and does the touch sneak toggle (player.isSneaking) flip while locked? V-Cams verified only the Movement+Jump+Sneak lock. Cheapest: the retail scene, with a script that logs playerButtonInput and isSneaking every tick while only Movement is locked.
- getMovementVector values on keyboard and gamepad (±1? diagonals normalized? same sign convention, left = +x?). Do bots' player_auth_input raw_move_vector / move_vector / analogue_move_vector feed InputInfo.getMovementVector? Only touch values are verified (V-Cams). Cheapest headless check: a bot on BDS 1.26.66.1 sets raw_move_vector {x:1,z:0} (then move_vector, then analogue_move_vector) for 20 ticks each while a script logs getMovementVector() and lastInputModeUsed per tick. If the bot does not feed it, ask the owner for a 10-second W/A/S/D log on Windows.
- What do lastInputModeUsed and touchOnlyAffectsHotbar report for bots (player_auth_input input_mode 'touch' vs 'mouse', interaction_model 'classic'/'touch'/'crosshair') and for simulated players (value or throw)? The doc text for touchOnlyAffectsHotbar does not say what the flag means. Cheapest: the same bot run, cycling input_mode and interaction_model every 40 ticks and logging both properties, plus one E2E line for a simulated player.
- Does a script's own setPermissionCategory fire playerInputPermissionCategoryChange? (This decides whether a watcher can tell our changes from foreign ones.) Cheapest: BDS 1.26.66.1 with a bot or simulated player; the script toggles Movement and logs the events; then run `/inputpermission set <bot> movement enabled` from the console and compare.
- Does playerHotbarSelectedSlotChange fire when a script sets player.selectedSlotIndex, or on SimulatedPlayer.setItem(stack, slot, true)? Do out-of-range or non-integer values (9, -1, 2.5) throw or clamp? Cheapest: one headless E2E test with a simulated player that logs the event and catches errors.
- Inside a beforeEvents.itemUse callback (restricted execution), are inputInfo.getMovementVector / getButtonState / lastInputModeUsed and player.isSneaking readable (the typings carry no RX note), and does isPermissionCategoryEnabled throw (the typings mark it RX)? Cheapest: an E2E test with a simulated player that calls useItemInSlot on the camera and wraps each call in try/catch inside the before-event.
- For a custom item WITH minecraft:use_modifiers {use_duration} but no food or shooter: do itemStartUse / itemStopUse / itemReleaseUse / itemCompleteUse fire? Which useDuration values do they carry (remaining ticks or elapsed)? Does itemUse also fire, and when? Only needed if a hold-to-aim variant is considered. Cheapest: BDS with a simulated player, useItemInSlot then stopUsingItem() after N ticks. The Learn page warns that item use events may not fire the same way for simulated players, so confirm once with a real client or a bot release_item transaction.
- Which EntitySwingSource does playerSwingStart report for a touch tap, RMB use (UseItem?) and an attack, and does it duplicate itemUse? This matters only if attack/swing is used as an extra viewfinder input. Cheapest: a retail-scene log of swingSource for each gesture.
- minecraft:use_modifiers start_using: Microsoft Learn contradicts itself ('on_attack' in the text, 'if_first' in the choices table; format ≥ 1.26.30). Do not use it until a BDS 1.26.66.1 content-log check shows which value loads without errors.

# Lifecycle reference: state restore and safety nets, @minecraft/server 2.8.0

**Sources.** TO = `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts` (2.8.0). FROM = `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts` (2.1.0). Line numbers are given as "TO Lnnnn / FROM Lnnnn"; "new" means the member is absent from the FROM typings.

**Stability.** Both are stable (non-beta) packages: `grep -c '@beta'` and `grep -c '@rc'` both return 0 in TO. Everything below is stable.

**Server-ui.** server-ui stays at 2.0.0 with the same file, so it is not affected here.

**Typecheck.** `npm run typecheck` passes. A probe written against these signatures typechecks against TO: `/private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-lifecycle/lifecycle_probe.js` (its tsconfig is in the same folder).

## 0. Execution privileges (what tsc can't see)

### Terminology
- FROM says "read-only mode" (343 hits). TO says "restricted-execution mode" (459 hits).
- They are the same thing. MS Learn: *"we used 'read only' to mean restricted execution"*, https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/execution-privilege.
- One old wording is left in TO: `World.beforeEvents` (TO L21259) says *"Event callbacks are called immediately. Event callbacks are executed in read-only mode."*
- `World.afterEvents` (TO L21222 / FROM L16712) says *"called in a deferred manner. Event callbacks are executed in read-write mode."*

### Which callbacks run in restricted mode
- **Restricted:** every `world.beforeEvents.*` callback, custom-command callbacks (MS Learn, same page), and `system.beforeEvents.shutdown`. The shutdown callback is documented as *"This closure is called with restricted-execution privilege"* (TO L19863-19875).
- **Early-execution privilege:** `system.beforeEvents.startup`.
- **Full API (read-write):** after-events, `system.run*` and jobs.

### The typings under-annotate
- Every `subscribe`/`unsubscribe` below is marked *"This function can't be called in restricted-execution mode. / This function can be called in early-execution mode."* So: subscribe at module top level, never inside a before-event.
- `Entity/World.setDynamicProperty` carry **no** restricted note. Yet this project's E2E harness relies on `world.setDynamicProperty` throwing in read-only mode, as a probe at `tests/e2e/scripts/e2e_tests.js:97-101`.
- So treat any un-annotated write as "may throw in restricted mode".
- Annotated as forbidden in restricted mode (TO): `addEffect` L8662, `removeEffect` L9334, `Camera.clear` L6091, `setCamera` L6123, `setFov` L6155, `PlayerInputPermissions.setPermissionCategory` L17600 and `isPermissionCategoryEnabled` L17590, `ScreenDisplay.setTitle` L19475, `Entity.runCommand` L9393, `Player.setGameMode` L16796.
- Reads (`getEffect`, `getDynamicProperty`, `getGameMode`) carry no restricted note.

## 1. Effects (night vision)

| Member (verbatim, TO) | TO / FROM | Notes |
|---|---|---|
| `addEffect(effectType: EffectType \| string, duration: number, options?: EntityEffectOptions): Effect \| undefined;` | L8662 / L6971 | Not in restricted mode. TO adds `Bounds: [1, 20000000]` (L8604); its prose still says "[0, 20000000]", and FROM has only the prose. **Duration 0 is out of bounds in 2.8.0**: use `removeEffect`. The max is about 11.6 days; there is no "infinite". The `@returns` text says *"Returns nothing if the effect was added or updated successfully"*, which contradicts the signature, so read the effect back with `getEffect`. Throws `ArgumentOutOfBoundsError`, `InvalidArgumentError`, `InvalidEntityError`. "Adds or updates." |
| `getEffect(effectType: EffectType \| string): Effect \| undefined;` | L9053 / L7311 | `undefined` = not present. Throws `InvalidArgumentError` for an unknown effect id. |
| `getEffects(): Effect[];` | L9064 / L7322 | |
| `removeEffect(effectType: EffectType \| string): boolean;` | L9334 / L7595 | Not in restricted mode. `false` = was not present. |
| `class Effect` (`private constructor();`) | L8101 / L6486 | Fields: `readonly amplifier: number;` L8111, `readonly displayName: string;` L8118, `readonly duration: number;` L8128 (doc: *"Gets the entire specified duration, in ticks"*), `readonly isValid: boolean;` L8135, `readonly typeId: string;` L8142. All except `isValid` "can throw": read them at once, never keep an `Effect`. **There is no `showParticles`/ambient field**, so a player's potion can't be re-added with its original particle flag. |
| `interface EntityEffectOptions { amplifier?: number; showParticles?: boolean; }` | L23215 (L23221, L23227) / L18333 | Unchanged. |
| `class EffectType { getName(): string; }` | L8270 (L8279) / L6649 | |
| `static get(identifier: string): EffectType \| undefined;` and `static getAll(): EffectType[];` on `EffectTypes` | L8300, L8310 / class L6665 | Not in restricted mode. |

### Effect events
- **`world.beforeEvents.effectAdd: EffectAddBeforeEventSignal`** (TO L22228 / FROM L17599)
  - Its doc is wrong: *"triggered after an event has been added"*.
  - `subscribe(callback: (arg0: EffectAddBeforeEvent) => void): (arg0: EffectAddBeforeEvent) => void;` (L8250 / L6631). **No filter options**: it fires for every entity in the world, so bail out early on `ev.entity.typeId !== "minecraft:player"`.
  - `EffectAddBeforeEvent` (L8202 / L6587): `cancel: boolean;` L8209, `duration: number;` L8215 (writable), `readonly effectType: string;` L8221, `readonly entity: Entity;` L8227.
  - There is **no amplifier** field. The callback is restricted.
- **`world.afterEvents.effectAdd: EffectAddAfterEventSignal`** (TO L21807 / FROM L17228)
  - `subscribe(callback: (arg0: EffectAddAfterEvent) => void, options?: EntityEventOptions,): (arg0: EffectAddAfterEvent) => void;` (L8181 / L6566).
  - `EffectAddAfterEvent` (L8149 / L6534): `readonly effect: Effect;` L8156, `readonly entity: Entity;` L8162.
- **`interface EntityEventOptions`** (L23234 / L18352): `entities?: Entity[];` L23241, `entityTypes?: string[];` L23248.
  - Use `{ entityTypes: ["minecraft:player"] }`. `entities` is a snapshot taken at subscribe time, so later joiners are missed.
- **No effect-remove event exists in either version** (grep `effectRemove` = 0).
  - Milk, death, a totem and `/effect clear` remove our night vision silently.
  - Detect it by polling `getEffect("night_vision")` on every refresh.

## 2. Player and entity lifecycle events

Shared notes:
- Every signal below can be subscribed in early execution and can't be subscribed in restricted mode.
- After-event callbacks are deferred and read-write.
- Before-event callbacks are restricted (*"This closure is called with restricted-execution privilege"*).

| Event | TO / FROM | Signature and fields (verbatim) | Notes |
|---|---|---|---|
| `world.afterEvents.playerSpawn` | L22137 / L17514 | `subscribe(callback: (arg0: PlayerSpawnAfterEvent) => void): (arg0: PlayerSpawnAfterEvent) => void;` L18236 / L14687. Fields: `initialSpawn: boolean;` L18209, `player: Player;` L18217 | Doc L18220-18222: *"spawned (or re-spawned after death) and fully ready within the world"*. `initialSpawn` = after join; `false` = respawn. No options. The fields are not `readonly` but *"can't be edited in restricted-execution mode"*. |
| `world.afterEvents.playerJoin` | L22111 / L17488 | `readonly playerId: string;` L18007, `readonly playerName: string;` L18013 | No `Player` object. Use `playerSpawn` instead. |
| `world.beforeEvents.playerLeave` | L22312 / L17663 | `subscribe(callback: (arg0: PlayerLeaveBeforeEvent) => void): (arg0: PlayerLeaveBeforeEvent) => void;` L18131 / L14584. `readonly player: Player;` L18108 | Restricted: `removeEffect`, `camera.clear`, `setTitle`, `setPermissionCategory` and `runCommand` are all forbidden here. **Leave-time cleanup is impossible.** Only read the player and drop in-memory state. |
| `world.afterEvents.playerLeave` | L22119 / L17496 | `subscribe(callback: (arg0: PlayerLeaveAfterEvent) => void): (arg0: PlayerLeaveAfterEvent) => void;` L18083 / L14540. `readonly playerId: string;` L18058, `readonly playerName: string;` L18064 | `playerId` equals the old `player.id`. Use it to clean Maps. |
| `world.afterEvents.entityDie` | L21831 / L17236 | `subscribe(callback: (arg0: EntityDieAfterEvent) => void, options?: EntityEventOptions,): (arg0: EntityDieAfterEvent) => void;` L10156 / L8296. `readonly damageSource: EntityDamageSource;` L10124, `readonly deadEntity: Entity;` L10130 | Filter `{ entityTypes: ["minecraft:player"] }`. |
| `world.afterEvents.entityHurt` | L21871 / L17270 | `subscribe(callback: (arg0: EntityHurtAfterEvent) => void, options?: EntityHurtAfterEventOptions,): (arg0: EntityHurtAfterEvent) => void;` L10790. `readonly damage: number;` L10759, `readonly damageSource: EntityDamageSource;` L10766, `readonly hurtEntity: Entity;` L10772 | **Options type changed**: FROM L8740 took `EntityEventOptions`. `EntityHurtAfterEventOptions` (new, L23411) is a superset: `allowedDamageCauses?: EntityDamageCause[];` L23418, `entities?: Entity[];` L23425, `entityFilter?: EntityFilter;` L23432, `entityTypes?: string[];` L23439. Code that is source-compatible with both versions uses `entityTypes` only. |
| `world.beforeEvents.entityHurt` (**new**) | L22240 / — | `subscribe(callback: (arg0: EntityHurtBeforeEvent) => void, options?: EntityHurtBeforeEventOptions,): (arg0: EntityHurtBeforeEvent) => void;` L10853. `cancel: boolean;` L10811, `damage: number;` L10817, `readonly damageSource: EntityDamageSource;` L10824, `readonly hurtEntity: Entity;` L10830. Options (L23446): `allowedDamageCauses?` L23453, `entityFilter?` L23460 | Restricted. Not needed for "hurt, so lower the camera"; the after-event suffices. |
| `interface EntityDamageSource` | L23162 / L18280 | `cause: EntityDamageCause;` L23168, `damagingEntity?: Entity;` L23174, `damagingProjectile?: Entity;` L23180 | |
| `world.afterEvents.playerDimensionChange` | L22040 / L17417 | `subscribe(callback: (arg0: PlayerDimensionChangeAfterEvent) => void,): (arg0: PlayerDimensionChangeAfterEvent) => void;` L17226 / L13701. `readonly fromDimension: Dimension;` L17182, `readonly fromLocation: Vector3;` L17188, `readonly player: Player;` L17194, `readonly toDimension: Dimension;` L17200, `readonly toLocation: Vector3;` L17207 | No options. |
| `world.afterEvents.playerGameModeChange` | L22052 / L17429 | `subscribe(callback: (arg0: PlayerGameModeChangeAfterEvent) => void): (arg0: PlayerGameModeChangeAfterEvent) => void;` L17310 / L13785. `readonly fromGameMode: GameMode;` L17279, `readonly player: Player;` L17285, `readonly toGameMode: GameMode;` L17291 | |
| `world.beforeEvents.playerGameModeChange` | L22288 / L17639 | `subscribe(callback: (arg0: PlayerGameModeChangeBeforeEvent) => void,): (arg0: PlayerGameModeChangeBeforeEvent) => void;` L17376 / L13847. `cancel: boolean;` L17335, `readonly fromGameMode: GameMode;` L17341, `readonly player: Player;` L17347, `toGameMode: GameMode;` L17353 | Restricted. |

**Enums.**
- `enum GameMode` (L1630 / L1387): `Adventure = 'Adventure'`, `Creative = 'Creative'`, `Spectator = 'Spectator'`, `Survival = 'Survival'`.
- `enum InputPermissionCategory` (L2087 / L1825): `Camera = 1, Movement = 2, LateralMovement = 4, Sneak = 5, Jump = 6, Mount = 7, Dismount = 8, MoveForward = 9, MoveBackward = 10, MoveLeft = 11, MoveRight = 12`.
- Both are unchanged between versions.

## 3. Player dynamic properties (the marker)

`Player extends Entity` (TO L16348 / FROM L12916) and has no overrides, so it inherits all of these. None is annotated restricted, but see §0.
- `getDynamicProperty(identifier: string): boolean | number | string | Vector3 | undefined;` L9008 / L7266
- `getDynamicPropertyIds(): string[];` L9020 / L7278
- `getDynamicPropertyTotalByteCount(): number;` L9034 / L7292
- `setDynamicProperty(identifier: string, value?: boolean | number | string | Vector3): void;` L9424 / L7669. `undefined` removes the property. Throws `ArgumentOutOfBoundsError`, `InvalidEntityError`.
- **New:** `setDynamicProperties(values: Record<string, boolean | number | string | Vector3 | undefined>): void;` L9408. Not on Entity, World or ItemStack in FROM. Also new on `World` (L21646) and `ItemStack` (L14903).
- `clearDynamicProperties(): void;` L8844 / L7139. **Never use it in restore**: it wipes every property this pack keeps on the player.
- World: `getDynamicProperty` L21447 / L16913, `getDynamicPropertyIds` L21456 / L16922, `getDynamicPropertyTotalByteCount` L21464 / L16930, `setDynamicProperty` L21725 / L17162.
- Properties are scoped to the BP header uuid (never change it; see CLAUDE.md).

## 4. World and script lifecycle

- **`system.beforeEvents.shutdown: ShutdownBeforeEventSignal`** (L20616 / L16360)
  - Class doc (L19855-19858): *"fires before the game world shuts down. This event occurs after players have left, but before the world has closed."*
  - `subscribe(callback: (arg0: ShutdownEvent) => void): (arg0: ShutdownEvent) => void;` (L19875 / L15669). The closure is restricted.
  - `class ShutdownEvent { private constructor(); }` (L19897 / L15690) has no fields.
  - **Useless for per-player restore**: players are already gone, and a crash never fires it. Same on MS Learn: https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/shutdownbeforeeventsignal.
- **`world.afterEvents.worldLoad`** (L22208 / L17579)
  - `subscribe(callback: (arg0: WorldLoadAfterEvent) => void): (arg0: WorldLoadAfterEvent) => void;` (L22334 / L17685).
  - `WorldLoadAfterEvent` (L22321 / L17672) is empty.
- **`system.beforeEvents.startup`** (L20622 / L16366): early-execution closure.
- **`system.run(callback: () => void): number;`** (L20459 / L16201), plus `runInterval` L20487, `runTimeout` L20542 and `clearRun` L20422.
  - These are early-execution OK and have no restricted note. This is the project's way to defer writes out of before-events.

## 5. Restore primitives (all forbidden in restricted mode)

- `Player.camera` L16356: `clear(): void;` L6091 / L4723.
  - Doc: *"end any in-progress camera perspectives… return to their normal perspective"*.
  - It says nothing about FOV.
- `setFov(fovCameraOptions?: CameraFovOptions): void;` L6155. **New in the typings**; the runtime already had it (verified fact).
  - `interface CameraFovOptions { easeOptions?: EaseOptions; fov?: number; }` L22792.
  - There is no `clearFov`, so keep `runCommand("camera @s fov_clear")`.
- `setCamera(...)` L6123 / L4748.
- `Player.inputPermissions` L16392: `setPermissionCategory(permissionCategory: InputPermissionCategory, isEnabled: boolean): void;` L17600 / L14069.
- `Player.onScreenDisplay` L16452: `setTitle(title: (RawMessage | string)[] | RawMessage | string, options?: TitleDisplayOptions): void;` L19475 / L15487.
  - Hide the overlay with `"§r"` (verified fact).
- `runCommand(commandString: string): CommandResult;` L9393 / L7654, for `camera @s fov_clear` and `fog @s remove …`.

## 6. Pattern to code (meets DESIGN R2 and R11)

A working precedent is in Security Cams: `/Users/alex/Dev/minecraft-security-cams/src/behavior_pack/scripts/cams_engine.js` L267-292 (`endView`, `restoreMarker`) and L420-446 (subscriptions).

1. **Write the marker first, in a read-write context, before changing anything.**
   - Example: `player.setDynamicProperty("filmcam:vf", JSON.stringify({v:1, t: system.currentTick, nv:"ours"|null, prevNv:{d,a}|null, fov:1, cam:1, title:1, lock:["Movement",…], fog:"filmcam:…"}))`.
   - A crash between writing the marker and applying the changes only causes an extra (idempotent) restore.
2. **`restore(player)` is idempotent.** Each step gets its own try:
   - `camera.clear()`, `runCommand("camera @s fov_clear")`, `setTitle("§r", …)`, re-enable each locked category, fog remove.
   - Night vision: remove it only if `nv === "ours"`. Re-add `prevNv` with its remaining duration only if no death happened since.
   - Clear the marker **last**.
3. **Triggers**, all after-events filtered to players:
   - `entityHurt` with `damage > 0`, `entityDie`, `playerDimensionChange`, `playerGameModeChange`.
   - `playerSpawn`: respawn, and `initialSpawn`, which covers leave, crash and restart.
   - **`init()` after `worldLoad` or `/reload`:** scan `world.getAllPlayers()` for markers, because `playerSpawn` does not fire for players already present when the script restarts.
   - On a lethal hit, `entityHurt` precedes `entityDie`. If health ≤ 0, keep the marker and restore at the next spawn (Security Cams pattern).
   - Sibling project's verified fact: on retail 1.26.70.3, camera view, input locks and hidden HUD **survive death and respawn** (`/Users/alex/Dev/minecraft-security-cams/CLAUDE.md` L183-184).
4. **`beforeEvents.playerLeave` and `shutdown`:** drop in-memory state only. Nothing else.
5. **Night vision policy.**
   - Use a rolling duration of about 300–400 ticks, refreshed about every 100 ticks. Never let it drop under 200 ticks: that avoids the "last 10 seconds" flashing (player reports: https://feedback.minecraft.net/hc/en-us/community/posts/360072221272-As-part-of-Distortion-Effects-Night-Vision-should-not-flash-in-last-10-sec). It also bounds the leak if the pack is removed after a crash. DESIGN.md L138 says the same.
   - Before the first add: `prev = getEffect("night_vision")` and record `{d: prev.duration, a: prev.amplifier}`. Do not add ours while a foreign effect has 200 ticks or more left.
   - While the viewfinder is open, `afterEvents.effectAdd` (`entityTypes: ["minecraft:player"]`, `typeId` matching night_vision) that is not ours means the player now has their own night vision: switch `nv` to "theirs".
   - On a refresh where `getEffect` is `undefined` (milk, `/effect clear`), drop `prevNv`.
   - Normalize ids: `id.replace(/^minecraft:/, "")`.

## 7. FROM→TO deltas that matter here
- **New:** `world.beforeEvents.entityHurt`, `EntityHurtBeforeEvent`, `EntityHurtBeforeEventOptions`, `EntityHurtAfterEventOptions`.
- **New:** `setDynamicProperties` on Entity, World and ItemStack.
- **New in the typings:** `Camera.setFov`, `attachToEntity`, `playAnimation`, and `CameraFovOptions`.
- **New:** `beforeEvents.entityHeal`, `entityItemPickup`, and several after-events (container opened/closed, `entityHeal`, `entityItemDrop`/`entityItemPickup`, `entityUpgrade`, `playerSwingStart`).
- **Changed:** the `entityHurt` after-event options type (a superset).
- **Changed:** `addEffect` gained `Bounds: [1, 20000000]`.
- **Unchanged:** every other member in §1–§5 has the same signature in FROM.
- **Not lifecycle, FYI:** `src/behavior_pack/scripts/main.js:2` still says "@minecraft/server 2.1.0", and CLAUDE.md "Tech stack" still lists 2.1.0 / 1.21.100 after the manifest moved to 2.8.0 / 1.26.30.

### Uncertainties (lifecycle)

- Do un-annotated writes (Entity/World.setDynamicProperty, setDynamicProperties) throw in restricted callbacks: beforeEvents.playerLeave, effectAdd, and system.beforeEvents.shutdown? The typings say nothing. The project's E2E harness assumes world.setDynamicProperty throws in read-only mode (tests/e2e/scripts/e2e_tests.js:97-101). Cheapest test: the BDS spike harness (spikes/stage0/run.sh + op.sh) with the subscriptions from /private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-lifecycle/lifecycle_probe.js. It logs tryIt() results for a dynamic-property write in the effectAdd before-event, in playerLeave before, and in shutdown. Read the shutdown write back after `stop` and a restart with op 'boot'.
- Is the Player still valid one tick after beforeEvents.playerLeave? If so, system.run cleanup on leave would work. Does playerLeave fire for every connected player before system.beforeEvents.shutdown on a BDS `stop`? Cheapest test: the same probe, ending the session with SimulatedPlayer.disconnect() if the bound gametest module has it (check with the spike 'api' op's protoNames on a sim). Otherwise use one real-client bot (run.sh --bots) that disconnects, then `stop` with a bot connected.
- Effect.duration: does it return the remaining ticks or the original ('entire specified') duration, as the docs suggest? What is the exact typeId format ('minecraft:night_vision' or 'night_vision')? What does an infinite effect (/effect … infinite) report as duration, and does our addEffect(397) shorten it? Cheapest test: BDS with a simulated player, probe ops 'nv' (reads at 0 and +100 ticks) and 'infinite'.
- Is beforeEvents.effectAdd raised synchronously inside our addEffect call, so an `adding` flag set around the call identifies our own adds? Does it fire again on a refresh of an effect that is already present? On which tick does afterEvents.effectAdd arrive? Cheapest test: probe op 'nv'; its log records oursFlag and the tick for both events.
- Effect stacking against a foreign effect: does our shorter addEffect (397 ticks) overwrite a longer potion or /effect duration, or is it ignored? Does a weaker or shorter foreign add replace ours? This decides between 'leave theirs alone' and 'remember and re-add' for R11. Cheapest test: probe op 'foreign' on BDS with a simulated player.
- Does addEffect actually return an Effect or undefined (its @returns text contradicts the signature)? Does duration 0 throw in 2.8.0 (Bounds [1, 20000000])? Does camera.setFov() or setFov({}) with no fov throw, or reset the FOV? Cheapest test: probe ops 'nv' and 'edges' on BDS. The throw/no-throw part is headless. Whether the FOV resets needs one retail-client frame (tools/client-emu scene).
- Player dynamic properties surviving a leave and rejoin within one server run, and a restart. Simulated players are new each time, so they can't test this. Cheapest test: one real-client bot joins, a script sets filmcam:vf, the bot leaves and rejoins with the same name (and again after a BDS restart), and the probe's playerSpawn log prints the property.
- Which viewfinder state survives a rejoin within one server run: free camera, FOV, title overlay binding, input locks, fog? Security Cams verified that camera, locks and HUD survive death and respawn (retail), and that locks and HUD reset after a restart and rejoin (bots). A rejoin within one run, FOV, and the title overlay are untested. The fog persisting is research only (DESIGN.md L140). Cheapest test: a retail client walk via tools/client-emu/scene.sh: enter the viewfinder (NV, FOV 2x, telephoto, overlay, movement lock), leave the world, rejoin, screenshot; repeat with /kill.
- Do camera, FOV and title commands sent in the same tick as playerSpawn(initialSpawn) reach a client that is still loading? The playbook delays item delivery 40 ticks after initialSpawn. Safe default: restore at spawn and again 20–40 ticks later (idempotent). Cheapest test: the retail walk above, logging both restore passes.
- After /reload: does world.afterEvents.worldLoad fire again? Players already present get no playerSpawn, which is why init() must scan getAllPlayers() for markers. Cheapest test: probe subscriptions on BDS, run `reload` from the console, and grep for the worldLoad and spawn lines.
- Is there Bedrock night vision flashing under 200 ticks (10 s)? The only sources are a cross-edition feedback post and a Java bug (MC-2248). Cheapest test: in the retail client scene, /effect @s night_vision 12 at night and take screenshots between 10 s and 0 s.
- Does entityHurt fire with damage 0 (shield block, fire resistance, creative)? DESIGN R2 should lower the camera only on real damage, so filter on damage > 0 (the after-event option allowedDamageCauses is available in 2.8.0). Cheapest test: BDS with a simulated player: apply damage(0), applyDamage with a shield, and in creative, then log the entityHurt events.

## Capture reference: ray-traced photos on `@minecraft/server` 2.8.0 (stable)

Line numbers point to the TO typings, `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts` (2.8.0, header line 18). The FROM column says whether `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts` (2.1.0) already had the member, with its line there.

The 2.8.0 typings contain no `@beta` or "pre-release" text (`grep -c` gives 0), so everything below is **stable**. No `@minecraft/server-ui` member is used for capture; server-ui stays at 2.0.0. I re-ran `npm run typecheck`: 0 errors.

Legend:
- **EARLY-OK**: the doc says "can be called/read in early-execution mode". Every other member throws before `world.afterEvents.worldLoad`.
- **NO-RESTRICTED**: "can't be called in restricted-execution mode", which means it is not allowed inside before-event callbacks.
- **throws**: the error classes the doc lists.

**Warning about Microsoft Learn:** the stable pages on Learn already describe an API newer than 2.8.0. For example, the [Dimension page](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/dimension?view=minecraft-bedrock-stable) shows `getBlocks(volume, options: BlockQueryOptions, …)`, `getBlockAbove(…, BlockSearchOptions)`, `playSound(...): SoundInstance` and `spawnXp`. None of these are in 2.8.0. Write code against the local typings only.

### 1. Signatures

| Member (verbatim from TO) | TO line | FROM 2.1.0 | Notes |
|---|---|---|---|
| `getBlockFromRay(location: Vector3, direction: Vector3, options?: BlockRaycastOptions): BlockRaycastHit \| undefined;` (Dimension) | 7480 | yes (5946) | Doc only says "can throw errors". Verified: it throws when the ray enters an unloaded chunk. |
| `export interface BlockRaycastOptions extends BlockFilter {` with `includeLiquidBlocks?: boolean;` 22692, `includePassableBlocks?: boolean;` 22699, `maxDistance?: number;` 22705 | 22685 | yes (17941, also extends BlockFilter) | The two include flags mean "liquid / passable blocks stop the ray". |
| `export interface BlockFilter {` with `excludePermutations?: BlockPermutation[]; excludeTags?: string[]; excludeTypes?: string[]; includePermutations?: BlockPermutation[]; includeTags?: string[]; includeTypes?: string[];` | 22585 | yes (17841) | What these filters do on a ray (skip the block, or return no hit) is not documented. See uncertainties. |
| `export interface BlockRaycastHit {` with `block: Block; face: Direction; faceLocation: Vector3;` | 22658 | yes (17914) | `faceLocation` is "relative to the bottom north-west corner of the block". The world hit point is `block.location + faceLocation`. |
| `export enum Direction {` with `Down`, `East`, `North`, `South`, `Up`, `West` (string values) | 477 | yes | |
| `getEntitiesFromRay(location: Vector3, direction: Vector3, options?: EntityRaycastOptions): EntityRaycastHit[];` (Dimension) | 7618 | yes (6084) | throws: EngineError, InvalidArgumentError, InvalidEntityError, UnsupportedFunctionalityError |
| `export interface EntityRaycastOptions extends EntityFilter {` with `ignoreBlockCollision?: boolean; includeLiquidBlocks?: boolean; includePassableBlocks?: boolean; maxDistance?: number;` | 23800 | yes (18800) | By default blocks stop the ray, so entities behind walls are not returned. |
| `export interface EntityRaycastHit {` with `distance: number;` ("Distance from ray origin to entity bounds") and `entity: Entity;` | 23781 | yes (18781) | The order of the returned array is not documented. Sort by `distance` yourself. |
| `getEntities(options?: EntityQueryOptions): Entity[];` (Dimension) | 7590 | yes (6056) | throws: CommandError, InvalidArgumentError |
| `export interface EntityQueryOptions extends EntityFilter {` with `closest?: number; farthest?: number; location?: Vector3; maxDistance?: number; minDistance?: number; volume?: Vector3;` | 23678 | yes (18678) | `closest` and `farthest` need `location`. |
| `export interface EntityFilter {` with `excludeFamilies`, `excludeGameModes?: GameMode[]`, `excludeNames`, `excludeTags`, `excludeTypes`, `families`, `gameMode`, `max/minHorizontalRotation`, `max/minLevel`, `max/minVerticalRotation`, `name`, `propertyOptions`, `scoreOptions`, `tags`, `type` | 23254 | yes, same fields (18372) | There is no exclude-by-id option: drop the photographer with `e.id !== player.id`. |
| `getAABB(): AABB;` (Entity) | 8918 | **no** | throws InvalidEntityError. Stable since 2.4.0 / game 1.21.130 ([update notes](https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.21.130)). |
| `export interface AABB {` with `center: Vector3;` and `extent: Vector3;` ("half of the box's length, height and width … always … positive") | 22348 | **no** | min = center − extent, max = center + extent. It is a plain data object. |
| `getLightLevel(location: Vector3): number;` (Dimension) | 7634 | **no** | throws: InvalidArgumentError, LocationInUnloadedChunkError. No restricted note. |
| `getSkyLightLevel(location: Vector3): number;` (Dimension) | 7667 | **no** | Same as above. |
| `getLightLevel(): number;` (Block) | 4081 | **no** | NO-RESTRICTED. throws: InvalidArgumentError, LocationInUnloadedChunkError |
| `getSkyLightLevel(): number;` (Block) | 4111 | **no** | NO-RESTRICTED. Same throws. |
| `getBiome(location: Vector3): BiomeType;` (Dimension) | 7416 | **no** | throws: LocationInUnloadedChunkError, LocationOutOfWorldBoundariesError. Biomes are 3D, so pass the hit point. |
| `export class BiomeType {` with `readonly id: string;` 3738, `getTags(): string[];` 3744, `hasTags(tags: string[]): boolean;` 3752 | 3731 | **no** | |
| `export class BiomeTypes {` with `static get(typeName: string): BiomeType \| undefined;` 3772 and `static getAll(): BiomeType[];` 3778 | 3759 | **no** | |
| `containsBiomes(volume: BlockVolumeBase, biomeFilter: BiomeFilter, isSuperset: boolean): boolean;` (Dimension) | 7285 | **no** | Optional. `BiomeFilter` is at 22383. |
| `isChunkLoaded(location: Vector3): boolean;` (Dimension) | 7688 | **no** | "loaded (and valid for use with scripting)". No throws listed. |
| `getComponent<T extends string>(componentId: T): BlockComponentReturnType<T> \| undefined;` (Block) | 4029 | yes | throws: LocationInUnloadedChunkError, LocationOutOfWorldBoundariesError. The type map gives `'minecraft:map_color': BlockMapColorComponent` at 3002. |
| `export class BlockMapColorComponent extends BlockComponent {` with `readonly color: RGBA;` 5008 (can throw), `readonly tintedColor: RGBA;` 5015, `readonly tintMethod: TintMethod;` 5022 (can throw), `static readonly componentId = 'minecraft:map_color';` 5023 | 5000 | yes (3763). The enum `BlockComponentTypes.MapColor` (line 62) is **new**; 2.1.0 only had the string id. | RGB/RGBA channels are "between 0 and 1.0" (24642/24670). Verified: vanilla blocks have this component only when they are tinted. |
| `export enum TintMethod {` with `BirchFoliage`, `DefaultFoliage`, `DryFoliage`, `EvergreenFoliage`, `Grass`, `None`, `Water` | 2891 | yes (2539) | |
| `getTimeOfDay(): number;` (World): "in ticks, between 0 and 24000" | 21526 | yes (16974) | Not EARLY-OK. `TimeOfDay` enum at 2841: Day=1000, Noon=6000, Sunset=12000, Night=13000, Midnight=18000, Sunrise=23000. |
| `getMoonPhase(): MoonPhase;` (World) | 21492 | yes (16948) | `MoonPhaseCount = 8` (25613), `TicksPerDay = 24000` (25619). |
| `export enum MoonPhase {` FullMoon=0, WaningGibbous=1, FirstQuarter=2, WaningCrescent=3, NewMoon=4, WaxingCrescent=5, LastQuarter=6, WaxingGibbous=7 | 2339 | yes, identical | The names contradict the enum's own comments, see §2. |
| `getDay(): number;` / `getAbsoluteTime(): number;` (World) | 21339 / 21312 | yes | |
| `readonly weatherChange: WeatherChangeAfterEventSignal;` (WorldAfterEvents) | 22202 | yes (17573) | EARLY-OK, so you can subscribe at module top level. |
| `subscribe(callback: (arg0: WeatherChangeAfterEvent) => void): (arg0: WeatherChangeAfterEvent) => void;` | 21127 | yes (16623) | EARLY-OK, NO-RESTRICTED |
| `export class WeatherChangeAfterEvent {` with `readonly dimension: string;` 21098, `readonly newWeather: WeatherType;` 21104, `readonly previousWeather: WeatherType;` 21110 | 21091 | yes | `dimension` is an id **string**, not a `Dimension` object. |
| `readonly weatherChange: WeatherChangeBeforeEventSignal;` (WorldBeforeEvents), event fields `cancel`, `duration`, `newWeather`, `readonly previousWeather` | 22318 / 21144 | yes | Not needed for capture. |
| `export enum WeatherType {` with `Clear`, `Rain`, `Thunder` | 2971 | yes | **No weather getter in stable 2.8.0.** `Dimension.getWeather()` exists only under Learn's experimental moniker ([Dimension page](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/dimension?view=minecraft-bedrock-stable)). `runCommand` returns only `successCount` (6218), so `/weather query` output can't be read either. |
| `getHeadLocation(): Vector3;` (Entity, inherited by Player) | 9098 | yes (7356) | throws InvalidEntityError |
| `getViewDirection(): Vector3;` | 9177 | yes (7438) | throws InvalidEntityError |
| `getRotation(): Vector2;` ("rotation of this entity (in degrees)") | 9129 | yes (7387) | throws InvalidEntityError. The stage-0 spike uses x = pitch (> 0 looks down) and y = yaw (0 = +Z/south, 90 = −X/west). The typings don't say this. |
| `getBlockFromViewDirection(options?: BlockRaycastOptions): BlockRaycastHit \| undefined;` / `getEntitiesFromViewDirection(options?: EntityRaycastOptions): EntityRaycastHit[];` | 8949 / 9085 | yes | Good for a centre "focus/subject" ray from the eyes. Wrong for telephoto shots. |
| `readonly isValid: boolean;` / `readonly id: string;` / `readonly dimension: Dimension;` (Entity) | 8548 / 8459 / 8448 | yes | `id` can be read even when the entity is invalid. |
| `runJob(generator: Generator<void, void, void>): number;` (System) | 20526 | yes (16268) | EARLY-OK |
| `clearJob(jobId: number): void;` | 20413 | yes (16155) | EARLY-OK |
| `readonly itemUse: ItemUseAfterEventSignal;` (WorldAfterEvents); `ItemUseAfterEvent` has `itemStack: ItemStack; readonly source: Player;` | 21999 / 15254 | yes | A natural shutter trigger, and it runs in read-write mode. |
| Error classes: `InvalidEntityError` (has `readonly id`), `LocationInUnloadedChunkError`, `LocationOutOfWorldBoundariesError`, `UnloadedChunksError` | 25400 / 25519 / 25528 / 25602 | yes | Which class `getBlockFromRay` throws is unknown, so catch everything. |

There is **no getter on `Camera`** for its position or FOV. The members at 6058–6155 are `isValid, attachToEntity, clear, fade, playAnimation, setCamera, setDefaultCamera, setFov`. A telephoto shot must use the camera position and FOV that the script set itself.

### 2. Semantics and gotchas that tsc can't see

**Rays**
- Always pass `maxDistance`, because the default is undocumented.
- Normalize `direction`. Whether scale matters is undocumented, and the spike always normalized.
- Use `includeLiquidBlocks: true` so water surfaces show up. `includePassableBlocks` is a product choice: flowers, grass and torches stop the ray and fill the cell.
- A thrown ray means "the ray reached an unloaded chunk". Draw haze there.
- Throwing is slow per pixel. Cache a per-photo `isChunkLoaded` grid by chunk (x>>4, z>>4), march each ray in 16-block steps, and clamp `maxDistance` to the first unloaded chunk. Keep try/catch as the safety net.
- Glass stops rays (verified). `BlockRaycastOptions extends BlockFilter`, so `excludeTypes:["minecraft:glass", …]` *might* let a ray pass through in one call. This is untested.
- Read `hit.block.typeId`, `getComponent(...)` and `permutation` straight away, in the same job iteration. A `Block` is a live view of the world.

**Entities**
- Take **one** `getEntities({ location: eye, maxDistance: maxD + 8 /* the filter measures from the entity's feet */, excludeTypes:[…], excludeGameModes:[GameMode.Spectator] })` at the click.
- Wrap `getAABB()` for each entity in its own try (InvalidEntityError).
- Store min/max boxes and do the ray–box slab test in a pure module, so it can be unit-tested. That is cheaper than `getEntitiesFromRay` once per pixel.
- Since game 1.21.130, `getEntitiesFromRay` also hits xp orbs, dropped items, arrows, snowballs and thrown tridents ([update notes](https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.21.130)). Exclude them by type if you use it.
- Armor stands have families `["armor_stand","inanimate","mob"]` ([bedrock-samples armor_stand.json](https://raw.githubusercontent.com/Mojang/bedrock-samples/main/behavior_pack/entities/armor_stand.json)). Keep them in visible-light photos, treat them as cold in the thermal/IR process, and filter them with `excludeFamilies:["inanimate"]` only where needed.
- The AABB is the collision box, not the model.

**Light**
- Sample the **air cell in front of the hit face**: `block.location + faceNormal[hit.face]`, not the hit block itself. An opaque block's own cell is expected to read 0 (unverified, see uncertainties).
- Prefer `Dimension.getLightLevel(loc)` and `getSkyLightLevel(loc)`. Unlike the `Block` versions they are allowed in restricted mode.
- Wrap them in try: InvalidArgumentError (probably y outside `dimension.heightRange`) and LocationInUnloadedChunkError.
- The typings give neither the value range (expected 0–15) nor whether sky light follows the time of day.

**map_color**
- Use `tintedColor` (biome tint already applied, channels 0–1). It is `undefined` for non-tinted vanilla blocks, so ship a `typeId → colour` table.
- For our own blocks (darkroom table, photo frame), declare it in the block JSON: `"minecraft:map_color": "#RRGGBB"`, or `{ "color": "#RRGGBB" | [R,G,B], "tint_method": "none|default_foliage|birch_foliage|evergreen_foliage|dry_foliage|grass|water" }`. `tint_method` needs block `format_version` ≥ 1.21.80 ([Learn: minecraft:map_color](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/examples/blockcomponents/minecraftblock_map_color)).
- Whether the script component then shows up for custom blocks is unverified.

**Time and moon**
- Sky colour comes from `getTimeOfDay()` (0..24000; 6000 = noon, 18000 = midnight).
- **Draw the moon by the numeric phase (0 = full … 4 = new … 7), not by enum name.** The enum's comments contradict its labels: `FirstQuarter = 2` says "following the Waxing Crescent" (which is 5), and `LastQuarter = 6` says "following the Waning Gibbous" (which is 1). So the labels at 2 and 6 are swapped against Mojang's own descriptions (lines 2358/2382).

**Weather**
- Subscribe to `world.afterEvents.weatherChange` at top level.
- Persist `{[e.dimension]: e.newWeather}` in a world dynamic property from the callback, after load.
- Until the first change after install, the weather is **unknown**: default to Clear.
- Rain vs snow vs none comes from biome tags. There is no precipitation API.

**View and origin**
- Normal shot: origin = `getHeadLocation()`, forward = `getViewDirection()`.
- Telephoto: origin = the script's own free-camera position. It must be clamped by a ray, as already done for the telephoto spike.
- Basis from forward f: right = normalize({x: -f.z, y: 0, z: f.x}), and up = cross(right, f). When looking straight up or down, fall back to yaw. For f = (0,0,1) this gives right = −X, which matches yaw 0 = south.
- The photo FOV must be the one the script set with `camera.setFov` (30–110; the 30 floor is verified). At 1× zoom, set the FOV explicitly: the player's FOV slider can't be read.

**runJob**
- Learn's [system run guide](https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/system-run-guide) says the job queue runs as many iterations per tick as its time budget allows. It also says "every generator … will be allowed to execute at least 1 iteration every tick".
- So the worst-case duration in ticks equals the number of `yield`s. Yield once per row: about 1 ms of rays at the verified ~12 µs per ray. Then a 96×54 photo takes at most 54 ticks.
- Freeze every input at the click: origin, basis, entity boxes, time, moon and weather.
- Check `player.isValid` at every row and `return` to end the job. `clearJob(id)` on leave or cancel.
- Jobs do not survive `/reload` or a restart. Decrement film frames and write data only when the job finishes.
- Starting the job from an after-event keeps everything in read-write mode. `runJob` has no restricted note.

**Adjacent, new in TO (not in 2.1.0): pack ticking areas for far shots**
- Signature: `readonly tickingAreaManager: TickingAreaManager;` (World, 21299).
- Methods: `createTickingArea(identifier: string, options: TickingAreaOptions): Promise<void>;` (20802; resolves "when all the chunks in the area are loaded and ticking"), `hasCapacity(options: TickingAreaOptions): boolean;` (20834), `removeTickingArea(identifier: string | TickingArea): void;` (20867) and `readonly maxChunkCount: number;` (20788).
- `TickingAreaOptions {dimension: Dimension; from: Vector3; to: Vector3}` is at 25007. All of these are NO-RESTRICTED.
- This is a possible fix for DESIGN's "distant terrain = haze" limitation, at the cost of shutter latency.

### 3. Skeleton (logic checked with node against mocks; the engine calls are unverified)
```js
const FACE_N = { Up:[0,1,0], Down:[0,-1,0], North:[0,0,-1], South:[0,0,1], East:[1,0,0], West:[-1,0,0] };
function startCapture(player, shot, onDone) {            // shot: {w,h,fovDeg,maxD, origin?, fwd?}
  const dim = player.dimension, eye = shot.origin ?? player.getHeadLocation();
  const f = shot.fwd ?? player.getViewDirection();
  const rl = Math.hypot(f.z, f.x) || 1, right = { x: -f.z / rl, y: 0, z: f.x / rl };
  const up = { x: right.y*f.z - right.z*f.y, y: right.z*f.x - right.x*f.z, z: right.x*f.y - right.y*f.x };
  const boxes = [];
  for (const e of dim.getEntities({ location: eye, maxDistance: shot.maxD + 8, excludeTypes: ["minecraft:item", "minecraft:xp_orb"] })) {
    if (e.id === player.id) continue;
    try { const { center: c, extent: x } = e.getAABB(); boxes.push({ type: e.typeId, min: { x: c.x-x.x, y: c.y-x.y, z: c.z-x.z }, max: { x: c.x+x.x, y: c.y+x.y, z: c.z+x.z } }); } catch { /* InvalidEntityError */ }
  }
  const env = { tod: world.getTimeOfDay(), moon: world.getMoonPhase() /* number */, weather: lastWeather(dim.id) };
  const { w, h, fovDeg, maxD } = shot, th = Math.tan(fovDeg * Math.PI / 360), aspect = w / h, px = new Array(w * h);
  return system.runJob((function* () {
    for (let j = 0; j < h; j++) {
      if (!player.isValid) return;
      for (let i = 0; i < w; i++) {
        const sx = ((i + 0.5) / w * 2 - 1) * th * aspect, sy = (1 - (j + 0.5) / h * 2) * th;
        const d = norm({ x: f.x + right.x*sx + up.x*sy, y: f.y + right.y*sx + up.y*sy, z: f.z + right.z*sx + up.z*sy });
        let cell = { kind: "sky" };
        try {
          const hit = dim.getBlockFromRay(eye, d, { maxDistance: maxD, includeLiquidBlocks: true, includePassableBlocks: true });
          if (hit) {
            const b = hit.block, n = FACE_N[hit.face], L = b.location;
            const at = { x: L.x + hit.faceLocation.x, y: L.y + hit.faceLocation.y, z: L.z + hit.faceLocation.z };
            const air = { x: L.x + n[0], y: L.y + n[1], z: L.z + n[2] };
            let light, sky; try { light = dim.getLightLevel(air); sky = dim.getSkyLightLevel(air); } catch {}
            cell = { kind: "block", type: b.typeId, face: hit.face, dist: Math.hypot(at.x-eye.x, at.y-eye.y, at.z-eye.z), light, sky,
                     map: b.getComponent("minecraft:map_color")?.tintedColor };
          }
        } catch { cell = { kind: "haze" }; }      // unloaded chunk
        px[j * w + i] = cell;                      // entity boxes are composited later in a pure module (slab test vs cell.dist)
      }
      yield;
    }
    onDone(px, boxes, env);
  })());
}
```
The scratch mock run is at `/private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-capture/sketch.mjs`.

### Uncertainties (capture)

- BlockRaycastOptions extends BlockFilter, but it is not documented what includeTypes/excludeTypes do to a ray: skip the block and keep going, or return undefined. This decides whether glass can be shot through in one call. Cheapest test is a BDS script (spike.js op) on 1.26.66.1: stone at z+6 behind glass at z+3, cast getBlockFromRay(eye,{0,0,1},{maxDistance:10, excludeTypes:['minecraft:glass']}), log hit?.block.typeId.
- Whether isChunkLoaded(loc) === true guarantees that getBlockFromRay won't throw ('loaded' vs 'loaded and ticking'), and how much a thrown ray costs compared with a hit. Test on BDS with simulation-distance 4: march 0..256 blocks in 16-block steps and log isChunkLoaded, getBlock (undefined or throw) and getBlockFromRay (ok or throw) per chunk; time 500 throwing rays against 500 hits.
- Range and time dependence of Dimension.getLightLevel and getSkyLightLevel. The typings give neither 0-15 nor whether sky light drops at night. If total = max(sky, block) and sky stays 15 at midnight, torch light in open air can't be read. Test on BDS: torch on grass in a flat world; at time 6000 and 18000 read both values on the air cell next to the torch, 5 blocks away, and inside the stone below (expected 0 for opaque).
- Whether getBlockFromRay returns the origin block when the eye is inside water, tall grass or leaves (with includeLiquidBlocks or includePassableBlocks true), and whether a direction that is not unit length scales maxDistance. BDS script with a simulated player standing in water and in tall grass; compare hit.block.location with the eye block, and repeat with direction ×2.
- Whether includePassableBlocks hits thin blocks (torch, flower) over their whole cell or only their model box; this affects 'pin' artefacts in photos. BDS: cast a fan of rays past a torch, log hits against the faceLocation spread.
- Whether Dimension.getEntitiesFromRay returns the caster when the ray starts inside its AABB (getHeadLocation), and in what order hits come back. BDS: simulated player plus a cow 5 blocks ahead; log ids and distances.
- Whether the map_color script component is present on vanilla non-tinted blocks on the E2E builds (1.26.66.1 / 1.26.70.3) with a pack declaring 2.8.0 (verified absent only on 1.26.13.1), and on a custom block that declares "minecraft:map_color" in its JSON. BDS script: getComponent('minecraft:map_color') on stone and on a filmcam test block; log color, tintedColor, tintMethod.
- Whether world.afterEvents.weatherChange fires at world load or for the initial weather, and whether it fires per dimension (dimension string format: 'minecraft:overworld' or 'overworld'). Without that, the weather is unknown until the first change. BDS: subscribe at top level, restart during rain, then run /weather clear and log every event. Fallback idea (unverified, values undocumented): the entity filter weather_at_position (https://learn.microsoft.com/en-us/minecraft/creator/reference/content/entityreference/examples/filters/weather_at_position).
- Which BiomeType.getTags() strings exist (e.g. for rain vs snow vs none and sky tint) and how much getBiome costs per call. BDS: log BiomeTypes.getAll().map(b => [b.id, b.getTags()]) once and time 1000 getBiome calls.
- Whether the MoonPhase number matches vanilla moon texture order, given that the enum labels at 2 and 6 contradict their own comments. BDS: for day 0..7 set world time to day*24000+18000 and log world.getMoonPhase() alongside getDay(). A visual check needs the real client (rendering scene, one night).
- runJob: whether a generator that throws ends silently or logs and is removed, and whether the first iteration runs in the same tick as runJob(). BDS: job that throws on its 3rd yield; log currentTick per iteration plus the content log.
- Whether getAABB changes for sneaking, swimming or gliding players and what it returns for multi-part or large mobs. BDS with simulated players (isSneaking = true) and a spawned ender_dragon/ghast; log the extents.
- Which axis camera.setFov degrees apply to (vertical or horizontal), so that the photo frame matches the viewfinder. Needs the real client: rendering scene at FOV 60 with two marker blocks at known angles, screenshot and OCR/measure.
- TickingAreaManager as the far-shot workaround: the maxChunkCount value, how long createTickingArea takes to resolve for about 4×4 chunks ahead, and whether rays work there right after it resolves. BDS script: log maxChunkCount, then time from creating an area 100 blocks ahead to resolve to the first non-throwing ray.

# Render reference: `@minecraft/server` 2.8.0 (stable), game 1.26.30 and newer

**Typings used.** TO = `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts`. Its header reads `"version": "2.8.0"` and package.json says `2.8.0`, so it is the stable package, not a beta. FROM = `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts` (2.1.0).

**Typecheck experiment.** I compiled a strict tsc probe against TO from the scratch directory (`/private/tmp/claude-501/s/527577041868/scratchpad/api-audit/ref-render/probe.ts`). Every quoted member compiles. Every "not in 2.8.0" item below fails with TS2339, TS2540 or TS2673.

**server-ui.** Nothing in `@minecraft/server-ui` 2.0.0 is relevant to rendering. For context only, 1.26.30 also ships server-ui 2.1.0 ([MS Learn 1.26.30 notes](https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.30)). The manifest keeps 2.0.0.

## 0. Key facts
- **Primitive shapes live in `@minecraft/server` itself**, not in `@minecraft/debug-utilities`. The 1.26.30 notes list four promotions from beta to stable: "`PrimitiveShapesManager`, `PrimitiveShape`, `TextPrimitive`, `PrimitiveShapeError`" ([MS Learn 1.26.30](https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.30); [changelog 2.8.0](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/changelog)). **FROM 2.1.0 has none of them**: `grep -ci primitive` returns 0.
- **How to get the manager:** read the `world.primitiveShapesManager` property. There is no other route; the manager has a `private constructor()`.
- **Not in 2.8.0** (MS Learn's "stable" pages now document 2.12.0 and show these, so do not copy from them):
  - `PrimitiveShapesManager.getShapes()` and `PrimitiveShapeQueryOptions` arrived in 2.10.0.
  - `TextPrimitive.lineGapHeight` arrived in 2.11.0.
  - `PrimitiveShape.hiddenFrom` and `defaultVisibleToAll` arrived in 2.12.0.
  - Sources: [changelog](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/changelog), [PrimitiveShape page](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/primitiveshape), [TextPrimitive page](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/textprimitive), [manager page](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/primitiveshapesmanager).
  - Sound handles are also absent: `SoundInstance`, with `playSound` returning one, appeared only in **2.9.0-beta** ([1.26.30 notes](https://learn.microsoft.com/en-us/minecraft/creator/documents/update1.26.30)). In 2.8.0 both `playSound` methods return `void`, and there is no `stopSound`.
- **Particles and sounds did not change between FROM and TO.** I diffed the class bodies: `MolangVariableMap`, `DimensionLocation`, `RGB`/`RGBA`, `PlayerSoundOptions` and `WorldSoundOptions` are byte-identical, and the four `spawnParticle`/`playSound` signatures are identical. The only edit is the note wording: "read-only mode" became "restricted-execution mode", which means the same thing.
- **Stale examples inside the TO typings.** The `playMusicAndSound.ts` examples at lines 16614 and 21554 call `world.playSound(...)`, but `World` has no `playSound` in 2.x (tsc: TS2339). Use `dimension.playSound` instead.
- **Early execution.** None of the members below carries "can be called in early-execution mode". So construct, add and spawn only after `world.afterEvents.worldLoad`, including `new TextPrimitive` and `new MolangVariableMap()`.
- **Restricted execution.** `spawnParticle` and `playSound` (on both `Player` and `Dimension`) say "can't be called in restricted-execution mode" (lines 7744, 7983, 16591, 16843). In before-events and custom-command callbacks, call them inside `system.run`. Primitive-shape members carry no such note, but do the same until the experiment in the uncertainties settles it.

## 1. Primitive shapes: TextPrimitive (stable 2.8.0, none in FROM)

### `World` (line 21211)
```ts
21273    readonly primitiveShapesManager: PrimitiveShapesManager;   // "Manager for adding and removing primitive text objects in the world." No early-execution note.
```

### `PrimitiveShapesManager` (line 18653): add, remove and limit
```ts
18654    private constructor();
18660    readonly maxShapes: number;            // "This is the maximum number of allowed primitive shapes."
18673    addText(text: TextPrimitive, dimension?: Dimension): void;   // @throws minecraftcommon.EngineError, PrimitiveShapeError
18679    removeAll(): void;                     // "Removes all text primitives from the world."
18686    removeText(text: TextPrimitive): void; // "equivalent to calling remove on the text itself."
```
`PrimitiveShapeError` (line 25571) is `extends Error { private constructor(); }` and has no `reason` field. Telling "limit reached" apart from other failures has to rely on `message`.

### `PrimitiveShape` (base class, line 18550; it cannot be constructed)
| line | member | access | doc remark (abridged) |
|---|---|---|---|
| 18551 | `private constructor();` | | Use `TextPrimitive`. |
| 18559 | `attachedTo?: Entity;` | rw | "copy the root location of the attached entity and the shape's position will be used as an offset" |
| 18565 | `color: RGBA;` | rw | "The color of the shape." RGBA components are 0..1 (lines 24642/24670). |
| 18572 | `readonly dimension: Dimension;` | ro | "If the dimension is undefined, it will display in all dimensions." It is typed non-optional anyway. |
| 18579 | `readonly hasDuration: boolean;` | ro | The shape has a limited life span. |
| 18585 | `readonly location: Vector3;` | ro | Move it with `setLocation`. |
| 18595 | `maximumRenderDistance?: number;` | rw | "By default the distance will match the client's render distance setting." Minimum Value: 0. |
| 18602 | `rotation: Vector3;` | rw | "(Euler angles - [Pitch, Yaw, Roll])" |
| 18609 | `scale: number;` | rw | Bounds: [-1000, 1000] |
| 18617 | `timeLeft?: number;` | rw | Seconds until automatic removal; undefined means unlimited. |
| 18625 | `readonly totalTimeLeft?: number;` | ro | Initial life span in seconds. |
| 18632 | `visibleTo: Player[];` | rw | "If left empty, the shape will be visible to all players." |
| 18639 | `remove(): void;` | | "can be re-added via the PrimitiveShapesManager's addText method." |
| 18646 | `setLocation(location: DimensionLocation \| Vector3): void;` | | "If the dimension is undefined, it will display in all dimensions." |

### `TextPrimitive extends PrimitiveShape` (line 20706)
```ts
20714    backfaceVisible: boolean;            // back-face of the background; "Defaults to true but will always be false if 'useRotation' is set to false."
20721    backgroundColorOverride?: RGBA;      // "If set to undefined, it will use the default color."
20729    depthTest: boolean;                  // "By default this is set to false (will always render)."
20737    readonly text: RawMessage | string;  // returns RawText if set via RawMessage, else a string
20745    textBackfaceVisible: boolean;        // back-face of the text; same default rule as backfaceVisible
20752    useRotation: boolean;                // true = don't face the camera, use `rotation`
20753    constructor(location: DimensionLocation | Vector3, text: RawMessage | string);   // public; no @throws declared
20764    setText(text: RawMessage | string): void;   // @throws minecraftcommon.ArgumentOutOfBoundsError, RawMessageError
```
**Members that do not exist in 2.8.0:** `lineGapHeight` (2.11.0), `hiddenFrom` and `defaultVisibleToAll` (2.12.0), `getShapes` (2.10.0). The constructor has no duration or options argument.

### Coding rules that follow from the typings
- **Always set a dimension.** Pass a `DimensionLocation` to the constructor and to `setLocation`, and pass `addText(t, dim)`. A bare `Vector3` with no dimension shows the shape **in every dimension**, so an overworld frame's picture would also appear at the same coordinates in the Nether and the End.
- **Set `depthTest = true` for wall pictures.** The default is false, which makes pictures render through walls everywhere.
- **Use `useRotation = true`** plus `rotation`, otherwise the text billboards toward each camera. Set `backfaceVisible = false` and `textBackfaceVisible = false` if the back side must not show a mirrored picture.
- **`text` and `location` are read-only.** Use `setText` and `setLocation`; tsc reports TS2540 otherwise.
- **Visibility is all-or-listed.** In 2.8.0 you cannot hide a shape from one player while showing it to everyone else (no `hiddenFrom`). The only per-player tool is a non-empty `visibleTo`; an empty list means everyone.
- **Plan for the shape limit.** Read `maxShapes` at runtime, wrap `addText` in try/catch, and degrade (for example, keep only the frames nearest to players).
- **Nothing in the typings says shapes persist** (see uncertainties). Treat them as runtime state: rebuild them from the per-frame world dynamic property on every `worldLoad`.
- **Engine-driven removals leave orphans.** Explosions, pistons and `/fill` will not fire `playerBreakBlock`, so a picture would keep floating. Add a periodic, spread-out check that each frame's block still exists while its chunk is loaded.

```js
import { world, TextPrimitive } from "@minecraft/server";
// call only after worldLoad
function addWallPicture(dimension, pos, yaw, rows) {
  const t = new TextPrimitive({ dimension, x: pos.x, y: pos.y, z: pos.z }, rows.join("\n"));
  t.useRotation = true;
  t.rotation = { x: 0, y: yaw, z: 0 };      // assign a fresh object (getter is probably a copy)
  t.depthTest = true;
  t.backfaceVisible = false; t.textBackfaceVisible = false;
  t.color = { red: 1, green: 1, blue: 1, alpha: 1 };
  t.maximumRenderDistance = 48;
  try { world.primitiveShapesManager.addText(t, dimension); return t; }
  catch (e) { return undefined; }           // EngineError | PrimitiveShapeError (limit?)
}
```

## 2. Particles (stable, identical in FROM)
```ts
// Dimension (TO 8017 | FROM 6443): "Creates a new particle emitter at a specified location in the world."
spawnParticle(effectName: string, location: Vector3, molangVariables?: MolangVariableMap): void;
//   @throws LocationInUnloadedChunkError, LocationOutOfWorldBoundariesError; can't be called in restricted-execution mode (7983)
// Player (TO 16884 | FROM 13404): "... Only visible to the target player."
spawnParticle(effectName: string, location: Vector3, molangVariables?: MolangVariableMap): void;
//   @throws Error, LocationInUnloadedChunkError, LocationOutOfWorldBoundariesError; restricted note at 16843
```
`MolangVariableMap` (TO 16126 | FROM 12723) declares no constructor, so `new MolangVariableMap()` is public. Every setter "can throw errors":
```ts
16136    setColorRGB(variableName: string, color: RGB): void;      // adds <name>.r/.g/.b [0-1]
16148    setColorRGBA(variableName: string, color: RGBA): void;    // adds .r/.g/.b/.a
16160    setFloat(variableName: string, number: number): void;
16174    setSpeedAndDirection(variableName: string, speed: number, direction: Vector3): void; // .speed .direction_x/_y/_z
16187    setVector3(variableName: string, vector: Vector3): void;  // .x .y .z
```
FROM line numbers for the same setters: 12733, 12745, 12757, 12771, 12784. `RGB {blue, green, red}` (24642) and `RGBA extends RGB {alpha}` (24670) use components in 0..1. The typings' own examples use the `'variable.color'` name.

**Thermal markers** (verified pattern, retail):
```js
const m = new MolangVariableMap();
m.setColorRGB("variable.color", { red: 1, green: 0.6, blue: 0.1 });
try { player.spawnParticle("filmcam:heat", loc, m); } catch { /* unloaded chunk / out of world */ }
```

**Resource-pack particle JSON.** Files go under the RP's `particles/` folder, the identifier is namespaced, and `basic_render_parameters {material, texture}` is required. `particles_add` is the "additive blend mode … useful for effects that need to 'glow'" ([MS Learn, Introduction to Particles](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/particlesreference/particlesintroduction)). The tint reads `"minecraft:particle_appearance_tinting": {"color": ["variable.color.r","variable.color.g","variable.color.b",1.0]}`, as in the retail-verified stage-0 particle.

**Wire format.** `spawn_particle_effect` (0x76) carries `particle_name` and `molang_variables` as a JSON string (bedrock-protocol `minecraft-data` `latest/proto.yml` under tests/e2e/bot/node_modules). A bot can therefore verify headlessly who receives a particle.

## 3. Sounds (stable, identical in FROM)
```ts
// Dimension (TO 7761 | FROM 6188): "Plays a sound for all players." restricted note 7744
playSound(soundId: string, location: Vector3, soundOptions?: WorldSoundOptions): void;
//   @throws PropertyOutOfBoundsError: "volume is less than 0.0", "pitch is less than 0.01" (also mentions fade, which WorldSoundOptions doesn't have)
// Player (TO 16625 | FROM 13169): "Plays a sound that only this particular player can hear." restricted note 16591; "can throw errors"
playSound(soundId: string, soundOptions?: PlayerSoundOptions): void;
```
```ts
// PlayerSoundOptions (TO 24338 | FROM 19231)
24345    location?: Vector3;   // "if not specified, the sound is played near a player."
24351    pitch?: number;
24357    volume?: number;
// WorldSoundOptions (TO 25168 | FROM 19807)
25174    pitch?: number;
25180    volume?: number;      // "Relative volume and space by which this sound is heard."
```
Neither options interface has `fade` or `loop` (tsc TS2353; `fade`/`loop` exist only in `MusicOptions`). Neither method returns a handle in 2.8.0.

**Vanilla sound IDs** all exist in [bedrock-samples `resource_pack/sounds/sound_definitions.json`](https://github.com/Mojang/bedrock-samples/blob/main/resource_pack/sounds/sound_definitions.json), main branch:

| sound ID | line |
|---|---|
| `camera.take_picture` | 7817 (category "player", sounds/camera/camera_snap1..3) |
| `item.book.page_turn` | 12165 |
| `item.spyglass.use` | 12371 |
| `random.click` | 31264 |
| `ui.cartography_table.take_result` | 33806 |

- Shutter for the photographer only: `player.playSound("camera.take_picture")`.
- Shutter audible to bystanders: `player.dimension.playSound("camera.take_picture", player.location, {volume: 1})`.
- Bots see script sounds as `play_sound {name, coordinates×8, volume, pitch}` (playbook §4).

## 4. Related helper used by thermal markers
```ts
8918    getAABB(): AABB;   // Entity, "Gets the entity's collision bounds." @throws InvalidEntityError; not in FROM typings (stable since 2.4.0)
22348   export interface AABB { center: Vector3; extent: Vector3; }   // extent = half size
```

## Aside (outside the render scope, cheap to fix)
CLAUDE.md is out of sync with the code. "Tech stack" (line 59) still says `@minecraft/server` 2.1.0 / `min_engine_version` 1.21.100, and the 2026-12-12 decision (lines 24-25) says "not applied yet". The manifest and package.json at HEAD are already 2.8.0 / 1.26.30 (commit 252842f).

### Uncertainties (render)

- Do shapes survive a restart or /reload? Nothing in the typings says. Cheapest check: on BDS 1.26.66.1 (local), a spike adds 3 shapes once, guarded by a world dynamic property, then restart the server and run /reload. Afterwards, check `typeof world.primitiveShapesManager.getShapes === 'function'` (that runtime binds 2.10+) and log `getShapes().length`. For 1.26.30 itself, a bedrock-protocol bot counts raw packets with id 0x148 (server_script_debug_drawer) after joining. Count raw ids rather than parsing: the 3.61.0 schema may be outdated.
- What are `maxShapes` and the limit semantics? Is the value per pack or global, what does a call past the limit throw (PrimitiveShapeError vs EngineError), and what happens when the same TextPrimitive is added twice? Cheapest check: a BDS script on worldLoad logs maxShapes, then loops `addText(new TextPrimitive({dimension:ow,x:i,y:100,z:0},'x'), ow)` until it throws and logs i, e.constructor.name and e.message. Then call addText(t) twice.
- What is the text length limit for `setText` (it declares ArgumentOutOfBoundsError), and is it counted in characters or UTF-8 bytes? The constructor declares no @throws, so does a long text throw there, get truncated, or pass? This matters for 48x27 glyph pictures: 1,296 PUA characters, about 3.9 KB. Cheapest check: a BDS script binary-searches n for 'x'.repeat(n) and ''.repeat(n) through both the constructor and setText, logging the thrown maxValue.
- Defaults and getter semantics are not in the typings. Defaults: color, scale, rotation, useRotation, backgroundColorOverride, maximumRenderDistance, hasDuration. Getters: do `rotation` and `visibleTo` return copies, so that `t.rotation.y = 90` and `t.visibleTo.push(p)` silently do nothing? Cheapest check: a BDS script that JSON-logs a fresh TextPrimitive, mutates the returned objects, and reads them back.
- How does dimension resolution work? Does a Vector3 constructor plus `addText(t)` without a dimension leave `t.dimension` undefined (shown in all dimensions)? Which wins when the constructor has a DimensionLocation and addText gets a different dimension? Does `setLocation({x,y,z})` clear the dimension? Cheapest check: a BDS script logs `t.dimension?.id` after each step. Confirming the 'all dimensions' rendering needs a client in the Nether.
- Is `visibleTo` safe when a listed player disconnects? If the engine drops the invalid Player and the list becomes empty, the shape becomes visible to everyone. Cheapest check: two real-client bots on BDS 1.26.66.1. Make shape visibleTo=[A], disconnect A, join B, and count the 0x148 packets B receives. A separate scripted check: log `t.visibleTo.length` after A leaves.
- Restricted and early execution for primitive shapes. Does `addText` or a property setter throw inside a before-event or custom-command callback? (The typings have no restricted note, unlike spawnParticle/playSound.) Do `new TextPrimitive` and `new MolangVariableMap()` throw at module top level? Cheapest check: a BDS script with a top-level try/catch, plus a test custom command whose callback calls addText directly, run from the server console.
- Rendering questions that only a real client can settle, so no headless option: do the add-on's font glyph sheets (glyph_E9 PUA characters) render inside a TextPrimitive? Do § codes work? Does `color` tint glyph images (white is presumably needed)? Is `backgroundColorOverride` alpha 0 honoured? What are the rotation units and yaw convention (degrees, and which yaw faces +Z)? Is there z-fighting with depthTest=true when flush to a block face? How does scale map to GUI pixels? The retail-client probe for this already exists (spike commit 58694c7: ops wall / wallglyph), but its results are not recorded in DESIGN.md or CLAUDE.md. Next step: run that scene with four TextPrimitives labelled N/E/S/W at yaw 0/90/180/270.
- Runtime binding versus typings. Per the verified binding fact, a 2.8.0 pack on BDS 1.26.66.1/1.26.70.3 likely gets the newest compatible 2.x at runtime. So members missing from 1.26.30 (lineGapHeight, getShapes, hiddenFrom; possibly a SoundInstance returned from playSound) could exist in E2E runs and hide misuse reached through `any` casts. 2.8.0 defaults may also differ. Cheapest check: the minimum-version smoke on BDS 1.26.30.x, which needs the owner's approval for the download, logging `'lineGapHeight' in t`, `typeof manager.getShapes` and the return value of playSound.
- What happens with a typo in a particle or sound ID? The server has no way to check the client's resource-pack assets, so the call probably neither throws nor shows anything. Cheapest headless check: a BDS script calls `player.spawnParticle('filmcam:nope', …)` and `playSound('nope.nope')` with try/catch and logs the result. A bot confirms the spawn_particle_effect and play_sound packets are still sent to the target only. Whether the asset actually shows or plays needs a real client.
- When do the MolangVariableMap setters throw (each says 'can throw errors')? Candidates: a name without the 'variable.' prefix, colour components outside 0..1, NaN. Cheapest check: a BDS script tries each case in try/catch and logs the errors. Clamp to 0..1 in the meantime.
- How far is a Dimension.playSound shutter audible? `camera.take_picture` uses `__use_legacy_max_distance` with a null max_distance, so the range follows legacy rules scaled by volume, and neither the typings nor the docs give the figure. Cheapest check: bots at 8/16/24/32 blocks record whether they receive the play_sound packet (the packet carries no range field, so actual audibility needs a real client).

# Items and blocks reference: @minecraft/server 2.8.0 (stable), server-ui 2.0.0 (unchanged)

TO = `/Users/alex/Dev/minecraft-film-camera/node_modules/@minecraft/server/index.d.ts` (2.8.0). FROM = `/Users/alex/Dev/minecraft-security-cams/node_modules/@minecraft/server/index.d.ts` (2.1.0). Every member below comes from the stable npm 2.8.0 typings. None has an `@beta` marker.

**Legend**
- **R**: the typings say it "can't be called / edited in restricted-execution mode". Restricted mode covers before-event callbacks and custom-command callbacks. FROM uses the older words "read-only mode" for the same thing.
- **EE**: "can be called in early-execution mode".
- **FROM?**: whether the member already exists in the 2.1.0 typings.
- server-ui is 2.0.0 on both sides, so it adds nothing in this area.

The tables below are member lists. The subscripts and line notes are my summary of the doc comments.

## 1. ItemStack (TO L14511–14959)
| Line | Signature (verbatim) | Notes | FROM? |
|---|---|---|---|
| 14524 | `amount: number;` | R. Bounds [1,255], clamped to the max stack size. Throws outside 1–255. | yes |
| 14532 | `readonly isStackable: boolean;` | Doc: stackable if "maximum stack size is greater than 1 and the item does not contain any custom data or properties". | yes |
| 14540 | `keepOnDeath: boolean;` | R | yes |
| 14550 | `readonly localizationKey: string;` | can throw EngineError | yes |
| 14559 | `lockMode: ItemLockMode;` | R. `ItemLockMode` at L2209: `inventory` / `none` / `slot`. | yes |
| 14567 | `readonly maxAmount: number;` | | yes |
| 14579 | `nameTag?: string;` | R. Throws if longer than 255 characters. `''` or `undefined` removes it. | yes |
| 14593 | `readonly typeId: string;` | | yes |
| 14602 | `readonly weight: number;` | for storage items | **no** |
| 14623 | `constructor(itemType: ItemType \| string, amount?: number);` | Throws on an invalid type. No EE note: never call it in startup or at module top level. | yes |
| 14630 | `clearDynamicProperties(): void;` | | yes |
| 14639 | `clone(): ItemStack;` | includes custom data | yes |
| 14703 | `getComponent<T extends string>(componentId: T): ItemComponentReturnType<T> \| undefined;` | A custom id returns `ItemCustomComponentInstance` (L13993: `readonly customComponentParameters: CustomComponentParameters;`). | yes |
| 14721 | `getDynamicProperty(identifier: string): boolean \| number \| string \| Vector3 \| undefined;` | | yes |
| 14730 | `getDynamicPropertyIds(): string[];` | | yes |
| 14741 | `getDynamicPropertyTotalByteCount(): number;` | keys + values, in bytes | yes |
| 14751 | `getLore(): string[];` | | yes |
| 14762 | `getRawLore(): RawMessage[];` | String lines come back as `{text}`. | **no** |
| 14807 | `isStackableWith(itemStack: ItemStack): boolean;` | | yes |
| 14903 | `setDynamicProperties(values: Record<string, boolean \| number \| string \| Vector3 \| undefined>): void;` | Throws ArgumentOutOfBoundsError or UnsupportedFunctionalityError. | **no** |
| 14921 | `setDynamicProperty(identifier: string, value?: boolean \| number \| string \| Vector3): void;` | "only works with non-stackable items". Throws ArgumentOutOfBoundsError or UnsupportedFunctionalityError. No R note. | yes |
| 14958 | `setLore(loreList?: (RawMessage \| string)[]): void;` | R. At most 20 lines of at most 50 characters each. Throws ArgumentOutOfBoundsError or Error. | **changed**: FROM is `setLore(loreList?: string[]): void;` (FROM L12162) |

**Lore accepts RawMessage in 2.8.0**, for example `{translate:'filmcam.lore.frames', with:['3','12']}`, so each player can read it in their own language. Whether the 50-character limit counts the key or the rendered text is unknown (see uncertainties).

## 2. ContainerSlot (TO L6656–7044): a live reference to a slot
Every member throws `InvalidContainerSlotError` once the slot or its container is invalid. Check `readonly isValid: boolean;` (L6690) first.

| Line | Signature (verbatim) | Notes | FROM? |
|---|---|---|---|
| 6670 | `amount: number;` | R | yes |
| 6682 | `readonly isStackable: boolean;` | | yes |
| 6711 | `lockMode: ItemLockMode;` | R | yes |
| 6736 | `nameTag?: string;` | R, at most 255 characters | yes |
| 6760 | `readonly typeId: string;` | throws when empty or invalid | yes |
| 6771 | `clearDynamicProperties(): void;` | | yes |
| 6805 | `getDynamicProperty(identifier: string): boolean \| number \| string \| Vector3 \| undefined;` | | yes |
| 6818 | `getDynamicPropertyIds(): string[];` | | yes |
| 6833 | `getDynamicPropertyTotalByteCount(): number;` | | yes |
| 6847 | `getItem(): ItemStack \| undefined;` | "Returns a **copy** of the item in the slot" | yes |
| 6861 / 6875 | `getLore(): string[];` / `getRawLore(): RawMessage[];` | | yes / **no** |
| 6897 | `hasItem(): boolean;` | | yes |
| 6987 | `setDynamicProperties(values: Record<string, boolean \| number \| string \| Vector3 \| undefined>): void;` | | **no** |
| 7006 | `setDynamicProperty(identifier: string, value?: boolean \| number \| string \| Vector3): void;` | Writes straight into the slot. No R note. | yes |
| 7023 | `setItem(itemStack?: ItemStack): void;` | R. Throws ContainerRulesError. | yes |
| 7043 | `setLore(loreList?: (RawMessage \| string)[]): void;` | R | **changed** (FROM `string[]`) |

## 3. Container, inventories, hand
**Container** (L6323–6650):
- `readonly emptySlotsCount: number;` (6340). Throws if the container is invalid. FROM: yes.
- `readonly size: number;` (6359). The player inventory is 36 slots: 9 hotbar + 27. FROM: yes.
- `readonly containerRules?: ContainerRules;` (6332) and `readonly weight: number;` (6368). FROM: **no**.
- `addItem(itemStack: ItemStack): ItemStack | undefined;` (6386). R. Throws `ContainerRulesError` or `Error`. **The meaning of the return value is not documented**, neither in the typings nor on [MS Learn Container](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/container?view=minecraft-bedrock-stable). FROM: yes.
- `getItem(slot: number): ItemStack | undefined;` (6485). Returns a copy. Throws if the container is invalid or the index is out of bounds. FROM: yes.
- `getSlot(slot: number): ContainerSlot;` (6499). FROM: yes.
- `setItem(slot: number, itemStack?: ItemStack): void;` (6573). R. `undefined` clears the slot. FROM: yes.
- `moveItem(fromSlot: number, toSlot: number, toContainer: Container): void;` (6552). R.
- `swapItems(slot: number, otherSlot: number, otherContainer: Container): void;` (6597). R.
- `transferItem(fromSlot: number, toContainer: Container): ItemStack | undefined;` (6649). R. Documented: it returns "the items that couldn't be transferred", or `undefined` when everything moved. FROM: yes.
- Also `find`, `findLast`, `contains`, `firstEmptySlot`, `firstItem`, `clearAll` (6396–6449), all FROM: yes.

**Other inventory and hand members**
- `EntityInventoryComponent` (L10876): `readonly container: Container;` (10903). In 2.x it throws if the entity is invalid. `static readonly componentId = 'minecraft:inventory';` FROM: yes.
- `EntityEquippableComponent` (L10213), `'minecraft:equippable'`:
  - `getEquipment(equipmentSlot: EquipmentSlot): ItemStack | undefined;` (10245) returns a copy.
  - `getEquipmentSlot(equipmentSlot: EquipmentSlot): ContainerSlot;` (10258).
  - `setEquipment(equipmentSlot: EquipmentSlot, itemStack?: ItemStack): boolean;` (10271) is R.
  - `EquipmentSlot.Mainhand = 'Mainhand'` (L1586). All FROM: yes.
- `Player.selectedSlotIndex: number;` (L16464), R. FROM: yes.
- `Dimension.spawnItem(itemStack: ItemStack, location: Vector3): Entity;` (L7977), R. FROM: yes.
- `BlockInventoryComponent.container?: Container;` (L4959).
- `ItemTypes.get(itemId: string): ItemType | undefined;` (15239) and `BlockTypes.get(typeName: string): BlockType | undefined;` (5799).
- `world.afterEvents.playerInventoryItemChange` (L22101) takes the options `InventoryItemEventOptions` (L24020: `allowedSlots`, `includeItems`, `excludeItems`, `includeTags`, `excludeTags`, `ignoreQuantityChange`, `inventoryType`). FROM: yes.

## 4. Dynamic properties
**World** (all FROM: yes, except setDynamicProperties):
- `clearDynamicProperties(): void;` (21306)
- `getDynamicProperty(identifier: string): boolean | number | string | Vector3 | undefined;` (21447)
- `getDynamicPropertyIds(): string[];` (21456)
- `getDynamicPropertyTotalByteCount(): number;` (21464)
- `setDynamicProperties(values: Record<string, boolean | number | string | Vector3 | undefined>): void;` (21646), FROM: **no**
- `setDynamicProperty(identifier: string, value?: boolean | number | string | Vector3): void;` (21725)

**Limits and rules**
- The typings give no numeric limit, only `ArgumentOutOfBoundsError`.
- Verified on BDS: 32767 per string (32768 throws), tested on item properties. The playbook says "≤ 32767 UTF-8 bytes". A third-party doc also says bytes ([jaylydev](https://jaylydev.github.io/scriptapi-docs/features/dynamic-properties.html)).
- No total per world or per item is documented. Use `getDynamicPropertyTotalByteCount()` for diagnostics.
- Properties are scoped to the BP header uuid.
- **tsc can't see this**: `World.setDynamicProperty` has no R note, but the playbook (§4) says it fails in before-events. Defer it with `system.run`.

**Item properties**
- Only on non-stackable items. The camera, snapshot and exposed film need `"minecraft:max_stack_size": 1`. An unexposed stackable film roll can't hold data.
- **tsc can't see this**: `getItem()`, `getEquipment()` and every event's `itemStack` are copies. `ev.itemStack.setDynamicProperty(...)` changes nothing in the inventory. Write through `getEquipmentSlot(EquipmentSlot.Mainhand)` / `container.getSlot(player.selectedSlotIndex)`, or call `setItem` on the modified copy.

**Photo encoding trap**: the glyph pictures use private-use characters (U+E2xx), which take 3 bytes each in UTF-8. If the limit really is in bytes, one property holds only ~10922 such characters. Store the pixels as ASCII (palette indices) and map them to glyphs when displaying.

## 5. Custom item components
Registration:
- `system.beforeEvents.startup` (L20622, EE) → `StartupEvent` (L19946).
- `readonly itemComponentRegistry: ItemComponentRegistry;` (19971, EE) and `readonly blockComponentRegistry: BlockComponentRegistry;` (19953, EE). New in 2.8.0: `dimensionRegistry` (19965).
- `registerCustomComponent(name: string, itemCustomComponent: ItemCustomComponent): void;` (L13867, EE). The name must have a namespace.
- It throws `CustomComponentInvalidRegistryError` (outside startup), `ItemCustomComponentAlreadyRegisteredError`, `ItemCustomComponentReloadNewComponentError` / `ReloadNewEventError` (after `/reload` the component or event set is new → restart), `ItemCustomComponentReloadVersionError`, `NamespaceNameError` and `EngineError`. The error classes are at L25481–25510.

`ItemCustomComponent` (L24073–24127; the same 7 members in FROM):
```ts
onBeforeDurabilityDamage?: (arg0: ItemComponentBeforeDurabilityDamageEvent, arg1: CustomComponentParameters) => void;
onCompleteUse?: (arg0: ItemComponentCompleteUseEvent, arg1: CustomComponentParameters) => void;   // 24091
onConsume?: (arg0: ItemComponentConsumeEvent, arg1: CustomComponentParameters) => void;           // 24098
onHitEntity?: (arg0: ItemComponentHitEntityEvent, arg1: CustomComponentParameters) => void;
onMineBlock?: (arg0: ItemComponentMineBlockEvent, arg1: CustomComponentParameters) => void;
onUse?: (arg0: ItemComponentUseEvent, arg1: CustomComponentParameters) => void;                   // 24119
onUseOn?: (arg0: ItemComponentUseOnEvent, arg1: CustomComponentParameters) => void;               // 24126
```

Event fields (all FROM: yes):
- `ItemComponentUseEvent` (13873): `readonly itemStack?: ItemStack;` `readonly source: Player;`
- `ItemComponentUseOnEvent extends ItemUseOnEvent` (13894): `readonly source: Entity;` `readonly usedOnBlockPermutation: BlockPermutation;`. The `source` is an Entity, so check `instanceof Player`.
- `ItemUseOnEvent` (15348): `readonly block: Block;` `readonly blockFace: Direction;` `readonly faceLocation: Vector3;` `readonly itemStack: ItemStack;`
- `ItemComponentConsumeEvent` (13750): `readonly itemStack: ItemStack;` `readonly source: Entity;`. Needs `minecraft:food`.
- `ItemComponentCompleteUseEvent extends ItemCompleteUseEvent` (13743/13681): `readonly itemStack: ItemStack;` `readonly source: Player;`. Needs `minecraft:use_modifiers` with `use_duration` > 0.
- `CustomComponentParameters` (7130): `readonly params: unknown;`

## 6. Custom block components
- `registerCustomComponent(name: string, customComponent: BlockCustomComponent): void;` (L4629, EE). It throws the `BlockCustomComponent*Error` classes (L25184–25199), `CustomComponentInvalidRegistryError`, `NamespaceNameError` and `EngineError`.
- `BlockCustomComponent` (L22447–22534):
  - In FROM: `beforeOnPlayerPlace` (22454), `onEntityFallOn`, `onPlace` (22489), `onPlayerBreak` (22490), `onPlayerInteract` (22498), `onRandomTick`, `onStepOff`, `onStepOn`, `onTick` (22533).
  - **New since 2.1.0**: `onBlockStateChange` (22455), `onBreak` (22468), `onEntity` (22475), `onRedstoneUpdate` (22513).
  - The signature shape is `onPlayerInteract?: (arg0: BlockComponentPlayerInteractEvent, arg1: CustomComponentParameters) => void;`

Event classes (all extend `BlockEvent` L4783: `readonly block: Block;` `readonly dimension: Dimension;`):
- `BlockComponentPlayerInteractEvent` (4514): `readonly face: Direction;` `readonly faceLocation?: Vector3;` `readonly player?: Player;`. It has **no itemStack**: read the hand through equippable. FROM: yes.
- `BlockComponentOnPlaceEvent` (4477): `readonly previousBlock: BlockPermutation;`
- `BlockComponentPlayerBreakEvent` (4492): `readonly brokenBlockPermutation: BlockPermutation;` `readonly player?: Player;`
- `BlockComponentTickEvent` (4666): no fields. Without the `minecraft:tick` component in the block JSON this is a content error ([MS Learn minecraft:tick](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/examples/blockcomponents/minecraftblock_tick): `interval_range` [min,max] in ticks, `looping` defaults to true).
- `BlockComponentPlayerPlaceBeforeEvent` (4542): `cancel: boolean;` `readonly face: Direction;` `permutationToPlace: BlockPermutation;` `readonly player?: Player;`
- **New** `BlockComponentBlockBreakEvent` (4385): `readonly blockDestructionSource?: Block;` `readonly brokenBlockPermutation: BlockPermutation;` `readonly entitySource?: Entity;`. Doc (22458–22467): not fired by permutation changes; `/fill` and `/setblock` fire it only in destroy mode; not fired for blocks with `minecraft:replaceable`.
- **New** `BlockComponentBlockStateChangeEvent` (4413): `readonly previousPermutation: BlockPermutation;`
- `getComponent('filmcam:frame')` on a Block returns `BlockCustomComponentInstance` (L4774), which has `customComponentParameters`.

**Not in 2.8.0, so don't use them**:
- `onNamedTick` / `onNeighborChanged`: the current MS Learn page lists them for a newer version ([BlockCustomComponent](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/blockcustomcomponent?view=minecraft-bedrock-stable)).
- `world.beforeEvents.playerPlaceBlock`: absent from stable 2.8.0. Use `beforeOnPlayerPlace` on our own blocks.
- No block dynamic-properties component: keep per-block data in world properties keyed `filmcam:frame|<dimension.id>|x|y|z`.

## 7. World events (all subscribe/unsubscribe are EE; before-event callbacks run with restricted-execution privilege)
- `world.beforeEvents.playerInteractWithBlock` (22296) → `PlayerInteractWithBlockBeforeEvent` (17694): `readonly block: Block;` `readonly blockFace: Direction;` `cancel: boolean;` `readonly faceLocation: Vector3;` `readonly isFirstEvent: boolean;` `readonly itemStack?: ItemStack;` `readonly player: Player;`
- `world.afterEvents.playerInteractWithBlock` (22084) → `PlayerInteractWithBlockAfterEvent` (17607): `readonly beforeItemStack?: ItemStack;` `block`, `blockFace`, `faceLocation`, `isFirstEvent`, `readonly itemStack?: ItemStack;` `player`.
- `world.afterEvents.playerPlaceBlock` (22127) → `PlayerPlaceBlockAfterEvent` (18152): `readonly player: Player;` (+ block, dimension). Subscribe takes `options?: BlockEventOptions` (L22539: `blockTypes?: string[];` `permutations?: BlockPermutation[];`).
- `world.beforeEvents.playerBreakBlock` (22282) → `PlayerBreakBlockBeforeEvent` (17025): `cancel: boolean;` `itemStack?: ItemStack;` `readonly player: Player;`. Takes options.
- `world.afterEvents.playerBreakBlock` (22023) → (16956): `readonly brokenBlockPermutation: BlockPermutation;` `readonly itemStackAfterBreak?: ItemStack;` `readonly itemStackBeforeBreak?: ItemStack;` `readonly player: Player;`
- `world.afterEvents.blockExplode` (21780) → `BlockExplodeAfterEvent` (4805): `readonly explodedBlockPermutation: BlockPermutation;` `readonly source?: Entity;`. Fired per block.
- `world.beforeEvents.explosion` (22265): `ExplosionBeforeEvent` `cancel`, `getImpactedBlocks(): Block[];` `setImpactedBlocks(blocks: Block[]): void;`
- Item-use events, all FROM: yes:
  - `afterEvents.itemUse` (21999): `itemStack: ItemStack; readonly source: Player;`
  - `beforeEvents.itemUse` (22274): adds `cancel`.
  - `itemStartUse` / `itemStopUse` / `itemReleaseUse` / `itemCompleteUse` carry `useDuration`.

All of these exist in FROM. 2.8.0 adds `afterEvents.blockContainerOpened/Closed` and `beforeEvents.entityItemPickup`.

## 8. BlockPermutation and Block
**BlockPermutation** (L5082):
```ts
getAllStates(): Record<string, boolean | number | string>;                                   // 5130
getState<T extends keyof minecraftvanilladata.BlockStateSuperset>(stateName: T): minecraftvanilladata.BlockStateSuperset[T] | undefined;  // 5154
withState<T extends keyof minecraftvanilladata.BlockStateSuperset>(name: T, value: minecraftvanilladata.BlockStateSuperset[T]): BlockPermutation;  // 5235, throws
static resolve<T extends string = minecraftvanilladata.MinecraftBlockTypes>(blockName: T, states?: BlockStateArg<T>): BlockPermutation;  // 5291, throws
matches<T extends string = minecraftvanilladata.MinecraftBlockTypes>(blockName: T, states?: BlockStateArg<T>): boolean;  // 5220
getItemStack(amount?: number): ItemStack | undefined;                                         // 5143
```
- New: `readonly localizationKey: string;` (5090).
- **Typecheck trap (verified with tsc in scratch)**: `withState('filmcam:process', …)` and `getState('filmcam:process')` fail with TS2345 under checkJs, because custom state names aren't in `BlockStateSuperset`. Vanilla `'minecraft:cardinal_direction'` is fine. Workarounds that compile:
  - `perm.getAllStates()['filmcam:process']`
  - `BlockPermutation.resolve(block.typeId, {...perm.getAllStates(), 'filmcam:process': 'bw'})`
  - `withState(/** @type {any} */ ('filmcam:process'), v)`

**Block**:
- `setPermutation(permutation: BlockPermutation): void;` (4297). R. Throws `LocationInUnloadedChunkError` or `LocationOutOfWorldBoundariesError`.
- `setType(blockType: BlockType | string): void;` (4315). R.
- `readonly permutation: BlockPermutation;` (3870), `readonly isValid: boolean;` (3828), `getItemStack(amount?: number, withData?: boolean): ItemStack | undefined;` (4065).
- `getComponent<T extends string>(componentId: T): BlockComponentReturnType<T> | undefined;` (4029).
- New since 2.1.0: `getComponents()`, `hasComponent()`, `getLightLevel()`, `getSkyLightLevel()` (the last two are R).
- `Dimension.setBlockPermutation(location: Vector3, permutation: BlockPermutation): void;` (7804) is R.

## 9. JSON facts (cited)
**Custom components V2 (flattened)**
- Put the custom id as a key in `components`, e.g. `"filmcam:frame": {"size": 1}`. The object arrives as `params`. Permutation components override base components ([MS Learn custom components](https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/custom-components)).
- `minecraft:custom_components` is deprecated ([item page](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_custom_components); [v2 overview](https://learn.microsoft.com/en-us/minecraft/creator/documents/scripting/v2-overview)).
- V2 needs JSON format_version ≥ 1.21.90 (community changelog mirror only: [wiki](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Bedrock_Edition_1.21.90/Development_versions)).
- **Known engine bug, open**: any custom component makes a block always interactable. It blocks placing against it and using some items while looking at it ([MCPE-186594](https://mojira.dev/MCPE-186594)).

**Item format and components**
- bedrock-samples main uses item `format_version` `"1.26.30"` ([apple.json](https://raw.githubusercontent.com/Mojang/bedrock-samples/main/behavior_pack/items/apple.json)). Icon form: `"minecraft:icon": {"textures": {"default": "<item_texture key>"}}`.
- `"minecraft:max_stack_size": 1` (integer shorthand, needs ≥ 1.20.10) ([MS Learn](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_max_stack_size)).
- `minecraft:use_modifiers` takes `use_duration` (seconds), `movement_modifier` (≤ 1), `start_sound`, `emit_vibrations`, and `start_using` (needs ≥ 1.26.30) ([MS Learn](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_use_modifiers)).
- `minecraft:cooldown` takes `{"category", "duration"}` and `type` use/attack (≥ 1.21.130) ([MS Learn](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/examples/itemcomponents/minecraft_cooldown)). Script side: `ItemCooldownComponent.startCooldown(player: Player): void;` (L13986, R) and `getCooldownTicksRemaining(player: Player): number;` (13962).

**Blocks**
- Facing via the trait `"minecraft:placement_direction": {"enabled_states": ["minecraft:cardinal_direction"]}`, or `placement_position` → `minecraft:block_face` for wall mounting, plus `minecraft:transformation` permutations ([MS Learn block traits](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/examples/blocktraits)).
- `"minecraft:movable": {"movement_type": "immovable"}` needs ≥ 1.21.100 ([MS Learn](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/examples/blockcomponents/minecraftblock_movable)).
- Component list (destructible_by_explosion, loot, map_color, material_instances, …): [MS Learn](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/examples/blockcomponents/blockcomponentslist).
- bedrock-samples main blocks use format_version 1.26.70 ([polished_calcite_stairs](https://raw.githubusercontent.com/Mojang/bedrock-samples/main/behavior_pack/blocks/polished_calcite_stairs.block.json)). Keep ours at or below 1.26.30.

## 10. Code patterns
1. **Startup**: register all components inside the existing `system.beforeEvents.startup` handler (main.js L62). Never construct an `ItemStack` there.
2. **Shutter**: handle the camera's `onUse` and `onUseOn` (or `itemUse` + `playerInteractWithBlock`). A tap on a block never fires itemUse (playbook §4), so shooting at a near wall arrives as onUseOn or playerInteractWithBlock. Debounce held repeats: `isFirstEvent`, or ≥ 10 ticks.
3. **Writing frames**:
   - Get `const slot = player.getComponent('equippable').getEquipmentSlot(EquipmentSlot.Mainhand)`.
   - Then, in `system.run`, re-check `slot.isValid && slot.typeId === 'filmcam:camera'` and your own `filmcam:uid` property.
   - Then call `slot.setDynamicProperty(...)`.
4. **Giving snapshots**: if `container.emptySlotsCount === 0`, use `dimension.spawnItem(stack, loc)`. Otherwise call `addItem` and treat a returned stack as leftover to spawn.
5. **Frame and table removal**: `onBreak` (new; covers player, explosion and `/fill destroy`) + `onPlayerBreak` + `blockExplode` + a poll for `/setblock` replace. Use `minecraft:movable` immovable so pistons can't move them.
6. **Lore**: RawMessage `translate` lines (≤ 20 lines). Set it before `setItem`, or with `slot.setLore` (R → defer).

### Uncertainties (items-blocks)

- Settle all of these on BDS 1.26.66.1 or 1.26.70.3 (CLAUDE.md's new E2E targets), never on 1.26.13.1. 1.26.13 supports stable server only up to 2.6.0, so a pack whose manifest declares @minecraft/server 2.8.0 will not load its script module there. Check this before you trust any E2E result. The minimum-version smoke needs a BDS 1.26.30.x, which is a download that needs the owner's yes.
- Dynamic property string limit, UTF-16 units vs UTF-8 bytes: the verified 32767 was most likely ASCII. Experiment (BDS script): on a max_stack_size-1 item, setDynamicProperty with ''.repeat(10922) and with .repeat(10923), then .repeat(32767). Log which ones throw and getDynamicPropertyTotalByteCount(). Repeat with world.setDynamicProperty. This decides the photo encoding.
- Container.addItem return value and full-inventory behaviour are not documented. Experiment (BDS + simulated player): fill all 36 slots, then addItem a non-stackable filmcam item and a 64-stack of paper into a partly filled inventory. Log whether it throws, what it returns (typeId/amount), and whether the original stack object is mutated.
- Whether custom-component callbacks run in restricted mode (onUse, onUseOn, onPlayerInteract, onPlayerBreak, onBreak, onPlace, onTick, beforeOnPlayerPlace). The typings say nothing. Experiment (BDS, simulated player useItemInSlot / useItemInSlotOnBlock / interactWithBlock / breakBlock): in each callback, try world.setDynamicProperty('filmcam:probe', 1) and container.setItem, and log success or the error. Expected: only beforeOnPlayerPlace is restricted. Until this is proven, defer writes and form.show with system.run.
- ContainerSlot.setDynamicProperty / ItemStack.setDynamicProperty carry no restricted-execution note, unlike setLore/setItem. Experiment: call slot.setDynamicProperty inside world.beforeEvents.playerInteractWithBlock and inside beforeEvents.itemUse, and log whether it throws.
- Copy semantics: does writing to ev.itemStack (onUse, itemUse, playerInteractWithBlock) ever persist? Experiment: in onUse, ev.itemStack.setDynamicProperty('k','v'), then 2 ticks later read the mainhand slot's getDynamicProperty('k'). Expect undefined.
- Event precedence for a custom block with custom components (frame, darkroom table) when the player holds the camera, a snapshot or a block item: which of world.beforeEvents.playerInteractWithBlock, the item's onUseOn and the block's onPlayerInteract fire, in what order? Does cancel in the before-event suppress onPlayerInteract and onUseOn? Is a held block item placed? Experiment (BDS simulated player useItemInSlotOnBlock against the custom block): log every handler with the tick. Also check sneaking, which a real-client bot or the retail game must do because sims can't sneak-use reliably. Related: MCPE-186594 says custom-component blocks are always interactable, which could swallow the camera's shutter press when the player aims at a frame on a wall. The cheapest decisive check is the retail client: hold the camera, look at a frame, press use.
- onBreak timing: when it fires, is ev.block already air, and is the custom block's own loot already dropped? Does it fire for a creative-mode break, an explosion, '/setblock ~ ~ ~ air destroy' and '/setblock … replace'? Experiment: BDS script logging ev.block.typeId, brokenBlockPermutation.type.id, entitySource?.typeId for each removal path, then scan for item entities.
- Does onPlace fire for script setPermutation, /setblock and structure loads, or only for player placement? Experiment: BDS script places the block by each path and counts onPlace calls.
- setLore with RawMessage: does the 50-character / 20-line limit apply to the translate key or to the rendered text? What does getLore() return for RawMessage lines? Does each client render its own language? Experiment: BDS script setLore([{translate:'x'.repeat(60)}]) and a 21-line array, catching errors. Log getLore() and getRawLore(). Check rendering with the retail client in ru_RU and en_US.
- isStackable vs custom data: the doc says an item with custom data is not stackable. Does setDynamicProperty then work on a max_stack_size-16 item after setLore or nameTag, or is it decided only by the max stack size? Experiment: BDS script on new ItemStack('paper') with nameTag set, then setDynamicProperty, and log whether it throws. This decides whether the film roll must be a separate non-stackable 'exposed film' item.
- Custom component V2 JSON acceptance: which block/item format_version strings this engine accepts (1.26.30? 1.21.130?). The playbook saw 1.21.40 rejected with 'Unexpected version for the loaded data', and BDS-22866 reports ≥ 1.21.90 V2 blocks failing. Experiment: start BDS 1.26.66.1 with a minimal block (format 1.26.30, a flattened 'filmcam:frame': {} component, minecraft:tick) and a minimal item, then grep the content log for errors and check BlockTypes.get / ItemTypes.get.
- Does onUseOn (and playerInteractWithBlock) repeat while use is held on touch and controller, without an isFirstEvent field in ItemComponentUseOnEvent? Experiment: real-client bot (inventory_transaction use-on-block sent repeatedly) or the retail client holding a tap, counting callbacks per second.
- Unregistered custom component referenced in JSON (e.g. after renaming in script): content error or silent? Experiment: BDS start with the JSON key present but no registerCustomComponent call, then grep the content log.
