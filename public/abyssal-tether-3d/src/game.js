/* ABYSSAL TETHER 3D — game.js
 * Game3D: the integrator for the WebXR / desktop build. It owns the
 * renderer.setAnimationLoop loop (required for XR) and the state machine
 *
 *   menu (attract) → playing ⇄ paused → dead → respawn / restart → victory
 *
 * builds a run from a difficulty preset, steps the fixed-rate physics with
 * render interpolation, moves the player rig (XR: the room follows the body;
 * desktop: the camera sits at the body's eyes), tracks sections /
 * checkpoints / hints / triggers / the goal, routes bus events into feedback
 * (haptics, flash and fade — never camera shake, which is poison in VR) and
 * exposes the window.AT3D debug API used by automated tests.
 *
 * Robustness: the core (level + physics) is required. Every other subsystem
 * is loaded with a dynamic import and constructed inside try/catch; a module
 * that fails to load, construct or keeps throwing is replaced by a stand-in
 * (null objects, a minimal three.js renderer, a minimal desktop input), so a
 * broken teammate module never blocks play.
 *
 * Performance: no allocation in the per-frame path (scratch objects are
 * reused, closures are only created for rare calls).
 */

import * as THREE from 'three';
import { CONFIG, DIFFICULTY, SETTINGS_DEFAULTS, U, EventBus, Storage, eyeAboveBody, sanitizeHeightSettings, sanitizeUxSettings, dresserMode as dresserModeOf } from './sim/config3d.js';
import { makeSnapState, snapTurnStep, SNAP_FULL_RATE } from './ui/uxLogic.js';
import { Player3D, TetherSystem, Physics3D, HANDS } from './sim/physics3d.js';
import { Inventory3D, ITEM, ITEM_NAMES, lanternLevel as lanternLevelOf } from './sim/inventory3d.js';
import { OpeningCinematic, GRACE as OPENING_GRACE, SKIP_HOLD as OPENING_SKIP_HOLD, WAKE_AT as OPENING_WAKE } from './sim/openingCinematic.js'; // THE LANTERN: the opening cinematic (render/openingView.js, audio/openingSfx.js)
import { DeathScene } from './sim/deathScene.js'; // the death scenes: the collapse + the eyelids, the Mason eating you (render/deathOverlay.js)
import { WristVitals } from './render/wristVitals.js'; // the big health badge on the left wrist (VR)
import { WristMap } from './sim/wristMap.js'; // the watch on the right wrist: raise it (or press M) and a 3D hologram of the descent blooms
import { WristComputer } from './render/wristComputer.js';
import { FallPose } from './render/fallPose.js'; // the body's free-fall pose (weight + the desktop hands' flail)
import { RopePull } from './sim/ropePull.js'; // VR: drawing a hand back from its anchor reels the line in (the body is pulled forward)
import { SetPiecesView } from './render/setPieces.js'; // SET_PIECES.md: the furniture of both chapters (altars, tombs, stores, statues)
import { RemainsView } from './render/remainsView.js'; // skeletons (bones.glb) and old blood (blood_atlas.png) through Chapter I
import { WaterView } from './render/waterView.js'; // water falling down the wall faces, streams over the ledges, mist at the foot (Chapter I)
import { nearestWater } from './sim/waterPlan.js';
import { Roaches } from './sim/roaches.js'; // the SWARM skitterlings: tiny harmless red cockroaches near you, out of camera (plans/SKITTERLINGS.md)
import { RoachView } from './render/roachView.js'; // ... one InstancedMesh, one draw call
import { SkitterlingView } from './render/skitterlingView.js'; // the HUNTER skitterlings: the same red cockroach, bigger (plans/SKITTERLINGS.md)
import { VistaWind } from './sim/vistaWind.js'; // wind whooshing where there is scenery to look at (the S4 catwalk, the big caverns) + a little more haze there
import { Jetpack3D, JET } from './sim/jetpack3d.js'; // the jetpack: both triggers while falling = a brief burst (low fuel, rare cans, no refill on death)
import { Knocker3D, KNOCKER, startCount as knockerStart, throwVelocity as knockerThrowVel, vrThrowVelocity as knockerVrVel, predictArc as knockerArc } from './sim/knocker3d.js'; // THE KNOCKER: the thrown clockwork decoy the Mason answers
import { Holster3D } from './sim/holster3d.js'; // the rope guns in a holster on each hip (walk 20 % slower with one out)
import { NightVision3D, depthDarknessAt, lanternFadeAt } from './sim/nightVision3d.js'; // the night vision goggles + the dark that is made on purpose
import { Pickups3D } from './sim/pickups3d.js';
import { Objectives3D } from './sim/objectives3d.js';
import { SplitClock, medalFor } from './sim/splits3d.js';
import { PAR_3D } from './data/par-3d.js';
import { ropeHaptic } from './audio/dsp3d.js';
import { swingLagTarget, stepSwingLag } from './render/swingLag.js';
import { ObjectiveHint } from './sim/objectiveHint.js';
import { CatchMoment } from './sim/catch3d.js'; // THE CATCH: the hit-stop on a lifesaving rope bite
import { Flow3D, FLOW } from './sim/flow3d.js'; // SWING CHAINS: line-to-line transfers in the air
import { RunHighlights } from './sim/runHighlights.js'; // RUN HIGHLIGHTS: the run's best moments for the death / victory cards
import { ObjectiveHintView } from './render/objectiveHintView.js';
import { GhostRecorder, loadGhost, saveGhost, clearGhost, decodeGhost, GhostPlayer, ghostKey } from './meta/ghost.js'; // the GHOST LANTERN of your best run
import { GhostView } from './render/ghostView.js';
import { PuzzleFocusGlue } from './puzzleFocusGlue.js'; // PUZZLE FOCUS: a glance + a line at every puzzle (plans/PUZZLE_FOCUS.md)
import { ItemCardGlue } from './itemCardGlue.js'; // ITEM CARDS: the name card over the collectible you look at (plans/ITEM_CARDS.md)
import { ChaseGlue } from './chaseGlue.js'; // THE CHASE ARC: a Mason chase's heartbeat and release (plans/CHASE_ARC.md)
import { FreshMarks } from './freshMarks.js'; // DECALS.md: craters, broken stone, claw marks the run leaves
import { OozeGlue } from './oozeGlue.js'; // MASON_BLOOD.md: what runs from the Mason's mouth
import { MasonAttackGlue } from './masonAttackGlue.js'; // MASON SNAKE ATTACK: the cobra pose, the light flare, the sounds (plans/MASON_SNAKE_ATTACK.md)
import { LanternHoodGlue } from './lanternHoodGlue.js'; // THE HOOD: cover the lantern, the Mason stops seeing you (plans/LANTERN_HOOD.md)
import { HitFeedbackGlue } from './hitFeedbackGlue.js'; // HIT FEEDBACK: the red punch, the ring, the fall and the slow get-up (plans/HIT_FEEDBACK.md)
import { TrialGlue } from './trialGlue.js'; // SECTION TRIALS: practise one section (plans/SECTION_TRIALS.md)
import { newTrial, trialSeed } from './meta/trials.js';
import { TetherGlue } from './tetherGlue.js'; // TETHERS.md: tie one thing to another (the Mason to a wall)
import { LooseGlue } from './looseGlue.js'; // LOOSE_OBJECTS.md: crates, barrels, urns with a weight
import { WeaponGlue, weaponDebug } from './weaponGlue.js'; // THE SOLDIERS' WEAPONS: the grenade + the service revolver (plans/SOLDIER_WEAPONS.md)
import { HintWave, hintWaveEnabled, ladderScale } from './sim/hintWave.js'; // THE GOLDEN MARK's blip wave when stuck long (stage 2 / 3 above the 20 s mark)
import { applyPing, originGlow } from './render/hintWaveView.js';
import { HINT_BLIP_ID, HINT_BLIP_EVENT, HINT_BLIP_RECIPE, hintBlipRoute } from './audio/hintWaveSfx.js';
import { sectorOf } from './ui/captions.js';
import { ReleaseGuide } from './render/releaseGuide.js';
import { speedFovTarget, stepSpeedFov } from './render/speedFov.js';
import { maxPixelRatio } from './platform/deviceProfile.js';
import { LOADPROF_ON, lpAttachGame, lpAttachRenderer, lpMark } from './platform/loadProfile.js'; // ?loadprof=1 only (LOADING_OPTIMIZATION.md)
import { LOADOPT } from './render/levelBuildFast.js';
import { PlayerHits } from './sim/playerHits.js'; // MASON STRIKES: a hit costs 30 % / 10 % and knocks you down (game.knock)

const C = CONFIG;
// LEVEL_FUN_PLAN P3: on a screen the lantern rides the view: the probe is the point of the view ray (at most this far out)
// nearest a cold lamp (Objectives3D checks the lamp's radius).
const PROBE_RAY = 2.5;
const _probeV = new THREE.Vector3();
const _probeD = new THREE.Vector3();
const _dcV = new THREE.Vector3(); // death scene scratch (camera position / direction)
const _dcW = new THREE.Vector3();

// -----------------------------------------------------------------------------
// Tuning (seconds / metres unless noted)
// -----------------------------------------------------------------------------
const DEATH_PANEL_DELAY = 0.6; // death → death panel (and earliest respawn input)
const FREE_CHAPTER_FALLBACK = 2; // chapters I and II are the free game while the entitlement module is missing (platform/entitlement.js FREE_CHAPTER)
const VICTORY_DELAY = 2.8; // goal reached → victory panel (the gate slam plays out)
const HINT_DEFAULT_SECONDS = 6;
const HINT_GAP = 3.2; // a hint stays at least this long before a queued one replaces it
const HINT_QUEUE_MAX = 3;
const ATTRACT_SPEED = 3.2; // menu camera descent (m/s)
const ATTRACT_FADE_OUT = 1.6;
const ATTRACT_FADE_IN = 2.0;
const ATTRACT_EYE = eyeAboveBody(); // attract camera height above the path: a standing person's eyes (1.62 m above the feet)
const ATTRACT_STEP = 1; // attract path sample spacing (m of descent)
const ATTRACT_CLEAR = 0.7; // free radius the attract camera keeps around itself
const ATTRACT_MAX_SLIDE = 0.8; // max sideways drift per metre of descent
const DEATH_FADE_MAX = 0.9; // VR: near-black around the head
const PAUSE_FADE = 0.45; // dim the world behind the pause panel (VR readability)
const VICTORY_FADE = 0.4;
const RESPAWN_FADE = 0.95;
const START_FADE = 1;
const RESTART_FADE = 0.7;
const FADE_IN_RATE = 1.5; // fade units per second when clearing
// The head is free of the body (XR: lean / step in the room) and sits 1.24 m above the sphere centre (1:1 height), so
// it can meet an overhang the body passes under. Within HEAD_CLEAR of a solid the view starts to fade, black by
// HEAD_BLACK: the near plane is 0.05 m and each eye sits 0.032 m off the head centre, so geometry within ~0.09 m of
// the head can cut the near plane. A wall never opens onto the void outside the level or the predator behind it.
// The head-clearance audit (tools/abyssal-tether-3d/verify/headclear.mjs) keeps every route ≥ 0.25 m clear of it.
const HEAD_CLEAR = 0.2;
const HEAD_BLACK = 0.1;
const HEAD_FADE_IN = 10; // fade units per second while entering geometry
const HEAD_FADE_OUT = 4;
const XR_BLUR_GRACE = 3; // ignore window blur this long after an XR session starts (Quest focus juggling)
const XR_RECENTRE_FRAMES = 3; // wait for a few posed XR frames before reading the head pose
const TENSION_HAPTIC_PERIOD = 0.12;
const CREATURE_HAPTIC_RANGE = 30;
const FAULT_LOG_LIMIT = 3;
const RENDER_FAULT_SWAP = 20; // consecutive renderer failures before the fallback renderer takes over
const FATAL_FRAME_ERRORS = 90;
const MAX_DEBUG_STEP_FRAMES = 60 * 600;
const BOOT_ASSET_TIMEOUT = 4000; // ms to wait for the texture manifest before building the level view
const LOADING_DRESS_MS = 4; // ms of the level's dressing job per loading-scene frame (LOADING_OPTIMIZATION.md)
const LEVEL_CACHE_WAIT_MS = 4000; // the level build waits this long at most for a cached dressed level being read (LOADING_OPTIMIZATION.md)

const KIT_URL = new URL('../assets/models/mason_kit.glb', import.meta.url).href;
const RIG_URL = new URL('../assets/models/mason_rig.glb', import.meta.url).href;
// The Mason's LOD0 -> LOD1 switch (nearest spine point -> camera, m; MasonRigView keeps LOD0 until it is 5 m closer again). Owner's
// rule: the full mesh whenever it is close. On Quest LOD0 (63 k tris x 2 eyes = 127 k stereo, skinned) is kept within 20-25 m only,
// LOD1 (~23 k) beyond, where the haze has already eaten the fine carving (perf pass, Quest budget harness: S6 + the Mason at 30 m
// 383 k -> 293 k stereo triangles; past the fog only its glow mesh draws, MasonRigView fogHide). Desktop (high) keeps LOD0 at every
// distance. Quest 12 (was 25): the Mason up close cost 381 k stereo triangles in S6 (budget 350 k); 12-25 m away it now draws LOD1 (-80 k).
// The hunter skitterlings are red cockroaches now (render/skitterlingView.js: 156 / 27 triangles, <= 2 calls for all of them, its own LOD table).
const CREATURE_LOD = { low: 4, quest: 0, high: Infinity }; // Quest: LOD1 at every range (two eyes x 64 k is a third of the frame; side by side they differ only within 3 m)
const TEXTURE_MANIFEST_URL = new URL('../assets/textures/manifest.json', import.meta.url).href;

/** Optional subsystem modules (dynamic imports; a missing/broken file → stand-in). */
const MODULES = {
  level: './sim/level3d.js',
  levelData: './data/level-data-3d.js',
  chapter2Glue: './chapter2Glue.js', // CHAPTER II's director, lamps, Mere and Ushers (render + sim): loaded with the late modules, used only by Chapter II
  chapter2Data: './data/chapter2-data.js', // CHAPTER II · LAMPHOLD (the graybox, plans/CHAPTER_II_PLAN.md): loaded only for ?chapter=2
  creature: './sim/creature3d.js',
  skitter: './sim/skitter3d.js',
  dresser: './sim/dresser3d.js', // THE DRESSER (hunts only while you are whole; docs/abyssal-tether-3d/plans/DRESSER.md)
  holdfast: './sim/holdfast3d.js', // THE HOLDFAST (the wall holds your hand; docs/abyssal-tether-3d/plans/CREATURE_PACING.md)
  threat: './sim/threat3d.js',
  renderer: './render/renderer3d.js',
  creatureView: './render/creatureView.js',
  masonRigView: './render/masonRigView.js',
  handsView: './render/handsView.js',
  healthFx: './render/healthFx.js',
  openingView: './render/openingView.js', // the opening cinematic's picture (the hero lantern, the title, the letterbox)
  nightVisionView: './render/nightVisionView.js', // the goggles' picture: a green tint + a glow, two head-locked triangles
  bodyView: './render/bodyView.js',
  pickupsView: './render/pickupsView.js',
  jetpackView: './render/jetpackView.js', // the fuel cans + the flame
  knockerView: './render/knockerView.js', // THE KNOCKER in the world (one instanced mesh) + its aim arc
  tethersView: './render/tethersView.js', // TETHERS.md: the ropes between things
  weaponView: './render/weaponView.js', // THE SOLDIERS' WEAPONS in the world (one instanced mesh; weaponGlue.js builds it)
  bagFx: './render/bagFx.js',
  climbView: './render/climbView.js',
  dresserView: './render/dresserView.js',
  holdfastView: './render/holdfastView.js',
  comms: './sim/comms3d.js', // EXPEDITION: the radio script, the signal, the restore (docs/abyssal-tether-3d/plans/COMMS.md)
  commsView: './render/commsView.js',
  sceneDetail: './render/sceneDetail.js',
  input: './input/inputManager.js',
  ui: './ui/ui3d.js',
  audio: './audio/audio3d.js',
  gltf: 'three/addons/loaders/GLTFLoader.js',
  glbLoad: './render/glbLoad.js', // KTX2 loader for the KHR_texture_basisu GLB textures (attachKTX2)
  // WP-RELEASE: platform + meta modules (every one optional; the game plays without them)
  loadingScene: './platform/loadingScene.js',
  resilience: './platform/resilience.js',
  governor: './platform/governor.js',
  entitlement: './platform/entitlement.js',
  save: './meta/save.js',
};
/** Loaded before the first head-tracked frame (bootMinimal); everything else loads behind the loading scene. */
const EARLY_MODULES = ['renderer', 'input', 'loadingScene', 'resilience', 'governor', 'save'];
const LATE_MODULES = Object.keys(MODULES).filter((n) => !EARLY_MODULES.includes(n));
const SAVE_WAIT_MS = 1500; // bootContent waits at most this long for the saved profile
/** Lets queued tasks (XR frame callbacks, input) run between heavy boot steps. */
const yieldToFrames = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Short, original death lines per cause (round-robin by death count). */
const DEATH_MESSAGES = {
  dressed: ['DRESSED. SOMEONE WILL BUILD WITH YOU.', 'Whole bodies make good blocks.', 'Measured, cut and laid. It was you.', 'It dressed the old stone with care.'],
  impact: ['The floor came up faster than the line.', 'Stone keeps no promises.', 'Too far. Too fast.', 'The Underspire caught you. Badly.'],
  hazard: ['The old ironwork was still sharp.', 'The Lanternwrights left their edges keen.', 'Rust and teeth.'],
  fall: ['The dark took all of you.', 'Down past where the light can follow.', 'No line. No floor.'],
  creature: ['It found you.', 'The walls closed their hand.', 'It was never far. Only patient.', 'The structure learned your shape.'],
};

// -----------------------------------------------------------------------------
// Small helpers
// -----------------------------------------------------------------------------
function finiteOr(v, fallback) {
  return typeof v === 'number' && isFinite(v) ? v : fallback;
}

/** Milliseconds since the navigation started (boot timing: VRC.Quest.Performance.3 counts from the launch). */
function nowSinceNav() {
  return typeof performance !== 'undefined' ? Math.round(performance.now()) : 0;
}

/** Save stand-in until meta/save.js is loaded (or when it cannot load): Continue is simply not offered. */
function nullSaveStandIn() {
  return { isNull: true, ready: false, continueInfo: () => null, flush: () => Promise.resolve(false) };
}

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function blankHand() {
  return { aim: null, pressed: false, held: false, released: false, yank: 0 };
}

/** The grip-climbing part of an intent (sim/climb3d.js): grab per hand, desktop climb axes + view axes, palm points. */
const NV_DARK_EV = Object.freeze({}); // TUTORIAL v2: 'nv:dark' (the first time the shaft is too dark for the lantern alone)

function blankClimb() {
  const hand = () => ({ ok: false, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 });
  return { vr: false, grab: { left: false, right: false }, fwd: 0, side: 0, rx: 1, rz: 0, fx: 0, fz: -1, hands: { left: hand(), right: hand() } };
}

/** An intent in the contract §2 shape with everything idle. */
export function blankIntent() {
  return {
    move: { x: 0, z: 0 },
    reel: 0,
    jumpPressed: false,
    brake: false,
    turnRate: 0,
    hands: { left: blankHand(), right: blankHand() },
    pausePressed: false,
    restartPressed: false,
    confirmPressed: false,
    backPressed: false,
    nvPressed: false,
    holsterPressed: false,
    jetPressed: false,
    mapPressed: false,
    ui: { ray: null, click: false },
    bag: { slot: -1, use: false, cycle: 0, cancel: false, vr: null },
    tether: { pressed: false, held: false, released: false, reel: false, cut: false }, // TETHERS.md
    knocker: { pressed: false, held: false, released: false }, // THE KNOCKER's key (desktop G / touch KNOCK)
    climb: blankClimb(),
  };
}

const EDGE_KEYS = ['jumpPressed', 'pausePressed', 'restartPressed', 'confirmPressed', 'backPressed', 'nvPressed', 'holsterPressed', 'jetPressed', 'mapPressed'];

/**
 * A view of the main bus for per-run objects (creature, tethers, physics):
 * emits go to the shared bus, but subscriptions made through it are
 * remembered so the whole scope detaches when the run objects are replaced.
 */
function scopedBus(bus) {
  const offs = [];
  const scope = Object.create(bus);
  scope.on = function (type, fn) {
    const off = bus.on(type, fn);
    offs.push(off);
    return off;
  };
  scope.clear = function () {
    scope.dispose();
  };
  scope.dispose = function () {
    for (let i = 0; i < offs.length; i++) offs[i]();
    offs.length = 0;
  };
  return scope;
}

/** `?hunt=always` turns the Mason's hunt gate off (it hunts regardless of the player's health: tests, captures, debugging). */
function huntAlways() {
  try {
    return typeof location !== 'undefined' && /[?&]hunt=always/.test(location.search || '');
  } catch {
    return false;
  }
}

/** MASON_SIGHT.md: `?sight=off` turns the Mason's sight-chase and the near no-recovery rule off (the e2e and the route bots); the knocker decoy still works. */
function sightOff() {
  try {
    return typeof location !== 'undefined' && /[?&]sight=off\b/.test(location.search || '');
  } catch {
    return false;
  }
}

/**
 * THE DRESSER: `?dresser=off` disables it (sim and view); `?dresser=always` turns its health gate off (it hunts whatever your
 * health: captures, tests). `?hunt=always` (the Mason ungated: the e2e and the capture tools) leaves the Dresser out unless a
 * `dresser=` flag asks for it, so those tools keep the world they were written for. Returns 'off' | 'always' | 'on'.
 */
function dresserMode() {
  try {
    return dresserModeOf(typeof location !== 'undefined' ? location.search || '' : '');
  } catch {
    return 'on';
  }
}

/** `?dressermodel=procedural` keeps THE DRESSER's procedural model (no dresser.glb: before / after captures, debugging). */
function dresserGlbOff() {
  try {
    return typeof location !== 'undefined' && /[?&]dressermodel=procedural\b/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?comms=off` turns the Expedition layer off (the radio, the subtitles, the signal bars, the restore overlay): tests, captures. */
function commsOff() {
  try {
    return typeof location !== 'undefined' && /[?&]comms=off\b/.test(location.search || '');
  } catch {
    return false;
  }
}

/**
 * THE HOLDFAST: `?holdfast=off` disables it (sim and view; the climb studs come back on its patches). `?hunt=always` (the e2e and the
 * capture tools) leaves it out unless `holdfast=on` asks for it (the same rule as sim/holdfast3d.js holdfastMode). 'off' | 'on'.
 */
function holdfastMode() {
  try {
    const q = typeof location !== 'undefined' ? location.search || '' : '';
    const m = /[?&]holdfast=(off|on)\b/.exec(q);
    if (m) return m[1];
    return /[?&]hunt=always\b/.test(q) ? 'off' : 'on';
  } catch {
    return 'on';
  }
}

/** `?intro=off` skips the opening cinematic (tests, captures; the setting Opening cinematic does the same for a player). */
function introOff() {
  try {
    return typeof location !== 'undefined' && /[?&]intro=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?hitstop=off` turns THE CATCH's hit-stop off (sim/catch3d.js; the e2e bots); Settings › Rope › Catch pause (settings.hitStop) does the same for a player. */
function hitstopOff() {
  try {
    return typeof location !== 'undefined' && /[?&]hitstop=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?holster=off` keeps both rope guns in the hands at the old walk speed (the bots, tests, captures). */
/** `?jet=off` leaves the jetpack out (the route bots / e2e descent that must not light it by a stray press). */
function jetOff() {
  try {
    return typeof location !== 'undefined' && /[?&]jet=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?knocker=off` leaves THE KNOCKER out (none carried, none in the supplies, G does nothing): the route bots / e2e. */
function knockerOff() {
  try {
    return typeof location !== 'undefined' && /[?&]knocker=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?wind=off` leaves the vista wind out. */
function windOff() {
  try {
    return typeof location !== 'undefined' && /[?&]wind=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?water=off` leaves the falling water out. */
function waterOff() {
  try {
    return typeof location !== 'undefined' && /[?&]water=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?sets=off`: the set pieces are not drawn (they still stand in the way). */
function setsOff() {
  try {
    return typeof location !== 'undefined' && /[?&]sets=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?remains=off` leaves the skeletons and the blood out. */
function remainsOff() {
  try {
    return typeof location !== 'undefined' && /[?&]remains=off/.test(location.search || '');
  } catch {
    return false;
  }
}

function holsterOff() {
  try {
    return typeof location !== 'undefined' && /[?&]holster=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/**
 * `?freeattach=off` brings back the authored ring-only level: every traversal ring and hook, the hook biting only those (the route
 * bots of the e2e descent and the verify harness play that level; also an A/B for the free-attach feel).
 */
/** `?chapter=2` plays Chapter II · LAMPHOLD (the graybox, data/chapter2-data.js); anything else is Chapter I. */
export function chapterFromUrl() {
  try {
    const m = typeof location !== 'undefined' ? /[?&]chapter=(\d)\b/.exec(location.search || '') : null;
    return m && Number(m[1]) === 2 ? 2 : 1;
  } catch {
    return 1;
  }
}

function freeAttachOff() {
  try {
    return typeof location !== 'undefined' && /[?&]freeattach=(off|0)\b/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?hints=off` disables the 20-second trigger highlight (tests, captures). */
function hintsOff() {
  try {
    return typeof location !== 'undefined' && /[?&]hints=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** `?skitter=off` disables the skitterlings (sim and views). */
function skitterOff() {
  try {
    return typeof location !== 'undefined' && /[?&]skitter=off/.test(location.search || '');
  } catch {
    return false;
  }
}

/** Copy of a difficulty preset whose creature never enters play (menu attract). */
function inactiveDiff(diff) {
  return Object.assign({}, diff, { creature: Object.assign({}, diff.creature, { enabled: false }) });
}

/** Yaw (rotation about +Y, three.js convention: 0 looks down −Z) of a quaternion's forward axis. */
const _fwd = new THREE.Vector3();
function yawOfQuaternion(q) {
  _fwd.set(0, 0, -1).applyQuaternion(q);
  if (Math.abs(_fwd.x) < 1e-6 && Math.abs(_fwd.z) < 1e-6) return 0;
  return Math.atan2(-_fwd.x, -_fwd.z);
}

// -----------------------------------------------------------------------------
// Null objects — stand-ins for optional subsystems that failed.
// -----------------------------------------------------------------------------
function nullAudio() {
  return { isNull: true, enabled: false, unlock() {}, setVolume() {}, setPaused() {}, update() {}, stopAll() {} };
}

function nullThreat() {
  return { isNull: true, value: 0, raw: 0, heartRate: 60, beat: 0, beatPulse: 0, reset() {}, update() {} };
}

function nullCreature() {
  const far = -1e6;
  return {
    isNull: true,
    state: 'DORMANT',
    stamina: 1,
    x: 0,
    y: far,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    distance: 1e9,
    active: false,
    lethal: false,
    caughtPlayer: false,
    sighting: null,
    nearMiss: 0,
    listening: false,
    audio: { x: 0, y: far, z: 0, distance: 1e9, intensity: 0, movement: 0, state: 'DORMANT' },
    body: null,
    reset() {},
    setSection() {},
    onRespawn() {},
    onVictory() {},
    update() {},
  };
}

/** Stand-in when the Dresser is off or its module failed: never in play. */
function nullDresser() {
  return {
    isNull: true,
    state: 'DORMANT',
    inPlay: false,
    armed: false,
    hunting: false,
    measuring: false,
    distance: 1e9,
    caughtPlayer: false,
    targetHand: null,
    body: null,
    stats: null,
    reset() {},
    setSection() {},
    onRespawn() {},
    setHp() {},
    setRival() {},
    setView() {},
    update() {},
    destroy() {},
  };
}

/** Stand-in when the Holdfast is off or its module failed: no sites, never holds a hand. */
function nullHoldfast() {
  return {
    isNull: true,
    enabled: false,
    sites: [],
    held: null,
    heldHand: null,
    stats: null,
    reset() {},
    onRespawn() {},
    setSection() {},
    setHp() {},
    setHands() {},
    setInput() {},
    takeDamage() {
      return 0;
    },
    update() {},
    destroy() {},
  };
}

function nullUI() {
  return {
    isNull: true,
    current: null,
    init() {},
    show(name) {
      this.current = name || null;
    },
    update() {},
  };
}

// =============================================================================
// FallbackRenderer3D — a deliberately plain three.js view used only when
// Renderer3D is missing or keeps failing, so the game stays playable. It
// implements the Renderer3D surface (contract §5) with a handful of draw
// calls: one InstancedMesh per object class, two rope lines, target markers,
// a creature stand-in and the death-fade sphere.
// =============================================================================
const FB_KIND_COLORS = {
  wall: 0x2a3034,
  stone: 0x3b4246,
  metal: 0x4a4440,
  bridge: 0x544a3e,
  crumble: 0x5a4632,
  grate: 0x3d4744,
  pillar: 0x343a3d,
};

export class FallbackRenderer3D {
  constructor(container, settings) {
    this.isFallback = true;
    this.settings = settings || {};
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(maxPixelRatio());
    renderer.xr.enabled = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.domElement.className = 'game-canvas';
    container.appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090a);
    this.scene.fog = new THREE.Fog(0x07090a, 5, 70);
    this.baseFov = 70; // desktop fov; resize() restores it after an XR session
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.05, 400);
    this.rig = new THREE.Group();
    this.rig.name = 'rig';
    this.rig.add(this.camera);
    this.scene.add(this.rig);

    this.hemi = new THREE.HemisphereLight(0x9fb4bd, 0x2a221a, 1.4);
    this.scene.add(this.hemi);
    this.lantern = new THREE.PointLight(0xffb066, 30, 30, 1.6);
    this.lantern.position.set(-0.25, 0.1, 0.1);
    this.camera.add(this.lantern);

    // Ropes: one segment per hand.
    const rg = new THREE.BufferGeometry();
    this._ropePos = new Float32Array(12);
    rg.setAttribute('position', new THREE.BufferAttribute(this._ropePos, 3));
    this.ropes = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xe8dcc0 }));
    this.ropes.frustumCulled = false;
    this.scene.add(this.ropes);

    // Target markers (left = cool torus, right = warm octahedron: shape + colour).
    this.targets = {
      left: new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.06, 6, 20), new THREE.MeshBasicMaterial({ color: 0x6fd0c0, fog: false })),
      right: new THREE.Mesh(new THREE.OctahedronGeometry(0.5), new THREE.MeshBasicMaterial({ color: 0xffb060, wireframe: true, fog: false })),
    };
    this.scene.add(this.targets.left, this.targets.right);

    this.creatureMesh = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), new THREE.MeshStandardMaterial({ color: 0x1c1f20, emissive: 0x3a6b62, emissiveIntensity: 0.5 }));
    this.creatureMesh.visible = false;
    this.scene.add(this.creatureMesh);

    // Death / pause fade: a black sphere around the head (works in XR).
    this.fadeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false }),
    );
    this.fadeMesh.renderOrder = 9999;
    this.fadeMesh.visible = false;
    this.camera.add(this.fadeMesh);

    this.levelGroup = null;
    this._solids = null;
    this._anchors = null;
    this._solidState = null;
    this._anchorState = null;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._fog = new THREE.Color();
    this._tmpColor = new THREE.Color();
    this._hand = { x: 0, y: 0, z: 0 };
    this._sectionIndex = -1;
    this.resize();
  }

  setLanternParent(obj) {
    if (!obj || this.lantern.parent === obj) return;
    obj.add(this.lantern);
  }

  buildLevel(level) {
    if (this.levelGroup) {
      this.scene.remove(this.levelGroup);
      this.levelGroup.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    const g = new THREE.Group();
    g.name = 'fallback-level';
    this.levelGroup = g;
    this.level = level;
    const solids = level.solids || [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const sm = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.05 }), Math.max(1, solids.length));
    sm.count = solids.length;
    for (let i = 0; i < solids.length; i++) {
      this._setBox(sm, i, solids[i], true);
      sm.setColorAt(i, this._tmpColor.set(FB_KIND_COLORS[solids[i].kind] || 0x3b4246));
    }
    if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
    sm.frustumCulled = false;
    g.add(sm);
    this._solids = sm;
    this._solidState = new Uint8Array(solids.length).fill(1);

    const hz = level.hazards || [];
    if (hz.length) {
      const hm = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x7a3b22, roughness: 0.6, metalness: 0.4 }), hz.length);
      for (let i = 0; i < hz.length; i++) this._setBox(hm, i, hz[i], true);
      hm.frustumCulled = false;
      g.add(hm);
    }

    const an = level.anchors || [];
    const am = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ fog: false }), Math.max(1, an.length));
    am.count = an.length;
    for (let i = 0; i < an.length; i++) {
      const a = an[i];
      this._m.makeTranslation(a.x, a.y, a.z);
      am.setMatrixAt(i, this._m);
      am.setColorAt(i, this._tmpColor.set(a.kind === 'fragile' ? 0xc9a46a : a.kind === 'hook' ? 0xd8ccb0 : 0xe8dcc0));
    }
    if (am.instanceColor) am.instanceColor.needsUpdate = true;
    am.frustumCulled = false;
    g.add(am);
    this._anchors = am;
    this._anchorState = new Uint8Array(an.length).fill(1);
    this.scene.add(g);
    this._sectionIndex = -1;
  }

  _setBox(mesh, i, b, visible) {
    if (visible) {
      this._p.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
      this._s.set(Math.max(0.01, b.maxX - b.minX), Math.max(0.01, b.maxY - b.minY), Math.max(0.01, b.maxZ - b.minZ));
    } else {
      this._p.set(0, -1e5, 0);
      this._s.set(0.001, 0.001, 0.001);
    }
    this._q.identity();
    this._m.compose(this._p, this._q, this._s);
    mesh.setMatrixAt(i, this._m);
  }

  update(dt, game) {
    const level = game.level;
    if (level && level !== this.level) this.buildLevel(level);
    if (!level) return;
    // Section fog.
    const si = game.sectionIndex | 0;
    if (si !== this._sectionIndex && level.sections[si]) {
      this._sectionIndex = si;
      const th = level.sections[si].theme || {};
      try {
        this._fog.set(th.fog || 0x101416);
      } catch {
        this._fog.set(0x101416);
      }
      this.scene.fog.color.copy(this._fog);
      this.scene.background.copy(this._fog).multiplyScalar(0.5);
      this.scene.fog.near = finiteOr(th.fogNear, 5);
      this.scene.fog.far = finiteOr(th.fogFar, 70);
    }
    // Crumbled ledges / broken anchors.
    const solids = level.solids;
    let dirty = false;
    for (let i = 0; i < solids.length && i < this._solidState.length; i++) {
      const on = solids[i].active !== false ? 1 : 0;
      if (on !== this._solidState[i]) {
        this._solidState[i] = on;
        this._setBox(this._solids, i, solids[i], on === 1);
        dirty = true;
      }
    }
    if (dirty) this._solids.instanceMatrix.needsUpdate = true;
    const an = level.anchors;
    dirty = false;
    for (let i = 0; i < an.length && i < this._anchorState.length; i++) {
      const on = an[i].broken || an[i].hidden ? 0 : 1;
      if (on && an[i].dynamic) {
        // a moving ring (LEVEL_FUN_PLAN P4): where it is now, every frame
        this._m.makeTranslation(an[i].x, an[i].y, an[i].z);
        this._anchors.setMatrixAt(i, this._m);
        this._anchorState[i] = on;
        dirty = true;
      } else if (on !== this._anchorState[i]) {
        this._anchorState[i] = on;
        this._m.makeTranslation(an[i].x, on ? an[i].y : -1e5, an[i].z);
        this._anchors.setMatrixAt(i, this._m);
        dirty = true;
      }
    }
    if (dirty) this._anchors.instanceMatrix.needsUpdate = true;

    // Ropes + targets.
    const pos = this._ropePos;
    const tethers = game.tethers;
    const p = game.player;
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const st = tethers ? tethers.hands[h] : null;
      const anchor = st ? st.rope.anchor : null;
      const o = k * 6;
      if (anchor && p && p.alive && !game.hidePlayer) {
        const hp = game.handOrigin(h, this._hand);
        pos[o] = hp.x;
        pos[o + 1] = hp.y;
        pos[o + 2] = hp.z;
        pos[o + 3] = anchor.x;
        pos[o + 4] = anchor.y;
        pos[o + 5] = anchor.z;
      } else {
        for (let j = 0; j < 6; j++) pos[o + j] = 0;
      }
      const tm = this.targets[h];
      const tgt = st && !anchor ? st.target : null;
      tm.visible = !!tgt && !game.hidePlayer;
      if (tgt) {
        tm.position.set(tgt.x, tgt.y, tgt.z);
        tm.rotation.y += dt * 2;
      }
    }
    this.ropes.geometry.attributes.position.needsUpdate = true;

    const c = game.creature;
    const show = !!(c && c.active && isFinite(c.x) && isFinite(c.y) && isFinite(c.z));
    this.creatureMesh.visible = show && !game.creatureView;
    if (show) this.creatureMesh.position.set(c.x, c.y, c.z);

    const fade = U.clamp(finiteOr(game.fade, 0) + finiteOr(game.flash, 0) * 0.25, 0, 1);
    this.fadeMesh.visible = fade > 0.003;
    this.fadeMesh.material.opacity = fade;
    this.lantern.intensity = 30 * (0.92 + 0.08 * Math.sin(finiteOr(game.realTime, 0) * 23.0));
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const el = this.container;
    const w = Math.max(1, (el && el.clientWidth) || window.innerWidth || 800);
    const h = Math.max(1, (el && el.clientHeight) || window.innerHeight || 600);
    // An XR session leaves its own fov/zoom on the user camera (WebXRManager.updateUserCamera).
    this.camera.fov = this.baseFov;
    this.camera.zoom = 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.renderer.xr.isPresenting) this.renderer.setSize(w, h, true);
  }
}

// =============================================================================
// FallbackInput — minimal desktop mouse + keyboard (contract §2 mapping) used
// only when InputManager fails. No XR controllers (enterVR is refused).
// =============================================================================
export class FallbackInput {
  constructor({ camera, rig, canvas, settings, game }) {
    this.isFallback = true;
    this.game = game || null;
    this.mode = 'desktop';
    this.xrActive = false;
    this.camera = camera;
    this.rig = rig;
    this.canvas = canvas;
    this.settings = settings || {};
    this.intent = blankIntent();
    this.keys = Object.create(null);
    this.mouse = { left: false, right: false };
    this._edges = { left: 0, right: 0, leftUp: 0, rightUp: 0 };
    this._keyEdges = Object.create(null);
    this._pitch = 0;
    this._uiMode = false;
    this._ray = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._onKey = (e) => this._key(e, e.type === 'keydown');
    this._onMouseDown = (e) => this._button(e, true);
    this._onMouseUp = (e) => this._button(e, false);
    this._onMove = (e) => this._look(e);
    this._onContext = (e) => e.preventDefault();
    this._onBlur = () => this.releaseAll();
    window.addEventListener('keydown', this._onKey);
    window.addEventListener('keyup', this._onKey);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('mousemove', this._onMove);
    window.addEventListener('blur', this._onBlur);
    if (canvas) canvas.addEventListener('contextmenu', this._onContext);
  }

  _key(e, down) {
    const k = e.code;
    if (down && !this.keys[k]) this._keyEdges[k] = true;
    this.keys[k] = down;
    if (['Space', 'ArrowUp', 'ArrowDown'].indexOf(k) >= 0 && !this._uiMode) e.preventDefault();
  }

  _button(e, down) {
    if (this._uiMode) return;
    const hand = e.button === 0 ? 'right' : e.button === 2 ? 'left' : null;
    if (!hand) return;
    if (down && this.canvas && document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
      try {
        const r = this.canvas.requestPointerLock();
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch {
        /* pointer lock unavailable */
      }
    }
    if (down && !this.mouse[hand]) this._edges[hand] = 1;
    if (!down && this.mouse[hand]) this._edges[hand + 'Up'] = 1;
    this.mouse[hand] = down;
  }

  _look(e) {
    if (!this.canvas || document.pointerLockElement !== this.canvas) return;
    const s = 0.0022 * U.clamp(finiteOr(this.settings.mouseSensitivity, 1), 0.3, 3);
    this.rig.rotation.y -= e.movementX * s;
    this._pitch = U.clamp(this._pitch - e.movementY * s, -1.45, 1.45);
    this.camera.rotation.x = this._pitch;
  }

  setLook(yaw, pitch) {
    if (isFinite(yaw)) this.rig.rotation.y = yaw;
    this._pitch = U.clamp(finiteOr(pitch, 0), -1.45, 1.45);
    this.camera.rotation.set(this._pitch, 0, 0);
  }

  setUIMode(on) {
    this._uiMode = !!on;
    if (on) this.releaseAll();
    if (on && document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  }

  releaseAll() {
    if (this.mouse.left) this._edges.leftUp = 1;
    if (this.mouse.right) this._edges.rightUp = 1;
    this.mouse.left = false;
    this.mouse.right = false;
    for (const k of Object.keys(this.keys)) this.keys[k] = false;
  }

  update() {
    const it = this.intent;
    const K = this.keys;
    const yaw = this.rig.rotation.y;
    const f = (K.KeyW ? 1 : 0) - (K.KeyS ? 1 : 0);
    const r = (K.KeyD ? 1 : 0) - (K.KeyA ? 1 : 0);
    // Forward (−Z rotated by yaw) and right (+X rotated by yaw).
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    let mx = fx * f + rx * r;
    let mz = fz * f + rz * r;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    it.move.x = mx;
    it.move.z = mz;
    const g = this.game;
    const tethered = !!(g && g.player && g.player.tethered);
    it.reel = (K.Space && tethered ? 1 : 0) - (K.ShiftLeft || K.ShiftRight ? 1 : 0);
    it.jumpPressed = !!this._keyEdges.Space && !tethered;
    it.brake = !!K.KeyC;
    it.turnRate = 0;
    it.pausePressed = !!(this._keyEdges.Escape || this._keyEdges.KeyP);
    it.restartPressed = !!this._keyEdges.KeyR;
    it.nvPressed = !!this._keyEdges.KeyN;
    it.holsterPressed = !!this._keyEdges.KeyH;
    it.jetPressed = !!this._keyEdges.KeyJ;
    it.mapPressed = !!this._keyEdges.KeyM;
    it.confirmPressed = !!(this._keyEdges.Enter || this._keyEdges.NumpadEnter);
    it.backPressed = !!this._keyEdges.Backspace;
    // Aim ray from the camera centre (both hands).
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(this._v);
    const ray = this._ray;
    ray.ox = this._v.x;
    ray.oy = this._v.y;
    ray.oz = this._v.z;
    this.camera.getWorldQuaternion(this._q);
    this._v.set(0, 0, -1).applyQuaternion(this._q);
    ray.dx = this._v.x;
    ray.dy = this._v.y;
    ray.dz = this._v.z;
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const hi = it.hands[h];
      hi.aim = this._uiMode ? null : ray;
      hi.pressed = this._edges[h] === 1;
      hi.released = this._edges[h + 'Up'] === 1;
      hi.held = this.mouse[h];
      hi.yank = K.KeyF ? 1 : 0;
    }
    it.ui.ray = ray;
    it.ui.click = false;
    return it;
  }

  endFrame() {
    this._edges.left = 0;
    this._edges.right = 0;
    this._edges.leftUp = 0;
    this._edges.rightUp = 0;
    for (const k of Object.keys(this._keyEdges)) this._keyEdges[k] = false;
  }

  haptic() {}

  handPose(hand) {
    this.camera.updateMatrixWorld();
    this._v.set(hand === 'left' ? -0.22 : 0.22, -0.28, -0.35);
    this.camera.localToWorld(this._v);
    this.camera.getWorldQuaternion(this._q);
    return { x: this._v.x, y: this._v.y, z: this._v.z, qx: this._q.x, qy: this._q.y, qz: this._q.z, qw: this._q.w };
  }

  isVRSupported() {
    return Promise.resolve(false);
  }

  enterVR() {
    return Promise.reject(new Error('VR controller input is unavailable (input module failed to load).'));
  }

  exitVR() {}
}

// =============================================================================
// Stand-in creature view (when CreatureView or the kit fails): a dark spine of
// instanced blocks along creature.body.spine — one draw call.
// =============================================================================
class StandInCreatureView {
  constructor(scene) {
    this.isStandIn = true;
    this.max = 24;
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.4, 1.1, 1.8),
      new THREE.MeshStandardMaterial({ color: 0x2a2c2b, roughness: 0.9, emissive: 0x24463f, emissiveIntensity: 0.3 }),
      this.max,
    );
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }

  update(creature) {
    const b = creature && creature.active ? creature.body : null;
    const spine = b && b.spine;
    if (!spine || !spine.length) {
      this.mesh.count = 0;
      if (creature && creature.active && isFinite(creature.x)) {
        this._p.set(creature.x, creature.y, creature.z);
        this._s.set(2, 2, 2);
        this._m.compose(this._p, this._q.identity(), this._s);
        this.mesh.setMatrixAt(0, this._m);
        this.mesh.count = 1;
        this.mesh.instanceMatrix.needsUpdate = true;
      }
      return;
    }
    const n = Math.min(this.max, Math.floor(spine.length / 3));
    for (let i = 0; i < n; i++) {
      const k = 1 - (i / Math.max(1, n)) * 0.6;
      this._p.set(spine[i * 3], spine[i * 3 + 1], spine[i * 3 + 2]);
      this._s.set(k, k, k);
      this._m.compose(this._p, this._q.identity(), this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// =============================================================================
// Game3D
// =============================================================================
export class Game3D {
  /**
   * @param {object} [options]
   * @param {HTMLElement} [options.container] canvas container (default #stage or body)
   * @param {HTMLElement} [options.uiRoot]    DOM root for the UI module (default #ui-root)
   * @param {object} [options.modules]        test hook: {name: module namespace} overrides
   */
  constructor(options = {}) {
    this.options = options;
    // ---- public fields (contract §8) -------------------------------------------
    this.state = 'menu';
    this.difficultyKey = 'normal';
    this.diff = DIFFICULTY.normal;
    this.settings = null;
    this.bus = null;
    this.level = null;
    this.player = null;
    this.tethers = null;
    this.physics = null;
    this.creature = null;
    this.threat = null;
    this.renderer = null;
    this.input = null;
    this.ui = null;
    this.audio = null;
    this.time = 0;
    this.deaths = 0;
    this.sectionIndex = 0;
    this.deepest = 0; // lowest y reached this run (depth = U.depthMeters(deepest))
    this.flash = 0; // 0..1 brief light flash (big impacts, gate slam)
    this.fade = 0; // 0..1 black fade around the head (death, respawn, menu loop)

    // ---- extra read-only fields for other modules --------------------------------
    this.booted = false;
    this.realTime = 0;
    this.alpha = 0; // physics interpolation factor of the current frame
    this.intent = blankIntent(); // the intent used this frame (UI reads intent.ui)
    this.hidePlayer = true; // menu attract: no body, no hands
    this.xrActive = false;
    this.victoryT = -1;
    this.gateClosed = false;
    this.checkpoint = { x: 0, y: 0, z: 0, yaw: 0, index: -1 };
    this.deathCause = null;
    this.deathT = 0;
    this.deathScene = new DeathScene(); // sim/deathScene.js: what plays between the death and the panel
    this.deathSnap = null; // the scene's snapshot while it plays (render/fx.js draws the eyelids + blood from it), else null
    this.deathLead = 0; // s the scene delays the restore / panel by (deathT - deathLead is the restore clock)
    this._deathHold = null; // debug: freeze the scene at this time
    this._deathCam = { pitch0: 0, exposure0: 0, faceYaw: 0, haveFace: false, rx: 0, ry: 0, rz: 0 };
    this.creatureView = null;
    this.skitters = null; // WP-SKITTER: SkitterGroup (sim: the hunter skitterlings)
    this.hits = null; // MASON STRIKES (sim/playerHits.js): applies creature hits; this.knock = its Knockdown (the views read k / phase / moveMul)
    this.knock = null;
    this.skitterView = null; // render/skitterlingView.js: every hunter skitterling, two instanced LODs (made on first use)
    this.dresser = nullDresser(); // THE DRESSER (sim/dresser3d.js): hunts only while you are whole
    this.dresserView = null; // render/dresserView.js
    this._dresserBuzzT = 0;
    this._dresserTickN = 0;
    this.holdfast = nullHoldfast(); // THE HOLDFAST (sim/holdfast3d.js): the wall holds your hand
    this.holdfastView = null; // render/holdfastView.js (holdfast.glb, loaded in the background once a run starts)
    this._hfIn = { reel: 0, yankL: 0, yankR: 0, jump: false, back: false, grabL: false, grabR: false };
    this._hfHumT = 0;
    this._camPos = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this.handsView = null;
    this.healthFx = null; // low-health vignette + ECG texture (render/healthFx.js)
    // EXPEDITION (sim/comms3d.js): the radio director, its view (render/commsView.js), the restore plan while dead (null otherwise)
    this.comms = null;
    this.commsView = null;
    this.restore = null;
    this._restorePrev = '';
    this._commsCtx = { playing: false, section: 0, depth: 0, frac: 0, danger: false, tense: false, skip: false, gaze: false, bloodOn: false };
    this.bodyView = null; // the player's own skinned body (render/bodyView.js; async GLB, optional)
    this.c2 = null; // Chapter2Glue (chapterGlue.js): Chapter II's director and views
    this._c2views = null;
    this.chapter = chapterFromUrl(); // 1 = The Underspire (the game), 2 = Lamphold (the graybox, ?chapter=2)
    this.wristMap = new WristMap();
    this.wristComputer = null; // render/wristComputer.js (built with the renderer)
    this.wristVitals = new WristVitals(this); // "HP 87 %" on the back of the left wrist (VR; ?wristvitals=on on the desktop)
    this.fallPose = new FallPose(this); // free-fall pose weight, read by the body view; flails the desktop virtual hands
    this.opening = null; // THE LANTERN: the opening cinematic while it plays (sim/openingCinematic.js; state 'intro')
    this.openingView = null; // its picture (render/openingView.js)
    this.cineDark = null; // 0..1 while it plays: the world's darkness (Renderer3D reads it); null otherwise
    this.openingHands = false; // the waking: the hands and the body are shown in state 'intro'
    this._openingHold = null; // debug: hold the film at this time (stills, the trailer)
    this._openingRig = { skip: 0, hint: 0, lanternBase: 0, lanternRange: 0, light: 'none', fov: 0, exposure: 0, rays: 0 };
    this.holster = null; // the rope guns' holsters (sim/holster3d.js): out[h], k[h] 0..1, walkMul; the hands view reads it
    this.nv = null; // the night vision goggles (sim/nightVision3d.js): on, charge, k; the renderer lifts the dark with k
    this.nvView = null; // their picture (render/nightVisionView.js)
    this._nvHint = 0; // the one-time "it is dark: goggles" hint: 0 not yet, 1 shown, 2 used
    this.bag = null; // the player's bag (sim/inventory3d.js): counts, selected, applying {kind,t,dur}, adrenaline, lanternCharge
    this.pickups = null; // supplies lying in the level (sim/pickups3d.js)
    this.jet = null; // the jetpack + its fuel cans (sim/jetpack3d.js)
    this.ooze = null; // oozeGlue.js
    this.ties = null; // tetherGlue.js
    this.loose = null; // looseGlue.js
    this.knocker = null; // THE KNOCKER (sim/knocker3d.js): the thrown decoy; its slots are read by the creature tests (live decoys)
    this.knockerView = null; // render/knockerView.js
    this._kn = { aiming: false, held: 0, arc: new Float32Array(48 * 3), n: 0, v: { vx: 0, vy: 0, vz: 0, speed: 0, charge: 0 }, o: { x: 0, y: 0, z: 0 }, hv: { x: 0, y: 0, z: 0 }, ctx: { dead: false, busy: false }, firstPick: true, emptyT: -1e9 };
    this.vista = null; // sim/vistaWind.js
    this.waterView = null; // render/waterView.js (Chapter I)
    this.remainsView = null; // render/remainsView.js (Chapter I)
    this.setView = null; // render/setPieces.js
    this.roaches = null; // sim/roaches.js: the swarm skitterlings (per run; settings.roaches off = none)
    this.roachView = null; // render/roachView.js
    this.waterNear = { k: 0, pan: 0, bright: 0.5 }; // the nearest fall / stream's sound (audio3d reads it)
    this.objectives = null; // the section seals and the objectives that open them (sim/objectives3d.js, LEVEL_FUN_PLAN P1)
    this.objectiveHint = null; // the 20 s trigger highlight (sim/objectiveHint.js)
    this._hintView = null; // its glow (render/objectiveHintView.js, built on first use)
    this.puzzleFocus = null; // PUZZLE FOCUS (puzzleFocusGlue.js): built with the bus; `focusBeat` is its camera beat (lookTarget for the lantern)
    this.focusBeat = null;
    this.hood = null; // THE HOOD (lanternHoodGlue.js -> sim/lanternHood.js): { on, k } the lantern covered; built with the bus
    this._hoodGlue = null;
    this.hitFeedback = null; // HIT FEEDBACK (hitFeedbackGlue.js): what a hit looks, sounds and feels like; built with the bus
    this.itemCards = null; // ITEM CARDS (itemCardGlue.js): the name card over the item looked at; its view is built on first use
    this.hintWave = new HintWave(); // the blip wave from the mark when stuck 45 s / 90 s+ (sim/hintWave.js; render/hintWaveView.js drives the lit shader)
    this._hintWaveCtx = { section: 0, px: 0, py: 0, pz: 0, playing: false, dead: false, blocked: false, enabled: true, scale: 1, reduced: false };
    this._nookPulseT = 0; // LEVEL_FUN_PLAN P5: the second haptic pulse on entering a Masons' rest
    this.splits = null; // section split clock (sim/splits3d.js, LEVEL_FUN_PLAN item 12): 'split' events, the save keeps the best
    this.bagFx = null; // icon strip texture for the wrist / HUD + the VR radial (render/bagFx.js)
    this.pickupsView = null; // glowing item props (render/pickupsView.js)
    this.jetpackView = null; // fuel cans + the jet flame (render/jetpackView.js)
    this.climbView = null; // studs on the climbable surfaces (render/climbView.js)
    this.sceneDetail = null; // seeded render-only scene dressing: bones, rubble, chains, puddles, decals (render/sceneDetail.js)
    this.lastDeath = null; // info handed to the death panel
    this.lastVictory = null; // info handed to the victory panel
    this.textures = null; // resolved texture manifest handed to renderer.buildLevel
    this.kit = null; // parsed mason_kit.glb
    this.container = null;
    this.uiRoot = null;
    this.fps = 72;
    this.perf = { calls: 0, triangles: 0, frameMs: 0, geometries: 0, textures: 0 };
    this.faults = Object.create(null);
    this.modules = Object.create(null); // loaded module namespaces (null when missing)

    // ---- private --------------------------------------------------------------
    this._acc = 0;
    this._pendingJump = false;
    this._lastTs = null;
    this._frameAvg = 1 / 72;
    this._loopFn = (time, frame) => this._loop(time, frame);
    this._running = false;
    this._runBus = null;
    this._runClock = 0;
    this._runCount = 0;
    this._levelVariant = null;
    this._levelBuiltFor = null;
    this._viewReady = false;
    this._ownsHandsView = false;
    this._creatureSection = -1;
    this._seen = [];
    this._hintList = [];
    this._triggerList = [];
    this._hintCursor = 0;
    this._triggerCursor = 0;
    this._hintQueue = [];
    this._hintCooldown = 0;
    this._lastHint = null;
    this._lastHintUntil = 0;
    this._deathShown = false;
    this._attract = { y: 0, t: 0, fading: 0, top: 0, bottom: -100 };
    this._attractPath = null;
    this._endState = null;
    this._endUi = undefined;
    this._consumed = false;
    this._frameErrors = 0;
    this._renderFaults = 0;
    this._godMode = false;
    // GHOST LANTERN (meta/ghost.js): this run's recorder, the ghost played ({ key, player }), its sprite, the last save result
    this._ghostRec = null;
    this._ghost = null;
    this._ghostView = null;
    this._ghostLast = null;
    // SECTION TRIALS (trialGlue.js): the live trial (meta/trials.js newTrial) or null; the glue is built by the first startTrial
    this.trial = null;
    this._trials = null;
    this._trialStarting = false;
    this._frozen = false;
    this._override = null;
    this._ovIntent = blankIntent();
    this._blank = blankIntent();
    this._stepIntent = { move: { x: 0, z: 0 }, reel: 0, jumpPressed: false, brake: false, hands: { left: { yank: 0, pull: 0 }, right: { yank: 0, pull: 0 } }, climb: blankClimb() };
    this._ropePull = new RopePull();
    this._threatCtx = { player: null, creature: null, tethers: null, diff: null, level: null };
    this._uiFallback = false;
    this._uiMode = null;
    this._hapticT = 0;
    this.catchMoment = new CatchMoment(); // THE CATCH (sim/catch3d.js): _frame scales the run's dt by it
    this._bagHapticT = 0;
    this._lantern0 = null; // { renderer, base, range }: the lantern as the renderer made it (WP-BAG dims it with the charge)
    this._handA = { x: 0, y: 0, z: 0, grip: 0, ok: false };
    this._handB = { x: 0, y: 0, z: 0, grip: 0, ok: false };
    this._headLocal = { x: 0, z: 0 }; // XR: head offset in the rig (cancelled at recentre)
    this._recentre = { pending: false, yaw: NaN, frames: 0 };
    this._xrFrames = 0;
    this._xrStartAt = -1e9;
    this._xrSession = null;
    this._hadPointerLock = false;
    this._handTmp = { x: 0, y: 0, z: 0 };
    this._rigTmp = { x: 0, y: 0, z: 0 };
    this._headScratch = [];
    this._headBlock = 0; // 0..1 head-in-geometry darkening (XR)
    this._fadeBase = 0; // this.fade before the head darkening was mixed in (last frame)
    this._fadeOut = -1; // this.fade as _updateFeedback left it (last frame)
    this._dbgAim = { left: { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 }, right: { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 } };
    this._onXRVisibility = () => this._xrVisibilityChanged();

    // ---- WP-RELEASE: boot phases, platform services --------------------------------------------------------------
    this.contentReady = false; // bootContent finished (menu is up)
    this.contextLost = false; // WebGL context currently lost (platform/resilience.js)
    this.save = null; // meta/save.js SaveService (null object when unavailable)
    this.entitlement = null; // platform/entitlement.js (dormant: Chapter I is always playable)
    this.governor = null; // platform/governor.js (XR frame-time governor)
    this.resilience = null; // platform/resilience.js
    this.loading = null; // platform/loadingScene.js while content loads
    this.bootTimes = {}; // ms since navigationStart: minimal, firstFrame, xrStart, firstXRFrame, content
    this._minimal = null;
    this._contentPromise = null;
    this._saveReady = null;
    this._continuing = null;
  }

  // ===========================================================================
  // Boot
  // ===========================================================================

  /**
   * Loads modules, creates every subsystem, the menu attract scene and starts
   * the animation loop. Rejects only if the core (level / WebGL) cannot start.
   * Two phases (RELEASE T1, VRC.Quest.Performance.3): bootMinimal() puts head-tracked frames on screen, bootContent()
   * loads the heavy content behind the loading scene. main.js runs them separately so an immersive launch can
   * enter VR in between; boot() runs both for callers that do not care.
   */
  async boot() {
    if (this.booted) return this;
    await this.bootMinimal();
    return this.bootContent();
  }

  /** Phase 1: renderer + input + XR hooks + loading scene + animation loop. Resolves once frames can be shown. */
  bootMinimal() {
    if (!this._minimal) this._minimal = this._bootMinimal();
    return this._minimal;
  }

  async _bootMinimal() {
    this.settings = Storage.loadSettings();
    this.bus = new EventBus();
    this.hits = new PlayerHits(this.bus); // MASON STRIKES (resets itself on game:* / player:death)
    this.knock = this.hits.knock;
    this._setupPuzzleFocus();
    this._setupChase();
    this._setupHood();
    this._setupWeapons();
    this._setupHitFeedback();
    this._setupMasonAttack();
    this._setupItemCards();
    this.container = this.options.container || document.getElementById('stage') || document.body;
    this.uiRoot = this.options.uiRoot || document.getElementById('ui-root') || null;
    this.ui = nullUI(); // placeholder: XR hooks and the loop may run before the real UI exists
    this.save = nullSaveStandIn();
    if (LOADPROF_ON) lpAttachGame(this);

    await this._loadModules(EARLY_MODULES);
    lpMark('earlyModules');
    const M = this.modules;

    // Renderer (fallback: a plain three.js view).
    this.renderer = this._optional(
      'renderer',
      () => new M.renderer.Renderer3D(this.container, this.settings),
      () => new FallbackRenderer3D(this.container, this.settings),
      !!(M.renderer && M.renderer.Renderer3D),
    );
    this._setupXRHooks();

    // Input (fallback: minimal desktop mouse + keyboard).
    const canvas = this.renderer.renderer.domElement;
    const inputOpts = { renderer: this.renderer.renderer, camera: this.renderer.camera, rig: this.renderer.rig, canvas, settings: this.settings, bus: this.bus, game: this };
    this.input = this._optional('input', () => new M.input.InputManager(inputOpts), () => new FallbackInput(inputOpts), !!(M.input && M.input.InputManager));
    this._wireBus();

    // Platform services (all optional).
    this.loading = this._optionalOrNull('loadingScene', () => new M.loadingScene.LoadingScene(THREE, this.renderer), !!(M.loadingScene && M.loadingScene.LoadingScene) && !this.renderer.isFallback);
    this.resilience = this._optionalOrNull('resilience', () => new M.resilience.Resilience(this, { immersiveApp: !!this.options.immersiveApp }).install(), !!(M.resilience && M.resilience.Resilience));
    this.governor = this._optionalOrNull(
      'governor',
      () => {
        const q = typeof window !== 'undefined' && window.location ? M.governor.QualityGovernor.modeFromSearch(window.location.search) : { mode: 'auto', level: 0 };
        return new M.governor.QualityGovernor(this, q);
      },
      !!(M.governor && M.governor.QualityGovernor),
    );
    this._saveReady = this._startSave(); // IndexedDB open + migration run beside the module downloads; never rejects

    if (LOADPROF_ON) lpAttachRenderer(this);
    this._levelCacheRead = this._prefetchLevelCache(); // LOADING_OPTIMIZATION.md: key + IndexedDB read beside the content downloads
    this._startLoop(); // the loop renders the loading scene until bootContent finishes
    this.bootTimes.minimal = nowSinceNav();
    lpMark('minimal');
    this.bus.emit('game:boot-minimal', {});
    return this;
  }

  /** Phase 2: level, view, creature kit, audio, UI, menu. Safe to call while an XR session is already running. */
  bootContent() {
    if (this.booted) return Promise.resolve(this);
    if (!this._contentPromise) this._contentPromise = this.bootMinimal().then(() => this._bootContent());
    return this._contentPromise;
  }

  async _bootContent() {
    const progress = async (p, label) => {
      if (this.loading) this.loading.setProgress(p, label);
      await yieldToFrames();
    };
    await this._loadModules(LATE_MODULES);
    lpMark('lateModules');
    const M = this.modules;
    if (!M.level || typeof M.level.Level3D !== 'function') {
      throw new Error('The level module (src/sim/level3d.js or src/data/level-data-3d.js) could not be loaded.');
    }
    await progress(0.25, 'Lowering the lantern');

    this.audio = this._optional('audio', () => new M.audio.AudioManager3D(this.bus, this.settings), nullAudio, !!(M.audio && M.audio.AudioManager3D));
    this._try('audio', () => {
      // THE GOLDEN MARK's blip (audio/hintWaveSfx.js) through the designed-SFX extension points
      if (typeof this.audio.registerSfx === 'function') this.audio.registerSfx(HINT_BLIP_ID, HINT_BLIP_RECIPE);
      if (typeof this.audio.registerSfxRoute === 'function') this.audio.registerSfxRoute(HINT_BLIP_EVENT, hintBlipRoute);
    });
    this.threat = this._optional('threat', () => new M.threat.ThreatSystem3D(this.bus), nullThreat, !!(M.threat && M.threat.ThreatSystem3D));
    await this._saveReadyBounded(); // restored settings (if localStorage was wiped) are in before the UI reads them
    await progress(0.4, 'Lowering the lantern');

    this._enterAttract(); // level / player / tethers / creature exist before the UI looks at them
    lpMark('attract');
    await progress(0.55, 'Reading the walls');

    // Texture manifest for the level view (bounded wait), then build it.
    this.textures = await this._loadTextureManifest();
    this._viewReady = true;
    await progress(0.7, 'Reading the walls');
    lpMark('textureManifest');
    if (this._levelCacheRead) await Promise.race([this._levelCacheRead, new Promise((r) => setTimeout(r, LEVEL_CACHE_WAIT_MS))]);
    lpMark('levelCache');
    this._ensureLevelView();
    lpMark('levelView');
    await progress(0.82, 'Lighting the lamps');

    this._setupHandsView();
    this._setupHealthFx();
    this._setupNightVisionView();
    this._setupOpeningView();
    this._setupBodyView();
    this._setupBagViews();
    this._setupDresserView();
    this._setupHoldfastView();
    this._setupComms();
    this._setupHighlights();
    this._loadCreature(); // async; the creature view attaches when the GLB arrives

    // UI last: it may read any game field during init.
    try {
      if (!M.ui || typeof M.ui.UI3D !== 'function') throw new Error('UI module unavailable');
      this.ui = new M.ui.UI3D(this);
      this.ui.init();
    } catch (err) {
      this._fault('ui', err);
      this.ui = nullUI();
    }
    this._uiFallback = !!this.ui.isNull;
    this._applyChapter(); // the chapter of the URL (?chapter=2) -> the section numerals
    lpMark('views+ui');
    await progress(0.92, 'Almost there');
    // Every mesh that exists now (level, hands, UI panels, fade sphere): compile its
    // shader programs before the first frame so nothing hitches on first use.
    if (this.loading) {
      this.loading.dispose();
      this.loading = null;
    }
    this._precompile();

    this._startEntitlement();
    this._bindWindow();
    this._setState('menu', true);
    this._try('audio', () => this.audio.setVolume(this.settings.volume));
    this._try('audio', () => this.audio.setPaused(true));
    this._try('ui', () => this.ui.show('menu'));
    this.booted = true;
    this.contentReady = true;
    this.bootTimes.content = nowSinceNav();
    lpMark('content');
    if (this.xrActive) this._resyncXRBindings(); // the session started while the content was loading
    this._startLoop();
    this.bus.emit('game:boot', {});
    return this;
  }

  /** Content that was created after the XR session started: do what _onXRStart does for it. */
  _resyncXRBindings() {
    const hv = this.handsView;
    const input = this.input;
    if (!(hv && hv.manageLantern)) {
      const socket = (hv && hv.lanternSocket) || (input && typeof input.handSocket === 'function' ? input.handSocket('left') : null) || (input && input.lanternSocket) || null;
      if (socket) this._try('renderer', () => this.renderer.setLanternParent && this.renderer.setLanternParent(socket));
    }
    this._uiMode = null;
    this._syncUIMode();
    this._unlockAudio();
  }

  _optionalOrNull(name, factory, available) {
    if (!available) return null;
    try {
      return factory() || null;
    } catch (err) {
      this._fault(name, err);
      return null;
    }
  }

  /** Save service: loads the profile, migrates today's keys, follows the bus. Never rejects. */
  async _startSave() {
    const M = this.modules;
    if (!M.save || typeof M.save.SaveService !== 'function') return null;
    try {
      const svc = new M.save.SaveService(this);
      await svc.init();
      this.save = svc;
      this._applyChapter(); // (the save is ready after the UI on a slow device: the chapter of the URL reaches it here)
      // localStorage wiped but the profile survived (IndexedDB): bring the settings back
      const saved = svc.savedSettings();
      if (saved && Storage.get('settings', null) == null) {
        for (const k of Object.keys(SETTINGS_DEFAULTS)) if (k in saved && typeof saved[k] === typeof SETTINGS_DEFAULTS[k]) this.settings[k] = saved[k];
        if (!DIFFICULTY[this.settings.lastDifficulty]) this.settings.lastDifficulty = 'normal';
        sanitizeHeightSettings(this.settings);
        sanitizeUxSettings(this.settings);
      } else if (!saved) svc.store.recordSettings(this.settings);
      return svc;
    } catch (err) {
      this._fault('save', err);
      return null;
    }
  }

  _saveReadyBounded() {
    if (!this._saveReady) return Promise.resolve(null);
    return Promise.race([this._saveReady, new Promise((resolve) => setTimeout(() => resolve(null), SAVE_WAIT_MS))]);
  }

  /** Entitlement (E06): dormant; reports the state, answers the chapter gate, never blocks anything. */
  _startEntitlement() {
    const M = this.modules;
    if (!M.entitlement || typeof M.entitlement.Entitlement !== 'function') return;
    try {
      this.entitlement = M.entitlement.Entitlement.fromUrl({ bus: this.bus });
      this.entitlement.init().catch((err) => this._fault('entitlement', err));
    } catch (err) {
      this._fault('entitlement', err);
    }
  }

  /** Chapter gate (E06). Chapter I is always playable. */
  isChapterPlayable(n) {
    return this.entitlement ? this.entitlement.isChapterPlayable(n) : Number(n) <= FREE_CHAPTER_FALLBACK && Number(n) >= 1;
  }

  /**
   * Chooses the chapter the next run plays: 1 = The Underspire, 2 = Lamphold (data/chapter2-data.js). The level is rebuilt by the next start()
   * (the level cache is keyed by chapter); the save's records, splits and Continue slot follow the chapter (meta/save.js activeChapter), and
   * the section cards number their beats for it. Returns false when the chapter is locked or its data did not load.
   */
  setChapter(n) {
    n = Number(n) === 2 ? 2 : 1;
    if (n === 2 && !(this.modules.chapter2Data && this.modules.chapter2Data.LEVEL_DATA_CH2)) return false;
    if (!this.isChapterPlayable(n)) return false;
    this.chapter = n;
    this._applyChapter();
    this.bus.emit('chapter:set', { chapter: n });
    return true;
  }

  /** Tells the save and the UI which chapter is active (also called once after boot for `?chapter=2`). */
  _applyChapter() {
    if (this.save && typeof this.save.setActiveChapter === 'function') this.save.setActiveChapter(this.chapter);
    this._try('ui', () => this.ui && typeof this.ui.onChapter === 'function' && this.ui.onChapter(this.chapter));
  }

  /** The chain after Chapter I's end card: starts Chapter II on the same difficulty, without the opening story. */
  playNextChapter() {
    if (this.chapter !== 1 || !this.setChapter(2)) return false;
    const key = DIFFICULTY[this.difficultyKey] ? this.difficultyKey : 'normal';
    this._leaveVictory();
    return this.start(key);
  }

  /** Back to a state `start()` accepts after the end card (the card is a screen over the frozen world). */
  _leaveVictory() {
    if (this.state === 'victory') this._setState('menu');
  }

  /** The frame while content is still loading: loading scene only, no simulation. */
  _loadingFrame(dt, frame) {
    void frame;
    try {
      const r = this.renderer;
      const presenting = !!(r.renderer.xr && r.renderer.xr.isPresenting);
      if (presenting && !this.bootTimes.firstXRFrame) {
        this.bootTimes.firstXRFrame = nowSinceNav();
        this.bus.emit('game:first-xr-frame', { ms: this.bootTimes.firstXRFrame });
      } else if (!this.bootTimes.firstFrame) this.bootTimes.firstFrame = nowSinceNav();
      if (this.loading) this.loading.update(dt, presenting);
      r.render();
      // LOADING_OPTIMIZATION.md: the level's dressing job starts behind the loading scene (it used to wait for the menu)
      const lv = r.levelView;
      if (LOADOPT.on && lv && lv.dressing && this._levelBuiltFor) lv._pumpDressing(LOADING_DRESS_MS);
      this._frameErrors = 0;
    } catch (err) {
      this._frameErrors++;
      this._fault('loading', err);
      if (this._frameErrors >= FATAL_FRAME_ERRORS) {
        this._stopLoop();
        showFatal(err);
      }
    }
  }

  async _loadModules(only) {
    const overrides = this.options.modules || {};
    const names = (only || Object.keys(MODULES)).filter((n) => !(n in this.modules));
    const results = await Promise.all(
      names.map((name) => {
        if (name in overrides) return Promise.resolve(overrides[name]);
        return import(MODULES[name]).catch((err) => {
          this._fault(name, err);
          return null;
        });
      }),
    );
    for (let i = 0; i < names.length; i++) this.modules[names[i]] = results[i] || null;
  }

  /** Constructs an optional subsystem; on failure logs and returns the stand-in. */
  _optional(name, factory, fallback, available) {
    if (available) {
      try {
        const obj = factory();
        if (!obj) throw new Error(`${name} factory returned nothing`);
        return obj;
      } catch (err) {
        this._fault(name, err);
      }
    }
    const fb = fallback();
    if (fb) fb.isStandIn = true;
    return fb;
  }

  _loadTextureManifest() {
    const fetchIt = fetch(TEXTURE_MANIFEST_URL, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => (json && typeof json === 'object' ? this._resolveManifest(json) : null))
      .catch(() => null);
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), BOOT_ASSET_TIMEOUT));
    return Promise.race([fetchIt, timeout]);
  }

  /** Manifest with every file entry resolved to an absolute URL (relative to the manifest). */
  _resolveManifest(json) {
    const out = { url: TEXTURE_MANIFEST_URL, base: new URL('./', TEXTURE_MANIFEST_URL).href, sets: Object.create(null), raw: json };
    for (const key of Object.keys(json)) {
      const set = json[key];
      if (!set || typeof set !== 'object' || Array.isArray(set)) continue;
      const r = {};
      for (const k of Object.keys(set)) {
        const v = set[k];
        r[k] = typeof v === 'string' && /\.(jpe?g|png|webp|ktx2|basis)$/i.test(v) ? new URL(v, TEXTURE_MANIFEST_URL).href : v;
      }
      out.sets[key] = r;
    }
    return out;
  }

  /** LOADING_OPTIMIZATION.md: starts reading the cached dressed level of the menu's variant (render/levelCache.js); never rejects. */
  _prefetchLevelCache() {
    const cache = this.renderer && this.renderer.levelCache;
    if (!cache || !cache.on) return null;
    const key = DIFFICULTY[this.settings.lastDifficulty] ? this.settings.lastDifficulty : 'normal'; // the attract level's (_enterAttract)
    try {
      return cache.prefetch((DIFFICULTY[key] && DIFFICULTY[key].levelVariant) || 'normal');
    } catch (err) {
      this._fault('levelCache', err);
      return null;
    }
  }

  _ensureLevelView() {
    if (!this._viewReady || !this.renderer || !this.level || this._levelBuiltFor === this.level) return;
    this._levelBuiltFor = this.level;
    try {
      this.renderer.buildLevel(this.level, this.textures);
    } catch (err) {
      this._fault('renderer', err);
    }
  }

  _setupHandsView() {
    const input = this.input;
    if (input && input.handsView) {
      this.handsView = input.handsView;
      return;
    }
    const M = this.modules;
    if (!M.handsView || typeof M.handsView.HandsView !== 'function' || (input && input.isStandIn)) return;
    try {
      this.handsView = new M.handsView.HandsView(this.renderer, input);
      this._ownsHandsView = true;
    } catch (err) {
      this._fault('handsView', err);
      this.handsView = null;
    }
  }

  /** The opening cinematic's picture; optional (a failure skips the film). */
  _setupOpeningView() {
    const M = this.modules;
    if (this.openingView || !M.openingView || typeof M.openingView.OpeningView !== 'function' || !this.renderer) return;
    try {
      this.openingView = new M.openingView.OpeningView(this.renderer.scene, this.renderer.camera);
    } catch (err) {
      this._fault('openingView', err);
      this.openingView = null;
    }
  }

  /** The goggles' picture (two camera-child triangles); optional (a failure leaves the goggles without a picture). */
  _setupNightVisionView() {
    const M = this.modules;
    if (this.nvView || !M.nightVisionView || typeof M.nightVisionView.NightVisionView !== 'function' || !this.renderer) return;
    try {
      this.nvView = new M.nightVisionView.NightVisionView(this.renderer.camera);
    } catch (err) {
      this._fault('nightVisionView', err);
      this.nvView = null;
    }
  }

  /** The low-health vignette (a camera child) and the ECG texture; optional (a failure leaves the game without them). */
  _setupHealthFx() {
    const M = this.modules;
    if (this.healthFx || !M.healthFx || typeof M.healthFx.HealthFx !== 'function' || !this.renderer) return;
    try {
      this.healthFx = new M.healthFx.HealthFx(this);
    } catch (err) {
      this._fault('healthFx', err);
      this.healthFx = null;
    }
  }

  /**
   * THE HOLDFAST's view (render/holdfastView.js); optional, `?holdfast=off` skips it. The GLB loads in the background the first time
   * a run is under way (_updateViews): a missing / broken asset leaves the sim without a view (the patches still lack their chalk).
   */
  _setupHoldfastView() {
    const M = this.modules;
    if (this.holdfastView || !this.renderer || holdfastMode() === 'off' || !M.holdfastView || typeof M.holdfastView.HoldfastView !== 'function') return;
    try {
      this.holdfastView = new M.holdfastView.HoldfastView(this);
      this.holdfastView.onError = (err) => this._fault('holdfastAsset', err);
    } catch (err) {
      this._fault('holdfastView', err);
      this.holdfastView = null;
    }
  }

  /** The Holdfast's (and the Dresser's) GLB loader: the vendored GLTFLoader with meshopt (default) + KTX2 (the atlas). */
  _holdfastLoader() {
    const M = this.modules;
    const loader = new M.gltf.GLTFLoader();
    if (M.glbLoad && typeof M.glbLoad.attachKTX2 === 'function') M.glbLoad.attachKTX2(loader);
    return loader;
  }

  /**
   * THE DRESSER's view; optional, `?dresser=off` skips it. Procedural from the start; its v2 model (assets/models/dresser.glb) loads in
   * the background once a run with a Dresser is under way (_updateViews) and swaps in; a missing / broken asset keeps the procedural one.
   */
  _setupDresserView() {
    const M = this.modules;
    if (this.dresserView || !this.renderer || dresserMode() === 'off' || !M.dresserView || typeof M.dresserView.DresserView !== 'function') return;
    try {
      this.dresserView = new M.dresserView.DresserView(this);
      this.dresserView.onError = (err) => this._fault('dresserAsset', err);
    } catch (err) {
      this._fault('dresserView', err);
      this.dresserView = null;
    }
  }

  /**
   * EXPEDITION (sim/comms3d.js, render/commsView.js, audio/radio3d.js; docs/abyssal-tether-3d/plans/COMMS.md): the team on the
   * radio, the failing signal and the CONTINUITY restore in place of the death panel. Presentation only: a director fed by the
   * bus (its lines go back out as 'comms:line' / 'comms:end' for the radio), one head-locked quad. `?comms=off`: none of it.
   */
  _setupComms() {
    const M = this.modules;
    if (this.comms || commsOff() || !M.comms || typeof M.comms.CommsDirector !== 'function') return;
    try {
      const cm = new M.comms.CommsDirector({ seed: 0x41 });
      const bus = this.bus;
      cm.onStart = (tx) => bus.emit('comms:line', tx);
      cm.onEnd = (tx) => bus.emit('comms:end', tx);
      // a recorded voice clip ready for a line (audio/radio3d.js): the line and its subtitle are timed by the clip
      cm.voice = (id) => (this.audio && typeof this.audio.voiceFor === 'function' ? this.audio.voiceFor(id) : null);
      for (const type of M.comms.DIRECTOR_EVENTS) bus.on(type, (p) => this._try('comms', () => cm.onEvent(type, p)));
      this.comms = cm;
    } catch (err) {
      this._fault('comms', err);
      this.comms = null;
      return;
    }
    if (!this.renderer || !M.commsView || typeof M.commsView.CommsView !== 'function') return;
    try {
      this.commsView = new M.commsView.CommsView(this.renderer.camera);
    } catch (err) {
      this._fault('commsView', err);
      this.commsView = null;
    }
  }

  /** The director's frame: where you are, whether a creature is winding up (no radio then), the skip, the bare-stone gaze. */
  _updateComms(dt, intent) {
    const cm = this.comms;
    if (!cm || !this.player || !this.level) return; // (in Chapter II `comms` is the chapter's own director: chapter2Glue.js)
    try {
      const x = this._commsCtx;
      const p = this.player;
      const idx = this.sectionIndex;
      const sec = this.level.sections ? this.level.sections[idx] : null;
      x.playing = this.state === 'playing' && p.alive && this.victoryT < 0;
      x.section = idx;
      x.depth = U.depthMeters(p.y);
      const top = sec ? Math.max(0, -sec.yTop) : 0;
      const bot = sec ? -sec.yBottom : 1;
      x.frac = bot > top ? U.clamp((x.depth - top) / (bot - top), 0, 1) : 0;
      const c = this.creature;
      let danger = !!(c && ((c.attack && c.attack.phase) || c.state === 'BURST' || c.state === 'ATTACK'));
      const dr = this.dresser;
      if (dr && !dr.isNull && dr.measuring) danger = true;
      const g = this.skitters;
      if (g && g.slots) for (let i = 0; i < g.slots.length; i++) if (g.slots[i].on && g.slots[i].attack && g.slots[i].attack.phase) danger = true;
      x.danger = danger;
      x.tense = !!(c && c.active && c.distance < 40 && (c.state === 'PURSUING' || c.state === 'APPROACHING'));
      x.skip = !!(intent && intent.confirmPressed);
      x.bloodOn = !!(this.settings && this.settings.bloodWriting);
      x.gaze = false;
      const cam = x.bloodOn && x.playing && sec && this.renderer ? this.renderer.camera : null;
      const list = cam && this.level.data ? this.level.data.blood : null;
      if (list) {
        const e = cam.matrixWorld.elements;
        const l = Math.hypot(e[8], e[9], e[10]) || 1;
        x.gaze = this.modules.comms.bloodGaze(list, sec.id, e[12], e[13], e[14], -e[8] / l, -e[9] / l, -e[10] / l);
      }
      cm.update(dt, x);
    } catch (err) {
      this._fault('comms', err);
    }
  }

  /** A death with comms on: the CONTINUITY restore plan (the cause, the killer, the count, a last line never repeated). */
  _restoreBegin(cause) {
    const cm = this.comms;
    const M = this.modules.comms;
    this.restore = null;
    if (!cm || !M || !this.player) return;
    try {
      const killer = M.restoreKiller(cause, cm.lastHurtCause, cm.clock - cm.lastHurtAt);
      cm.noteDeath(killer);
      const canRespawn = !!this.diff && this.diff.checkpoints !== 'none';
      this.restore = M.planRestore({ cause, killer, count: this.deaths, depth: U.depthMeters(this.player.y), section: this.sectionIndex, canRespawn, seed: this._runCount, previous: this._restorePrev });
      this._restorePrev = this.restore.last;
    } catch (err) {
      this._fault('comms', err);
      this.restore = null;
    }
  }

  /** The bag's icon strip + VR radial and the pickup props; optional (a failure leaves the game without them). */
  _setupBagViews() {
    const M = this.modules;
    if (!this.renderer) return;
    if (!this.bagFx && M.bagFx && typeof M.bagFx.BagFx === 'function') {
      try {
        this.bagFx = new M.bagFx.BagFx(this);
      } catch (err) {
        this._fault('bagFx', err);
        this.bagFx = null;
      }
    }
    if (!this.climbView && M.climbView && typeof M.climbView.ClimbView === 'function') {
      try {
        this.climbView = new M.climbView.ClimbView(this);
      } catch (err) {
        this._fault('climbView', err);
        this.climbView = null;
      }
    }
    if (!this.sceneDetail && M.sceneDetail && typeof M.sceneDetail.SceneDetail === 'function') {
      try {
        this.sceneDetail = new M.sceneDetail.SceneDetail(this);
      } catch (err) {
        this._fault('sceneDetail', err);
        this.sceneDetail = null;
      }
    }
    this._syncWater();
    if (!this.jetpackView && M.jetpackView && typeof M.jetpackView.JetpackView === 'function') {
      try {
        this.jetpackView = new M.jetpackView.JetpackView(this);
      } catch (err) {
        this._fault('jetpackView', err);
        this.jetpackView = null;
      }
    }
    if (!this.knockerView && M.knockerView && typeof M.knockerView.KnockerView === 'function') {
      try {
        this.knockerView = new M.knockerView.KnockerView(this);
      } catch (err) {
        this._fault('knockerView', err);
        this.knockerView = null;
      }
    }
    if (!this.pickupsView && M.pickupsView && typeof M.pickupsView.PickupsView === 'function') {
      try {
        this.pickupsView = new M.pickupsView.PickupsView(this);
      } catch (err) {
        this._fault('pickupsView', err);
        this.pickupsView = null;
      }
    }
  }

  /** The player's body (jacket, harness, legs, boots; no head). Async GLB; a failure leaves the game without a body. */
  /** RUN HIGHLIGHTS (sim/runHighlights.js): bus-driven, counts only while a run is under way; reset in start(). */
  _setupHighlights() {
    if (this.highlights) return;
    try {
      this.highlights = new RunHighlights(this.bus, () => this._inRun());
    } catch (err) {
      this._fault('highlights', err);
      this.highlights = null;
    }
  }

  _setupBodyView() {
    const M = this.modules;
    if (this.bodyView || !M.bodyView || typeof M.bodyView.BodyView !== 'function' || !this.renderer) return;
    try {
      this.bodyView = new M.bodyView.BodyView(this);
    } catch (err) {
      this._fault('bodyView', err);
      this.bodyView = null;
    }
  }

  /**
   * The Mason: the rigged, skinned model (mason_rig.glb). The older kit view (mason_kit.glb, 4.3 MB) is only its fallback, so it is fetched when
   * the rig cannot load or breaks, or with `?mason=kit`.
   */
  _loadCreature() {
    if (!this._loadMasonRig()) this._loadCreatureKit();
  }

  _loadCreatureKit() {
    const M = this.modules;
    const hasView = M.creatureView && typeof M.creatureView.CreatureView === 'function';
    const standIn = () => {
      if (this.creatureView) return;
      try {
        this.creatureView = new StandInCreatureView(this.renderer.scene);
      } catch (err) {
        this._fault('creatureView', err);
      }
    };
    if (!hasView || !M.gltf || typeof M.gltf.GLTFLoader !== 'function') {
      standIn();
      return;
    }
    try {
      const loader = new M.gltf.GLTFLoader();
      if (M.glbLoad && typeof M.glbLoad.attachKTX2 === 'function') M.glbLoad.attachKTX2(loader); // KTX2 textures of the GLB
      loader.load(
        KIT_URL,
        (gltf) => {
          this.kit = gltf;
          try {
            const View = M.creatureView.CreatureView;
            const cv = new View(this.renderer.scene, gltf);
            this.creatureView = cv;
            this._precompile(); // the creature's programs, while still on the menu
            this.bus.emit('assets:kit', { ok: true });
            // Masonry / metal / flesh detail for the creature: the level's own texture
            // sets (same manifest key as buildLevel → the renderer's cached load), so
            // nothing is decoded or uploaded twice. Optional; degrades gracefully.
            const r = this.renderer;
            if (typeof cv.setTextures === 'function' && r && typeof r.applyTextures === 'function') {
              Promise.resolve(r.applyTextures(this.textures))
                .then(() => {
                  const sets = r.materials && r.materials.sets;
                  if (sets && this.creatureView === cv) {
                    cv.setTextures(sets);
                    this._precompile(); // textured variants of its materials
                  }
                })
                .catch((err) => this._fault('creatureTextures', err));
            }
          } catch (err) {
            this._fault('creatureView', err);
            standIn();
          }
        },
        undefined,
        (err) => {
          this._fault('creatureKit', err);
          standIn();
        },
      );
    } catch (err) {
      this._fault('creatureKit', err);
      standIn();
    }
  }

  /**
   * WP-CREATURE-RIG: loads the rigged, skinned Mason (mason_rig.glb). Any failure (module, asset, construction, a later update fault) brings
   * in the kit CreatureView. `?mason=kit` asks for the kit view. @returns {boolean} true when the load has started
   */
  _loadMasonRig() {
    const M = this.modules;
    if (!M.masonRigView || typeof M.masonRigView.MasonRigView !== 'function' || !M.gltf || typeof M.gltf.GLTFLoader !== 'function') return false;
    try {
      if (typeof location !== 'undefined' && /[?&]mason=kit/.test(location.search || '')) return false;
    } catch {
      /* no location */
    }
    const failed = (name, err) => {
      this._fault(name, err);
      if (!this.creatureView) this._loadCreatureKit();
    };
    try {
      const loader = new M.gltf.GLTFLoader();
      if (M.glbLoad && typeof M.glbLoad.attachKTX2 === 'function') M.glbLoad.attachKTX2(loader); // KTX2 textures of the GLB
      loader.load(
        RIG_URL,
        (gltf) => {
          if (this.creatureView) return;
          try {
            const rig = new M.masonRigView.MasonRigView(this.renderer.scene, gltf);
            rig.bindBus(this.bus);
            const dust = this.renderer && this.renderer.fx && this.renderer.fx.creatureDust;
            rig.bindDust(dust);
            this.creatureView = rig;
            this._precompile(); // both LOD programs + atlases, on the menu
            this.bus.emit('assets:rig', { ok: true });
          } catch (err) {
            this.creatureView = null;
            failed('masonRigView', err);
          }
        },
        undefined,
        (err) => failed('masonRigAsset', err),
      );
    } catch (err) {
      this._fault('masonRigAsset', err);
      return false;
    }
    return true;
  }

  /** The rigged view failed at run time: fetch the kit CreatureView. */
  _fallbackToKit(rig) {
    if (this.creatureView !== rig) return;
    try {
      rig.dispose();
    } catch {
      /* already broken */
    }
    this.creatureView = null;
    this._loadCreatureKit();
  }

  /** Compiles every shader program the scene can need (Renderer3D.precompile; rare calls only). */
  _precompile() {
    const r = this.renderer;
    if (!r || typeof r.precompile !== 'function') return;
    this._try('renderer', () => r.precompile());
  }

  _bindWindow() {
    window.addEventListener('resize', () => this._resize());
    document.addEventListener('visibilitychange', () => this._onVisibility());
    window.addEventListener('blur', () => {
      if (this.state !== 'playing') return;
      if (this.xrActive || this.realTime - this._xrStartAt < XR_BLUR_GRACE) return; // Quest juggles focus around XR
      this.pause();
    });
    window.addEventListener('pagehide', () => {
      if (this.state === 'playing') this.pause();
    });
    document.addEventListener('pointerlockchange', () => {
      const locked = !!document.pointerLockElement;
      if (!this.input || !this.input.isFallback) return; // InputManager reports lock loss as a pause press
      if (locked) this._hadPointerLock = true;
      else if (this._hadPointerLock && this.state === 'playing' && !this.xrActive) {
        // Esc in pointer lock is swallowed by the browser: losing the lock mid-run pauses.
        this._hadPointerLock = false;
        this.pause();
      }
    });
    const unlock = () => this._unlockAudio();
    const opts = { capture: true, passive: true };
    window.addEventListener('pointerdown', unlock, opts);
    window.addEventListener('keydown', unlock, opts);
    window.addEventListener('touchend', unlock, opts);
  }

  _onVisibility() {
    if (document.hidden) {
      if (this.state === 'playing') this.pause();
      this._try('audio', () => this.audio.setPaused(true));
    } else {
      this._lastTs = null; // no giant dt after returning
      const quiet = this.state === 'paused' || this.state === 'menu';
      this._try('audio', () => this.audio.setPaused(quiet));
      this._resize();
    }
  }

  _unlockAudio() {
    if (!this.audio) return;
    try {
      this.audio.unlock();
    } catch (err) {
      this._fault('audio', err);
    }
  }

  _resize() {
    if (!this.renderer || this.xrActive) return;
    try {
      this.renderer.resize();
    } catch (err) {
      this._fault('renderer', err);
    }
  }

  _wireBus() {
    const bus = this.bus;
    bus.on('player:death', (e) => this._onPlayerDeath(e));
    // The shot is a projectile: a sharp kick when it leaves the nozzle (a whiff is lighter), a thunk when the hook bites.
    bus.on('rope:fire', (e) => {
      if (this._inRun()) this._haptic(e.hand, e.target ? 0.5 : 0.25, e.target ? 32 : 20);
    });
    bus.on('grapple:attach', (e) => {
      if (this._inRun()) this._haptic(e.hand, 0.45, 40);
    });
    bus.on('grapple:miss', (e) => {
      if (this._inRun()) this._haptic(e.hand, e.fell ? 0.2 : 0.12, 25);
    });
    bus.on('grapple:break', (e) => {
      if (!this._inRun()) return;
      this._haptic(e.hand, 0.9, 140);
      this.flash = Math.max(this.flash, 0.12);
    });
    bus.on('rope:jolt', (e) => {
      if (!this._inRun()) return;
      const k = U.clamp((finiteOr(e.speed, 0) - C.rope.joltFxSpeed) / 20, 0, 1);
      this._hapticTethered(0.35 + 0.5 * k, 60);
      // THE CATCH: a bite that saved a near-lethal fall holds the world a beat (vy = the speed before the bite, physics3d.js)
      const vy = finiteOr(e.vy, this.player ? this.player.vy : 0);
      if (this.state === 'playing' && this.catchMoment.onJolt(finiteOr(e.speed, 0), vy, this.diff && this.diff.lethalImpact, !hitstopOff() && (!this.settings || this.settings.hitStop !== false))) {
        this._hapticBoth(1, 120);
        const th = this.threat;
        if (th && !th.isNull) {
          th.value = Math.max(finiteOr(th.value, 0), 0.6); // the heart jumps, then settles at the threat's own release rate
          th.heartRate = Math.max(finiteOr(th.heartRate, 60), 130);
        }
        bus.emit('rope:catch', { speed: -vy });
      }
    });
    // SWING CHAINS (sim/flow3d.js): a rising pop per link, a toast when a scored chain of 4+ ends
    bus.on('flow:link', (e) => {
      if (this._inRun()) this._haptic(e.hand, 0.2 + 0.08 * Math.min(finiteOr(e.n, 1), 8), 40);
    });
    bus.on('flow:end', (e) => {
      if (this.state === 'playing' && e.scored && e.n >= FLOW.rewardFrom && e.reason !== 'death') this._toast(`Chain x${e.n}`, 1.4);
    });
    // The clutch paying line out: the first bite of a slip (the continuous buzz is in _updateHaptics, same curve as the audio).
    bus.on('rope:slip', (e) => {
      if (this._inRun()) this._haptic(e.hand, ropeHaptic(finiteOr(e.speed, 1), finiteOr(e.load, 2), this.time), 90);
    });
    bus.on('player:land', (e) => {
      if (!this._inRun()) return;
      const r = U.clamp(finiteOr(e.lethalRatio, 0.5), 0, 1);
      if (e.hard) {
        this._hapticBoth(0.5 + 0.5 * r, 90);
        this.flash = Math.max(this.flash, 0.1 * r);
      } else if (r > 0.25) this._hapticBoth(0.15 + 0.3 * r, 40);
    });
    bus.on('player:wallhit', (e) => {
      if (this._inRun()) this._hapticBoth(U.clamp(finiteOr(e.impact, 4) / 20, 0.15, 0.6), 50);
    });
    bus.on('platform:crumble', (e) => {
      if (!this._inRun() || !this.player) return;
      const d = Math.hypot(finiteOr(e.x, 1e9) - this.player.x, finiteOr(e.y, 1e9) - this.player.y, finiteOr(e.z, 1e9) - this.player.z);
      if (d < 8) this._hapticBoth(0.4, 120);
    });
    bus.on('creature:attack', (e) => {
      if (!this._inRun() && this.state !== 'victory') return;
      if (this.victoryT >= 0 || (e && e.gate)) {
        // Gate slam: the whole chamber rings (no camera shake: haptics + flash).
        this._hapticBoth(1, 320);
        this.flash = Math.max(this.flash, 0.55);
        return;
      }
      if (this._creatureNear(e, CREATURE_HAPTIC_RANGE)) this._hapticBoth(e && e.skit ? 0.4 : 0.7, e && e.skit ? 90 : 150);
    });
    bus.on('creature:strike', (e) => {
      if (!this._inRun() || (e && e.hit) || !this._creatureNear(e, 7)) return;
      // A near miss: the strike lands beside you — felt in both hands and a pale flash.
      this._hapticBoth(0.85, 140);
      this.flash = Math.max(this.flash, 0.18);
    });
    bus.on('creature:burst', (e) => {
      if (this._inRun() && this._creatureNear(e, e && e.skit ? 14 : CREATURE_HAPTIC_RANGE)) this._hapticBoth(e && e.skit ? 0.2 : 0.35, 60);
    });
    bus.on('trigger:rumble', (e) => {
      if (!this._inRun()) return;
      const d = (e && e.data) || {};
      const k = U.clamp(finiteOr(d.intensity, 0.6), 0, 1.5);
      this._hapticBoth(0.25 + 0.4 * Math.min(1, k), Math.round(U.clamp(finiteOr(d.duration, 0.6), 0.1, 1.5) * 1000));
      this.flash = Math.max(this.flash, 0.05 * k);
    });
    bus.on('health:damage', (e) => {
      if (!this._inRun()) return;
      const k = U.clamp(finiteOr(e.amount, 0.1) * 2.2, 0, 1);
      this._hapticBoth(0.3 + 0.7 * k, Math.round(70 + 260 * k));
    });
    // Grip climbing (sim/climb3d.js): a click as a hand takes a hold, a scrape of grit while moving over stone, a hard
    // shudder as the strength runs out, the hands slipping.
    bus.on('climb:grab', (e) => {
      if (this._inRun()) this._haptic(e.hand, 0.5, 35);
    });
    bus.on('climb:release', (e) => {
      if (!this._inRun() || !e) return;
      if (e.reason === 'slip') this._hapticBoth(0.9, 240);
      else if (e.reason !== 'death' && e.reason !== 'reset') this._haptic(e.hand, 0.16, 25);
    });
    // THE HOLDFAST (sim/holdfast3d.js): it closes (a hard grip), squeezes on the beats (lub-dub, harder when you are LOW), you tear
    // free (a snap in that hand), it crushes (a long hard pulse), the knuckles stir under your palm before it closes
    bus.on('holdfast:grip', (e) => {
      if (this._inRun() && e && e.hand) this._haptic(e.hand, 0.3, 60);
    });
    // ASSIST PACK (gripMode 'toggle', input/assistLatch.js): the squeeze that lets a latched grip go counts as the pull that frees a
    // Holdfast hand (its out-pull: no cost)
    // the look, switched in place (render/inkStyle.js): works in a run, in the menus and on the title
    bus.on('input:style', () => {
      const ink = this.settings.artStyle === 'real';
      this.applySettings({ artStyle: ink ? 'ink' : 'real' });
      this._toast(ink ? 'Look: stylized' : 'Look: realistic', 1.6);
    });
    bus.on('input:gripRelease', (e) => {
      if (e && e.hand && this._inRun() && this.holdfast && typeof this.holdfast.assistPull === 'function') this.holdfast.assistPull(e.hand);
    });
    bus.on('holdfast:close', (e) => {
      if (this._inRun() && e && e.hand) this._haptic(e.hand, e.low ? 1 : 0.9, 180);
      if (this._inRun() && !this._hfHinted) {
        // first contact (once a session): how to get your hand back
        this._hfHinted = true;
        const h = {
          duration: 6,
          text: 'A hand in the wall has yours. PULL YOUR ARM BACK HARD to tear free, reel your other tether, or hook its arm.',
          desktop: 'A hand in the wall has yours. Hold S and press SPACE (or let go of F) to tear free, reel your other tether, or hook its arm.',
        };
        this.bus.emit('hint', { text: this._hintText(h), seconds: h.duration, duration: h.duration, hint: h });
      }
    });
    bus.on('holdfast:squeeze', (e) => {
      if (!this._inRun() || !e || !e.hand) return;
      const k = U.clamp(finiteOr(e.strength, 0.7), 0.2, 1);
      this._haptic(e.hand, k, 110);
      this._hfHumT = 0.22; // the dub follows the lub: the hum waits
      const hand = e.hand;
      setTimeout(() => {
        if (this._inRun() && this.holdfast && this.holdfast.held) this._haptic(hand, k * 0.7, 80);
      }, 170);
    });
    bus.on('holdfast:tear', (e) => {
      if (this._inRun() && e && e.hand) this._haptic(e.hand, 1, 140);
    });
    bus.on('holdfast:crush', (e) => {
      if (this._inRun() && e && e.hand) this._haptic(e.hand, 1, 420);
    });
    bus.on('holdfast:outpull', (e) => {
      if (this._inRun() && e && e.hand) this._haptic(e.hand, 0.7, 120);
    });
    bus.on('holdfast:twitch', (e) => {
      const cl = this.climb || (this.physics && this.physics.climb);
      if (!this._inRun() || !cl || !e) return;
      for (let i = 0; i < 2; i++) {
        const st = cl.hands[HANDS[i]];
        if (st.gripping && Math.hypot(st.ax - e.x, st.ay - e.y, st.az - e.z) < 1.0) this._haptic(HANDS[i], 0.12, 30);
      }
    });
    bus.on('climb:scrape', (e) => {
      if (this._inRun()) this._haptic(e.hand, U.clamp(0.08 + 0.1 * finiteOr(e.speed, 1), 0.08, 0.3), 45);
    });
    bus.on('climb:strain', (e) => {
      if (!this._inRun()) return;
      const k = U.clamp(finiteOr(e.level, 0.3), 0, 1);
      const cl = this.climb;
      for (let i = 0; i < 2; i++) if (!cl || cl.hands[HANDS[i]].gripping) this._haptic(HANDS[i], 0.22 + 0.55 * k, 90);
    });
    bus.on('climb:slip', () => {
      if (this._inRun()) this.flash = Math.max(this.flash, 0.14);
    });
    bus.on('climb:hop', () => {
      if (this._inRun()) this._hapticBoth(0.35, 50);
    });
    bus.on('climb:mantle', () => {
      if (this._inRun()) this._hapticBoth(0.3, 60);
    });
    bus.on('pickup:collect', (e) => {
      if (!this._inRun()) return;
      this._hapticBoth(e && e.hand ? 0.5 : 0.3, 45);
      if (e && e.kind === ITEM.KNOCKER && this._kn.firstPick) {
        this._kn.firstPick = false; // the first knocker of a run says what it is for
        this._toast('A knocker. Throw it far: it answers for you.', 3.2);
      } else this._toast(`${ITEM_NAMES[e.kind] || 'Supplies'} taken`, 1.6);
    });
    bus.on('pickup:full', (e) => {
      if (this._inRun()) this._toast(`${ITEM_NAMES[e && e.kind] || 'Bag'}: bag is full`, 1.6);
    });
    bus.on('bag:apply', () => {
      if (this._inRun()) this._hapticBoth(0.2, 40);
      this._bagHapticT = 0;
    });
    bus.on('bag:done', (e) => {
      if (!this._inRun()) return;
      const k = e ? e.kind : -1;
      this._hapticBoth(k === ITEM.ADRENALINE ? 0.9 : 0.55, k === ITEM.ADRENALINE ? 160 : 110);
    });
    bus.on('bag:cancel', (e) => {
      if (this._inRun() && e && e.reason !== 'inactive') this._hapticBoth(0.25, 50);
    });
    bus.on('bag:refuse', (e) => {
      if (!this._inRun() || !e) return;
      const why = { empty: 'None left', full: e.kind === ITEM.BATTERY ? 'Lantern is charged' : 'Nothing to heal', active: 'Already boosted', busy: 'Already applying', dead: '', norecovery: 'No recovery this close' }[e.reason];
      if (why) this._toast(why, 1.3);
    });
    bus.on('lantern:low', () => {
      if (this._inRun()) this._toast('Lantern running low', 3);
    });
    bus.on('lantern:empty', () => {
      if (this._inRun()) this._toast('The lantern is nearly spent', 3);
    });
    bus.on('nv:on', () => {
      if (this._inRun()) this._hapticBoth(0.18, 40);
    });
    bus.on('nv:low', () => {
      if (this._inRun()) this._toast('Goggle cell low', 2.5);
    });
    bus.on('nv:flat', () => {
      if (this._inRun()) this._toast('Goggle cell flat: it trickles back', 3);
    });
    bus.on('nv:refuse', () => {
      if (this._inRun()) this._toast('Goggle cell flat', 1.6);
    });
    bus.on('checkpoint', () => {
      const h = this.health;
      if (h && this.state === 'playing') h.heal(C.health.checkpointHeal, true, true); // reaching a checkpoint patches you up (even with the Mason near)
      if (this.state === 'playing') this._snapshotBag(); // ... and a respawn returns to this bag
      if (this.hintWave) this.hintWave.progress(); // a checkpoint is progress: the blip-wave ladder restarts
    });
    // Seals (LEVEL_FUN_PLAN P1): the grating grinds open below when its ring is hooked; standing on a closed one says so
    // through the caption (ui/captions.js) only.
    bus.on('seal:open', () => {
      if (!this._inRun()) return;
      this._hapticBoth(0.3, 220);
      this._toast('Grating opens below', 2.2);
    });
    // The verbs (LEVEL_FUN_PLAN P3): the world answers (bell, ratchet, lamp: audio3d / captions); hands feel it.
    bus.on('bell:ring', (e) => {
      if (this._inRun()) this._hapticBoth(U.clamp(0.25 + finiteOr(e.speed, 3) * 0.05, 0.25, 0.8), 160);
    });
    bus.on('objective:progress', (e) => {
      if (!this._inRun() || !e) return;
      if (e.verb === 'haul' || e.verb === 'winch' || e.verb === 'breach') this._hapticTethered(0.55, 70); // a ratchet notch through the line (P4: the gear's too; P5: the keystone's haul)
      else if (e.verb === 'lamp') {
        this._haptic('left', 0.35, 90); // the lantern hand
        if (e.k < e.of) this._toast(`Lamp ${e.k} of ${e.of}`, 1.6);
      } else if (e.verb === 'survive' && e.k < e.of) this._toast(`Bolt ${e.k} of ${e.of}`, 1.6); // P5: an iris bolt withdrawn
    });
    // LEVEL_FUN_PLAN P5, the Mason: an objective's creature override (S7: escape once the iris opens); the keystone breaks;
    // the Masons' rests (a double pulse on the way in, the hands feel the stone scrape when the budget runs short)
    bus.on('objective:done', () => this._applyCreatureOverride());
    bus.on('breach:break', () => {
      if (!this._inRun()) return;
      this._hapticBoth(0.8, 180);
      this._toast('Keystone broken', 2);
    });
    bus.on('breach:hit', () => {
      if (this._inRun()) this._hapticBoth(0.6, 120);
    });
    bus.on('nook:enter', (e) => {
      if (!this._inRun() || !e || !(e.left > 0 || e.lure)) return;
      this._hapticBoth(0.3, 40);
      this._nookPulseT = 0.12; // the second pulse of the double pulse (_updateCreature)
    });
    bus.on('nook:warn', () => {
      if (this._inRun()) this._hapticBoth(0.45, 140);
    });
    bus.on('xr:recenter', () => this.recenter());
  }

  _creatureNear(e, range) {
    const p = this.player;
    if (!p || !e) return false;
    const x = finiteOr(e.x, NaN);
    if (!isFinite(x)) {
      const c = this.creature;
      return !!(c && c.distance < range);
    }
    return Math.hypot(x - p.x, finiteOr(e.y, 1e9) - p.y, finiteOr(e.z, 0) - p.z) < range;
  }

  // ===========================================================================
  // XR session lifecycle
  // ===========================================================================

  _setupXRHooks() {
    const xr = this.renderer && this.renderer.renderer ? this.renderer.renderer.xr : null;
    if (!xr) return;
    try {
      if (typeof xr.setFoveation === 'function') xr.setFoveation(1);
    } catch (err) {
      this._fault('xr', err);
    }
    xr.addEventListener('sessionstart', () => this._onXRStart());
    xr.addEventListener('sessionend', () => this._onXREnd());
  }

  _onXRStart() {
    const xr = this.renderer.renderer.xr;
    this.xrActive = true;
    this._xrFrames = 0;
    this._xrStartAt = this.realTime;
    this._lastTs = null;
    const session = typeof xr.getSession === 'function' ? xr.getSession() : null;
    this._xrSession = session;
    if (session && typeof session.addEventListener === 'function') session.addEventListener('visibilitychange', this._onXRVisibility);
    if (this.governor) this._try('governor', () => this.governor.onSessionStart(session));
    else {
      try {
        xr.setFoveation(1);
      } catch {
        /* not supported by this layer */
      }
    }
    if (!this.bootTimes.xrStart) this.bootTimes.xrStart = nowSinceNav();
    // Recentre the head on the body but keep the user's physical facing: UI3D has
    // already placed any open panel in front of the head in world space, and
    // rotating the room now would swing it away. Facing is set on start / respawn.
    this._requestRecentre(NaN);
    // Lantern on the left hand: HandsView re-parents it itself (glass core of its lantern);
    // otherwise hang it on the left hand socket.
    const input = this.input;
    const hv = this.handsView;
    if (!(hv && hv.manageLantern)) {
      const socket = (hv && hv.lanternSocket) || (input && typeof input.handSocket === 'function' ? input.handSocket('left') : null) || (input && input.lanternSocket) || null;
      if (socket) this._try('renderer', () => this.renderer.setLanternParent && this.renderer.setLanternParent(socket));
    }
    this._reissueHint();
    this._uiMode = null; // re-sync
    this._syncUIMode();
    this._unlockAudio();
    if (document.body) document.body.classList.add('xr-presenting');
    this.bus.emit('game:xr', { active: true, session });
    if (!this.input || this.input.isFallback) this.bus.emit('xr:start', { session }); // InputManager emits its own
  }

  _onXREnd() {
    const r = this.renderer;
    const session = this._xrSession;
    if (session && typeof session.removeEventListener === 'function') session.removeEventListener('visibilitychange', this._onXRVisibility);
    this._xrSession = null;
    this.xrActive = false;
    this._lastTs = null;
    if (this.governor) this._try('governor', () => this.governor.onSessionEnd());
    // Keep the world yaw the head had, then hand the camera back to desktop control.
    const cam = r.camera;
    const worldYaw = r.rig.rotation.y + yawOfQuaternion(cam.quaternion);
    cam.position.set(0, 0, 0);
    cam.quaternion.identity();
    this._headLocal.x = 0;
    this._headLocal.z = 0;
    this._setLook(worldYaw, 0);
    if (!(this.handsView && this.handsView.manageLantern)) this._try('renderer', () => r.setLanternParent && r.setLanternParent(cam));
    this._reissueHint();
    if (this.state === 'playing') this.pause();
    this._uiMode = null;
    this._syncUIMode();
    if (document.body) document.body.classList.remove('xr-presenting');
    this._resize();
    this.bus.emit('game:xr', { active: false });
    if (!this.input || this.input.isFallback) this.bus.emit('xr:end', {});
  }

  _xrVisibilityChanged() {
    const s = this._xrSession;
    if (!s) return;
    if (s.visibilityState !== 'visible') {
      // 'visible-blurred' (system menu / dialog) or 'hidden': pause.
      if (this.state === 'playing') this.pause();
      this._try('input', () => this.input.releaseAll && this.input.releaseAll());
    }
  }

  /** Requests an immersive-vr session (call from a click/trigger handler). */
  async enterVR() {
    this._unlockAudio();
    if (this.xrActive) return true;
    this._xrStartAt = this.realTime; // the browser may blur the page while the session starts
    const input = this.input;
    try {
      if (input && typeof input.enterVR === 'function' && !input.isFallback) {
        // InputManager resolves false on failure (and emits 'xr:error' itself).
        const ok = await input.enterVR();
        if (ok === false) {
          this._fault('xr', input.lastError || new Error('XR session failed'));
          this._toast('VR could not start.', 3);
          return false;
        }
      } else {
        await this._requestXRSession();
      }
      return true;
    } catch (err) {
      this._fault('xr', err);
      this.bus.emit('xr:error', { message: (err && err.message) || String(err) });
      this._toast('VR could not start.', 3);
      return false;
    }
  }

  /** Ends the immersive session (back to desktop). */
  exitVR() {
    if (this.resilience) this.resilience.markExitRequested();
    try {
      if (this.input && typeof this.input.exitVR === 'function' && !this.input.isFallback) return this.input.exitVR();
      const s = this.renderer.renderer.xr.getSession();
      if (s) return s.end();
    } catch (err) {
      this._fault('xr', err);
    }
    return null;
  }

  /** Resolves true when an immersive-vr session can be requested. */
  isVRSupported() {
    try {
      if (this.input && typeof this.input.isVRSupported === 'function' && !this.input.isFallback) return Promise.resolve(this.input.isVRSupported()).catch(() => false);
      if (typeof navigator !== 'undefined' && navigator.xr && navigator.xr.isSessionSupported) {
        return navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
      }
    } catch (err) {
      this._fault('xr', err);
    }
    return Promise.resolve(false);
  }

  /** Game-level fallback when the input module cannot start the session itself. */
  async _requestXRSession() {
    if (typeof navigator === 'undefined' || !navigator.xr) throw new Error('WebXR is not available in this browser.');
    // No 'hand-tracking' (as xrInput.js): the game needs controllers (sticks, grips, A–B).
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    const xr = this.renderer.renderer.xr;
    xr.setReferenceSpaceType('local-floor');
    await xr.setSession(session);
  }

  /** XR: makes the current head position the body centre (keeps the facing). */
  recenter() {
    if (!this.xrActive) return false;
    this._requestRecentre(NaN);
    return true;
  }

  _requestRecentre(worldYaw) {
    const r = this._recentre;
    r.pending = true;
    r.yaw = worldYaw;
    r.frames = 0;
  }

  /** Faces a world yaw: desktop sets the look; XR rotates the room around the head. */
  _face(yaw) {
    if (!isFinite(yaw)) return;
    if (this.xrActive) this._requestRecentre(yaw);
    else this._setLook(yaw, 0);
  }

  _setLook(yaw, pitch) {
    const input = this.input;
    if (input && typeof input.setLook === 'function') {
      this._try('input', () => input.setLook(yaw, pitch));
      return;
    }
    if (input && typeof input.resetLook === 'function' && !this.xrActive && !finiteOr(pitch, 0)) {
      this._try('input', () => input.resetLook(yaw));
      return;
    }
    const r = this.renderer;
    if (!r) return;
    if (isFinite(yaw)) r.rig.rotation.y = yaw;
    if (!this.xrActive) r.camera.rotation.set(finiteOr(pitch, 0), 0, 0);
  }

  // ===========================================================================
  // Run lifecycle
  // ===========================================================================

  /**
   * Starts a fresh run (call from a click handler: unlocks audio).
   * @param {string} diffKey 'normal' | 'nightmare' | 'abyss' | 'sandbox'
   */
  /** A new descent from the menu: THE LANTERN's opening cinematic first (when the setting is on), then the run. */
  startNewGame(diffKey) {
    return this.start(diffKey, { intro: true });
  }

  start(diffKey, opts) {
    if (!this.booted && !this.level) return false;
    const fallbackKey = DIFFICULTY[this.settings.lastDifficulty] ? this.settings.lastDifficulty : 'normal';
    const key = DIFFICULTY[diffKey] ? diffKey : fallbackKey;
    this._unlockAudio();
    const fromMenu = this.state === 'menu';
    const intro = !!(opts && opts.intro) && this.chapter === 1 && fromMenu && !this._continuing && !introOff() && !!this.settings && this.settings.openingCinematic !== false;
    if (this._runActive()) this._recordDepth();
    if (!this._trialStarting) this.trial = null; // SECTION TRIALS: any other start leaves the trial
    try {
      this.difficultyKey = key;
      this.diff = DIFFICULTY[key];
      this._buildWorld(this.diff, false);
    } catch (err) {
      this._fault('start', err);
      showFatal(err);
      return false;
    }
    const lvl = this.level;
    const p = this.player;
    this._runCount++;
    if (this.c2) this._try('chapter2', () => this.c2.onStart());
    this.hidePlayer = false;
    this.time = 0;
    this._runClock = 0;
    this.catchMoment.reset();
    if (this.highlights) this.highlights.reset(); // RUN HIGHLIGHTS: a new run, new maxima (a death resets nothing)
    this.deaths = 0;
    this.victoryT = -1;
    this.gateClosed = false;
    this.flash = 0;
    this.fade = fromMenu ? START_FADE : Math.max(this.fade, RESTART_FADE);
    this.deepest = p.y;
    this.sectionIndex = lvl.sectionIndexAt(p.y);
    const sp = lvl.spawn;
    this.checkpoint = { x: sp.x, y: sp.y, z: sp.z, yaw: finiteOr(sp.yaw, 0), index: -1 };
    this._creatureSection = -1;
    this.deathT = 0;
    this.deathCause = null;
    this._deathShown = false;
    this.restore = null;
    this._restorePrev = '';
    this._acc = 0;
    this._pendingJump = false;
    this._resetProgress();
    this._resetBag();
    this._ghostStart(key);

    this._try('threat', () => this.threat.reset && this.threat.reset());
    this._try('creature', () => this.creature.reset(p));
    this._try('skitter', () => this.skitters && this.skitters.reset());
    this._try('dresser', () => this.dresser.reset(p));
    this._try('holdfast', () => this.holdfast.reset(p));
    this._face(finiteOr(sp.yaw, 0));

    if (!this.trial) {
      this.settings.lastDifficulty = key;
      Storage.saveSettings(this.settings);
    }
    if (this.chapter === 1) this._bumpStat(`runs.${key}`);

    this._setState(intro ? 'intro' : 'playing');
    this._try('ui', () => this.ui.show(null));
    this._try('audio', () => this.audio.setPaused(false));
    this.bus.emit('game:start', { difficulty: key, diff: this.diff });
    if (intro) this._beginOpening();
    else this._enterSection(this.sectionIndex, 'initial');
    return true;
  }

  /**
   * THE LANTERN (sim/openingCinematic.js): the opening cinematic plays in the real Threshold. Nothing is simulated (state 'intro'); the
   * camera, the world's darkness, the hero lantern (which borrows the game's own lantern light), the Mason and the sound follow the
   * film; its last frame is the spawn view, so the run starts with no pop. A headset never has its view rotated (two static vantages).
   */
  _beginOpening() {
    const r = this.renderer;
    if (!r || !this.openingView) {
      this._enterSection(this.sectionIndex, 'initial'); // no picture: no film
      this._setState('playing');
      return;
    }
    // the hand-off: where the camera is when the run starts (the spawn eye, the spawn yaw)
    this._placeRig();
    r.rig.updateMatrixWorld(true);
    r.camera.getWorldPosition(_dcV);
    const yaw = r.rig.rotation.y;
    // floor: the rig's floor under the head (a headset rides the cradle at its own eye height over the floor: OPENING_V2_THE_COLLAR.md)
    const op = (this.opening = new OpeningCinematic({ xr: !!this.xrActive, handoff: { x: _dcV.x, y: _dcV.y, z: _dcV.z, yaw, floor: this.xrActive ? r.rig.position.y : 0 } }));
    const R = this._openingRig;
    R.skip = 0;
    R.hint = 0;
    R.lanternBase = r.lanternBase;
    R.lanternRange = r.lantern.distance;
    R.fov = r.baseFov || r.camera.fov;
    R.light = 'none';
    R.exposure = r.renderer ? r.renderer.toneMappingExposure : 0;
    const gr = r.fx && r.fx.godRays;
    R.rays = gr && gr.params ? gr.params.gain : 0; // the level's light shafts: the film holds them (no beams seen end-on from above)
    this._openingHold = null;
    this.openingHands = false;
    this.cineDark = op.s.dark;
    this.fade = 1;
    const hv = this.handsView;
    if (hv && hv.lantern) this._try('openingView', () => this.openingView.attachModel(hv.lantern));
    this.openingView.setActive(true);
    this._openingLight('hero');
    this.bus.emit('opening:begin', { xr: !!this.xrActive });
  }

  /** Who holds the game's lantern light: 'hero' (the film's lantern), 'player' (the gauntlet / the camera, as in play). */
  _openingLight(who) {
    const r = this.renderer;
    const R = this._openingRig;
    if (!r || R.light === who) return;
    R.light = who;
    if (who === 'hero' && this.openingView) {
      this._try('renderer', () => r.setLanternParent(this.openingView.socket, { x: 0, y: 0, z: 0 }, { bulb: false }));
      return;
    }
    const hv = this.handsView;
    if (hv && hv.manageLantern) hv._lanternMode = ''; // the hands view re-parents it into the gauntlet (or onto the camera) next frame
    else this._try('renderer', () => r.setLanternParent(r.camera));
  }

  _updateOpening(dt, intent) {
    const op = this.opening;
    if (!op || op.done) {
      this._endOpening(false);
      return;
    }
    op.setXR(!!this.xrActive);
    const R = this._openingRig;
    if (this._openingHold != null) op.seek(this._openingHold);
    else {
      // the skip: Esc / B at once; hold a trigger / a mouse button / Space / Enter (a headset: both triggers) for OPENING_SKIP_HOLD s
      const live = op.t >= OPENING_GRACE && op.skipping < 0;
      const h = intent && intent.hands;
      const lh = !!(h && h.left && h.left.held);
      const rh = !!(h && h.right && h.right.held);
      const dk = this.input && this.input.desktop && typeof this.input.desktop.key === 'function' ? this.input.desktop : null;
      const keys = !this.xrActive && !!dk && (dk.key('Space') || dk.key('Enter'));
      const held = live && (this.xrActive ? lh && rh : lh || rh || keys);
      R.skip = held ? R.skip + dt : Math.max(0, R.skip - dt * 3);
      if (live && intent && (intent.anyPressed || this._anyHandPressed(intent))) R.hint = 2.5;
      if (live && intent && (intent.pausePressed || intent.backPressed || R.skip >= OPENING_SKIP_HOLD)) {
        if (op.skip()) this.bus.emit('opening:skip', {});
        R.skip = 0;
      }
      const cues = op.update(dt);
      for (let i = 0; i < cues.length; i++) {
        this.bus.emit('opening:cue', { name: cues[i], t: op.t });
        if (cues[i] === 'titleHit' || cues[i] === 'knock') this._hapticBoth(cues[i] === 'titleHit' ? 0.7 : 0.35, cues[i] === 'titleHit' ? 240 : 90);
      }
      for (let i = 0; i < op.voStarted.length; i++) this.bus.emit('opening:vo', { id: op.voStarted[i].id, t: op.t });
    }
    R.hint = Math.max(0, R.hint - dt);
    const s = op.s;
    this.fade = s.fade;
    this.cineDark = s.dark;
    this.openingHands = s.player.hands > 0;
    if (s.t >= OPENING_WAKE) this._openingLight('player');
    else this._openingLight('hero');
    if (op.done) this._endOpening(op.skippedAt >= 0);
  }

  /**
   * After the rig is placed (every frame of the film): the camera (desktop: the film's camera; a headset: the vantage, never a
   * rotation), the lantern's light, the Mason's head.
   */
  _applyOpeningCam() {
    const op = this.opening;
    const r = this.renderer;
    if (!op || !r || this.state !== 'intro') return;
    const s = op.s;
    const rig = r.rig;
    const cam = r.camera;
    if (this.xrActive) {
      const ho = op.handoff;
      rig.position.x += s.vr.x - ho.x;
      rig.position.y += s.vr.y - ho.y;
      rig.position.z += s.vr.z - ho.z;
    } else {
      const c = s.cam;
      rig.position.set(c.x, c.y, c.z);
      rig.rotation.y = c.yaw;
      cam.rotation.set(c.pitch, 0, this.settings && this.settings.reducedEffects ? 0 : c.roll);
      if (Math.abs(cam.fov - c.fov) > 1e-3) {
        cam.fov = c.fov;
        cam.updateProjectionMatrix();
      }
    }
    // the light: the hero lantern's (the film's), then the gauntlet's catching at the waking
    const R = this._openingRig;
    const gl = r.renderer;
    if (gl && R.exposure > 0) gl.toneMappingExposure = R.exposure * (1 - 0.32 * s.dark); // the film's darkness reaches the haze and the glow too
    const gr = r.fx && r.fx.godRays;
    if (gr && gr.params && R.rays > 0) gr.params.gain = R.rays * s.rays;
    if (R.light === 'hero') {
      r.lanternBase = R.lanternBase * 1.35 * s.lantern.light;
      r.lantern.distance = s.lantern.range;
    } else {
      r.lanternBase = R.lanternBase * s.player.lantern;
      r.lantern.distance = R.lanternRange;
    }
    const cv = this.creatureView;
    if (cv && typeof cv.cine === 'function') {
      const m = s.mason;
      if (m.on) cv.cine({ x: m.x, y: m.y, z: m.z, fx: m.fx, fy: m.fy, fz: m.fz, gape: m.gape, eyes: m.eyes, lunge: m.lunge, bite: false });
      else if (cv._cine) cv.cine(null);
    }
  }

  _endOpening(skipped) {
    const op = this.opening;
    const r = this.renderer;
    this.opening = null;
    this._openingHold = null;
    this.cineDark = null;
    this.openingHands = false;
    const R = this._openingRig;
    if (r) {
      if (R.lanternBase > 0) r.lanternBase = R.lanternBase;
      if (R.lanternRange > 0) r.lantern.distance = R.lanternRange;
      if (R.exposure > 0 && r.renderer) r.renderer.toneMappingExposure = R.exposure;
      R.exposure = 0;
      const gr = r.fx && r.fx.godRays;
      if (gr && gr.params && R.rays > 0) gr.params.gain = R.rays;
      R.rays = 0;
      if (!this.xrActive) {
        r.camera.rotation.z = 0;
        if (R.fov > 0 && Math.abs(r.camera.fov - R.fov) > 1e-3) {
          r.camera.fov = R.fov;
          r.camera.updateProjectionMatrix();
        }
      }
    }
    this._openingLight('player');
    R.light = 'none';
    const cv = this.creatureView;
    if (cv && typeof cv.cine === 'function' && cv._cine) this._try('creatureView', () => cv.cine(null));
    if (this.openingView) this._try('openingView', () => this.openingView.setActive(false));
    if (this.state !== 'intro') return;
    this.bus.emit('opening:end', { skipped: !!skipped });
    if (op && !this.xrActive) this._setLook(op.handoff.yaw, 0); // (a headset keeps whatever turn the player made)
    this._acc = 0;
    this._setState('playing');
    this.fade = op ? op.s.fade : 0; // the film's last frame is the spawn view: no fade, no pop
    this._enterSection(this.sectionIndex, 'initial');
  }

  /** Instant restart of the current difficulty from the top. */
  restart() {
    if (this.trial) return this.startTrial(this.trial.diff, this.trial.idx, this.trial.ch); // SECTION TRIALS: R / Again = the same trial
    const key = DIFFICULTY[this.difficultyKey] ? this.difficultyKey : 'normal';
    this.bus.emit('game:restart', { difficulty: key });
    return this.start(key);
  }

  /** Is there a saved run to continue (meta/save.js)? The menu shows Continue when this is true. */
  canContinue() {
    return !!(this.save && this.save.continueInfo && this.save.continueInfo());
  }

  /**
   * Continue the saved run: starts the saved difficulty and moves to the saved checkpoint with the saved clock,
   * deaths and depth. Returns false when there is nothing to continue. Call from a click / trigger handler.
   */
  continueRun() {
    const info = this.save && this.save.continueInfo ? this.save.continueInfo() : null;
    if (!info || !DIFFICULTY[info.difficulty] || !this.booted) return false;
    if (!this.setChapter(info.chapter === 'ch2' ? 2 : 1)) return false;
    this._continuing = info;
    let ok = false;
    try {
      ok = this.start(info.difficulty);
      if (this._ghostRec) this._ghostRec.invalidate(); // a continued run is not a whole run: its ghost is never saved
      if (ok) ok = this._resumeAt(info);
    } finally {
      this._continuing = null;
    }
    if (ok) this.bus.emit('game:continue', { info });
    return ok;
  }

  /**
   * SECTION TRIALS (trialGlue.js, plans/SECTION_TRIALS.md): practise section `idx` from its checkpoint on `diffKey`, the Mason live,
   * the supplies on a fixed seed (meta/trials.js trialSeed). Modelled on continueRun. The game.trial guard keeps every run write
   * away (meta/save.js SaveService, the v1 stats, the ghost): a trial never touches the main save, its splits, medals or ghost.
   */
  startTrial(diffKey, idx, chapter) {
    if (!this.booted || !DIFFICULTY[diffKey]) return false;
    const ch = Number(chapter) === 2 ? 2 : Number(chapter) === 1 ? 1 : this.chapter === 2 ? 2 : 1;
    if (!this.setChapter(ch)) return false;
    const prev = this.trial;
    const lvl = this.level;
    const i = U.clamp(idx | 0, 0, Math.max(0, lvl && lvl.sections ? lvl.sections.length - 1 : 0));
    const sec = lvl && lvl.sections ? lvl.sections[i] : null;
    if (!this._trials) this._trials = new TrialGlue(this);
    this.trial = newTrial(i, diffKey, ch, sec && sec.id);
    if (prev && prev.idx === i && prev.diff === diffKey && prev.ch === ch) this.trial.attempt = (prev.attempt | 0) + 1;
    this._trialStarting = true;
    let ok = false;
    try {
      ok = this.start(diffKey);
      if (this._ghostRec) this._ghostRec.invalidate(); // a trial is never a whole run: no ghost
      const s = ok && this.level && this.level.sections ? this.level.sections[i] : null; // (the level of the chapter just built)
      if (s && s.id) this.trial.id = s.id;
      if (ok && i > 0) ok = this._warp(i);
    } finally {
      this._trialStarting = false;
    }
    if (!ok) {
      this.trial = null;
      return false;
    }
    if (this.splits) this.splits.partial(); // (S1 from the top: not a whole run either)
    this.time = 0;
    this.bus.emit('trial:start', { idx: i, id: this.trial.id, diff: diffKey, ch, attempt: this.trial.attempt });
    return true;
  }

  _resumeAt(info) {
    const lvl = this.level;
    const cp = info.checkpoint;
    const idx = cp.index > 0 ? Math.min(cp.index, lvl.sections.length - 1) : 0;
    if (idx > 0 && !this._warp(idx)) return false;
    // the objectives the saved run had done (also those of the checkpoint's own section, done after reaching it)
    if (this.objectives && Array.isArray(info.objectives)) this.objectives.load(info.objectives);
    if (this.splits) this.splits.partial(); // the section resumed in was not played whole in this sitting: no split for it
    this.time = Math.max(0, finiteOr(info.time, 0));
    this.deaths = Math.max(0, finiteOr(info.deaths, 0) | 0);
    const deepest = -finiteOr(info.depthMeters, 0);
    if (deepest < this.deepest) this.deepest = deepest;
    this.fade = Math.max(this.fade, START_FADE);
    return true;
  }

  /**
   * Respawns at the current checkpoint (death panel or pause menu). With
   * checkpoints 'none' (Abyss) this restarts the run.
   */
  respawn() {
    if (this.state !== 'dead' && this.state !== 'paused') return false;
    if (this.victoryT >= 0 || !this.player) return false;
    if (this.trial) return this.restart(); // SECTION TRIALS: rising again is the next attempt (no relay, no restore)
    if (!this.diff || this.diff.checkpoints === 'none') return this.restart();
    const cp = this.checkpoint;
    const p = this.player;
    this.level.reset();
    if (this.objectives) this.objectives.reapply(); // seals stay as they were: an objective done stays done after a death
    p.reset(cp.x, cp.y, cp.z);
    if (this.health) this.health.reset(); // a respawn restores full health
    if (this.physics && this.physics.climb) this.physics.climb.reset(); // ... and a fresh grip
    this._restoreBag(); // ... and the bag as it was at the checkpoint (supplies taken since lie there again)
    this.tethers.reset();
    this._acc = 0;
    this._pendingJump = false;
    this.deathT = 0;
    this._deathShown = false;
    this.restore = null; // (the restore overlay fades out as the relay fades in)
    const idx = this.level.sectionIndexAt(cp.y);
    if (idx !== this.sectionIndex) this._enterSection(idx, 'respawn');
    else if (idx !== this._creatureSection) this._setCreatureSection(idx);
    this._try('creature', () => this.creature.onRespawn(p));
    this._try('skitter', () => this.skitters && this.skitters.onRespawn(p));
    this._try('dresser', () => this.dresser.onRespawn(p));
    this._try('holdfast', () => this.holdfast.onRespawn(p));
    if (this.roaches) this.roaches.clear(); // a respawn / warp wakes to an empty floor
    if (this.c2) this._try('chapter2', () => this.c2.onRespawn()); // CHAPTER II: the phase of the lamp you wake at
    this._applyCreatureOverride(); // (P5: S7 respawned into after its iris opened: escape again)
    this._try('threat', () => this.threat.reset && this.threat.reset());
    this._face(cp.yaw);
    this.flash = 0;
    this.fade = Math.max(this.fade, RESPAWN_FADE);
    this._setState('playing');
    this._try('ui', () => this.ui.show(null));
    this._try('audio', () => this.audio.setPaused(false));
    this.bus.emit('game:respawn', { x: cp.x, y: cp.y, z: cp.z, index: cp.index });
    return true;
  }

  /** Pauses a run in progress (B / menu / Esc / focus loss). */
  pause() {
    if (this.state !== 'playing') return false;
    this._setState('paused');
    this._try('audio', () => this.audio.setPaused(true));
    this._try('ui', () => this.ui.show('pause', this._pauseInfo()));
    this.bus.emit('game:pause', {});
    return true;
  }

  /** Resumes a paused run. */
  resume() {
    if (this.state !== 'paused') return false;
    this._acc = 0;
    this._lastTs = null;
    // A pause clears the input's held state (pointer-lock loss, an XR blur), while the
    // tethers still think the button is down: their safety net would drop every
    // attached rope on the first frame. Ropes stay attached until a fresh
    // press / release on that hand (the same rule as debugAttach); a trigger held
    // through a plain pause still lets go on its release edge.
    const t = this.tethers;
    if (t) for (let k = 0; k < 2; k++) t.hands[HANDS[k]].held = false;
    this._setState('playing');
    this._try('audio', () => this.audio.setPaused(false));
    this._try('ui', () => this.ui.show(null));
    this.bus.emit('game:resume', {});
    return true;
  }

  /** Abandons the run and returns to the main menu (attract mode). */
  quitToMenu() {
    if (this._runActive()) this._recordDepth();
    this.trial = null; // SECTION TRIALS: the menu leaves the trial
    try {
      this._enterAttract();
    } catch (err) {
      this._fault('menu', err);
    }
    this._try('ui', () => this.ui.hideHint && this.ui.hideHint());
    this._try('ui', () => this.ui.show('menu'));
    this._try('audio', () => this.audio.setPaused(true));
    this.bus.emit('game:menu', {});
    return true;
  }

  /** Sandbox only: teleport to the checkpoint of section i (resumes if paused). */
  warpToSection(i) {
    if (this.difficultyKey !== 'sandbox') return false;
    return this._warp(i);
  }

  _warp(i) {
    if (!this.level || !this.player) return false;
    // Not during the victory gate slam: victoryT would keep counting and open the
    // victory screen in the section warped to (respawn() refuses for the same reason).
    if (this.victoryT >= 0) return false;
    if (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'dead') return false;
    const lvl = this.level;
    const idx = U.clamp(i | 0, 0, Math.max(0, lvl.sections.length - 1));
    const cp = lvl.checkpointFor(idx, 'all');
    const p = this.player;
    if (this._ghostRec) this._ghostRec.invalidate(); // a warped run is not a whole run: no ghost
    // Sandbox warp / Continue: every seal above the section warped to is open (objectives below stay as they are).
    if (this.objectives) this.objectives.markDoneThrough(idx);
    p.reset(cp.x, cp.y, cp.z);
    if (this.health) this.health.reset();
    if (this.physics && this.physics.climb) this.physics.climb.reset();
    this.tethers.reset();
    this._acc = 0;
    this._pendingJump = false;
    this.deathT = 0;
    this._deathShown = false;
    this.restore = null;
    this.checkpoint = { x: cp.x, y: cp.y, z: cp.z, yaw: finiteOr(cp.yaw, 0), index: finiteOr(cp.index, idx) };
    if (cp.y < this.deepest) this.deepest = cp.y;
    this._skipProgressAbove(cp.y);
    this._lastHint = null;
    this._try('ui', () => this.ui.hideHint && this.ui.hideHint());
    this._enterSection(idx, 'warp');
    this.hintWave.reset();
    this._try('creature', () => this.creature.onRespawn(p));
    this._try('skitter', () => this.skitters && this.skitters.onRespawn(p));
    this._try('dresser', () => this.dresser.onRespawn(p));
    this._try('holdfast', () => this.holdfast.onRespawn(p));
    if (this.roaches) this.roaches.clear(); // a respawn / warp wakes to an empty floor
    this._applyCreatureOverride();
    this._try('threat', () => this.threat.reset && this.threat.reset());
    if (this.knocker) this.knocker.reset(); // (a warp: no knocker left knocking where you were)
    this._kn.aiming = false;
    this._face(cp.yaw);
    this.fade = Math.max(this.fade, RESTART_FADE);
    this._setState('playing');
    this._try('ui', () => this.ui.show(null));
    this._try('audio', () => this.audio.setPaused(false));
    this.bus.emit('game:warp', { index: idx });
    return true;
  }

  /**
   * Merges a partial settings object into the live settings (the same object
   * every module holds), persists it and emits settings:changed.
   */
  applySettings(partial) {
    const s = this.settings;
    if (!s) return null;
    if (!partial || typeof partial !== 'object') return s;
    const D = SETTINGS_DEFAULTS;
    for (const k of Object.keys(partial)) {
      const v = partial[k];
      if (k in D) {
        if (typeof v === typeof D[k] && (typeof v !== 'number' || isFinite(v))) s[k] = v;
      } else if (typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && isFinite(v))) {
        s[k] = v; // UI-only extras ride along in memory
      }
    }
    s.volume = U.clamp(finiteOr(s.volume, D.volume), 0, 1);
    s.aimAssist = U.clamp(finiteOr(s.aimAssist, D.aimAssist), 0.6, 1.4);
    s.ropeCooldown = U.clamp(finiteOr(s.ropeCooldown, D.ropeCooldown), 0, 6);
    s.turnSpeed = U.clamp(finiteOr(s.turnSpeed, D.turnSpeed), 0.5, 2);
    s.mouseSensitivity = U.clamp(finiteOr(s.mouseSensitivity, D.mouseSensitivity), 0.3, 3);
    if (s.dominantHand !== 'left' && s.dominantHand !== 'right') s.dominantHand = D.dominantHand;
    if (!DIFFICULTY[s.lastDifficulty]) s.lastDifficulty = 'normal';
    sanitizeHeightSettings(s);
    sanitizeUxSettings(s);
    Storage.saveSettings(s);
    this._try('audio', () => this.audio.setVolume(s.volume));
    this._try('input', () => this.input.applySettings && this.input.applySettings(s));
    if (this.objectives) this.objectives.setSqualls(s.windSqualls !== false); // LEVEL_FUN_PLAN P6: the wind squalls switch
    this.bus.emit('settings:changed', { settings: s });
    return s;
  }

  // ===========================================================================
  // World construction
  // ===========================================================================

  /** (Re)builds the per-run objects for a difficulty. Reuses the level when the variant matches. */
  _buildWorld(diff, attract) {
    const M = this.modules;
    const variant = diff.levelVariant || 'normal';
    const chapter = this.chapter === 2 && M.chapter2Data && M.chapter2Data.LEVEL_DATA_CH2 ? 2 : 1;
    const key = `${chapter}:${variant}`;
    if (this.level && this._levelVariant === key) this.level.reset();
    else {
      const data = chapter === 2 ? M.chapter2Data.LEVEL_DATA_CH2 : M.levelData && M.levelData.LEVEL_DATA_3D ? M.levelData.LEVEL_DATA_3D : undefined;
      U.depthOffset = chapter === 2 ? M.chapter2Data.CHAPTER2_DEPTH_OFFSET : 0; // the depth readout continues Chapter I's
      // Free attach (CONFIG.targeting.freeAttach): the hook bites any surface; the plain traversal rings are retired.
      this.level = new M.level.Level3D(data, variant, { freeAttach: C.targeting.freeAttach !== false && !freeAttachOff() });
      this._levelVariant = key;
    }
    const lvl = this.level;
    const spawn = lvl.spawn || { x: 0, y: 0, z: 0, yaw: 0 };
    if (this.player) this.player.reset(spawn.x, spawn.y, spawn.z);
    else this.player = new Player3D(spawn.x, spawn.y, spawn.z);

    // Per-run objects get a scoped bus so their subscriptions die with them.
    if (this._runBus) this._runBus.dispose();
    const old = this.creature;
    if (old && typeof old.destroy === 'function') this._try('creature', () => old.destroy());
    this._runBus = scopedBus(this.bus);
    this.tethers = new TetherSystem(lvl, diff, this._runBus, this.settings);
    this.physics = new Physics3D(lvl, diff, this._runBus);
    this._guardKill(this.physics);
    const cdiff = attract ? inactiveDiff(diff) : diff;
    const CreatureCls = M.creature && M.creature.Creature3D;
    this.creature = null;
    if (typeof CreatureCls === 'function') {
      try {
        this.creature = new CreatureCls(lvl, cdiff, this._runBus, { seed: (0x9e3779b1 * (this._runCount + 1)) >>> 0 });
      } catch (err) {
        this._fault('creature', err);
      }
    }
    if (!this.creature) this.creature = nullCreature();
    // the Mason hunts only while the player is hurt (the menu's attract flight keeps its own inactive creature)
    if (!attract && !huntAlways() && typeof this.creature.setHuntGate === 'function') this.creature.setHuntGate(true);
    this.skitters = null;
    const SkitterCls = M.skitter && M.skitter.SkitterGroup;
    if (typeof SkitterCls === 'function' && !skitterOff()) {
      try {
        this.skitters = new SkitterCls(lvl, cdiff, this._runBus, { seed: (0x9e3779b1 * (this._runCount + 1)) >>> 0 });
      } catch (err) {
        this._fault('skitter', err);
      }
    }
    // THE DRESSER: hunts only while the player is whole (setGate; ?dresser=always ungated, ?dresser=off none). Not in the menu's
    // attract flight. It reads the tethers (which ring to cut) and releases them when it cuts.
    const oldD = this.dresser;
    if (oldD && typeof oldD.destroy === 'function') this._try('dresser', () => oldD.destroy());
    this.dresser = null;
    const DresserCls = M.dresser && M.dresser.Dresser3D;
    const dm = dresserMode();
    if (!attract && dm !== 'off' && typeof DresserCls === 'function') {
      try {
        this.dresser = new DresserCls(lvl, diff, this._runBus, { seed: (0x85ebca6b * (this._runCount + 1)) >>> 0, tethers: this.tethers });
        this.dresser.setGate(dm !== 'always');
      } catch (err) {
        this._fault('dresser', err);
        this.dresser = null;
      }
    }
    if (!this.dresser) this.dresser = nullDresser();
    // THE HOLDFAST: sites are data on the climb zones (section.creature.holdfast); it pins the climb's hands (Climb3D.pin), reads
    // the grapple shots on the run bus. Not in the attract flight; ?holdfast=off none.
    const oldH = this.holdfast;
    if (oldH && typeof oldH.destroy === 'function') this._try('holdfast', () => oldH.destroy());
    this.holdfast = null;
    const HoldfastCls = M.holdfast && M.holdfast.Holdfast3D;
    if (!attract && holdfastMode() !== 'off' && typeof HoldfastCls === 'function') {
      try {
        this.holdfast = new HoldfastCls(lvl, diff, this._runBus, { climb: this.physics.climb, tethers: this.tethers });
      } catch (err) {
        this._fault('holdfast', err);
        this.holdfast = null;
      }
    }
    if (!this.holdfast) this.holdfast = nullHoldfast();
    const tc = this._threatCtx;
    tc.player = this.player;
    tc.creature = this.creature;
    tc.tethers = this.tethers;
    tc.diff = diff;
    tc.level = lvl;
    // The bag and the supplies of this run (empty / unseeded until start() resets them).
    this.bag = new Inventory3D(this._runBus);
    this.nv = new NightVision3D(this._runBus);
    this.holster = new Holster3D(this._runBus);
    this.holster.setEnabled(!holsterOff());
    this.jet = new Jetpack3D(this._runBus);
    this.knocker = new Knocker3D(this._runBus);
    this.knocker.enabled = this._knockerOn();
    this.vista = new VistaWind(this._runBus);
    this.vista.enabled = !windOff();
    this.vista.reset(lvl);
    if (this.roaches) this.roaches.destroy();
    this.roaches = attract ? null : new Roaches(this._runBus, { seed: (0x2545f491 * (this._runCount + 1)) >>> 0 });
    if (this.roaches) this.roaches.reset(lvl);
    this.pickups = new Pickups3D(lvl, this._runBus);
    this.pickups.knockers = this._knockerOn(); // the rare extra knockers in the supplies
    // The seals (LEVEL_FUN_PLAN P1): a new run closes every one (the constructor resets); the menu's attract camera flies
    // down the shaft through all of them open.
    this.flow = new Flow3D(this._runBus, this.player); // SWING CHAINS (sim/flow3d.js): bus-driven, rebuilt (= reset) with each world
    this.flow.lantern = diff.bag === false ? null : this.bag; // the 4+ link charge goes through the bag (none where the bag is off)
    this.objectives = null;
    try {
      this.objectives = new Objectives3D(lvl, diff, this._runBus);
      this.objectives.lantern = this.bag; // a lamp relight burns lantern charge (LEVEL_FUN_PLAN P3)
      this.objectives.physics = this.physics; // a rockfall lane hurts through the run's health (LEVEL_FUN_PLAN P4)
      // the wind squalls (LEVEL_FUN_PLAN P6): Physics3D asks the objectives' clock for the push; Settings › Comfort stills them
      this.objectives.setSqualls(!this.settings || this.settings.windSqualls !== false);
      this.physics.wind = this.objectives;
      if (attract) this.objectives.openAll();
      this.objectiveHint = new ObjectiveHint(); // the 20 s trigger highlight (sim/objectiveHint.js)
      this.hintWave.reset(); // ... and its blip-wave ladder
    } catch (err) {
      this._fault('objectives', err);
      if (lvl.sealSolids) for (const s of lvl.sealSolids) s.active = false; // no objectives: every seal open, today's level
    }
    // Section splits (LEVEL_FUN_PLAN item 12): started by _enterSection, taken at each new section and at the goal.
    this.splits = new SplitClock(lvl.sections.map((s) => s.id));
    // CHAPTER II: the director (tolls, the Usher, the exam, the hook), its views
    if (this.c2) {
      this._try('chapter2', () => this.c2.dispose());
      this.c2 = null;
    }
    if (chapter === 2 && M.chapter2Glue && typeof M.chapter2Glue.Chapter2Glue === 'function') {
      try {
        this.c2 = new M.chapter2Glue.Chapter2Glue(this);
        this._ensureLevelView(); // (the views need the renderer's scene: the level view first)
        this.c2.build(lvl, this.objectives, this._runBus, Object.assign({}, diff, { key: this.difficultyKey }), attract);
      } catch (err) {
        this._fault('chapter2', err);
        this.c2 = null;
      }
    } else if (this._c2views) {
      this._try('chapter2', () => {
        for (const k of ['lamp', 'mere', 'usher']) if (this._c2views[k] && this._c2views[k].dispose) this._c2views[k].dispose();
        this._c2views = null;
      });
    }
    this._ensureLevelView();
  }

  /**
   * Wraps physics.kill so god mode, the victory sequence and non-playing
   * states veto deaths before any player:death event (physics3d.js untouched).
   */
  _guardKill(physics) {
    const game = this;
    const original = physics.kill;
    physics.kill = function (player, tethers, cause, impact) {
      if (game._godMode || game.victoryT >= 0 || game.state !== 'playing') return;
      original.call(this, player, tethers, cause, impact);
    };
  }

  // ---- the bag (sim/inventory3d.js, sim/pickups3d.js) -------------------------------------------------------------

  /** A new run: an empty bag, a full lantern and this run's supplies (seeded from a saved run counter: a new layout each run). */
  _resetBag() {
    if (!this.bag) return;
    this.bag.reset();
    // THE KNOCKER: a new run starts with 1 (Sandbox 2, Nightmare 1, Abyss 0) and none in the world
    const kOn = this._knockerOn();
    this.bag.seed(ITEM.KNOCKER, kOn ? knockerStart(this.difficultyKey) : 0);
    this.bag.snapshot();
    this._kn.firstPick = true;
    this._kn.aiming = false;
    if (this.knocker) {
      this.knocker.enabled = kOn;
      this.knocker.reset();
    }
    if (this.pickups) this.pickups.knockers = kOn;
    if (this.pickups) this.pickups.weaponDiff = this.weapons ? this.weapons.pickupDiff() : ''; // SOLDIER_WEAPONS.md: the soldiers' kit
    if (this.pickups) {
      const tr = this.trial; // SECTION TRIALS: the same supplies every attempt (0x7a1a1 + section), the run counter untouched
      const n = tr ? 0 : (finiteOr(Storage.get('supplyRuns', 0), 0) | 0) + 1;
      if (!tr) Storage.set('supplyRuns', n);
      this.pickups.setLevel(this.level);
      const seed = tr ? trialSeed(tr.idx) : (Math.imul(n, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
      this.pickups.reset(seed);
      this.pickups.snapshot();
      // a NEW run: the starting fuel and every can back. (A respawn does neither: the tank stays as the death left it.)
      if (this.wristMap) this.wristMap.reset();
      if (this.vista) this.vista.reset(this.level);
      if (this.wristComputer) this.wristComputer.reset();
      if (this.jet) this.jet.reset(this.level && this.level.data ? this.level.data.supplies : [], seed, this.level && this.level.sections ? this.level.sections.length : 0);
    }
    this.player.speedMul = 1;
  }

  _snapshotBag() {
    if (this.bag) this.bag.snapshot();
    if (this.nv) this.nv.snapshot();
    if (this.pickups) this.pickups.snapshot();
  }

  _restoreBag() {
    if (this.bag) this.bag.restore();
    if (this.nv) this.nv.restore();
    if (this.holster) this.holster.reset(); // a respawn: both guns back in their holsters
    if (this.jet) this.jet.onRespawn(); // ... but the fuel does NOT come back, and a can that was taken stays taken
    if (this.knocker) this.knocker.reset(); // the knockers lying about are gone; the bag KEEPS its knocker count (like the fuel)
    this._kn.aiming = false;
    if (this.pickups) this.pickups.restore();
    if (this.player) this.player.speedMul = 1;
  }

  /** Bag input, the apply channel, adrenaline, the lantern charge and the pickups, once per run frame. */
  _updateBag(dt, intent, live) {
    const bag = this.bag;
    const p = this.player;
    if (!bag || !p) return;
    const health = this.health;
    if (live) {
      const ib = intent.bag;
      if (ib) {
        if (ib.cycle) {
          const n = Math.min(4, Math.abs(ib.cycle | 0));
          for (let i = 0; i < n; i++) bag.cycle(ib.cycle > 0 ? 1 : -1);
        }
        if (ib.cancel) bag.cancel('cancel');
        if (ib.slot >= 0 && ib.slot < 4) {
          bag.select(ib.slot);
          bag.use(ib.slot, health);
        } else if (ib.use) bag.use(bag.selected, health);
      }
    }
    bag.update(dt, health, live, this.hood ? this.hood.drainMul : 1); // THE HOOD: a covered flame burns slower
    p.speedMul = bag.speedMul;
    if (live && this.pickups) {
      let a = null;
      let b = null;
      const input = this.input;
      if (this.xrActive && input && typeof input.handPose === 'function' && typeof input.gripValue === 'function') {
        const hp = input.handPose('left');
        const A = this._handA;
        A.x = hp.x;
        A.y = hp.y;
        A.z = hp.z;
        A.grip = input.gripValue('left');
        A.ok = typeof input.handTracked === 'function' ? input.handTracked('left') : true;
        const hq = input.handPose('right');
        const Bh = this._handB;
        Bh.x = hq.x;
        Bh.y = hq.y;
        Bh.z = hq.z;
        Bh.grip = input.gripValue('right');
        Bh.ok = typeof input.handTracked === 'function' ? input.handTracked('right') : true;
        a = A;
        b = Bh;
      }
      this.pickups.update(dt, p, bag, a, b);
      this._updateJetCans(a, b);
    }
    // First aid ratchet: a soft tick in the hands while a long channel runs.
    const ap = bag.applying;
    if (ap.active && ap.dur >= 1.2) {
      this._bagHapticT -= dt;
      if (this._bagHapticT <= 0) {
        this._bagHapticT = 0.28;
        this._hapticBoth(0.1 + 0.12 * (ap.t / ap.dur), 22);
      }
    }
  }

  /**
   * The wrist computer's map (sim/wristMap.js): M latches it open on a screen; in a headset raising the right wrist toward the face for a
   * moment opens it (the right gun must be holstered: a gun lifted to aim is not a look at the watch). Closed in every menu, when dead, when paused.
   */
  _updateWristMap(dt, intent, live) {
    const wm = this.wristMap;
    if (!wm) return;
    const r = this.renderer;
    const xr = !!this.xrActive;
    let head = null;
    let hand = null;
    let ok = false;
    if (live && xr && r && r.camera && this.input && typeof this.input.handPose === 'function') {
      const cam = r.camera;
      cam.updateWorldMatrix(true, false);
      cam.getWorldPosition(_dcV);
      cam.getWorldDirection(_dcW);
      head = this._wmHead || (this._wmHead = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 });
      head.x = _dcV.x;
      head.y = _dcV.y;
      head.z = _dcV.z;
      head.fx = _dcW.x;
      head.fy = _dcW.y;
      head.fz = _dcW.z;
      const hp = this.input.handPose('right');
      hand = this._wmHand || (this._wmHand = { x: 0, y: 0, z: 0 });
      hand.x = hp.x;
      hand.y = hp.y;
      hand.z = hp.z;
      ok = typeof this.input.handTracked === 'function' ? !!this.input.handTracked('right') : true;
    }
    if (live && intent && intent.mapPressed) wm.toggle();
    const gunOut = !!(this.holster && this.holster.out && this.holster.out[1]);
    wm.update(dt, { live: !!live && !!this.player && this.player.alive !== false, xr, head, hand, handOk: ok, gunOut });
  }

  /** THE KNOCKER is on: the setting (default on) and not ?knocker=off. */
  _knockerOn() {
    return !knockerOff() && !(this.settings && this.settings.knocker === false);
  }

  /** The knocker's refusal context: dead / not live (paused, a cutscene, the intro, the victory). */
  _knockerCtx() {
    const c = this._kn.ctx;
    const p = this.player;
    c.dead = !p || p.alive === false || this.state === 'dead';
    c.busy = this.state !== 'playing' || this.victoryT >= 0 || !!this.opening || !!(this.deathScene && this.deathScene.active);
    return c;
  }

  /** Not in play: no aiming, no knocker in a hand (back in the bag), no arc. */
  _knockerIdle() {
    this._kn.aiming = false;
    if (this.knocker) {
      this.knocker.drawable = false;
      this.knocker.putBack();
    }
  }

  /**
   * THE KNOCKER's input (sim/knocker3d.js), once per live run frame. Desktop: G held charges (0..1 s: a tap lobs ~6 m, a full
   * charge ~19 m along the view, lofted), an aim arc shows, the release throws. Touch: the KNOCK button throws a tap lob. VR: the
   * bag gesture's draw puts one in the hand, the grip's release throws it with the hand's velocity (too gentle: back in the bag).
   */
  _updateKnockerInput(dt, intent) {
    const k = this.knocker;
    const bag = this.bag;
    const p = this.player;
    const K = this._kn;
    if (!k || !bag || !p) return;
    k.enabled = this._knockerOn();
    const ctx = this._knockerCtx();
    const count = bag.counts[ITEM.KNOCKER];
    k.drawable = k.refusal(count, ctx) === '';
    const r = this.renderer;
    const ki = intent && intent.knocker;
    const vr = intent && intent.bag ? intent.bag.vr : null;
    if (this.xrActive && vr) {
      K.aiming = false;
      const input = this.input;
      const poseOk = !!input && typeof input.handPose === 'function';
      if (vr.drawRefused) k._refuse(k.refusal(count, ctx) || 'busy');
      if (vr.drawn >= 0 && poseOk) {
        const hp = input.handPose(HANDS[vr.drawn]);
        k.hold(HANDS[vr.drawn], hp.x, hp.y, hp.z, count, ctx);
      }
      if (k.held >= 0 && poseOk) {
        const hs = k.slots[k.held];
        const hp = input.handPose(hs.hand);
        k.moveHeld(hp.x, hp.y, hp.z, r && r.rig ? r.rig.rotation.y : NaN);
      }
      if (vr.thrown >= 0 && k.held >= 0) {
        const hand = HANDS[vr.thrown];
        const hv = input && typeof input.handVelocity === 'function' ? input.handVelocity(hand, K.hv) : K.hv;
        const v = knockerVrVel(hv.x, hv.y, hv.z, K.v);
        const hs = k.slots[k.held];
        if (v.speed > 0 && k.tryThrow(bag, ctx, hs.x, hs.y, hs.z, v.vx, v.vy, v.vz)) this._haptic(hand, 0.55, 70);
        else if (k.putBack()) {
          k._refuse('gentle'); // let go without a throw: it is back in the bag
          this._haptic(hand, 0.15, 25);
        }
      }
      return;
    }
    if (!ki || !r || !r.camera) return;
    if (ki.pressed) {
      const why = k.refusal(count, ctx);
      if (why) {
        k._refuse(why);
        if (why === 'empty' && this.realTime - K.emptyT > 3) {
          K.emptyT = this.realTime;
          this._toast('No knocker left', 1.4);
        }
      } else {
        K.aiming = true;
        K.held = 0;
      }
    }
    if (!K.aiming) return;
    if (!ki.held && !ki.released) {
      K.aiming = false; // the key went up while the run was not taking input (a pause, a menu): no throw
      K.n = 0;
      return;
    }
    K.held += dt;
    // the throw's origin: the right hand, just ahead of the eye (the eye itself if that is inside a solid)
    const cam = r.camera;
    cam.updateWorldMatrix(true, false);
    cam.getWorldPosition(_dcV);
    cam.getWorldDirection(_dcW);
    const e = cam.matrixWorld.elements;
    const o = K.o;
    o.x = _dcV.x + _dcW.x * 0.35 + e[0] * 0.14 - e[4] * 0.12;
    o.y = _dcV.y + _dcW.y * 0.35 + e[1] * 0.14 - e[5] * 0.12;
    o.z = _dcV.z + _dcW.z * 0.35 + e[2] * 0.14 - e[6] * 0.12;
    const lv = this.level;
    if (lv && (lv.pointInSolid(o.x, o.y, o.z) || lv.segmentBlocked(_dcV.x, _dcV.y, _dcV.z, o.x, o.y, o.z, 0))) {
      o.x = _dcV.x;
      o.y = _dcV.y;
      o.z = _dcV.z;
    }
    const v = knockerThrowVel(K.held, _dcW.x, _dcW.y, _dcW.z, K.v);
    // the body's own motion goes with the throw
    const bvx = finiteOr(p.vx, 0);
    const bvy = finiteOr(p.vy, 0);
    const bvz = finiteOr(p.vz, 0);
    if (ki.released) {
      K.aiming = false;
      K.n = 0;
      k.tryThrow(bag, ctx, o.x, o.y, o.z, v.vx + bvx, v.vy + bvy, v.vz + bvz);
      return;
    }
    K.n = knockerArc(lv, o.x, o.y, o.z, v.vx + bvx, v.vy + bvy, v.vz + bvz, K.arc, 40, 0.05);
  }

  /**
   * The jetpack's ignition (sim/jetpack3d.js): both triggers within 90 ms, J on a keyboard, or Space in the air on a screen, while falling
   * with no rope attached. A chord that lights it swallows its presses (no rope shot); with no fuel they stay ordinary shots.
   */
  _updateJetpack(intent) {
    const jet = this.jet;
    const p = this.player;
    if (!jet || !p || !intent) return;
    jet.enabled = !jetOff();
    let want = false;
    const ih = intent.hands;
    if (ih) {
      for (let k = 0; k < 2; k++) {
        const hi = ih[HANDS[k]];
        if (hi && hi.pressed && jet.chord(HANDS[k], this.realTime)) want = true;
      }
    }
    if (intent.jetPressed) want = true;
    // a keyboard / touch player has no second trigger: Space while falling (a jump needs the ground, so the press is free)
    else if (intent.jumpPressed && !p.grounded && !p.tethered && p.airTime > 0.3 && p.vy <= -JET.minFall) want = true;
    if (!want) return;
    if (jet.request(p, !!p.tethered)) {
      if (intent !== this._blank && ih) {
        ih.left.pressed = false;
        ih.right.pressed = false;
      }
      this._pendingJump = false;
      p.jumpBuffer = 0;
    }
  }

  /** Chapter I's water: built for the level on the scene (rebuilt when the level changes, gone in Chapter II). `?water=off` leaves it out. */
  _syncWater() {
    const want = this.chapter === 1 && this.level && this.renderer && !waterOff() ? this.level : null;
    const have = this.waterView ? this.waterView.level : null;
    if (want === have) return;
    if (this.waterView) {
      this.waterView.dispose();
      this.waterView = null;
    }
    if (want) this.waterView = new WaterView(this);
  }

  /** Chapter I's skeletons and blood (planned at once from the level; the assets load behind the run). `?remains=off` leaves them out. */
  _syncSetPieces() {
    const want = this.level && this.renderer && !setsOff() ? this.level : null;
    const have = this.setView ? this.setView.level : null;
    if (want === have) return;
    if (this.setView) {
      this.setView.dispose();
      this.setView = null;
      this._svCompiled = false;
    }
    if (want) this.setView = new SetPiecesView(this);
  }

  _syncRemains() {
    const want = this.chapter === 1 && this.level && this.renderer && !remainsOff() ? this.level : null;
    const have = this.remainsView ? this.remainsView.level : null;
    if (want === have) return;
    if (this.remainsView) {
      this.remainsView.dispose();
      this.remainsView = null;
      this._rvCompiled = false;
    }
    if (want) this.remainsView = new RemainsView(this);
  }

  /** The nearest fall / stream as a sound: a level (distance, size), a pan from where it lies against the view. */
  _updateWaterSound() {
    const wv = this.waterView;
    const p = this.player;
    const W = this.waterNear;
    if (!wv || !p || this.state === 'menu') {
      W.k = 0;
      return;
    }
    const n = nearestWater(wv.list, p.rx, p.ry, p.rz, 60);
    if (!n) {
      W.k = 0;
      return;
    }
    const f = n.f;
    const size = U.clamp(0.35 + (f.w * (f.kind === 'stream' ? Math.min(f.len, 6) : Math.min(f.len, 40))) / 60, 0.35, 1);
    W.k = (1 - U.smoothstep(5, 60, n.d)) * size * f.flow;
    const cam = this.renderer && this.renderer.camera;
    let pan = 0;
    if (cam) {
      const e = cam.matrixWorld.elements;
      const dx = f.x - p.rx;
      const dz = f.z - p.rz;
      const l = Math.hypot(dx, dz) || 1;
      pan = U.clamp(((dx / l) * e[0] + (dz / l) * e[2]) * 0.9, -0.9, 0.9) * U.smoothstep(2, 14, n.d); // up close it fills both ears
    }
    W.pan = pan;
    W.bright = U.clamp(0.35 + f.flow * 0.35 + (f.kind === 'stream' ? -0.2 : 0.1), 0.2, 1);
  }

  /** Fuel cans: the body (or a gripping hand in VR) within reach takes one. */
  _updateJetCans(a, b) {
    const jet = this.jet;
    const p = this.player;
    if (!jet || !p) return;
    const hands = this._jetHands || (this._jetHands = [{ x: 0, y: 0, z: 0, grip: false }, { x: 0, y: 0, z: 0, grip: false }]);
    let h = null;
    if (a && b) {
      hands[0].x = a.x;
      hands[0].y = a.y;
      hands[0].z = a.z;
      hands[0].grip = a.ok !== false && a.grip > 0.6;
      hands[1].x = b.x;
      hands[1].y = b.y;
      hands[1].z = b.z;
      hands[1].grip = b.ok !== false && b.grip > 0.6;
      h = hands;
    }
    const c = jet.collect(p.x, p.y, p.z, h);
    if (c) {
      this._hapticBoth(0.5, 120);
      this._try('ui', () => this.ui.toast && this.ui.toast('FUEL CAN  ·  TANK ' + Math.round(jet.fuel * 100) + ' %'));
    }
  }

  /**
   * The holsters: H / right stick click stows or draws both, a press draws a holstered gun (the shot waits for it, then goes), a gun left
   * alone on the ground goes back after a few seconds. The ground walk is 20 % slower while a gun is out (Player3D.walkMul).
   */
  _updateHolster(dt, intent, live) {
    const h = this.holster;
    const p = this.player;
    if (!h || !p) return;
    if (live && intent && intent.holsterPressed) h.toggle();
    const th = this.tethers ? this.tethers.hands : null;
    const c = this._holsterCtx || (this._holsterCtx = { live: false, grounded: false, busy: [false, false] });
    c.live = live;
    c.grounded = !!p.grounded;
    for (let i = 0; i < 2; i++) {
      const st = th ? th[i === 0 ? 'left' : 'right'] : null;
      c.busy[i] = !!(st && (st.rope.attached || st.flying || st.buffer > 0));
    }
    h.step(dt, intent, c);
    p.walkMul = h.walkMul;
  }

  /**
   * The night vision goggles: the toggle (desktop N / VR Y tap / touch), the cell, the one-time hint when the shaft first goes too dark
   * to read. The renderer takes the darkness off with `nv.k`; the lantern is not touched.
   */
  _updateNightVision(dt, intent, live) {
    const nv = this.nv;
    if (!nv) return;
    if (live && intent && intent.nvPressed) {
      if (nv.toggle() && this._nvHint < 2) this._nvHint = 2;
    }
    nv.update(dt, live);
    // the first time the world is dark enough that the lantern alone will not do (depth darkness >= 0.18, ~ the third section)
    if (live && this._nvHint === 0 && this.renderer && depthDarknessAt(this.renderer.depthF || 0) >= 0.18) {
      this._nvHint = 1;
      // TUTORIAL v2 (ui/tutorial.js 'nv'): with the hints on, the tutorial shows it at a quiet moment (until learned on nv:on)
      if (this.settings && this.settings.tutorialHints !== false) this.bus.emit('nv:dark', NV_DARK_EV);
      else this._toast(this.xrActive ? 'Too dark. Tap Y: night vision' : 'Too dark. Press N: night vision', 5);
    }
  }

  /** Dims the lantern with its charge through the renderer's public fields (lanternBase, lantern.distance). */
  _updateLantern() {
    const r = this.renderer;
    const bag = this.bag;
    if (!r || !r.lantern) return;
    let L = this._lantern0;
    if (!L || L.renderer !== r) L = this._lantern0 = { renderer: r, base: typeof r.lanternBase === 'number' ? r.lanternBase : NaN, range: finiteOr(r.lantern.distance, 0) };
    const st = this.state;
    const inRun = !!bag && !this.hidePlayer && (st === 'playing' || st === 'paused' || st === 'dead' || st === 'victory');
    let f = inRun ? bag.lanternFactor * lanternFadeAt(r.depthF || 0) : 1; // the lantern fades with depth (sim/nightVision3d.js)
    if (inRun && this.flow && this.flow.flare > 0) f *= 1 + 0.5 * this.flow.flare; // a swing-chain link flares it (sim/flow3d.js)
    if (inRun && bag.lanternCharge <= C.bag.lanternLow && st === 'playing') {
      // a low battery stutters (bounded, never a strobe)
      const t = this.realTime;
      f *= 1 - 0.14 * Math.max(0, Math.sin(t * 13.1) * Math.sin(t * 4.3 + 1));
    }
    const hood = inRun && this.hood && this.hood.k > 0 ? this.hood : null; // THE HOOD: the flame pinched to a slit, the shaft goes black
    if (hood) f *= hood.lightMul; // x(1 - 0.93 k)
    r.lanternLevel = f / (inRun ? lanternFadeAt(r.depthF || 0) : 1); // (the drawn circle does not shrink with depth: it has to matter most down there)
    if (L.base === L.base) r.lanternBase = L.base * f;
    else r.lantern.intensity *= f;
    if (L.range > 0) r.lantern.distance = L.range * (0.6 + 0.4 * f) * (hood ? hood.rangeMul : 1); // x(0.25 + 0.75 (1 - k))
  }

  /** Menu background: the level of the last difficulty, the view drifting down the shaft. */
  _enterAttract() {
    const key = DIFFICULTY[this.settings.lastDifficulty] ? this.settings.lastDifficulty : 'normal';
    this.difficultyKey = key;
    this.diff = DIFFICULTY[key];
    this._buildWorld(this.diff, true);
    this._try('creature', () => this.creature.reset(this.player));
    this._try('skitter', () => this.skitters && this.skitters.reset());
    this._try('dresser', () => this.dresser.reset(null));
    this._try('holdfast', () => this.holdfast.reset(null));
    this._try('threat', () => this.threat.reset && this.threat.reset());
    this.hidePlayer = true;
    this.time = 0;
    this._runClock = 0;
    this.deaths = 0;
    this.victoryT = -1;
    this.gateClosed = false;
    this.flash = 0;
    this.fade = Math.max(this.fade, 0.6);
    this._override = null;
    const lvl = this.level;
    const a = this._attract;
    a.t = 0;
    a.top = lvl.spawn ? lvl.spawn.y : lvl.bounds.maxY;
    const lastSec = lvl.sections[lvl.sections.length - 1];
    a.bottom = Math.min(a.top - 10, (lastSec ? lastSec.checkpoint.y : lvl.bounds.minY) + 6);
    a.y = a.top;
    a.fading = -1; // fade in
    if (!this._attractPath || this._attractPath.level !== lvl || this._attractPath.top !== a.top) {
      try {
        this._attractPath = this._buildAttractPath(a.top, a.bottom);
      } catch (err) {
        this._fault('attract', err);
        this._attractPath = null;
      }
    }
    this.sectionIndex = lvl.sectionIndexAt(a.y);
    this.deepest = a.y;
    this._face(finiteOr(lvl.spawn && lvl.spawn.yaw, 0));
    this._setState('menu');
  }

  _resetProgress() {
    const lvl = this.level;
    const n = lvl.sections.length;
    this._seen.length = n;
    for (let i = 0; i < n; i++) this._seen[i] = false;
    const hints = this._hintList;
    const triggers = this._triggerList;
    hints.length = 0;
    triggers.length = 0;
    for (let i = 0; i < n; i++) {
      const sec = lvl.sections[i];
      const hl = sec.hints || [];
      for (let j = 0; j < hl.length; j++) if (hl[j] && isFinite(hl[j].y)) hints.push({ y: hl[j].y, hint: hl[j], section: i });
      const tl = sec.triggers || [];
      for (let j = 0; j < tl.length; j++) if (tl[j] && isFinite(tl[j].y)) triggers.push({ y: tl[j].y, trigger: tl[j], section: i });
    }
    // Descending: the player crosses them top → bottom.
    hints.sort((a, b) => b.y - a.y);
    triggers.sort((a, b) => b.y - a.y);
    this._hintCursor = 0;
    this._triggerCursor = 0;
    this._hintQueue.length = 0;
    this._hintCooldown = 0;
    this._lastHint = null;
  }

  /** Marks hints / triggers above y as already fired (warps / teleports never spam them). */
  _skipProgressAbove(y) {
    while (this._hintCursor < this._hintList.length && this._hintList[this._hintCursor].y >= y) this._hintCursor++;
    while (this._triggerCursor < this._triggerList.length && this._triggerList[this._triggerCursor].y >= y) this._triggerCursor++;
    this._hintQueue.length = 0;
  }

  // ===========================================================================
  // Main loop
  // ===========================================================================

  _startLoop() {
    this._lastTs = null;
    this._running = true;
    this.renderer.renderer.setAnimationLoop(this._loopFn);
  }

  _stopLoop() {
    this._running = false;
    try {
      if (this.renderer) this.renderer.renderer.setAnimationLoop(null);
    } catch {
      /* already gone */
    }
  }

  /** setAnimationLoop callback (rAF on desktop, XRSession frames in VR). */
  _loop(time, frame) {
    if (!this._running) return;
    const now = typeof time === 'number' && isFinite(time) ? time : nowMs();
    let realDt = this._lastTs === null ? 1 / 72 : (now - this._lastTs) / 1000;
    this._lastTs = now;
    if (!(realDt >= 0)) realDt = 0;
    if (realDt > 0 && realDt < 0.25) {
      this._frameAvg += (realDt - this._frameAvg) * 0.1;
      this.fps = 1 / this._frameAvg;
    }
    const dt = Math.min(realDt, C.MAX_FRAME_DT);
    if (this.xrActive) this._xrFrames++;
    if (this.resilience) this.resilience.heartbeat(nowMs());
    if (!this.booted) {
      this._loadingFrame(dt, frame); // content still loading: the loading scene, head-tracked
      return;
    }
    if (this.governor && this.xrActive) this.governor.sample(realDt, frame);
    const rgov = this.renderer && this.renderer.governor;
    if (rgov) {
      // render-side governor (lighting tiers): mirrors platform/governor.js in XR, steps by itself on desktop; 0 = not a measuring state
      const st = this.state;
      rgov.update(st === 'playing' || st === 'dead' ? realDt * 1000 : 0);
    }
    const tw = nowMs(); // LOADING_OPTIMIZATION.md: this frame's main-thread work without the dressing job sets the job's next budget
    const lvw = this.renderer && this.renderer.levelView;
    if (lvw) lvw._pumpMs = 0;
    try {
      if (this._frozen) {
        // Debug manual stepping: presentation keeps running (rig, views, UI, render),
        // but only AT3D.debug.step advances the simulation.
        this.realTime += dt;
        this._updateRig();
        this._updateFeedback(dt, true); // head-in-wall darkening only
        this._updateViews(dt);
        this._updateUI(dt);
        this._render(dt);
      } else {
        this._frame(dt, true);
      }
      this._frameErrors = 0;
    } catch (err) {
      this._frameErrors++;
      this._fault('frame', err);
      if (this._frameErrors >= FATAL_FRAME_ERRORS) {
        this._stopLoop();
        showFatal(err);
      }
    }
    this._frameWorkMs = nowMs() - tw - (lvw ? lvw._pumpMs || 0 : 0);
  }

  /** One frame. `doRender` is false for headless debug stepping. */
  _frame(dt, doRender) {
    this.realTime += dt;
    try {
      const intent = this._readInput(dt);
      this.intent = intent;
      // If a DOM handler (UI click / key) changed the state or screen since the
      // last frame, the same press must not act a second time here.
      const external = this.state !== this._endState || this._uiScreen() !== this._endUi;
      this._consumed = false;
      if (!external) this._handleGlobalEdges(intent);
      const runIntent = this._consumed ? this._blank : intent;
      this._applyTurn(dt, intent);
      switch (this.state) {
        case 'playing':
        case 'dead': {
          // THE CATCH: the world (physics, creature, run clock) slows together; the head, views and haptics keep real time
          const sdt = dt * this.catchMoment.step(dt);
          this._updateRun(sdt, runIntent);
          if (this.flow) this.flow.step(sdt);
          break;
        }
        case 'paused':
          break;
        case 'intro':
          this._updateOpening(dt, intent);
          break;
        case 'victory':
          this._updateVictoryScene(dt);
          break;
        default:
          this._updateAttract(dt);
      }
      this._updateRig();
      this._updateFeedback(dt);
      this._updateHaptics(dt);
      this._updateViews(dt);
      this._updateUI(dt);
      if (doRender) this._render(dt);
      this._updateAudio(dt);
    } finally {
      this._endFrame();
    }
  }

  _readInput(dt) {
    let intent = null;
    try {
      intent = this.input.update(dt) || this.input.intent || null;
    } catch (err) {
      this._fault('input', err);
    }
    if (this._override) return this._fillOverrideIntent();
    return intent && intent.hands ? intent : this._blank;
  }

  _endFrame() {
    try {
      this.input.endFrame();
    } catch (err) {
      this._fault('input', err);
    }
    const o = this._override;
    if (o) {
      for (let i = 0; i < EDGE_KEYS.length; i++) o[EDGE_KEYS[i]] = false;
      if (o.hands) {
        for (let k = 0; k < 2; k++) {
          const h = o.hands[HANDS[k]];
          if (h) {
            h.pressed = false;
            h.released = false;
          }
        }
      }
      if (o.ui) o.ui.click = false;
      if (o.tether) o.tether.pressed = o.tether.released = o.tether.cut = false;
      if (o.knocker) {
        o.knocker.pressed = false;
        o.knocker.released = false;
      }
    }
    this._endState = this.state;
    this._endUi = this._uiScreen();
  }

  _uiScreen() {
    return this.ui && this.ui.current !== undefined ? this.ui.current : null;
  }

  _anyHandPressed(intent) {
    const h = intent.hands;
    return !!(h && ((h.left && h.left.pressed) || (h.right && h.right.pressed)));
  }

  _handleGlobalEdges(intent) {
    const s = this.state;
    if (intent.pausePressed) {
      if (s === 'playing') {
        this.pause();
        this._consumed = true;
        return;
      }
      if (s === 'paused' && (this._uiScreen() === 'pause' || this._uiFallback || this.ui.current === undefined)) {
        this.resume();
        this._consumed = true;
        return;
      }
    }
    if (intent.restartPressed && (s === 'playing' || s === 'dead' || s === 'victory' || s === 'paused')) {
      this.restart();
      this._consumed = true;
      return;
    }
    if (s === 'dead' && (intent.confirmPressed || intent.jumpPressed || this._anyHandPressed(intent))) {
      const sc = this.deathScene;
      if (sc.active && !sc.done) {
        // the scene is still playing: a press cuts it short (once it may be: never in its first beats), the next one rises again
        if (sc.skip()) this.deathT = Math.max(this.deathT, sc.panelAt);
        this._consumed = true;
        return;
      }
      if (this.deathT - this.deathLead >= DEATH_PANEL_DELAY) {
        this.respawn();
        this._consumed = true;
        return;
      }
    }
    if (this._uiFallback) {
      // No menus: any confirm / trigger starts, continues or restarts.
      const go = intent.confirmPressed || this._anyHandPressed(intent) || (intent.ui && intent.ui.click);
      if (s === 'menu' && go) {
        this.start(this.settings.lastDifficulty);
        this._consumed = true;
      } else if (s === 'victory' && go && this.victoryT > VICTORY_DELAY + 0.8) {
        this.restart();
        this._consumed = true;
      } else if (s === 'paused' && (go || intent.backPressed)) {
        this.resume();
        this._consumed = true;
      }
    }
  }

  /** XR smooth turn (no snap, no vignette — user decision). Desktop: 0 (the mouse turns). */
  _applyTurn(dt, intent) {
    let rate = finiteOr(intent.turnRate, 0);
    let step = 0;
    if (this.settings && this.settings.turnMode === 'snap') {
      // WP-UX comfort option: the stick snaps the view by settings.snapAngle, once per push (smooth turning stays the default).
      step = snapTurnStep(this._snapState || (this._snapState = makeSnapState()), rate, SNAP_FULL_RATE * U.clamp(finiteOr(this.settings.turnSpeed, 1), 0.25, 3), this.settings.snapAngle);
      rate = 0;
    }
    if ((rate === 0 && step === 0) || !this.renderer || this.state === 'dead') return;
    // Hanging by a hand in VR: the hold would be dragged round by a turn about the head. Turn your body instead.
    const cl = this.physics ? this.physics.climb : null;
    if (cl && cl.holding && cl.mode === 1) return;
    this.renderer.rig.rotation.y += rate * dt + step;
    if (step !== 0) this.bus.emit('comfort:snap', { dir: step > 0 ? 1 : -1 });
  }

  // ---- per-state updates -------------------------------------------------------

  _updateRun(dt, intent) {
    const p = this.player;
    const t = this.tethers;
    this._updateHood(dt, intent); // THE HOOD (before the bag: the drain reads it)
    this._updateBag(dt, intent, this.state === 'playing' && p.alive && this.victoryT < 0);
    this._updateNightVision(dt, intent, this.state === 'playing' && p.alive && this.victoryT < 0);
    if (this.state === 'playing' && p.alive) {
      this._updateHolster(dt, intent, true);
      this._updateJetpack(intent);
      this._updateWristMap(dt, intent, true);
      if (this.ties) {
        try {
          this.ties.input(dt, intent);
        } catch (err) {
          this._fault('ties', err);
        }
      }
      if (this.weapons) {
        try {
          this.weapons.input(dt, intent); // SOLDIER_WEAPONS.md: before the knocker (it takes G / the VR draw when a weapon is selected)
        } catch (err) {
          this._fault('weapons', err);
        }
      }
      this._updateKnockerInput(dt, intent);
      if (this.vista) this.vista.update(dt, p);
      t.updateTargets(p, intent);
      t.handleInput(p, intent, dt);
      this._stepPhysics(dt, intent);
    } else {
      if (t.hands.left.target || t.hands.right.target) {
        t.hands.left.target = null;
        t.hands.right.target = null;
      }
      this._acc = 0;
      this._pendingJump = false;
      this.alpha = 0;
      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
    }
    // Render interpolation between the last two physics states.
    p.rx = p.prevX + (p.x - p.prevX) * this.alpha;
    p.ry = p.prevY + (p.y - p.prevY) * this.alpha;
    p.rz = p.prevZ + (p.z - p.prevZ) * this.alpha;

    this._runClock += dt;
    if (this.victoryT < 0) this.time += dt; // counts while playing or dead
    if (this._ghostRec && this.victoryT < 0) this._ghostRec.sample(this.time, p.x, p.y, p.z); // GHOST LANTERN: 10 Hz on the run clock
    if (this.trial && this._trials) this._trials.tick(intent); // SECTION TRIALS: the trial clock (held at 0 until the first input / movement)

    if (this.knocker && this.state === 'playing') {
      // the flight and the clack run with the run's clock (never while paused); only the Mason answers it
      this.knocker.update(dt, this.level, this.creature && !this.creature.isNull ? this.creature : null);
    }
    if (this.knocker && (this.state !== 'playing' || !p.alive)) this._knockerIdle();
    if (this.weapons) {
      try {
        this.weapons.step(dt); // SOLDIER_WEAPONS.md: the grenades fly and go off (the run's clock), the blast's own damage
      } catch (err) {
        this._fault('weapons', err);
      }
    }
    if (this.ties) {
      try {
        this.ties.step(dt); // TETHERS.md: before the Mason moves: what holds it
      } catch (err) {
        this._fault('ties', err);
      }
    }
    this._updateCreature(dt);
    if (this.loose) {
      try {
        this.loose.step(dt); // LOOSE_OBJECTS.md: after the Mason moved: what it knocks over, lifts and throws
      } catch (err) {
        this._fault('loose', err);
      }
    }
    this._updateThreat(dt);
    this._updateComms(dt, intent);

    if (this.state === 'playing' && p.alive) this._updateProgress(dt);
    if (this.state === 'dead') this._updateDeath(dt);
    if (this.state === 'playing' && this.victoryT >= 0) {
      this.victoryT += dt;
      if (this.victoryT >= VICTORY_DELAY) this._finishVictory();
    }
  }

  /** Fixed-step accumulator; jumpPressed reaches exactly one physics step. */
  _stepPhysics(dt, intent) {
    const PDT = C.PHYSICS_DT;
    const p = this.player;
    const si = this._stepIntent;
    if (this.physics.health) this.physics.health.god = this._godMode || this.victoryT >= 0; // no damage in god mode or during the victory sequence
    if (intent.jumpPressed) this._pendingJump = true;
    const mv = intent.move;
    si.move.x = mv ? U.clamp(finiteOr(mv.x, 0), -1, 1) : 0;
    si.move.z = mv ? U.clamp(finiteOr(mv.z, 0), -1, 1) : 0;
    si.reel = U.clamp(finiteOr(intent.reel, 0), -1, 1);
    si.brake = !!intent.brake;
    // MASON STRIKES: knocked down / getting up / staggered: the step intent is scaled (it is rebuilt from the raw input every frame, so
    // nothing latches); a jump pressed while down is dropped, not buffered
    if (this.hits && this.hits.applyIntent(si)) this._pendingJump = false;
    const ih = intent.hands;
    si.hands.left.yank = ih && ih.left ? U.clamp(finiteOr(ih.left.yank, 0), 0, 1) : 0;
    si.hands.right.yank = ih && ih.right ? U.clamp(finiteOr(ih.right.yank, 0), 0, 1) : 0;
    this._prepareClimb(intent, si, dt);
    if (this.objectives) this._lanternProbe();
    this._acc += dt;
    let steps = 0;
    while (this._acc >= PDT - 1e-9) {
      if (steps >= C.MAX_STEPS_PER_FRAME) {
        this._acc = 0; // drop the backlog rather than spiral
        break;
      }
      si.jumpPressed = this._pendingJump;
      this._pendingJump = false;
      if (this.jet) {
        // the jetpack's push (0 unless it is burning): added to the vertical speed, the step applies gravity and the floor
        const up = this.jet.step(PDT, p, !!p.tethered);
        if (up > 0) p.vy += up * PDT;
      }
      this.physics.step(p, this.tethers, si, PDT);
      if (this.objectives) this.objectives.step(PDT, p, this.tethers, si, this.time);
      if (this.c2) this.c2.step(PDT, p);
      this._acc -= PDT;
      steps++;
      if (!p.alive || this.state !== 'playing') {
        this._acc = 0;
        break;
      }
    }
    if (this._acc < 0) this._acc = 0;
    this.alpha = p.alive ? U.clamp(this._acc / PDT, 0, 1) : 0;
  }

  /**
   * The lantern probe for the S4 lamps (LEVEL_FUN_PLAN P3, Objectives3D.setProbe), once per frame and only while a lamp is
   * cold: in XR the lantern itself (the left hand); on a screen the lantern rides the view, so the probe is the point of
   * the view ray (at most PROBE_RAY m out) nearest a cold lamp: walk up and look at it.
   */
  _lanternProbe() {
    const O = this.objectives;
    if (!O.wantsProbe || this.state !== 'playing') {
      O.setProbe(0, 0, 0, false);
      return;
    }
    const dbg = this._debugProbe;
    if (dbg) {
      O.setProbe(dbg.x, dbg.y, dbg.z, dbg.on);
      return;
    }
    if (this.xrActive) {
      const hv = this.handsView;
      const input = this.input;
      const sock = (hv && hv.lanternSocket) || (input && typeof input.handSocket === 'function' ? input.handSocket('left') : null);
      if (sock && typeof sock.getWorldPosition === 'function') {
        sock.getWorldPosition(_probeV);
        O.setProbe(_probeV.x, _probeV.y, _probeV.z, true);
        return;
      }
    }
    const cam = this.renderer && this.renderer.camera;
    if (!cam || typeof cam.getWorldPosition !== 'function') {
      O.setProbe(0, 0, 0, false);
      return;
    }
    cam.getWorldPosition(_probeV);
    cam.getWorldDirection(_probeD);
    let best = Infinity;
    let bx = 0;
    let by = 0;
    let bz = 0;
    for (let i = 0; i < O.fixtures.length; i++) {
      const f = O.fixtures[i];
      if (f.kind !== 'lamp' || O.fixtureDone(i)) continue;
      const t = U.clamp((f.x - _probeV.x) * _probeD.x + (f.y - _probeV.y) * _probeD.y + (f.z - _probeV.z) * _probeD.z, 0, PROBE_RAY);
      const qx = _probeV.x + _probeD.x * t;
      const qy = _probeV.y + _probeD.y * t;
      const qz = _probeV.z + _probeD.z * t;
      const d = Math.hypot(f.x - qx, f.y - qy, f.z - qz);
      if (d < best) {
        best = d;
        bx = qx;
        by = qy;
        bz = qz;
      }
    }
    O.setProbe(bx, by, bz, best < Infinity);
  }

  /**
   * Grip climbing (sim/climb3d.js), once per frame before the physics steps: copies the climb intent, turns each palm into a
   * point relative to the body (the rig follows the body's render position, so hand - body does not depend on where the body
   * moves this frame), lets the model probe which hands are in reach of a hold, and gives a grip that is a grab to the climb
   * (no rope yank on it; on the desktop Space is the hop, not the reel).
   */
  _prepareClimb(intent, si, dt) {
    const climb = this.physics ? this.physics.climb : null;
    const sc = si.climb;
    const ic = intent.climb;
    if (!climb || !sc) return;
    const p = this.player;
    if (!ic || this.state !== 'playing' || this.victoryT >= 0) {
      sc.vr = false;
      sc.grab.left = false;
      sc.grab.right = false;
      sc.hands.left.ok = false;
      sc.hands.right.ok = false;
      si.hands.left.pull = si.hands.right.pull = 0;
      this._ropePull.reset();
      climb.probe(p, null);
      return;
    }
    sc.vr = !!ic.vr && !!this.xrActive;
    sc.fwd = finiteOr(ic.fwd, 0);
    sc.side = finiteOr(ic.side, 0);
    sc.rx = finiteOr(ic.rx, 1);
    sc.rz = finiteOr(ic.rz, 0);
    sc.fx = finiteOr(ic.fx, 0);
    sc.fz = finiteOr(ic.fz, -1);
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      sc.grab[h] = !!ic.grab[h];
      const a = ic.hands[h];
      const b = sc.hands[h];
      b.ok = !!a.ok && isFinite(a.x) && isFinite(a.y) && isFinite(a.z);
      if (b.ok) {
        b.rx = a.x - p.rx;
        b.ry = a.y - p.ry;
        b.rz = a.z - p.rz;
      }
    }
    climb.tethers = this.tethers; // rope holds (the other hand's line) and surface holds need the lines
    climb.probe(p, sc);
    // THE HOLDFAST reads the raw frame (before the climb mutes the yank / the desktop reel): the rope out-pulling it, the desktop tear
    const hf = this._hfIn;
    hf.reel = si.reel;
    hf.yankL = si.hands.left.yank;
    hf.yankR = si.hands.right.yank;
    hf.jump = hf.jump || !!intent.jumpPressed;
    hf.back = sc.fwd < -0.5;
    hf.grabL = sc.grab.left;
    hf.grabR = sc.grab.right;
    for (let k = 0; k < 2; k++) if (climb.suppressYank(HANDS[k])) si.hands[HANDS[k]].yank = 0;
    if (climb.holding && !sc.vr) si.reel = 0;
    this._prepareRopePull(si, sc, climb, dt);
  }

  /**
   * VR hand pull (sim/ropePull.js), once per frame: for each hand with a line out, how fast the hand is drawn back from the anchor
   * (relative to the body) becomes `si.hands[h].pull` (m/s of line to reel in); Physics3D.step feeds it to the winch.
   */
  _prepareRopePull(si, sc, climb, dt) {
    const rp = this._ropePull;
    const th = this.tethers;
    const p = this.player;
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const rope = th && th.hands ? th.hands[h].rope : null;
      const b = sc.hands[h];
      let on = !!(sc.vr && rope && rope.attached && rope.anchor && b.ok && !climb.hands[h].gripping);
      let nx = 0;
      let ny = 0;
      let nz = 0;
      if (on) {
        nx = p.x - rope.anchor.x;
        ny = p.y - rope.anchor.y;
        nz = p.z - rope.anchor.z;
        const d = Math.hypot(nx, ny, nz);
        if (d < 0.3) on = false;
        else {
          nx /= d;
          ny /= d;
          nz /= d;
        }
      }
      si.hands[h].pull = rp.step(k, on, b.rx, b.ry, b.rz, nx, ny, nz, dt);
    }
  }

  _updateProgress(dt) {
    const p = this.player;
    const lvl = this.level;
    if (p.y < this.deepest) this.deepest = p.y;
    const idx = lvl.sectionIndexAt(p.y);
    if (idx !== this.sectionIndex && idx >= 0) this._enterSection(idx, 'progress');

    const hl = this._hintList;
    while (this._hintCursor < hl.length && hl[this._hintCursor].y >= p.y) {
      this._queueHint(hl[this._hintCursor].hint);
      this._hintCursor++;
    }
    const tl = this._triggerList;
    while (this._triggerCursor < tl.length && tl[this._triggerCursor].y >= p.y) {
      const entry = tl[this._triggerCursor];
      this._triggerCursor++;
      this._fireTrigger(entry);
    }
    this._updateHints(dt);

    if (this.victoryT < 0 && lvl.inGoal(p.x, p.y, p.z)) this._beginVictory();
    if (this._godMode && p.y < lvl.bounds.minY - C.player.fallDeathMargin * 0.8) {
      // God mode never dies: fell out of the world → back to the checkpoint.
      const cp = this.checkpoint;
      p.reset(cp.x, cp.y, cp.z);
      this.tethers.reset();
    }
  }

  /** Section bookkeeping. mode: 'progress' | 'initial' | 'respawn' | 'warp'. */
  _enterSection(idx, mode) {
    const lvl = this.level;
    const sec = lvl.sections[idx];
    if (!sec) return;
    if (this.trial && this._trials && this._trials.sectionEntered(idx, mode)) return; // SECTION TRIALS: the next section ends the trial
    this.sectionIndex = idx;
    const first = !this._seen[idx];
    this._seen[idx] = true;
    if (this.splits) this._split(this.splits.enter(idx, mode, this.time));
    this.bus.emit('section:enter', { index: idx, section: sec, first, mode });
    // The creature follows the deepest section reached; respawns / warps
    // re-apply the section the player is actually in.
    if (mode === 'progress' ? idx > this._creatureSection : idx !== this._creatureSection) this._setCreatureSection(idx);
    if (mode === 'progress' || mode === 'initial') {
      const cp = lvl.checkpointFor(idx, (this.diff && this.diff.checkpoints) || 'all');
      const cpIndex = cp ? finiteOr(cp.index, lvl.sectionIndexAt(cp.y)) : -1;
      if (cp && cpIndex > this.checkpoint.index) {
        this.checkpoint = { x: cp.x, y: cp.y, z: cp.z, yaw: finiteOr(cp.yaw, 0), index: cpIndex };
        // UI3D toasts "Checkpoint" and audio chimes on this event: only for real progress,
        // never for the run's starting checkpoint.
        if (mode === 'progress') this.bus.emit('checkpoint', { index: cpIndex, x: cp.x, y: cp.y, z: cp.z });
      }
    }
  }

  _setCreatureSection(idx) {
    this._creatureSection = idx;
    const sec = this.level.sections[idx];
    this._try('creature', () => this.creature.setSection(idx, sec, this.player));
    this._try('skitter', () => this.skitters && this.skitters.setSection(idx, this.player));
    this._try('dresser', () => this.dresser.setSection(idx, sec, this.player));
    this._applyCreatureOverride();
  }

  /**
   * LEVEL_FUN_PLAN P5: an objective done in the creature's section lays its `after` over the section's creature config (S7:
   * escape once the iris has opened): on objective:done, a section change, a respawn and a warp.
   */
  _applyCreatureOverride() {
    const c = this.creature;
    const O = this.objectives;
    if (!c || typeof c.setOverride !== 'function') return;
    const si = this._creatureSection >= 0 ? this._creatureSection : this.level && this.player ? this.level.sectionIndexAt(this.player.y) : -1;
    const o = O && si >= 0 ? O.creatureOverrideFor(si) : null;
    this._try('creature', () => c.setOverride(o, si));
  }

  _queueHint(hint) {
    const q = this._hintQueue;
    if (q.length >= HINT_QUEUE_MAX) q.shift();
    q.push(hint);
  }

  _updateHints(dt) {
    if (this._hintCooldown > 0) this._hintCooldown -= dt;
    if (this._hintCooldown > 0 || this._hintQueue.length === 0) return;
    const h = this._hintQueue.shift();
    const text = this._hintText(h);
    const secs = finiteOr(h.duration, HINT_DEFAULT_SECONDS);
    if (text) {
      // UI3D listens: it picks the VR / desktop wording from `hint` itself.
      this.bus.emit('hint', { text, seconds: secs, duration: secs, hint: h });
      this._lastHint = h;
      this._lastHintUntil = this.realTime + secs;
    }
    this._hintCooldown = Math.min(secs, HINT_GAP);
  }

  /** Entering / leaving VR mid-hint: show it again in the other wording for the time left. */
  _reissueHint() {
    const h = this._lastHint;
    const left = this._lastHintUntil - this.realTime;
    if (!h || left < 1 || (this.state !== 'playing' && this.state !== 'paused')) return;
    const text = this._hintText(h);
    if (text) this.bus.emit('hint', { text, seconds: left, duration: left, hint: h, reissue: true });
  }

  /** VR wording by default; desktop wording when not presenting. */
  _hintText(h) {
    if (!this.xrActive && h.desktop) return h.desktop;
    return h.text || h.desktop || '';
  }

  _toast(text, seconds) {
    this._try('ui', () => this.ui.showToast && this.ui.showToast(text, seconds));
    this.bus.emit('toast', { text, seconds });
  }

  _fireTrigger(entry) {
    const t = entry.trigger;
    const p = this.player;
    const payload = { name: t.name, data: t.data || {}, section: entry.section, x: p.x, y: t.y, z: p.z };
    this.bus.emit('trigger', payload);
    if (t.name) this.bus.emit('trigger:' + t.name, payload);
  }

  /**
   * A section played whole in this run (sim/splits3d.js): 'split' { index, section, time, par, medal, recorded, difficulty }.
   * Recorded (meta/save.js keeps the best per section) only on a difficulty that records times, never in god mode.
   */
  _split(sp) {
    if (!sp) return;
    const key = this.difficultyKey;
    const par = PAR_3D && PAR_3D[key] ? PAR_3D[key][sp.id] || null : null;
    const recorded = !!(this.diff && this.diff.recordTimes) && !this._godMode;
    // the section's best BEFORE this split: meta/save.js's 'split' listener (bound first) keeps the new one, so the UI's delta reads this
    let prevBest = null;
    if (recorded) {
      this._try('save', () => {
        const r = this.save && typeof this.save.sectionRecords === 'function' ? this.save.sectionRecords(key)[sp.id] : null;
        prevBest = r && r.best > 0 ? r.best : null;
      });
    }
    this.bus.emit('split', { index: sp.index, section: sp.id, time: sp.time, par, medal: medalFor(sp.time, par), recorded, difficulty: key, prevBest });
  }

  _beginVictory() {
    if (this.trial && this._trials && this._trials.complete()) return; // SECTION TRIALS: the last section's trial ends at the goal
    if (this.splits) this._split(this.splits.goal(this.time)); // the last section's split ends at the goal
    this._try('ghost', () => this._ghostVictory());
    this.victoryT = 0; // timer stops; deaths are vetoed from here on
    this.gateClosed = true;
    this._hintQueue.length = 0;
    this._lastHint = null;
    this._try('ui', () => this.ui.hideHint && this.ui.hideHint());
    this._try('creature', () => this.creature.onVictory(this.level.gate));
    this.bus.emit('game:goal', { time: this.time });
  }

  _finishVictory() {
    const key = this.difficultyKey;
    const time = this.time;
    let res = { best: null, previous: null, isNew: false };
    const deepestMeters = U.depthMeters(this.deepest);
    try {
      if (this.chapter !== 1) {
        // Chapter II keeps its records in the save profile (meta/save.js 'ch2'), never in Chapter I's best-time slots
        const rec = this.save && this.save.records ? this.save.records(key) : null;
        const prev = rec && rec.best != null ? rec.best : null; // (the save service adds this run on 'game:victory', after this)
        res.previous = prev;
        if (this.diff.recordTimes) {
          res.isNew = prev == null || time < prev;
          res.best = res.isNew ? time : prev;
        } else res.best = prev;
      } else if (this.diff.recordTimes) {
        res = Storage.submitTime(key, time);
        const fewest = Storage.get(`fewestDeaths.${key}`, null);
        if (typeof fewest !== 'number' || this.deaths < fewest) Storage.set(`fewestDeaths.${key}`, this.deaths);
        this._bumpStat(`completions.${key}`);
      } else {
        res.best = Storage.getBest(key);
      }
      if (this.chapter === 1) Storage.recordDepth(key, deepestMeters);
    } catch (err) {
      this._fault('storage', err);
    }
    this._setState('victory');
    this._hapticBoth(0.6, 200);
    const info = {
      time,
      best: res.best,
      previous: res.previous,
      isNew: !!res.isNew,
      recorded: !!this.diff.recordTimes,
      deaths: this.deaths,
      deepestMeters,
      difficultyKey: key,
      label: this.diff.label,
      seals: this.objectives ? this.objectives.doneCount : 0, // seals opened this run (LEVEL_FUN_PLAN P1)
      names: this.c2 && this.c2.director ? this.c2.director.names.size : null, // CHAPTER II: the Names found (of 5)
    };
    this.lastVictory = info;
    this._try('ui', () => this.ui.show('victory', info));
    this.bus.emit('game:victory', info);
  }

  _onPlayerDeath(e) {
    if (this.state !== 'playing') return;
    const cause = (e && e.cause) || 'impact';
    this.deaths++;
    this.deathCause = cause;
    this.deathT = 0;
    this._deathShown = false;
    this._acc = 0;
    this._pendingJump = false;
    this._setState('dead');
    this.flash = cause === 'creature' || cause === 'dressed' ? 1 : cause === 'impact' ? 0.7 : 0.5;
    this._hapticBoth(1, cause === 'creature' || cause === 'dressed' ? 380 : 240);
    this._hintQueue.length = 0;
    this._lastHint = null;
    this._try('ui', () => this.ui.hideHint && this.ui.hideHint());
    this._recordDepth();
    if (this.trial && this._trials) {
      this._trials.died(cause); // SECTION TRIALS: no restore, no relay: the death scene, then the trial card
      this.restore = null;
    } else this._restoreBegin(cause); // EXPEDITION: a restore, not a death panel (comms on)
    this._beginDeathScene(cause);
  }

  /**
   * The death scene (sim/deathScene.js): a fall / landing / ironwork / the Dresser is the COLLAPSE (the camera drops, the eyelids
   * close slowly); a skitterling swarm is the same with blood on the lens; the Mason is the DEVOUR cutscene (the world goes out, its
   * eyes ignite, it comes close, the jaw opens, it bites). The restore overlay and the death panel wait for it (deathLead).
   */
  _beginDeathScene(cause) {
    const sc = this.deathScene;
    const D = this._deathCam;
    this.deathLead = 0;
    this.deathSnap = null;
    try {
      const cm = this.comms;
      const killer = cause === 'creature' ? (cm && cm.lastHurtCause === 'skitter' && cm.clock - cm.lastHurtAt <= 2 ? 'skitter' : 'mason') : '';
      const r = this.renderer;
      const xr = !!this.xrActive;
      const eye = xr && r && r.camera ? r.camera.position.y : eyeAboveBody() + C.player.radius; // the eye above the FEET (the body centre is a radius up)
      sc.begin(cause, { killer, xr, eye });
      this.deathLead = Math.max(0, sc.panelAt - DEATH_PANEL_DELAY);
      D.haveFace = false;
      D.pitch0 = r && r.camera && !xr ? r.camera.rotation.x : 0;
      D.exposure0 = r && r.renderer ? r.renderer.toneMappingExposure : 0;
      if (r && r.camera) {
        const q = r.camera;
        q.updateWorldMatrix(true, false);
        q.getWorldDirection(_dcV);
        D.faceYaw = Math.atan2(_dcV.x, -_dcV.z);
      }
      this.deathSnap = sc.s;
      this._deathHold = null;
    } catch (err) {
      this._fault('deathScene', err);
      sc.end();
      this.deathLead = 0;
      this.deathSnap = null;
    }
  }

  /** Seconds into the restore / panel timeline (the death scene plays first and delays it by deathLead). */
  get restoreClock() {
    return Math.max(0, this.deathT - this.deathLead);
  }

  /** Steps the scene: beats (sound / haptics), exposure, the face of the Mason. Cheap when no scene plays. */
  _updateDeathScene(dt) {
    const sc = this.deathScene;
    if (!sc.active) return;
    if (this._deathHold != null) sc.seek(this._deathHold);
    const beats = this._deathHold != null ? sc.noBeats : sc.update(dt);
    for (let i = 0; i < beats.length; i++) {
      this.bus.emit('death:beat', { beat: beats[i], kind: sc.kind, t: sc.t });
      if (beats[i] === 'bite') this._hapticBoth(1, 420);
      else if (beats[i] === 'strike' || beats[i] === 'splat') this._hapticBoth(1, 260);
      else if (beats[i] === 'eyes') this._hapticBoth(0.25, 600);
    }
  }

  /**
   * After the rig is placed (every frame): the scene's camera drop / roll / shake on the rig, the world's darkness (exposure), and
   * the Mason's face in front of the camera. A headset gets only the drop (no roll or pitch is applied to a tracked head).
   */
  _applyDeathCam() {
    const r = this.renderer;
    const sc = this.deathScene;
    const D = this._deathCam;
    if (!r || !r.camera) return;
    const gl = r.renderer;
    if (!sc.active) {
      if (D.exposure0 > 0 && gl) {
        gl.toneMappingExposure = D.exposure0;
        D.exposure0 = 0;
      }
      if (D.rolled && !this.xrActive) {
        r.camera.rotation.z = 0;
        r.camera.rotation.x = D.pitch0;
      }
      D.rolled = false;
      if (D.haveFace) {
        D.haveFace = false;
        const cv = this.creatureView;
        if (cv && typeof cv.cine === 'function') cv.cine(null);
      }
      return;
    }
    const s = sc.s;
    const calm = !!(this.settings && this.settings.reducedEffects); // comfort: no shake, a gentler roll
    const rig = r.rig;
    const cam = r.camera;
    const xr = !!this.xrActive;
    const sh = calm ? 0 : s.shake;
    rig.position.y -= s.camDrop;
    if (sh > 0.001) {
      const t = this.realTime;
      rig.position.x += Math.sin(t * 61.3) * 0.022 * sh;
      rig.position.y += Math.sin(t * 47.9 + 1.3) * 0.016 * sh;
      rig.position.z += Math.sin(t * 53.1 + 2.1) * 0.022 * sh;
    }
    if (!xr) {
      cam.rotation.x = D.pitch0 + s.camPitch * (calm ? 0.5 : 1);
      cam.rotation.z = s.camRoll * (calm ? 0.5 : 1) + Math.sin(this.realTime * 52) * 0.01 * sh;
      D.rolled = true;
    }
    if (gl && D.exposure0 > 0) gl.toneMappingExposure = D.exposure0 * (1 - 0.84 * s.dark);
    // the face
    const cv = this.creatureView;
    const f = s.face;
    if (cv && typeof cv.cine === 'function' && sc.kind === 'devour') {
      if (f.on) {
        cam.updateWorldMatrix(true, false);
        cam.getWorldPosition(_dcV);
        const dt = 1 / 60;
        // the face stays in front of wherever you look (it slides round to meet your eyes: turning away only makes it come round)
        cam.getWorldDirection(_dcW);
        const want = Math.atan2(_dcW.x, -_dcW.z);
        let dy = want - D.faceYaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        D.faceYaw += dy * (1 - Math.exp(-dt * (f.lunge > 0 ? 9 : 1.4)));
        const fx = Math.sin(D.faceYaw);
        const fz = -Math.cos(D.faceYaw);
        // the head's point: `dist` ahead of the eye, `h` above it; it faces back at you
        const hx = _dcV.x + fx * f.dist;
        const hz = _dcV.z + fz * f.dist;
        const hy = _dcV.y + f.h - 0.35 * Math.min(1, f.lunge * 1.2); // (the head's point sits a little above the maw)
        cv.cine({ x: hx, y: hy, z: hz, fx: -fx, fy: 0, fz: -fz, gape: f.gape, eyes: f.eyes, lunge: f.lunge, bite: sc.t >= 4.46 });
        D.haveFace = true;
      } else if (D.haveFace) {
        cv.cine(null);
        D.haveFace = false;
      }
    }
  }

  /** Back to nothing: the eyelids open, the light returns, the real creature is drawn again. */
  _endDeathScene() {
    const sc = this.deathScene;
    if (!sc.active && !this.deathSnap && !this._deathCam.haveFace && !(this._deathCam.exposure0 > 0)) return;
    sc.end();
    this.deathSnap = null;
    this.deathLead = 0;
    this._deathHold = null;
    this._applyDeathCam(); // restores the exposure / the camera roll / the creature
  }

  _updateDeath(dt) {
    this.deathT += dt;
    this._updateDeathScene(dt);
    const clock = this.deathT - this.deathLead; // the restore clock: the death scene plays first
    if (this._deathShown || clock < DEATH_PANEL_DELAY) return;
    const R = this.restore;
    if (R && R.active) {
      // EXPEDITION: the CONTINUITY restore plays instead of the death panel (the continue input skips it, the same respawn());
      // at its end Continuity restores you at the last relay; with no relays (Abyss) the death panel follows it
      if (clock < R.end) return;
      R.active = false;
      if (R.canRespawn && this.respawn()) return;
    }
    this._deathShown = true;
    const cause = this.deathCause || 'impact';
    const pool = DEATH_MESSAGES[cause] || DEATH_MESSAGES.impact;
    const canRespawn = this.diff.checkpoints !== 'none';
    const info = {
      cause,
      deaths: this.deaths,
      canRespawn,
      depthMeters: U.depthMeters(this.player.y),
      deepestMeters: U.depthMeters(this.deepest),
      time: this.time,
      message: pool[(this.deaths - 1) % pool.length],
      difficultyKey: this.difficultyKey,
      label: this.diff.label,
      prompt: this.xrActive
        ? canRespawn
          ? 'A (or point + trigger) to rise again · hold X to restart'
          : 'A (or point + trigger) to begin again'
        : canRespawn
          ? 'Click or Enter to rise again · R to restart'
          : 'Click or Enter to begin again',
    };
    this.lastDeath = info;
    this._try('ui', () => this.ui.show('death', info));
    this.bus.emit('game:deathpanel', info);
  }

  _pauseInfo() {
    const lvl = this.level;
    return {
      difficultyKey: this.difficultyKey,
      label: this.diff ? this.diff.label : '',
      sandbox: this.difficultyKey === 'sandbox',
      canRespawn: !!(this.diff && this.diff.checkpoints !== 'none'),
      sections: lvl ? lvl.sections.map((s) => ({ index: s.index, name: s.name })) : [],
      time: this.time,
      depthMeters: this.player ? U.depthMeters(this.player.y) : 0,
    };
  }

  _updateVictoryScene(dt) {
    this.victoryT += dt;
    this._runClock += dt;
    this._updateCreature(dt);
    this._updateThreat(dt);
  }

  _updateAttract(dt) {
    const lvl = this.level;
    const a = this._attract;
    a.t += dt;
    const p = this.player;
    let x;
    let y;
    let z;
    if (this.xrActive) {
      // In the headset the menu stays put: the user stands on the first ledge,
      // the shaft falling away into fog below (a moving room under a panel reads badly).
      const sp = lvl.spawn;
      x = sp.x;
      y = sp.y;
      z = sp.z;
      if (a.fading !== 0) {
        this.fade = Math.max(0, this.fade - dt / ATTRACT_FADE_IN);
        if (this.fade <= 0) a.fading = 0;
      }
    } else {
      a.y -= ATTRACT_SPEED * dt; // keeps drifting through the fades
      if (a.fading === 0 && a.y <= a.bottom) a.fading = 1;
      if (a.fading === 1) {
        // Fade to black near the bottom, then start over at the top.
        this.fade = Math.min(1, this.fade + dt / ATTRACT_FADE_OUT);
        if (this.fade >= 1) {
          a.y = a.top;
          a.fading = -1;
        }
      } else if (a.fading === -1) {
        this.fade = Math.max(0, this.fade - dt / ATTRACT_FADE_IN);
        if (this.fade <= 0) a.fading = 0;
      }
      y = a.y;
      const c = this._attractPoint(y, this._handTmp);
      x = c.x;
      z = c.z;
      // Slow look-around, gazing down into the shaft.
      const r = this.renderer;
      r.rig.rotation.y = finiteOr(lvl.spawn.yaw, 0) + a.t * 0.06;
      r.camera.rotation.set(-0.42 + Math.sin(a.t * 0.11) * 0.08, 0, 0);
    }
    // The hidden player rides the view (lantern light / audio listener / fog).
    p.x = p.prevX = p.rx = x;
    p.y = p.prevY = p.ry = y;
    p.z = p.prevZ = p.rz = z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    this.sectionIndex = lvl.sectionIndexAt(y);
    this._updateCreature(dt);
    this._updateThreat(dt);
  }

  /** Attract camera (x, z) at height y: interpolated along the precomputed clear path. */
  _attractPoint(y, out) {
    const path = this._attractPath;
    if (!path || path.n === 0) {
      out.x = this.level.spawn.x;
      out.z = this.level.spawn.z;
      return out;
    }
    const f = U.clamp((path.top - y) / ATTRACT_STEP, 0, path.n - 1);
    const i = Math.min(path.n - 2, Math.floor(f));
    if (i < 0) {
      out.x = path.xs[0];
      out.z = path.zs[0];
      return out;
    }
    const t = f - i;
    out.x = path.xs[i] + (path.xs[i + 1] - path.xs[i]) * t;
    out.z = path.zs[i] + (path.zs[i + 1] - path.zs[i]) * t;
    return out;
  }

  /**
   * Precomputes the menu camera's descent so it never sits inside geometry:
   * every metre it keeps the previous (x, z) while that is free, otherwise
   * moves to the nearest free spot inside the section's shaft footprint
   * (falling back to the checkpoints' line), then the path is smoothed where
   * the smoothed point is still free. Runs once per level (no per-frame cost).
   */
  _buildAttractPath(top, bottom) {
    const lvl = this.level;
    const n = Math.max(2, Math.floor((top - bottom) / ATTRACT_STEP) + 1);
    const xs = new Float32Array(n);
    const zs = new Float32Array(n);
    const scratch = [];
    const r = ATTRACT_CLEAR;
    const free = (x, y, z) => {
      const cy = y + ATTRACT_EYE;
      const list = lvl.querySolids(x - r, cy - r - 0.5, z - r, x + r, cy + r + 0.5, z + r, scratch);
      for (let k = 0; k < list.length; k++) {
        const b = list[k];
        if (b.active === false) continue;
        // A short capsule: the camera spot and half a metre either side vertically.
        if (U.sphereBox(x, cy, z, r, b) || U.sphereBox(x, cy - 0.5, z, r, b) || U.sphereBox(x, cy + 0.5, z, r, b)) return false;
      }
      return true;
    };
    let px = lvl.spawn.x;
    let pz = lvl.spawn.z;
    for (let i = 0; i < n; i++) {
      const y = top - i * ATTRACT_STEP;
      if (!free(px, y, pz)) {
        const sec = lvl.sections[lvl.sectionIndexAt(y)];
        const sh = sec && sec.shaft;
        let cx = sh ? (sh.minX + sh.maxX) / 2 : sec ? sec.checkpoint.x : px;
        let cz = sh ? (sh.minZ + sh.maxZ) / 2 : sec ? sec.checkpoint.z : pz;
        let best = null;
        let bestD = Infinity;
        // Rings around the previous spot, then around the shaft centre.
        for (let pass = 0; pass < 2 && !best; pass++) {
          const ox = pass === 0 ? px : cx;
          const oz = pass === 0 ? pz : cz;
          for (let rad = 1; rad <= 16 && !best; rad += 1) {
            for (let k = 0; k < 16; k++) {
              const ang = (k / 16) * Math.PI * 2;
              const x = ox + Math.cos(ang) * rad;
              const z = oz + Math.sin(ang) * rad;
              if (sh && (x < sh.minX + 1 || x > sh.maxX - 1 || z < sh.minZ + 1 || z > sh.maxZ - 1)) continue;
              if (!free(x, y, z)) continue;
              const d = Math.hypot(x - px, z - pz);
              if (d < bestD) {
                bestD = d;
                best = { x, z };
              }
            }
          }
        }
        if (best) {
          px = best.x;
          pz = best.z;
        }
      }
      xs[i] = px;
      zs[i] = pz;
    }
    // Limit sideways speed: a point may sit at most ATTRACT_MAX_SLIDE metres (per metre of
    // descent) from its neighbour; pull it toward the neighbour where that is free, so the
    // camera starts sliding aside before an obstacle instead of whipping past it.
    const limit = (i, j) => {
      const dx = xs[i] - xs[j];
      const dz = zs[i] - zs[j];
      const d = Math.hypot(dx, dz);
      const m = ATTRACT_MAX_SLIDE * ATTRACT_STEP;
      if (d <= m) return;
      const nx = xs[j] + (dx / d) * m;
      const nz = zs[j] + (dz / d) * m;
      if (free(nx, top - i * ATTRACT_STEP, nz)) {
        xs[i] = nx;
        zs[i] = nz;
      }
    };
    for (let pass = 0; pass < 3; pass++) {
      for (let i = n - 2; i >= 0; i--) limit(i, i + 1);
      for (let i = 1; i < n; i++) limit(i, i - 1);
    }
    // Smooth (±6 m window), keeping the raw point wherever the smoothed one is blocked.
    const sx = new Float32Array(n);
    const sz = new Float32Array(n);
    const W = 6;
    for (let i = 0; i < n; i++) {
      let ax = 0;
      let az = 0;
      let c = 0;
      for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) {
        ax += xs[j];
        az += zs[j];
        c++;
      }
      ax /= c;
      az /= c;
      const y = top - i * ATTRACT_STEP;
      if (free(ax, y, az)) {
        sx[i] = ax;
        sz[i] = az;
      } else {
        sx[i] = xs[i];
        sz[i] = zs[i];
      }
    }
    return { top, n, xs: sx, zs: sz, level: lvl };
  }

  _updateCreature(dt) {
    const c = this.creature;
    try {
      // LEVEL_FUN_PLAN P5: the player's refuge (a Masons' rest / the S5 lure niche), from the last fixed step
      const O = this.objectives;
      const rk = O && this.state === 'playing' ? O.refugeKind : 0;
      const rb = rk ? O.refugeBlock : null;
      if (typeof c.setRefuge === 'function') c.setRefuge(rk, rb);
      if (this.skitters && typeof this.skitters.setRefuge === 'function') this.skitters.setRefuge(rk, rb);
      if (typeof c.setHurt === 'function') c.setHurt(!!(this.health && this.health.low && this.state === 'playing'));
      // MASON_SIGHT.md: it sees the lantern-bearer (on: ?sight=off / the masonSight setting; lit: the lantern has charge; blocked: not playing)
      const sightOn = !sightOff() && !(this.settings && this.settings.masonSight === 'off');
      const lit = !!(this.bag && this.bag.lanternCharge > 0) && !(this.hood && this.hood.on); // THE HOOD: a covered lantern does not show
      if (typeof c.setSight === 'function') c.setSight(sightOn, lit, this.state !== 'playing' || !this.player.alive);
      if (typeof c.setGaze === 'function') {
        // MASON_PATTERN.md: it knows when you look at it (the way your eyes point)
        const e = this.renderer && this.renderer.camera && this.renderer.camera.matrixWorld.elements;
        const gl = e ? Math.hypot(e[8], e[9], e[10]) : 0;
        if (gl > 0.5) c.setGaze(-e[8] / gl, -e[9] / gl, -e[10] / gl);
        else c.setGaze();
      }
      const hits = this.hits;
      if (hits) {
        if (this.state === 'playing') hits.update(dt, this.player, this.level); // (held while paused; game:* / player:death reset it)
        c.immune = hits.immune; // MASON STRIKES: no strike lands while you are down / just up
      }
      c.update(dt, this.player, this._runClock);
      if (this.health) this.health.noRecovery = !!(sightOn && c.sight && c.sight.near && this.state === 'playing' && this.player.alive); // no healing while it is near
      if (this._nookPulseT > 0) {
        this._nookPulseT -= dt;
        if (this._nookPulseT <= 0 && this._inRun()) this._hapticBoth(0.3, 40);
      }
      if (c.caughtPlayer) {
        c.caughtPlayer = false;
        // MASON STRIKES: 30 % of the health and a knockdown (a stagger off the floor); an empty bar is the devour death
        if (this.player.alive && this.state === 'playing' && hits) hits.mason(c.strikeSrc || c, this.player, this._hitCtx());
      }
    } catch (err) {
      this._fault('creature', err);
    }
    this._updateSkitters(dt);
    this._updateDresser(dt);
    this._updateHoldfast(dt);
  }

  /**
   * THE HOLDFAST: fed the health (it squeezes harder and longer when you are LOW), the palms relative to the body and the frame's raw
   * input (_prepareClimb), stepped after the physics; its damage (a tear -10 %, a crush -15 %, already floored so that it alone never
   * kills) is taken like a bite; the squeeze beats are pulses in the held hand, a faint hum in it between them.
   */
  _updateHoldfast(dt) {
    const g = this.holdfast;
    if (!g || g.isNull || !g.enabled) return;
    try {
      const h = this.physics && this.physics.health;
      g.setHp(h ? h.hp : 1);
      const sc = this._stepIntent && this._stepIntent.climb;
      const live = this.state === 'playing' && this.player.alive && this.victoryT < 0;
      if (sc && live) g.setHands(!!sc.vr, sc.hands.left, sc.hands.right);
      else g.setHands(false, null, null);
      const fi = this._hfIn;
      const t = this.tethers;
      const roped = !!(t && t.hands && (t.hands.left.rope.attached || t.hands.right.rope.attached));
      const reeling = live && roped && (fi.reel > 0.1 || (fi.yankL > 0.15 && t.hands.left.rope.attached) || (fi.yankR > 0.15 && t.hands.right.rope.attached));
      g.setInput(live && fi.jump, live && fi.back, fi.grabL, fi.grabR, reeling);
      fi.jump = false;
      g.update(dt, this.player);
      const dmg = g.takeDamage();
      if (dmg > 0 && this.player.alive && this.state === 'playing' && h) {
        if (h.damage(dmg, 'holdfast', 0)) this.physics.kill(this.player, this.tethers, 'creature');
      }
      // between the beats the held hand hums (a voice at the edge of feeling)
      if (g.held && g.heldHand && this._inRun()) {
        this._hfHumT -= dt;
        if (this._hfHumT <= 0) {
          this._hfHumT = 0.1;
          this._haptic(g.heldHand, g.held.low ? 0.24 : 0.16, 90);
        }
      }
    } catch (err) {
      this._fault('holdfast', err);
    }
  }

  /**
   * THE DRESSER: fed the health (its gate) and the head's view (it relocates only where you are not looking), stepped with the
   * Mason; a reach while you are whole kills ('dressed'); while it measures / saws, the targeted hand's rope buzzes.
   */
  _updateDresser(dt) {
    const d = this.dresser;
    if (!d || d.isNull) return;
    try {
      const h = this.health;
      d.setHp(h ? h.hp : 1);
      // the Mason has your scent (its gate armed by low health / the scent window, or still withdrawing) or is making its staged
      // pass (the S4 sighting): the Dresser gives way and leaves play (one big creature at a time, in the story and in the budget)
      const c = this.creature;
      d.setRival(!!(c && !c.isNull && ((c._gate && (c._armed || c._withdraw || c.prowling)) || c.sighting))); // (MASON_SIGHT: a prowl pass too)
      const cam = this.renderer && this.renderer.camera;
      if (cam && typeof cam.getWorldPosition === 'function') {
        cam.getWorldPosition(this._camPos);
        cam.getWorldDirection(this._camDir);
        d.setView(this._camPos.x, this._camPos.y, this._camPos.z, this._camDir.x, this._camDir.y, this._camDir.z);
      }
      d.update(dt, this.player, this._runClock);
      if (d.caughtPlayer) {
        d.caughtPlayer = false;
        if (this.player.alive && this.state === 'playing' && !this._godMode) this.physics.kill(this.player, this.tethers, 'dressed');
      }
      // the rope buzz: light pulses on each tick of the line while it measures, a hard saw buzz for the cut's last second
      if (d.measuring && d.targetHand && this._inRun()) {
        this._dresserBuzzT -= dt;
        const tick = d.body ? d.body.tick : 0;
        if (d.state === 'CUT') {
          if (this._dresserBuzzT <= 0) {
            this._dresserBuzzT = 0.07;
            this._haptic(d.targetHand, 0.55 + 0.35 * Math.random(), 80);
          }
        } else if (tick !== this._dresserTickN) {
          this._haptic(d.targetHand, 0.22, 35);
        }
        this._dresserTickN = tick;
      }
    } catch (err) {
      this._fault('dresser', err);
    }
  }

  /** WP-SKITTER: the little hunters step with the Mason; a hit costs health (health3d), and only an empty bar kills. */
  _updateSkitters(dt) {
    const g = this.skitters;
    if (!g || !g.enabled) return;
    try {
      g.update(dt, this.player, this._runClock);
      const dmg = g.takeDamage();
      const grip = g.takeGripDamage();
      if (grip > 0 && this.climb && typeof this.climb.bite === 'function') this.climb.bite(grip); // a bite costs grip too
      if (dmg > 0 && this.player.alive && this.state === 'playing' && this.physics && this.physics.health && this.hits) {
        this.hits.skitter(dmg, g.lastBite, this.player, this._hitCtx()); // MASON STRIKES: 10 % a bite, a stumble; an empty bar kills
      }
    } catch (err) {
      this._fault('skitter', err);
    }
  }

  /** MASON STRIKES: the context a creature hit is applied with (sim/playerHits.js); one object, reused. */
  _hitCtx() {
    const x = this._hitCtxObj || (this._hitCtxObj = { health: null, level: null, gripping: false, god: false, kill: (cause) => this.physics.kill(this.player, this.tethers, cause) });
    x.health = this.physics ? this.physics.health : null;
    x.level = this.level;
    const cl = this.climb;
    x.gripping = !!(this.player.climbing || (cl && cl.gripCount > 0));
    x.god = !!this._godMode;
    return x;
  }

  _updateThreat(dt) {
    try {
      this.threat.update(dt, this._threatCtx);
    } catch (err) {
      this._fault('threat', err);
    }
  }

  /**
   * Rig follows the player. XR: 1:1 scale, the real floor is the ground under the body (rig.y = body.y − radius + height lift),
   * see InputManager.xrRigPosition. Desktop: the camera sits at a standing person's eye height (VIEW.standEye above the feet).
   */
  _updateRig() {
    this._placeRig();
    this._applySwingLag();
    this._applyDeathCam();
    this._applyOpeningCam();
    this._applySpeedFov();
    this._applyHitCam();
  }

  /**
   * Desktop speed FOV kick (render/speedFov.js, settings.speedFov): the fov widens by up to 7 degrees at 25 m/s on a rope or in a
   * fall. Never in XR (the headset owns the projection; resize() restores baseFov after a session), never with Reduced effects.
   */
  _applySpeedFov() {
    const r = this.renderer;
    const cam = r && r.camera;
    const p = this.player;
    if (!cam || !p || !(r.baseFov > 0) || this.opening) return; // THE LANTERN's film owns the lens while it plays (each shot's FOV)
    const st = this._speedFov || (this._speedFov = { kick: 0, t: 0 });
    const now = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
    const dt = st.t > 0 ? Math.min(0.1, Math.max(0, now - st.t)) : 0;
    st.t = now;
    if (this.xrActive) {
      st.kick = 0;
      return;
    }
    const s = this.settings;
    const falling = !p.grounded && (p.vy || 0) < -4;
    const active = this.state === 'playing' && p.alive !== false && (!!(this.tethers && this.tethers.attached) || falling);
    const speed = Math.sqrt((p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0) + (p.vz || 0) * (p.vz || 0));
    st.kick = stepSpeedFov(st.kick, speedFovTarget(speed, active, false, !!(s && s.reducedEffects), !(s && s.speedFov === false)), dt);
    const fov = r.baseFov + st.kick;
    if (Math.abs(cam.fov - fov) < 1e-4) return;
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }

  /**
   * Camera lag while swinging (settings.swingLag, render/swingLag.js): the rig trails the body a little while it moves fast on a
   * tether and settles when the swing ends. Capped small in a headset (positional lag the player did not make is uncomfortable).
   */
  _applySwingLag() {
    const r = this.renderer;
    const p = this.player;
    if (!r || !p) return;
    const lag = this._swingLag || (this._swingLag = { off: { x: 0, y: 0, z: 0 }, tgt: { x: 0, y: 0, z: 0 }, t: 0 });
    const now = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
    const dt = lag.t > 0 ? Math.min(0.1, Math.max(0, now - lag.t)) : 0;
    lag.t = now;
    const v = this.settings ? this.settings.swingLag : 0.5;
    const strength = this.settings && this.settings.reducedEffects ? 0 : typeof v === 'number' && isFinite(v) ? v : 0.5;
    const active = this.state === 'playing' && p.alive !== false && !!(this.tethers && this.tethers.attached);
    swingLagTarget(p.vx || 0, p.vy || 0, p.vz || 0, active, strength, this.xrActive, lag.tgt);
    stepSwingLag(lag.off, lag.tgt, dt);
    const o = lag.off;
    if (o.x * o.x + o.y * o.y + o.z * o.z < 1e-8) return;
    r.rig.position.x += o.x;
    r.rig.position.y += o.y;
    r.rig.position.z += o.z;
  }

  _placeRig() {
    const r = this.renderer;
    if (!r || !this.player) return;
    const rig = r.rig;
    const p = this.player;
    const desktopAttract = this.state === 'menu' && !this.xrActive;
    if (this.xrActive) {
      const input = this.input;
      const rc = this._recentre;
      if (rc.pending && this._xrFrames > XR_RECENTRE_FRAMES) {
        // Face the requested world yaw (rotate the room under the head), then make
        // the head the body centre (InputManager's recenter when it has one).
        const cam = r.camera;
        if (isFinite(rc.yaw)) rig.rotation.y = rc.yaw - yawOfQuaternion(cam.quaternion);
        let done = false;
        if (input && typeof input.recenter === 'function' && typeof input.xrRigPosition === 'function') {
          try {
            done = input.recenter() !== false;
          } catch (err) {
            this._fault('input', err);
          }
        }
        this._headLocal.x = finiteOr(cam.position.x, 0);
        this._headLocal.z = finiteOr(cam.position.z, 0);
        if (done || !input || typeof input.xrRigPosition !== 'function') {
          rc.pending = false;
          this.bus.emit('xr:recentered', { yaw: rig.rotation.y });
        }
      }
      if (input && typeof input.xrRigPosition === 'function') {
        // Single source of truth for the head offset: the InputManager's recenter.
        try {
          const o = input.xrRigPosition(p.rx, p.ry, p.rz, this._rigTmp);
          if (o && isFinite(o.x) && isFinite(o.y) && isFinite(o.z)) {
            rig.position.set(o.x, o.y, o.z);
            return;
          }
        } catch (err) {
          this._fault('input', err);
        }
      }
      const yaw = rig.rotation.y;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const hx = this._headLocal.x;
      const hz = this._headLocal.z;
      // Head offset in the rig rotated into the world (rotation about +Y).
      rig.position.set(p.rx - (hx * c + hz * s), p.ry - C.player.radius + this._heightTrim(), p.rz - (-hx * s + hz * c));
    } else if (desktopAttract) {
      rig.position.set(p.x, p.y + ATTRACT_EYE, p.z);
    } else {
      rig.position.set(p.rx, p.ry + eyeAboveBody() + this._heightTrim(), p.rz);
    }
  }

  /** The fine player-height trim (m) from the settings (also applies to the desktop camera). */
  _heightTrim() {
    const v = this.settings ? this.settings.heightOffset : 0;
    return typeof v === 'number' && isFinite(v) ? U.clamp(v, -0.3, 0.3) : 0;
  }

  /** Flash / fade lifecycle, then the head-in-wall darkening (`headOnly`: just that — debug freeze). */
  _updateFeedback(dt, headOnly) {
    // Take back last frame's head-in-wall darkening (unless something set the fade since).
    if (this.fade === this._fadeOut) this.fade = this._fadeBase;
    if (!headOnly) {
      if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 2.4);
      const s = this.state;
      if (s === 'dead') {
        // a death scene owns the view (eyelids / blackout from its snapshot); with none (a sandbox death, a fault) the old fall to near-black
        if (this.deathScene.active && this.deathSnap) this.fade = this.deathSnap.black;
        else this.fade = U.approach(this.fade, DEATH_FADE_MAX, dt * 1.6);
      }
      else if (s === 'paused') this.fade = U.approach(this.fade, PAUSE_FADE, dt * 3);
      else if (s === 'victory') this.fade = U.approach(this.fade, VICTORY_FADE, dt * 0.8);
      else if (s === 'playing' && this.fade > 0) this.fade = Math.max(0, this.fade - dt * FADE_IN_RATE);
      // menu: the attract loop drives the fade
    }
    this._fadeBase = this.fade;
    this._updateHeadBlock(dt);
    if (this._headBlock > this.fade) this.fade = this._headBlock;
    this._fadeOut = this.fade;
  }

  /**
   * Darkens the view while the head is inside (or within HEAD_CLEAR of) level
   * geometry — leaning or stepping into a wall from a ledge in XR, or walking a
   * standing-height desktop camera under a low overhang. Not a comfort vignette:
   * it only hides what the player must never see (the outside of the level).
   */
  _updateHeadBlock(dt) {
    let target = 0;
    const input = this.input;
    if ((this.xrActive || this.state !== 'menu') && this.level && input && typeof input.headPose === 'function') {
      let h = null;
      try {
        h = input.headPose();
      } catch (err) {
        this._fault('input', err);
      }
      if (h && isFinite(h.x) && isFinite(h.y) && isFinite(h.z)) {
        const r = HEAD_CLEAR;
        const L = this.level.querySolids(h.x - r, h.y - r, h.z - r, h.x + r, h.y + r, h.z + r, this._headScratch);
        let d2 = r * r;
        for (let i = 0; i < L.length; i++) {
          const b = L[i];
          if (b.active === false) continue;
          const dx = h.x - U.clamp(h.x, b.minX, b.maxX);
          const dy = h.y - U.clamp(h.y, b.minY, b.maxY);
          const dz = h.z - U.clamp(h.z, b.minZ, b.maxZ);
          const q = dx * dx + dy * dy + dz * dz;
          if (q < d2) d2 = q;
        }
        L.length = 0;
        target = U.clamp((r - Math.sqrt(d2)) / (r - HEAD_BLACK), 0, 1);
      }
    }
    const b = this._headBlock;
    this._headBlock = U.approach(b, target, dt * (target > b ? HEAD_FADE_IN : HEAD_FADE_OUT));
  }

  /** Continuous rope-tension / fragile-anchor haptics, rate limited. */
  _updateHaptics(dt) {
    this._hapticT -= dt;
    if (this._hapticT > 0) return;
    this._hapticT = TENSION_HAPTIC_PERIOD;
    if (this.state !== 'playing' || !this.player || !this.player.alive || !this.settings.haptics) return;
    const g = C.player.gravity;
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const rope = this.tethers.hands[h].rope;
      if (!rope.attached) continue;
      const norm = U.clamp((rope.tension - 1.6 * g) / (3 * g), 0, 1);
      const stress = this.tethers.anchorStress(h);
      const buzz = ropeHaptic(rope.slipSpeed, rope.tension / g, this.time); // friction buzz while the clutch pays out
      const amt = Math.max(norm > 0 ? 0.06 + 0.45 * norm : 0, stress > 0 ? 0.1 + 0.55 * stress : 0, buzz);
      if (amt > 0) this._haptic(h, amt, Math.round(TENSION_HAPTIC_PERIOD * 1000) + 10);
    }
  }

  // ---- GHOST LANTERN (meta/ghost.js, render/ghostView.js) -------------------------------------------------------------
  /** A run begins: a fresh recorder (valid only for a whole run that records times: never Sandbox) and this chapter + difficulty's ghost. */
  _ghostStart(key) {
    if (!this._ghostRec) this._ghostRec = new GhostRecorder();
    this._ghostRec.reset();
    if (!(this.diff && this.diff.recordTimes) || this._continuing) this._ghostRec.invalidate();
    const k = ghostKey(this.chapter, key);
    if (!this._ghost || this._ghost.key !== k) this._ghost = { key: k, player: loadGhost(this.chapter, key) };
  }

  /** The goal: a valid whole run (not in god mode) faster than the saved ghost becomes the ghost. */
  _ghostVictory() {
    const r = this._ghostRec;
    if (!r || !r.valid || this._godMode) return;
    r.sample(this.time, this.player.x, this.player.y, this.player.z);
    const res = saveGhost(this.chapter, this.difficultyKey, r, this.time);
    this._ghostLast = res;
    if (res === 'saved') this._ghost = null; // reloaded at the next start
    this.bus.emit('ghost:result', { result: res, time: this.time });
  }

  /** The ghost's sprite on the run clock (hidden off a run, with the setting off, or without a ghost). */
  _updateGhost(dt) {
    const g = this._ghost && this._ghost.player;
    const on = !!g && !this.trial && !!this.player && !!this.settings && this.settings.ghost !== false && (this.state === 'playing' || this.state === 'dead' || this.state === 'paused');
    if (!on && !this._ghostView) return;
    if (!this._ghostView && this.renderer && this.renderer.scene) this._ghostView = new GhostView(this.renderer.scene);
    if (this._ghostView) this._ghostView.update(dt, on ? g : null, this.time, this.renderer.camera, !!this.settings.reducedEffects);
  }

  debugGhost() {
    const r = this._ghostRec;
    const g = this._ghost && this._ghost.player;
    const v = this._ghostView;
    return {
      key: ghostKey(this.chapter, this.difficultyKey),
      recording: r ? { valid: r.valid, samples: r.count, seconds: r.duration } : null,
      ghost: g ? { time: g.time, samples: g.count } : null,
      sprite: v ? { visible: v.sprite.visible, opacity: v.alpha, x: v.sprite.position.x, y: v.sprite.position.y, z: v.sprite.position.z } : null,
      last: this._ghostLast || null,
    };
  }

  /** PUZZLE FOCUS (puzzleFocusGlue.js, plans/PUZZLE_FOCUS.md): the trigger + the beat; a failure leaves the game without it. */
  _setupPuzzleFocus() {
    try {
      this.puzzleFocus = new PuzzleFocusGlue(this);
      this.focusBeat = this.puzzleFocus.beat;
    } catch (err) {
      this._fault('puzzleFocus', err);
      this.puzzleFocus = null;
    }
  }

  /** ITEM CARDS (itemCardGlue.js, plans/ITEM_CARDS.md): `game.itemCards`; a failure leaves the game without them. */
  _setupItemCards() {
    try {
      this.itemCards = new ItemCardGlue(this);
    } catch (err) {
      this._fault('itemCards', err);
      this.itemCards = null;
    }
  }

  /** THE CHASE ARC (chaseGlue.js, plans/CHASE_ARC.md): `game.chase` (its `arc`); a failure leaves the game without it. */
  _setupChase() {
    try {
      this.chase = new ChaseGlue(this);
    } catch (err) {
      this._fault('chase', err);
      this.chase = null;
    }
  }

  /** MASON SNAKE ATTACK (masonAttackGlue.js, plans/MASON_SNAKE_ATTACK.md): `game.masonAttack`; a failure leaves the plain lunge. */
  _setupMasonAttack() {
    try {
      this.masonAttack = new MasonAttackGlue(this);
    } catch (err) {
      this._fault('masonAttack', err);
      this.masonAttack = null;
    }
    try {
      this.ooze = new OozeGlue(this); // MASON_BLOOD.md
      this.freshMarks = new FreshMarks(this); // DECALS.md
    } catch (err) {
      this._fault('ooze', err);
      this.ooze = null;
    }
  }

  /** THE HOOD (lanternHoodGlue.js, plans/LANTERN_HOOD.md): `game.hood` { on, k }; a failure leaves the lantern uncovered for good. */
  _setupHood() {
    try {
      this._hoodGlue = new LanternHoodGlue(this);
      this.hood = this._hoodGlue.hood;
    } catch (err) {
      this._fault('hood', err);
      this._hoodGlue = null;
      this.hood = null;
    }
  }

  /** HIT FEEDBACK (hitFeedbackGlue.js, plans/HIT_FEEDBACK.md): `game.hitFeedback`; a failure leaves hits without the extra feedback. */
  _setupHitFeedback() {
    try {
      this.hitFeedback = new HitFeedbackGlue(this);
    } catch (err) {
      this._fault('hitFeedback', err);
      this.hitFeedback = null;
    }
  }

  /** HIT FEEDBACK: the knocked-down eye drop / roll, after the rig is placed and the death / opening cams ran. */
  _applyHitCam() {
    try {
      if (this.hitFeedback) this.hitFeedback.applyCam();
    } catch (err) {
      this._fault('hitFeedback', err);
    }
  }

  /** THE HOOD, once a run frame before the bag (the drain reads hood.k). */
  _updateHood(dt, intent) {
    try {
      if (this._hoodGlue) this._hoodGlue.update(dt, intent);
    } catch (err) {
      this._fault('hood', err);
    }
  }

  /** THE SOLDIERS' WEAPONS (weaponGlue.js, plans/SOLDIER_WEAPONS.md): `game.weapons` (its `sim`); a failure leaves the game without them. */
  _setupWeapons() {
    try {
      this.loose = new LooseGlue(this); // LOOSE_OBJECTS.md
    } catch (err) {
      this._fault('loose', err);
      this.loose = null;
    }
    try {
      this.ties = new TetherGlue(this); // TETHERS.md
    } catch (err) {
      this._fault('ties', err);
      this.ties = null;
    }
    try {
      this.weapons = new WeaponGlue(this);
    } catch (err) {
      this._fault('weapons', err);
      this.weapons = null;
    }
  }

  /** The 20 s trigger highlight: after 20 s in a section with its seal shut and no sign the trigger was found, glow the trigger. */
  _updateObjectiveHint(dt) {
    let view = this._hintView;
    const h = this.objectiveHint;
    const p = this.player;
    if (!h || !this.objectives || !p || hintsOff() || this.state === 'menu') {
      if (view) view.update(dt, null, false);
      if (this.hintWave) this.hintWave.clear();
      applyPing(null);
      return;
    }
    const playing = this.state === 'playing' && p.alive !== false;
    h.update(dt, this.objectives, p, this.sectionIndex, playing);
    if (!view && this.renderer && this.renderer.scene) view = this._hintView = new ObjectiveHintView(this.renderer.scene);
    if (h.on && !h.announced) {
      h.announced = true;
      const words = { bell: 'Something here answers a strike', hook: 'Something here wants a rope', haul: 'Something here wants hauling', winch: 'Something here wants a rope', lamp: 'A dead lamp: hold your light to it', breach: 'The keystone holds the grating' };
      if (words[h.kind]) this._toast(words[h.kind], 3.2);
    }
    const reduced = !!(this.settings && this.settings.reducedEffects);
    const w = this._updateHintWave(dt, h, p, playing, reduced);
    if (view) view.update(dt, h, reduced, w && w.active ? w.origin : -1, originGlow(w));
  }

  /**
   * THE GOLDEN MARK's blip wave (sim/hintWave.js): the ladder above the 20 s mark, stepped with the frame dt; on a launch the bus
   * hears `hint:wave` {x, y, z, stage} (for a comms line / the puzzle focus beats), when the front reaches the player
   * `hint:wave:pass` (the blip from the mark: audio/hintWaveSfx.js; the caption: ui/captions.js; a tick on the nearer hand in VR).
   * Writes the lit shader's PING uniforms (render/hintWaveView.js). Returns the wave.
   */
  _updateHintWave(dt, h, p, playing, reduced) {
    const hw = this.hintWave;
    if (!hw) return null;
    const x = this._hintWaveCtx;
    const c = this.creature;
    let blocked = !!(c && ((c.attack && c.attack.phase) || c.state === 'BURST' || c.state === 'ATTACK')); // a wind-up / burst
    const g = this.skitters;
    if (g && g.slots) for (let i = 0; i < g.slots.length; i++) if (g.slots[i].on && g.slots[i].attack && g.slots[i].attack.phase) blocked = true;
    if (!p.grounded && !p.tethered && p.vy < -7) blocked = true; // a fall
    if (this.victoryT >= 0 || (this.deathScene && this.deathScene.active) || (this.catchMoment && this.catchMoment.active)) blocked = true; // a cutscene / the hit-stop
    x.section = this.sectionIndex;
    x.px = p.x;
    x.py = p.y;
    x.pz = p.z;
    x.playing = playing;
    x.dead = p.alive === false || this.state === 'dead';
    x.blocked = blocked;
    x.enabled = hintWaveEnabled(this.settings, typeof location !== 'undefined' ? location.search || '' : '');
    x.scale = ladderScale(this.difficultyKey);
    x.reduced = reduced;
    hw.update(dt, h, x);
    const w = hw.wave;
    if (hw.launched) this.bus.emit('hint:wave', { x: w.x, y: w.y, z: w.z, stage: w.stage, n: hw.fired });
    if (hw.passedNow) {
      const cam = this.renderer && this.renderer.camera;
      let sector = -1;
      let vert = 0;
      let right = 0;
      if (cam) {
        const e = cam.matrixWorld.elements;
        const yaw = Math.atan2(e[8], e[10]);
        sector = sectorOf(e[12], e[14], yaw, w.x, w.z);
        const dy = w.y - e[13];
        vert = dy > 6 ? 1 : dy < -6 ? -1 : 0;
        right = Math.cos(yaw) * (w.x - e[12]) - Math.sin(yaw) * (w.z - e[14]);
      }
      this.bus.emit('hint:wave:pass', { x: w.x, y: w.y, z: w.z, stage: w.stage, sector, vert, distance: w.passDist });
      if (this.xrActive) this._haptic(right >= 0 ? 'right' : 'left', 0.16, 35); // one tiny tick on the hand nearer the mark
    }
    applyPing(w);
    return w;
  }

  /** The release guide, "if I let go now" (render/releaseGuide.js): the arc + ring of a full let-go while hanging on a line. */
  _updateReleaseGuide(dt) {
    const scene = this.renderer && this.renderer.scene;
    let g = this._releaseGuide;
    try {
      if (g && g.parent !== scene) {
        g.dispose(); // the renderer was swapped (fallback): rebuild on the new scene
        g = this._releaseGuide = null;
      }
      if (!g && scene && this.state === 'playing') g = this._releaseGuide = new ReleaseGuide(scene);
      if (g) g.update(dt, this);
    } catch (err) {
      this._fault('releaseGuide', err);
    }
  }

  _updateViews(dt) {
    try {
      this.fallPose.update(dt); // before the hands and the body read it
    } catch (err) {
      this._fault('fallPose', err);
    }
    const hl = this.highlights; // RUN HIGHLIGHTS: top speed (no allocation)
    if (hl && this.state === 'playing' && this.player && this.player.alive !== false) hl.sample(finiteOr(this.player.vx, 0), finiteOr(this.player.vy, 0), finiteOr(this.player.vz, 0));
    try {
      this._updateObjectiveHint(dt);
    } catch (err) {
      this._fault('objectiveHint', err);
    }
    this._try('ghostView', () => this._updateGhost(dt));
    try {
      if (this.puzzleFocus) this.puzzleFocus.update(dt); // after the 20 s hint (it escalates on it), before the render (the glance)
    } catch (err) {
      this._fault('puzzleFocus', err);
    }
    try {
      if (this.itemCards) this.itemCards.update(dt); // ITEM CARDS: the gaze pick + the card (reads the pickups, the rig and the camera)
    } catch (err) {
      this._fault('itemCards', err);
    }
    try {
      if (this.chase) this.chase.update(dt); // THE CHASE ARC: the heartbeat while it chases, the release when it loses you
    } catch (err) {
      this._fault('chase', err);
    }
    try {
      if (this.hitFeedback) this.hitFeedback.update(dt); // HIT FEEDBACK: before healthFx reads its punch / vignette / tick
    } catch (err) {
      this._fault('hitFeedback', err);
    }
    try {
      if (this.masonAttack) this.masonAttack.update(dt); // MASON SNAKE ATTACK: the phase, the cobra pose for the view below, the sounds
    } catch (err) {
      this._fault('masonAttack', err);
    }
    this._updateReleaseGuide(dt);
    const fx = this.healthFx;
    if (fx) {
      try {
        fx.update(dt, this);
      } catch (err) {
        this._fault('healthFx', err);
      }
    }
    const opv = this.openingView;
    if (opv && this.opening && this.state === 'intro') {
      try {
        const r = this.renderer;
        const cv = r && r.renderer ? r.renderer.domElement : null;
        const hv = this.handsView;
        if (hv && hv.lantern && hv.gearState === 'ready') opv.attachModel(hv.lantern);
        const R = this._openingRig;
        const op = this.opening;
        const hint = Math.max(R.hint > 0 ? Math.min(1, R.hint / 0.6) : 0, op.t > 1.2 && op.t < 5.5 ? Math.min(1, (op.t - 1.2) / 0.8, (5.5 - op.t) / 0.8) * 0.7 : 0);
        opv.update(dt, op.s, {
          xr: !!this.xrActive,
          aspect: cv && cv.clientHeight > 0 ? cv.clientWidth / cv.clientHeight : 16 / 9,
          px: cv && cv.height > 0 ? cv.height : 720, // the drawing buffer's height (the dust's point size)
          skip: Math.min(1, R.skip / OPENING_SKIP_HOLD),
          skipHint: op.skipping >= 0 ? 0 : hint,
          head: r ? r.headPosition() : null,
        });
      } catch (err) {
        this._fault('openingView', err);
        if (this.state === 'intro') this._endOpening(true);
      }
    } else if (this.state === 'intro' && this.opening && !opv) this._endOpening(true); // no picture: the film cannot hold the run
    const nvv = this.nvView;
    if (nvv) {
      try {
        const cv = this.renderer && this.renderer.renderer ? this.renderer.renderer.domElement : null;
        nvv.update(dt, this.nv, {
          reduced: !!(this.settings && this.settings.reducedEffects),
          xr: !!this.xrActive,
          aspect: cv && cv.clientHeight > 0 ? cv.clientWidth / cv.clientHeight : 1,
          health: this.health,
          fx: this.healthFx,
        });
      } catch (err) {
        this._fault('nightVisionView', err);
      }
    }
    const cmv = this.commsView; // EXPEDITION: the radio subtitle / the restore overlay (one head-locked quad)
    if (cmv) {
      try {
        cmv.update(dt, this);
      } catch (err) {
        this._fault('commsView', err);
      }
    }
    if (this.bagFx) {
      try {
        this.bagFx.update(dt, this);
      } catch (err) {
        this._fault('bagFx', err);
      }
    }
    if (this.climbView) {
      try {
        this.climbView.update(dt, this);
      } catch (err) {
        this._fault('climbView', err);
      }
    }
    if (this.sceneDetail) {
      try {
        this.sceneDetail.update(dt, this);
      } catch (err) {
        this._fault('sceneDetail', err);
      }
    }
    if (this.pickupsView) {
      try {
        this.pickupsView.update(dt, this);
      } catch (err) {
        this._fault('pickupsView', err);
      }
    }
    if (this.setView || this.level) {
      try {
        this._syncSetPieces();
        const sv = this.setView;
        if (sv) {
          // models and atlas (~20 MB) come in the background once a run is under way
          if (!sv.ready && !sv.loading && !sv.failed && this.state === 'playing') sv.load();
          sv.update(dt, this);
          if (sv.ready && !this._svCompiled) {
            this._svCompiled = true;
            this._precompile();
          }
        }
      } catch (err) {
        this._fault('setView', err);
        if (this.setView) this.setView.failed = true;
      }
    }
    if (this.remainsView || (this.chapter === 1 && this.level)) {
      try {
        this._syncRemains();
        const rv = this.remainsView;
        if (rv) {
          // the bones (~1 MB) and the blood atlas load in the background once a run is under way
          if (!rv.ready && !rv.loading && !rv.failed && this.state === 'playing' && this.modules.gltf) rv.load(() => this._holdfastLoader());
          rv.update(dt, this);
          if (rv.ready && !this._rvCompiled) {
            this._rvCompiled = true;
            this._precompile();
          }
        }
      } catch (err) {
        this._fault('remainsView', err);
        if (this.remainsView) this.remainsView.dispose();
        this.remainsView = null;
      }
    }
    if (this.waterView || (this.chapter === 1 && this.level)) {
      try {
        this._syncWater();
        if (this.waterView) {
          this.waterView.update(dt, this);
          this._updateWaterSound();
        }
      } catch (err) {
        this._fault('waterView', err);
        this.waterView = null;
      }
    }
    if (this.roaches || this.roachView) {
      try {
        if (!this.roachView && this.renderer) this.roachView = new RoachView(this);
        this.roachView.update(dt, this);
      } catch (err) {
        this._fault('roachView', err);
        if (this.roaches) this.roaches.enabled = false;
      }
    }
    if (this.jetpackView) {
      try {
        this.jetpackView.update(dt, this);
      } catch (err) {
        this._fault('jetpackView', err);
      }
    }
    if (this.knockerView) {
      try {
        this.knockerView.update(dt, this);
        const K = this._kn;
        this.knockerView.setArc(K.aiming && !this.xrActive && this.state === 'playing' ? K.arc : null, K.aiming ? K.n : 0);
      } catch (err) {
        this._fault('knockerView', err);
        this.knockerView = null;
      }
    }
    if (this.loose) {
      try {
        this.loose.update(dt);
      } catch (err) {
        this._fault('looseView', err);
      }
    }
    if (this.ties) {
      try {
        this.ties.update(dt);
      } catch (err) {
        this._fault('ties', err);
      }
    }
    if (this.weapons) {
      try {
        this.weapons.update(dt); // SOLDIER_WEAPONS.md: the grenades / the VR revolver, the grenade's aim arc (after the knocker's)
      } catch (err) {
        this._fault('weapons', err);
      }
    }
    if (this.c2) {
      try {
        this.c2.update(dt);
      } catch (err) {
        this._fault('chapter2', err);
      }
    }
    this._updateLantern();
    const dv = this.dresserView;
    if (dv) {
      try {
        // THE DRESSER v2 (dresser.glb, ~2 MB) loads in the background once a run with a Dresser is under way (Chapter I: S3 first)
        if (!dv.glbReady && !dv.glbLoading && !dv.glbFailed && typeof dv.load === 'function' && this.state === 'playing' && this.dresser && !this.dresser.isNull && this.dresser.enabled && this.modules.gltf && !dresserGlbOff()) {
          dv.load(() => this._holdfastLoader());
        }
        dv.update(dt, this);
        // LOADING_OPTIMIZATION.md: its programs + textures when the GLB is in (S1), not on first sight mid-climb
        if (dv.glbReady && !this._dvCompiled) {
          this._dvCompiled = true;
          this._precompile();
        }
      } catch (err) {
        this._fault('dresserView', err);
        this.dresserView = null;
        try {
          dv.dispose();
        } catch {
          /* already broken */
        }
      }
    }
    const hfv = this.holdfastView;
    if (hfv) {
      try {
        // the GLB loads in the background once a run is under way and the run has sites (Chapter I: S2 first)
        if (!hfv.ready && !hfv.loading && !hfv.failed && this.state === 'playing' && this.holdfast && this.holdfast.enabled && this.modules.gltf) hfv.load(() => this._holdfastLoader());
        hfv.update(dt, this);
        if (hfv.ready && !this._hfvCompiled) {
          this._hfvCompiled = true; // (LOADING_OPTIMIZATION.md) compiled when it arrives, like the creature GLBs
          this._precompile();
        }
      } catch (err) {
        this._fault('holdfastView', err);
        this.holdfastView = null;
        try {
          hfv.dispose();
        } catch {
          /* already broken */
        }
      }
    }
    const cv = this.creatureView;
    if (cv) {
      try {
        // LOD0 (64 k triangles) only within CREATURE_LOD, LOD1 (~22 k) beyond; high keeps LOD0 at every range
        if (cv.opts && !cv.opts.variant) cv.opts.lodDistance = CREATURE_LOD[this.renderer && this.renderer.qualityTier] ?? CREATURE_LOD.high;
        if (cv.opts) cv.opts.reducedEffects = !!this.settings.reducedEffects; // the Mason's seam ember and wet film
        cv.update(this.creature, dt, this.renderer && this.renderer.camera); // camera drives LOD / far hiding
      } catch (err) {
        this._fault('creatureView', err);
        if (cv.isRig) this._fallbackToKit(cv);
      }
    }
    if (this.ooze) {
      try {
        this.ooze.update(dt); // MASON_BLOOD.md: after the jaw it runs from
      } catch (err) {
        this._fault('ooze', err);
        this.ooze = null;
      }
    }
    if ((this.skitters || this.skitterView) && this.renderer && !skitterOff() && this._skitterViewOk !== false) {
      try {
        if (!this.skitterView) this.skitterView = new SkitterlingView(this.renderer.scene);
        this.skitterView.update(this.skitters, dt, this.renderer.camera, this.renderer.qualityTier);
      } catch (err) {
        this._fault('skitterView', err);
        this._skitterViewOk = false; // a broken view retires; the sim keeps running (no visuals, only sound)
        if (this.skitterView) for (const m of this.skitterView.lods) m.visible = false;
      }
    }
    // A HandsView the input manager created is updated by the input manager.
    const hv = this.handsView;
    if (hv && this._ownsHandsView && typeof hv.update === 'function') {
      try {
        hv.update(dt, this);
      } catch (err) {
        this._fault('handsView', err);
      }
    }
    try {
      this.wristVitals.update(dt);
    } catch (err) {
      this._fault('wristVitals', err);
    }
    try {
      if (!this.wristComputer && this.renderer && this.level) this.wristComputer = new WristComputer(this);
      if (this.wristComputer) this.wristComputer.update(dt, this);
    } catch (err) {
      this._fault('wristComputer', err);
      this.wristComputer = null;
    }
    // The body last: it reads the rig, the hands' elbow anchors and the sim state of this frame.
    const bv = this.bodyView;
    if (bv && bv.ready) {
      try {
        bv.update(dt, this);
      } catch (err) {
        this._fault('bodyView', err);
      }
    }
  }

  _updateUI(dt) {
    this._syncUIMode();
    try {
      this.ui.update(dt);
    } catch (err) {
      this._fault('ui', err);
    }
  }

  /**
   * UI mode (triggers click panels instead of firing tethers): menu / pause /
   * victory, and in VR the death panel too (point + trigger at Continue, A
   * respawns, X restarts). On desktop the death screen keeps the pointer locked
   * so a click or Enter respawns. UI3D applies the same rule from its side.
   */
  _syncUIMode() {
    const s = this.state;
    const want = s === 'menu' || s === 'paused' || s === 'victory' || (s === 'dead' && this._deathShown && this.xrActive);
    if (want === this._uiMode) return;
    this._uiMode = want;
    const input = this.input;
    if (input && typeof input.setUIMode === 'function') {
      try {
        input.setUIMode(want);
      } catch (err) {
        this._fault('input', err);
      }
    }
  }

  _updateAudio(dt) {
    try {
      this.audio.update(dt, this);
    } catch (err) {
      this._fault('audio', err);
    }
  }

  _render(dt) {
    const r = this.renderer;
    if (!r) return;
    try {
      r.update(dt, this);
      r.render();
      this._renderFaults = 0;
      const info = r.renderer.info;
      if (info) {
        const pf = this.perf;
        pf.calls = info.render.calls;
        pf.triangles = info.render.triangles;
        pf.geometries = info.memory.geometries;
        pf.textures = info.memory.textures;
        pf.frameMs = this._frameAvg * 1000;
      }
    } catch (err) {
      this._fault('renderer', err);
      this._renderFaults++;
      if (this._renderFaults >= RENDER_FAULT_SWAP && !r.isFallback) this._swapToFallbackRenderer();
    }
  }

  /** The real renderer keeps throwing: move the rig/camera into a fallback view and carry on. */
  _swapToFallbackRenderer() {
    console.error('[AT3D] renderer keeps failing; switching to the fallback renderer');
    try {
      const old = this.renderer;
      const fb = new FallbackRenderer3D(this.container, this.settings);
      // Keep the input bound to the old camera/rig objects: move them into the new scene.
      fb.scene.remove(fb.rig);
      fb.rig = old.rig;
      fb.camera = old.camera;
      fb.camera.add(fb.fadeMesh);
      fb.camera.add(fb.lantern);
      fb.scene.add(fb.rig);
      try {
        old.renderer.setAnimationLoop(null);
        if (old.renderer.domElement && old.renderer.domElement.parentNode) old.renderer.domElement.parentNode.removeChild(old.renderer.domElement);
      } catch {
        /* best effort */
      }
      this.renderer = fb;
      this._levelBuiltFor = null;
      this._ensureLevelView();
      this._setupXRHooks();
      fb.resize();
      this._startLoop();
    } catch (err) {
      this._fault('renderer', err);
    }
    this._renderFaults = 0;
  }

  // ---- helpers -------------------------------------------------------------------

  /** World position a hand's rope starts from (XR grip / desktop virtual hand / body). */
  handOrigin(hand, out) {
    const o = out || { x: 0, y: 0, z: 0 };
    const input = this.input;
    if (input && typeof input.handPose === 'function') {
      try {
        const hp = input.handPose(hand);
        if (hp && isFinite(hp.x) && isFinite(hp.y) && isFinite(hp.z)) {
          o.x = hp.x;
          o.y = hp.y;
          o.z = hp.z;
          return o;
        }
      } catch (err) {
        this._fault('input', err);
      }
    }
    const p = this.player;
    o.x = p ? p.rx : 0;
    o.y = p ? p.ry : 0;
    o.z = p ? p.rz : 0;
    return o;
  }

  /** The renderer's camera / rig / scene (other modules read them through the game). */
  get camera() {
    return this.renderer ? this.renderer.camera : null;
  }

  get rig() {
    return this.renderer ? this.renderer.rig : null;
  }

  /** Lantern charge 0..1 (sim/inventory3d.js; drains while playing, a battery restores 50 %); 1 before a world exists. */
  get lanternCharge() {
    return this.bag ? this.bag.lanternCharge : 1;
  }

  /** The grip-climbing model (sim/climb3d.js: stamina, warn, holding, hands[h].gripping / hover) or null before a world exists. */
  get climb() {
    return this.physics ? this.physics.climb : null;
  }

  /** The player's health model (sim/health3d.js: hp 0..1, low, dead, heartbeatRate) or null before a world exists. */
  get health() {
    return this.physics ? this.physics.health : null;
  }

  get scene() {
    return this.renderer ? this.renderer.scene : null;
  }

  _inRun() {
    return this.state === 'playing' || this.state === 'dead';
  }

  _runActive() {
    return this.state === 'playing' || this.state === 'dead' || this.state === 'paused';
  }

  _haptic(hand, intensity, ms) {
    if (!this.settings || !this.settings.haptics || !this.input || (hand !== 'left' && hand !== 'right')) return;
    try {
      if (typeof this.input.haptic === 'function') this.input.haptic(hand, U.clamp(intensity, 0, 1), ms);
    } catch (err) {
      this._fault('input', err);
    }
  }

  _hapticBoth(intensity, ms) {
    this._haptic('left', intensity, ms);
    this._haptic('right', intensity, ms);
  }

  _hapticTethered(intensity, ms) {
    const t = this.tethers;
    if (!t) return;
    for (let k = 0; k < 2; k++) if (t.hands[HANDS[k]].rope.attached) this._haptic(HANDS[k], intensity, ms);
  }

  _recordDepth() {
    if (this.trial) return; // SECTION TRIALS: a trial records nothing of the run
    try {
      Storage.recordDepth(this.difficultyKey, U.depthMeters(this.deepest));
    } catch (err) {
      this._fault('storage', err);
    }
  }

  _bumpStat(key) {
    if (this.trial) return; // SECTION TRIALS: not a run
    try {
      const v = Storage.get(key, 0);
      Storage.set(key, (typeof v === 'number' && isFinite(v) ? v : 0) + 1);
    } catch (err) {
      this._fault('storage', err);
    }
  }

  _setState(s, force) {
    if (this.state === s && !force) return;
    const prev = this.state;
    this.state = s;
    if (prev === 'dead' && s !== 'dead') this._endDeathScene();
    if (prev === 'intro' && this.opening) this._endOpening(true); // left the film another way (the menu, a fault): give everything back
    this._syncUIMode();
    const body = typeof document !== 'undefined' ? document.body : null;
    if (body) {
      body.classList.toggle('playing', s === 'playing');
      body.setAttribute('data-game-state', s);
    }
    if (prev !== s && this.bus) this.bus.emit('game:state', { state: s, previous: prev });
  }

  /** Runs fn, logging (rate limited) instead of throwing. Rare calls only (allocates a closure). */
  _try(name, fn) {
    try {
      return fn();
    } catch (err) {
      this._fault(name, err);
      return undefined;
    }
  }

  _fault(name, err) {
    const n = (this.faults[name] || 0) + 1;
    this.faults[name] = n;
    if (n <= FAULT_LOG_LIMIT && typeof console !== 'undefined') {
      console.error(`[AT3D] ${name} failed${n === FAULT_LOG_LIMIT ? ' (further errors muted)' : ''}`, err);
    }
  }

  // ===========================================================================
  // Debug / test API (window.AT3D.debug)
  // ===========================================================================

  _fillOverrideIntent() {
    const o = this._override;
    const it = this._ovIntent;
    const mv = o.move || {};
    it.move.x = U.clamp(finiteOr(mv.x, 0), -1, 1);
    it.move.z = U.clamp(finiteOr(mv.z, 0), -1, 1);
    it.reel = U.clamp(finiteOr(o.reel, 0), -1, 1);
    it.brake = !!o.brake;
    it.turnRate = finiteOr(o.turnRate, 0);
    for (let i = 0; i < EDGE_KEYS.length; i++) it[EDGE_KEYS[i]] = !!o[EDGE_KEYS[i]];
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const src = (o.hands && o.hands[h]) || null;
      const dst = it.hands[h];
      dst.aim = src ? this._debugAim(h, src) : null;
      dst.pressed = !!(src && src.pressed);
      dst.held = !!(src && src.held);
      dst.released = !!(src && src.released);
      dst.yank = src ? U.clamp(finiteOr(src.yank, 0), 0, 1) : 0;
    }
    // Grip climbing (desktop style): { grab: true, fwd: -1..1, side: -1..1 } clings to a zone in reach (tests, QA)
    const oc = o.climb || null;
    const ic = it.climb;
    ic.vr = false;
    ic.grab.left = ic.grab.right = !!(oc && oc.grab);
    ic.fwd = oc ? U.clamp(finiteOr(oc.fwd, 0), -1, 1) : 0;
    ic.side = oc ? U.clamp(finiteOr(oc.side, 0), -1, 1) : 0;
    ic.rx = 1;
    ic.rz = 0;
    ic.fx = 0;
    ic.fz = -1;
    // THE KNOCKER's key: { pressed, held, released } (tests, QA, captures)
    const ok = o.knocker || null;
    it.knocker.pressed = !!(ok && ok.pressed);
    it.knocker.held = !!(ok && ok.held);
    it.knocker.released = !!(ok && ok.released);
    const ot = o.tether || null; // TETHERS.md: { pressed, held, released, reel, cut }
    for (const k in it.tether) it.tether[k] = !!(ot && ot[k]);
    const ui = o.ui || {};
    it.ui.ray = ui.ray || null;
    it.ui.click = !!ui.click;
    return it;
  }

  /** Debug aim: an explicit ray, or `aimAt` = anchor id / {x,y,z} (ray from the body). */
  _debugAim(hand, src) {
    if (src.aim) return src.aim;
    const tgt = src.aimAt;
    if (tgt == null || !this.player) return null;
    let x;
    let y;
    let z;
    if (typeof tgt === 'object') {
      x = tgt.x;
      y = tgt.y;
      z = tgt.z;
    } else {
      const an = this._anchorById(tgt);
      if (!an) return null;
      x = an.x;
      y = an.y;
      z = an.z;
    }
    const p = this.player;
    const dx = x - p.x;
    const dy = y - p.y;
    const dz = z - p.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    const a = this._dbgAim[hand];
    a.ox = p.x;
    a.oy = p.y;
    a.oz = p.z;
    a.dx = dx / l;
    a.dy = dy / l;
    a.dz = dz / l;
    return a;
  }

  _anchorById(id) {
    const lvl = this.level;
    if (!lvl) return null;
    const byId = lvl.byId ? lvl.byId[id] : null;
    if (byId && lvl.anchors.indexOf(byId) >= 0) return byId;
    for (let i = 0; i < lvl.anchors.length; i++) if (String(lvl.anchors[i].id) === String(id)) return lvl.anchors[i];
    return null;
  }

  /**
   * Overrides the InputManager intent while non-null (contract §2 shape).
   * Continuous fields persist; edges (…Pressed, hands[h].pressed/released,
   * ui.click) apply to one frame. hands[h].pressed implies held and released
   * implies !held unless given. hands[h].aimAt may be an anchor id or {x,y,z}.
   */
  debugSetInput(partial) {
    if (partial == null) {
      this._override = null;
      return null;
    }
    const o = Object.assign({}, partial);
    if (partial.move) o.move = Object.assign({}, partial.move);
    if (partial.ui) o.ui = Object.assign({}, partial.ui);
    if (partial.tether) o.tether = Object.assign({}, partial.tether);
    if (partial.knocker) o.knocker = Object.assign({}, partial.knocker); // (a copy: the frame end clears its edges)
    o.hands = {};
    for (let k = 0; k < 2; k++) {
      const h = HANDS[k];
      const src = partial.hands && partial.hands[h];
      if (!src) continue;
      const d = Object.assign({}, src);
      if (d.pressed && !('held' in d)) d.held = true;
      if (d.released && !('held' in d)) d.held = false;
      o.hands[h] = d;
    }
    this._override = o;
    return o;
  }

  /**
   * Advances the simulation deterministically at a fixed 1/60 s frame, then renders once
   * (opts.render === false skips the render; opts.state === false skips the snapshot —
   * for long scripted runs).
   */
  debugStep(seconds, opts) {
    const s = finiteOr(Number(seconds), 0);
    const n = U.clamp(Math.round(s * 60), 1, MAX_DEBUG_STEP_FRAMES);
    for (let i = 0; i < n; i++) this._frame(1 / 60, false);
    if (!opts || opts.render !== false) this._render(1 / 60);
    return opts && opts.state === false ? null : this.debugState();
  }

  debugTeleport(x, y, z) {
    const p = this.player;
    if (!p || !isFinite(x) || !isFinite(y) || !isFinite(z)) return false;
    if (this.tethers) this.tethers.releaseAll(p, 'reset');
    // A teleport plays the level as if every objective down to the target's own section were done (its seal open too).
    if (this.objectives && this.level) this.objectives.markDoneThrough(this.level.sectionIndexAt(+y) + 1);
    if (this.splits) this.splits.partial(); // and the section left was not played whole: no split for it
    if (this._ghostRec) this._ghostRec.invalidate(); // a teleported run never saves a ghost
    p.x = p.prevX = p.rx = +x;
    p.y = p.prevY = p.ry = +y;
    p.z = p.prevZ = p.rz = +z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.grounded = false;
    p.fallPeak = 0;
    this._acc = 0;
    this._skipProgressAbove(p.y + 1);
    return true;
  }

  debugAttach(hand, anchorId) {
    const h = hand === 'left' ? 'left' : 'right';
    const p = this.player;
    const t = this.tethers;
    if (!p || !t || !p.alive) return false;
    const an = this._anchorById(anchorId);
    if (!an || an.broken) return false;
    t.attach(p, h, an);
    t.hands[h].held = false; // stays attached until a press/release cycle on that hand
    return true;
  }

  /** JSON-friendly snapshot of the game for tests. */
  debugState() {
    const r = (v) => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : v);
    const p = this.player;
    const t = this.tethers;
    const c = this.creature;
    const sec = this.level ? this.level.sections[this.sectionIndex] : null;
    const hand = (h) => {
      if (!t) return null;
      const st = t.hands[h];
      return {
        anchor: st.rope.anchor ? st.rope.anchor.id : null,
        length: r(st.rope.length),
        tension: r(st.rope.tension),
        target: st.target ? st.target.id : null,
        held: st.held,
      };
    };
    const rig = this.rig;
    return {
      state: this.state,
      difficulty: this.difficultyKey,
      time: r(this.time),
      deaths: this.deaths,
      section: this.sectionIndex,
      sectionName: sec ? sec.name : null,
      player: p
        ? {
            x: r(p.x),
            y: r(p.y),
            z: r(p.z),
            vx: r(p.vx),
            vy: r(p.vy),
            vz: r(p.vz),
            speed: r(p.speed),
            alive: p.alive,
            grounded: p.grounded,
            tethered: p.tethered,
            deathCause: p.deathCause,
          }
        : null,
      hands: { left: hand('left'), right: hand('right') },
      creature: c ? { state: c.state, stamina: r(c.stamina), distance: r(c.distance), x: r(c.x), y: r(c.y), z: r(c.z), active: !!c.active, lethal: !!c.lethal, isNull: !!c.isNull } : null,
      dresser: this.debugDresser(),
      holdfast: this.debugHoldfast(),
      threat: this.threat ? r(this.threat.value) : 0,
      rig: rig ? { x: r(rig.position.x), y: r(rig.position.y), z: r(rig.position.z), yaw: r(rig.rotation.y) } : null,
      xr: this.xrActive,
      fps: r(this.fps),
      perf: Object.assign({}, this.perf),
      health: this.health ? { hp: r(this.health.hp), low: this.health.low, dead: this.health.dead, bpm: r(this.health.heartbeatRate), damage: r(this.health.totalDamage), hits: this.health.hits } : null,
      bag: this.bag ? this.debugBag() : null,
      knocker: this.knocker ? Object.assign(this.knocker.debugState(), { count: this.bag ? this.bag.counts[ITEM.KNOCKER] : 0, aiming: this._kn.aiming }) : null,
      catches: this.catchMoment.count, // THE CATCH (sim/catch3d.js): lifesaving bites this run (the run highlights read it)
      flow: this.flow ? { n: this.flow.n, best: this.flow.best, links: this.flow.links, chains: this.flow.chains, flare: r(this.flow.flare) } : null,
      climb: this.climb ? { stamina: r(this.climb.stamina), warn: r(this.climb.warn), holding: this.climb.holding, mode: this.climb.mode, exhausted: this.climb.exhausted, left: this.climb.hands.left.gripping, right: this.climb.hands.right.gripping } : null,
      checkpoint: Object.assign({}, this.checkpoint),
      objectives: this.objectives
        ? {
            done: this.objectives.serialize(),
            open: this.objectives.seals.filter((s) => this.objectives.sealOpen[s.index]).map((s) => s.id),
            refuge: this.objectives.refugeIndex >= 0 ? this.objectives.nooks[this.objectives.refugeIndex].id : null, // P5: the Masons' rest the player hides in
          }
        : null,
      deepest: r(this.deepest),
      depthMeters: U.depthMeters(this.deepest),
      victoryT: r(this.victoryT),
      fade: r(this.fade),
      flash: r(this.flash),
      ui: this._uiScreen(),
      godMode: this._godMode,
      frozen: this._frozen,
      standIns: {
        renderer: !!(this.renderer && this.renderer.isFallback),
        input: !!(this.input && this.input.isFallback),
        ui: !!(this.ui && this.ui.isNull),
        audio: !!(this.audio && this.audio.isNull),
        threat: !!(this.threat && this.threat.isNull),
        creature: !!(c && c.isNull),
        creatureView: !!(this.creatureView && this.creatureView.isStandIn),
        handsView: !this.handsView,
      },
      faults: Object.assign({}, this.faults),
    };
  }

  /** Bag read-out for tests, QA and the debug state. */
  debugBag() {
    const b = this.bag;
    if (!b) return null;
    const r = (v) => Math.round(v * 1000) / 1000;
    const pk = this.pickups;
    return {
      counts: Array.from(b.counts),
      selected: b.selected,
      applying: b.applying.active ? { kind: b.applying.kind, t: r(b.applying.t), dur: b.applying.dur } : null,
      adrenaline: b.adrenaline.active ? { t: r(b.adrenaline.t), dur: b.adrenaline.dur } : null,
      speedMul: b.speedMul,
      lanternCharge: r(b.lanternCharge),
      lanternFactor: r(b.lanternFactor),
      refusal: b.lastRefusal,
      pickups: pk ? { total: pk.items.length, remaining: pk.remaining, seed: pk.seed } : null,
    };
  }

  /** THE DRESSER read-out for tests, QA and the debug state. */
  debugHoldfast() {
    const g = this.holdfast;
    if (!g || g.isNull) return { isNull: true, mode: holdfastMode() };
    const v = this.holdfastView;
    return Object.assign({ mode: holdfastMode() }, typeof g.debugState === 'function' ? g.debugState() : {}, {
      view: v ? { ready: v.ready, failed: v.failed, loading: v.loading, info: Object.assign({}, v.info, { lod: v.info.lod.slice() }) } : null,
    });
  }

  debugDresser() {
    const d = this.dresser;
    const r = (v) => (typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : v);
    if (!d || d.isNull) return { isNull: true, mode: dresserMode() };
    const v = this.dresserView;
    return {
      isNull: false,
      mode: dresserMode(),
      state: d.state,
      inPlay: d.inPlay,
      armed: d.armed,
      hunting: d.hunting,
      measuring: d.measuring,
      gate: d._gate,
      whole: d.whole,
      distance: r(d.distance),
      sees: d.sees,
      x: r(d.x),
      y: r(d.y),
      z: r(d.z),
      target: d.target ? d.target.id : null,
      targetHand: d.targetHand,
      stats: Object.assign({}, d.stats),
      view: v ? { visible: v.root.visible, lod: v.lod, calls: v.info.drawCalls, tris: v.info.triangles } : null,
    };
  }

  /** The window.AT3D.debug object (contract §8). */
  debugApi() {
    const api = {
      // Bag (tests, QA, screenshots): give(kind, n) adds items (kind 0 FIRST_AID .. 3 BATTERY), use(kind) starts applying, cancel(),
      // lantern(charge 0..1), spawn(kind, dx, dy, dz) drops a pickup near the player, pickups() lists the supplies of the run.
      bag: {
        state: () => this.debugBag(),
        give: (kind, n) => (this.bag ? this.bag.add(kind, n === undefined ? 1 : n) : 0),
        use: (kind) => (this.bag ? this.bag.use(kind === undefined ? this.bag.selected : kind, this.health) : false),
        cancel: () => (this.bag ? this.bag.cancel('debug') : false),
        lantern: (c) => {
          if (this.bag && typeof c === 'number') {
            this.bag.lanternCharge = U.clamp(c, 0, 1);
            this.bag.lanternFactor = lanternLevelOf(this.bag.lanternCharge);
          }
          return this.lanternCharge;
        },
        spawn: (kind, dx, dy, dz) => {
          const p = this.player;
          if (!this.pickups || !p) return null;
          const it = this.pickups.spawnAt(kind | 0, p.x + finiteOr(dx, 0), p.y + finiteOr(dy, 0), p.z + finiteOr(dz, -2));
          return { id: it.id, x: it.x, y: it.y, z: it.z };
        },
        pickups: () => (this.pickups ? this.pickups.items.map((i) => ({ id: i.id, kind: i.kind, x: i.x, y: i.y, z: i.z, taken: i.taken, section: i.section })) : []),
      },
      // THE GOLDEN MARK's blip wave (sim/hintWave.js; tests, captures): state() reads the ladder + the wave; fire(o) starts one now at
      // o = {x, y, z, stage} or a fixture index, else at the shown mark / the section's first pending trigger (manual: outlives a hidden
      // mark); hold(r) freezes the front at r metres (null = run on); clear() ends it.
      hintWave: {
        state: () => (this.hintWave ? this.hintWave.state() : null),
        fire: (o) => {
          const hw = this.hintWave;
          const O = this.objectives;
          if (!hw) return false;
          let t = null;
          if (o && typeof o === 'object') t = o;
          else if (typeof o === 'number' && O && O.fixtures[o | 0]) t = O.fixtures[o | 0];
          else if (this.objectiveHint && this.objectiveHint.on) t = this.objectiveHint.targets[0];
          else if (O) {
            for (const ob of O.objectives) {
              if (ob.section !== this.sectionIndex || O.done[ob.index]) continue;
              for (const fi of ob.fx) if (!O.fixtureDone(fi) && !O.fixtures[fi].hidden) t = t || O.fixtures[fi];
            }
          }
          if (!t) return false;
          const stage = o && typeof o === 'object' && o.stage >= 3 ? 3 : 2;
          return hw.fire(+t.x, +t.y, +t.z, stage, !!(this.settings && this.settings.reducedEffects), -1, true, true) ? { x: +t.x, y: +t.y, z: +t.z } : false;
        },
        hold: (r) => {
          if (this.hintWave) this.hintWave.hold = typeof r === 'number' && r >= 0 ? r : -1;
          return this.hintWave ? this.hintWave.hold : null;
        },
        clear: () => {
          if (this.hintWave) {
            this.hintWave.hold = -1;
            this.hintWave.clear();
          }
          applyPing(null);
          return true;
        },
      },
      // THE SOLDIERS' WEAPONS (weaponGlue.js debugApi): state(), give(grenades, rounds), select(kind), throw({...}), fire({...}), blast(x, y, z)
      weapons: weaponDebug(() => this.weapons),
      loose: { state: () => (this.loose ? this.loose.debugApi().state() : null), list: () => (this.loose ? this.loose.debugApi().list() : []), throwNow: () => (this.loose ? this.loose.debugApi().throwNow() : null) },
      ties: { state: () => (this.ties ? this.ties.debugApi().state() : null), tie: (...a) => (this.ties ? this.ties.debugApi().tie(...a) : null), reel: (on) => (this.ties ? this.ties.debugApi().reel(on) : null), cut: () => (this.ties ? this.ties.debugApi().cut() : 0) },
      // THE KNOCKER (tests, QA, screenshots): state() reads it; throw({charge, yaw, pitch, dx, dy, dz, x, y, z, vx, vy, vz, free}) throws one
      // from the eye along the view (or the given direction / velocity; free = without taking one from the bag); give(n) sets the bag's
      // count; clear() removes every knocker from the world; arc() reads the aim preview.
      knocker: {
        state: () => (this.knocker ? Object.assign(this.knocker.debugState(), { count: this.bag ? this.bag.counts[ITEM.KNOCKER] : 0 }) : null),
        throw: (o) => {
          const k = this.knocker;
          const r = this.renderer;
          if (!k || !r || !r.camera) return false;
          const a = o || {};
          r.camera.updateWorldMatrix(true, false);
          r.camera.getWorldPosition(_dcV);
          r.camera.getWorldDirection(_dcW);
          if (typeof a.yaw === 'number' || typeof a.pitch === 'number') {
            const yaw = finiteOr(a.yaw, Math.atan2(-_dcW.x, -_dcW.z));
            const pitch = finiteOr(a.pitch, 0);
            _dcW.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
          }
          if (typeof a.dx === 'number') _dcW.set(a.dx, finiteOr(a.dy, 0), finiteOr(a.dz, 0)).normalize();
          const v = knockerThrowVel(KNOCKER.tapTime + finiteOr(a.charge, 0) * (KNOCKER.chargeTime - KNOCKER.tapTime), _dcW.x, _dcW.y, _dcW.z, this._kn.v);
          const x = finiteOr(a.x, _dcV.x + _dcW.x * 0.35);
          const y = finiteOr(a.y, _dcV.y + _dcW.y * 0.35 - 0.1);
          const z = finiteOr(a.z, _dcV.z + _dcW.z * 0.35);
          return k.tryThrow(a.free ? null : this.bag, this._knockerCtx(), x, y, z, finiteOr(a.vx, v.vx), finiteOr(a.vy, v.vy), finiteOr(a.vz, v.vz));
        },
        give: (n) => (this.bag ? this.bag.seed(ITEM.KNOCKER, finiteOr(n, 1)) : 0),
        clear: () => {
          if (this.knocker) this.knocker.reset();
          return true;
        },
        arc: () => Array.from(this._kn.arc.subarray(0, this._kn.n * 3)),
      },
      // the jetpack (tests, QA, screenshots): state() reads it, fuel(v) sets the tank, ignite() lights it as the chord would, cans() lists them.
      // RUN HIGHLIGHTS (tests, QA): the run's maxima, its best() line and all() lines.
      highlights: () => (this.highlights ? this.highlights.state() : null),
      jet: {
        state: () => {
          const j = this.jet;
          return j ? { fuel: j.fuel, burning: j.burning, burnT: j.burnT, thrust: j.thrust, burned: j.burned, cans: j.cans.length, taken: j.cans.filter((c) => c.taken).length, enabled: j.enabled } : null;
        },
        fuel: (v) => {
          if (this.jet) this.jet.fuel = U.clamp(finiteOr(v, 0), 0, JET.tank);
          return this.jet ? this.jet.fuel : null;
        },
        ignite: () => !!(this.jet && this.jet.request(this.player, !!this.player.tethered)),
        cans: () => (this.jet ? this.jet.cans.map((c) => ({ id: c.id, x: c.x, y: c.y, z: c.z, section: c.section, taken: c.taken })) : []),
      },
      // the death scenes (tests, QA, screenshots): play(cause, {killer}) kills the player the way `cause` does ('impact' | 'fall' | 'hazard' |
      // 'creature' + killer 'mason' | 'skitter' | 'dressed'); hold(t) freezes the scene at t seconds (null = play on); state() reads it.
      death: {
        play: (cause, o) => {
          const cm = this.comms;
          if (cm && o && o.killer === 'skitter') {
            cm.lastHurtCause = 'skitter';
            cm.lastHurtAt = cm.clock;
          } else if (cm && cause === 'creature') cm.lastHurtCause = 'mason';
          const god = this._godMode; // (god mode makes kill() a no-op: this is a deliberate kill)
          this._godMode = false;
          try {
            this.physics.kill(this.player, this.tethers, String(cause || 'impact'));
          } finally {
            this._godMode = god;
          }
          return this.deathScene.active ? this.deathScene.kind : null;
        },
        hold: (t) => {
          this._deathHold = t == null ? null : +t;
          return true;
        },
        state: () => {
          const sc = this.deathScene;
          const s = sc.s;
          return { active: sc.active, kind: sc.kind, t: sc.t, done: sc.done, lead: this.deathLead, lids: s.lids, black: s.black, blood: s.blood, dark: s.dark, drop: s.camDrop, face: Object.assign({}, s.face), fade: this.fade, deathShown: this._deathShown };
        },
      },
      // THE LANTERN's opening cinematic (tests, stills, tools/abyssal-tether-3d/release/render-opening.mjs): play(diff) begins a new descent
      // with the film (whatever the setting); hold(t) freezes it at t seconds (null = play on); skip(); state() reads it.
      opening: {
        play: (diff) => {
          if (this.state !== 'menu') this.quitToMenu();
          const was = this.settings.openingCinematic;
          this.settings.openingCinematic = true;
          try {
            return this.startNewGame(diff || 'normal') && this.state === 'intro';
          } finally {
            this.settings.openingCinematic = was;
          }
        },
        hold: (t) => {
          this._openingHold = t == null ? null : +t;
          return !!this.opening;
        },
        skip: () => {
          if (!this.opening || !this.opening.skip()) return false;
          this.bus.emit('opening:skip', {});
          return true;
        },
        state: () => {
          const op = this.opening;
          if (!op) return { active: false, state: this.state };
          const s = op.s;
          return { active: true, state: this.state, t: op.t, shot: s.shot, fade: s.fade, dark: s.dark, cam: Object.assign({}, s.cam), vr: Object.assign({}, s.vr), lantern: { y: s.lantern.y, light: s.lantern.light }, mason: s.mason.on, title: s.title.a, caption: s.caption.id, skipping: op.skipping, handoff: Object.assign({}, op.handoff) };
        },
      },
      // WP-CREATURE-RIG (tests, QA, screenshots): place({distance, height, yaw, up, state}) puts a synthetic Mason near the player facing
      // them; play(clip) / pose(u, clip) force a clip (pose freezes it at normalised time u); stop() / clear() return to the sim; state() reads the rig.
      creature: {
        place: (o) => {
          const d = this.creatureView && this.creatureView.debug;
          return d ? d.place(Object.assign({ player: this.player, camera: this.renderer && this.renderer.camera }, o || {})) : null;
        },
        play: (name, o) => !!(this.creatureView && this.creatureView.debug && this.creatureView.debug.play(String(name), o)),
        pose: (u, name) => !!(this.creatureView && this.creatureView.debug && this.creatureView.debug.pose(u, name)),
        stop: () => !!(this.creatureView && this.creatureView.debug && this.creatureView.debug.stop()),
        clear: () => !!(this.creatureView && this.creatureView.debug && this.creatureView.debug.clear()),
        set: (patch) => !!(this.creatureView && this.creatureView.debug && this.creatureView.debug.set(patch)),
        state: () => (this.creatureView && this.creatureView.debug ? this.creatureView.debug.state() : { rig: false }),
        // WP-SKITTER (the hunter skitterlings): placeSkitter([{x, y, z (a point on a surface), ux, uy, uz, fx, fy, fz, speed, rear, leap}]) puts
        // synthetic hunters there (screenshots; render/skitterlingView.js debug.place); clearSkitter() returns the view to the sim;
        // spawnSkitter(n) puts n REAL sim skitterlings in play above the player; skitter() reads state.
        placeSkitter: (o) => (this.skitterView ? this.skitterView.debug.place(o) : 0),
        clearSkitter: () => !!(this.skitterView && this.skitterView.debug.clear()),
        spawnSkitter: (n) => {
          const g = this.skitters;
          return g && g.enabled ? g.force(Math.max(1, Math.min(2, n | 0 || 1)), this.player) : 0;
        },
        skitter: () => ({
          enabled: !!(this.skitters && this.skitters.enabled),
          off: skitterOff(),
          views: this.skitterView ? 1 : 0,
          alive: this.skitters ? this.skitters.aliveCount : 0,
          hits: this.skitters ? this.skitters.hits : 0,
          slots: this.skitters
            ? this.skitters.slots.map((c) => ({ on: c.on, state: c.state, distance: Math.round(c.distance), speed: +c.speed.toFixed(2), visible: c.body.visible }))
            : [],
          view: this.skitterView ? this.skitterView.debug.state() : null,
        }),
        view: () => (this.creatureView && this.creatureView.isRig ? 'rig' : this.creatureView && this.creatureView.isStandIn ? 'standin' : this.creatureView ? 'kit' : 'none'),
        // MASON_SIGHT.md: sight(force) reads the sight / near / decoy state; force 'see' | 'blind' | '' (the sim decides) first when given.
        // distract(x, y, z, opts) is the knocker's entry point (the gadget calls Creature3D.distract itself).
        sight: (force) => {
          const c = this.creature;
          if (!c || !c.sense) return null;
          if (force !== undefined) c.sense.force(force);
          const s = c.sight;
          const d = c.decoy;
          return { on: s.on, off: sightOff(), setting: this.settings ? this.settings.masonSight : '', eligible: s.eligible, sees: s.sees, noticing: s.noticing, notice: s.notice, chasing: s.chasing, lost: s.lost, near: s.near, nearDist: s.nearDist, forced: s.forced, by: s.by, wound: c.woundHeal || 0, leashWounds: c.stats.leashWounds || 0, noRecovery: !!(this.health && this.health.noRecovery), tune: c.sense.tune, decoy: { live: d.live, phase: d.phase, left: d.left, wise: c.sense.wiseT > 0 }, stats: Object.assign({}, c.sense.stats), state: c.state, lethal: c.lethal, inPlay: c.inPlay };
        },
        distract: (x, y, z, o) => (this.creature && typeof this.creature.distract === 'function' ? this.creature.distract(x, y, z, o) : false),
      },
      // THE DRESSER (tests, QA, screenshots): state(); place({az, dy, state}) puts it on the wall the ray from you at azimuth az
      // (radians, atan2(dz, dx)) and height dy meets, facing you; measure() starts a measure on your loaded ring now.
      dresser: {
        state: () => this.debugDresser(),
        place: (o) => {
          const d = this.dresser;
          if (!d || d.isNull) return null;
          const q = o || {};
          return d.debugPlace(this.player, finiteOr(q.az, 0), finiteOr(q.dy, 1.5), q.state || null);
        },
        measure: () => (this.dresser && !this.dresser.isNull ? this.dresser.debugMeasure(this.player) : null),
      },
      // THE HOLDFAST: state; front({ site (index or id), dist, dy }) puts the body `dist` m out from a site's patch (dy above it),
      // facing it; force(site, { state, hand, tx, ty, tz }) puts a site in a state (captures, the budget harness); sites()
      holdfast: {
        state: () => this.debugHoldfast(),
        sites: () => (this.holdfast && this.holdfast.sites ? this.holdfast.sites.map((s, i) => ({ i, id: s.id, section: s.section, x: s.x, y: s.y, z: s.z, nx: s.nx, ny: s.ny, nz: s.nz, mode: s.mode })) : []),
        front: (o) => {
          const g = this.holdfast;
          const q = o || {};
          const s = g && g.sites ? (typeof q.site === 'string' ? g.sites.find((x) => x.id === q.site) : g.sites[q.site | 0]) : null;
          if (!s) return null;
          const d = finiteOr(q.dist, 0.75);
          this.debugTeleport(s.x + s.nx * d, s.y + finiteOr(q.dy, -0.35), s.z + s.nz * d);
          this._face(Math.atan2(s.nx, s.nz));
          return { id: s.id, x: s.x, y: s.y, z: s.z, nx: s.nx, ny: s.ny, nz: s.nz };
        },
        force: (site, o) => {
          const g = this.holdfast;
          if (!g || g.isNull || typeof g.debugForce !== 'function') return null;
          const i = typeof site === 'string' ? g.sites.findIndex((x) => x.id === site) : site | 0;
          const s = g.debugForce(i, o || {});
          return s ? { id: s.id, state: s.state } : null;
        },
      },
      state: () => this.debugState(),
      teleport: (x, y, z) => this.debugTeleport(x, y, z),
      setInput: (partial) => this.debugSetInput(partial),
      step: (seconds, opts) => this.debugStep(seconds, opts),
      attach: (hand, id) => this.debugAttach(hand, id),
      godMode: (on) => {
        this._godMode = on === undefined ? true : !!on;
        return this._godMode;
      },
      warp: (i) => this._warp(i),
      // SECTION TRIALS: trial(i[, diff]) practises section i (default: the current difficulty); trial() reads the live trial
      trial: (i, diff) => {
        if (i === undefined) return this.trial ? JSON.parse(JSON.stringify(this.trial)) : null;
        return this.startTrial(diff || (DIFFICULTY[this.difficultyKey] ? this.difficultyKey : 'normal'), i);
      },
      // GHOST LANTERN: state() reads the recorder / the ghost / the sprite; clear() deletes this chapter + difficulty's ghost; load(b64) plays a recorded one
      ghost: {
        state: () => this.debugGhost(),
        clear: () => {
          this._ghost = null;
          return clearGhost(this.chapter, this.difficultyKey);
        },
        load: (b64) => {
          const rec = decodeGhost(b64);
          this._ghost = rec ? { key: ghostKey(this.chapter, this.difficultyKey), player: new GhostPlayer(rec) } : null;
          return !!rec;
        },
      },
      // The lantern probe (LEVEL_FUN_PLAN P3, the e2e bots): { x, y, z } replaces the hand / view probe until probe(null).
      probe: (q) => {
        this._debugProbe = q && isFinite(q.x) && isFinite(q.y) && isFinite(q.z) ? { x: +q.x, y: +q.y, z: +q.z, on: q.on !== false } : null;
        return this._debugProbe;
      },
      // Health (tests, QA, screenshots): hp 0..1 sets the health directly (no events); damage(amount) hurts as a hit would.
      health: (hp) => {
        const h = this.health;
        if (h && typeof hp === 'number' && isFinite(hp)) h.setHp(hp);
        return h ? { hp: h.hp, low: h.low, dead: h.dead, bpm: h.heartbeatRate } : null;
      },
      damage: (amount, cause) => {
        const h = this.health;
        if (!h || !(amount > 0)) return false;
        const dead = h.damage(amount, cause || 'fall', 0);
        if (dead) this.physics.kill(this.player, this.tethers, 'impact', 0);
        return dead;
      },
      freeze: (on) => {
        this._frozen = on === undefined ? true : !!on;
        return this._frozen;
      },
      // WP-RELEASE: platform services, for tests and QA (nothing here changes play)
      platform: () => ({
        bootTimes: Object.assign({}, this.bootTimes),
        booted: this.booted,
        contentReady: this.contentReady,
        contextLost: this.contextLost,
        resilience: this.resilience ? this.resilience.report() : null,
        governor: this.governor ? this.governor.report() : null,
        entitlement: this.entitlement ? this.entitlement.info() : null,
        save: this.save && this.save.profile ? { info: this.save.store.info, continue: this.save.continueInfo() } : null,
      }),
      loseContext: () => !!(this.resilience && this.resilience.loseContext()),
      restoreContext: () => !!(this.resilience && this.resilience.restoreContext()),
      governorLevel: (n) => (this.governor ? this.governor.setLevel(n, 'debug') : -1),
      // THE SKITTERLINGS. The swarm (sim/roaches.js, the tiny harmless ones): state() = alive / cap / by state / stats + the view's instances;
      // burst() pours a stream out of the wall nearest the right hand (or the head); clear() empties the floor. The hunters: hunters() = the
      // hunter view's state (debug.creature.placeSkitter / spawnSkitter stage them). AT3D.debug.roaches is the same object (the old name).
      skitterlings: {
        state: () => (this.roaches ? Object.assign(this.roaches.state(), { view: this.roachView ? { ...this.roachView.stats } : null }) : { enabled: false }),
        burst: () => {
          const o = this.handOrigin('right', {});
          return !!(this.roaches && this.roaches.burstAt(o.x, o.y, o.z, true));
        },
        clear: () => (this.roaches ? (this.roaches.clear(), true) : false),
        hunters: () => (this.skitterView ? this.skitterView.debug.state() : null),
      },
      // EXPEDITION (sim/comms3d.js): state() = the signal, the line on air, the queue, the log; say(id, {glitch, at, t}) puts a script
      // line on air now; die(cause, count) ends this life for real (god mode off) so the CONTINUITY restore plays as restore `count`.
      // THE HOOD (sim/lanternHood.js): hood(true) covers the lantern, hood(false) uncovers it, hood(null) gives it back to the input;
      // returns { on, k, mode, lock, forced, stats }
      // HIT FEEDBACK (hitFeedbackGlue.js): hit('mason' | 'skitter', down) a synthetic player:hit (+ the stand-in knock while the SIM's
      // game.knock is missing or idle; no damage dealt); hitState() the punch, vignette, camera, knock and stats
      hit: (source, down) => (this.hitFeedback ? this.hitFeedback.debugHit(source, down) : null),
      hitState: () => (this.hitFeedback ? this.hitFeedback.debugState() : null),
      hood: (on) => {
        const h = this.hood;
        if (!h) return null;
        if (on !== undefined) h.force(on);
        return { on: h.on, k: h.k, mode: h.mode, lock: h.lock, forced: h.forced, stats: { ...h.stats } };
      },
      // PUZZLE FOCUS (puzzleFocusGlue.js): state() the beat and its log, puzzles() the ratchet, ready() clears the 25 s cooldown
      focus: {
        state: () => (this.puzzleFocus ? this.puzzleFocus.debugState() : null),
        puzzles: () => (this.puzzleFocus ? this.puzzleFocus.debugPuzzles() : []),
        ready: () => !!(this.puzzleFocus && this.puzzleFocus.debugReady()),
      },
      // ITEM CARDS (itemCardGlue.js): the gaze target, the card's name / hint and the view (visible, alpha, width, redraws)
      itemCard: () => (this.itemCards ? this.itemCards.debugState() : null),
      // THE CHASE ARC (chaseGlue.js): state() the arc, start(dist) a chase now, lost() the release now (no 3 s settle)
      chase: {
        state: () => (this.chase ? this.chase.debugState() : null),
        start: (dist) => !!(this.chase && this.chase.debugStart(dist)),
        lost: () => !!(this.chase && this.chase.debugLost()),
      },
      // MASON SNAKE ATTACK: masonPhase('stalk'|'dash'|'rise'|'stare'|'lock'|'strike'|'recoil'|'cycle', u | {u, freeze}) forces the attack's look and
      // sound (u holds it at 0..1; freeze holds the pose); masonPhase('') returns to the sim; masonPhase() reads the state.
      masonPhase: (phase, o) => {
        const ma = this.masonAttack;
        if (!ma) return null;
        if (phase === undefined) return ma.debugState();
        return ma.debugPhase(phase, o) ? ma.debugState() : null;
      },
      comms: {
        state: () => {
          const cm = this.comms;
          if (!cm) return { on: false };
          const c = cm.current;
          return {
            on: true,
            section: cm.section,
            signal: Math.round(cm.signal * 1000) / 1000,
            bars: cm.bars,
            current: c ? { id: c.id, speaker: c.speaker, text: c.text, t: Math.round(c.t * 100) / 100, dur: c.dur, glitches: c.glitches.map((g) => g.kind) } : null,
            queue: cm.queue.map((q) => q.line.id),
            log: cm.log.slice(-16),
            restore: this.restore ? { active: this.restore.active, count: this.restore.count, last: this.restore.last, cause: this.restore.causeLine } : null,
          };
        },
        say: (id, o) => {
          const c = this.comms ? this.comms.debugSay(String(id), o) : null;
          return c ? { id: c.id, text: c.text, dur: c.dur, glitches: c.glitches.map((g) => g.kind) } : null;
        },
        die: (cause, count) => {
          if (!this.player || this.state !== 'playing') return false;
          this._godMode = false;
          if (count > 1) this.deaths = (count | 0) - 1;
          this.physics.kill(this.player, this.tethers, cause || 'impact', 0);
          return this.state === 'dead';
        },
      },
      // WP-AUDIO: state() = voices, tier, music / ambience / rope / movement / creature-sync read-outs and the last events;
      // emit(type, payload) fires a bus event (QA: 'creature:clip', 'rope:slip', ...); music(kind) plays a stinger.
      audio: {
        state: () => (this.audio && typeof this.audio.debugState === 'function' ? this.audio.debugState() : null),
        emit: (type, payload) => {
          this.bus.emit(String(type), payload && typeof payload === 'object' ? payload : {});
          return true;
        },
        stinger: (kind) => !!(this.audio && this.audio._music && (this.audio._music.stinger(kind || 'sighting'), true)),
      },
    };
    api.roaches = api.skitterlings; // the swarm skitterlings' first name (scripts and docs that still say roaches)
    return api;
  }
}

// =============================================================================
// Fatal error overlay (inline styles: works even if style.css failed).
// =============================================================================
export function showFatal(err) {
  try {
    if (typeof console !== 'undefined') console.error('[AT3D] fatal', err);
    if (typeof document === 'undefined' || !document.body) return;
    let box = document.getElementById('at-fatal');
    if (!box) {
      box = document.createElement('div');
      box.id = 'at-fatal';
      box.setAttribute('role', 'alert');
      box.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;' +
        'padding:24px;background:rgba(8,10,11,0.95);color:#e8dcc0;font:16px/1.5 system-ui,-apple-system,' +
        'Segoe UI,Roboto,sans-serif;text-align:center;';
      document.body.appendChild(box);
    }
    box.textContent = '';
    const panel = document.createElement('div');
    panel.style.cssText = 'max-width:560px;';
    const title = document.createElement('h1');
    title.textContent = 'The descent could not begin.';
    title.style.cssText = 'font:600 22px/1.3 Georgia,serif;letter-spacing:0.06em;margin:0 0 12px;color:#e0a050;';
    const msg = document.createElement('p');
    msg.textContent = (err && err.message) || String(err || 'Unknown error');
    msg.style.cssText = 'margin:0 0 12px;opacity:0.9;word-break:break-word;';
    const help = document.createElement('p');
    help.textContent = 'Try reloading. A current browser with WebGL 2 is required; VR needs the Meta Quest Browser over HTTPS.';
    help.style.cssText = 'margin:0 0 18px;opacity:0.7;font-size:14px;';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload';
    btn.style.cssText = 'min-width:120px;min-height:44px;padding:8px 20px;border:1px solid #e0a050;background:transparent;color:#e8dcc0;font:inherit;cursor:pointer;';
    btn.addEventListener('click', () => window.location.reload());
    panel.append(title, msg, help, btn);
    box.appendChild(panel);
    const boot = document.getElementById('boot');
    if (boot) boot.style.display = 'none';
  } catch {
    /* nothing more we can do */
  }
}
