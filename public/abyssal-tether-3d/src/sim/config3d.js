/* ABYSSAL TETHER 3D — config3d.js
 * Tuning (metres, seconds; three.js convention: +Y is up, the descent goes
 * toward -Y), difficulty presets, small vector/maths helpers, an event bus
 * and localStorage persistence. Pure ES module, no three.js dependency, so
 * the simulation runs unchanged in Node for tooling.
 */

const DEG = Math.PI / 180;

export const CONFIG = {
  PHYSICS_DT: 1 / 240,
  MAX_FRAME_DT: 0.1,
  MAX_STEPS_PER_FRAME: 30,

  player: {
    radius: 0.38, // collision sphere around the chest
    eyeHeight: 0.5, // head above the body centre when not in XR
    gravity: 13.5, // a touch heavier than Earth: snappier swings
    maxSpeed: 48,
    maxFallSpeed: 38,
    runAccel: 40,
    runMaxSpeed: 5.5,
    groundFriction: 9,
    overspeedFriction: 2.2,
    brakeFactor: 2.4,
    airAccel: 7,
    airMaxSpeed: 7.5,
    airDrag: 0.03, // linear horizontal air brake while free (no rope pulling)
    // Quadratic air drag, a = -dragQuad |v| v, applied in the air with or without a rope: realistic
    // for a body in a harness (k = rho Cd A / 2m ~ 0.005 /m). Terminal fall speed
    // sqrt(gravity / dragQuad) = 52 m/s = 1.37 x maxFallSpeed, so the maxFallSpeed clamp stays the ceiling
    // (at 38 m/s the drag is 7.2 m/s^2, 53 % of gravity: a long fall visibly stops gaining speed).
    dragQuad: 0.005,
    jumpSpeed: 5.6,
    coyoteTime: 0.1,
    jumpBuffer: 0.12,
    hardLandingSpeed: 10.5,
    staggerTime: 0.35,
    staggerControl: 0.35,
    groundNormalY: 0.55, // contact normal.y above this = standing
    lethalNormalY: 0.3, // only floor-ish impacts can kill
    wallHitFxSpeed: 4,
    fallDeathMargin: 60,
  },

  rope: {
    minLength: 1.6, // the head sits ~1.25 m above the body centre: it must stay below the anchor
    // Slip clutch + elastic catch (physics3d.js Rope3D.pull). Loads are in units of player.gravity
    // and include gravity along the line; tension is a force per unit mass (m/s^2).
    maxTensionG: 4.2, // the winch's holding load: beyond it the line pays out
    catchPeakG: 5.5, // ceiling of the transient load of a catch (elastic zone and fast slip), so a 20 m fall stops in ~4 m
    slipBrakeG: 0.3, // extra clutch load per m/s of outward radial speed while slipping (fall arrest), up to catchPeakG
    strainAtMax: 0.03, // elastic strain of the line at maxTensionG (stiffness = load / (strain x length))
    catchDamping: 1.7, // damping ratio of the catch spring-damper at catch speeds (>= 1: no rebound; overdamped recoil)
    restDamping: 0.2, // ... and for small stretch rates (a steady swing breathes a little: keep its energy)
    catchDampingSpeed: 5, // m/s of stretch rate at which the damping reaches catchDamping
    slipFxSmooth: 0.05, // s: smoothing of the reported pay-out speed (feedback only)
    slipFxMin: 0.6, // m/s of line paying out that counts as slipping (rope:slip)
    slipFxSpeed: 8, // m/s of pay-out that is intensity 1
    slipFxPeriod: 0.16, // s between rope:slip events while a slip goes on
    maxLengthBonus: 4,
    reelInSpeed: 9.5,
    reelOutSpeed: 11,
    yankSpeed: 17, // grip on a tethered hand: hard pull
    // HAND PULL (VR, sim/ropePull.js): with a line out, drawing the hand AWAY from the anchor (back toward and past the body) reels the line in
    // by that stroke, so the body is pulled forward along it ("the rope is pulling him"): hand-over-hand without a stick.
    handPull: {
      deadzone: 0.35, // m/s of hand retraction along the line that is not a pull (a hand resting, a swinging arm)
      gain: 1.5, // reel speed per m/s of retraction beyond the deadzone
      max: 12, // m/s: the fastest reel a pull can make (the yank is 17)
      smooth: 0.06, // s: low-pass of the measured retraction rate (the hand pose is sampled once a frame)
    },
    pumpAccel: 9.5,
    reelSpinCap: 1.02,
    releaseBoost: 1.04,
    releaseBoostMinSpeed: 8,
    // The shot is a projectile: the hook flies from the muzzle to the target and the line attaches when it ARRIVES
    // (TetherSystem.fire / step). Flight time = distance / flightSpeed, clamped to [flightMin, flightMax].
    flightSpeed: 85, // m/s: hook flight speed (a 20 m shot takes 0.24 s, the farthest 0.38 s)
    flightMin: 0.05, // s: even a point-blank shot is visibly in flight
    flightMax: 0.45, // s: the longest flight (the farthest shots are a little faster than flightSpeed)
    attachRamp: 0.2, // s: after the hook bites, the line's pull builds from 0 to full (smoothstep): no snap
    attachRampSpeed: 5, // m/s of outward speed that doubles the ramp's rate (a fast fall is arrested at once: 20 m/s = 5x)
    missTime: 0.24,
    grappleBuffer: 0.2,
    tautSlack: 0.04,
    joltFxSpeed: 12,
  },

  targeting: {
    stickiness: 0.18,
    losEndClearance: 0.6,
    minAimLength: 1e-3,
    // FREE ATTACH (Level3D opts.freeAttach): the hook bites wherever the aim ray lands on level geometry (floors, walls, ceilings,
    // ledge undersides), not only on the authored rings. The few puzzle anchors (haul, winch, breach ring, pendulum cage, frayed
    // rings) stay targetable with the usual aim assist and win over a surface behind them.
    freeAttach: true, // master switch (a level built without opts.freeAttach keeps the ring-only behaviour whatever this says)
    surfaceSnap: 0.55, // m: a convex edge / corner this close to where the ray lands catches the hook instead (edges preferred)
    surfaceOffset: 0.04, // m: the biting point sits this far off the surface, along its normal (never buried in the solid)
    surfaceMinDist: 0.5, // m: nearer than this to the player a surface does not take the hook (it would be a hook in your own face)
  },

  // Health and fall damage (sim/health3d.js). hp is 0..1 (100 hp). Per-difficulty values live in
  // DIFFICULTY[k].health (fall threshold, regeneration, hazard damage, wall scale).
  health: {
    lowEnter: 0.35, // hp at or below this is "low": the heartbeat, the ECG turns red, the pulse starts
    lowExit: 0.5, // ... until hp climbs back to this (hysteresis)
    vignetteStart: 0.6, // the red screen-edge vignette fades in below this hp (full rim at 0)
    fallExp: 2, // landing damage = ((v/vLethal - threshold) / (1 - threshold))^fallExp: 0 at the threshold, 1 (dead) at the lethal speed
    wallThreshold: 0.6, // side impacts: no damage below this fraction of the lethal speed (0.5 before the "more durable" pass)
    wallMax: 0.45, // ... damage at the lethal speed (the normal-component speed)
    wallExp: 2,
    wallCap: 0.7, // ... and the most a single wall hit can take
    wallSpeedCap: 1.5, // speed ratio at which the wall curve stops growing
    hitCooldown: 0.35, // s: one landing is not counted twice (a bigger second hit pays only the excess)
    hazardCooldown: 1.2, // s between hazard (spikes / blades / rebar) hits
    bpmCalm: 60, // heartbeat at full health
    bpmMax: 140, // ... near zero hp
    bpmExp: 1.5,
    adrenalineBpm: 25, // extra bpm right after a hit, fading over adrenalineTime
    adrenalineTime: 4,
    checkpointHeal: 1, // hp restored on reaching a new checkpoint (fraction of full)
  },

  // Grip climbing (sim/climb3d.js): authored climb zones (level data `climb`), hand-delta locomotion in VR (hold GRIP with a
  // hand inside reach of a zone: the hand is anchored there and moving it pulls the body the other way; let go and the pull
  // velocity is kept = a throw), cling-and-climb on the desktop (hold F; W/S/A/D climb, Space hops off). Grip STAMINA (0..1)
  // drains while hanging unsupported, faster while moving and on wet zones, refills on solid ground; empty = the hands slip.
  climb: {
    reachVR: 0.24, // m from the hand (palm) to a climb zone that can be gripped
    reachDesk: 0.62, // m from the body centre (the wall is ~0.38 away) on the desktop
    hoverReachVR: 0.36, // handhold highlight appears a little before the grab works
    track: 90, // 1/s: stiffness of the pull (v = stretch x track); 90 -> the body is on the hand within ~2 physics steps
    maxPull: 9, // m/s: cap of the pull velocity (a hand thrown at a wall cannot catapult the body, nor hurt it)
    maxStretch: 0.7, // m: a gripped hand this far from its hold (the body is blocked) lets go
    throwSmooth: 0.07, // s: low-pass of the pull velocity (what a release inherits)
    throwGain: 1.12, // x the smoothed pull velocity at release
    throwMax: 11, // m/s
    gripOn: 0.62, // grip squeeze that grabs (hysteresis: let go below gripOff)
    gripOff: 0.4,
    // stamina (1 = full), per second
    hangDrain: 0.03, // hanging by a hand in the air (~33 s from full)
    moveDrain: 0.05, // extra while the body moves at moveRef m/s (climbing; VR: pulling)
    moveRef: 1.4,
    twoHand: 0.62, // x the drain with both hands on holds (authored holds only: two hands on edges are no steadier)
    edgeMul: 1.5, // x the drain on a procedural EDGE hold (any exposed solid edge): low-grade; authored zones keep their rate
    // FREE CLIMB (VR): any solid surface within reach of a palm that has no line of its own can be gripped (surface holds), and a line out on the
    // OTHER hand can be climbed (rope holds: grip it, draw the hand down along it, the line takes in the slack behind you).
    surface: true, // master switch for surface holds
    surfaceMul: 1.8, // x the drain on a plain surface hold (smooth stone: the lowest grade; edges are 1.5, authored holds 1)
    ropeMul: 0.5, // x the drain hanging on your own line (the harness carries you; the hand only steadies it)
    ropeReach: 0.3, // m from the palm to the line that can be gripped
    edgeLink: 0.7, // m: two edge holds this close are one continuous run (the verifier's 'max continuous edge climb')
    mantleBelow: 0.6, // m: a lip mantle starts when the body centre is within this below the lip (VR: and pulled up)
    mantleVy: 0.5, // m/s: VR pull speed (low-passed) that counts as pulling over the lip
    mantleHead: 0.25, // m: desktop - the head (eye) this near the lip height (or above) allows W / Space to mantle
    mantleUp: 3.4, // m/s climbing over the lip
    mantleIn: 2.2, // m/s onto the ledge
    mantleTime: 1.1, // s: a mantle that has not finished by now is abandoned
    wetMul: 1.7, // x on a wet zone
    regenGround: 0.4, // standing on solid ground (a full refill in ~2.5 s)
    regenAir: 0.05, // swinging on a rope / falling (a slow breath)
    regenGrip: 0.12, // gripping while standing (resting on a ledge)
    minStart: 0.08, // stamina needed to take a hold
    resumeAt: 0.25, // after the hands slipped (empty), stamina needed before gripping again
    slipLock: 0.8, // s after a slip before a hold can be taken
    warnAt: 0.28, // below this stamina the hold strains (haptics, strain sound, vignette)
    // desktop cling
    deskUp: 1.5, // m/s climbing up
    deskDown: 2.2,
    deskSide: 1.2,
    deskHold: 0.44, // m: body centre to the wall surface while clinging (radius + a hand's width)
    deskSnap: 9, // 1/s: how fast the body settles to the hold distance
    hopUp: 6.2, // Space while clinging (desktop) / A while gripping (VR)
    hopOut: 2.6,
    hopLock: 0.25, // s after a hop before the next hold
    scrapePeriod: 0.3, // s between 'climb:scrape' events while moving over a zone
    strainPeriod: 1.1, // s between 'climb:strain' events at the start of the warning (shortens to strainFast)
    strainFast: 0.45,
    moveSound: 0.3, // m/s of body speed that counts as moving for scrapes
  },

  // Player bag (sim/inventory3d.js, sim/pickups3d.js): consumables, the adrenaline speed boost and the lantern charge.
  // Arrays are indexed by item: 0 FIRST_AID, 1 BANDAGE, 2 ADRENALINE, 3 BATTERY.
  bag: {
    caps: [1, 5, 2, 3, 3, 3, 12], // how many of each the bag holds (4: the KNOCKER, sim/knocker3d.js; 5: GRENADE, 6: SIDEARM rounds, sim/weapons3d.js)
    applyTime: [5, 1.5, 0.6, 1, 0, 0, 0], // s a use is channelled (cancelled by damage / death / the cancel input); the knocker / grenade are thrown, the revolver fired
    heal: [1, 0.2, 0.1, 0, 0, 0, 0], // fraction of full health restored when the channel completes
    adrenalineTime: 10, // s of the speed boost
    adrenalineMul: 2, // x run / air speed caps, acceleration, reel and pump speed (gravity and fall damage unchanged)
    batteryRestore: 0.5, // lantern charge a battery restores (0..1)
    lanternDrain: 0.0007, // charge per second while playing: full to empty in ~24 min
    lanternFloor: 0.25, // the lantern never goes dark: this fraction of its light at zero charge
    lanternDimFrom: 0.6, // below this charge the light starts to fall (smoothstep to the floor at zero)
    lanternLow: 0.15, // 'low battery' warning level
    fullHp: 0.995, // heals are refused above this hp (nothing to heal)
    pickupRadius: 0.9, // m from the body centre: walking / swinging through collects
    handRadius: 0.35, // m: a hand reaching a pickup collects it with the grip pressed
    handGrip: 0.5, // grip value that counts as pressed for a hand pickup
    supplyFraction: 1 / 3, // share of the authored supply spots that hold an item in a run
    supplySpacing: 4, // m: two spots of one section closer than this are not both chosen (when avoidable)
    maxFirstAid: 3, // per run
  },
};

/**
 * FALL TOUGHNESS (owner, 2026-11-06: "make him 2 times stronger", falls killed too easily). The same fall now costs 1/FALL_TOUGHNESS of the
 * hp it did (and so does a wall hit), with the free-drop threshold SPEED unchanged: the damage curve ((v/L - t)/(1 - t))^fallExp keeps its
 * shape but is divided by FALL_TOUGHNESS, so it reaches 1 (dead) at a higher speed L' = L * k, k = t + (1 - t) * FALL_TOUGHNESS^(1/fallExp),
 * and the threshold fraction becomes t' = t / k (t' * L' == t * L). Every consumer reads lethalImpact / health.fallThreshold from the
 * difficulty (health, release guide, fall cue, audio, bots), so they all move together. Normal: lethal 17 -> 20.17 m/s (a free fall of
 * 14.7 m -> 20.8 m kills), the 8 m drop that cost 80 hp costs 40. `fallK` / `fallToughness` ride along for the wall rule (sim/health3d.js).
 */
export const FALL_TOUGHNESS = 2;
export function toughFall(lethal, threshold, T = FALL_TOUGHNESS, exp = 2) {
  const k = threshold + (1 - threshold) * Math.pow(T, 1 / exp);
  return { lethal: +(lethal * k).toFixed(4), threshold: +(threshold / k).toFixed(5), k: +k.toFixed(5), T };
}
const FALL_NORMAL = toughFall(17, 0.55);
const FALL_NIGHTMARE = toughFall(15.5, 0.5);
const FALL_ABYSS = toughFall(14.5, 0.45);

export const DIFFICULTY = {
  normal: {
    key: 'normal',
    darkness: 0.3, // 0..1: how much darker the world is (render/renderer3d.js: ambient, fog, key, baked light, lamps; the lantern is untouched)
    label: 'Normal',
    blurb: 'The intended descent. Generous aim assist, recovery anchors, a patient predator.',
    levelVariant: 'normal',
    aimRange: 32,
    aimConeDeg: 12,
    rayAssist: 2.4, // metres from the aim ray that still count as "aimed at"
    moverAssist: 0.6, // + metres of ray assist on a moving ring (LEVEL_FUN_PLAN item 7, sim/movers3d.js)
    lethalImpact: FALL_NORMAL.lethal, // 17 x FALL_TOUGHNESS (see toughFall)
    impactsLethal: true,
    fragileTime: 1.5,
    crumbleTime: 0.9,
    checkpoints: 'all',
    recordTimes: true,
    creature: { enabled: true, speed: 1.0, aggression: 1.0, staminaDrain: 1.0, staminaRegen: 1.0, killRadius: 2.6 },
    health: { fallThreshold: FALL_NORMAL.threshold, fallK: FALL_NORMAL.k, fallToughness: FALL_NORMAL.T, regenDelay: 5, regenRate: 0.06, hazardDamage: 0.6, wallScale: 1 }, // fallThreshold 0.55 of the OLD lethal speed (a drop under ~3.2 m costs nothing): see toughFall
    climb: { drainMul: 1, reelDrain: 0 },
  },
  nightmare: {
    key: 'nightmare',
    darkness: 0.72,
    label: 'Nightmare',
    blurb: 'Faster hunters (the small ones far faster, and one more that climbs up from below), a much darker shaft, tighter aim, fewer recovery anchors, nastier geometry.',
    levelVariant: 'nightmare',
    aimRange: 29,
    aimConeDeg: 8,
    rayAssist: 1.8,
    moverAssist: 0.4,
    lethalImpact: FALL_NIGHTMARE.lethal, // 15.5 x FALL_TOUGHNESS
    impactsLethal: true,
    fragileTime: 1.05,
    crumbleTime: 0.65,
    checkpoints: 'alternate',
    recordTimes: true,
    creature: { enabled: true, speed: 1.18, aggression: 1.3, staminaDrain: 0.9, staminaRegen: 1.25, killRadius: 2.9 },
    health: { fallThreshold: FALL_NIGHTMARE.threshold, fallK: FALL_NIGHTMARE.k, fallToughness: FALL_NIGHTMARE.T, regenDelay: 8, regenRate: 0.035, hazardDamage: 0.75, wallScale: 1.1 },
    climb: { drainMul: 1.1, reelDrain: 0.03 },
  },
  abyss: {
    key: 'abyss',
    darkness: 0.85,
    label: 'Abyss',
    blurb: 'For speedrunners. Minimal assist, almost no recovery, no checkpoints.',
    levelVariant: 'abyss',
    aimRange: 27,
    aimConeDeg: 6,
    rayAssist: 1.3,
    moverAssist: 0.2,
    lethalImpact: FALL_ABYSS.lethal, // 14.5 x FALL_TOUGHNESS
    impactsLethal: true,
    fragileTime: 0.8,
    crumbleTime: 0.5,
    checkpoints: 'none',
    recordTimes: true,
    creature: { enabled: true, speed: 1.34, aggression: 1.6, staminaDrain: 0.8, staminaRegen: 1.5, killRadius: 3.1 },
    health: { fallThreshold: FALL_ABYSS.threshold, fallK: FALL_ABYSS.k, fallToughness: FALL_ABYSS.T, regenDelay: 11, regenRate: 0.022, hazardDamage: 1, wallScale: 1.25 },
    climb: { drainMul: 1.25, reelDrain: 0.05 },
  },
  sandbox: {
    key: 'sandbox',
    darkness: 0,
    label: 'Sandbox',
    blurb: 'No predator, no lethal falls. Practise the tethers at your own pace.',
    levelVariant: 'normal',
    aimRange: 32,
    aimConeDeg: 12,
    rayAssist: 2.4,
    moverAssist: 0.6,
    lethalImpact: FALL_NORMAL.lethal,
    impactsLethal: false,
    fragileTime: 1.5,
    crumbleTime: 0.9,
    checkpoints: 'all',
    recordTimes: false,
    creature: { enabled: false, speed: 0, aggression: 0, staminaDrain: 1, staminaRegen: 1, killRadius: 0 },
    health: { fallThreshold: FALL_NORMAL.threshold, fallK: FALL_NORMAL.k, fallToughness: FALL_NORMAL.T, regenDelay: 5, regenRate: 0.06, hazardDamage: 1, wallScale: 1 },
    climb: { drainMul: 0.5 },
  },
};
for (const key of Object.keys(DIFFICULTY)) DIFFICULTY[key].aimCone = DIFFICULTY[key].aimConeDeg * DEG;
export const DIFFICULTY_ORDER = ['normal', 'nightmare', 'abyss'];
/** plans/MASON_STRIKES.md (the owner's numbers, every difficulty): hp fraction a Mason strike / a hunter-skitterling bite takes. */
export const STRIKE_DAMAGE = Object.freeze({ mason: 0.3, skitter: 0.1 });

export const SETTINGS_DEFAULTS = {
  volume: 0.8,
  aimAssist: 1.0, // 0.6..1.4 scales cone + ray assist
  releaseGuide: true, // the dotted arc + ring of where a full let-go lands, while hanging on a line (render/releaseGuide.js)
  speedFov: true, // desktop only: the fov widens up to 7 degrees at speed on a rope or in a fall (render/speedFov.js; never in XR, off with reducedEffects)
  artStyle: 'ink', // 'ink' | 'real': the stylized drawing (outlines, painted surfaces, light in steps) or the realistic picture (render/inkShade.js; key O)
  depthOfField: 'low', // 'low' | 'strong' | 'off': the lens on the flat screen (render/depthOfField.js; never in XR, on the low tier or with reducedEffects)
  ropeCooldown: 1.5, // s a hand's rope launcher takes to recharge after a shot (0 = no cooldown); shown on the wrist screen (sim/physics3d.js TetherSystem)
  turnSpeed: 1.0, // smooth-turn rate multiplier (0.5..2)
  mouseSensitivity: 1.0, // desktop look (0.3..3)
  dominantHand: 'right',
  haptics: true,
  showBody: true, // draw the player's own body (jacket, belt, legs, boots, backpack) when looking down
  lastDifficulty: 'normal',
  // Player height (CONTRACT3D §8 "Rig and eye height"). Old saved settings lack these keys and migrate to the defaults.
  heightMode: 'standing', // 'standing' = real height 1:1; 'seated' = eyes lifted by heightCal to a standing eye height
  heightCal: 0, // metres added in Seated mode, set by the calibration press (standEye − measured eye height)
  heightOffset: 0, // fine trim, ±VIEW.offsetMax in VIEW.offsetStep steps (VR and desktop)
  heightMeasured: 0, // eye height above the real floor at the last calibration press (0 = never), shown in the panel
  // ---- WP-UX (ui/uxLogic.js documents every key; ranges in UX_LIMITS, validation in sanitizeUxSettings) ----
  musicVolume: 0.8, // 0..1, times the master volume (audio/music3d.js reads it)
  sfxVolume: 1.0, // 0..1, times the master volume (every non-music sound)
  hapticStrength: 1.0, // 0.25..1.5 multiplier on every controller pulse (input haptic())
  captions: false, // subtitle-style captions for the sounds that warn you (ui/captions.js)
  colorSafe: false, // shape + word cues next to colour for health, grip, bag and warnings
  textScale: 1.0, // 0.9..1.5: VR panels, notes and captions get physically larger; the desktop UI font grows
  vignette: 0, // 0..1 comfort vignette strength while moving fast, swinging or turning (0 = off, the default)
  turnMode: 'smooth', // 'smooth' | 'snap'
  snapAngle: 45, // degrees per snap step: 30 | 45 | 60 | 90
  qualityTier: 'auto', // 'auto' | 'low' | 'quest' | 'high' (render tier pin; auto = the governor and the device decide)
  renderScale: 1.0, // 0.7..1.3: multiplier on the tier's XR framebuffer scale, read when a VR session starts
  brightness: 1.0, // 0.6..1.6 exposure multiplier (calibration screen)
  blackLevel: 0, // 0..1 lifts the darkest pixels by up to 6/255 (calibration screen)
  brightnessChecked: false, // the calibration screen has been seen (the menu stops suggesting it)
  reducedEffects: false, // fog cards, dust, debris and the wet film thinned; the frame-rate governor never goes below its level 3 (platform/governor.js)
  tutorialHints: true, // the short first-run hints (grip, reel, bag) that fade once learned (ui/tutorial.js)
  hintWave: true, // THE GOLDEN MARK's blip wave when you are stuck long in a section (sim/hintWave.js); off = the 20 s mark only
  hitStop: true, // THE CATCH (sim/catch3d.js): the world holds a beat when the rope saves a near-lethal fall; the head never moves
  // PUZZLE FOCUS (puzzleFocusGlue.js, plans/PUZZLE_FOCUS.md): at a puzzle a line suggests it and the view glances at it. 'auto' (desktop / touch
  // glance + the cues; a headset never turns: cues only) | 'cues' (the line, the glow and the ping; never turns the view) | 'off'. `?focus=` overrides.
  puzzleFocus: 'auto',
  masonSight: 'on', // MASON_SIGHT.md: 'on' | 'off' the Mason sees the lantern-bearer and chases; off = the blind sound hunt (no near no-recovery rule)
  knocker: true, // THE KNOCKER (sim/knocker3d.js): the thrown clockwork decoy that distracts the Mason (off = none carried or found; also ?knocker=off)
  windSqualls: true, // LEVEL_FUN_PLAN P6: the S6 throat's wind squalls push a body in the air (sim/objectives3d.js); off = still air
  swingLag: 0.5, // 0..1: the camera trails the body a little while you swing on a tether (render/swingLag.js); capped small in a headset
  openingCinematic: true, // THE LANTERN's opening film when a new descent begins from the menu (Esc skips it; hold to skip); was storyIntro
  ghost: true, // the GHOST LANTERN: a pale light drifting down on your best run's pace (meta/ghost.js, render/ghostView.js)
  bloodWriting: false, // opt-in content: the Masons' messages in blood on the walls (data/blood-writing-3d.js, render/bloodWriting.js); off by default
  livingFlame: true, // the lantern's flame reacts to danger (render/lanternMood.js): gutters in a fall, leans in a squall, shrinks blue-white with the threat, shudders when the Mason commits, still in a rest; off = the plain flicker
  // the swarm skitterlings (sim/roaches.js, plans/SKITTERLINGS.md): the tiny harmless red ones scuttling near you; off = none ever (some players
  // hate bugs; the hunter skitterlings that bite are gameplay and stay). The storage key keeps its first name 'roaches': saved settings carry over.
  roaches: true,
  // EXPEDITION (sim/comms3d.js, docs/abyssal-tether-3d/plans/COMMS.md): the team on the radio. radioVoices: the synthesised voices
  // (audio/radio3d.js; off = silent, the subtitles still show every line). signalGlitches: the failing signal's static and flicker on
  // the subtitle panel (off = a plain panel, the radio static lowered). Both on by default.
  radioVoices: true,
  signalGlitches: true,
  // WP-GFX-PARITY: the headset frame rate. '72' (default) | '90' | 'auto' (90 Hz when the session supports it, back to 72 on the first
  // sustained overrun). platform/governor.js reads it at session start and on settings:changed (setFrameRate); UX row hook = `frameRate`.
  frameRate: '72',
  lanternHood: 'hold', // THE HOOD (sim/lanternHood.js, plans/LANTERN_HOOD.md): 'hold' (covered while the input is held) | 'toggle' (each press flips it)
  // ASSIST PACK (plans/TUTORIAL_ASSIST.md, input/assistLatch.js): for players with RSI or seated. gripMode 'toggle': one squeeze
  // grabs, the next lets go (and pulls a Holdfast hand free); ropeLatch: tap to fire-and-attach, tap again to let go (VR triggers
  // and the desktop mouse / keys; touch keeps touchRopeMode)
  gripMode: 'hold',
  ropeLatch: false,
  weapons: true, // SOLDIER_WEAPONS.md: the dead soldiers' grenades and revolver lie in the shaft (sim/weapons3d.js); off = none found (also ?weapons=off)
  hitFeedback: 'full', // HIT FEEDBACK (hitFeedbackGlue.js, plans/HIT_FEEDBACK.md): 'full' | 'gentle' (half the red punch, no fall of the view, a shorter ring)
  // ITEM CARDS (itemCardGlue.js, plans/ITEM_CARDS.md): a name card stands over the collectible you look at (name + what it does + how to
  // use it on this platform). Off = none; `?itemcards=off` overrides it.
  itemCards: true,
  // ---- WP-TOUCH (input/touchLogic.js + input/touchInput.js): the phone / tablet touch layer ----
  touchControls: 'auto', // 'auto' (coarse pointer, or the first touch on a hybrid) | 'on' | 'off'
  touchLookSens: 1.0, // 0.3..3 drag-to-look and gyro sensitivity
  touchInvertY: false, // invert the vertical look
  touchGyro: false, // gyroscope look (asks for motion permission on iOS)
  touchScale: 1.0, // 0.9..1.5 size of the on-screen buttons (the base size is >= 56 px)
  touchMirror: false, // mirror the layout: stick on the right, buttons on the left
  touchLauncher: 'two', // 'two' = one fire button per hand | 'toggle' = one fire button + an L/R chip
  touchRopeMode: 'hold', // 'hold' = rope attached while the button is held | 'latch' = tap to attach, tap again to let go
};

/** Limits and allowed values of the WP-UX settings (the single source for the UI, sanitizeUxSettings and the tests). */
export const UX_LIMITS = {
  volume: [0, 1],
  musicVolume: [0, 1],
  sfxVolume: [0, 1],
  hapticStrength: [0.25, 1.5],
  textScale: [0.9, 1.5],
  vignette: [0, 1],
  renderScale: [0.7, 1.3],
  brightness: [0.6, 1.6],
  blackLevel: [0, 1],
  snapAngles: [30, 45, 60, 90],
  turnModes: ['smooth', 'snap'],
  qualityTiers: ['auto', 'low', 'quest', 'high'],
  frameRates: ['72', '90', 'auto'],
  touchControls: ['auto', 'on', 'off'],
  touchLookSens: [0.3, 3],
  touchScale: [0.9, 1.5],
  touchLaunchers: ['two', 'toggle'],
  touchRopeModes: ['hold', 'latch'],
  lanternHoods: ['hold', 'toggle'], // THE HOOD
  gripModes: ['hold', 'toggle'], // ASSIST PACK
  artStyles: ['ink', 'real'], // render/inkShade.js
  depthOfFields: ['low', 'strong', 'off'], // render/depthOfField.js ('high', the first version's default, is junk now: those saves land on 'low')
  hitFeedbacks: ['full', 'gentle'], // HIT FEEDBACK
};

/** Clamps / snaps the WP-TOUCH keys of a settings object in place. Returns the object. */
export function sanitizeTouchSettings(s) {
  const D = SETTINGS_DEFAULTS;
  const L = UX_LIMITS;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  s.touchLookSens = Math.min(L.touchLookSens[1], Math.max(L.touchLookSens[0], num(s.touchLookSens, D.touchLookSens)));
  s.touchScale = Math.min(L.touchScale[1], Math.max(L.touchScale[0], num(s.touchScale, D.touchScale)));
  if (L.touchControls.indexOf(s.touchControls) < 0) s.touchControls = D.touchControls;
  if (L.touchLaunchers.indexOf(s.touchLauncher) < 0) s.touchLauncher = D.touchLauncher;
  if (L.touchRopeModes.indexOf(s.touchRopeMode) < 0) s.touchRopeMode = D.touchRopeMode;
  s.touchInvertY = s.touchInvertY === true;
  s.touchGyro = s.touchGyro === true;
  s.touchMirror = s.touchMirror === true;
  return s;
}

/** Clamps / snaps the WP-UX keys of a settings object in place (after load, restore or apply). Returns the object. */
export function sanitizeUxSettings(s) {
  const D = SETTINGS_DEFAULTS;
  const L = UX_LIMITS;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  for (const k of ['volume', 'musicVolume', 'sfxVolume', 'hapticStrength', 'textScale', 'vignette', 'renderScale', 'brightness', 'blackLevel']) {
    const [lo, hi] = L[k];
    s[k] = Math.min(hi, Math.max(lo, num(s[k], D[k])));
  }
  if (L.turnModes.indexOf(s.turnMode) < 0) s.turnMode = D.turnMode;
  if (L.qualityTiers.indexOf(s.qualityTier) < 0) s.qualityTier = D.qualityTier;
  const a = num(s.snapAngle, D.snapAngle);
  let best = L.snapAngles[0];
  for (const c of L.snapAngles) if (Math.abs(c - a) < Math.abs(best - a)) best = c;
  s.snapAngle = best;
  s.captions = s.captions === true;
  s.colorSafe = s.colorSafe === true;
  s.brightnessChecked = s.brightnessChecked === true;
  s.tutorialHints = s.tutorialHints !== false;
  s.knocker = s.knocker !== false;
  s.reducedEffects = s.reducedEffects === true;
  s.windSqualls = s.windSqualls !== false;
  s.hitStop = s.hitStop !== false;
  s.openingCinematic = s.openingCinematic !== false; // on unless explicitly off
  s.ghost = s.ghost !== false; // the ghost lantern: on unless switched off
  if (s.puzzleFocus !== 'cues' && s.puzzleFocus !== 'off') s.puzzleFocus = 'auto';
  s.hintWave = s.hintWave !== false && s.hintWave !== 'off'; // on unless switched off
  s.bloodWriting = s.bloodWriting === true; // opt-in: anything but true is off
  s.livingFlame = s.livingFlame !== false; // on unless switched off (render/lanternMood.js)
  s.roaches = s.roaches !== false; // on unless switched off
  s.radioVoices = s.radioVoices !== false; // on unless switched off
  s.signalGlitches = s.signalGlitches !== false;
  s.itemCards = s.itemCards !== false; // on unless switched off (itemCardGlue.js)
  s.swingLag = typeof s.swingLag === 'number' && isFinite(s.swingLag) ? Math.min(1, Math.max(0, s.swingLag)) : 0.5;
  s.frameRate = s.frameRate === 'auto' ? 'auto' : String(s.frameRate) === '90' ? '90' : '72';
  if (L.lanternHoods.indexOf(s.lanternHood) < 0) s.lanternHood = D.lanternHood; // THE HOOD
  if (L.gripModes.indexOf(s.gripMode) < 0) s.gripMode = D.gripMode;
  s.ropeLatch = s.ropeLatch === true;
  s.weapons = s.weapons !== false && s.weapons !== 'off'; // on unless switched off (SOLDIER_WEAPONS.md)
  if (L.artStyles.indexOf(s.artStyle) < 0) s.artStyle = D.artStyle;
  if (L.depthOfFields.indexOf(s.depthOfField) < 0) s.depthOfField = D.depthOfField;
  if (L.hitFeedbacks.indexOf(s.hitFeedback) < 0) s.hitFeedback = D.hitFeedback; // HIT FEEDBACK
  sanitizeTouchSettings(s);
  return s;
}

/**
 * Player height tuning. The collision sphere (CONFIG.player.radius) rests on the floor, so the ground under the
 * player's feet is `body.y − radius` and a standing person's eyes are `eye − radius` above the sphere centre.
 * XR (local-floor) maps the real floor onto that ground: rig.y = body.y − radius + lift, real eye height = game eye height.
 */
export const VIEW = {
  standEye: 1.62, // eye height above the feet (m): the desktop camera, the Seated reference, the 'local' space assumption
  offsetMax: 0.3, // fine trim limit (m)
  offsetStep: 0.025,
  calMin: -0.5, // limits of the Seated calibration offset (m)
  calMax: 1.2,
  calCountdown: 3, // seconds between the Calibrate press and the measurement
  measureMin: 0.6, // plausible eye heights (m above the real floor) for a calibration
  measureMax: 2.3,
};

/** Eye height above the collision-sphere centre for a person standing 1:1 (1.62 − 0.38 = 1.24 m). */
export function eyeAboveBody() {
  return VIEW.standEye - CONFIG.player.radius;
}

/**
 * The settings a calibration press stores for a measured eye height (m above the real floor), or null when the
 * reading is implausible. Standing records the measurement only (the rig is 1:1); Seated also stores the offset that
 * lifts the eyes to VIEW.standEye.
 */
export function heightCalibration(mode, eye) {
  if (typeof eye !== 'number' || !(eye >= VIEW.measureMin && eye <= VIEW.measureMax)) return null;
  const out = { heightMeasured: +eye.toFixed(3) };
  if (mode === 'seated') out.heightCal = +Math.min(VIEW.calMax, Math.max(VIEW.calMin, VIEW.standEye - eye)).toFixed(3);
  return out;
}

/** Clamps / snaps the player-height keys of a settings object in place (validation after load or apply). */
export function sanitizeHeightSettings(s) {
  const D = SETTINGS_DEFAULTS;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  if (s.heightMode !== 'standing' && s.heightMode !== 'seated') s.heightMode = D.heightMode;
  s.heightCal = Math.min(VIEW.calMax, Math.max(VIEW.calMin, num(s.heightCal, D.heightCal)));
  const o = Math.round(num(s.heightOffset, D.heightOffset) / VIEW.offsetStep) * VIEW.offsetStep;
  s.heightOffset = Math.min(VIEW.offsetMax, Math.max(-VIEW.offsetMax, +o.toFixed(4)));
  const m = num(s.heightMeasured, D.heightMeasured);
  s.heightMeasured = m >= VIEW.measureMin && m <= VIEW.measureMax ? m : 0;
  return s;
}

// -----------------------------------------------------------------------------
// Maths helpers (plain {x,y,z} objects; no allocation in hot paths when `out` is passed)
// -----------------------------------------------------------------------------
export const U = {
  DEG,
  clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
  lerp: (a, b, t) => a + (b - a) * t,
  damp: (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt),
  approach(cur, target, maxDelta) {
    return cur < target ? Math.min(cur + maxDelta, target) : Math.max(cur - maxDelta, target);
  },
  smoothstep(a, b, v) {
    const t = U.clamp((v - a) / (b - a || 1), 0, 1);
    return t * t * (3 - 2 * t);
  },
  len: (x, y, z) => Math.hypot(x, y, z),
  dist: (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z),
  /** Unsigned angle between two vectors (radians). */
  angle(ax, ay, az, bx, by, bz) {
    const la = Math.hypot(ax, ay, az);
    const lb = Math.hypot(bx, by, bz);
    if (la < 1e-9 || lb < 1e-9) return Math.PI;
    return Math.acos(U.clamp((ax * bx + ay * by + az * bz) / (la * lb), -1, 1));
  },
  /** Box (min/max) overlap with a sphere. */
  sphereBox(cx, cy, cz, r, b) {
    const qx = U.clamp(cx, b.minX, b.maxX);
    const qy = U.clamp(cy, b.minY, b.maxY);
    const qz = U.clamp(cz, b.minZ, b.maxZ);
    const dx = cx - qx;
    const dy = cy - qy;
    const dz = cz - qz;
    return dx * dx + dy * dy + dz * dz < r * r;
  },
  /**
   * Slab test: segment p0→p1 against a box shrunk by `inset`.
   * Returns the entry parameter t in [0,1] or -1.
   */
  segmentBox(x0, y0, z0, x1, y1, z1, b, inset) {
    const pad = inset || 0;
    let t0 = 0;
    let t1 = 1;
    const o = [x0, y0, z0];
    const d = [x1 - x0, y1 - y0, z1 - z0];
    const mn = [b.minX + pad, b.minY + pad, b.minZ + pad];
    const mx = [b.maxX - pad, b.maxY - pad, b.maxZ - pad];
    for (let i = 0; i < 3; i++) {
      if (mx[i] <= mn[i]) return -1;
      if (Math.abs(d[i]) < 1e-12) {
        if (o[i] < mn[i] || o[i] > mx[i]) return -1;
      } else {
        let ta = (mn[i] - o[i]) / d[i];
        let tb = (mx[i] - o[i]) / d[i];
        if (ta > tb) {
          const tmp = ta;
          ta = tb;
          tb = tmp;
        }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) return -1;
      }
    }
    return t0;
  },
  rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },
  formatTime(seconds) {
    if (seconds == null || !isFinite(seconds)) return '--:--.--';
    const s = Math.max(0, seconds);
    const m = Math.floor(s / 60);
    const sec = s - m * 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(2)}`;
  },
  /** Depth in metres below the spawn height (y = 0). */
  depthOffset: 0, // metres added to the depth readout: the chapter's depthOffset (Chapter II: 600), set by the Game when it builds a chapter's world
  depthMeters: (y) => Math.max(0, Math.round(-y + U.depthOffset)),
};

/**
 * THE DRESSER's URL switch (sim/dresser3d.js, game.js): `?dresser=off` none, `?dresser=always` no health gate, `?dresser=on` the
 * default. `?hunt=always` (the Mason ungated: the e2e and the capture tools) leaves the Dresser out unless a `dresser=` flag asks
 * for it, so those tools keep the world they were written for. Returns 'off' | 'always' | 'on'.
 */
export function dresserMode(search) {
  const q = typeof search === 'string' ? search : '';
  const m = /[?&]dresser=(off|always|on)\b/.exec(q);
  if (m) return m[1];
  return /[?&]hunt=always\b/.test(q) ? 'off' : 'on';
}

// -----------------------------------------------------------------------------
// Event bus
// -----------------------------------------------------------------------------
export class EventBus {
  constructor() {
    this._h = Object.create(null);
  }
  on(type, fn) {
    (this._h[type] || (this._h[type] = [])).push(fn);
    return () => this.off(type, fn);
  }
  off(type, fn) {
    const list = this._h[type];
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  emit(type, payload) {
    const list = this._h[type];
    if (!list || !list.length) return;
    for (const fn of list.slice()) {
      try {
        fn(payload || {}, type);
      } catch (err) {
        if (typeof console !== 'undefined') console.error(`[AT3D] listener for "${type}" failed`, err);
      }
    }
  }
  clear() {
    this._h = Object.create(null);
  }
}

// -----------------------------------------------------------------------------
// Persistence (defensive; storage may be unavailable)
// -----------------------------------------------------------------------------
const PREFIX = 'abyssalTether3d.v1.';
function ls() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
export const Storage = {
  get(key, fallback) {
    const s = ls();
    if (!s) return fallback;
    try {
      const raw = s.getItem(PREFIX + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    const s = ls();
    if (!s) return false;
    try {
      s.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  loadSettings() {
    const saved = Storage.get('settings', null);
    const out = Object.assign({}, SETTINGS_DEFAULTS);
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(SETTINGS_DEFAULTS)) {
        if (k in saved && typeof saved[k] === typeof SETTINGS_DEFAULTS[k]) out[k] = saved[k];
      }
    }
    if (!DIFFICULTY[out.lastDifficulty]) out.lastDifficulty = 'normal';
    if (saved && typeof saved === 'object' && saved.storyIntro === false && typeof saved.openingCinematic !== 'boolean') out.openingCinematic = false; // the old Story intro setting, switched off, stays off
    sanitizeHeightSettings(out);
    sanitizeUxSettings(out);
    return out;
  },
  saveSettings: (s) => Storage.set('settings', s),
  getBest(diffKey) {
    const v = Storage.get(`best.${diffKey}`, null);
    return typeof v === 'number' && isFinite(v) && v > 0 ? v : null;
  },
  submitTime(diffKey, seconds) {
    const previous = Storage.getBest(diffKey);
    const isNew = previous == null || seconds < previous;
    if (isNew) Storage.set(`best.${diffKey}`, seconds);
    return { best: isNew ? seconds : previous, previous, isNew };
  },
  recordDepth(diffKey, meters) {
    const cur = Storage.get(`deepest.${diffKey}`, 0);
    if (meters > cur) Storage.set(`deepest.${diffKey}`, meters);
    return Math.max(cur, meters);
  },
};
