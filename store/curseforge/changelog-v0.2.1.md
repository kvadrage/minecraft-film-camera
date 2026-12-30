- Photos in true colour and four times the detail (160×120): no grain, see-through grass in front of the lens, cows,
  sheep and other common mobs with heads and legs.
- Colours closer to the game's, measured beside the game itself (in the Android emulator's software renderer at
  render distance 7, in plains; no real device and no other setting was measured): the sky at every time of day and in
  rain and thunder — lighter away from the sun and darker facing it, orange sunrises and sunsets, grey rain, a square
  sun and a spotted full moon, both whole even low over the horizon when shot from the ground; the haze follows the
  game's fog at render distance 7 — none at middle distances in clear weather, in the rain the land greys from 26
  blocks, and past what the camera can see the land fades into the fog instead of a band of sky colour.
- Blocks, flowers, leaves and water closer to the game's colours: wool, concrete, bricks and terracotta in their own
  colours, grass blocks with dirt sides, flowers with coloured petals, leaves yellow-green by day (azaleas olive) and
  green on every side, also at dawn, at dusk, at night and in the rain, water grey-blue with the bottom showing near
  the shore; dusk, dawn and night darker, lit by the light measured in the game. Frames shot before the update get the
  new sky, light, grass and most block colours when developed, at their old 80×60; what is picked when a frame is shot
  (flowers, water, grass-block sides, bricks, terracotta and the other blocks that needed a colour of their own, birch
  and spruce leaves) stays as 0.1 picked it.
- An instant shutter with a shutter and film-winder sound: the frame is finished in the background while you keep
  shooting — also while someone develops a film.
- The camera menu shows the frames shot so far; tap the Darkroom Table with the camera in hand to develop them — the
  film stays in the camera.
- Raise the camera while hovering in Creative flight.
- The thermal view shows living mobs and players through walls up to 3 blocks thick seen roughly head-on (a grazing
  view hides them sooner; within 28 blocks; a sneaking player does not show through walls, an invisible player never
  shows) and far away as a spot; a mob under shallow water glows dimmer, deep water hides it; every animal of a big
  herd gets its spot (up to 40 at once); fire, lava, magma, torches and lanterns glow.
- Photos of a crowd keep the mob in front of the lens; the weather of a photo follows the real sky.
- Texts: numbers stay with their labels (no-break spaces after ':' and after 'up to' / 'unseen for'); both pack
  descriptions name the version.
- Updating keeps every photo made with 0.1. The import adds the new version beside the old one, and a world keeps its
  version until you switch it: copy the world first, then in its settings remove the old Film Camera behavior pack, then
  its resource pack, then activate the new Film Camera. Two Film Camera entries of the same name are listed: open each
  one's description (the arrow in its row) — the new one reads "Film Camera 0.2.1 — Minecraft Bedrock add-on", the old
  one names no version. The new one asks "Update world?": tap the grey "Add the pack anyway", not the green button; an
  entry that switches on without asking, its description naming no version, is the old one — remove it and activate the
  other. Exactly one Film Camera Resources must be active, the one whose description says 0.2.1, and Film Camera itself
  must be on the list of active behavior packs (a resource pack stays active when its behavior pack is removed). Do all
  this before you open the world, and never open it while Film Camera is not active in it: cameras, films and snapshots
  in inventories and nearby chests would disappear (the steps as the Android game 26.70 shows them; other devices'
  screens may differ). On a dedicated server, write version [0, 2, 1] for both packs into the world's
  world_behavior_packs.json and world_resource_packs.json before starting it.
