// SPIKE v0.2 thermal (spikes/stage2/thermal; never shipped): the live knobs of the v0.2 thermal placement. One mutable
// object so the probe (`scriptevent filmcam_th:op {"op":"knob",…}`) can switch v0.1 / v0.2 and tune every number in a
// running scene without a rebuild (the client keeps the RP by uuid + version: every RP change is a new scene join).
//
// algo "v01": exactly the 0.1.2 behaviour (radius 40, 16 candidates, points on the viewer's side of the box, depth-tested,
// sizes clamp(0.6·width, 0.3, 0.8), particle filmcam:heat).
// algo "v02": projected markers — every marker sits ON THE LINE OF SIGHT eye → target, sized by angle:
//   * clear sight: at min(distance, projectMax) (a far mob's blob is drawn nearer, scaled, so the client never culls or
//     fogs it); occluded (a block hit before the target): on the near face of the first occluding block, pulled occPull
//     toward the eye — visible through the wall at the mob's screen position, with the mob's angular size — only within
//     xrayRange blocks and when the occluded span (first → last occluding surface on that line) is ≤ xraySpan;
//   * angular size: near mobs (< nearPointsD) keep the v0.1 points (1–4 by height) and sizes, at least minAngleDeg;
//     far mobs are one blob of max(minAngleDeg, blobK × the mob's larger side / distance).
// Sizes are in variable.size units (the billboard size) per block of distance: size = angle(rad) × marker distance.
export const KNOBS = {
    algo: "v02",
    radius: 64,
    candMax: 24,
    xray: true,
    xrayRange: 28,
    xraySpan: 3,
    /** "always" | "notSneaking" | "never": players seen through blocks (invisible players are never candidates). */
    xrayPlayers: "notSneaking",
    minAngleDeg: 1.0,
    blobK: 0.5,
    projectMax: 16,
    nearPointsD: 16,
    occPull: 0.15,
    minMarkerD: 0.3,
    /** colour factor of an occluded marker (additive: < 1 = dimmer) */
    occDim: 0.75,
    sizeK: 1,
    particle: "filmcam:heat",
    particleOcc: "filmcam:heat",
    /** cold (undead, golems) colour override, null = the table's dim violet */
    coldRgb: null,
    /** "hide": a ray that throws (a non-ticking chunk) hides the target; "show": treat as clear */
    onThrow: "hide",
    /** occlusion rays: includePassableBlocks (false: grass, flowers, open doors do not hide a mob) */
    passable: false,
    /** a candidate's far occluding surface (the reverse ray) is reused this many ticks (0: a reverse ray per aim) */
    spanCacheTicks: 0,
};
