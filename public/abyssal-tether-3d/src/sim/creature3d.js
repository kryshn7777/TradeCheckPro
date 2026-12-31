/* ABYSSAL TETHER 3D — creature3d.js
 * Creature3D — "the Mason": a colossal organism fused with the shaft's
 * masonry, a column of stone-and-iron blocks hauled along the WALLS by hooked
 * lattice-girder limbs, led by a blunt crown of pale sensory fronds.
 *
 * Port of the 2D creature (public/abyssal-tether/js/creature.js) to metres and
 * full 3D (+Y up, the descent goes toward -Y):
 *   1. Behaviour — the same state machine (DORMANT, DISTANT, OBSERVING,
 *      APPROACHING, PURSUING, BURST, ATTACK, RECOVERING) driven by the section's
 *      `creature` config and a stamina budget, so pressure arrives in waves.
 *      It hunts by sound: go still and it stops to listen (pits glowing), then
 *      creeps in; move while it listens and it hears you. It stalks at a
 *      "menace" distance, lunges with a telegraphed wind-up (near misses when you
 *      get away) and — new for VR — grows bolder the longer you STALL in place
 *      (hanging, swaying, looking around): stall ~15 s on Normal, ~10 s on
 *      Nightmare, ~6 s on Abyss and it commits.
 *   2. Surface-following crawl — the head clings to the nearest structural
 *      surface (shaft walls, pillars, large masonry) at a hug height, its
 *      velocity projected onto the wall's tangent plane, so it creeps down and
 *      around the shaft; within reach of the player it swings OFF the wall at
 *      them. A breadcrumb trail of head positions + surface normals lets the
 *      20-segment body follow exactly where the head went (and retract along it
 *      when the head backs off). Ten independent limbs plant hooks on nearby
 *      solids and step when over-stretched (`creature:step` for audio).
 *      Masonry in the way (a gallery floor, a buttress) is crawled around via
 *      its nearest rim; a target straight out from the surface (the underside
 *      of a pillar) makes it let go; a stuck guard frees it, or — only when the
 *      player is > 28 m away — relocates it out of sight (gaps under ~3.5 m
 *      between big slabs are too tight for its girth).
 *   3. Output for the renderer/audio: `body` (spine, surface normals, limbs,
 *      crown state) and `audio`.
 *
 * DOM-free, three.js-free, allocation-free per frame (preallocated typed arrays
 * and scratch objects), deterministic with a seed — runs in Node for tuning.
 *
 * CONTRACT §4 plus documented additions (all optional for consumers):
 *   body.scale    Float32Array(SEG) taper per spine point (1 = shoulders)
 *   body.head     {x,y,z, fx,fy,fz, ux,uy,uz} crown origin (reared back during
 *                 the wind-up), facing and dorsal up
 *   body.focus    {x,y,z, amount}  where the fronds point (the player) and how hard
 *   body.limbs[i] also carries seg, side, reach, lift (0..1 while stepping), weight
 *   body.visible  false while it is far away (dormant) — the view hides it
 *   body.jitter   0..1 plate jitter (BURST / ATTACK), body.listen 0..1 listen pulse
 *   stats         {bursts, attacks, hits, nearMisses, retreats, listens, stallLunges, relocations}
 *   stallTime     seconds the player has been stalling (not progressing)
 *   burstReason   'heard' | 'stall' | 'commit' | 'surge' | 'gate' | attack cause
 *   creature:burst  payload also has {z, commit, reason}; creature:attack has {z, windup, distance, cause}
 *   creature:strike {x,y,z, hit, distance, cause, reason, stop, refuge} when a lunge lands / misses (stop: the id of the
 *                 solid the lunge stopped at, 'rest' for a refuge's mouth, '' in the open)
 *   LEVEL_FUN_PLAN P5: setRefuge(kind, block) every frame (1 hidden in a Masons' rest: no attack starts, the stall clock
 *   frozen, it holds at its stalking distance and listens; 2 the S5 lure niche: it attacks, no strike hits); a strike never
 *   hits through an active solid; setOverride(cfg, section) lays a mode over a section (S7: escape once the iris opens).
 *   All event payloads carry world z as well as x, y.
 *   MASON_STRIKES.md (the Mason; skitterlings keep the old wind-up): a strike no longer kills, it costs 30 % (game.js -> PlayerHits).
 *   The snake: seen / near it DASHES (BURST 'dash'), then in ATTACK it holds a stand-off, rises, LOCKS on where you stand, lunges,
 *   recoils and stares, every 3-5 s (strikeZone.js STRIKE_TUNE, its own seeded stream). Read-outs: attackPhase ('stalk' | 'dash' |
 *   'rise' | 'stare' | 'lock' | 'strike' | 'recoil' | ''), attackT01, aimX/Y/Z, strikeSrc, strikeStats, coiledFree; input: immune;
 *   events creature:phase {phase, t, dur, tx, ty, tz, x, y, z}, creature:attack (each striking rise: + interval, radius, strike,
 *   coiled), creature:strike (+ zone). attack.phase keeps the rig's names: rise / lock / stare = 'windup', 'strike', 'recoil'.
 * Section data: creature.spawnOffsetY is read as metres ABOVE the player
 * (sign-agnostic), clamped to 28–80 m (beyond ~70 m the out-of-sight rubber
 * band closes the gap at catch-up speed anyway). Sighting trigger data:
 * {x,y,z} path centre, {dx,dy,dz} or dir ±1 path direction, span (m), duration (s).
 */

import { U } from './config3d.js';
import { surfaceNavFor } from './creatureNav.js';
import { MasonSense, LEASH } from './masonSight.js'; // MASON_SIGHT.md: sight -> chase, the near no-recovery radius, the knocker decoy
import { MasonPattern, PATTERN_COMMON } from './masonPattern.js'; // MASON_PATTERN.md: the pattern its blows belong to, the leap, the gaze
import { BodyPath, clearing, hang, round, walk, BODY } from './bodySolver.js'; // MASON_BODY.md: one spine, links that keep their length
import { strikeTune, cadenceInterval, segDist, STRIKE_COMMON, STRIKE_DAMAGE } from './strikeZone.js'; // MASON_STRIKES.md

const TAU = Math.PI * 2;
const FAR = 99999;

/** Spine points head → tail (head crown, 18 masonry blocks, tail). */
export const SEG = 20;

export const CREATURE_STATES = Object.freeze({
  DORMANT: 'DORMANT',
  DISTANT: 'DISTANT',
  OBSERVING: 'OBSERVING',
  APPROACHING: 'APPROACHING',
  PURSUING: 'PURSUING',
  BURST: 'BURST',
  ATTACK: 'ATTACK',
  RECOVERING: 'RECOVERING',
});
const S = CREATURE_STATES;

// -----------------------------------------------------------------------------
// Tuning (metres, seconds). Speeds are Normal baselines scaled at runtime by
// diff.creature.speed × mode profile × section.speedMul. Tuned against HUMAN VR
// pacing with the Node pursuit sim (see the creature agent report).
// -----------------------------------------------------------------------------
export const CREATURE_TUNING = {
  segments: SEG,
  spacing: 1.5, // link length at the shoulders (m); tapers toward the tail with `taper`
  taperTail: 0.45, // scale lost from shoulders to tail
  hug: 1.45, // head height above the wall surface while crawling
  minClear: 1.0, // the head never gets closer than this to any solid surface
  surfaceSearch: 10, // how far (m) the head looks for a structural surface to cling to
  adhesionRate: 5, // 1/s pull back to the hug height
  normalRate: 5, // 1/s smoothing of the clinging surface normal
  structuralSize: 6, // any solid this large (m) in two directions counts as crawlable masonry
  trailStep: 0.3, // breadcrumb spacing (m)
  weave: 0.32, // sideways weave while crawling (fraction of speed) → a sinuous trail
  weaveLength: 22, // weave wavelength along the path (m)
  arch: 0.65, // the body arches off the wall mid-length (m)
  bodyReach: 4.5, // m: how far a block looks for the wall it lies on
  bodyRate: 9, // 1/s: how fast a block's height settles to the wall
  bodyMaxFix: 0.7, // m: the most a block is moved by the wall fit
  bodyClear: 0.55, // m x scale: the radius of a block that no solid may enter
  bodyPushRate: 11, // 1/s: how fast the push out of a solid is applied (eased)
  // The body's axes are locked: each link may turn at most bodyTurn rad/s (head end) .. bodyTurnTail (tail end) against the last frame, and each
  // block's up at bodyUpTurn, so a head that dithers round a player standing close never whips the body about.
  bodyTurn: 3.4,
  bodyTurnTail: 2.0,
  bodyUpTurn: 3.0,
  // Joint limits (the body is a column of blocks on joints, not a ribbon): a link may bend at most `bodyBend` rad from the one before it
  // (shoulders .. tail) and a block may roll at most `bodyTwist` rad about the spine from the block before it. Before: 12 % of joints bent
  // over 35 degrees (up to 179, the body folded back on itself) and neighbouring blocks rolled up to 180 degrees apart.
  // bodyBendFinal: hold the bend limit on the final positions. OFF by default: measured with it on, the tail clips masonry more (a body that
  // cannot bend tightly cannot wrap wall corners: tight limits 2-3 % of block-frames inside masonry against 1.3 %) and a relocation (the body
  // re-laid in one frame, out of sight) shows as a 3500+ deg/s block tangent spike against 730 with only the torsion limit. The torsion limit
  // is what stops the block-by-block twist and is always on.
  bodyBendFinal: false,
  // The strike whips out of planted legs (MASON_PATTERN.md): only the front `neckMin`..`neckMax` links leave the stone, the rest does not move.
  neckMin: 5,
  neckMax: 9,
  layPath: 26, // m: how far away (along the way it came) the masonry is looked for that a re-laid body lies on
  bodyBend: 1.2, // rad (~69 degrees): only the extreme folds; tighter limits cannot wrap wall corners (more clipping, kinked trails)
  bodyBendTail: 1.4,
  bodyBendRate: 3, // rad/s: how fast a bend already past its limit is let down
  bodyTwist: 0.26,
  bodyTwistTail: 0.38,
  trailCap: 360, // breadcrumbs kept (≈ 108 m ≥ 4× the body)
  speed: { recover: 6.5, observe: 1.1 },
  steerRate: 3.2, // 1/s — velocity eases toward the desired velocity (no instant turns)
  burstSteerRate: 6.5,
  catchUpStart: 38, // vertical gap (m) beyond which it is surely out of sight → closes faster
  catchUpGain: 1.1, // extra m/s per metre of gap beyond catchUpStart
  catchUpMax: 30,
  introTime: 10, // first entry into the hunt: this long without catch-up, approaching slower —
  introSpeed: 0.6, // heard (scraping, steps far overhead) well before it is seen
  maxModeSpeed: 1.1, // cap on mode profile × section speedMul
  pursueRange: 38, // APPROACHING → PURSUING
  loseRange: 56, // PURSUING → APPROACHING
  swingNear: 8, // distance below which the head fully leaves the wall for the player
  swingFar: 21,
  burstMax: 60, // surges never start farther than this
  burstDurMin: 0.9,
  burstDurMax: 1.3,
  engageMul: 2.5, // attack wind-up starts inside killRadius × this
  strikeMul: 1.6, // the lunge connects only if the player is within killRadius × this
  windup: 0.75, // max telegraph (s); per-difficulty values live in DIFF_TUNE
  windupMin: 0.35,
  strikeTime: 0.16,
  postStrike: 0.45,
  rear: 1.3, // crown rears back this far during the wind-up (m)
  drainBurst: 0.24,
  drainBurstEntry: 0.1,
  drainLunge: 0.18,
  regenObserve: 0.08,
  recoverTo: 0.62,
  observeMin: 0.8,
  observeMax: 1.6,
  listenCooldown: 2.5,
  stillSpeed: 1.0, // player speed (m/s) below which they count as "still" (silent)
  stillDebounce: 0.35,
  moveSpeed: 2.4, // player speed that counts as "making noise" while it listens
  stallRadius: 4.5, // staying within this radius = not progressing (stalling)
  stallStart: 3.5, // stall time (s) before it starts to press closer
  graceRespawn: 3.5,
  graceSection: 2.5,
  stepInterval: 0.055, // creature:step rate limit (s)
  sightingDuration: 8.5,
  spawnAboveMin: 28,
  spawnAboveMax: 80,
  farBelowMin: 85,
  farBelowMax: 135,
  // Annoyed: a grapple shot whose aim line passes through its body (not the small variants). It is angry for `dur` seconds at
  // `mul` x its speed, the first `burstDur` seconds at `burstMul` x; it can be provoked again `cooldown` s after the last time.
  // Dread: the first time it comes into pursuit range it may stop and stare (a low call, the crown locked on you) for `dur` s, then surge at
  // you. `chance` per sighting window, at most once per `cooldown` s, from `min`..`max` m away. Lead: it aims where you WILL be (seconds ahead of
  // your velocity, at most `leadMax` m), so a swing does not shake it off.
  stare: { chance: 0.55, cooldown: 28, min: 14, max: 40, durMin: 1.5, durMax: 2.6 },
  lead: 0.5,
  leadMax: 5,
  // Loud rope: a hard catch, a slipping rope or a wall hit is NOISE for `noiseDur` s: while it listens it hears you as if you ran. The
  // thresholds (jolt speed m/s, slip intensity 0..1, wall impact m/s) fall with the difficulty (DIFF_TUNE.noise*).
  noiseDur: 0.7,
  // Death memory: every death in a section brings its next spawn `deathStep` m closer (at most `deathMax` steps, never closer than
  // spawnAboveMin); a checkpoint or another section forgets it.
  deathStep: 10,
  deathMax: 2,
  // Hunger: every strike that misses makes it `hunger.step` faster for the rest of the section, up to `hunger.max`.
  hunger: { step: 0.05, max: 0.25 },
  // The deeper you are, the more it is itself (owner): `speed` + share of its speed at the bottom; the views and the audio read `deep` (0..1:
  // how far down the descent you have been) for the red of its eyes and the size of its roar.
  deep: { speed: 0.22 },
  // TETHERS.md: on a rope. pull: m a block is dragged off the stone toward the hook, at most; pullW: blocks to each side that go with it; thrash: m the
  // front whips; reach: m it stretches out at you against the rope; moods: from which depth (`deep`) it fights, and from which it does not care (ROPE_BEATS); fury / furyT: how much faster it is after it tore itself loose, and for how long; stun: s after it is slammed into the stone
  rope: { moods: [0.25, 0.5], pull: 2.8, pullW: 6, thrash: 1.15, front: 7, fury: 0.25, furyT: 8, stun: 1.2, reel: 6, reach: 2.3 },
  annoy: { dur: 3, mul: 1.5, burstDur: 0.3, burstMul: 6, cooldown: 20, radius: 2.2, pad: 0.35 },
  // Hunt gate (setHuntGate): the Mason hunts only while the player is hurt (health low) and for `huntHold` s after, the scent of blood.
  // When the hold ends it withdraws up the masonry (never a pop in view): gone once `withdrawFar` m away or after `withdrawMax` s.
  huntHold: 14,
  withdrawFar: 60,
  withdrawMax: 9,
  // SURFACE NAVIGATION (sim/creatureNav.js): the creature moves ON the masonry, never through open air. While hunting it follows an A*
  // path over a mesh of the level's crawlable faces to the node nearest you (not straight at you through the shaft), and a leash pulls
  // the head back to a surface when it strays more than `slack` m beyond its hug height. Only the telegraphed strike leaves the surface
  // (by at most the lunge's own reach + `strikeSlack`). enabled: false restores the free-flying head (tests that pin the old pacing).
  nav: {
    enabled: true,
    replan: 0.4, // s between path re-plans (and whenever the path runs out)
    ahead: 6, // m of path the head looks ahead along (string-pulled)
    arrive: 2.2, // m: a path node this close counts as reached
    startRange: 14, // m: the head's own node is looked for this far round it
    goalRange: 60, // m: the node nearest the player is looked for this far round the player
    corridor: 0.6, // m: each solid is inflated this much when a link / a straight run between path nodes is tested (the head's girth)
    goalKeep: 2, // m: a new goal node replaces the old one only when it is this much nearer the player
    burstExtend: 2.6, // x: a committed surge may run this much longer than its timer while it has not reached striking range
    stretch: 3.5, // m: the lunge may begin this much farther out than with free flight (it can only attack from the masonry)
    slack: 0.6, // m beyond the hug height the head may hover off a surface
    strikeSlack: 2.6, // m beyond the lunge's reach during a strike (the strike is the one thing that leaves the surface)
    leashRate: 20, // m/s: the most the leash hauls a straying head back
    leashEase: 9, // 1/s: it closes this share of the head's excess distance per second (an eased pull, no kinks in the trail)
    snapRange: 90, // m: a teleport that would land off the masonry moves to the nearest navigation node within this
    lead: 0.35, // s of your velocity the goal leads by (the Mason only), at most `leadMax`
    aimRate: 5, // 1/s: how fast the aim point glides to the next waypoint (smooths the turns at path corners)
  },
};
const T = CREATURE_TUNING;

/**
 * SOLDIER_WEAPONS.md: the Mason hurt and frightened (hurt / frighten / hearShot below; the weapons are sim/weapons3d.js, which own the
 * withdraw lengths: 40 / 32 / 24 s for a grenade, x0.7 for a round). It never dies.
 *   window     s: frights closer together than this diminish: x decay per earlier one (dimFloor at least: never a free removal, never 0)
 *   minFright  s: the shortest fright
 *   stagger    s of recoil (the RECOVERING retreat) where a hit cannot send it away: a scripted section (setScripted, the override, the
 *              S4 sighting, the S5 lure niche, an `escape` section, the victory)
 *   hearRange  m: a shot that misses wakes it to the shooter from this far (sound, not sight); out of play it brings the next prowl
 *              pass to within `rouse` s
 */
export const FRIGHT = Object.freeze({
  window: 90,
  decay: 0.6,
  dimFloor: 0.3,
  minFright: 5,
  stagger: 1.2,
  hearRange: 55,
  rouse: 4,
});

/**
 * Per-difficulty hunting tuning (Normal / Nightmare / Abyss), metres and seconds.
 *   approach/pursue/burst  m/s (far / near / surge)
 *   menace     stalking distance it presses to while you keep moving
 *   holdBack   fraction of your speed it follows at when inside `menace`
 *   listenDelay/listenDur  stillness before it stops to listen / how long
 *   creep      m/s it closes on a player who stays silent after it listened
 *   windup     attack telegraph (s);  windupAdv  m/s it keeps coming meanwhile
 *   snap       when it HEARS you (or loses patience) the crown snaps toward you
 *              and it holds this long before surging (a reaction window)
 *   burstRate  surges per minute; commit = chance a surge near you is a lunge
 *   heardCommit  chance that hearing you move (while it listens) ends in a lunge
 *   drain/regen  stamina per second (pursuing / recovering), recoverMin (s)
 *   stallCommit  stalling this long (s) makes it commit a lunge
 */
export const DIFF_TUNE = {
  normal: {
    approach: 7.5, pursue: 5.2, burst: 14, menace: 15, holdBack: 0.5,
    listenDelay: 1.6, listenDur: 2.0, creep: 0.72, windup: 0.75, windupAdv: 4.2, snap: 0.45,
    burstRate: 1.6, commit: 0.45, heardCommit: 0.4, drain: 0.045, regen: 0.15, recoverMin: 3.0, maxGap: 75, stallCommit: 13.5,
    noiseJolt: 15, noiseSlip: 0.85, noiseWall: 9,
  },
  nightmare: {
    approach: 8.4, pursue: 6.4, burst: 16, menace: 13, holdBack: 0.6,
    listenDelay: 1.3, listenDur: 1.6, creep: 0.8, windup: 0.65, windupAdv: 5.2, snap: 0.3,
    burstRate: 2.1, commit: 0.55, heardCommit: 0.65, drain: 0.045, regen: 0.18, recoverMin: 2.5, maxGap: 72, stallCommit: 9,
    noiseJolt: 12, noiseSlip: 0.6, noiseWall: 7,
  },
  abyss: {
    approach: 9.8, pursue: 8.2, burst: 18.5, menace: 11, holdBack: 0.7,
    listenDelay: 0.8, listenDur: 1.1, creep: 1.15, windup: 0.5, windupAdv: 7, snap: 0.15,
    burstRate: 2.6, commit: 0.65, heardCommit: 1, drain: 0.04, regen: 0.2, recoverMin: 2.0, maxGap: 68, stallCommit: 5,
    noiseJolt: 9, noiseSlip: 0.4, noiseWall: 5,
  },
};
/** The config3d.js values each DIFF_TUNE row was tuned with (config edits scale relative to these). */
const DIFF_REF = {
  normal: { speed: 1.0, staminaDrain: 1.0, staminaRegen: 1.0 },
  nightmare: { speed: 1.18, staminaDrain: 0.9, staminaRegen: 1.25 },
  abyss: { speed: 1.34, staminaDrain: 0.8, staminaRegen: 1.5 },
};

/**
 * Per-instance variants of the same sim (WP-SKITTER). `skitterling` is the Ossuary Column's little kin: same rules, same rig,
 * 0.45 scale, EXACTLY 4.5x the big creature's approach / pursue / burst / creep / wind-up-advance speeds (DIFF_TUNE x mode x
 * section, see _applyScaling), a wind-up 1.5x shorter and a shorter reach so it stays fair, and a hit that costs health instead
 * of killing outright (`hitDamage`, fraction of full hp per difficulty).
 */
export const CREATURE_VARIANTS = {
  skitterling: {
    scale: 0.45,
    speedMul: 4.5, // x the Mason's pursuit / crawl / burst speeds (a third of the original 1.5x design speed per notch: 4.5 = 3x it)
    // Nightmare and Abyss: 5x the original 1.5x design speed (7.5x the Mason's); the other difficulties keep speedMul
    speedMulBy: { nightmare: 7.5, abyss: 7.5 },
    windupMul: 1 / 1.5,
    killRadiusMul: 0.62,
    steerMul: 1.5,
    hitDamage: { normal: STRIKE_DAMAGE.skitter, nightmare: STRIKE_DAMAGE.skitter, abyss: STRIKE_DAMAGE.skitter }, // MASON_STRIKES.md: 10 % on every difficulty
  },
};

/** Per-mode behaviour profiles (multipliers on DIFF_TUNE). */
export const CREATURE_MODES = {
  dormant: { speed: 0.5, burst: 0, listen: 1, recover: 1, observe: 1, creep: 1, menace: 1, commit: 0, stall: 1 },
  sighting: { speed: 0.5, burst: 0, listen: 1, recover: 1, observe: 1, creep: 1, menace: 1, commit: 0, stall: 1 },
  stalk: { speed: 0.93, burst: 0.65, listen: 1.05, recover: 1.15, observe: 1.25, creep: 1.0, menace: 1.0, commit: 0.8, stall: 1.08 },
  hunt: { speed: 1.0, burst: 1.0, listen: 1.0, recover: 1.0, observe: 1.0, creep: 1.0, menace: 1.0, commit: 1.0, stall: 1.0 },
  frenzy: { speed: 1.04, burst: 1.6, listen: 0.95, recover: 0.8, observe: 0.7, creep: 1.0, menace: 0.95, commit: 1.15, stall: 0.95 },
  // Escape is relentless: it closes from 24 m of vertical gap (not 38) and a
  // retreat only pauses it, no higher than 12 m over you, instead of withdrawing
  // up the throat (24 keeps careful Normal play surviving: creature/pacing.mjs).
  escape: { speed: 1.08, burst: 1.3, listen: 0.95, recover: 0.7, observe: 0.55, creep: 1.0, menace: 0.95, commit: 1.25, stall: 0.92, catchUpStart: 24, holdOnRecover: true },
};
const MODES = CREATURE_MODES;
const LETHAL_MODES = { stalk: true, hunt: true, frenzy: true, escape: true };
const SECTION_DEFAULTS = { mode: 'dormant', lethal: false, speedMul: 1, burstRate: 0, spawnOffsetY: 45 };

/** Sensory-glow level per state (pits brighten when it listens / strikes). */
const GLOW = { DORMANT: 0.1, DISTANT: 0.2, OBSERVING: 0.95, APPROACHING: 0.35, PURSUING: 0.45, BURST: 0.6, ATTACK: 1, RECOVERING: 0.1 };
/** How strongly the fronds turn toward the player per state. */
const FOCUS = { DORMANT: 0, DISTANT: 0.1, OBSERVING: 0.6, APPROACHING: 0.15, PURSUING: 0.25, BURST: 0.4, ATTACK: 0.2, RECOVERING: 0 };
/** Fastest turn of the crown's facing (deg/s -> rad/s) and of its dorsal roll: the unbounded easing produced one-frame flips at the corners. */
const HEAD_TURN_MAX = (280 * Math.PI) / 180;
const HEAD_ROLL_MAX = (300 * Math.PI) / 180;
/** Frond unfurl per state (1 = fully spread; the wind-up FLARES the crown past it). */
const UNFURL = { DORMANT: 0.5, DISTANT: 0.8, OBSERVING: 1.15, APPROACHING: 0.95, PURSUING: 0.95, BURST: 0.7, ATTACK: 1.6, RECOVERING: 0.6 };
/** Agitation (audio intensity) per state, before speed is mixed in. */
const AGITATION = { DORMANT: 0.12, DISTANT: 0.25, OBSERVING: 0.4, APPROACHING: 0.55, PURSUING: 0.7, BURST: 1, ATTACK: 1, RECOVERING: 0.35 };

// Limb layout: [spine index, side (+1 right / -1 left), reach (m), forward bias, weight].
// Irregular and front-weighted (independent limbs, not one pair per block):
// front limbs are longer, reach further ahead and land harder (louder steps).
const LIMBS = [
  [2, 1, 8.6, 0.4, 1],
  [3, -1, 8.3, 0.36, 1],
  [4, 1, 7.9, 0.28, 0.9],
  [6, -1, 7.5, 0.22, 0.9],
  [7, 1, 7.1, 0.14, 0.8],
  [9, -1, 6.8, 0.08, 0.8],
  [10, 1, 6.4, 0.02, 0.7],
  [12, -1, 6.1, -0.02, 0.7],
  [14, 1, 5.7, -0.08, 0.55],
  [15, -1, 5.4, -0.12, 0.55],
];

// -----------------------------------------------------------------------------
// Small helpers
// -----------------------------------------------------------------------------
// Math.hypot is a varargs builtin that allocates in V8's optimised code; these inline.
function len2(x, y) {
  return Math.sqrt(x * x + y * y);
}
function len3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z);
}
function num(v, fallback) {
  return typeof v === 'number' && isFinite(v) ? v : fallback;
}
function hash(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
/** Smooth 1D value noise in [-1, 1]. */
function noise1(x, seed) {
  const s = (seed | 0) * 1013;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(i + s) * 2 - 1;
  const b = hash(i + 1 + s) * 2 - 1;
  return a + (b - a) * u;
}
function taperAt(i) {
  const t = i / (SEG - 1);
  return 1 - T.taperTail * Math.pow(U.smoothstep(0.06, 1, t), 1.25);
}
/** Second-largest extent of a box: large in two directions = a slab of masonry, not a ledge or beam. */
function midDim(s) {
  const a = s.maxX - s.minX;
  const b = s.maxY - s.minY;
  const c = s.maxZ - s.minZ;
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}
/** Masonry it can cling to and crawl over: walls, pillars, any large block (not ledges, bridges, beams). */
export function isStructural(s) {
  if (s.active === false || s.kind === 'crumble' || s.kind === 'grate' || s.kind === 'bridge') return false;
  return s.kind === 'wall' || s.kind === 'pillar' || midDim(s) >= T.structuralSize;
}
/** One slab of the segment-vs-box test; updates _seg.t0/_seg.t1, returns false when the slab misses. */
const _seg = { t0: 0, t1: 1 };
function slab(o, d, mn, mx) {
  if (Math.abs(d) < 1e-12) return o >= mn && o <= mx;
  let ta = (mn - o) / d;
  let tb = (mx - o) / d;
  if (ta > tb) {
    const tmp = ta;
    ta = tb;
    tb = tmp;
  }
  if (ta > _seg.t0) _seg.t0 = ta;
  if (tb < _seg.t1) _seg.t1 = tb;
  return _seg.t0 <= _seg.t1;
}
/** Segment p0→p1 against box b (allocation-free): entry parameter in [0,1] or -1. */
function segmentBox(x0, y0, z0, x1, y1, z1, b) {
  _seg.t0 = 0;
  _seg.t1 = 1;
  if (!slab(x0, x1 - x0, b.minX, b.maxX)) return -1;
  if (!slab(y0, y1 - y0, b.minY, b.maxY)) return -1;
  if (!slab(z0, z1 - z0, b.minZ, b.maxZ)) return -1;
  return _seg.t0;
}

/**
 * Closest point on the SURFACE of box b to p (also when p is inside) and the
 * outward normal there. Returns the signed distance (negative inside).
 */
export function boxSurface(b, px, py, pz, o) {
  const cx = px < b.minX ? b.minX : px > b.maxX ? b.maxX : px;
  const cy = py < b.minY ? b.minY : py > b.maxY ? b.maxY : py;
  const cz = pz < b.minZ ? b.minZ : pz > b.maxZ ? b.maxZ : pz;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    o.x = cx;
    o.y = cy;
    o.z = cz;
    o.nx = dx / d;
    o.ny = dy / d;
    o.nz = dz / d;
    return d;
  }
  // Inside: the nearest face.
  let best = px - b.minX;
  let face = 0;
  let v = b.maxX - px;
  if (v < best) {
    best = v;
    face = 1;
  }
  v = py - b.minY;
  if (v < best) {
    best = v;
    face = 2;
  }
  v = b.maxY - py;
  if (v < best) {
    best = v;
    face = 3;
  }
  v = pz - b.minZ;
  if (v < best) {
    best = v;
    face = 4;
  }
  v = b.maxZ - pz;
  if (v < best) {
    best = v;
    face = 5;
  }
  o.x = px;
  o.y = py;
  o.z = pz;
  o.nx = 0;
  o.ny = 0;
  o.nz = 0;
  if (face === 0) {
    o.x = b.minX;
    o.nx = -1;
  } else if (face === 1) {
    o.x = b.maxX;
    o.nx = 1;
  } else if (face === 2) {
    o.y = b.minY;
    o.ny = -1;
  } else if (face === 3) {
    o.y = b.maxY;
    o.ny = 1;
  } else if (face === 4) {
    o.z = b.minZ;
    o.nz = -1;
  } else {
    o.z = b.maxZ;
    o.nz = 1;
  }
  return -best;
}

// -----------------------------------------------------------------------------
// Bus wiring: one set of listeners per bus, dispatching to the most recently
// constructed creature (the Game builds a new creature per run on a long-lived
// bus, so per-instance subscriptions would leak and double-fire).
// -----------------------------------------------------------------------------
const busLinks = typeof WeakMap === 'function' ? new WeakMap() : null;
function linkBus(bus, creature) {
  if (!bus || typeof bus.on !== 'function' || !busLinks) return;
  let link = busLinks.get(bus);
  if (!link) {
    link = { creature: null };
    bus.on('trigger:sighting', (p) => {
      if (link.creature) link.creature._onSightingTrigger(p);
    });
    bus.on('trigger:call', () => {
      if (link.creature) link.creature._onCallTrigger();
    });
    bus.on('rope:shot', (p) => {
      if (link.creature) link.creature._onShot(p);
    });
    bus.on('rope:jolt', (p) => {
      if (link.creature) link.creature._onNoise('jolt', p && p.speed);
    });
    bus.on('rope:slip', (p) => {
      if (link.creature) link.creature._onNoise('slip', p && p.intensity);
    });
    bus.on('player:wallhit', (p) => {
      if (link.creature) link.creature._onNoise('wall', p && p.impact);
    });
    // LEVEL_FUN_PLAN P3: a bell strike and every haul notch are loud (sim/objectives3d.js VERB_NOISE, a hard wall hit)
    bus.on('bell:ring', (p) => {
      if (link.creature) link.creature._onNoise('wall', p && p.strength);
    });
    bus.on('objective:progress', (p) => {
      if (link.creature && p && p.noise > 0) link.creature._onNoise('wall', p.noise);
    });
    bus.on('checkpoint', () => {
      if (link.creature) link.creature._deathN = 0; // a checkpoint forgets where you died
    });
    busLinks.set(bus, link);
  }
  link.creature = creature;
}

function makeLimb(def, i, rand, sc) {
  const p = () => ({ x: 0, y: 0, z: 0 });
  return {
    seg: def[0],
    side: def[1],
    reach: def[2] * sc,
    fwd: def[3],
    weight: def[4],
    partner: i ^ 1,
    hip: p(), // attach point on the body (contract)
    foot: p(), // current foot (contract)
    planted: false, // contract
    lift: 0, // 0..1 while stepping
    // internal
    d: p(), // desired foothold this frame
    u: p(), // body up at the hip
    o: p(), // step start
    t: p(), // step target
    step: -1, // step progress 0..1, -1 when not stepping
    dur: 0.25,
    gripTimer: 0,
    sway: rand() * TAU,
  };
}

// =============================================================================
// Creature3D
// =============================================================================
/** TETHERS.md: what it does on a rope (Creature3D._ropeBeat). thrash m, pace rad-ish, reach m at you (< 0: away), beat heaves / s, curl m round to the rope, shake m. */
export const ROPE_BEATS = Object.freeze({
  panic: Object.freeze({ thrash: 1.55, pace: 1.5, reach: -1.1, beat: 1.05, curl: 0, shake: 0 }),
  heave: Object.freeze({ thrash: 1.1, pace: 1, reach: 2.3, beat: 0.62, curl: 0, shake: 0 }),
  still: Object.freeze({ thrash: 0.03, pace: 0.25, reach: 0, beat: 0, curl: 0, shake: 0 }),
  bite: Object.freeze({ thrash: 0.12, pace: 1, reach: 0, beat: 0, curl: 2.4, shake: 0.34 }),
  rage: Object.freeze({ thrash: 1.5, pace: 1.35, reach: 3.3, beat: 1.15, curl: 0, shake: 0 }),
});

export class Creature3D {
  /**
   * @param {Level3D} level
   * @param {object} diff   DIFFICULTY[key] (config3d.js)
   * @param {EventBus} bus
   * @param {{seed?:number, variant?:string}} [options]  deterministic seed (tooling); random by default; variant = a
   *   CREATURE_VARIANTS key (WP-SKITTER: smaller, 4.5x faster, hits for damage; it never listens to the sighting / call triggers)
   */
  constructor(level, diff, bus, options) {
    this.variant = options && CREATURE_VARIANTS[options.variant] ? options.variant : '';
    this.v = this.variant ? CREATURE_VARIANTS[this.variant] : null;
    const sc = this.v ? this.v.scale : 1;
    this._scale = sc;
    this._hug = T.hug * sc;
    this._minClear = T.minClear * (0.45 + 0.55 * sc);
    this._arch = T.arch * sc;
    this._rearMax = T.rear * sc;
    this._spacing = T.spacing * sc;
    this.level = level || null;
    this.diff = diff || {};
    this.bus = bus || null;
    const cd = this.diff.creature || {};
    this.cfg = {
      enabled: cd.enabled !== false && !!level,
      speed: Math.max(0, num(cd.speed, 1)),
      aggression: Math.max(0.5, num(cd.aggression, 1)),
      staminaDrain: Math.max(0.05, num(cd.staminaDrain, 1)),
      staminaRegen: Math.max(0.05, num(cd.staminaRegen, 1)),
      killRadius: Math.max(0.8, num(cd.killRadius, 2.6) * (this.v ? this.v.killRadiusMul : 1)),
    };
    /** false in sandbox (diff.creature.enabled === false): never appears, never kills, silent. */
    this.active = this.cfg.enabled;
    let key = DIFF_TUNE[this.diff.key] ? this.diff.key : null;
    if (!key) key = this.cfg.aggression < 1.15 ? 'normal' : this.cfg.aggression < 1.45 ? 'nightmare' : 'abyss';
    this.tuneKey = key;
    const ref = DIFF_REF[key];
    this.cfg.speedRatio = ref.speed > 0 ? this.cfg.speed / ref.speed : 1;
    this.cfg.staminaDrain /= ref.staminaDrain;
    this.cfg.staminaRegen /= ref.staminaRegen;
    /** Effective hunting tuning for the current difficulty × mode × section. */
    this.k = Object.assign({ burstRate: 0, commit: 0 }, DIFF_TUNE[key]);
    this.seed = options && isFinite(options.seed) ? options.seed | 0 : (Math.random() * 1e9) | 0;
    this._rand = U.rng(this.seed);
    // MASON_STRIKES.md: the strike cadence draws from its own seeded stream (the behaviour stream above is unchanged)
    this.strikeK = strikeTune(key);
    this._cadRand = U.rng((this.seed ^ 0x57c1ade) >>> 0);

    // ---- body (preallocated) ----
    this._segOff = new Float64Array(SEG); // arc length from the head
    this.body = {
      spine: new Float32Array(SEG * 3),
      up: new Float32Array(SEG * 3),
      scale: new Float32Array(SEG),
      rest: new Float32Array(SEG), // per spine point: the REST length of the link before it (m; [0] = [1]); the view sizes the blocks from it, not from the live chord
      limbs: LIMBS.map((def, i) => makeLimb(def, i, this._rand, this._scale)),
      size: sc, // 1 = the Mason; the renderer scales the rig by this
      frondOpen: 0.3,
      glow: 0.1,
      lunge: 0,
      head: { x: 0, y: 0, z: 0, fx: 0, fy: -1, fz: 0, ux: 0, uy: 0, uz: 1 },
      focus: { x: 0, y: 0, z: 0, amount: 0 },
      visible: false,
      jitter: 0,
      listen: 0,
      time: 0,
    };
    let off = 0;
    for (let i = 0; i < SEG; i++) {
      this.body.scale[i] = taperAt(i);
      if (i > 0) off += this._spacing * 0.5 * (taperAt(i - 1) + taperAt(i));
      this._segOff[i] = off;
    }
    for (let i = 1; i < SEG; i++) this.body.rest[i] = this._segOff[i] - this._segOff[i - 1];
    this.body.rest[0] = this.body.rest[1];
    this.bodyLength = off;
    this._trail = new Float64Array(T.trailCap * 3);
    this._trailN = new Float64Array(T.trailCap * 3);
    this._tHead = -1;
    this._tCount = 0;

    this.audio = { x: 0, y: 0, z: 0, distance: FAR, intensity: 0, movement: 0, state: S.DORMANT };
    // MASON_STRIKES.md: px/py/pz the strike point locked at the wind-up start, radius the zone around the swept line, interval the
    // cadence drawn at this attack's start
    this.attack = { phase: null, t: 0, windup: 0.5, sx: 0, sy: 0, sz: 0, lx: 0, ly: 0, lz: 0, px: 0, py: 0, pz: 0, radius: 0, interval: 0, sp: '', st: 0, sd: 1, rx: 0, ry: 0, rz: 0, riseDur: 0, move: 'strike', fed: false, second: false, at: -99, mid: 0.5, cx: 0, cy: 0, cz: 0, ox: 0, oy: 1, oz: 0, near: 99, told: false, armed: false, coiled: false, stop: '', hit: false, cause: '' };
    this._solids = [];
    this._grip = [];
    this._surf = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
    this._surf2 = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
    this._bodySolids = []; // scratch of the per-block wall fit
    this._bs = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
    this._ba = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
    this._bodyLift = new Float32Array(SEG * 3); // eased wall-fit offset of each block (m, a vector: a normal that flips must not jump the block)
    this._bdir = new Float32Array(SEG * 3); // each link's direction last frame (the locked body axes)
    this._bup = new Float32Array(SEG * 3); // each block's up last frame
    this._bReady = false;
    this._bendPrev = new Float32Array(SEG); // each joint's bend last frame (bodyBendRate)
    this._bsrc = new Float32Array(SEG * 3); // the spine as the trail laid it (the lock reads the links from here)
    this._bpush = new Float32Array(SEG * 3); // eased push-out of each block (m)
    this._surfTmp = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
    this._hit = { t: 0, az: 0 };
    // surface navigation (see CREATURE_TUNING.nav): the mesh is built on first use and cached per level data
    this._nav = null;
    this._navTried = false;
    this._navPath = new Int32Array(768);
    this._navLen = 0;
    this._navIdx = 0;
    this._navGoal = -1;
    this._navT = 0;
    this._navFresh = true;
    this._ntx = 0;
    this._nty = 0;
    this._ntz = 0;
    this.navStats = { replans: 0, noPath: 0, leashes: 0, snaps: 0 };

    if (!this.v) linkBus(this.bus, this); // variants ignore the sighting / call triggers
    // MASON_SIGHT.md: sight / near / decoy (Mason only; options.sight === false switches sight off, the decoy still works)
    this._decoyGo = false;
    this.sense = new MasonSense(this);
    this.pattern = new MasonPattern(this);
    this._bonds = []; // TETHERS.md: the ropes that hold it (sim/tethers3d.js owns them: {x, y, z the hook, len, link, reel, pull})
    this._slack = []; // ropes just gone: what they had pulled out springs back
    this._bondW = 0; // 0..1: the thrashing, eased
    this._bondNode = -1; // the stone it is hauled to
    this.ropeBeat = ''; // what it is doing about it (ROPE_BEATS)
    this.ropeMood = 0;
    this._rope = { thrash: 0, reach: 0, curl: 0, shake: 0, ph: 0, beat: 0 }; // eased
    this.furyT = 0; // s: it has torn itself loose
    this.stunT = 0; // s: slammed
    this.throwing = null; // sim/masonThrow.js: {id, x, y, z, k 0..1 lifting, 1..2 taking aim}
    this.pace = 0; // m/s: how fast it has just been (falls off in a second or so)
    this.hitLink = 0; // the block the last rayHit met
    this._neck = 0; // > 0: the strike's anchor (the first spine point that stays on the stone); 0: the body follows the trail
    this._neckW = 0; // 0..1: how far the neck is out
    this._calm = new Float32Array(SEG * 3); // the blocks last frame (_calmBody)
    this._calmOk = false;
    this._path = new BodyPath(); // the way the Mason's body lies on (the small hunters' lies on the head's own trail)
    this._pathOk = false;
    this._crumb = (x, y, z, nx, ny, nz) => this._layCrumb(x, y, z, nx, ny, nz);
    this._over = new Float32Array(SEG); // m each block is raised where the body lies over itself
    this._stone = new Float32Array(SEG).fill(1); // how much of each block lies on the stone (0: the neck, which hangs)
    this._snapS = new Float32Array(SEG * 3); // the spine and its ups when the strike left
    this._snapU = new Float32Array(SEG * 3);
    if (options && options.sight === false) this.sense.setInput(false, true, false);
    this._gate = false; // setHuntGate: the Mason hunts only while the player is hurt (off = the sim as ever: the tests and the route bots)
    this.reset(null);
  }

  /**
   * The hunt gate (owner's call: "the worm chases only when your health is low"). On, every hunting mode of the data is the unseen,
   * non-lethal dormant one until the player is hurt (setHurt(true), game.js from Health3D.low); the hunt then starts as a section
   * entry would (it arrives from above, the intro grace) and holds for T.huntHold s after the player is well again, then it withdraws
   * up the masonry out of sight. A scripted override (S7 escape) is never gated. Skitterlings (variants) are never gated.
   */
  setHuntGate(on) {
    if (this.v) return;
    this._gate = !!on;
    this._holdT = 0;
    this._hurt = false;
    this._withdraw = false;
    this._armed = !this._gate || this._override != null;
    this._prowling = false;
    this._prowlT = this._prowlFirst();
  }

  /** The player's health is low right now (Health3D.low); call every frame, it is a flag. */
  setHurt(low) {
    this._hurt = !!low;
  }

  /** Per frame while the gate is on: arms / disarms the hunt (see setHuntGate). */
  _updateGate(dt, player) {
    // MASON_SIGHT.md: while it chases you (or, already hunting, still sees you) health does not send it away; seeing alone never ARMS it
    // (a prowl pass arms only through a committed chase: the notice beat first)
    if (this._hurt || this.sense.sight.chasing || (this.sense.sight.sees && this._holdT > 0)) this._holdT = T.huntHold;
    else if (this._holdT > 0) this._holdT -= dt;
    const armed = this._override != null || this._holdT > 0;
    if (!armed && !this._armed && !this._withdraw && !(this._frightT > 0) && !(this._woundT > 0)) this._prowlStep(dt, player); // MASON_SIGHT.md: well, it still prowls (and may see you); not while frightened (SOLDIER_WEAPONS.md)
    if (armed === this._armed) return;
    this._armed = armed;
    this._prowling = false;
    if (!armed) this._prowlT = this._prowlGap();
    const lv = this.level;
    const si = this.sectionIndex;
    if (this.victory || !lv || !lv.sections || si < 0 || !lv.sections[si]) return;
    if (armed) {
      this._withdraw = false;
      this.setSection(si, lv.sections[si], player); // lethal again; it arrives from above when it was out of play
    } else if (this.inPlay) {
      // it loses the scent: no more kills, and it climbs away up the masonry (RECOVERING steering) instead of vanishing in view
      this._withdraw = true;
      this._withdrawT = 0;
      this.lethal = false;
      this.attack.phase = null;
      this.listening = false;
      this.creeping = false;
    } else {
      this.setSection(si, lv.sections[si], player);
    }
  }

  /** MASON_SIGHT.md: the prowl timings for this difficulty (null: none: sight off, a variant). */
  _prowlTune() {
    return this.v || !this.sense.on ? null : this.sense.tune.prowl;
  }

  _prowlFirst() {
    const P = this._prowlTune();
    return P ? P.first : 1e9;
  }

  _prowlGap() {
    const P = this._prowlTune();
    return P ? P.gapMin + this._rand() * (P.gapMax - P.gapMin) : 1e9;
  }

  /** Is section `sec` a hunting one in its data on this difficulty (a lethal mode, lethal), whatever the gate says? */
  _huntable(sec) {
    const cc = sec && sec.creature;
    if (!cc) return false;
    const by = cc.by && cc.by[this.tuneKey];
    const mode = by && by.mode ? by.mode : cc.mode;
    const lethal = by && by.lethal != null ? by.lethal : cc.lethal;
    return LETHAL_MODES[mode] === true && lethal === true;
  }

  /**
   * MASON_SIGHT.md, the prowl (the gate is closed: the player is well). The hunt gate no longer keeps it away from a player it can see:
   * in a hunting section it makes passes, in play but harmless (the section's mode, not lethal) until it SEES you (the sense commits a
   * chase, the chase fills the scent window, the gate arms: lethal). A pass that sees no one withdraws up the masonry (out of sight).
   */
  _prowlStep(dt, player) {
    const P = this._prowlTune();
    const lv = this.level;
    const si = this.sectionIndex;
    const sec = lv && lv.sections && si >= 0 ? lv.sections[si] : null;
    if (!P || !sec || this.victory) {
      this._prowling = false;
      return;
    }
    const huntable = this._huntable(sec);
    if (!this._prowling) {
      if (!huntable) return;
      if (this._prowlT > 1e8) this._prowlT = P.first; // sight switched on mid-run
      this._prowlT -= dt;
      if (this._prowlT > 0) return;
      this._prowling = true;
      this._prowlEnd = P.dur;
      this.stats.prowls++;
      this.setSection(si, sec, player); // in play from above, harmless until it sees you
      if (this.inPlay && this.sense.lit && this.pattern.roll() < PATTERN_COMMON.prowlShare) {
        this._navMesh();
        if (this.pattern.placeAbove(player)) this.grace = 0; // MASON_PATTERN.md: over you, and only the blood tells
      }
      return;
    }
    this._prowlEnd -= dt;
    if ((this._prowlEnd > 0 || this.sense.sight.noticing || this.pattern.mode) && huntable && this.inPlay) return;
    this._prowling = false;
    this._prowlT = this._prowlGap();
    if (this.inPlay) {
      this._withdraw = true; // the pass is over: it climbs away (and leaves play once far)
      this._withdrawT = 0;
      this.lethal = false;
      this.attack.phase = null;
      this.listening = false;
      this.creeping = false;
    } else this.setSection(si, sec, player);
  }

  /** The withdraw after the scent is lost: climbs away until far, then leaves play (the section's dormant behaviour). */
  _withdrawStep(dt, player, dist, below) {
    this._withdrawT += dt;
    if (this.state !== S.RECOVERING) this._setState(S.RECOVERING);
    this.stateTime = Math.min(this.stateTime, 0.6); // keeps the recover pace from decaying
    if (dist > T.withdrawFar || this._withdrawT > T.withdrawMax) {
      this._withdraw = false;
      this._fleeing = false; // SOLDIER_WEAPONS.md: a fright's flee climb is over (setSection takes it out of play while frightened)
      const lv = this.level;
      const si = this.sectionIndex;
      if (lv && lv.sections && lv.sections[si]) this.setSection(si, lv.sections[si], player);
      else this._leavePlay();
      return;
    }
    this._steerHunt(dt, player, dist, below);
  }

  // ===========================================================================
  // Lifecycle
  // ===========================================================================

  /** Full reset for a new run. Configures itself for the player's section when a player is given. */
  reset(player) {
    this._bonds.length = 0;
    this._slack.length = 0;
    this._bondW = 0;
    this._bondNode = -1;
    this.furyT = this.stunT = this.pace = 0;
    this.throwing = null;
    this.state = S.DORMANT;
    this.stateTime = 0;
    this.stateDur = 0;
    this.stamina = 1;
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.speed = 0;
    this.hx = 0; // smoothed heading (unit)
    this.hy = -1;
    this.hz = 0;
    this.nx = 0; // smoothed normal of the surface it clings to
    this.ny = 0;
    this.nz = 1;
    this._upx = 0; // the crown's dorsal up: continuous (see _headUp), not the raw normal
    this._upy = 1;
    this._upz = 0;
    this._upReady = false;
    this._bodyDt = 0;
    this._belowSign = 1; // -1: this one entered from below (skitterling slot 2)
    this._noiseT = 0; // seconds the rope's noise still counts as you moving
    this._deathN = 0; // deaths in this section since the last checkpoint (death memory)
    this._deathSec = -1;
    this._hunger = 0; // +speed fraction from missed strikes (this section)
    this.staring = false; // the dread stare (see _tryStare)
    this._stareCd = 0;
    this._annoyT = -1; // seconds since it was provoked (-1: calm)
    this._annoyCd = 0; // seconds until it can be provoked again
    this.annoyCount = 0;
    // LEVEL_FUN_PLAN P5: the player's refuge (set by the game every frame from Objectives3D): 0 none, 1 hidden (a Masons'
    // rest it cannot follow into), 2 lure (the S5 keystone niche: it attacks, the stone takes it); its path-blocking box
    this.refuge = 0;
    this._refBlock = null;
    // a section mode laid over the data after an objective (S7: escape once the iris is open), cleared on a section change
    this._override = null;
    this._overrideSec = -1;
    // the hunt gate's state (see setHuntGate): armed = hunting allowed right now
    this._holdT = 0;
    this._hurt = false;
    this._withdraw = false;
    this._withdrawT = 0;
    this._armed = !this._gate;
    this._prowling = false; // MASON_SIGHT.md: a prowl pass (see _prowlStep)
    this._prowlEnd = 0;
    this._prowlT = this.sense ? this._prowlFirst() : 1e9;
    this._occBy = null; // _occlusion: what stopped the last lunge line
    if (this.sense) this.sense.reset(); // MASON_SIGHT.md
    if (this.pattern) this.pattern.reset(); // MASON_PATTERN.md
    this._neck = 0;
    this.onSurface = false;
    this.distance = FAR;
    this.lethal = false;
    this.caughtPlayer = false;
    this.hitPlayer = false;
    this._resetStrikes();
    this.sighting = null;
    this.sightingDone = false;
    this.inPlay = false;
    this.victory = null;
    this.nearMiss = 0;
    this.listening = false;
    this.creeping = false;
    this.burstCommit = false;
    this.burstReason = '';
    this.grace = 0;
    this.mode = 'dormant';
    this.profile = MODES.dormant;
    this.sectionIndex = -1;
    this.sectionCfg = Object.assign({}, SECTION_DEFAULTS);
    this.az = this._rand() * TAU; // route: which wall (azimuth around the player) it comes down
    this._hugT = 0;
    this._hugX = 0;
    this._hugY = 0;
    this._hugZ = 0;
    this._hugOK = false;
    this._navLen = 0;
    this._navIdx = 0;
    this._navGoal = -1;
    this._navT = 0;
    this._hugPX = NaN;
    this._hugPY = NaN;
    this._hugPZ = NaN;
    this.stillTime = 0;
    this._listenedThisStill = false;
    this.stallTime = 0;
    this._stallX = NaN;
    this._stallY = 0;
    this._stallZ = 0;
    this.playerSpeed = 0;
    this._px = 0;
    this._py = 0;
    this._pz = 0;
    this._pvx = 0;
    this._pvy = 0;
    this._pvz = 0;
    this._pp = null; // the player of this frame
    this.navOn = false;
    this._t = 0;
    this.time = 0;
    this._stepCd = 0;
    this._hitch = 1;
    this._weave = this._rand() * TAU;
    this._stickEff = 1;
    this._ox = 0;
    this._oy = 0;
    this._oz = 0;
    this._freeT = 0; // watchdog: seconds of free (non-clinging) movement left
    this._lungeFails = 0;
    this._relTries = [40, 30, 24, 18, 12, 6, 0, -8, -16];
    this._dP = new Float64Array(3); // detour scratch
    this._dQ = new Float64Array(3);
    this._dMn = new Float64Array(3);
    this._dMx = new Float64Array(3);
    this._dG = new Float64Array(3);
    this._dtx = 0; // detour goal (around a blocking slab)
    this._dty = 0;
    this._dtz = 0;
    this._wdT = 0;
    this._wdD = FAR;
    this._stuck = 0;
    this._hitchLeft = 0;
    this._hitchTimer = 2 + this._rand() * 3;
    this.burstTimer = 5;
    this.listenCd = 0;
    this.routeTimer = 8 + this._rand() * 8;
    this.callTimer = 14 + this._rand() * 16;
    this._ambTimer = 10 + this._rand() * 10;
    this._ambSteps = 0;
    this._ambStepTimer = 0;
    this._ambCallTimer = 25 + this._rand() * 20;
    this._answerTimer = 0;
    this._farBelow = T.farBelowMin + this._rand() * (T.farBelowMax - T.farBelowMin);
    this._farAz = this._rand() * TAU;
    this._sightTrigger = null;
    this._sightAuto = -1;
    this._introT = 0; // > 0: the slow first approach of a hunt (T.introTime)
    this._glow = 0.1;
    this._unfurl = 0.6;
    this._jitter = 0;
    this._lunge = 0;
    this._rear = 0;
    this._rearIn = 0; // what of it the spine already has
    this.attack.phase = null;
    this.stats = { bursts: 0, attacks: 0, hits: 0, nearMisses: 0, retreats: 0, listens: 0, stallLunges: 0, relocations: 0, stares: 0, noises: 0, prowls: 0, hurts: 0, frights: 0, staggers: 0, heardShots: 0, leashWounds: 0, leashSkips: 0 };
    // MASON_BODY_SIGHT_LEASH.md: the leash wound's heal timer (> 0: it is out of play, healing; its own clock, not the fright's)
    this._woundT = 0;
    this._woundDur = 0;
    // SOLDIER_WEAPONS.md: hurt / frighten (the grenade, the revolver). Inert until one of them is called (the old behaviour bit for bit).
    this._frightT = 0; // > 0: frightened: it withdraws, then stays out of play (no hunt, no prowl) for this long
    this._frightDur = 0; // the length of the current fright (read-out)
    this._fleeing = false; // the flee climb is running (a section re-apply keeps it climbing instead of popping it out of view)
    this._frightN = 0; // frights in a row within FRIGHT.window s (the diminishing rule)
    this._frightLast = -1e9; // this._t of the last fright
    this._scripted = false; // setScripted: a scripted section (the S5 keystone, the S7 arena): a hit only staggers it
    this.wounds = 0;
    this.deep = 0; // 0 at the top .. 1 at the bottom of the descent: the deepest you have been
    this._applyScaling(SECTION_DEFAULTS);
    this._tHead = -1;
    this._tCount = 0;
    const lv = this.level;
    const ref = player || (lv && lv.spawn) || { x: 0, y: 0, z: 0 };
    this._placeFar(ref);
    if (player && lv && lv.sections && lv.sections.length) {
      const i = lv.sectionIndexAt(player.y);
      this.setSection(i, lv.sections[i], player);
    }
    this._updateAudio(player);
    this._writeBodyFlags();
  }

  /**
   * Applies a section's `creature` config. Lethal modes bring it into play from
   * above (spawnOffsetY, metres ABOVE the player whatever its sign) if it is
   * not already hunting; non-lethal modes keep it far away. Re-applying the
   * current section is harmless.
   */
  /** A section's creature config on this difficulty: its `by[difficulty]` overrides (mode, lethal, spawnOffsetY, speedMul ...) laid over the defaults. */
  _cfgOf(sec) {
    const c = Object.assign({}, SECTION_DEFAULTS, sec && sec.creature);
    const by = c.by && c.by[this.tuneKey];
    if (by) Object.assign(c, by);
    // the hunt gate: while the player is not hurt every hunting mode is the unseen, non-lethal dormant one (an objective's override,
    // laid below, is a scripted beat and is never gated)
    if (this._gate && !this._armed && LETHAL_MODES[c.mode]) {
      if (this._prowling) c.lethal = false; // MASON_SIGHT.md: a prowl pass: in play, harmless until it sees you
      else {
        c.mode = 'dormant';
        c.lethal = false;
      }
    }
    // LEVEL_FUN_PLAN P5: an objective's override (setOverride) for that section, laid over by[difficulty]
    if (this._override && sec && sec.index === this._overrideSec) Object.assign(c, this._override);
    // SOLDIER_WEAPONS.md: frightened, every hunting mode is the unseen dormant one until the fright is over (a scripted beat only staggers it);
    // MASON_BODY_SIGHT_LEASH.md: the same while a leash wound heals
    else if ((this._frightT > 0 || this._woundT > 0) && LETHAL_MODES[c.mode]) {
      c.mode = 'dormant';
      c.lethal = false;
    }
    return c;
  }

  /**
   * LEVEL_FUN_PLAN P5: lays `cfg` (e.g. { mode: 'escape' }) over section `index`'s creature config until the creature is
   * told about another section (setSection with another index clears it); null clears it now. Re-applied at once when the
   * creature is in that section (its mode, speeds and lethality follow; a hunt in play stays in play).
   */
  setOverride(cfg, index) {
    const o = cfg && typeof cfg === 'object' ? cfg : null;
    const idx = o ? index | 0 : -1;
    if (o && this._override && this._overrideSec === idx && this._override.mode === o.mode) return;
    if (!o && !this._override) return;
    const was = this._overrideSec;
    this._override = o ? Object.assign({}, o) : null;
    this._overrideSec = idx;
    const si = this.sectionIndex;
    const lv = this.level;
    if (si >= 0 && (si === idx || si === was) && lv && lv.sections && lv.sections[si]) {
      this.setSection(si, lv.sections[si], { x: this._px, y: this._py, z: this._pz, vx: 0, vy: 0, vz: 0, alive: true });
    }
  }

  /**
   * LEVEL_FUN_PLAN P5, the player's refuge this frame (game.js, from Objectives3D.refugeKind / refugeBlock): 1 = hidden in a
   * Masons' rest (no attack starts, the stall clock is frozen, it holds at its stalking distance and listens), 2 = the lure
   * (the S5 keystone niche: it attacks as ever, but no strike ever hits; the keystone takes it); `block` = the rest's
   * path-blocking box (the head is kept out of it like a solid, a lunge stops before it). 0 / null: none.
   */
  setRefuge(kind, block) {
    this.refuge = kind === 1 || kind === 2 ? kind : 0;
    this._refBlock = this.refuge && block && isFinite(block.minX) ? block : null;
  }

  /** MASON_SIGHT.md, per frame from game.js: sight on (?sight=off / setting), the lantern lit, the view blocked (not playing, a cutscene). */
  setSight(on, lit, blocked) {
    this.sense.setInput(on, lit, blocked);
  }

  /** MASON_SIGHT.md, the knocker: lure it to (x, y, z) for opts.duration s (strength scales its hearing reach). Returns whether it was accepted. */
  distract(x, y, z, opts) {
    return this.sense.distract(x, y, z, opts);
  }

  /** MASON_SIGHT.md read-outs: the sight state ({chasing, sees, near, nearDist, ...}) and the live decoy. */
  get sight() {
    return this.sense.sight;
  }

  get decoy() {
    return this.sense.decoy;
  }

  /** MASON_PATTERN.md: where the player looks (a unit vector), every frame; no argument: nobody knows (the bots). It only ever makes it scarier. */
  setGaze(x, y, z) {
    const G = this.pattern.gaze;
    G.on = num(x, NaN) === x && num(y, NaN) === y && num(z, NaN) === z;
    if (!G.on) return;
    G.x = x;
    G.y = y;
    G.z = z;
  }

  /** MASON_SIGHT.md: a prowl pass is in play (the hunt gate closed, it has not seen you yet). */
  get prowling() {
    return this._prowling && this.inPlay;
  }

  // ===========================================================================
  // SOLDIER_WEAPONS.md: hurt / frighten / hearShot / rayHit (the grenade and the revolver: sim/weapons3d.js; the Flare reuses them).
  // Inert until called: nothing here runs, draws a random number or changes a field on its own.
  // ===========================================================================

  /** game.js / the weapons glue, per frame: a scripted section (the S5 keystone, the S7 arena) where a hit only staggers it. */
  setScripted(on) {
    this._scripted = !!on;
  }

  /** A hit here only staggers it (a recoil), never sends it away: a scripted beat must keep its flow. */
  get scriptedNow() {
    return this._scripted || this._override != null || this.victory != null || this.mode === 'sighting' || this.mode === 'escape' || this.sighting != null || this.refuge === 2;
  }

  /** Frightened right now (s left, 0 none) and the length of that fright. */
  get frightened() {
    return this._frightT > 0 ? this._frightT : 0;
  }

  /** The withdraw a fright of `duration` s would get now (the diminishing rule; deterministic: the run clock). */
  frightFor(duration) {
    const base = num(duration, 0);
    if (!(base > 0)) return 0;
    const n = this._t - this._frightLast < FRIGHT.window ? this._frightN : 0;
    const mul = Math.max(FRIGHT.dimFloor, Math.pow(FRIGHT.decay, n));
    return Math.max(FRIGHT.minFright, base * mul);
  }

  /**
   * Frightened by a blast or a round from (fromX, fromZ): it screeches, recoils and WITHDRAWS (the hunt gate's climb away, up the masonry
   * and out of sight), then stays out of play (no hunt, no prowl) for the diminished `duration` (frightFor). A live chase and a decoy end;
   * a later hit extends it (the longer wins). In a scripted beat (scriptedNow) it only staggers: a short recoil, nothing else changes.
   * Returns the withdraw it got (s), 0 for a stagger, -1 refused (not the Mason, not active). Event 'creature:frighten'.
   */
  frighten(duration, source, fromX, fromZ) {
    if (this.v || !this.active) return -1;
    const src = typeof source === 'string' ? source : 'blast';
    const P = this._evFright || (this._evFright = { x: 0, y: 0, z: 0, source: '', withdraw: 0, stagger: false, count: 0, fromX: 0, fromZ: 0 });
    P.x = this.x;
    P.y = this.y;
    P.z = this.z;
    P.source = src;
    P.fromX = num(fromX, this.x);
    P.fromZ = num(fromZ, this.z);
    if (this.scriptedNow) {
      this.stats.staggers++;
      if (this.inPlay && !this.victory) this._stagger();
      P.withdraw = 0;
      P.stagger = true;
      P.count = this._frightN;
      this._emit('creature:frighten', P);
      return 0;
    }
    const dur = this.frightFor(duration);
    if (!(dur > 0)) return -1;
    this._frightN = this._t - this._frightLast < FRIGHT.window ? this._frightN + 1 : 1;
    this._frightLast = this._t;
    this.stats.frights++;
    if (dur > this._frightT) this._frightT = dur;
    this._frightDur = this._frightT;
    if (this.sense.decoy.live) this.sense.endDecoy('overridden');
    if (this.sense.sight.chasing) this.sense._drop(false);
    this._prowling = false;
    if (this.inPlay) {
      // the flee: the hunt gate's withdraw (RECOVERING steering, up and away), harmless, then out of play once far
      this._fleeing = true;
      this._withdraw = true;
      this._withdrawT = 0;
      this.lethal = false;
      this.attack.phase = null;
      this.listening = false;
      this.creeping = false;
      this.staring = false;
      this.burstCommit = false;
      if (this.state !== S.RECOVERING) this._setState(S.RECOVERING);
      this.stateTime = 0;
    }
    P.withdraw = this._frightT;
    P.stagger = false;
    P.count = this._frightN;
    this._emit('creature:frighten', P);
    return this._frightT;
  }

  /** A recoil: the strike or surge is broken off, it retreats a moment (RECOVERING) and comes on again. */
  _stagger() {
    this.attack.phase = null;
    this.burstCommit = false;
    this.creeping = false;
    this.listening = false;
    this.staring = false;
    this._setState(S.RECOVERING);
    this.stateDur = FRIGHT.stagger;
    this.stateTime = 0;
  }

  _frightEnd(player) {
    this._frightT = 0;
    this._fleeing = false;
    const P = this._prowlTune();
    if (this._gate && P) this._prowlT = P.first; // the next pass waits as after an entry
    this.sense._first = true; // its next notice is a warning again
    this._emit('creature:frighten:end', { x: this.x, y: this.y, z: this.z });
    const lv = this.level;
    const si = this.sectionIndex;
    if (!this.victory && player && lv && lv.sections && si >= 0 && lv.sections[si]) this.setSection(si, lv.sections[si], player);
  }

  /**
   * A wound (the weapons call frighten first, then this): stats.hurts, this.wounds, 'creature:hurt' {x,y,z,source,withdraw,amount}. It never
   * dies (a level fixture). Returns the wounds so far, -1 refused.
   */
  hurt(amount, source) {
    if (this.v || !this.active) return -1;
    const a = Math.max(0, num(amount, 1));
    this.stats.hurts++;
    this.wounds += a;
    this._emit('creature:hurt', { x: this.x, y: this.y, z: this.z, source: typeof source === 'string' ? source : 'blast', withdraw: this.frightened, amount: a, stagger: this.scriptedNow });
    return this.wounds;
  }

  /** MASON_BODY_SIGHT_LEASH.md: s left before a leash wound heals (0: none) and that wound's length. */
  get woundHeal() {
    return this._woundT > 0 ? this._woundT : 0;
  }

  /**
   * MASON_BODY_SIGHT_LEASH.md: the player escaped beyond the leash (the sense calls this; never in a scripted beat). It strains against
   * the stone and tears itself: 'creature:leash' {x,y,z,distance,heal} (the pained screech + the withdrawing rumble, a caption), a wound
   * through hurt(LEASH.amount, 'leash'), the recoil and the withdraw climb (harmless), then out of play for `heal` s on its OWN timer (not
   * the fright: the weapons' diminishing window is untouched). It lost your scent (the gate's hold is cleared). _woundEnd brings it back.
   */
  _leashWound(distance) {
    if (this.v || !this.active) return;
    const heal = this.sense.tune.heal;
    this.stats.leashWounds++;
    this._woundT = heal;
    this._woundDur = heal;
    this._holdT = 0;
    this._prowling = false;
    if (this.sense.decoy.live) this.sense.endDecoy('overridden');
    this._emit('creature:leash', { x: this.x, y: this.y, z: this.z, distance: num(distance, this.distance), heal });
    this.hurt(LEASH.amount, 'leash');
    if (this.inPlay) {
      // the recoil, then the hunt gate's withdraw climb (RECOVERING steering, up and away), harmless, out of play once far
      this._fleeing = true;
      this._withdraw = true;
      this._withdrawT = 0;
      this.lethal = false;
      this.attack.phase = null;
      this.listening = false;
      this.creeping = false;
      this.staring = false;
      this.burstCommit = false;
      if (this.state !== S.RECOVERING) this._setState(S.RECOVERING);
      this.stateTime = 0;
    }
  }

  /** The leash wound has healed: back to the section's behaviour (gate off: from above, hunting; gate on: a prowl pass at once). */
  _woundEnd(player) {
    this._woundT = 0;
    this._emit('creature:leash:end', { x: this.x, y: this.y, z: this.z });
    if (this._frightT > 0) return; // still frightened: the fright's end brings it back
    this._fleeing = false;
    if (this._gate && this._prowlTune()) this._prowlT = 0; // the next pass now, not after the long gap
    const lv = this.level;
    const si = this.sectionIndex;
    if (!this.victory && player && lv && lv.sections && si >= 0 && lv.sections[si]) this.setSection(si, lv.sections[si], player);
  }

  /**
   * A shot that did not hit it, fired from (x, y, z): LOUD. In play within FRIGHT.hearRange of the crown it wakes to the shooter (sound,
   * not sight): a live decoy ends, it stops listening / creeping, it counts the shooter as moving and pursues, annoyed (faster for a
   * moment) when its annoy cooldown allows. Out of play in a hunting section, the next prowl pass comes within FRIGHT.rouse s. Frightened:
   * nothing. Returns 'heard' | 'roused' | ''.
   */
  hearShot(x, y, z) {
    if (this.v || !this.active || this.victory || this._frightT > 0 || !isFinite(x) || !isFinite(y) || !isFinite(z)) return '';
    if (this.inPlay) {
      if (this._withdraw) return '';
      const d = len3(x - this.x, y - this.y, z - this.z);
      if (d > FRIGHT.hearRange) return '';
      this.stats.heardShots++;
      if (this.sense.decoy.live) this.sense.endDecoy('overridden');
      this._noiseT = T.noiseDur * 3;
      this.listening = false;
      this.creeping = false;
      if (this.state === S.OBSERVING || this.state === S.APPROACHING) this._setState(S.PURSUING);
      if (this._annoyCd <= 0) {
        this._annoyCd = T.annoy.cooldown;
        this._annoyT = 0;
        this.annoyCount++;
        this._emit('creature:annoyed', { x: this.x, y: this.y, z: this.z, distance: d, dur: T.annoy.dur, burstDur: T.annoy.burstDur, count: this.annoyCount, shot: true });
      }
      this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: d, intensity: 1, annoyed: true });
      return 'heard';
    }
    const lv = this.level;
    const sec = lv && lv.sections && this.sectionIndex >= 0 ? lv.sections[this.sectionIndex] : null;
    if (this._gate && !this._prowling && this._huntable(sec) && this._prowlT > FRIGHT.rouse) {
      this.stats.heardShots++;
      this._prowlT = FRIGHT.rouse;
      return 'roused';
    }
    return '';
  }

  /**
   * The ray (ox,oy,oz) + t (dx,dy,dz) (unit) against the body, t in 0..range: the distance to the nearest block it passes within reach of,
   * -1 none. Generous volumes (a hit volume, not the mesh): each spine block's annoy radius x `pad` (the crown and the front blocks x 1.6).
   * Masonry is not tested here (the caller compares with its own level ray). Only while it is in play and shown.
   */
  rayHit(ox, oy, oz, dx, dy, dz, range, pad = 1.15) {
    if (!this.active || !(this.inPlay || this.sighting) || this.body.visible === false) return -1;
    const sp = this.body.spine;
    const A = T.annoy;
    let best = -1;
    for (let i = 0; i < SEG; i++) {
      const cx = sp[i * 3] - ox;
      const cy = sp[i * 3 + 1] - oy;
      const cz = sp[i * 3 + 2] - oz;
      const t = cx * dx + cy * dy + cz * dz;
      if (t < 0 || t > range) continue;
      const ex = cx - dx * t;
      const ey = cy - dy * t;
      const ez = cz - dz * t;
      const r = (A.radius * this.body.scale[i] * this._scale + A.pad) * pad * (i < 3 ? 1.6 : 1);
      if (ex * ex + ey * ey + ez * ez <= r * r && (best < 0 || t < best)) {
        best = t;
        this.hitLink = i;
      }
    }
    return best;
  }

  // ===========================================================================
  // TETHERS.md: tied to something. Inert until a rope bites.
  // ===========================================================================

  /** In the middle of a blow or a leap (a moment): the rope takes hold when it is back on the stone. */
  _midBlow() {
    const sp = this.attack.sp;
    return this.state === S.ATTACK && (sp === 'strike' || sp === 'recoil' || sp === 'feint' || sp === 'leap');
  }

  /** On a rope right now. */
  get bound() {
    return this._bonds.length > 0;
  }

  /** A rope bites: `b` {x, y, z the other end, len, link the block, reel hauled, pull (out: m it is dragged)}; its owner keeps it up to date. False: no. */
  bindRope(b) {
    if (this.v || !this.active || !this.inPlay || this.victory || this.sighting) return false;
    if (this._bonds.indexOf(b) < 0) {
      b.bx = this.body.spine[b.link * 3];
      b.by = this.body.spine[b.link * 3 + 1];
      b.bz = this.body.spine[b.link * 3 + 2];
      b.out = 0;
      this._bonds.push(b);
    }
    if (this._bonds.length === 1) {
      const M = T.rope.moods;
      this.ropeMood = this.deep < M[0] ? 0 : this.deep < M[1] ? 1 : 2;
      this._fleeNode = -1;
      if (this.ropeMood === 0 && this._pp) this._fleeNode = this.pattern.awayNode(this._pp);
      this._emit('creature:bound', { x: this.x, y: this.y, z: this.z, link: b.link, mood: this.ropeMood });
    }
    return true;
  }

  /** That rope is off: 'tear' it tore it, anything else: it was let go. */
  freeRope(b, why) {
    const i = this._bonds.indexOf(b);
    if (i < 0) return;
    this._bonds.splice(i, 1);
    if (b.out > 0.01) this._slack.push({ x: b.x, y: b.y, z: b.z, bx: 0, by: 0, bz: 0, link: b.link, out: b.out, pull: 0 });
    if (this._bonds.length) return;
    this._bondNode = -1;
    this._navT = 0;
    const tore = why === 'tear';
    const mood = this.ropeMood;
    if (tore && mood > 0) this.furyT = T.rope.furyT;
    this.ropeBeat = '';
    this._emit('creature:loose', { x: this.x, y: this.y, z: this.z, tore, mood, distance: this.distance });
    if (!this.inPlay || this.victory || this._withdraw || this.state !== S.OBSERVING) return;
    const alive = this._pp && this._pp.alive !== false;
    if (tore && alive) {
      if (!this.lethal) this.sense.spring(this.distance); // it knows very well who did that
      this._atkCd = Math.min(this._atkCd, mood === 2 ? 0.1 : 0.6);
      this.stamina = Math.max(this.stamina, 0.8);
      // near the top it has had enough of you for now: gone, up into the dark (and back when you do not look). Far down it comes straight out of the rope.
      if (mood === 0 && this.pattern.bolt(this._pp)) return;
      if (mood === 2 && this.lethal && this.distance < T.burstMax) {
        this._startBurst(true, 'dash');
        return;
      }
    }
    this._setState(this.distance < T.pursueRange ? S.PURSUING : S.APPROACHING);
  }

  /** LOOSE_OBJECTS.md: it has something in its hands: it stays where it holds on, and looks at you. */
  _holdStill(dt) {
    if (this.state !== S.OBSERVING) {
      this.attack.phase = null;
      this.attack.sp = '';
      this.burstCommit = false;
      this.creeping = false;
      this.listening = false;
      this.pattern.cancel();
      this._setState(S.OBSERVING);
      this._navT = 0;
    }
    this.staring = false;
    this.stateDur = this.stateTime + 0.6;
    this._moveToward(this.x, this.y, this.z, 0, 7, dt, 1);
    this._surfaceStep(dt, 1);
  }

  /** Hauled into the stone at (x, y, z): a wound, and it hangs there a moment. */
  slam(x, y, z) {
    this.stunT = T.rope.stun;
    this._emit('creature:slam', { x, y, z });
    this.hurt(1, 'slam');
  }

  /**
   * Tied: it wants to get at you, as far as the rope lets it, in heaves. Hauled, it is dragged over the stone toward the hook. It never strikes. It does
   * not leave the masonry for this: what the rope pulls off the wall is a bend of its body (_bondSpine).
   */
  _updateBound(dt, player) {
    const R = T.rope;
    this.distance = len3(player.x - this.x, player.y - this.y, player.z - this.z);
    if (this.state !== S.OBSERVING) {
      this.attack.phase = null;
      this.attack.sp = '';
      this.burstCommit = false;
      this.creeping = false;
      this.listening = false;
      this.pattern.cancel();
      if (this.sense.decoy.live) this.sense.endDecoy('overridden');
      this._setState(S.OBSERVING);
      this._navT = 0;
    }
    this.staring = false;
    this.stateDur = this.stateTime + 1;
    let held = false;
    let haul = null;
    for (const b of this._bonds) {
      const dx = b.x - b.bx;
      const dy = b.y - b.by;
      const dz = b.z - b.bz;
      const d = len3(dx, dy, dz);
      const over = d - b.len;
      b.pull = over > 0 ? over : 0;
      if (b.reel && d > 1.2) haul = b;
      if (over > -0.2) {
        // would going on bring that block nearer the hook? Then the rope lets it.
        const sp = this.body.spine;
        const k = b.link * 3;
        const ux = b.link > 0 ? sp[k - 3] - sp[k] : this._ntx - this.x;
        const uy = b.link > 0 ? sp[k - 2] - sp[k + 1] : this._nty - this.y;
        const uz = b.link > 0 ? sp[k - 1] - sp[k + 2] : this._ntz - this.z;
        if (ux * dx + uy * dy + uz * dz <= 0) held = true;
      }
    }
    const nav = this._navMesh();
    this._ropeBeat();
    let node = -1;
    if (haul && nav) node = nav.nearest(haul.x, haul.y, haul.z, 6);
    else if (this.ropeBeat === 'panic') node = this._fleeNode;
    if (node !== this._bondNode) {
      this._bondNode = node;
      this._navT = 0;
    }
    const on = this._navUpdate(dt, player);
    const heave = 0.5 + 0.5 * Math.sin(this._t * 5.1 + this.seed);
    let speed = 0;
    if (haul) speed = R.reel * (0.55 + 0.45 * heave);
    else if (!held && this.stunT <= 0 && this.ropeBeat !== 'still' && this.ropeBeat !== 'bite' && (node >= 0 || this.distance > 4)) speed = this.k.pursue * 0.85 * (0.3 + 0.7 * heave);
    const s = on && speed > 0 ? 1 : 0;
    let tx = s ? this._ntx : this.x;
    let ty = s ? this._nty : this.y;
    let tz = s ? this._ntz : this.z;
    if (haul && node >= 0 && len3(nav.px[node] - this.x, nav.py[node] - this.y, nav.pz[node] - this.z) < 1) speed = 0;
    if (s && speed > 0) {
      // (no soft arrival at every point of the way)
      const el = len3(tx - this.x, ty - this.y, tz - this.z);
      const want = speed / 2.5;
      if (el > 1e-3 && el < want) {
        tx = this.x + ((tx - this.x) / el) * want;
        ty = this.y + ((ty - this.y) / el) * want;
        tz = this.z + ((tz - this.z) / el) * want;
      }
    }
    this._moveToward(tx, ty, tz, s ? speed : 0, 9, dt, 1);
    this._surfaceStep(dt, 1);
  }

  /**
   * What it does about the rope, by how deep you are (owner: "react to the tether more differently the deeper"):
   *   near the top   panic   it has never been tied: it bolts from you, whips and wails to the end of the line. Loose again, it runs
   *   in the middle  heave   it fights: out at you with all it has, snatched back, out again. Loose again, it is angry
   *   far down       still   it stops dead, turns its face to you and only looks, longer than you can bear
   *                  bite    then it turns to the rope, and gnaws
   *                  rage    then it goes through it. Loose again, it is already on its way
   */
  _ropeBeat() {
    let u = 1;
    for (const b of this._bonds) u = Math.min(u, b.u || 0);
    const beat = this.ropeMood === 0 ? 'panic' : this.ropeMood === 1 ? 'heave' : u < 0.42 ? 'still' : u < 0.72 ? 'bite' : 'rage';
    if (beat === this.ropeBeat) return;
    this.ropeBeat = beat;
    this._emit('creature:rope', { beat, mood: this.ropeMood, x: this.x, y: this.y, z: this.z, distance: this.distance });
  }

  /** The last block a rope moves: from there back the body lies as it lay. */
  _bondEnd() {
    let k = T.rope.front;
    for (const b of this._bonds) if (b.link + 4 > k) k = b.link + 4;
    for (const b of this._slack) if (b.link + 4 > k) k = b.link + 4;
    return Math.min(k, SEG - 1);
  }

  /** What the ropes do to the body as it lies: the tied block is dragged toward the hook and its neighbours come with it; the front whips about. */
  _bondSpine(dt) {
    const R = T.rope;
    const sp = this.body.spine;
    const up = this.body.up;
    const tied = this._bonds.length > 0 && !this._midBlow();
    this._bondW += ((tied ? (this.stunT > 0 ? 0.12 : 1) : 0) - this._bondW) * (1 - Math.exp(-dt * (tied ? 7 : 3.5)));
    const P = this._rope;
    const Q = ROPE_BEATS[this.ropeBeat] || ROPE_BEATS.heave;
    const qk = 1 - Math.exp(-dt * 5);
    P.thrash += (Q.thrash - P.thrash) * qk;
    P.reach += (Q.reach - P.reach) * qk;
    P.curl += (Q.curl - P.curl) * qk;
    P.shake += (Q.shake - P.shake) * qk;
    P.ph += dt * Q.pace;
    P.beat += dt * Q.beat;
    if (P.beat >= 1) {
      P.beat -= 1;
      if (tied && Q.beat > 0 && Q.reach > 0) this._emit('creature:heave', { x: this.x, y: this.y, z: this.z, hx: this._bonds[0].x, hy: this._bonds[0].y, hz: this._bonds[0].z, mood: this.ropeMood });
    }
    this._bondBase(this._bonds);
    this._bondBase(this._slack);
    // the whip: side to side, off the stone, running down the front
    const w = this._bondW;
    if (w > 0.002) {
      const t = P.ph;
      const F = R.front;
      const sx = up[1] * this.hz - up[2] * this.hy;
      const sy = up[2] * this.hx - up[0] * this.hz;
      const sz = up[0] * this.hy - up[1] * this.hx;
      // it stretches out at you, and the rope snatches it back: slow out, fast home
      const rd = Math.max(1, this.distance);
      const beat = P.beat;
      const go = beat < 0.7 ? Math.pow(beat / 0.7, 1.6) : Math.pow(1 - (beat - 0.7) / 0.3, 3);
      const tiedHead = this._bonds.length > 0 && this._bonds[0].link < 3 ? 0.35 : 1;
      const rr = (go * P.reach * tiedHead * U.clamp((rd - 3) / 4, 0, 1)) / rd;
      const px = this._px - this.x;
      const py = this._py - this.y;
      const pz = this._pz - this.z;
      for (let i = 0; i < F; i++) {
        const f = 1 - i / F;
        const e = f * f * w * P.thrash;
        const side = e * (Math.sin(t * 9.3 - i * 0.75 + this.seed) * 0.8 + Math.sin(t * 15.7 - i * 1.1) * 0.35);
        const off = e * (0.75 + 0.6 * Math.sin(t * 6.1 - i * 0.5));
        const g = f * f * w * rr;
        sp[i * 3] += sx * side + up[i * 3] * off + px * g;
        sp[i * 3 + 1] += sy * side + up[i * 3 + 1] * off + py * g;
        sp[i * 3 + 2] += sz * side + up[i * 3 + 2] * off + pz * g;
      }
    }
    // the front bends round to the rope and shakes it like a dog
    if (P.curl > 0.02 && this._bonds.length) {
      const b = this._bonds[0];
      const dx = b.x - this.x;
      const dy = b.y - this.y;
      const dz = b.z - this.z;
      const d = len3(dx, dy, dz) || 1;
      const F = R.front;
      const sh = Math.sin(this._t * 23) * P.shake;
      const amt = Math.min(P.curl, d * 0.5) * w;
      for (let i = 0; i < F; i++) {
        const f = 1 - i / F;
        const g = (f * f * (3 - 2 * f) * amt) / d;
        sp[i * 3] += dx * g + up[i * 3 + 2] * sh * f * w;
        sp[i * 3 + 1] += dy * g + up[i * 3 + 1] * sh * f * w * 0.4;
        sp[i * 3 + 2] += dz * g - up[i * 3] * sh * f * w;
      }
    }
    this._bondPull(this._bonds, tied, dt);
    if (this._slack.length) {
      this._bondPull(this._slack, false, dt);
      for (let i = this._slack.length - 1; i >= 0; i--) if (this._slack[i].out < 0.01) this._slack.splice(i, 1);
    }
  }

  _bondBase(list) {
    const sp = this.body.spine;
    for (const b of list) {
      const k = b.link * 3;
      b.bx = sp[k];
      b.by = sp[k + 1];
      b.bz = sp[k + 2];
    }
  }

  _bondPull(list, tied, dt) {
    const R = T.rope;
    const sp = this.body.spine;
    for (const b of list) {
      const dx = b.x - b.bx;
      const dy = b.y - b.by;
      const dz = b.z - b.bz;
      const d = len3(dx, dy, dz) || 1;
      const jerk = tied && this.stunT <= 0 ? 0.25 * Math.sin(this._t * 21 + this.seed) * Math.sin(this._t * 3.3) : 0;
      const want = Math.min(R.pull, b.pull > 0 ? b.pull + 0.5 + jerk : 0, Math.max(0, d - 0.6));
      b.out += (want - b.out) * (1 - Math.exp(-dt * (tied ? 14 : 11)));
      if (b.out < 1e-3) continue;
      const lo = Math.max(0, b.link - R.pullW);
      const hi = Math.min(SEG - 1, b.link + R.pullW);
      for (let i = lo; i <= hi; i++) {
        const u = 1 - Math.abs(i - b.link) / (R.pullW + 1);
        const f = (u * u * (3 - 2 * u) * b.out) / d;
        sp[i * 3] += dx * f;
        sp[i * 3 + 1] += dy * f;
        sp[i * 3 + 2] += dz * f;
      }
    }
  }

  /** The nearest body point to (x, y, z) into `out` {x,y,z,d} (the blast's measure). Returns out. */
  nearestPoint(x, y, z, out) {
    const sp = this.body.spine;
    let bd = Infinity;
    for (let i = 0; i < SEG; i++) {
      const ex = sp[i * 3] - x;
      const ey = sp[i * 3 + 1] - y;
      const ez = sp[i * 3 + 2] - z;
      const q = ex * ex + ey * ey + ez * ez;
      if (q < bd) {
        bd = q;
        out.x = sp[i * 3];
        out.y = sp[i * 3 + 1];
        out.z = sp[i * 3 + 2];
      }
    }
    out.d = Math.sqrt(bd);
    return out;
  }

  setSection(index, section, player) {
    const lv = this.level;
    if (this._override && index !== this._overrideSec) {
      this._override = null; // a section change forgets an objective's override
      this._overrideSec = -1;
    }
    const sec = section || (lv && lv.sections && lv.sections[index]) || null;
    const c = this._cfgOf(sec);
    const mode = MODES[c.mode] ? c.mode : 'dormant';
    const prevIndex = this.sectionIndex;
    if (index !== this.sectionIndex) {
      this._hunger = 0;
      if (this.pattern) this.pattern.reset();
    }
    this.sectionIndex = index;
    if (!this.active) {
      this.mode = mode;
      return;
    }
    if (this.victory) return;
    const lethalMode = LETHAL_MODES[mode] === true;
    // Climbing back above the hunt does not shake it off: keep hunting.
    if (!lethalMode && this.inPlay && index < prevIndex) return;

    this.mode = mode;
    this.profile = MODES[mode];
    this.sectionCfg = c;
    this._applyScaling(c);
    if (lethalMode) {
      this.lethal = c.lethal === true;
      if (!this.inPlay) {
        this._enterPlay(player, this._spawnAbove(c.spawnOffsetY), T.graceSection, c.spawnBelow === true);
        this._introT = T.introTime; // respawns / warps clear it (onRespawn)
      }
    } else {
      this.lethal = false;
      if (this.inPlay && this._fleeing) {
        this._withdraw = true; // SOLDIER_WEAPONS.md: frightened mid-climb: it keeps climbing away (never a pop out of view)
        return;
      }
      if (this.inPlay) this._leavePlay();
      this._sightTrigger = null;
      this._sightAuto = -1;
      if (mode === 'sighting' && !this.sightingDone) {
        const trig = sec && Array.isArray(sec.triggers) ? sec.triggers.find((t) => t && t.name === 'sighting') : null;
        this._sightTrigger = trig || null;
        if (!trig) this._sightAuto = 1.5;
        this._setState(S.DISTANT);
      } else {
        this._setState(mode === 'sighting' ? S.DISTANT : S.DORMANT);
      }
      if (player && !this.sighting) this._placeFar(player);
    }
  }

  /** Respawn: reposition 40–55 m above the player, ≥3.5 s grace, APPROACHING. */
  onRespawn(player) {
    if (!this.active || !player) return;
    this.caughtPlayer = false;
    if (this._gate) {
      // a respawn restores full health: the scent is gone (a scripted override still hunts)
      this._holdT = 0;
      this._hurt = false;
      this._withdraw = false;
      this._armed = this._override != null;
      this._prowling = false;
      this._prowlT = this._prowlFirst(); // the first pass after a respawn waits (MASON_SIGHT.md)
    }
    this.attack.phase = null;
    this._resetStrikes(true);
    this.nearMiss = 0;
    this.stillTime = 0;
    this.stallTime = 0;
    this._stallX = NaN;
    this.listening = false;
    this._introT = 0;
    this._annoyT = -1;
    this._annoyCd = 0;
    this.pattern.reset(); // MASON_PATTERN.md: ... and starts its pattern again
    this.sense.reset(); // MASON_SIGHT.md: a respawn forgets the chase and the decoy
    this._frightT = 0; // SOLDIER_WEAPONS.md: ... and a fright (the diminishing memory stays)
    this._woundT = 0; // MASON_BODY_SIGHT_LEASH.md: ... and a healing leash wound (the stats stay)
    this._fleeing = false;
    if (this.victory) return;
    const lv = this.level;
    const i = lv.sectionIndexAt(player.y);
    const sec = lv.sections[i];
    const cfg = this._cfgOf(sec);
    const mode = MODES[cfg.mode] ? cfg.mode : 'dormant';
    const hunger = this._hunger; // a respawn keeps what it learned in this section
    const hungerSec = this.sectionIndex;
    this.sectionIndex = -1;
    if (LETHAL_MODES[mode]) {
      this.inPlay = true;
      this.setSection(i, sec, player);
      this._hunger = hungerSec === i ? hunger : 0;
      // death memory: each death in this section (since the last checkpoint) starts the next retry a step closer
      if (!this.v) {
        this._deathN = i === this._deathSec ? Math.min(T.deathMax, this._deathN + 1) : 1;
        this._deathSec = i;
      }
      const step = this.v ? 0 : T.deathStep * this._deathN;
      this._enterPlay(player, Math.max(T.spawnAboveMin, 40 + this._rand() * 15 - step), T.graceRespawn);
      this.stamina = 0.9;
    } else {
      this.inPlay = false;
      this.setSection(i, sec, player);
    }
  }

  /**
   * Victory: charge the chamber gate from outside, slam it (cannot kill), then
   * retreat. The slam face is the side of the gate facing away from the goal.
   * @param {{minX,minY,minZ,maxX,maxY,maxZ}} [gate]
   */
  onVictory(gate) {
    if (!this.active) return;
    const lv = this.level;
    const g = gate || (lv && lv.gate) || null;
    const goal = lv && lv.goal ? lv.goal : null;
    let gx = this.x;
    let gy = this.y - 15;
    let gz = this.z;
    let ox = 0; // outward normal of the struck face (points away from the chamber)
    let oy = 1;
    let oz = 0;
    if (g && isFinite(g.minX)) {
      const cx = (g.minX + g.maxX) / 2;
      const cy = (g.minY + g.maxY) / 2;
      const cz = (g.minZ + g.maxZ) / 2;
      const qx = goal ? (goal.minX + goal.maxX) / 2 : this._px;
      const qy = goal ? (goal.minY + goal.maxY) / 2 : this._py;
      const qz = goal ? (goal.minZ + goal.maxZ) / 2 : this._pz;
      // The gate's thinnest axis is its normal.
      const ex = g.maxX - g.minX;
      const ey = g.maxY - g.minY;
      const ez = g.maxZ - g.minZ;
      ox = 0;
      oy = 0;
      oz = 0;
      if (ey <= ex && ey <= ez) oy = cy - qy >= 0 ? 1 : -1;
      else if (ex <= ez) ox = cx - qx >= 0 ? 1 : -1;
      else oz = cz - qz >= 0 ? 1 : -1;
      gx = cx + ox * ex * 0.5;
      gy = cy + oy * ey * 0.5;
      gz = cz + oz * ez * 0.5;
    }
    this.lethal = false;
    this.caughtPlayer = false;
    this.grace = 1e9;
    this.listening = false;
    this.creeping = false;
    this.attack.phase = null;
    this.victory = { phase: 'charge', t: 0, hits: 0, gx, gy, gz, ox, oy, oz };
    if (!this.inPlay || len3(this.x - gx, this.y - gy, this.z - gz) > 56) {
      // Bring it in from just out of sight so the slam lands while the player is still there.
      this.inPlay = true;
      this.x = gx + ox * 13;
      this.y = gy + oy * 13 + 30;
      this.z = gz + oz * 13;
      this._clampToBounds();
      this.vx = 0;
      this.vy = -10;
      this.vz = 0;
      this._findSurface(this.x, this.y, this.z, T.surfaceSearch * 2, this._surf);
      this._layBody(0, -1, 0);
    }
    this.stateDur = 1.6;
    this.burstCommit = false;
    this.burstReason = 'gate';
    this._setState(S.BURST);
    this.stats.bursts++;
    this._emit('creature:burst', { x: this.x, y: this.y, z: this.z, distance: this.distance });
  }

  // ===========================================================================
  // Update
  // ===========================================================================

  /**
   * Advances behaviour, crawl, body, limbs and crown. Call once per frame while playing.
   * @param {number} dt      frame delta (s), capped internally at 0.1
   * @param {Player3D} player
   * @param {number} [time]  run time (s), kept for reference
   */
  update(dt, player, time) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    this._bodyDt = dt;
    this._t += dt;
    if (this._annoyCd > 0) this._annoyCd -= dt;
    if (this._stareCd > 0) this._stareCd -= dt;
    if (this._noiseT > 0) this._noiseT -= dt;
    if (this._annoyT >= 0) {
      this._annoyT += dt;
      if (this._annoyT >= T.annoy.dur) this._annoyT = -1;
    }
    if (typeof time === 'number' && isFinite(time)) this.time = time;
    this.nearMiss = Math.max(0, this.nearMiss - dt * 1.1);
    if (!this.active) {
      this._quiet();
      this._writeBodyFlags();
      return;
    }
    if (!player) {
      this._updateAudio(null);
      return;
    }
    this._pp = player;
    this._px = player.x;
    this._py = player.y;
    this._pz = player.z;
    this._pvx = player.vx || 0;
    this._pvy = player.vy || 0;
    this._pvz = player.vz || 0;
    const alive = player.alive !== false;
    const pv = len3(this._pvx, this._pvy, this._pvz);
    this.playerSpeed = pv;
    if (alive && pv < T.stillSpeed) this.stillTime += dt;
    else {
      this.stillTime = 0;
      this._listenedThisStill = false;
    }
    this._updateStall(dt, player, alive);

    // Self-configure if the game has not told us about the section yet.
    const lv = this.level;
    if (!this.victory && lv && lv.sections && lv.sections.length) {
      const si = lv.sectionIndexAt(player.y);
      if (si !== this.sectionIndex) this.setSection(si, lv.sections[si], player);
    }
    if (this._frightT > 0) {
      this._frightT -= dt; // SOLDIER_WEAPONS.md: the fright runs out: back to the section's behaviour (it arrives from above as a hunt would)
      if (this._frightT <= 0) this._frightEnd(player);
    }
    if (this._woundT > 0) {
      this._woundT -= dt; // MASON_BODY_SIGHT_LEASH.md: the leash wound heals: it comes back to hunt
      if (this._woundT <= 0) this._woundEnd(player);
    }
    if (!this.victory) this.sense.update(dt, player); // MASON_SIGHT.md: sight first (a chase keeps the gate's scent hold full)
    if (!this.v && lv && lv.spawn && lv.goal) {
      const d = U.clamp((lv.spawn.y - player.y) / Math.max(20, lv.spawn.y - lv.goal.maxY), 0, 1);
      if (d > this.deep) this.deep = d;
    }
    if (!this.v) this.pattern.update(dt, player); // MASON_PATTERN.md: the gaze, the clocks
    if (this._gate && !this.victory) this._updateGate(dt, player);

    this.stateTime += dt;
    this._stepCd -= dt;

    if (this.victory) this._updateVictory(dt, player);
    else if (this.inPlay) {
      if (this._bonds.length && !this._midBlow()) this._updateBound(dt, player);
      else this._updateHunt(dt, player);
    }
    else if (this.mode === 'sighting') this._updateSighting(dt, player);
    else this._updateDormant(dt, player);

    if (!this.v) this._phaseTick(player);
    this.speed = len3(this.vx, this.vy, this.vz);
    this.pace = Math.max(this._midBlow() ? 0 : Math.min(this.speed, 20), this.pace - dt * 9);
    if (this.furyT > 0) this.furyT -= dt;
    if (this.stunT > 0) this.stunT -= dt;
    if (this.inPlay || this.sighting) {
      this.distance = len3(player.x - this.x, player.y - this.y, player.z - this.z);
      this._updateHeading(dt);
      if (this._neck > 0 && this.state === S.ATTACK) this._neckSpine(); // MASON_PATTERN.md: only the neck is out, the body holds on
      else {
        this._neck = 0;
        this._updateTrail();
        this._updateSpine();
      }
      this._updateLimbs(dt, player);
      this._updateCrown(dt);
    }
    this._updateAudio(player);
    this._writeBodyFlags();
  }

  // ---- stall tracking ---------------------------------------------------------------

  /** Time the player has stayed inside a small radius (hanging, swaying, looking around). */
  _updateStall(dt, player, alive) {
    if (!alive) {
      this.stallTime = 0;
      this._stallX = NaN;
      return;
    }
    // Hidden in a Masons' rest (LEVEL_FUN_PLAN P5): the clock is frozen (neither runs nor resets): hiding does not refresh it.
    if (this.refuge === 1) return;
    const dx = player.x - this._stallX;
    const dy = player.y - this._stallY;
    const dz = player.z - this._stallZ;
    if (!(dx * dx + dy * dy + dz * dz < T.stallRadius * T.stallRadius)) {
      this._stallX = player.x;
      this._stallY = player.y;
      this._stallZ = player.z;
      this.stallTime = 0;
    } else {
      this.stallTime += dt;
    }
  }

  // ---- hunting (stalk / hunt / frenzy / escape) -------------------------------------

  _updateHunt(dt, player) {
    const K = this.k;
    const alive = player.alive !== false;
    const dist = len3(player.x - this.x, player.y - this.y, player.z - this.z);
    const below = this.y - player.y; // > 0: the player is below it
    this.distance = dist;
    this.grace = Math.max(0, this.grace - dt);
    if (this._atkCd > 0) this._atkCd -= dt; // MASON_STRIKES.md: the cadence clock
    if (this._dashCd > 0) this._dashCd -= dt;
    this.listenCd -= dt;
    this.burstTimer -= dt;
    this.routeTimer -= dt;
    this.callTimer -= dt;
    if (this._introT > 0) this._introT -= dt;
    this._tickHitch(dt);
    if (this._withdraw) {
      this._withdrawStep(dt, player, dist, below);
      return;
    }

    // Hard rubber band: never let it fall hopelessly far behind (it is out of sight there).
    if (below > K.maxGap) {
      this._shift(0, K.maxGap - below, 0);
      this._snapToNav(T.nav.snapRange);
    } else if (-below > K.maxGap) {
      this._shift(0, -below - K.maxGap, 0);
      this._snapToNav(T.nav.snapRange);
    }
    // MASON_SIGHT.md: a live knocker decoy runs the frame (listen turn, crawl to it, inspect); `chase` = it has seen you
    if (this.sense.decoyStep(dt)) return;
    if (this.throwing) {
      this._holdStill(dt);
      return;
    }
    const chase = this.sense.sight.chasing;

    // A surface-bound hunter reaches you only from the masonry, so its telegraphed lunge may begin `nav.stretch` m farther out than a free-flying
    // one's (the wind-up still closes part of the gap; the strike's own reach is unchanged).
    // (the Mason does not swim out to you any more: its coil begins where its blow reaches you, MASON_PATTERN.md)
    let engage = this.cfg.killRadius * T.engageMul + (T.nav.enabled && this._nav ? T.nav.stretch : 0);
    if (!this.v && T.nav.enabled && this._nav) engage = Math.min(engage, this._reach() + 0.4);
    // LEVEL_FUN_PLAN P5: in a Masons' rest no attack starts (the lure niche keeps them on: the keystone takes the blow)
    const hidden = this.refuge === 1;
    const canAttack = this.lethal && alive && this.grace <= 0 && !hidden;
    const still = alive && this.stillTime > T.stillDebounce;
    const moving = alive && (this.playerSpeed > T.moveSpeed || this._noiseT > 0);
    const stalled = canAttack && this.stallTime >= K.stallCommit;
    // MASON_STRIKES.md: engaged = it chases you or you are in its reach (a lethal hunt, not in a rest): the cadence drives the attacks,
    // the stamina does not drain and a missed strike goes straight back to the pursuit (no withdraw wave in between)
    this._engaged = !this.v && this.lethal && alive && !hidden && (chase || dist <= engage + STRIKE_COMMON.engagePad);
    const st = this.state;
    if (st !== S.APPROACHING) this.creeping = false;

    if (!alive && (st === S.APPROACHING || st === S.PURSUING || st === S.BURST)) {
      this._enterObserve(2.5, false); // hangs over the fallen, fronds searching
    } else {
      switch (st) {
        case S.APPROACHING:
        case S.PURSUING:
          if (hidden && alive) {
            // It cannot follow you into the rest: it holds at its stalking distance and listens at the opening (pits lit).
            this.creeping = false;
            if (dist <= this._menace() + 3) {
              this._enterObserve(K.listenDur, true);
              break;
            }
          }
          if (chase) this.creeping = false; // it has seen you: no creeping in on a sound
          if (this.creeping) {
            // Closing on a silent player after listening.
            if (moving) {
              this.creeping = false;
              this._heard(dist);
            } else if (canAttack && dist < engage) this._startAttack('creep');
            else if (stalled && this.stamina > 0.15) this._stallLunge();
            break;
          }
          if (st === S.PURSUING) this._drain(K.drain * dt);
          if (canAttack && dist >= engage && this._atkCd <= 0 && (chase || moving) && this._atPerch() && this._startLeap(player)) break; // out of its reach, and no nearer stone: across
          if (this._dashOk(dist, chase, canAttack, engage)) this._startBurst(true, 'dash'); // MASON_STRIKES.md: seen / near: it surges in
          else if (canAttack && dist < engage && (!still || chase)) this._startAttack(chase && still ? 'sight' : 'contact');
          else if (stalled && this.stamina > 0.15 && dist < T.burstMax) this._stallLunge();
          else if (this.stamina <= 0) this._setState(S.RECOVERING);
          else if (!chase && this._shouldListen(dist, alive)) this._enterObserve(K.listenDur, true);
          else if (!chase && still && this.stillTime >= K.listenDelay + K.listenDur && dist <= this._menace() + 3) {
            // Already listened recently: go straight to creeping in.
            this.creeping = true;
            if (st !== S.APPROACHING) this._setState(S.APPROACHING);
          } else if (this.burstTimer <= 0 && (!still || chase) && this.stamina > 0.3) this._tryBurst(dist);
          else {
            if (st === S.APPROACHING && (chase || dist < T.pursueRange)) {
              if (chase || !this._tryStare(dist)) this._setState(S.PURSUING);
            } else if (st === S.PURSUING && dist > T.loseRange && !chase) this._setState(S.APPROACHING);
            if (this.routeTimer <= 0) this._maybeChangeRoute(player, below);
            if (this.callTimer <= 0) this._ambientCall(dist);
          }
          break;
        case S.BURST: {
          if (this.pattern.mode) {
            // MASON_PATTERN.md: round you, out of the dark, or running on after a leap: the blow comes from the perch, not on the way
            if (hidden || this.sense.decoy.live || !canAttack || this.pattern.arrived(player)) {
              const go = canAttack && this.pattern.mode !== 'scurry';
              this.pattern.cancel();
              if (!(go && dist < engage && this._startAttack('flank'))) this._setState(dist < T.pursueRange ? S.PURSUING : S.APPROACHING);
            }
            break;
          }
          this._drain(T.drainBurst * dt);
          let end = this.stateTime >= this.stateDur;
          if (this.burstCommit) {
            if (canAttack && dist < engage) {
              this._startAttack('lunge');
              break;
            }
            if (!canAttack && dist < engage * 1.6) end = true;
          } else if (dist <= this._menace() * 0.9) end = true; // pressure surge stops short
          // A committed surge runs along the masonry, which is longer than the straight line it used to take through the air: it
          // keeps going (up to nav.burstExtend x its time, while it has the stamina) until it is in range to strike.
          if (end && this.burstCommit && canAttack && this._nav && T.nav.enabled && this.burstReason !== 'dash' && this.stateTime < this.stateDur * T.nav.burstExtend && this.stamina > 0.08) end = false;
          // MASON_STRIKES.md: a dash is capped and a rest, a decoy or a lost hunt calls it off (it holds at its stand-off point)
          if (this.burstReason === 'dash' && (hidden || this.sense.decoy.live || !canAttack)) end = true;
          if (end) {
            if (this.burstCommit) this._lungeFails++; // never got in reach (see _watchdog)
            if (this.stamina <= 0) this._setState(S.RECOVERING);
            else this._setState(dist < T.pursueRange ? S.PURSUING : S.APPROACHING);
          }
          break;
        }
        case S.OBSERVING:
          this._regen(T.regenObserve * dt);
          if (chase && !this.staring && !hidden) {
            this.listening = false;
            this._setState(S.PURSUING); // MASON_SIGHT.md: it sees you: no more waiting
          } else if (this.listening && moving && this.stateTime > 0.25) {
            this.listening = false;
            this._heard(dist); // it heard you move
          } else if (stalled && !this.listening && this.stamina > 0.15 && dist < T.burstMax) {
            this._stallLunge();
          } else if (this.stateTime >= this.stateDur) {
            if (!alive) this.stateDur += 1;
            else if (hidden && this.listening) {
              // in a rest it keeps listening at the opening instead of creeping in
              this._enterObserve(K.listenDur, true);
            } else if (this.listening && still) {
              // Silence held: it creeps in, slow and certain.
              this.listening = false;
              this.creeping = true;
              this._setState(S.APPROACHING);
            } else if (this.staring) {
              // The stare is over: it comes for you in a surge.
              this.staring = false;
              this.stats.stares++;
              if (this.stamina > 0.3 && dist < T.burstMax) this._startBurst(false, 'stare');
              else this._setState(dist < T.pursueRange ? S.PURSUING : S.APPROACHING);
            } else {
              this.listening = false;
              this._setState(dist < T.pursueRange ? S.PURSUING : S.APPROACHING);
            }
          }
          break;
        case S.ATTACK:
          this._updateAttack(dt, player);
          return; // the attack drives its own movement
        case S.RECOVERING:
          this._regen(K.regen * dt);
          if (this.pattern.mode && this.pattern.hideStep(player, dist)) break; // MASON_PATTERN.md: gone, waiting, or on its way back
          if (this.stateTime >= this.stateDur && this.stamina >= T.recoverTo) {
            const dur = (T.observeMin + this._rand() * (T.observeMax - T.observeMin)) * this.profile.observe;
            this._enterObserve(dur, false);
          }
          break;
        default:
          this._setState(S.APPROACHING);
      }
    }
    if (this.state === S.ATTACK) return; // the wind-up starts moving next frame
    this._watchdog(dt, player, dist);
    this._steerHunt(dt, player, dist, below);
  }

  /**
   * Stuck guard for arbitrary level geometry: if it wants to close in but has
   * made no progress for a while, it lets go of the masonry for a moment; if it
   * is still stuck (wrong side of a wall, a dead-end recess) it relocates —
   * always out of sight — onto the shaft wall above the player.
   */
  _watchdog(dt, player, dist) {
    if (this._freeT > 0) this._freeT -= dt;
    const st = this.state;
    const approaching = (st === S.APPROACHING || st === S.PURSUING || st === S.BURST) && !this.creeping;
    if (this._lungeFails >= 2) {
      // Committed lunges keep falling short (something solid in the way).
      this._lungeFails = 0;
      if (dist > 28 || this._losBlocked(player)) {
        this.stats.relocations = (this.stats.relocations || 0) + 1;
        this._relocate(player);
      } else this._freeT = 2.5;
      return;
    }
    this._wdT += dt;
    if (this._wdT < 1.5) return;
    const gained = this._wdD - dist;
    this._wdT = 0;
    this._wdD = dist;
    // Close but with masonry between (above a floor you are under) counts as far.
    const blocked = approaching && this._losBlocked(player);
    const wants = approaching && (dist > this._menace() + 6 || blocked);
    if (!wants || gained > 1) {
      this._stuck = Math.max(0, this._stuck - 1.5);
      return;
    }
    this._stuck += 1.5;
    if (this._stuck <= 1.5 && len3(this.x - this._hugX, this.y - this._hugY, this.z - this._hugZ) < 5) {
      // Parked on its route wall with you out of reach (an open hall): take the
      // structure nearest to you instead.
      this.az = this._nearestWallAz(player.x, player.y, player.z);
      this._hugT = 0;
      return;
    }
    if (this._stuck >= 3 && this._stuck < 7.5) this._freeT = 2.5;
    else if (this._stuck >= 7.5 && (dist > 28 || blocked)) {
      this._stuck = 0;
      this.stats.relocations = (this.stats.relocations || 0) + 1;
      this._relocate(player);
    }
  }

  /**
   * Solid masonry between the head and the player (level.segmentBlocked, active solids). The S5 keystone (kind 'breach',
   * LEVEL_FUN_PLAN P5) does not count: it senses you through it, the attack starts and the stone takes the blow (_strike).
   */
  _losBlocked(player) {
    const lv = this.level;
    if (!lv || typeof lv.segmentBlocked !== 'function') return false;
    const px = player ? player.x : this._px;
    const py = player ? player.y : this._py;
    const pz = player ? player.z : this._pz;
    return lv.segmentBlocked(this.x, this.y, this.z, px, py, pz, 1.5, 'breach');
  }


  /**
   * Out-of-sight reposition onto the wall nearest the player, ~40 m above
   * (keeps state and stamina). Tries lower heights when that spot is buried
   * in masonry (a different shaft above, a roof slab).
   */
  _relocate(player) {
    // Prefer a clear spot on a wall high above you from which you are in
    // reach (nothing solid between); otherwise any clear spot.
    const tries = this._relTries;
    tries[0] = (38 + this._rand() * 10) * this._belowSign;
    let found = false;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let fallback = false;
    const az0 = this._nearestWallAz(player.x, player.y + tries[0], player.z);
    for (let k = 0; k < tries.length && !found; k++) {
      const y = player.y + (k === 0 ? tries[0] : tries[k] * this._belowSign);
      for (let j = 0; j < 8 && !found; j++) {
        const az = az0 + (j === 0 ? 0 : (j % 2 ? 1 : -1) * Math.ceil(j / 2) * (Math.PI / 4));
        if (!this._rayWall(player.x, y, player.z, az, 80)) continue;
        const h = this._hit;
        this.x = player.x + Math.cos(az) * (h.t - this._hug);
        this.z = player.z + Math.sin(az) * (h.t - this._hug);
        this.y = y;
        this._clampToBounds();
        if (!this._clearAt(this.x, this.y, this.z)) continue;
        if (!fallback) {
          fallback = true;
          fx = this.x;
          fy = this.y;
          fz = this.z;
        }
        if (!this._losBlocked(player)) {
          found = true;
          this.az = az;
        }
      }
    }
    if (!found) {
      if (fallback) {
        this.x = fx;
        this.y = fy;
        this.z = fz;
      } else {
        this.x = player.x;
        this.y = player.y + tries[0];
        this.z = player.z;
        this._clampToBounds();
      }
    }
    this._snapToNav(T.nav.snapRange);
    this.vx = 0;
    this.vy = -4;
    this.vz = 0;
    if (this._findSurface(this.x, this.y, this.z, T.surfaceSearch * 2, this._surf) < Infinity) {
      this.nx = this._surf.nx;
      this.ny = this._surf.ny;
      this.nz = this._surf.nz;
    }
    this._hugT = 0;
    this._wdD = FAR;
    this._layBody(0, -1, 0);
  }


  /** Effective stalking distance: it presses closer the longer the player stalls. */
  _menace() {
    const K = this.k;
    const bold = U.smoothstep(T.stallStart, K.stallCommit, this.stallTime);
    return K.menace * (1 - 0.5 * bold);
  }

  /** Speed multiplier of the annoyed state: burstMul for the first burstDur s, then mul until dur, else 1. */
  get annoyMul() {
    const t = this._annoyT;
    const A = T.annoy;
    if (t < 0 || t >= A.dur) return 1;
    return t < A.burstDur ? A.burstMul : A.mul;
  }

  /** Provoked and still angry (the view / audio can read it). */
  get annoyed() {
    return this._annoyT >= 0;
  }

  /** The rope or the wall made a noise (bus rope:jolt / rope:slip / player:wallhit): while it listens it counts as you moving. */
  _onNoise(kind, v) {
    if (this.v || !this.active || !this.inPlay || this.victory || !isFinite(v)) return;
    const D = DIFF_TUNE[this.tuneKey] || DIFF_TUNE.normal;
    const lim = kind === 'jolt' ? D.noiseJolt : kind === 'slip' ? D.noiseSlip : D.noiseWall;
    if (v < lim) return;
    this._noiseT = T.noiseDur;
    this.stats.noises++;
  }

  /**
   * A grapple was fired (bus 'rope:shot': the aim ray, normalised, and the hook's range). When the ray passes through the body it
   * is annoyed: faster for a few seconds, a surge at the start, and it comes for the player. At most once per `cooldown` seconds.
   */
  _onShot(p) {
    if (this.v || !this.active || !this.inPlay || this.victory || this._annoyCd > 0 || !p) return;
    const A = T.annoy;
    const sp = this.body.spine;
    const range = Math.max(1, num(p.range, 30));
    const ox = num(p.ox, NaN);
    const oy = num(p.oy, NaN);
    const oz = num(p.oz, NaN);
    const dx = num(p.dx, 0);
    const dy = num(p.dy, 0);
    const dz = num(p.dz, 0);
    if (!isFinite(ox + oy + oz) || !(len3(dx, dy, dz) > 0.5)) return;
    let bestT = -1;
    for (let i = 0; i < SEG; i++) {
      const cx = sp[i * 3] - ox;
      const cy = sp[i * 3 + 1] - oy;
      const cz = sp[i * 3 + 2] - oz;
      const t = U.clamp(cx * dx + cy * dy + cz * dz, 0, range);
      const ex = cx - dx * t;
      const ey = cy - dy * t;
      const ez = cz - dz * t;
      const r = A.radius * this.body.scale[i] * this._scale + A.pad;
      if (ex * ex + ey * ey + ez * ez <= r * r && (bestT < 0 || t < bestT)) bestT = t;
    }
    if (bestT < 0) return;
    const lv = this.level;
    // the first thing on the line must be the creature, not a wall in front of it
    if (lv && typeof lv.segmentBlocked === 'function' && bestT > 1.5) {
      const t = bestT - 1.0;
      if (lv.segmentBlocked(ox, oy, oz, ox + dx * t, oy + dy * t, oz + dz * t, 0.05)) return;
    }
    this._annoyCd = A.cooldown;
    this._annoyT = 0;
    this.annoyCount++;
    this.listening = false;
    this.creeping = false;
    if (this.state === S.OBSERVING || this.state === S.APPROACHING) this._setState(S.PURSUING);
    const dist = len3(this._px - this.x, this._py - this.y, this._pz - this.z);
    this._emit('creature:annoyed', { x: this.x, y: this.y, z: this.z, distance: dist, dur: A.dur, burstDur: A.burstDur, count: this.annoyCount });
    this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: dist, intensity: 1, annoyed: true });
    // LEVEL_FUN_PLAN P5, the lure: shot from the keystone niche it comes for you at once (a committed lunge at the stone)
    if (this.refuge === 2 && this.lethal && this.state !== S.ATTACK && this.stamina > 0.2 && dist < T.burstMax) this._startBurst(true, 'annoyed');
  }

  /**
   * First sight of you inside pursuit range: sometimes it stops dead and stares (a low call, the crown locked on you), then surges.
   * Mason only, lethal hunts only, rarely (cooldown), never when you are close. Returns true when it started to stare.
   */
  _tryStare(dist) {
    const S_ = T.stare;
    if (this.v || !this.lethal || this._stareCd > 0 || dist < S_.min || dist > S_.max || this.stamina < 0.5) return false;
    this._stareCd = S_.cooldown;
    if (this._rand() >= S_.chance) return false;
    this.listening = false;
    this.creeping = false;
    this._enterObserve(S_.durMin + this._rand() * (S_.durMax - S_.durMin), false);
    this.staring = true;
    this._emit('creature:stare', { x: this.x, y: this.y, z: this.z, distance: dist });
    this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: dist, intensity: 0.8, stare: true });
    return true;
  }

  /** It heard the player move: lunge if it has the strength, else give chase. */
  _heard(dist) {
    if (this.stamina > 0.3 && dist < T.burstMax && this._rand() < this.k.heardCommit) this._startBurst(true, 'heard');
    else this._setState(S.PURSUING);
  }

  /** The player has stalled too long: it commits. */
  _stallLunge() {
    this.stats.stallLunges++;
    this.listening = false;
    this._startBurst(true, 'stall');
  }

  /** Burst timer fired: a lunge when it is already close, a pressure surge when far. */
  _tryBurst(dist) {
    const K = this.k;
    const m = this._menace();
    if (dist <= m * 1.35) {
      if (this._rand() < K.commit) this._startBurst(true, 'commit');
      else this.burstTimer = 2 + this._rand() * 3; // hesitates; tries again soon
    } else if (dist >= m + 8 && dist < T.burstMax) {
      this._startBurst(false, 'surge');
    } else {
      this.burstTimer = 1.5;
    }
  }

  _shouldListen(dist, alive) {
    const K = this.k;
    return (
      alive &&
      this.stillTime >= K.listenDelay &&
      !this._listenedThisStill &&
      this.listenCd <= 0 &&
      dist <= this._menace() + 3 &&
      dist > this.cfg.killRadius * T.engageMul
    );
  }

  _steerHunt(dt, player, dist, below) {
    const K = this.k;
    this._scanHugIfNeeded(dt, player);
    const navOn = this._navUpdate(dt, player);
    this.navOn = navOn;
    const pat = this.pattern;
    let gaveGround = false;
    const swing = 1 - U.smoothstep(T.swingNear, T.swingFar, dist);
    let tx = U.lerp(this._hugX, player.x, swing);
    let ty = U.lerp(this._hugY, player.y, swing);
    let tz = U.lerp(this._hugZ, player.z, swing);
    let stick = 1 - swing;
    let speed = 0;
    let rate = T.steerRate;
    const noise = this._noise();
    const still = player.alive !== false && this.stillTime > T.stillDebounce;
    const intro = this._introT > 0;
    const cuStart = this.profile.catchUpStart || T.catchUpStart;
    const catchUp = !intro && below > cuStart ? Math.min(T.catchUpMax, (below - cuStart) * T.catchUpGain) : 0;
    switch (this.state) {
      case S.APPROACHING:
      case S.PURSUING: {
        if (this.creeping) {
          // Slow, deliberate, steady: the predator closing on silence.
          speed = this.k.creep * (0.85 + 0.25 * (noise - 0.66));
          tx = player.x;
          ty = player.y;
          tz = player.z;
          stick = Math.min(stick, 0.6);
          rate = 2.5;
          break;
        }
        const base = this.state === S.PURSUING ? K.pursue : K.approach;
        // MASON_SIGHT.md: a chase runs at pursue x pursueMul and does not hold at the menace distance; a decoy run (_decoyGo) neither
        const chase = this.sense.sight.chasing;
        const go = chase || this._decoyGo;
        speed = (chase ? K.pursue * this.sense.tune.pursueMul : base * (this.v ? 1 : pat.stalkMul)) * noise * this._hitch * (intro ? T.introSpeed : 1) + catchUp;
        // Stalking distance: it presses to `menace`, not into you, unless it
        // commits to a lunge or has listened to your silence.
        const m = this._menace();
        if (dist < m + 6 && !go) {
          if (still) {
            // Hovers at the edge of the light while deciding whether you are there.
            speed = Math.min(speed, T.speed.observe * (0.5 + 0.5 * noise) + Math.max(0, dist - m) * 0.8);
          } else {
            // Follow your AWAY component (swinging around it does not pull it in),
            // easing back out to `menace` when it is inside it.
            const dl = Math.max(dist, 0.01);
            const away = (this._pvx * (player.x - this.x) + this._pvy * (player.y - this.y) + this._pvz * (player.z - this.z)) / dl;
            const f = U.lerp(K.holdBack, 1.05, U.clamp((dist - m) / 6, 0, 1));
            speed = Math.min(speed, Math.max(0, Math.max(0, away) * f + (dist - m) * 0.8));
            if (dist < m * 0.75) {
              // You came at it: it gives ground (still stalking, not committed).
              tx = this.x - ((player.x - this.x) / dl) * 5;
              ty = this.y - ((player.y - this.y) / dl) * 5;
              tz = this.z - ((player.z - this.z) / dl) * 5;
              speed = Math.min(K.pursue, (m * 0.75 - dist) * 2 + 1.6);
              stick = 1;
              gaveGround = true;
            }
          }
        }
        if (!this.v && pat.frozen) {
          speed = 0; // you are looking at it
          rate = 14;
        }
        if (!this.lethal && !this._decoyGo) {
          // Non-lethal hunting (data-driven): it looms but holds off.
          const hold = Math.max(m, this.cfg.killRadius * T.engageMul * 1.6);
          speed *= U.clamp((dist - hold * 0.75) / (hold * 0.25), 0, 1);
        }
        break;
      }
      case S.BURST: {
        speed = K.burst * (0.85 + 0.25 * noise) + catchUp;
        // Heard you / lost patience: the crown snaps toward you first (a beat to react).
        if (this._snapping() && this.stateTime < K.snap) speed = 0.4;
        rate = T.burstSteerRate;
        const s = Math.max(swing, this.burstCommit ? 0.85 : 0.55);
        tx = U.lerp(this._hugX, player.x, s);
        ty = U.lerp(this._hugY, player.y, s);
        tz = U.lerp(this._hugZ, player.z, s);
        stick = 1 - s;
        break;
      }
      case S.OBSERVING: {
        // Hesitates: holds on the wall, sways, drifts a little toward the sound (not past its stalking distance while you
        // hide in a rest: LEVEL_FUN_PLAN P5).
        speed = this.refuge === 1 && dist < this._menace() ? 0 : T.speed.observe * (0.5 + noise * 0.5);
        const sw = Math.sin(this._t * 0.7 + this.seed) * 1.6;
        tx = this.x + U.clamp(player.x - this.x, -2.4, 2.4) + this._tanX() * sw;
        ty = this.y + U.clamp(player.y - this.y, -2.4, 2.4);
        tz = this.z + U.clamp(player.z - this.z, -2.4, 2.4) + this._tanZ() * sw;
        stick = Math.max(stick, 0.7);
        rate = 2;
        break;
      }
      case S.RECOVERING: {
        // Withdraws upward along the masonry, slowing as it goes (escape: it
        // only pauses, holding no higher than 12 m over you).
        if (!this.v && pat.mode) {
          // MASON_PATTERN.md: up into the dark (fast), then not a movement
          speed = pat.mode === 'hide' ? K.burst * 0.8 : pat.mode === 'climb' ? K.pursue * 1.5 : 0;
          rate = speed > 0 ? 5 : 10;
          stick = 1;
          tx = this.x;
          ty = this.y;
          tz = this.z;
          break;
        }
        const k = 1 - U.smoothstep(0, Math.max(this.stateDur, 0.5) * 1.2, this.stateTime);
        speed = (T.speed.recover * k + 0.9) * Math.max(0.6, this.speedScale);
        tx = U.lerp(this.x, this._hugX, 0.3);
        ty = this.profile.holdOnRecover ? Math.min(this.y, player.y + 12) : this.y + 17;
        tz = U.lerp(this.z, this._hugZ, 0.3);
        stick = 1;
        rate = 2.2;
        if (!this.onSurface) {
          // Left hanging in the void after a lunge: haul back to the wall first.
          tx = this._hugX;
          ty = this._hugY + 8;
          tz = this._hugZ;
          speed = Math.max(speed, T.speed.recover);
        }
        break;
      }
      default:
        speed = 0;
    }
    if (navOn && !gaveGround && (this.state !== S.RECOVERING || (!this.v && (pat.mode === 'hide' || pat.mode === 'climb'))) && this.state !== S.OBSERVING) {
      // Navigation: the way to you runs over the masonry, to the surface point nearest you (the lunge does the rest), not through the air.
      tx = this._ntx;
      ty = this._nty;
      tz = this._ntz;
      stick = 1;
    }
    if ((this.state === S.BURST && this.burstReason === 'dash') || (!this.v && (pat.mode && !pat.hiding || pat.mode === 'hide' || pat.mode === 'climb'))) {
      // MASON_STRIKES.md DASH: the same way, at full surge speed (the soft arrival at each near waypoint would hold it to a crawl)
      const ex = tx - this.x;
      const ey = ty - this.y;
      const ez = tz - this.z;
      const el = len3(ex, ey, ez);
      const want = speed / 2.5;
      if (el > 1e-3 && el < want) {
        tx = this.x + (ex / el) * want;
        ty = this.y + (ey / el) * want;
        tz = this.z + (ez / el) * want;
      }
    }
    if (!navOn && !this.v && this.lethal && !this.creeping) {
      // It aims where you will be: a swing across the shaft does not shake it off.
      const w = this.state === S.BURST ? Math.max(swing, this.burstCommit ? 0.85 : 0.55) : this.state === S.PURSUING || this.state === S.APPROACHING ? swing : 0;
      if (w > 0.05) {
        const lead = U.clamp(dist / Math.max(8, this.speed + 6), 0, 1) * T.lead;
        let lx = this._pvx * lead;
        let ly = this._pvy * lead;
        let lz = this._pvz * lead;
        const ll = len3(lx, ly, lz);
        if (ll > T.leadMax) {
          const f = T.leadMax / ll;
          lx *= f;
          ly *= f;
          lz *= f;
        }
        tx += lx * w;
        ty += ly * w;
        tz += lz * w;
      }
    }
    if (!navOn && speed > 0.5 && this._detour(tx, ty, tz)) {
      tx = this._dtx;
      ty = this._dty;
      tz = this._dtz;
      stick = Math.max(stick, 0.8);
    }
    this._weaveStep(dt, stick);
    this._moveToward(tx, ty, tz, speed, rate, dt, stick);
    this._surfaceStep(dt, stick);
  }

  /** The level's surface navigation mesh (built on first use, cached per level data), or null: none, or navigation switched off. */
  _navMesh() {
    if (!this._navTried) {
      this._navTried = true;
      this._nav = this.level && T.nav.enabled ? surfaceNavFor(this.level, { structural: isStructural, hug: T.hug, clear: T.minClear, cell: 3, corridor: T.nav.corridor }) : null;
    }
    return T.nav.enabled ? this._nav : null;
  }

  /**
   * A teleport (entry from above or below, the rubber band, the stuck guard's relocation) must land ON the masonry, not in the air or
   * in a block: when the head is not within hug + slack of a crawlable surface it moves, with its whole body, to the nearest
   * navigation node within `range` m. Returns whether it moved.
   */
  _snapToNav(range) {
    const nav = this._navMesh();
    if (!nav) return false;
    if (this._findSurface(this.x, this.y, this.z, this._hug + T.nav.slack, this._surf2) < Infinity && this._clearAt(this.x, this.y, this.z)) return false;
    const j = nav.nearest(this.x, this.y, this.z, range);
    if (j < 0) return false;
    this._shift(nav.px[j] - this.x, nav.py[j] - this.y, nav.pz[j] - this.z);
    this.navStats.snaps++;
    this._navLen = 0;
    return true;
  }

  /**
   * Surface navigation (sim/creatureNav.js). Keeps a path over the level's crawlable faces from the head's node to the node nearest
   * the player (re-planned every `nav.replan` s, kept while the goal holds), advances along it and leaves the point to aim at in
   * _ntx/_nty/_ntz (the farthest path node it can reach in a straight head-wide corridor, `nav.ahead` m on). Returns false when there
   * is no mesh, no node round the head or the player, or no path (the old free steering then applies for that frame).
   */
  _navUpdate(dt, player) {
    const N = T.nav;
    if (!N.enabled) return false;
    const nav = this._navMesh();
    if (!nav) return false;
    this._navT -= dt;
    if (this._navT <= 0 || this._navLen === 0 || this._navIdx >= this._navLen) {
      this._navT = N.replan;
      const start = nav.nearest(this.x, this.y, this.z, N.startRange);
      if (start < 0) {
        this._navLen = 0;
        this.navStats.noPath++;
        return false;
      }
      let gx = player.x;
      let gy = player.y;
      let gz = player.z;
      if (!this.v && this.lethal) {
        // the Mason aims where you are going: your velocity for a moment, capped
        let lx = this._pvx * N.lead;
        let ly = this._pvy * N.lead;
        let lz = this._pvz * N.lead;
        const ll = len3(lx, ly, lz);
        if (ll > T.leadMax) {
          const f = T.leadMax / ll;
          lx *= f;
          ly *= f;
          lz *= f;
        }
        gx += lx;
        gy += ly;
        gz += lz;
      }
      const region = nav.region[start];
      const own = this._bondNode >= 0 ? this._bondNode : !this.v && this.pattern.mode ? this.pattern.node : -1; // MASON_PATTERN.md: it has its own way to go
      let goal = own >= 0 && nav.region[own] === region ? own : nav.goalNear(gx, gy, gz, N.goalRange, region, this.level);
      if (goal < 0) {
        this._navLen = 0;
        this.navStats.noPath++;
        return false;
      }
      const old = this._navGoal;
      if (own < 0 && old >= 0 && old !== goal && nav.region[old] === region) {
        // hold the old goal unless the new one is clearly nearer you (no flip-flopping between two cells)
        const dOld = len3(nav.px[old] - gx, nav.py[old] - gy, nav.pz[old] - gz);
        const dNew = len3(nav.px[goal] - gx, nav.py[goal] - gy, nav.pz[goal] - gz);
        if (dOld - dNew < N.goalKeep) goal = old;
      }
      const n = nav.findPath(start, goal, this._navPath);
      this.navStats.replans++;
      if (n === 0) {
        this._navLen = 0;
        this._navGoal = -1;
        this.navStats.noPath++;
        return false;
      }
      if (this._navLen === 0) this._navFresh = true;
      this._navLen = n;
      this._navIdx = 0;
      this._navGoal = goal;
    }
    const path = this._navPath;
    const len = this._navLen;
    // nodes already reached are behind us
    while (this._navIdx < len - 1) {
      const j = path[this._navIdx];
      if (len3(nav.px[j] - this.x, nav.py[j] - this.y, nav.pz[j] - this.z) >= N.arrive) break;
      this._navIdx++;
    }
    const k = nav.waypoint(path, len, this._navIdx, this.x, this.y, this.z, N.ahead, this.level);
    const j = path[k];
    if (this._navFresh) {
      // first point of a new path (or after a teleport): start on it
      this._ntx = nav.px[j];
      this._nty = nav.py[j];
      this._ntz = nav.pz[j];
      this._navFresh = false;
    } else {
      // the aim point glides to the next waypoint: the head's facing never snaps round a corner of the path
      const f = Math.min(1, N.aimRate * dt);
      this._ntx += (nav.px[j] - this._ntx) * f;
      this._nty += (nav.py[j] - this._nty) * f;
      this._ntz += (nav.pz[j] - this._ntz) * f;
    }
    return true;
  }

  /**
   * The leash: the head never hovers more than `nav.slack` m (the strike: `strikeSlack` beyond its reach) beyond its hug height off a
   * crawlable surface. `d` = the distance to the nearest one (Infinity: none within the search radius, then the nearest navigation
   * node is the way back). A straying head is hauled back at `nav.leashRate` m/s with its outward speed removed.
   */
  _leash(dt, d) {
    const nav = this._nav;
    if (!nav || !T.nav.enabled) return;
    const a = this.attack;
    const striking = this.state === S.ATTACK && a.phase !== null;
    const slack = striking && this.v ? this.cfg.killRadius * T.strikeMul + 1.6 + T.nav.stretch + T.nav.strikeSlack : T.nav.slack;
    const lim = this._hug + slack;
    let hx;
    let hy;
    let hz;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    if (d === Infinity) {
      const j = nav.nearest(this.x, this.y, this.z, 90);
      if (j < 0) return;
      hx = nav.px[j];
      hy = nav.py[j];
      hz = nav.pz[j];
      nx = nav.nx[j];
      ny = nav.ny[j];
      nz = nav.nz[j];
    } else if (d > lim) {
      const sf = this._surf;
      hx = sf.x + sf.nx * this._hug;
      hy = sf.y + sf.ny * this._hug;
      hz = sf.z + sf.nz * this._hug;
      nx = sf.nx;
      ny = sf.ny;
      nz = sf.nz;
    } else return;
    const dx = hx - this.x;
    const dy = hy - this.y;
    const dz = hz - this.z;
    const dl = len3(dx, dy, dz);
    if (dl < 1e-4) return;
    // eased: a head just past its slack is nudged, a far one is hauled (capped), so the trail the body follows has no kinks
    const excess = d === Infinity ? dl : d - lim;
    const step = Math.min(dl, Math.max(excess, 0) * Math.min(1, T.nav.leashEase * dt), T.nav.leashRate * dt);
    this.x += (dx / dl) * step;
    this.y += (dy / dl) * step;
    this.z += (dz / dl) * step;
    const vn = this.vx * nx + this.vy * ny + this.vz * nz;
    if (vn > 0) {
      this.vx -= nx * vn;
      this.vy -= ny * vn;
      this.vz -= nz * vn;
    }
    this.navStats.leashes++;
  }

  /**
   * Masonry between the head and where it wants to go (a gallery floor, a
   * buttress, a stair step): instead of pressing into it, crawl to its nearest
   * FREE rim and over. Writes the detour goal to _dtx/_dty/_dtz; false when the
   * way is clear (or boxed in — the stuck guard takes over).
   */
  _detour(tx, ty, tz) {
    if (!this._detourOnce(tx, ty, tz)) return false;
    // The way to that rim may itself be blocked (a stair step in the corner):
    // one more pass, toward the rim.
    const gx = this._dtx;
    const gy = this._dty;
    const gz = this._dtz;
    if (!this._detourOnce(gx, gy, gz)) {
      this._dtx = gx;
      this._dty = gy;
      this._dtz = gz;
    }
    return true;
  }

  _detourOnce(tx, ty, tz) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return false;
    let dx = tx - this.x;
    let dy = ty - this.y;
    let dz = tz - this.z;
    const dl = len3(dx, dy, dz);
    if (dl < 1) return false;
    const L = Math.min(dl, 14);
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const ex = this.x + dx * L;
    const ey = this.y + dy * L;
    const ez = this.z + dz * L;
    const list = lv.querySolids(Math.min(this.x, ex), Math.min(this.y, ey), Math.min(this.z, ez), Math.max(this.x, ex), Math.max(this.y, ey), Math.max(this.z, ez), this._solids);
    let best = null;
    let tBest = 2;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.active === false) continue;
      const t = segmentBox(this.x, this.y, this.z, ex, ey, ez, b);
      if (t > 1e-4 && t < tBest) {
        tBest = t;
        best = b;
      }
    }
    if (!best) return false;
    // Entry face: the box face the path meets first.
    const px = this.x + dx * L * tBest;
    const py = this.y + dy * L * tBest;
    const pz = this.z + dz * L * tBest;
    const fx = Math.min(Math.abs(px - best.minX), Math.abs(px - best.maxX));
    const fy = Math.min(Math.abs(py - best.minY), Math.abs(py - best.maxY));
    const fz = Math.min(Math.abs(pz - best.minZ), Math.abs(pz - best.maxZ));
    const axis = fx <= fy && fx <= fz ? 0 : fy <= fz ? 1 : 2;
    const P = this._dP;
    const Q = this._dQ;
    const mn = this._dMn;
    const mx = this._dMx;
    P[0] = this.x;
    P[1] = this.y;
    P[2] = this.z;
    Q[0] = tx;
    Q[1] = ty;
    Q[2] = tz;
    mn[0] = best.minX;
    mn[1] = best.minY;
    mn[2] = best.minZ;
    mx[0] = best.maxX;
    mx[1] = best.maxY;
    mx[2] = best.maxZ;
    // In-plane axes (a, c) of that face. Candidate rims: the four edges, at the
    // point nearest the head and the point nearest the target. A rim only
    // counts when there is room beyond it on BOTH sides of the slab (a floor
    // jammed against a wall has no way round on that side): the free rim with
    // the shortest path head → rim → target wins.
    const a = axis === 0 ? 1 : 0;
    const c = axis === 2 ? 1 : 2;
    const m = this._hug + 1.5;
    const headSide = P[axis] >= (mn[axis] + mx[axis]) * 0.5 ? mx[axis] + this._hug : mn[axis] - this._hug;
    const farSide = Q[axis] < mn[axis] ? mn[axis] - this._hug : Q[axis] > mx[axis] ? mx[axis] + this._hug : headSide;
    const G = this._dG;
    let bestCost = Infinity;
    let ba = 0;
    let bc = 0;
    for (let e = 0; e < 4; e++) {
      for (let s = 0; s < 2; s++) {
        const R = s === 0 ? P : Q;
        let ga;
        let gc;
        if (e < 2) {
          ga = e === 0 ? mn[a] - m : mx[a] + m;
          gc = U.clamp(R[c], mn[c], mx[c]);
        } else {
          ga = U.clamp(R[a], mn[a], mx[a]);
          gc = e === 2 ? mn[c] - m : mx[c] + m;
        }
        G[a] = ga;
        G[c] = gc;
        G[axis] = headSide;
        const d1 = len3(G[0] - P[0], G[1] - P[1], G[2] - P[2]);
        const d2 = len3(Q[0] - G[0], Q[1] - G[1], Q[2] - G[2]);
        // A rim whose way on to the target runs straight back through the same
        // slab (over the top of a landing when you are underneath it) only
        // looks short: last resort.
        const cost = d1 + d2 + (segmentBox(G[0], G[1], G[2], Q[0], Q[1], Q[2], best) >= 0 ? 1000 : 0);
        if (cost >= bestCost) continue;
        if (!this._clearAt(G[0], G[1], G[2])) continue;
        // …and only a rim it can reach from here: not one on the far side of a wall.
        if (typeof lv.segmentBlocked === 'function' && lv.segmentBlocked(P[0], P[1], P[2], G[0], G[1], G[2], 0)) continue;
        G[axis] = farSide;
        if (!this._clearAt(G[0], G[1], G[2])) continue;
        bestCost = cost;
        ba = ga;
        bc = gc;
      }
    }
    if (bestCost === Infinity) return false; // boxed in: the stuck guard takes over
    G[a] = ba;
    G[c] = bc;
    G[axis] = headSide;
    // Reached the rim on this side: go round it to the far side.
    if (len3(G[0] - P[0], G[1] - P[1], G[2] - P[2]) < 2.5) G[axis] = farSide;
    this._dtx = G[0];
    this._dty = G[1];
    this._dtz = G[2];
    return true;
  }

  /**
   * Crawling bodies do not travel in straight lines: a slow sideways weave
   * along the wall (perpendicular to the motion, in the wall's tangent plane)
   * gives the trail — and so the 20-block body — a sinuous S.
   */
  _weaveStep(dt, stick) {
    const sp = this.speed;
    if (!(sp > 0.3) || stick < 0.4 || !this.onSurface) return;
    this._weave += (sp * dt * TAU) / T.weaveLength;
    // side = n × v̂ (in the tangent plane, across the motion)
    const vx = this.vx / sp;
    const vy = this.vy / sp;
    const vz = this.vz / sp;
    let sx = this.ny * vz - this.nz * vy;
    let sy = this.nz * vx - this.nx * vz;
    let sz = this.nx * vy - this.ny * vx;
    const sl = len3(sx, sy, sz);
    if (sl < 1e-3) return;
    const a = Math.cos(this._weave) * T.weave * sp * stick * (1 - Math.exp(-6 * dt));
    sx /= sl;
    sy /= sl;
    sz /= sl;
    this.vx += sx * a;
    this.vy += sy * a;
    this.vz += sz * a;
  }

  /** Horizontal tangent of the wall it clings to (for side-to-side sway). */
  _tanX() {
    const l = len2(this.nx, this.nz);
    return l > 1e-3 ? -this.nz / l : 1;
  }
  _tanZ() {
    const l = len2(this.nx, this.nz);
    return l > 1e-3 ? this.nx / l : 0;
  }

  _maybeChangeRoute(player, below) {
    this.routeTimer = 7 + this._rand() * 9;
    if (Math.abs(below) < 20) return; // never while it is reaching for you
    // 70%: come down the wall nearest the player; otherwise somewhere else entirely.
    const near = this._nearestWallAz(player.x, player.y, player.z);
    this.az = this._rand() < 0.7 ? near : near + Math.PI * (0.5 + this._rand());
    this._hugT = 0;
  }

  // ---- attack ----------------------------------------------------------------------

  /** MASON_STRIKES.md: no attack yet (the cadence clock), no strike stats, no hit memory: a new run, a respawn. */
  _resetStrikes(keepStats) {
    this._atkCd = 0;
    this._lastHitT = -1e9;
    this._engaged = false;
    /** set by the game every frame (sim/playerHits.js): the player cannot be struck right now (after a hit) */
    this.immune = false;
    /** where the last Mason lunge left from (the crown before the strike): player:hit's attacker position */
    if (!this.strikeSrc) this.strikeSrc = { x: 0, y: 0, z: 0 };
    if (!keepStats || !this.strikeStats) this.strikeStats = { attacks: 0, hits: 0, misses: 0, dashes: 0 };
    this._dashCd = 0;
    /** read-only for the views: 'stalk' | 'dash' | 'rise' | 'stare' | 'lock' | 'strike' | 'recoil' | '' (out of the hunt) */
    this.attackPhase = '';
    this.attackT01 = 0; // 0..1 through the phase
    this.aimX = 0; // where the crown looks (the player; the locked point from the lock to the impact)
    this.aimY = 0;
    this.aimZ = 0;
    if (this.attack) {
      this.attack.sp = '';
      this.attack.phase = null;
    }
  }

  /** Returns false (nothing changes but the stall bookkeeping of a blocked line) when no attack starts. */
  _startAttack(cause) {
    if (this._losBlocked(null)) {
      // Masonry between you (it is above the floor you hang under): no strike
      // through stone — it hunts for a way round instead (see _watchdog).
      this._lungeFails++;
      this.creeping = false;
      this._setState(S.PURSUING);
      return false;
    }
    const a = this.attack;
    a.cause = cause || 'contact';
    if (cause !== 'lunge') this.burstReason = cause || 'contact';
    this._lungeFails = 0;
    a.phase = 'windup';
    a.t = 0;
    a.hit = false;
    a.windup = U.clamp(this.k.windup, T.windupMin, T.windup);
    // The wind-up is a coil, not a continuation of the surge: shed momentum so
    // the telegraph is honest and a player moving away really can escape.
    const sp = len3(this.vx, this.vy, this.vz);
    const cap = this.k.windupAdv * 0.5;
    if (sp > cap) {
      this.vx *= cap / sp;
      this.vy *= cap / sp;
      this.vz *= cap / sp;
    }
    if (!this.v) {
      this._setState(S.ATTACK);
      this._snakeEnter(); // MASON_STRIKES.md: the snake (rise / stare / lock / strike / recoil, the cadence inside)
      return true;
    }
    this.stats.attacks++;
    this._setState(S.ATTACK);
    this._emit('creature:attack', { x: this.x, y: this.y, z: this.z, windup: a.windup, distance: this.distance, cause: a.cause });
    return true;
  }

  _updateAttack(dt, player) {
    const a = this.attack;
    if (!a.phase) {
      this._setState(S.RECOVERING);
      return;
    }
    if (!this.v) {
      this._updateSnake(dt, player);
      return;
    }
    a.t += dt;
    if (a.phase === 'windup') {
      // Committed, telegraphed advance while the crown flares. Moving away
      // fast enough during this window turns the lunge into a near miss.
      this._moveToward(player.x, player.y, player.z, this.k.windupAdv, 6, dt, 0);
      this._surfaceStep(dt, 0);
      if (a.t >= a.windup) this._strike(player);
    } else if (a.phase === 'strike') {
      const k = Math.min(1, a.t / T.strikeTime);
      const e = 1 - (1 - k) * (1 - k);
      const nx = U.lerp(a.sx, a.lx, e);
      const ny = U.lerp(a.sy, a.ly, e);
      const nz = U.lerp(a.sz, a.lz, e);
      this.vx = (nx - this.x) / dt;
      this.vy = (ny - this.y) / dt;
      this.vz = (nz - this.z) / dt;
      this.x = nx;
      this.y = ny;
      this.z = nz;
      if (a.t >= T.strikeTime) {
        a.phase = 'recoil';
        a.t = 0;
      }
    } else {
      this._moveToward(a.sx, a.sy + 2.8, a.sz, 10, 4, dt, 0.3);
      this._surfaceStep(dt, 0.3);
      if (a.t >= T.postStrike) {
        a.phase = null;
        this._setState(S.RECOVERING);
      }
    }
  }

  /**
   * Distance (m) along the line from the head toward (dx, dy, dz) / d to the first ACTIVE solid or the refuge's blocking box
   * within `len` m (Infinity: clear); `_occBy` = that solid, or the string 'rest' for the refuge box (LEVEL_FUN_PLAN P5).
   */
  _occlusion(dx, dy, dz, d, len) {
    this._occBy = null;
    const ex = this.x + (dx / d) * len;
    const ey = this.y + (dy / d) * len;
    const ez = this.z + (dz / d) * len;
    let tMin = 2;
    const lv = this.level;
    if (lv && typeof lv.querySolids === 'function') {
      const list = lv.querySolids(Math.min(this.x, ex), Math.min(this.y, ey), Math.min(this.z, ez), Math.max(this.x, ex), Math.max(this.y, ey), Math.max(this.z, ez), this._solids);
      for (let i = 0; i < list.length; i++) {
        if (list[i].active === false) continue;
        const t = segmentBox(this.x, this.y, this.z, ex, ey, ez, list[i]);
        if (t > 0 && t < tMin) {
          tMin = t;
          this._occBy = list[i];
        }
      }
    }
    const B = this._refBlock;
    if (B) {
      const t = segmentBox(this.x, this.y, this.z, ex, ey, ez, B);
      if (t > 0 && t < tMin) {
        tMin = t;
        this._occBy = 'rest';
      }
    }
    return tMin <= 1 ? tMin * len : Infinity;
  }

  _strike(player) {
    const a = this.attack;
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const dz = player.z - this.z;
    const d = len3(dx, dy, dz) || 1;
    // A stall lunge has had all the time it needed to study you: it reaches further.
    // (surface-bound: the lunge stretches `nav.stretch` m farther than a free-flying one's, the one thing that leaves the masonry)
    const reach = this.cfg.killRadius * T.strikeMul * (this.burstReason === 'stall' ? 1.25 : 1) + (T.nav.enabled && this._nav ? T.nav.stretch : 0);
    // LEVEL_FUN_PLAN P5 safety rules: a strike never hits through an active solid on the line head -> player (the last 0.35 m
    // at the body is its own clearance), nor a player in a refuge (a rest, or the keystone niche: the stone takes it).
    const occ = this._occlusion(dx, dy, dz, d, d);
    const hit = this.lethal && player.alive !== false && this.grace <= 0 && d <= reach && occ >= d - 0.35 && this.refuge === 0;
    a.sx = this.x;
    a.sy = this.y;
    a.sz = this.z;
    let stop = '';
    if (hit) {
      a.lx = player.x;
      a.ly = player.y;
      a.lz = player.z;
      if (this.v) this.hitPlayer = true; // variants hurt (game applies hitDamage); only the Mason kills outright
      else this.caughtPlayer = true;
      this.stats.hits++;
    } else {
      let ext = Math.min(d, reach + 1.6);
      // Never lunge through masonry (nor into a rest): stop short of the first solid on the way.
      if (occ < ext) {
        ext = Math.max(0, occ - 0.8);
        const by = this._occBy;
        stop = by === 'rest' ? 'rest' : by && by.id ? by.id : '';
      }
      a.lx = this.x + (dx / d) * ext;
      a.ly = this.y + (dy / d) * ext;
      a.lz = this.z + (dz / d) * ext;
      this.nearMiss = d < reach * 2.2 ? 1 : 0.6;
      this.stats.nearMisses++;
      if (!this.v) this._hunger = Math.min(T.hunger.max, this._hunger + T.hunger.step); // a miss makes it hungrier, for the rest of the section
    }
    a.hit = hit;
    a.phase = 'strike';
    a.t = 0;
    this._drain(T.drainLunge);
    const md = len3(player.x - a.lx, player.y - a.ly, player.z - a.lz);
    // stop: the id of the solid the lunge stopped at ('rest' = the refuge's mouth; '' = open air); refuge: 0 / 1 / 2
    this._emit('creature:strike', { x: a.lx, y: a.ly, z: a.lz, hit, distance: md, cause: a.cause, reason: this.burstReason, stop, refuge: this.refuge });
    this._emitStep(a.lx, a.ly, a.lz, 1, md, true);
  }

  // ---- MASON_STRIKES.md: the snake ------------------------------------------------------------------------------------------
  // In reach the Mason does not run through you: it holds a standing-off distance, rears up and stares (RISE), the aim freezes on
  // where you stand (LOCK), a fast straight lunge (STRIKE) that connects only within the strike radius of its swept line, it snaps
  // back into the coil (RECOIL) and stares again (STARE) until the cadence clock lets it rise for the next strike: every 3-5 s
  // start to start while you stay in its reach. `attack.phase` keeps the rig's old names: rise / stare / lock = 'windup' (a.t /
  // a.windup = the rear), strike = 'strike', recoil = 'recoil'.

  /** The lunge's reach (m) from the head. */
  _reach() {
    return this.cfg.killRadius * T.strikeMul * (this.burstReason === 'stall' ? 1.25 : 1) + (T.nav.enabled && this._nav ? T.nav.stretch : 0);
  }

  /** Nearest it can get to you over the stone (its way ends here). */
  _atPerch() {
    const nav = this._nav;
    const j = this._navGoal;
    if (!nav || j < 0 || !this.navOn) return false;
    return len3(nav.px[j] - this.x, nav.py[j] - this.y, nav.pz[j] - this.z) < T.nav.arrive + 0.6;
  }

  /** MASON_PATTERN.md: you hang where no blow reaches: it presses flat and leaps through where you are. False: there is nowhere to land. */
  _startLeap(player) {
    if (this.v || this.grace > 0 || !this.pattern.findLeap(player)) return false;
    const a = this.attack;
    a.cause = 'leap';
    this.burstReason = 'leap';
    a.hit = false;
    a.coiled = false;
    this._setState(S.ATTACK);
    this._crouch();
    return true;
  }

  _crouch() {
    const a = this.attack;
    const SK = this.strikeK;
    a.move = 'leap';
    a.fed = a.second = false;
    a.armed = true;
    a.phase = 'windup';
    a.t = 0;
    a.riseDur = this.pattern.tune.crouch;
    a.windup = a.riseDur + SK.lock;
    a.radius = SK.radius;
    a.interval = cadenceInterval(SK, this._cadRand());
    this._atkCd = a.interval;
    this.stats.attacks++;
    this.strikeStats.attacks++;
    this._snakePhase('crouch', a.riseDur, this._px, this._py, this._pz);
    this._emit('creature:attack', { x: this.x, y: this.y, z: this.z, windup: a.windup, distance: this.distance, cause: 'leap', move: 'leap', interval: a.interval, radius: a.radius, strike: SK.strike, coiled: false });
  }

  /** Entering ATTACK (the Mason): the first rise; the strike itself waits for the cadence clock. */
  _snakeEnter() {
    const a = this.attack;
    a.hit = false;
    a.coiled = false;
    this._snakeRise();
  }

  /** A rise: the first (longer) or a re-rise from the coil. `armed` when the cadence allows a strike at its end. */
  _snakeRise() {
    const a = this.attack;
    const SK = this.strikeK;
    const dur = a.coiled ? SK.riseAgain : SK.riseFirst;
    a.armed = this._atkCd <= 0;
    a.move = 'strike';
    a.fed = a.second = false;
    if (a.armed) {
      a.move = this.pattern.takeBlow(); // MASON_PATTERN.md
      if (a.move === 'leap') {
        if (this.pattern.findLeap(this._pp)) {
          a.hit = false;
          this._crouch();
          return;
        }
        a.move = 'strike';
      }
    }
    a.riseDur = dur;
    a.windup = dur + SK.lock;
    a.radius = SK.radius;
    a.phase = 'windup';
    a.t = 0;
    a.hit = false;
    this._snakePhase('rise', dur, this._px, this._py, this._pz);
    if (a.armed) {
      a.interval = cadenceInterval(SK, this._cadRand());
      a.at = this._t; // when this rise began
      this._atkCd = a.interval;
      this.stats.attacks++;
      this.strikeStats.attacks++;
      this._emit('creature:attack', { x: this.x, y: this.y, z: this.z, windup: a.windup, distance: this.distance, cause: a.cause, interval: a.interval, radius: a.radius, strike: SK.strike, coiled: a.coiled, move: a.move });
    }
  }

  /** Sets the snake phase (rare: one event per phase). */
  _snakePhase(name, dur, tx, ty, tz) {
    const a = this.attack;
    a.sp = name;
    a.st = 0;
    a.sd = dur > 0.05 ? dur : 0.05;
    this._setPhase(name, a.sd, tx, ty, tz);
  }

  /** The public phase for the views (attackPhase / creature:phase); events only on a change. */
  _setPhase(name, dur, tx, ty, tz) {
    this.attackT01 = 0;
    if (name === this.attackPhase && name !== 'rise' && name !== 'stare') return;
    this.attackPhase = name;
    this._emit('creature:phase', { phase: name, t: 0, dur, tx, ty, tz, x: this.x, y: this.y, z: this.z });
  }

  /**
   * Holds the standing-off distance on the stone (it sways, the crown on you): it creeps nearer over the masonry while a blow would fall short, backs
   * off along it when you come at it. Its feet never leave the wall: it does not hang in the air before you.
   */
  _snakeHold(dt, player) {
    const so = this.strikeK.standOff;
    const d = this.distance > 1e-3 ? this.distance : 1e-3;
    const ux = (player.x - this.x) / d;
    const uy = (player.y - this.y) / d;
    const uz = (player.z - this.z) / d;
    const sw = Math.sin(this._t * 2.1 + this.seed) * 0.5;
    let sp = 0.6;
    let tx = this.x + this._tanX() * sw;
    let ty = this.y;
    let tz = this.z + this._tanZ() * sw;
    if (d > so + 0.6) {
      sp = this.k.windupAdv;
      if (this._navUpdate(dt, player)) {
        // the point of the stone nearest you, and no nearer to you than the stand-off
        const f = U.clamp((d - so) / 2, 0.1, 1);
        sp *= f;
        tx = this._ntx;
        ty = this._nty;
        tz = this._ntz;
      } else {
        tx += ux * (d - so);
        ty += uy * (d - so);
        tz += uz * (d - so);
      }
    } else if (d < so - 0.4) {
      sp = 2.5;
      tx -= ux * (so - d) * 2;
      ty -= uy * (so - d) * 2;
      tz -= uz * (so - d) * 2;
    }
    this._moveToward(tx, ty, tz, sp, 5, dt, 1);
    this._surfaceStep(dt, 1);
  }

  /** MASON_STRIKES.md: the view phase outside the snake: 'dash' (the surge), 'stalk' (the lethal hunt closing in), '' otherwise. */
  _phaseTick(player) {
    if (this.state === S.ATTACK && this.attack.sp) return;
    let ph = '';
    let dur = 0;
    if (this.inPlay && this._bonds.length) ph = this.ropeBeat; // TETHERS.md
    else if (this.inPlay && this.throwing) ph = this.throwing.k < 1 ? 'heave' : 'lock'; // LOOSE_OBJECTS.md
    else if (this.inPlay && this.lethal && !this.victory && !this._withdraw) {
      if (this.state === S.BURST && (this.burstReason === 'dash' || this.pattern.mode)) {
        ph = 'dash';
        dur = this.stateDur;
        this.attackT01 = U.clamp(this.stateTime / Math.max(0.05, this.stateDur), 0, 1);
      } else if (this.state === S.APPROACHING || this.state === S.PURSUING || this.state === S.OBSERVING || this.state === S.BURST) ph = 'stalk';
      else if (this.state === S.RECOVERING && this.pattern.mode) ph = this.pattern.mode === 'hide' ? 'dash' : this.pattern.mode === 'face' ? 'lock' : 'stalk';
    }
    this.aimX = player.x;
    this.aimY = player.y;
    this.aimZ = player.z;
    if (ph !== this.attackPhase) {
      if (ph !== 'dash') this.attackT01 = 0;
      this.attackPhase = ph;
      this._emit('creature:phase', { phase: ph, t: 0, dur, tx: player.x, ty: player.y, tz: player.z, x: this.x, y: this.y, z: this.z });
    }
  }

  /** MASON_STRIKES.md: coiled with no strike under way (stare, or a rise that will not strike): a knocker may still draw it off. */
  get coiledFree() {
    const a = this.attack;
    return this.state === S.ATTACK && !this.v && (a.sp === 'stare' || (a.sp === 'rise' && !a.armed));
  }

  /** Leaves the coil (you went out of reach, into a rest, died, a decoy): back to the hunt. */
  _snakeExit(hidden, alive) {
    const a = this.attack;
    a.phase = null;
    a.sp = '';
    this._neck = 0;
    if (!alive) this._enterObserve(2.5, false);
    else if (hidden) this._enterObserve(this.k.listenDur, true);
    else this._setState(S.PURSUING);
  }

  _updateSnake(dt, player) {
    const a = this.attack;
    const SK = this.strikeK;
    const alive = player.alive !== false;
    const hidden = this.refuge === 1;
    a.st += dt;
    const free = a.sp === 'stare' || (a.sp === 'rise' && !a.armed);
    if (free && (hidden || !alive || !this.lethal || this.sense.decoy.live || this._withdraw || this.distance > this._reach() + STRIKE_COMMON.leave)) {
      this._snakeExit(hidden, alive);
      return;
    }
    if (a.sp === 'rise') {
      this._snakeHold(dt, player);
      a.t = Math.min(a.st, a.riseDur);
      this.aimX = player.x;
      this.aimY = player.y;
      this.aimZ = player.z;
      if (a.st >= a.sd) {
        if (a.armed) {
          // LOCK: the aim freezes where you stand (a hair of lead): the dodge deadline
          let lx = this._pvx * SK.lead;
          let ly = this._pvy * SK.lead;
          let lz = this._pvz * SK.lead;
          const ll = len3(lx, ly, lz);
          if (ll > STRIKE_COMMON.leadMax) {
            lx *= STRIKE_COMMON.leadMax / ll;
            ly *= STRIKE_COMMON.leadMax / ll;
            lz *= STRIKE_COMMON.leadMax / ll;
          }
          a.px = player.x + lx;
          a.py = player.y + ly;
          a.pz = player.z + lz;
          this._snakePhase('lock', SK.lock, a.px, a.py, a.pz);
          if (this.distance > this._reach() + 0.9) this._snakeShort(hidden, alive); // you are out of its reach by now: no blow at the empty air
        } else {
          a.coiled = true;
          this._snakePhase('stare', this._atkCd, player.x, player.y, player.z);
        }
      }
    } else if (a.sp === 'stare') {
      this._snakeHold(dt, player);
      a.t = a.riseDur; // the rig holds the full coil
      this.aimX = player.x;
      this.aimY = player.y;
      this.aimZ = player.z;
      // MASON_PATTERN.md: you looked away from it: as soon as the cadence allows
      const G = this.pattern;
      if (G.gaze.on && G.awayT > 0.35 && this._atkCd > 0 && this._t - a.at >= STRIKE_COMMON.cadenceMin && this._t - this._lastHitT >= STRIKE_COMMON.afterHit) this._atkCd = 0;
      if (this._atkCd <= 0) this._snakeRise();
    } else if (a.sp === 'crouch') {
      // pressed flat, every leg gathered under it: it still tracks you
      this._moveToward(this.x, this.y, this.z, 0, 8, dt, 1);
      this._surfaceStep(dt, 1);
      a.t = a.st;
      this.aimX = player.x;
      this.aimY = player.y;
      this.aimZ = player.z;
      if (a.st >= a.sd) {
        if (hidden || !alive || !this.pattern.findLeap(player)) {
          this._snakeExit(hidden, alive);
          return;
        }
        a.px = player.x;
        a.py = player.y;
        a.pz = player.z;
        this._snakePhase('lock', SK.lock, a.px, a.py, a.pz);
      }
    } else if (a.sp === 'lock') {
      // frozen on the point, a shiver of the coil (no advance)
      this._moveToward(this.x, this.y, this.z, 0, 8, dt, 1);
      this._surfaceStep(dt, 1);
      a.t = a.riseDur + a.st;
      this.aimX = a.px;
      this.aimY = a.py;
      this.aimZ = a.pz;
      if (a.st >= a.sd) {
        if (a.move === 'leap') this._leapOff();
        else if (a.move === 'feint' && !a.fed) this._feint();
        else this._snakeLunge();
      }
    } else if (a.sp === 'feint') {
      // the false blow: out half way, a hiss in your face, back, and the aim is on where you are NOW
      const k = Math.min(1, a.st / a.sd);
      const e = k < 0.3 ? 1 - (1 - k / 0.3) * (1 - k / 0.3) : k < 0.6 ? 1 : 1 - U.smoothstep(0.6, 1, k);
      this._neckTo(U.lerp(a.sx, a.lx, e), U.lerp(a.sy, a.ly, e), U.lerp(a.sz, a.lz, e), e, dt);
      a.t = a.riseDur;
      this.aimX = player.x;
      this.aimY = player.y;
      this.aimZ = player.z;
      if (a.st >= a.sd) {
        this._neck = 0;
        this._relock(player);
      }
    } else if (a.sp === 'leap') {
      this._leapStep(dt, player);
      if (this.state !== S.ATTACK) return;
    } else if (a.sp === 'strike') {
      const k = Math.min(1, a.st / a.sd);
      const e = 1 - (1 - k) * (1 - k);
      this._neckTo(U.lerp(a.sx, a.lx, e), U.lerp(a.sy, a.ly, e), U.lerp(a.sz, a.lz, e), e, dt);
      a.t = a.st;
      if (a.st >= a.sd) this._snakeImpact(player);
    } else if (a.sp === 'recoil') {
      // the snap back into the coil: eased from the lunge's end to where it struck from, exactly in the recoil time
      const k = Math.min(1, a.st / a.sd);
      const e = k * k * (3 - 2 * k);
      this._neckTo(U.lerp(a.rx, a.sx, e), U.lerp(a.ry, a.sy, e), U.lerp(a.rz, a.sz, e), 1 - e, dt);
      a.t = a.st;
      this.aimX = player.x;
      this.aimY = player.y;
      this.aimZ = player.z;
      if (a.st >= a.sd) {
        a.coiled = true;
        a.phase = 'windup';
        this._neck = 0;
        if (a.move === 'double' && !a.second && !a.hit && alive && !hidden && this.distance <= this._reach() + 0.5) {
          a.second = true;
          this.pattern.stats.doubles++;
          this._relock(player);
        } else if (hidden || !alive || !this.pattern.afterBlow(player)) this._snakePhase('stare', this._atkCd, player.x, player.y, player.z);
        else return; // it left the coil: round you, or gone
      }
    } else this._snakeExit(hidden, alive);
    this.attackT01 = U.clamp(a.st / a.sd, 0, 1);
  }

  /** A second blow out of the same rise (a feint, a double): the tick again (the dodge deadline), on where you are now. */
  _relock(player) {
    const a = this.attack;
    a.phase = 'windup';
    a.px = player.x;
    a.py = player.y;
    a.pz = player.z;
    this._snakePhase('lock', this.strikeK.lock, a.px, a.py, a.pz);
  }

  /** The rise is over and you are gone from its reach: across if it can, else it comes on over the stone. */
  _snakeShort(hidden, alive) {
    if (!hidden && alive && this._startLeap(this._pp)) return;
    this._snakeExit(hidden, alive);
  }

  /** LOCK -> FEINT: half the way of a real blow, harmless. */
  _feint() {
    const a = this.attack;
    const P = this.pattern.tune;
    a.fed = true;
    this.pattern.stats.feints++;
    const d = len3(a.px - this.x, a.py - this.y, a.pz - this.z) || 1;
    const ux = (a.px - this.x) / d;
    const uy = (a.py - this.y) / d;
    const uz = (a.pz - this.z) / d;
    let ext = Math.min(d - 1.6, this._reach()) * P.feintOut;
    const occ = this._occlusion(ux, uy, uz, 1, Math.max(0.5, ext));
    if (occ < ext) ext = Math.max(0, occ - 0.8);
    ext = Math.max(0, ext);
    a.sx = this.x;
    a.sy = this.y;
    a.sz = this.z;
    a.lx = this.x + ux * ext;
    a.ly = this.y + uy * ext;
    a.lz = this.z + uz * ext;
    this._neckOut();
    this._snakePhase('feint', P.feint, a.px, a.py, a.pz);
  }

  /**
   * The neck leaves the stone: which spine point stays (enough links to reach the lunge's end), and where everything was. Until it is back
   * (`_neck` = 0) the trail is not touched: nothing behind the neck moves, the legs stay planted.
   */
  _neckOut() {
    const a = this.attack;
    const sp = this.body.spine;
    let A = T.neckMin;
    for (; A < T.neckMax; A++) if (len3(sp[A * 3] - a.lx, sp[A * 3 + 1] - a.ly, sp[A * 3 + 2] - a.lz) <= this._segOff[A] * 1.02) break;
    this._neck = A;
    this._neckW = 0;
    this._snapS.set(sp);
    this._snapU.set(this.body.up);
  }

  /** The head on its line (strike, feint, recoil): `w` how far out (0: at rest where it struck from). */
  _neckTo(x, y, z, w, dt) {
    this.vx = (x - this.x) / dt;
    this.vy = (y - this.y) / dt;
    this.vz = (z - this.z) / dt;
    this.x = x;
    this.y = y;
    this.z = z;
    this._neckW = w;
  }

  /** The spine while the neck is out: a curve from the planted block to the head, eased out of (and back into) where the blocks lay. */
  _neckSpine() {
    const B = this.body;
    const sp = B.spine;
    const S0 = this._snapS;
    const A = this._neck;
    const w = this._neckW;
    sp.set(S0);
    this._rearIn = 0;
    B.up.set(this._snapU);
    const ax = S0[A * 3];
    const ay = S0[A * 3 + 1];
    const az = S0[A * 3 + 2];
    // the way the body lay at the planted block, a little off the stone
    let fx = S0[A * 3 - 3] - S0[A * 3 + 3];
    let fy = S0[A * 3 - 2] - S0[A * 3 + 4];
    let fz = S0[A * 3 - 1] - S0[A * 3 + 5];
    const fl = len3(fx, fy, fz) || 1;
    fx = fx / fl + this.nx * 0.45;
    fy = fy / fl + this.ny * 0.45;
    fz = fz / fl + this.nz * 0.45;
    const a = this.attack;
    let gx = a.lx - a.sx;
    let gy = a.ly - a.sy;
    let gz = a.lz - a.sz;
    const gl = len3(gx, gy, gz) || 1;
    gx /= gl;
    gy /= gl;
    gz /= gl;
    const D = len3(this.x - ax, this.y - ay, this.z - az);
    const m = Math.max(D, this._segOff[A]) * 0.9; // longer than the straight way: it bows out
    for (let i = 0; i < A; i++) {
      const t = 1 - this._segOff[i] / this._segOff[A];
      const t2 = t * t;
      const t3 = t2 * t;
      const h0 = 2 * t3 - 3 * t2 + 1;
      const h1 = t3 - 2 * t2 + t;
      const h2 = 3 * t2 - 2 * t3;
      const h3 = t3 - t2;
      const px = ax * h0 + fx * m * h1 + this.x * h2 + gx * m * 0.6 * h3;
      const py = ay * h0 + fy * m * h1 + this.y * h2 + gy * m * 0.6 * h3;
      const pz = az * h0 + fz * m * h1 + this.z * h2 + gz * m * 0.6 * h3;
      const k = i === 0 ? 1 : w;
      sp[i * 3] = S0[i * 3] + (px - S0[i * 3]) * k;
      sp[i * 3 + 1] = S0[i * 3 + 1] + (py - S0[i * 3 + 1]) * k;
      sp[i * 3 + 2] = S0[i * 3 + 2] + (pz - S0[i * 3 + 2]) * k;
    }
    hang(sp, A, B.rest); // the links of the neck keep their length
  }

  /** LOCK -> LEAP: off the wall, through the locked point, onto the stone behind it. */
  _leapOff() {
    const a = this.attack;
    const L = this.pattern.land;
    const v = this.pattern.tune.leapSpeed;
    a.sx = this.x;
    a.sy = this.y;
    a.sz = this.z;
    const sr = this.strikeSrc;
    sr.x = this.x;
    sr.y = this.y;
    sr.z = this.z;
    a.lx = L.x;
    a.ly = L.y;
    a.lz = L.z;
    const d1 = len3(a.px - a.sx, a.py - a.sy, a.pz - a.sz);
    const d2 = len3(a.lx - a.px, a.ly - a.py, a.lz - a.pz);
    a.mid = U.clamp(d1 / Math.max(0.1, d1 + d2), 0.2, 0.8);
    // the curve runs through the locked point at `mid`: its control point
    const m = a.mid;
    const q = 1 / (2 * m * (1 - m));
    a.cx = (a.px - a.sx * (1 - m) * (1 - m) - a.lx * m * m) * q;
    a.cy = (a.py - a.sy * (1 - m) * (1 - m) - a.ly * m * m) * q;
    a.cz = (a.pz - a.sz * (1 - m) * (1 - m) - a.lz * m * m) * q;
    a.ox = this.nx;
    a.oy = this.ny;
    a.oz = this.nz;
    a.phase = 'strike';
    a.t = 0;
    a.near = 99;
    a.told = false;
    a.radius = this.strikeK.radius * 0.85; // it goes past you, not at you
    this.pattern.leapCd = this.pattern.tune.leapCd;
    this.pattern.stats.leaps++;
    this.onSurface = false;
    this._snakePhase('leap', (d1 + d2) / v, a.px, a.py, a.pz);
  }

  _leapStep(dt, player) {
    const a = this.attack;
    const u = Math.min(1, a.st / a.sd);
    const v = 1 - u;
    const x0 = this.x;
    const y0 = this.y;
    const z0 = this.z;
    this.x = v * v * a.sx + 2 * v * u * a.cx + u * u * a.lx;
    this.y = v * v * a.sy + 2 * v * u * a.cy + u * u * a.ly;
    this.z = v * v * a.sz + 2 * v * u * a.cz + u * u * a.lz;
    this.vx = (this.x - x0) / dt;
    this.vy = (this.y - y0) / dt;
    this.vz = (this.z - z0) / dt;
    // it turns over in the air: its feet to the stone it comes down on
    const L = this.pattern.land;
    const w = U.smoothstep(0.25, 0.95, u);
    const nx = a.ox + (L.nx - a.ox) * w + 0.001;
    const ny = a.oy + (L.ny - a.oy) * w + 0.4 * w * v;
    const nz = a.oz + (L.nz - a.oz) * w;
    const nl = len3(nx, ny, nz) || 1;
    this.nx = nx / nl;
    this.ny = ny / nl;
    this.nz = nz / nl;
    this.aimX = u < a.mid ? a.px : player.x;
    this.aimY = u < a.mid ? a.py : player.y;
    this.aimZ = u < a.mid ? a.pz : player.z;
    a.t = a.st;
    const zone = segDist(player.x, player.y, player.z, x0, y0, z0, this.x, this.y, this.z);
    if (zone < a.near) a.near = zone;
    const passed = u > a.mid + 0.12;
    if (!a.told && zone <= a.radius && this._mayHit(player)) {
      a.hit = a.told = true;
      this.caughtPlayer = true;
      this.stats.hits++;
      this.strikeStats.hits++;
      this._lastHitT = this._t;
      this._atkCd = Math.max(this._atkCd, STRIKE_COMMON.afterHit);
      this._leapTell(player, true);
    } else if (!a.told && passed) {
      a.told = true;
      this.nearMiss = 1;
      this.stats.nearMisses++;
      this.strikeStats.misses++;
      this._hunger = Math.min(T.hunger.max, this._hunger + T.hunger.step);
      this._leapTell(player, false);
    }
    if (a.st < a.sd) return;
    // down: on the stone, and on over it (its body is still coming)
    this.nx = L.nx;
    this.ny = L.ny;
    this.nz = L.nz;
    this.onSurface = true;
    const s = len3(this.vx, this.vy, this.vz) || 1;
    const vn = this.vx * L.nx + this.vy * L.ny + this.vz * L.nz;
    this.vx = (this.vx - L.nx * vn) * Math.min(1, this.k.burst / s);
    this.vy = (this.vy - L.ny * vn) * Math.min(1, this.k.burst / s);
    this.vz = (this.vz - L.nz * vn) * Math.min(1, this.k.burst / s);
    this._emitStep(this.x, this.y, this.z, 1, this.distance, true);
    this._emit('creature:land', { x: this.x, y: this.y, z: this.z, distance: this.distance });
    this.pattern.scurry(player);
  }

  _mayHit(player) {
    return this.lethal && player.alive !== false && this.grace <= 0 && !this.immune && this.refuge === 0 && this._t - this._lastHitT >= STRIKE_COMMON.minHitGap;
  }

  _leapTell(player, hit) {
    const a = this.attack;
    const x = hit ? player.x : this.x;
    const y = hit ? player.y : this.y;
    const z = hit ? player.z : this.z;
    this._emit('creature:strike', { x, y, z, hit, distance: hit ? 0 : a.near, cause: 'leap', reason: 'leap', stop: '', refuge: this.refuge, zone: a.near });
  }

  /** LOCK -> STRIKE: the lunge line from the head toward the locked point, at most the reach, stopped short of the first solid. */
  _snakeLunge() {
    const a = this.attack;
    let ux = a.px - this.x;
    let uy = a.py - this.y;
    let uz = a.pz - this.z;
    const ul = len3(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;
    let ext = Math.min(ul, this._reach());
    const occ = this._occlusion(ux, uy, uz, 1, ext);
    a.stop = '';
    if (occ < ext) {
      ext = Math.max(0, occ - 0.8);
      const by = this._occBy;
      a.stop = by === 'rest' ? 'rest' : by && by.id ? by.id : '';
    }
    a.sx = this.x;
    a.sy = this.y;
    a.sz = this.z;
    const sr = this.strikeSrc;
    sr.x = this.x;
    sr.y = this.y;
    sr.z = this.z;
    a.lx = this.x + ux * ext;
    a.ly = this.y + uy * ext;
    a.lz = this.z + uz * ext;
    a.phase = 'strike';
    a.t = 0;
    this._neckOut();
    this._snakePhase('strike', this.strikeK.strike, a.px, a.py, a.pz);
  }

  /**
   * The impact (the end of the lunge): a connect only with a player within the strike radius of the swept segment, on a clear line,
   * not in a refuge, not in grace, not immune, and never twice within STRIKE_COMMON.minHitGap s. A connect sets caughtPlayer (the
   * game takes 30 % of the health and knocks you down: sim/playerHits.js), never a kill from any hp.
   */
  _snakeImpact(player) {
    const a = this.attack;
    const zone = segDist(player.x, player.y, player.z, a.sx, a.sy, a.sz, a.lx, a.ly, a.lz);
    const dx = player.x - a.sx;
    const dy = player.y - a.sy;
    const dz = player.z - a.sz;
    const d = len3(dx, dy, dz) || 1;
    // the line to you must be clear too (a strike never hits through stone: LEVEL_FUN_PLAN P5), measured from where the lunge began
    const hx = this.x;
    const hy = this.y;
    const hz = this.z;
    this.x = a.sx;
    this.y = a.sy;
    this.z = a.sz;
    const occ = this._occlusion(dx, dy, dz, d, d);
    this.x = hx;
    this.y = hy;
    this.z = hz;
    const hit =
      this.lethal && player.alive !== false && this.grace <= 0 && !this.immune && this.refuge === 0 && zone <= a.radius && occ >= d - 0.35 && this._t - this._lastHitT >= STRIKE_COMMON.minHitGap;
    let stop = a.stop;
    if (hit) {
      stop = '';
      this.caughtPlayer = true;
      this.stats.hits++;
      this.strikeStats.hits++;
      this._lastHitT = this._t;
      this._atkCd = Math.max(this._atkCd, STRIKE_COMMON.afterHit); // you are down: it holds the coil and stares, it does not pile on
    } else {
      this.nearMiss = d < this._reach() * 2.2 ? 1 : 0.6;
      this.stats.nearMisses++;
      this.strikeStats.misses++;
      this._hunger = Math.min(T.hunger.max, this._hunger + T.hunger.step); // a miss makes it hungrier, for the rest of the section
    }
    a.hit = hit;
    a.phase = 'recoil';
    a.t = 0;
    this._drain(T.drainLunge);
    const ex = hit ? player.x : a.lx;
    const ey = hit ? player.y : a.ly;
    const ez = hit ? player.z : a.lz;
    const md = len3(player.x - a.lx, player.y - a.ly, player.z - a.lz);
    // stop: the id of the solid the lunge stopped at ('rest' = the refuge's mouth; '' = open air); zone: m from the swept line
    this._emit('creature:strike', { x: ex, y: ey, z: ez, hit, distance: md, cause: a.cause, reason: this.burstReason, stop, refuge: this.refuge, zone });
    this._emitStep(ex, ey, ez, 1, md, true);
    a.rx = this.x; // the recoil leaves from the lunge's end
    a.ry = this.y;
    a.rz = this.z;
    this._snakePhase('recoil', a.move === 'double' && !a.second && !hit ? this.pattern.tune.again : this.strikeK.recoil, a.px, a.py, a.pz);
  }

  // ---- victory ---------------------------------------------------------------------

  _updateVictory(dt, player) {
    const v = this.victory;
    v.t += dt;
    this.distance = len3(player.x - this.x, player.y - this.y, player.z - this.z);
    if (v.phase === 'charge') {
      const tx = v.gx + v.ox * 1.1;
      const ty = v.gy + v.oy * 1.1;
      const tz = v.gz + v.oz * 1.1;
      this._moveToward(tx, ty, tz, 38, 7, dt, 0);
      // Hit no earlier than 0.35 s: LevelView's gate takes about that long to drop,
      // so the creature strikes iron that is already down.
      if ((v.t >= 0.35 && len3(tx - this.x, ty - this.y, tz - this.z) < 2) || v.t > 1.5) {
        v.phase = 'slam';
        v.t = 0;
        this.vx *= -0.25;
        this.vy *= -0.25;
        this.vz *= -0.25;
        this._setState(S.ATTACK);
        this._emit('creature:attack', { x: this.x, y: this.y, z: this.z, gate: true, distance: this.distance });
        this._emitStep(v.gx, v.gy, v.gz, 1, this.distance, true);
        this.nearMiss = 1;
        v.hits = 1;
      }
    } else if (v.phase === 'slam') {
      // Recoil off the grating, crown thrashing (shake across the struck face).
      const shake = Math.sin(v.t * 20) * 0.55;
      const px = Math.abs(v.oy) > 0.5 ? 1 : 0;
      const py = Math.abs(v.oy) > 0.5 ? 0 : 1;
      this._moveToward(v.gx + v.ox * 3.6 + px * shake, v.gy + v.oy * 3.6 + py * shake, v.gz + v.oz * 3.6, 6.5, 5, dt, 0);
      if (v.hits === 1 && v.t >= 0.9) {
        // A second blow: it is still thrashing at the bars when the player turns round.
        v.hits = 2;
        this._emit('creature:attack', { x: this.x, y: this.y, z: this.z, gate: true, distance: this.distance });
        this._emitStep(v.gx, v.gy, v.gz, 1, this.distance, true);
        this.nearMiss = 1;
      }
      // Withdraws only as the victory panel comes up (Game VICTORY_DELAY 2.8 s).
      if (v.t > 1.8) {
        v.phase = 'retreat';
        v.t = 0;
        this.stateDur = 3;
        this._setState(S.RECOVERING);
      }
    } else {
      this._scanHugIfNeeded(dt, player);
      this._moveToward(this._hugX, this.y + 16, this._hugZ, U.lerp(8, 2.4, U.clamp(v.t / 4, 0, 1)), 2, dt, 1);
      this._surfaceStep(dt, 1);
    }
  }

  // ---- dormant / sighting (far away, unseen) -------------------------------------------

  _placeFar(ref) {
    const lv = this.level;
    const b = lv && lv.bounds ? lv.bounds : null;
    const cx = b ? (b.minX + b.maxX) / 2 : num(ref && ref.x, 0);
    const cz = b ? (b.minZ + b.maxZ) / 2 : num(ref && ref.z, 0);
    const r = b ? Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5 + 18 : 40;
    // Out beyond the shaft walls, deep below: only rare, distant sounds come from it.
    this.x = cx + Math.cos(this._farAz) * r;
    this.z = cz + Math.sin(this._farAz) * r;
    this.y = num(ref && ref.y, 0) - this._farBelow;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
  }

  _updateDormant(dt, player) {
    this._farBelow = U.clamp(this._farBelow + noise1(this._t * 0.05, this.seed) * 1.6 * dt, T.farBelowMin, T.farBelowMax);
    this._farAz += noise1(this._t * 0.03, this.seed + 5) * 0.02 * dt;
    this._placeFar(player);
    this.distance = len3(player.x - this.x, player.y - this.y, player.z - this.z);
    this._ambientSounds(dt);
  }

  _ambientSounds(dt) {
    this._ambTimer -= dt;
    if (this._ambTimer <= 0) {
      this._ambTimer = 13 + this._rand() * 14;
      this._ambSteps = 2 + ((this._rand() * 3) | 0);
      this._ambStepTimer = 0;
    }
    if (this._ambSteps > 0) {
      this._ambStepTimer -= dt;
      if (this._ambStepTimer <= 0) {
        this._ambSteps--;
        this._ambStepTimer = 0.25 + this._rand() * 0.45;
        const j = 12;
        this._emitStep(
          this.x + (this._rand() - 0.5) * j,
          this.y + (this._rand() - 0.5) * j,
          this.z + (this._rand() - 0.5) * j,
          0.25 + this._rand() * 0.3,
          this.distance,
          true,
        );
      }
    }
    this._ambCallTimer -= dt;
    if (this._ambCallTimer <= 0) {
      this._ambCallTimer = 35 + this._rand() * 35;
      if (this._rand() < 0.5) this._farAz += Math.PI * (0.5 + this._rand()); // the next sound comes from elsewhere
      this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: this.distance, intensity: 0.3 + this._rand() * 0.2 });
    }
  }

  _updateSighting(dt, player) {
    if (!this.sighting && !this.sightingDone) {
      const trig = this._sightTrigger;
      if (trig) {
        // Fallback in case the trigger event was never delivered (descent = -y).
        if (player.y <= num(trig.y, -Infinity) - 6) this._beginSighting(trig.data, player);
      } else if (this._sightAuto > 0) {
        this._sightAuto -= dt;
        if (this._sightAuto <= 0) this._beginSighting(null, player);
      }
    }
    const s = this.sighting;
    if (s) {
      s.t += dt;
      const k = s.t / s.duration;
      const want = k >= 0.4 && k < 0.62 ? S.OBSERVING : S.DISTANT;
      if (this.state !== want) this._setState(want);
      // Crawls along its far path, stopping mid-way to turn its crown toward you.
      const u = this._crossU(k) - 0.5;
      const tx = s.x + s.dx * u * s.span;
      const ty = s.y + s.dy * u * s.span;
      const tz = s.z + s.dz * u * s.span;
      this.vx = (tx - this.x) / dt;
      this.vy = (ty - this.y) / dt;
      this.vz = (tz - this.z) / dt;
      this.x = tx;
      this.y = ty;
      this.z = tz;
      // The path runs along a far wall: lie on it (dorsal side out, limbs gripping).
      if (this._findSurface(tx, ty, tz, T.surfaceSearch, this._surf) < Infinity) {
        const kn = 1 - Math.exp(-T.normalRate * dt);
        this.nx += (this._surf.nx - this.nx) * kn;
        this.ny += (this._surf.ny - this.ny) * kn;
        this.nz += (this._surf.nz - this.nz) * kn;
        const nl = len3(this.nx, this.ny, this.nz) || 1;
        this.nx /= nl;
        this.ny /= nl;
        this.nz /= nl;
        this.onSurface = true;
      }
      this.distance = len3(player.x - this.x, player.y - this.y, player.z - this.z);
      if (s.t >= s.duration) {
        this.sighting = null;
        this.sightingDone = true;
        this._answerTimer = 2.8; // …and something answers.
        this._setState(S.DISTANT);
        this._placeFar(player);
      }
      return;
    }
    if (this._answerTimer > 0) {
      this._answerTimer -= dt;
      if (this._answerTimer <= 0) {
        this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: this.distance, intensity: 0.55 });
      }
    }
    this._updateDormant(dt, player);
  }

  /** Crossing progress with a mid-way pause (it stops, turns, "looks"). */
  _crossU(k) {
    if (k < 0.4) return (k / 0.4) * 0.46;
    if (k < 0.62) return 0.46 + ((k - 0.4) / 0.22) * 0.05;
    return 0.51 + ((k - 0.62) / 0.38) * 0.49;
  }

  /**
   * The far crossing. Trigger data (all optional): {x,y,z} centre of the path
   * (default: shaft centre 55 m below the player), {dx,dy,dz} path direction or
   * dir ±1 along X, span (m, default ~1.6× the shaft width), duration (s).
   */
  _beginSighting(data, player) {
    if (!this.active || this.inPlay || this.sighting || this.sightingDone) return;
    const lv = this.level;
    const b = lv && lv.bounds ? lv.bounds : null;
    const d = data || {};
    const x = num(d.x, b ? (b.minX + b.maxX) / 2 : num(player && player.x, 0));
    const y = num(d.y, num(player && player.y, this._py) - 55);
    const z = num(d.z, b ? (b.minZ + b.maxZ) / 2 : num(player && player.z, 0));
    let dx = num(d.dx, NaN);
    let dy = num(d.dy, 0);
    let dz = num(d.dz, 0);
    if (!isFinite(dx)) {
      if (d.dir === 1 || d.dir === -1) {
        dx = d.dir;
        dz = 0;
      } else {
        const a = this._rand() * TAU;
        dx = Math.cos(a);
        dz = Math.sin(a);
      }
      dy = 0;
    }
    const dl = len3(dx, dy, dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const width = b ? Math.max(b.maxX - b.minX, b.maxZ - b.minZ) : 40;
    const span = Math.max(10, num(d.span, Math.min(width * 1.6, 90)));
    const duration = Math.max(3, num(d.duration, T.sightingDuration));
    this.sighting = { x, y, z, dx, dy, dz, span, t: 0, duration, dir: dx >= 0 ? 1 : -1 };
    this.x = x - dx * span * 0.5;
    this.y = y - dy * span * 0.5;
    this.z = z - dz * span * 0.5;
    this.vx = dx * (span / duration);
    this.vy = dy * (span / duration);
    this.vz = dz * (span / duration);
    this.hx = dx;
    this.hy = dy;
    this.hz = dz;
    this.nx = 0;
    this.ny = 1;
    this.nz = 0;
    if (this._findSurface(this.x, this.y, this.z, T.surfaceSearch, this._surf) < Infinity) {
      this.nx = this._surf.nx;
      this.ny = this._surf.ny;
      this.nz = this._surf.nz;
    }
    this._layBody(dx, dy, dz);
    this._setState(S.DISTANT);
    this._emit('creature:sighting', { x, y, z, duration });
  }

  _onSightingTrigger(payload) {
    const p = payload || {};
    this._beginSighting(p.data, { x: num(p.x, this._px), y: num(p.y, this._py), z: num(p.z, this._pz) });
  }

  _onCallTrigger() {
    if (!this.active || this.victory) return;
    this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: this.distance, intensity: 0.8 });
  }

  _ambientCall(dist) {
    this.callTimer = 14 + this._rand() * 18;
    if (dist < 20) return; // close up, silence is worse
    this._emit('creature:call', { x: this.x, y: this.y, z: this.z, distance: dist, intensity: 0.5 + this._rand() * 0.3 });
  }

  // ---- state helpers ---------------------------------------------------------------------

  _setState(to) {
    if (this.state === to) return;
    const from = this.state;
    if (to !== S.OBSERVING) this.staring = false;
    this.state = to;
    this.stateTime = 0;
    this.audio.state = to;
    if (to === S.RECOVERING) {
      if (!this.victory) this.stateDur = this.k.recoverMin;
      this.listening = false;
      this.stats.retreats++;
    }
    this._emit('creature:state', { from, to, x: this.x, y: this.y, z: this.z, distance: this.distance });
    if (to === S.RECOVERING) this._emit('creature:retreat', { x: this.x, y: this.y, z: this.z, distance: this.distance, quiet: !this.v && this.pattern.hiding });
  }

  _enterObserve(dur, listening) {
    this.listening = listening;
    this.stateDur = dur;
    if (listening) {
      this.listenCd = T.listenCooldown;
      this._listenedThisStill = true;
      this.stats.listens++;
    } else if (this._rand() < 0.4) {
      this.az += Math.PI * (0.35 + this._rand() * 0.5) * (this._rand() < 0.5 ? -1 : 1); // uncertainty: it changes its route
      this._hugT = 0;
    }
    if (this.state === S.OBSERVING) this.stateTime = 0;
    else this._setState(S.OBSERVING);
  }

  /**
   * A surge. `commit` = a real lunge at you (ends in a telegraphed ATTACK if it
   * gets in range); otherwise a pressure surge that stops short at the
   * stalking distance — loud and frightening, but it does not strike.
   */
  _startBurst(commit, reason) {
    this.burstCommit = !!commit;
    this.burstReason = reason || (commit ? 'commit' : 'surge');
    this.creeping = false;
    this.stateDur = T.burstDurMin + this._rand() * (T.burstDurMax - T.burstDurMin);
    if (this.burstCommit) {
      // A committed lunge carries on until it is in reach — across open voids
      // too (it launches itself off the masonry at you) — within reason.
      const need = (this.distance - this.cfg.killRadius * T.engageMul) / Math.max(1, this.k.burst) + 0.5;
      this.stateDur = U.clamp(Math.max(this.stateDur, need), this.stateDur, 3.5);
      if (this.burstReason === 'dash') {
        this.stateDur = Math.min(this.stateDur, STRIKE_COMMON.dashMax); // MASON_STRIKES.md: the dash is capped
        this._dashCd = STRIKE_COMMON.dashCooldown;
        this.strikeStats.dashes++;
      }
    }
    if (this._snapping()) this.stateDur += this.k.snap;
    this._drain(T.drainBurstEntry);
    this._scheduleBurst();
    this.stats.bursts++;
    this._setState(S.BURST);
    this._emit('creature:burst', { x: this.x, y: this.y, z: this.z, distance: this.distance, commit: this.burstCommit, reason: this.burstReason, snap: this._snapping() ? this.k.snap : 0 });
  }

  /**
   * MASON_STRIKES.md DASH: it has seen you (the committed chase, after the notice roar) or you are within dashNear: the slow stalk
   * becomes a surge at burst speed along its path to its stand-off point (harmless: only the telegraphed strike hurts).
   */
  _dashOk(dist, chase, canAttack, engage) {
    return !this.v && canAttack && this._dashCd <= 0 && (chase || dist <= STRIKE_COMMON.dashNear) && dist > engage && dist < T.burstMax;
  }

  /** Bursts that open with the crown snapping toward you (see DIFF_TUNE.snap). */
  _snapping() {
    return this.burstReason === 'heard' || this.burstReason === 'stall';
  }

  _scheduleBurst() {
    const rate = this.k.burstRate;
    this.burstTimer = rate > 0 ? Math.max(3, ((0.6 + this._rand() * 0.8) * 60) / rate) : 1e9;
  }

  _drain(amount) {
    if (this._engaged) return; // MASON_STRIKES.md: engaged, the cadence (not the stamina) paces it
    this.stamina = Math.max(0, this.stamina - amount * this.cfg.staminaDrain);
  }

  _regen(amount) {
    this.stamina = Math.min(1, this.stamina + amount * this.cfg.staminaRegen);
  }

  _applyScaling(c) {
    const prof = this.profile || MODES.hunt;
    const D = DIFF_TUNE[this.tuneKey] || DIFF_TUNE.normal;
    const k = this.k;
    // Section speedMul stacks on the mode profile. Speed-ups are applied at half
    // strength and the product is capped so data tweaks can never make a
    // difficulty unescapable (the pursuit sims are very sensitive to this).
    const sm = U.clamp(num(c.speedMul, 1), 0.5, 1.6);
    const secEff = sm > 1 ? 1 + (sm - 1) * 0.5 : Math.max(0.75, sm);
    const mEff = Math.min(prof.speed * secEff, Math.max(prof.speed, T.maxModeSpeed));
    const vs = this.v ? (this.v.speedMulBy && this.v.speedMulBy[this.tuneKey] != null ? this.v.speedMulBy[this.tuneKey] : this.v.speedMul) : 1;
    const spd = this.cfg.speedRatio * mEff * vs;
    this.speedScale = spd;
    k.approach = D.approach * spd;
    k.pursue = D.pursue * spd;
    k.burst = D.burst * spd;
    k.windupAdv = D.windupAdv * spd;
    k.creep = D.creep * prof.creep * this.cfg.speedRatio * vs;
    k.menace = D.menace * prof.menace;
    k.holdBack = D.holdBack;
    k.listenDelay = D.listenDelay * prof.listen;
    k.listenDur = D.listenDur * prof.listen;
    k.windup = D.windup * (this.v ? this.v.windupMul : 1);
    k.snap = D.snap;
    // section.burstRate (if given) scales relative to a nominal 2.6 surges/min.
    const secBurst = num(c.burstRate, 0) > 0 ? U.clamp(c.burstRate / 2.6, 0.5, 2) : 1;
    k.burstRate = D.burstRate * prof.burst * secBurst;
    k.commit = Math.min(0.95, D.commit * prof.commit);
    k.heardCommit = D.heardCommit;
    k.drain = D.drain;
    k.regen = D.regen;
    k.recoverMin = D.recoverMin * prof.recover;
    k.maxGap = D.maxGap;
    k.stallCommit = D.stallCommit * prof.stall;
  }

  /** spawnOffsetY → metres above the player (sign-agnostic, clamped to a sane range). */
  _spawnAbove(v) {
    return U.clamp(Math.abs(num(v, SECTION_DEFAULTS.spawnOffsetY)), T.spawnAboveMin, T.spawnAboveMax);
  }

  _enterPlay(player, above, grace, below = false) {
    this._belowSign = below ? -1 : 1; // a skitterling that comes up from below stays below when it relocates (see _relocate)
    const lv = this.level;
    const sp = lv && lv.spawn ? lv.spawn : { x: 0, y: 0, z: 0 };
    const px = player ? player.x : num(sp.x, 0);
    const py = player ? player.y : num(sp.y, 0);
    const pz = player ? player.z : num(sp.z, 0);
    let y = py + this._belowSign * Math.max(T.spawnAboveMin * 0.5, num(above, 45));
    const b = lv && lv.bounds;
    if (this._belowSign < 0 && b && y < b.minY + 8) {
      // no shaft left below the player (the last stretch): this one comes from above after all
      this._belowSign = 1;
      y = py + Math.max(T.spawnAboveMin * 0.5, num(above, 45));
    }
    const near = this._nearestWallAz(px, y, pz);
    this.az = this._rand() < 0.65 ? near : near + Math.PI * (0.5 + this._rand());
    // Start on that wall, high above.
    const ok = this._wallPointAt(px, y, pz, this.az);
    if (ok) {
      const h = this._hit;
      this.x = px + Math.cos(h.az) * (h.t - this._hug);
      this.y = y;
      this.z = pz + Math.sin(h.az) * (h.t - this._hug);
    } else {
      this.x = px;
      this.y = y;
      this.z = pz;
    }
    this._clampToBounds();
    this._snapToNav(T.nav.snapRange); // no wall found along that azimuth (a wide nave): land on the nearest masonry instead of the air
    this.vx = 0;
    this.vy = -6 * this._belowSign;
    this.vz = 0;
    this.hx = 0;
    this.hy = -this._belowSign; // it faces the way it came: down from above, up from below
    this.hz = 0;
    if (this._findSurface(this.x, this.y, this.z, T.surfaceSearch * 2, this._surf) < Infinity) {
      this.nx = this._surf.nx;
      this.ny = this._surf.ny;
      this.nz = this._surf.nz;
    } else {
      this.nx = -Math.cos(this.az);
      this.ny = 0;
      this.nz = -Math.sin(this.az);
    }
    this._layBody(0, -this._belowSign, 0);
    this.inPlay = true;
    this.lethal = this.sectionCfg.lethal === true && LETHAL_MODES[this.mode] === true;
    this.sighting = null;
    this.stamina = 1;
    this.grace = grace;
    this._scheduleBurst();
    this.burstTimer = Math.max(this.burstTimer * 0.5, 4);
    this.listenCd = 0;
    this.creeping = false;
    this.burstCommit = false;
    this.attack.phase = null;
    this.listening = false;
    this.stateDur = 0;
    this._hugT = 0;
    this._setState(S.APPROACHING);
    this._updateSpine();
    this._updateCrown(0);
  }

  _leavePlay() {
    this.inPlay = false;
    this.lethal = false;
    this.attack.phase = null;
    this.listening = false;
    this.creeping = false;
  }

  _quiet() {
    const a = this.audio;
    a.intensity = 0;
    a.movement = 0;
    a.distance = FAR;
    a.state = this.state;
    this.distance = FAR;
  }

  // ===========================================================================
  // Crawl: steering, surface following, walls
  // ===========================================================================

  /**
   * Steers the head toward (tx,ty,tz) at `speed`, easing velocity at `rate`
   * (1/s). `stick` 0..1: how much of the motion is constrained to the tangent
   * plane of the wall it clings to (1 = crawls along the wall, 0 = free).
   */
  _moveToward(tx, ty, tz, speed, rate, dt, stick) {
    const am = this.annoyMul * (this.v ? 1 : 1 + this._hunger + this.deep * T.deep.speed + (this.furyT > 0 ? T.rope.fury * (0.6 + this.deep) : 0));
    if (am !== 1) {
      speed *= am;
      rate *= Math.min(3, 1 + 0.5 * (am - 1)); // the surge is felt: it also accelerates harder
    }
    const dx = tx - this.x;
    const dy = ty - this.y;
    const dz = tz - this.z;
    const dl = len3(dx, dy, dz);
    let dvx = 0;
    let dvy = 0;
    let dvz = 0;
    this._ox = this.x;
    this._oy = this.y;
    this._oz = this.z;
    // A target straight out in front of the surface (the underside of a pillar,
    // a ledge it cannot crawl around) means letting go; so does the watchdog.
    if (this._freeT > 0) stick = 0;
    else if (stick > 0 && this.onSurface && dl > 1e-3) {
      stick *= 1 - U.smoothstep(0.55, 0.85, (dx * this.nx + dy * this.ny + dz * this.nz) / dl);
    }
    this._stickEff = stick;
    if (dl > 0.02 && speed > 0) {
      const s = Math.min(speed, dl * 3); // arrive softly instead of overshooting
      dvx = (dx / dl) * s;
      dvy = (dy / dl) * s;
      dvz = (dz / dl) * s;
      if (stick > 0 && this.onSurface) {
        // Crawl: the same speed, redirected along the wall's tangent plane.
        const n = dvx * this.nx + dvy * this.ny + dvz * this.nz;
        let ax = dvx - this.nx * n;
        let ay = dvy - this.ny * n;
        let az = dvz - this.nz * n;
        let al = len3(ax, ay, az);
        if (al < s * 0.15) {
          // Target straight through the wall/void: go around (consistent side).
          ax += this._tanX() * s * 0.5;
          az += this._tanZ() * s * 0.5;
          ay -= s * 0.2;
          al = len3(ax, ay, az);
        }
        const k = al > 1e-6 ? s / al : 0;
        dvx = U.lerp(dvx, ax * k, stick);
        dvy = U.lerp(dvy, ay * k, stick);
        dvz = U.lerp(dvz, az * k, stick);
      }
    }
    const k = 1 - Math.exp(-rate * dt);
    this.vx += (dvx - this.vx) * k;
    this.vy += (dvy - this.vy) * k;
    this.vz += (dvz - this.vz) * k;
    if (!isFinite(this.vx) || !isFinite(this.vy) || !isFinite(this.vz)) {
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
  }

  /**
   * After moving: cling to the nearest structural surface at the hug height
   * (weighted by `stick`), keep clear of every solid (crawling over ledges
   * rather than through them) and stay inside the level bounds.
   */
  _surfaceStep(dt, stickIn) {
    const stick = Math.min(stickIn, this._stickEff);
    const sf = this._surf;
    const d = this._findSurface(this.x, this.y, this.z, T.surfaceSearch, sf);
    this.onSurface = d < Infinity;
    if (this.onSurface) {
      const kn = 1 - Math.exp(-T.normalRate * dt);
      this.nx += (sf.nx - this.nx) * kn;
      this.ny += (sf.ny - this.ny) * kn;
      this.nz += (sf.nz - this.nz) * kn;
      const nl = len3(this.nx, this.ny, this.nz);
      if (nl > 1e-6) {
        this.nx /= nl;
        this.ny /= nl;
        this.nz /= nl;
      } else {
        this.nx = sf.nx;
        this.ny = sf.ny;
        this.nz = sf.nz;
      }
      if (stick > 0) {
        const err = (this._hug - d) * Math.min(1, T.adhesionRate * dt) * stick;
        this.x += sf.nx * err;
        this.y += sf.ny * err;
        this.z += sf.nz * err;
        const vn = this.vx * sf.nx + this.vy * sf.ny + this.vz * sf.nz;
        const kv = Math.min(1, 8 * dt) * stick;
        this.vx -= sf.nx * vn * kv;
        this.vy -= sf.ny * vn * kv;
        this.vz -= sf.nz * vn * kv;
      }
    }
    if (this._nav) this._leash(dt, d);
    this._keepClear();
    this._clampToBounds();
  }

  /** Nearest structural surface within `radius`; writes point+normal into o. Returns the distance or Infinity. */
  _findSurface(px, py, pz, radius, o) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return Infinity;
    const list = lv.querySolids(px - radius, py - radius, pz - radius, px + radius, py + radius, pz + radius, this._solids);
    const tmp = this._surfTmp;
    let best = radius;
    let found = false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!isStructural(s)) continue;
      const d = boxSurface(s, px, py, pz, tmp);
      const ad = d < 0 ? 0 : d;
      if (ad < best) {
        best = ad;
        found = true;
        o.x = tmp.x;
        o.y = tmp.y;
        o.z = tmp.z;
        o.nx = tmp.nx;
        o.ny = tmp.ny;
        o.nz = tmp.nz;
      }
    }
    return found ? best : Infinity;
  }

  /**
   * Keeps the head out of every active solid (minClear). Blocked by a ledge it
   * slides toward the ledge's nearer edge, so it climbs around platforms.
   */
  _keepClear() {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return;
    const r = this._minClear;
    const B = this._refBlock;
    if (B) {
      // LEVEL_FUN_PLAN P5: a Masons' rest's mouth is too tight for it: its box is a wall to the head (creature-only)
      const o = this._surf2;
      const d = boxSurface(B, this.x, this.y, this.z, o);
      if (d < r) {
        const push = r - d;
        this.x += o.nx * push;
        this.y += o.ny * push;
        this.z += o.nz * push;
        const vn = this.vx * o.nx + this.vy * o.ny + this.vz * o.nz;
        if (vn < 0) {
          this.vx -= o.nx * vn;
          this.vy -= o.ny * vn;
          this.vz -= o.nz * vn;
        }
      }
    }
    const list = lv.querySolids(this.x - r, this.y - r, this.z - r, this.x + r, this.y + r, this.z + r, this._solids);
    const o = this._surf2;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.active === false) continue;
      let d = boxSurface(s, this.x, this.y, this.z, o);
      if (d >= r) continue;
      if (d < 0 && boxSurface(s, this._ox, this._oy, this._oz, o) > 0) {
        // Tunnelled in this step (a fast surge): back out on the side it came from.
        this.x = o.x;
        this.y = o.y;
        this.z = o.z;
        d = 0;
      }
      const push = r - d;
      this.x += o.nx * push;
      this.y += o.ny * push;
      this.z += o.nz * push;
      const vn = this.vx * o.nx + this.vy * o.ny + this.vz * o.nz;
      if (vn < 0) {
        this.vx -= o.nx * vn;
        this.vy -= o.ny * vn;
        this.vz -= o.nz * vn;
        if (!isStructural(s)) {
          // Slide around the obstacle toward its nearer edge (in the face plane).
          const cx = (s.minX + s.maxX) * 0.5;
          const cz = (s.minZ + s.maxZ) * 0.5;
          let sx = this.x - cx;
          let sz = this.z - cz;
          const sn = sx * o.nx + sz * o.nz;
          sx -= o.nx * sn;
          sz -= o.nz * sn;
          const sl = len2(sx, sz);
          if (sl > 1e-3) {
            this.vx += (sx / sl) * -vn;
            this.vz += (sz / sl) * -vn;
          } else {
            this.vy += -vn; // dead centre under/over it: go up and around
          }
        }
      }
    }
  }

  /** Is the point at least minClear away from every active solid? */
  _clearAt(x, y, z) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return true;
    const r = this._minClear;
    const list = lv.querySolids(x - r, y - r, z - r, x + r, y + r, z + r, this._solids);
    const o = this._surf2;
    for (let i = 0; i < list.length; i++) {
      if (list[i].active !== false && boxSurface(list[i], x, y, z, o) < r) return false;
    }
    return true;
  }

  _clampToBounds() {
    const lv = this.level;
    const b = lv && lv.bounds;
    if (!b) return;
    // While hunting it keeps to the shaft itself (level.shaftAt): it does not
    // wander out through a window onto a side hall's sill.
    if (this.inPlay && !this.victory && typeof lv.shaftAt === 'function') {
      const sh = lv.shaftAt(this.y);
      if (sh && this._px >= sh.minX && this._px <= sh.maxX && this._pz >= sh.minZ && this._pz <= sh.maxZ) {
        const sm = 2;
        if (this.x < sh.minX - sm) {
          this.x = sh.minX - sm;
          if (this.vx < 0) this.vx = 0;
        } else if (this.x > sh.maxX + sm) {
          this.x = sh.maxX + sm;
          if (this.vx > 0) this.vx = 0;
        }
        if (this.z < sh.minZ - sm) {
          this.z = sh.minZ - sm;
          if (this.vz < 0) this.vz = 0;
        } else if (this.z > sh.maxZ + sm) {
          this.z = sh.maxZ + sm;
          if (this.vz > 0) this.vz = 0;
        }
      }
    }
    const m = 3;
    if (this.x < b.minX - m) {
      this.x = b.minX - m;
      if (this.vx < 0) this.vx = 0;
    } else if (this.x > b.maxX + m) {
      this.x = b.maxX + m;
      if (this.vx > 0) this.vx = 0;
    }
    if (this.z < b.minZ - m) {
      this.z = b.minZ - m;
      if (this.vz < 0) this.vz = 0;
    } else if (this.z > b.maxZ + m) {
      this.z = b.maxZ + m;
      if (this.vz > 0) this.vz = 0;
    }
    if (isFinite(b.maxY) && this.y > b.maxY + 120) this.y = b.maxY + 120;
  }

  /**
   * Horizontal ray from (ox,oy,oz) at azimuth `az` against structural solids
   * only (ledges and bridges do not count as the wall). Writes this._hit.
   */
  _rayWall(ox, oy, oz, az, maxDist) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return false;
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    // Stay with the shaft's own walls (level.shaftAt): a ray out through an
    // opening into a side hall would lead it away from the descent.
    const sh = typeof lv.shaftAt === 'function' ? lv.shaftAt(oy) : null;
    if (sh && ox >= sh.minX && ox <= sh.maxX && oz >= sh.minZ && oz <= sh.maxZ) {
      const tx = dx > 1e-6 ? (sh.maxX - ox) / dx : dx < -1e-6 ? (sh.minX - ox) / dx : Infinity;
      const tz = dz > 1e-6 ? (sh.maxZ - oz) / dz : dz < -1e-6 ? (sh.minZ - oz) / dz : Infinity;
      maxDist = Math.min(maxDist, Math.min(tx, tz) + 3.5);
    }
    const x1 = ox + dx * maxDist;
    const z1 = oz + dz * maxDist;
    const list = lv.querySolids(Math.min(ox, x1), oy - 0.5, Math.min(oz, z1), Math.max(ox, x1), oy + 0.5, Math.max(oz, z1), this._solids);
    let best = 2;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!isStructural(s)) continue;
      const t = segmentBox(ox, oy, oz, x1, oy, z1, s);
      if (t > 1e-4 && t < best) best = t;
    }
    if (best > 1) return false;
    this._hit.t = best * maxDist;
    this._hit.az = az;
    return true;
  }

  /** Wall point at height y around (px,pz) closest to azimuth az (tries neighbours). */
  _wallPointAt(px, y, pz, az) {
    for (let k = 0; k < 9; k++) {
      const a = az + (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.38);
      if (this._rayWall(px, y, pz, a, 80)) return true;
    }
    return false;
  }

  /** Azimuth (around the point) of the nearest structural wall. */
  _nearestWallAz(px, py, pz) {
    let bestT = Infinity;
    let bestA = this.az;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.2;
      if (this._rayWall(px, py, pz, a, 80) && this._hit.t < bestT) {
        bestT = this._hit.t;
        bestA = a;
      }
    }
    return bestA;
  }

  /** Where it means to be when crawling: on its route wall, at the player's height. */
  _scanHugIfNeeded(dt, player) {
    this._hugT -= dt;
    const moved = len3(player.x - this._hugPX, player.y - this._hugPY, player.z - this._hugPZ);
    if (this._hugT > 0 && moved < 2.5) return;
    this._hugT = 0.3;
    this._hugPX = player.x;
    this._hugPY = player.y;
    this._hugPZ = player.z;
    if (this._wallPointAt(player.x, player.y, player.z, this.az)) {
      const h = this._hit;
      const r = Math.max(0, h.t - this._hug);
      this._hugX = player.x + Math.cos(h.az) * r;
      this._hugY = player.y;
      this._hugZ = player.z + Math.sin(h.az) * r;
      this._hugOK = true;
      return;
    }
    const sf = this._surf2;
    if (this._findSurface(player.x, player.y, player.z, 40, sf) < Infinity) {
      this._hugX = sf.x + sf.nx * this._hug;
      this._hugY = player.y;
      this._hugZ = sf.z + sf.nz * this._hug;
      this._hugOK = true;
      return;
    }
    this._hugX = player.x;
    this._hugY = player.y;
    this._hugZ = player.z;
    this._hugOK = false;
  }

  /** Smooth, irregular speed modulation (never constant): ~0.66..1.34. */
  _noise() {
    const t = this._t;
    return 1 + 0.24 * noise1(t * 0.6, this.seed) + 0.1 * noise1(t * 2.1, this.seed + 17);
  }

  /** Occasional hitches: limbs re-grip and the whole mass pauses for a beat. */
  _tickHitch(dt) {
    if (this._hitchLeft > 0) {
      this._hitchLeft -= dt;
      this._hitch = U.approach(this._hitch, 0.3, dt * 6);
    } else {
      this._hitch = U.approach(this._hitch, 1, dt * 3);
      this._hitchTimer -= dt;
      if (this._hitchTimer <= 0) {
        this._hitchTimer = 2 + this._rand() * 3.5;
        this._hitchLeft = 0.2 + this._rand() * 0.3;
      }
    }
  }

  /** Moves the whole body rigidly (the out-of-sight rubber band). */
  _shift(dx, dy, dz) {
    this.x += dx;
    this.y += dy;
    this.z += dz;
    this._path.shift(dx, dy, dz);
    const tr = this._trail;
    for (let i = 0; i < T.trailCap; i++) {
      tr[i * 3] += dx;
      tr[i * 3 + 1] += dy;
      tr[i * 3 + 2] += dz;
    }
    const sp = this.body.spine;
    for (let i = 0; i < SEG; i++) {
      sp[i * 3] += dx;
      sp[i * 3 + 1] += dy;
      sp[i * 3 + 2] += dz;
    }
    this._calmOk = false;
    const limbs = this.body.limbs;
    for (let i = 0; i < limbs.length; i++) {
      const L = limbs[i];
      L.foot.x += dx;
      L.foot.y += dy;
      L.foot.z += dz;
      L.o.x += dx;
      L.o.y += dy;
      L.o.z += dz;
      L.t.x += dx;
      L.t.y += dy;
      L.t.z += dz;
    }
  }

  // ===========================================================================
  // Body: heading, breadcrumb trail, spine, limbs, crown
  // ===========================================================================

  _updateHeading(dt) {
    let tx;
    let ty;
    let tz;
    {
      // Its way of travel at speed, its look at you when it is slow: a blend, not a switch at 1.2 m/s (a head that dithers round a player
      // standing close crossed that line back and forth and turned to the velocity and to you in turn).
      const dx = this._px - this.x;
      const dy = this._py - this.y;
      const dz = this._pz - this.z;
      const d = len3(dx, dy, dz) || 1;
      const wv = this.speed > 0.05 ? U.smoothstep(0.6, 3.0, this.speed) : 0;
      tx = U.lerp(dx / d, this.speed > 0.05 ? this.vx / this.speed : 0, wv);
      ty = U.lerp(dy / d, this.speed > 0.05 ? this.vy / this.speed : 0, wv);
      tz = U.lerp(dz / d, this.speed > 0.05 ? this.vz / this.speed : 0, wv);
    }
    // While it watches (sighting pause / observing) the crown turns to the player.
    if (this.state === S.OBSERVING && this.sighting) {
      const dx = this._px - this.x;
      const dy = this._py - this.y;
      const dz = this._pz - this.z;
      const d = len3(dx, dy, dz) || 1;
      tx = U.lerp(tx, dx / d, 0.8);
      ty = U.lerp(ty, dy / d, 0.8);
      tz = U.lerp(tz, dz / d, 0.8);
    }
    // Turn toward the target along the arc, never through the chord: the eased angle is capped (HEAD_TURN_MAX deg/s) and a target
    // behind the crown (the chord would collapse to zero) turns about the dorsal up instead of snapping.
    // close to the player the crown turns more slowly and more evenly: it dithers round someone standing near, and a fast crown whips the body
    const nearK = this.inPlay ? 1 - U.smoothstep(8, 16, this.distance) : 0;
    const k = 1 - Math.exp(-(4 - 1.6 * nearK) * dt);
    let tl = len3(tx, ty, tz);
    if (tl < 1e-6) {
      tx = this.hx;
      ty = this.hy;
      tz = this.hz;
      tl = 1;
    }
    tx /= tl;
    ty /= tl;
    tz /= tl;
    const cosA = U.clamp(this.hx * tx + this.hy * ty + this.hz * tz, -1, 1);
    const ang = Math.acos(cosA);
    if (ang > 1e-4 && dt > 0) {
      const step = Math.min(ang * k, HEAD_TURN_MAX * (1 - 0.4 * nearK) * dt);
      // the turn axis: h x t, or the dorsal up when they are (nearly) opposite
      let ax = this.hy * tz - this.hz * ty;
      let ay = this.hz * tx - this.hx * tz;
      let az = this.hx * ty - this.hy * tx;
      let al = len3(ax, ay, az);
      if (al < 1e-3) {
        ax = this._upReady ? this._upx : this.nx;
        ay = this._upReady ? this._upy : this.ny;
        az = this._upReady ? this._upz : this.nz;
        const d = ax * this.hx + ay * this.hy + az * this.hz;
        ax -= this.hx * d;
        ay -= this.hy * d;
        az -= this.hz * d;
        al = len3(ax, ay, az);
        if (al < 1e-3) {
          ax = Math.abs(this.hy) < 0.9 ? 0 : 1;
          ay = Math.abs(this.hy) < 0.9 ? 1 : 0;
          az = 0;
          const d2 = ax * this.hx + ay * this.hy + az * this.hz;
          ax -= this.hx * d2;
          ay -= this.hy * d2;
          az -= this.hz * d2;
          al = len3(ax, ay, az) || 1;
        }
      }
      ax /= al;
      ay /= al;
      az /= al;
      // Rodrigues: rotate h about the axis by `step`
      const c = Math.cos(step);
      const sn = Math.sin(step);
      const dot = ax * this.hx + ay * this.hy + az * this.hz;
      const cx = ay * this.hz - az * this.hy;
      const cy = az * this.hx - ax * this.hz;
      const cz = ax * this.hy - ay * this.hx;
      this.hx = this.hx * c + cx * sn + ax * dot * (1 - c);
      this.hy = this.hy * c + cy * sn + ay * dot * (1 - c);
      this.hz = this.hz * c + cz * sn + az * dot * (1 - c);
    }
    const l = len3(this.hx, this.hy, this.hz);
    if (l < 1e-4) {
      this.hx = 0;
      this.hy = -1;
      this.hz = 0;
    } else {
      this.hx /= l;
      this.hy /= l;
      this.hz /= l;
    }
  }

  /**
   * The crown's dorsal up for the body frames: the clinging normal made perpendicular to the facing, kept CONTINUOUS. Where the normal is
   * (nearly) along the facing (it runs at a wall, a floor or a ceiling: the corner of two surfaces) the perpendicular part is noise and
   * used to flip the head's roll by up to 150 deg in one frame: there the last up is kept (parallel transported to the new facing), the
   * normal's say fades in with how well-defined it is, and the up turns toward it at a capped rate.
   */
  _headUp() {
    const dt = this._bodyDt;
    this._bodyDt = 0; // one smoothing step per update (_writeBodyFlags runs more than once on some paths)
    const fx = this.hx;
    const fy = this.hy;
    const fz = this.hz;
    // the normal perpendicular to the facing
    let nx = this.nx;
    let ny = this.ny;
    let nz = this.nz;
    const dn = nx * fx + ny * fy + nz * fz;
    nx -= fx * dn;
    ny -= fy * dn;
    nz -= fz * dn;
    const nl = len3(nx, ny, nz);
    if (!this._upReady) {
      if (nl > 1e-3) {
        this._upx = nx / nl;
        this._upy = ny / nl;
        this._upz = nz / nl;
        this._upReady = true;
      } else if (!(this._upx || this._upy || this._upz)) this._upy = 1;
    }
    // the last up, perpendicular to the (new) facing
    let px = this._upx;
    let py = this._upy;
    let pz = this._upz;
    const dp = px * fx + py * fy + pz * fz;
    px -= fx * dp;
    py -= fy * dp;
    pz -= fz * dp;
    let pl = len3(px, py, pz);
    if (pl < 1e-3) {
      px = Math.abs(fy) < 0.9 ? 0 : 1;
      py = Math.abs(fy) < 0.9 ? 1 : 0;
      pz = 0;
      const d2 = px * fx + py * fy + pz * fz;
      px -= fx * d2;
      py -= fy * d2;
      pz -= fz * d2;
      pl = len3(px, py, pz) || 1;
    }
    px /= pl;
    py /= pl;
    pz /= pl;
    // the target: the normal's direction, weighted by how well defined it is (|n_perp| 0.15 .. 0.5)
    let tx = px;
    let ty = py;
    let tz = pz;
    if (nl > 1e-3) {
      const w = U.smoothstep(0.15, 0.5, nl);
      tx = px * (1 - w) + (nx / nl) * w;
      ty = py * (1 - w) + (ny / nl) * w;
      tz = pz * (1 - w) + (nz / nl) * w;
      const tl = len3(tx, ty, tz);
      if (tl > 1e-4) {
        tx /= tl;
        ty /= tl;
        tz /= tl;
      } else {
        tx = px;
        ty = py;
        tz = pz;
      }
    }
    if (dt > 0) {
      const cosA = U.clamp(px * tx + py * ty + pz * tz, -1, 1);
      const ang = Math.acos(cosA);
      const k = Math.min(1 - Math.exp(-10 * dt), ang > 1e-4 ? (HEAD_ROLL_MAX * dt) / ang : 1);
      px += (tx - px) * k;
      py += (ty - py) * k;
      pz += (tz - pz) * k;
      const l = len3(px, py, pz) || 1;
      px /= l;
      py /= l;
      pz /= l;
    }
    this._upx = px;
    this._upy = py;
    this._upz = pz;
  }

  _trailPush(x, y, z) {
    const cap = T.trailCap;
    this._tHead = (this._tHead + 1) % cap;
    if (this._tCount < cap) this._tCount++;
    const i = this._tHead * 3;
    this._trail[i] = x;
    this._trail[i + 1] = y;
    this._trail[i + 2] = z;
    this._trailN[i] = this.nx;
    this._trailN[i + 1] = this.ny;
    this._trailN[i + 2] = this.nz;
  }

  /** Index (×3) of the k-th newest breadcrumb. */
  _ti(k) {
    const cap = T.trailCap;
    return (((this._tHead - k) % cap) + cap) % cap * 3;
  }

  /**
   * Breadcrumbs: pushed every trailStep of head travel; when the head backs
   * along its own path the newest crumbs are consumed, so the body retracts
   * tail-first along where it came from instead of folding over itself.
   */
  _updateTrail() {
    const tr = this._trail;
    const hx = this.x;
    const hy = this.y;
    const hz = this.z;
    if (!this.v) {
      const P = this._path;
      if (!this._pathOk || len3(hx - P.q[0], hy - P.q[1], hz - P.q[2]) > 30) {
        const b = BODY.leash;
        P.set(hx - this.hx * b, hy - this.hy * b, hz - this.hz * b, this.hx, this.hy, this.hz, this.nx, this.ny, this.nz, hx, hy, hz);
        this._pathOk = true;
        this._tHead = -1;
        this._tCount = 0;
        this._layCrumb(P.q[0], P.q[1], P.q[2], this.nx, this.ny, this.nz);
      }
      P.follow(hx, hy, hz, this.nx, this.ny, this.nz, this._crumb);
      return;
    }
    if (this._tCount === 0) this._trailPush(hx, hy, hz);
    while (this._tCount >= 3) {
      const a = this._ti(0);
      const b = this._ti(1);
      const abx = tr[a] - tr[b];
      const aby = tr[a + 1] - tr[b + 1];
      const abz = tr[a + 2] - tr[b + 2];
      const hbx = hx - tr[b];
      const hby = hy - tr[b + 1];
      const hbz = hz - tr[b + 2];
      if (hbx * hbx + hby * hby + hbz * hbz < (abx * abx + aby * aby + abz * abz) * 0.98) {
        this._tHead = (this._tHead - 1 + T.trailCap) % T.trailCap;
        this._tCount--;
      } else break;
    }
    const step = T.trailStep;
    for (let guard = 0; guard < 400; guard++) {
      const a = this._ti(0);
      const dx = hx - tr[a];
      const dy = hy - tr[a + 1];
      const dz = hz - tr[a + 2];
      const d = len3(dx, dy, dz);
      if (d < step) break;
      if (d > 200) {
        this._trailPush(hx, hy, hz); // teleport: no breadcrumb storm
        break;
      }
      this._trailPush(tr[a] + (dx / d) * step, tr[a + 1] + (dy / d) * step, tr[a + 2] + (dz / d) * step);
    }
  }

  /** A crumb of the Mason's way (BodyPath), no closer to the last one than trailStep. */
  _layCrumb(x, y, z, nx, ny, nz) {
    if (this._tCount > 0) {
      const a = this._ti(0);
      const tr = this._trail;
      if (len3(tr[a] - x, tr[a + 1] - y, tr[a + 2] - z) < T.trailStep) return;
    }
    const n0 = this.nx;
    const n1 = this.ny;
    const n2 = this.nz;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this._trailPush(x, y, z);
    this.nx = n0;
    this.ny = n1;
    this.nz = n2;
  }

  /**
   * The way has been laid up to the head, crumb by crumb over the masonry, corners and all. The body goes along it once, as it would have come:
   * what it leaves behind is a way it can lie on.
   */
  _takeWay() {
    const tr = this._trail;
    const N = this._trailN;
    const n = this._tCount;
    if (!this._way) this._way = new Float64Array(T.trailCap * 6);
    const W = this._way;
    for (let k = 0; k < n; k++) {
      const a = this._ti(n - 1 - k);
      for (let q = 0; q < 3; q++) {
        W[k * 6 + q] = tr[a + q];
        W[k * 6 + 3 + q] = N[a + q];
      }
    }
    const P = this._path;
    P.set(W[0], W[1], W[2], W[6] - W[0], W[7] - W[1], W[8] - W[2], W[3], W[4], W[5], W[0], W[1], W[2]);
    this._tHead = -1;
    this._tCount = 0;
    this._layCrumb(W[0], W[1], W[2], W[3], W[4], W[5]);
    for (let k = 1; k < n; k++) P.follow(W[k * 6], W[k * 6 + 1], W[k * 6 + 2], W[k * 6 + 3], W[k * 6 + 4], W[k * 6 + 5], this._crumb);
    P.follow(this.x, this.y, this.z, this.nx, this.ny, this.nz, this._crumb);
    this._pathOk = true;
    this._over.fill(0);
  }

  /** Lays the trail out straight behind the head (forward = fx,fy,fz). */
  _layBody(fx, fy, fz, to = -1) {
    this._upReady = false; // a teleport / a re-lay: the dorsal up starts again from the surface
    this._bReady = false; // ... and so do the body's locked axes
    this._calmOk = false;
    const l = len3(fx, fy, fz) || 1;
    const ux = fx / l;
    const uy = fy / l;
    const uz = fz / l;
    this._tHead = -1;
    this._tCount = 0;
    const n = Math.min(T.trailCap - 1, Math.ceil((this.bodyLength * 1.3) / T.trailStep));
    // Oldest first (far behind) → newest at the head.
    for (let i = n; i >= 0; i--) {
      const back = i * T.trailStep;
      this._trailPush(this.x - ux * back, this.y - uy * back, this.z - uz * back);
    }
    this.hx = ux;
    this.hy = uy;
    this.hz = uz;
    if (!this.v) {
      this._layOnStone(ux, uy, uz, to);
      this._takeWay();
    }
    this._updateSpine();
    const limbs = this.body.limbs;
    for (let i = 0; i < limbs.length; i++) {
      const L = limbs[i];
      this._limbFrame(L);
      if (this._findGrip(L)) {
        L.foot.x = L.t.x;
        L.foot.y = L.t.y;
        L.foot.z = L.t.z;
        L.planted = true;
      } else {
        L.foot.x = L.d.x;
        L.foot.y = L.d.y;
        L.foot.z = L.d.z;
        L.planted = false;
      }
      L.step = -1;
      L.lift = 0;
      L.gripTimer = this._rand() * 0.1;
    }
  }

  /** The re-laid body does not hang in the air like a rod: it lies along a way over the masonry, the way it could have come. */
  _layOnStone(ux, uy, uz, to = -1) {
    const nav = this._nav || this._navMesh();
    if (!nav) return;
    const from = nav.nearest(this.x, this.y, this.z, 6);
    if (from < 0) return;
    if (to < 0) to = nav.nearest(this.x - ux * T.layPath, this.y - uy * T.layPath, this.z - uz * T.layPath, 26, nav.region[from]);
    if (to < 0 || to === from) return;
    const n = nav.findPath(from, to, this._navPath);
    this._navLen = 0; // (the scratch of the way to you: planned again next frame)
    if (n < 3) return;
    const P = this._navPath;
    this._tHead = -1;
    this._tCount = 0;
    const st = T.trailStep;
    const nx = this.nx;
    const ny = this.ny;
    const nz = this.nz;
    for (let k = n - 1; k >= 0; k--) {
      const a = P[k];
      const b = k > 0 ? P[k - 1] : -1;
      const bx = b < 0 ? this.x : nav.px[b];
      const by = b < 0 ? this.y : nav.py[b];
      const bz = b < 0 ? this.z : nav.pz[b];
      const L = len3(bx - nav.px[a], by - nav.py[a], bz - nav.pz[a]);
      const m = Math.max(1, Math.round(L / st));
      this.nx = nav.nx[a];
      this.ny = nav.ny[a];
      this.nz = nav.nz[a];
      for (let q = 0; q < m; q++) this._trailPush(nav.px[a] + ((bx - nav.px[a]) * q) / m, nav.py[a] + ((by - nav.py[a]) * q) / m, nav.pz[a] + ((bz - nav.pz[a]) * q) / m);
    }
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this._trailPush(this.x, this.y, this.z);
  }

  /** Samples the 20 spine points (and their surface normals) along the trail. */
  _updateSpine() {
    const B = this.body;
    const sp = B.spine;
    const up = B.up;
    const tr = this._trail;
    const tn = this._trailN;
    // Crown: the head, pulled back during the wind-up.
    const rear = this._rear;
    this._rearIn = rear;
    sp[0] = this.x - this.hx * rear;
    sp[1] = this.y - this.hy * rear;
    sp[2] = this.z - this.hz * rear;
    up[0] = this.nx;
    up[1] = this.ny;
    up[2] = this.nz;
    let px = this.x;
    let py = this.y;
    let pz = this.z;
    let first = 1;
    let base = 0; // m of body in front of where the way begins
    if (!this.v) {
      first = this._neckLie(this._bodyDt || 1 / 60);
      base = this._path.neck;
      px = this._path.q[0];
      py = this._path.q[1];
      pz = this._path.q[2];
    }
    let pnx = this.nx;
    let pny = this.ny;
    let pnz = this.nz;
    let ldx = this.v ? -this.hx : -this._path.h[0]; // direction of the last piece walked (toward the tail)
    let ldy = this.v ? -this.hy : -this._path.h[1];
    let ldz = this.v ? -this.hz : -this._path.h[2];
    let acc = 0;
    let k = 0;
    const count = this._tCount;
    for (let i = first; i < SEG; i++) {
      const o = this._segOff[i] - base;
      let placed = false;
      while (k < count) {
        const a = this._ti(k);
        const qx = tr[a];
        const qy = tr[a + 1];
        const qz = tr[a + 2];
        const sx = qx - px;
        const sy = qy - py;
        const sz = qz - pz;
        const sl = len3(sx, sy, sz);
        if (sl < 1e-6) {
          k++;
          continue;
        }
        if (acc + sl >= o) {
          const f = (o - acc) / sl;
          sp[i * 3] = px + sx * f;
          sp[i * 3 + 1] = py + sy * f;
          sp[i * 3 + 2] = pz + sz * f;
          up[i * 3] = U.lerp(pnx, tn[a], f);
          up[i * 3 + 1] = U.lerp(pny, tn[a + 1], f);
          up[i * 3 + 2] = U.lerp(pnz, tn[a + 2], f);
          placed = true;
          break;
        }
        acc += sl;
        ldx = sx / sl;
        ldy = sy / sl;
        ldz = sz / sl;
        px = qx;
        py = qy;
        pz = qz;
        pnx = tn[a];
        pny = tn[a + 1];
        pnz = tn[a + 2];
        k++;
      }
      if (!placed) {
        // Trail exhausted: the rest of the body continues straight back.
        const r = o - acc;
        sp[i * 3] = px + ldx * r;
        sp[i * 3 + 1] = py + ldy * r;
        sp[i * 3 + 2] = pz + ldz * r;
        up[i * 3] = pnx;
        up[i * 3 + 1] = pny;
        up[i * 3 + 2] = pnz;
      }
      const ul = len3(up[i * 3], up[i * 3 + 1], up[i * 3 + 2]);
      if (ul > 1e-6) {
        up[i * 3] /= ul;
        up[i * 3 + 1] /= ul;
        up[i * 3 + 2] /= ul;
      } else {
        up[i * 3] = 0;
        up[i * 3 + 1] = 1;
        up[i * 3 + 2] = 0;
      }
      // Where the trail doubles back sharply (lunge recoil) the chord gets short:
      // keep a minimum link so the blocks never telescope into each other.
      if (this.v && i >= 2) {
        const want = this._segOff[i] - this._segOff[i - 1];
        const ax = sp[i * 3] - sp[i * 3 - 3];
        const ay = sp[i * 3 + 1] - sp[i * 3 - 2];
        const az = sp[i * 3 + 2] - sp[i * 3 - 1];
        const al = len3(ax, ay, az);
        const minL = want * 0.82;
        if (al < minL && al > 1e-6) {
          sp[i * 3] = sp[i * 3 - 3] + (ax / al) * minL;
          sp[i * 3 + 1] = sp[i * 3 - 2] + (ay / al) * minL;
          sp[i * 3 + 2] = sp[i * 3 - 1] + (az / al) * minL;
        }
      }
    }
    const dt = this._bodyDt || 1 / 60;
    if (this.v) {
      this._lockBody(dt);
      this._conformBody(dt);
      this._lockUps(dt);
      if (T.bodyBendFinal) this._limitBend();
      if (T.bodyTwist < 3) this._limitTwist();
      this._archBody();
    } else {
      this._conformBody(dt);
      this._lockUps(dt);
      this._archBody();
      this._overBody(first, dt);
      this._calmBody(dt);
      round(sp, 3, SEG);
      round(sp, 3, SEG);
      walk(sp, 3, SEG, B.rest);
      if (T.bodyTwist < 3) this._limitTwist();
    }
    if (this._bonds.length || this._slack.length || this._bondW > 0.002) {
      this._bondSpine(dt);
      if (!this.v) hang(sp, this._bondEnd(), B.rest, 5); // the rope bends its front; it does not tear it apart
    }
  }

  /**
   * Locks the body's axes: link i (block i-1 -> block i) keeps its length but may only turn `bodyTurn` rad/s (less toward the tail)
   * from where it pointed last frame. The trail replays every dither of the head (it backs along its own path, the crumbs are eaten and
   * laid again), and a link used to flip by 100s of degrees in a frame when the player stood close and the head swung to and fro.
   */
  _lockBody(dt) {
    const sp = this.body.spine;
    const d = this._bdir;
    if (!this._bReady || !(dt > 0)) {
      for (let i = 1; i < SEG; i++) {
        const vx = sp[i * 3] - sp[i * 3 - 3];
        const vy = sp[i * 3 + 1] - sp[i * 3 - 2];
        const vz = sp[i * 3 + 2] - sp[i * 3 - 1];
        const l = len3(vx, vy, vz) || 1;
        d[i * 3] = vx / l;
        d[i * 3 + 1] = vy / l;
        d[i * 3 + 2] = vz / l;
      }
      this._bReady = true;
      return;
    }
    const src = this._bsrc;
    src.set(sp);
    for (let i = 1; i < SEG; i++) {
      // the link the trail asked for (from the untouched spine: the blocks before this one have already been moved)
      const vx = src[i * 3] - src[i * 3 - 3];
      const vy = src[i * 3 + 1] - src[i * 3 - 2];
      const vz = src[i * 3 + 2] - src[i * 3 - 1];
      const l = len3(vx, vy, vz);
      if (l < 1e-6) {
        sp[i * 3] = sp[i * 3 - 3];
        sp[i * 3 + 1] = sp[i * 3 - 2];
        sp[i * 3 + 2] = sp[i * 3 - 1];
        continue;
      }
      const tx = vx / l;
      const ty = vy / l;
      const tz = vz / l;
      const px = d[i * 3];
      const py = d[i * 3 + 1];
      const pz = d[i * 3 + 2];
      const cosA = U.clamp(px * tx + py * ty + pz * tz, -1, 1);
      const ang = Math.acos(cosA);
      const lim = U.lerp(T.bodyTurn, T.bodyTurnTail, (i - 1) / (SEG - 2)) * dt;
      let nx = tx;
      let ny = ty;
      let nz = tz;
      if (ang > lim) {
        // rotate the last direction toward the wanted one by `lim` (about their common perpendicular, the body's up when they oppose)
        let ax = py * tz - pz * ty;
        let ay = pz * tx - px * tz;
        let az = px * ty - py * tx;
        let al = len3(ax, ay, az);
        if (al < 1e-3) {
          ax = this.body.up[i * 3];
          ay = this.body.up[i * 3 + 1];
          az = this.body.up[i * 3 + 2];
          const dd = ax * px + ay * py + az * pz;
          ax -= px * dd;
          ay -= py * dd;
          az -= pz * dd;
          al = len3(ax, ay, az) || 1;
        }
        ax /= al;
        ay /= al;
        az /= al;
        const c = Math.cos(lim);
        const s = Math.sin(lim);
        const dot = ax * px + ay * py + az * pz;
        nx = px * c + (ay * pz - az * py) * s + ax * dot * (1 - c);
        ny = py * c + (az * px - ax * pz) * s + ay * dot * (1 - c);
        nz = pz * c + (ax * py - ay * px) * s + az * dot * (1 - c);
        const nl = len3(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
      }
      d[i * 3] = nx;
      d[i * 3 + 1] = ny;
      d[i * 3 + 2] = nz;
      sp[i * 3] = sp[i * 3 - 3] + nx * l;
      sp[i * 3 + 1] = sp[i * 3 - 2] + ny * l;
      sp[i * 3 + 2] = sp[i * 3 - 1] + nz * l;
    }
  }

  /** The column arches off the wall mid-length and slowly heaves (breathing masonry). */
  _archBody() {
    const sp = this.body.spine;
    const up = this.body.up;
    for (let i = 1; i < SEG; i++) {
      const a = this._archOf(i) * this._stone[i];
      sp[i * 3] += up[i * 3] * a;
      sp[i * 3 + 1] += up[i * 3 + 1] * a;
      sp[i * 3 + 2] += up[i * 3 + 2] * a;
    }
  }

  _archOf(i) {
    return this._arch * (1 + 0.18 * Math.sin(this._t * 0.9 + this.seed)) * Math.sin((Math.PI * i) / (SEG - 1)) * (i < 4 ? i / 4 : 1);
  }

  /**
   * The Mason's head and neck. Over its own back the head rises; the neck hangs from the shoulders to it. Returns the first block that lies on
   * the way behind the shoulders.
   */
  _neckLie(dt) {
    const B = this.body;
    const sp = B.spine;
    const up = B.up;
    const P = this._path;
    let need = 0;
    if (this._bReady) {
      for (let i = 4; i < SEG; i++) {
        if (this._segOff[i] < P.neck + 0.6) continue;
        need = Math.max(need, clearing(this._along(sp[0], sp[1], sp[2], i, this.nx, this.ny, this.nz)));
      }
    }
    this._over[0] += (need * BODY.over - this._over[0]) * (1 - Math.exp(-7 * dt));
    const l = this._over[0];
    sp[0] += this.nx * l;
    sp[1] += this.ny * l;
    sp[2] += this.nz * l;
    const N = P.reach(sp[0], sp[1], sp[2], this.hx, this.hy, this.hz);
    let i = 1;
    for (; i < SEG - 1 && this._segOff[i] < N; i++) {
      P.at(this._segOff[i], sp, i * 3);
      const t = this._segOff[i] / N;
      for (let q = 0; q < 3; q++) up[i * 3 + q] = up[q] + (P.n[q] - up[q]) * t;
      const ul = len3(up[i * 3], up[i * 3 + 1], up[i * 3 + 2]) || 1;
      for (let q = 0; q < 3; q++) up[i * 3 + q] /= ul;
      this._stone[i] = 0;
    }
    for (let j = i; j < SEG; j++) this._stone[j] = U.smoothstep(-0.5, 4.5, this._segOff[j] - N);
    this._bReady = true;
    return i;
  }

  /** How far (m) the point is from block i along the stone; far when they are not on the same side of it. */
  _along(x, y, z, i, nx, ny, nz) {
    const sp = this.body.spine;
    const up = this.body.up;
    if (up[i * 3] * nx + up[i * 3 + 1] * ny + up[i * 3 + 2] * nz < 0.2) return 99;
    const dx = sp[i * 3] - x;
    const dy = sp[i * 3 + 1] - y;
    const dz = sp[i * 3 + 2] - z;
    const h = dx * nx + dy * ny + dz * nz;
    if (h > 4 || h < -4) return 99;
    return Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - h * h));
  }

  /** Where the way crosses itself the part nearer the head goes over the other. */
  _overBody(first, dt) {
    const sp = this.body.spine;
    const up = this.body.up;
    const k = 1 - Math.exp(-12 * dt);
    for (let i = 1; i < first; i++) this._over[i] = 0;
    for (let i = first; i < SEG; i++) {
      let need = 0;
      for (let j = i + 5; j < SEG; j++) {
        const d = this._along(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2], j, up[i * 3], up[i * 3 + 1], up[i * 3 + 2]);
        if (d < BODY.overFar) need = Math.max(need, clearing(d + 0.4) * 1.7 * this.body.scale[i]);
      }
      this._over[i] = Math.min(this._over[i] + (need - this._over[i]) * k, 2 * this._stone[i]);
    }
    for (let i = first; i < SEG; i++) {
      const l = this._over[i];
      if (l < 1e-4) continue;
      sp[i * 3] += up[i * 3] * l;
      sp[i * 3 + 1] += up[i * 3 + 1] * l;
      sp[i * 3 + 2] += up[i * 3 + 2] * l;
    }
  }

  /** No block jumps: the trail being eaten and laid again (the head turns back on itself) used to throw one half a metre in a frame. */
  _calmBody(dt) {
    const sp = this.body.spine;
    const L = this._calm;
    const lim = (Math.max(this.speed, 1.5) * 1.5 + 3) * dt;
    if (this._calmOk) {
      for (let i = 1; i < SEG; i++) {
        const dx = sp[i * 3] - L[i * 3];
        const dy = sp[i * 3 + 1] - L[i * 3 + 1];
        const dz = sp[i * 3 + 2] - L[i * 3 + 2];
        const d = len3(dx, dy, dz);
        if (d > lim && d < 6) {
          const k = lim / d;
          sp[i * 3] = L[i * 3] + dx * k;
          sp[i * 3 + 1] = L[i * 3 + 1] + dy * k;
          sp[i * 3 + 2] = L[i * 3 + 2] + dz * k;
        }
      }
    }
    this._calmOk = true;
    L.set(sp);
  }

  /**
   * Joint bend on the FINAL positions (the wall fit and the minimum-link fix move blocks after _lockBody and put kinks back): head to
   * tail, a block that sits more than the joint's limit away from the line of the two blocks before it is swung about the previous
   * block, keeping its distance, to exactly the limit.
   */
  _limitBend() {
    const sp = this.body.spine;
    for (let i = 2; i < SEG; i++) {
      let qx = sp[i * 3 - 3] - sp[i * 3 - 6];
      let qy = sp[i * 3 - 2] - sp[i * 3 - 5];
      let qz = sp[i * 3 - 1] - sp[i * 3 - 4];
      const ql = len3(qx, qy, qz);
      let nx = sp[i * 3] - sp[i * 3 - 3];
      let ny = sp[i * 3 + 1] - sp[i * 3 - 2];
      let nz = sp[i * 3 + 2] - sp[i * 3 - 1];
      const nl = len3(nx, ny, nz);
      if (ql < 1e-6 || nl < 1e-6) continue;
      qx /= ql;
      qy /= ql;
      qz /= ql;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const bend = Math.acos(U.clamp(qx * nx + qy * ny + qz * nz, -1, 1));
      const bp = this._bendPrev;
      // the limit; a bend that was already past it (the body re-laid by a relocation or an entry) is let down at `bodyBendRate` rad/s, not snapped
      const lim0 = U.lerp(T.bodyBend, T.bodyBendTail, (i - 2) / (SEG - 3));
      const lim = this._bReady && bp[i] > lim0 ? Math.max(lim0, bp[i] - T.bodyBendRate * this._bodyDt) : lim0;
      if (bend <= lim) {
        bp[i] = bend;
        continue;
      }
      bp[i] = lim;
      let ax = qy * nz - qz * ny;
      let ay = qz * nx - qx * nz;
      let az = qx * ny - qy * nx;
      let al = len3(ax, ay, az);
      if (al < 1e-3) {
        ax = this.body.up[i * 3];
        ay = this.body.up[i * 3 + 1];
        az = this.body.up[i * 3 + 2];
        const dd = ax * qx + ay * qy + az * qz;
        ax -= qx * dd;
        ay -= qy * dd;
        az -= qz * dd;
        al = len3(ax, ay, az) || 1;
      }
      ax /= al;
      ay /= al;
      az /= al;
      const c = Math.cos(lim);
      const sn = Math.sin(lim);
      const dot = ax * qx + ay * qy + az * qz;
      let rx = qx * c + (ay * qz - az * qy) * sn + ax * dot * (1 - c);
      let ry = qy * c + (az * qx - ax * qz) * sn + ay * dot * (1 - c);
      let rz = qz * c + (ax * qy - ay * qx) * sn + az * dot * (1 - c);
      const rl = len3(rx, ry, rz) || 1;
      rx /= rl;
      ry /= rl;
      rz /= rl;
      sp[i * 3] = sp[i * 3 - 3] + rx * nl;
      sp[i * 3 + 1] = sp[i * 3 - 2] + ry * nl;
      sp[i * 3 + 2] = sp[i * 3 - 1] + rz * nl;
    }
  }

  /**
   * Torsion: each block's up may differ from the block before it only by `bodyTwist` rad of roll about the spine (head to tail, each
   * measured against the already limited neighbour), so the column cannot twist block by block as the surfaces under it change.
   */
  _limitTwist() {
    const sp = this.body.spine;
    const up = this.body.up;
    const u0 = this._bup;
    for (let i = 1; i < SEG; i++) {
      let ax = sp[i * 3] - sp[i * 3 - 3];
      let ay = sp[i * 3 + 1] - sp[i * 3 - 2];
      let az = sp[i * 3 + 2] - sp[i * 3 - 1];
      const al = len3(ax, ay, az);
      if (al < 1e-6) continue;
      ax /= al;
      ay /= al;
      az /= al;
      // the neighbour's up and this block's up, both flattened onto the plane across the joint
      let rx = up[i * 3 - 3];
      let ry = up[i * 3 - 2];
      let rz = up[i * 3 - 1];
      const rd = rx * ax + ry * ay + rz * az;
      rx -= ax * rd;
      ry -= ay * rd;
      rz -= az * rd;
      const rl = len3(rx, ry, rz);
      const cx = up[i * 3];
      const cy = up[i * 3 + 1];
      const cz = up[i * 3 + 2];
      const cd = cx * ax + cy * ay + cz * az;
      let ux = cx - ax * cd;
      let uy = cy - ay * cd;
      let uz = cz - az * cd;
      const ul = len3(ux, uy, uz);
      if (rl < 1e-3 || ul < 1e-3) continue;
      rx /= rl;
      ry /= rl;
      rz /= rl;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const ang = Math.acos(U.clamp(rx * ux + ry * uy + rz * uz, -1, 1));
      const lim = U.lerp(T.bodyTwist, T.bodyTwistTail, (i - 1) / (SEG - 2));
      if (ang <= lim) continue;
      // turn the neighbour's up toward this block's by `lim` about the spine
      const sg = (ry * uz - rz * uy) * ax + (rz * ux - rx * uz) * ay + (rx * uy - ry * ux) * az >= 0 ? 1 : -1;
      const c = Math.cos(lim);
      const s = Math.sin(lim) * sg;
      let nx = rx * c + (ay * rz - az * ry) * s + ax * cd;
      let ny = ry * c + (az * rx - ax * rz) * s + ay * cd;
      let nz = rz * c + (ax * ry - ay * rx) * s + az * cd;
      const nl = len3(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      up[i * 3] = nx;
      up[i * 3 + 1] = ny;
      up[i * 3 + 2] = nz;
      u0[i * 3] = nx; // the rate lock of the next frame starts from the limited up
      u0[i * 3 + 1] = ny;
      u0[i * 3 + 2] = nz;
    }
  }

  /** Each block's up may turn only `bodyUpTurn` rad/s: the roll of the body is locked against the trail's normals flipping. */
  _lockUps(dt) {
    const up = this.body.up;
    const u0 = this._bup;
    if (!this._bReady || !(dt > 0)) {
      u0.set(up);
      return;
    }
    const lim = T.bodyUpTurn * dt;
    for (let i = 1; i < SEG; i++) {
      const px = u0[i * 3];
      const py = u0[i * 3 + 1];
      const pz = u0[i * 3 + 2];
      let tx = up[i * 3];
      let ty = up[i * 3 + 1];
      let tz = up[i * 3 + 2];
      const ang = Math.acos(U.clamp(px * tx + py * ty + pz * tz, -1, 1));
      if (ang > lim) {
        // a chord step toward the target, renormalised (the angles are small after the first frame)
        const f = lim / ang;
        tx = px + (tx - px) * f;
        ty = py + (ty - py) * f;
        tz = pz + (tz - pz) * f;
        const l = len3(tx, ty, tz);
        if (l > 1e-6) {
          tx /= l;
          ty /= l;
          tz /= l;
        } else {
          tx = px;
          ty = py;
          tz = pz;
        }
      }
      up[i * 3] = tx;
      up[i * 3 + 1] = ty;
      up[i * 3 + 2] = tz;
      u0[i * 3] = tx;
      u0[i * 3 + 1] = ty;
      u0[i * 3 + 2] = tz;
    }
  }

  /**
   * Lays every block on the wall it is over. The blocks follow the head's trail, which cuts corners: round an outside edge the body
   * ran through the masonry, in an inside corner it hung in the air. Per block: the nearest structural surface sets its height
   * (hug x its scale, eased so nothing pops) and its up vector (blended toward the surface normal), and any solid, the dressing's boxes
   * included, pushes it out to a body radius. The head is untouched (the sim's pursuit, strikes and kills read it only).
   */
  _conformBody(dt) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return;
    const B = this.body;
    const sp = B.spine;
    const up = B.up;
    const near = T.bodyReach;
    const ke = 1 - Math.exp(-T.bodyRate * dt);
    const ku = 1 - Math.exp(-6 * dt);
    const kp = 1 - Math.exp(-T.bodyPushRate * dt);
    const s = this._bs;
    const a = this._ba;
    const lift = this._bodyLift;
    for (let i = 1; i < SEG; i++) {
      let x = sp[i * 3];
      let y = sp[i * 3 + 1];
      let z = sp[i * 3 + 2];
      const list = lv.querySolids(x - near, y - near, z - near, x + near, y + near, z + near, this._bodySolids);
      let dS = Infinity; // nearest structural surface (signed: negative inside)
      let dA = Infinity; // nearest solid of any kind
      for (let q = 0; q < list.length; q++) {
        const b = list[q];
        if (b.active === false || b.kind === 'grate') continue;
        const d = boxSurface(b, x, y, z, this._surf2);
        if (d < dA) {
          dA = d;
          a.nx = this._surf2.nx;
          a.ny = this._surf2.ny;
          a.nz = this._surf2.nz;
        }
        if (d < dS && isStructural(b)) {
          dS = d;
          s.nx = this._surf2.nx;
          s.ny = this._surf2.ny;
          s.nz = this._surf2.nz;
        }
      }
      let want = 0;
      if (dS < Infinity) {
        // height above the surface it should keep: the hug of its scale; the trail's own height is already close, this fixes the corners
        want = this._hug * B.scale[i];
        let err = want - dS;
        // far from the wall (past an edge, across a void) do not drag the block back: only what the trail got wrong is fixed
        err = U.clamp(err, -T.bodyMaxFix, T.bodyMaxFix) * (err > 0 ? 1 : this._stone[i]); // (the neck may stand off the stone, not go into it)
        lift[i * 3] += (s.nx * err - lift[i * 3]) * ke;
        lift[i * 3 + 1] += (s.ny * err - lift[i * 3 + 1]) * ke;
        lift[i * 3 + 2] += (s.nz * err - lift[i * 3 + 2]) * ke;
        x += lift[i * 3];
        y += lift[i * 3 + 1];
        z += lift[i * 3 + 2];
        const w = (1 - U.smoothstep(want + 1.2, want + 3.5, dS)) * this._stone[i]; // near the wall: its normal; far from it: the trail's
        up[i * 3] += (s.nx - up[i * 3]) * ku * w;
        up[i * 3 + 1] += (s.ny - up[i * 3 + 1]) * ku * w;
        up[i * 3 + 2] += (s.nz - up[i * 3 + 2]) * ku * w;
        const ul = len3(up[i * 3], up[i * 3 + 1], up[i * 3 + 2]) || 1;
        up[i * 3] /= ul;
        up[i * 3 + 1] /= ul;
        up[i * 3 + 2] /= ul;
      } else {
        lift[i * 3] *= 1 - ke;
        lift[i * 3 + 1] *= 1 - ke;
        lift[i * 3 + 2] *= 1 - ke;
      }
      // the body radius: nothing of it inside a solid (decor boxes, pillars, ledges); the push is eased (never a jump of a metre in a frame)
      let tpx = 0;
      let tpy = 0;
      let tpz = 0;
      if (dA < Infinity) {
        const r = T.bodyClear * B.scale[i];
        const dNow = dA + lift[i * 3] * a.nx + lift[i * 3 + 1] * a.ny + lift[i * 3 + 2] * a.nz;
        if (dNow < r && dNow > -2 * r) {
          // only a shallow overlap is pushed out (a block deep inside a thick solid is the trail's doing: the head crawls over ledges)
          const push = Math.min(T.bodyMaxFix, r - dNow);
          tpx = a.nx * push;
          tpy = a.ny * push;
          tpz = a.nz * push;
        }
      }
      const bp = this._bpush;
      bp[i * 3] += (tpx - bp[i * 3]) * kp;
      bp[i * 3 + 1] += (tpy - bp[i * 3 + 1]) * kp;
      bp[i * 3 + 2] += (tpz - bp[i * 3 + 2]) * kp;
      x += bp[i * 3];
      y += bp[i * 3 + 1];
      z += bp[i * 3 + 2];
      sp[i * 3] = x;
      sp[i * 3 + 1] = y;
      sp[i * 3 + 2] = z;
    }
  }

  /** Hip, body up and desired foothold for a limb this frame (from the spine). */
  _limbFrame(L) {
    const sp = this.body.spine;
    const upA = this.body.up;
    const i = L.seg;
    let fx = sp[(i - 1) * 3] - sp[(i + 1) * 3];
    let fy = sp[(i - 1) * 3 + 1] - sp[(i + 1) * 3 + 1];
    let fz = sp[(i - 1) * 3 + 2] - sp[(i + 1) * 3 + 2];
    let fl = len3(fx, fy, fz);
    if (fl < 1e-6) {
      fx = this.hx;
      fy = this.hy;
      fz = this.hz;
      fl = 1;
    }
    fx /= fl;
    fy /= fl;
    fz /= fl;
    // Body up, orthogonalised against the spine.
    let ux = upA[i * 3];
    let uy = upA[i * 3 + 1];
    let uz = upA[i * 3 + 2];
    const ud = ux * fx + uy * fy + uz * fz;
    ux -= fx * ud;
    uy -= fy * ud;
    uz -= fz * ud;
    let ul = len3(ux, uy, uz);
    if (ul < 1e-4) {
      // Spine parallel to the normal: any perpendicular.
      ux = Math.abs(fy) < 0.9 ? 0 : 1;
      uy = Math.abs(fy) < 0.9 ? 1 : 0;
      uz = 0;
      const d2 = ux * fx + uy * fy + uz * fz;
      ux -= fx * d2;
      uy -= fy * d2;
      uz -= fz * d2;
      ul = len3(ux, uy, uz) || 1;
    }
    ux /= ul;
    uy /= ul;
    uz /= ul;
    // right = forward × up
    const rx = (fy * uz - fz * uy) * L.side;
    const ry = (fz * ux - fx * uz) * L.side;
    const rz = (fx * uy - fy * ux) * L.side;
    const w = 0.62 * this.body.scale[i];
    L.u.x = ux;
    L.u.y = uy;
    L.u.z = uz;
    L.hip.x = sp[i * 3] + rx * w + ux * 0.1;
    L.hip.y = sp[i * 3 + 1] + ry * w + uy * 0.1;
    L.hip.z = sp[i * 3 + 2] + rz * w + uz * 0.1;
    const R = L.reach;
    const down = this._hug + 0.4;
    L.d.x = L.hip.x + rx * R * 0.6 + fx * R * L.fwd - ux * down;
    L.d.y = L.hip.y + ry * R * 0.6 + fy * R * L.fwd - uy * down;
    L.d.z = L.hip.z + rz * R * 0.6 + fz * R * L.fwd - uz * down;
  }

  _updateLimbs(dt, player) {
    const limbs = this.body.limbs;
    const sp = this.speed;
    const stepDur = U.clamp(0.3 - sp * 0.009, 0.1, 0.3);
    const maxStepping = sp > 8 ? 5 : 3; // a surging body moves more legs at once
    let stepping = 0;
    for (let i = 0; i < limbs.length; i++) if (limbs[i].step >= 0) stepping++;
    for (let i = 0; i < limbs.length; i++) {
      const L = limbs[i];
      this._limbFrame(L);
      if (L.step >= 0) {
        L.step += dt / L.dur;
        if (L.step >= 1) {
          L.step = -1;
          L.lift = 0;
          L.foot.x = L.t.x;
          L.foot.y = L.t.y;
          L.foot.z = L.t.z;
          L.planted = true;
          stepping--;
          const dd = len3(player.x - L.foot.x, player.y - L.foot.y, player.z - L.foot.z);
          this._emitStep(L.foot.x, L.foot.y, L.foot.z, U.clamp(0.3 + sp / 28, 0.25, 1) * L.weight, dd, false);
        } else {
          const s = L.step;
          const e = s * s * (3 - 2 * s);
          const lift = Math.sin(Math.PI * s) * 1.1 * (0.6 + 0.4 * L.weight);
          L.lift = Math.sin(Math.PI * s);
          L.foot.x = U.lerp(L.o.x, L.t.x, e) + L.u.x * lift;
          L.foot.y = U.lerp(L.o.y, L.t.y, e) + L.u.y * lift;
          L.foot.z = U.lerp(L.o.z, L.t.z, e) + L.u.z * lift;
        }
        continue;
      }
      const partnerBusy = limbs[L.partner] && limbs[L.partner].step >= 0;
      if (L.planted) {
        const da = len3(L.foot.x - L.hip.x, L.foot.y - L.hip.y, L.foot.z - L.hip.z);
        const dd = len3(L.foot.x - L.d.x, L.foot.y - L.d.y, L.foot.z - L.d.z);
        if (da > L.reach * 1.5) {
          // Torn free (teleport / violent lunge): re-grip without a sound.
          if (this._findGrip(L)) {
            L.foot.x = L.t.x;
            L.foot.y = L.t.y;
            L.foot.z = L.t.z;
          } else {
            L.planted = false;
          }
        } else if ((da > L.reach * 1.02 || dd > L.reach * 0.6) && stepping < maxStepping && (!partnerBusy || da > L.reach * 1.15)) {
          if (this._findGrip(L)) {
            this._beginStep(L, stepDur);
            stepping++;
          } else {
            L.planted = false;
          }
        }
      } else {
        // Free limb: reaches and gropes toward structure, swaying.
        const sw = Math.sin(this._t * 2.3 + L.sway) * 0.9;
        const k = 1 - Math.exp(-7 * dt);
        L.foot.x += (L.d.x + L.u.x * (sw + 1.2) - L.foot.x) * k;
        L.foot.y += (L.d.y + L.u.y * (sw + 1.2) - L.foot.y) * k;
        L.foot.z += (L.d.z + L.u.z * (sw + 1.2) - L.foot.z) * k;
        L.gripTimer -= dt;
        if (L.gripTimer <= 0) {
          L.gripTimer = 0.15 + this._rand() * 0.2;
          if (stepping < maxStepping && this._findGrip(L)) {
            this._beginStep(L, stepDur);
            stepping++;
          }
        }
      }
    }
  }

  _beginStep(L, dur) {
    L.o.x = L.foot.x;
    L.o.y = L.foot.y;
    L.o.z = L.foot.z;
    L.step = 0;
    L.dur = dur * (0.85 + this._rand() * 0.3);
    L.planted = false;
  }

  /** Finds a foothold on a nearby active solid (closest to the desired point, within reach). */
  _findGrip(L) {
    const lv = this.level;
    if (!lv || typeof lv.querySolids !== 'function') return false;
    const r = L.reach;
    const q = r * 0.8;
    const list = lv.querySolids(L.d.x - q, L.d.y - q, L.d.z - q, L.d.x + q, L.d.y + q, L.d.z + q, this._grip);
    const o = this._surf2;
    const r2 = r * r;
    let best = Infinity;
    let bx = 0;
    let by = 0;
    let bz = 0;
    let bnx = 0;
    let bny = 0;
    let bnz = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.active === false) continue;
      const d = Math.abs(boxSurface(s, L.d.x, L.d.y, L.d.z, o));
      if (d >= best) continue;
      const ax = o.x - L.hip.x;
      const ay = o.y - L.hip.y;
      const az = o.z - L.hip.z;
      if (ax * ax + ay * ay + az * az > r2) continue;
      best = d;
      bx = o.x;
      by = o.y;
      bz = o.z;
      bnx = o.nx;
      bny = o.ny;
      bnz = o.nz;
    }
    if (best === Infinity) return false;
    // Hooks bite a little into the masonry; jitter keeps the gait irregular.
    const j = 0.35;
    L.t.x = bx + (this._rand() - 0.5) * j * (1 - Math.abs(bnx)) - bnx * 0.12;
    L.t.y = by + (this._rand() - 0.5) * j * (1 - Math.abs(bny)) - bny * 0.12;
    L.t.z = bz + (this._rand() - 0.5) * j * (1 - Math.abs(bnz)) - bnz * 0.12;
    return true;
  }

  _updateCrown(dt) {
    const st = this.state;
    let glowTarget = GLOW[st] || 0.2;
    let unfurl = UNFURL[st] || 0.9;
    const a = this.attack;
    const windup = st === S.ATTACK && a.phase === 'windup';
    if (windup) glowTarget = 1;
    if (st === S.BURST && this._snapping() && this.stateTime < this.k.snap) {
      // The snap: the crown flares wide and the pits blaze before it surges.
      glowTarget = 1;
      unfurl = 1.45;
    }
    const fl = this.sense.flare; // MASON_SIGHT.md: the notice beat, the red eyes flare
    if (fl > 0) {
      glowTarget = Math.max(glowTarget, fl);
      unfurl = Math.max(unfurl, 1 + 0.4 * fl);
    }
    const k = dt > 0 ? 1 - Math.exp(-6 * dt) : 1;
    this._glow += (glowTarget - this._glow) * k;
    this._unfurl += (unfurl - this._unfurl) * k;
    // Wind-up: the crown rears back and trembles before the lunge (telegraph).
    let rear = 0;
    let lunge = 0;
    if (st === S.ATTACK && a.phase) {
      if (a.phase === 'windup') {
        const wk = U.clamp(a.t / Math.max(a.windup, 0.05), 0, 1);
        rear = this._rearMax * Math.sin(wk * Math.PI * 0.5);
        lunge = wk * 0.8;
      } else if (a.phase === 'strike') lunge = 1;
      else lunge = 1 - U.clamp(a.t / T.postStrike, 0, 1);
    } else if (this.victory && this.victory.phase === 'slam') {
      // Two blows on the bars (slam t 0 and 0.9 s): it draws back between them.
      const vt = this.victory.t;
      lunge = vt < 0.9 ? 1 - 0.6 * Math.sin((Math.PI * vt) / 0.9) : 1;
    }
    // (eased: the crown used to jump a metre in one frame at the end of every wind-up)
    this._rear = this.v || !(dt > 0) ? rear : this._rear + (rear - this._rear) * (1 - Math.exp(-dt * (this._neck > 0 ? 34 : 13)));
    this._lunge += (lunge - this._lunge) * (dt > 0 ? 1 - Math.exp(-14 * dt) : 1);
    const jt = st === S.ATTACK ? 1 : st === S.BURST ? 0.55 : 0;
    this._jitter += (jt - this._jitter) * k;
    if (this.inPlay || this.sighting) {
      // Keep the crown origin in sync with the rear-back.
      const sp = this.body.spine;
      const more = this._rear - this._rearIn;
      sp[0] -= this.hx * more;
      sp[1] -= this.hy * more;
      sp[2] -= this.hz * more;
    }
  }

  _writeBodyFlags() {
    const B = this.body;
    const t = this._t;
    B.time = t;
    B.visible = this.active && (this.inPlay || !!this.sighting);
    const listenPulse = this.listening ? 0.75 + 0.25 * Math.sin(t * 3.2) : 1;
    const strobe = this.state === S.ATTACK ? 0.8 + 0.2 * Math.sin(t * 38) : 1;
    B.glow = U.clamp(this._glow * listenPulse * strobe, 0, 1);
    B.listen = this.listening ? 0.5 + 0.5 * Math.sin(t * 3.2) : 0;
    B.frondOpen = U.clamp((this._unfurl - 0.4) / 1.2, 0, 1);
    B.lunge = U.clamp(this._lunge, 0, 1);
    B.jitter = U.clamp(this._jitter, 0, 1);
    const h = B.head;
    h.x = B.spine[0];
    h.y = B.spine[1];
    h.z = B.spine[2];
    h.fx = this.hx;
    h.fy = this.hy;
    h.fz = this.hz;
    // Dorsal up: the clinging normal, orthogonalised against the facing, kept continuous (_headUp).
    this._headUp();
    h.ux = this._upx;
    h.uy = this._upy;
    h.uz = this._upz;
    const f = B.focus;
    f.x = this._px;
    f.y = this._py;
    f.z = this._pz;
    f.amount = FOCUS[this.state] || 0;
  }

  // ===========================================================================
  // Events & audio
  // ===========================================================================

  _emit(type, payload) {
    if (!this.active || !this.bus) return;
    if (this.v) {
      // variants share the Mason's sound / haptic / caption hooks, tagged so they can pitch up; no sightings or distant calls
      if (type === 'creature:sighting' || type === 'creature:call') return;
      payload.skit = true;
    }
    if (!this.v) payload.deep = this.deep;
    this.bus.emit(type, payload);
  }

  _emitStep(x, y, z, intensity, distance, force) {
    if (!this.v && this.pattern.silent) return; // MASON_PATTERN.md: over you, not a sound
    if (!force && this._stepCd > 0) return;
    this._stepCd = T.stepInterval;
    this._emit('creature:step', { x, y, z, intensity: U.clamp(this.v ? intensity * 0.6 : intensity, 0, 1), distance });
  }

  _updateAudio(player) {
    const a = this.audio;
    a.state = this.state;
    if (!this.active) {
      this._quiet();
      return;
    }
    a.x = this.x;
    a.y = this.y;
    a.z = this.z;
    a.distance = player ? this.distance : FAR;
    // Agitation (not distance-attenuated: the audio engine applies distance itself).
    const mv = this.inPlay ? U.clamp(this.speed / (this.k.burst * 1.1), 0, 1) : this.sighting ? 0.25 : 0.05;
    a.movement = mv;
    a.intensity = U.clamp((AGITATION[this.state] || 0.2) * (0.75 + 0.25 * mv) + this.nearMiss * 0.2, 0, 1);
    if (!this.v && this.pattern.silent) {
      a.movement = 0;
      a.intensity = 0;
    }
  }
}

Creature3D.STATES = S;
Creature3D.TUNING = T;
Creature3D.MODES = MODES;
Creature3D.SEG = SEG;
