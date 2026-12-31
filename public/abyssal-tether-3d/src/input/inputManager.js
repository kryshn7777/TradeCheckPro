/* ABYSSAL TETHER 3D — inputManager.js
 * Builds one `intent` per frame (CONTRACT §2) from either a WebXR session
 * (Quest Touch / Touch Plus controllers via the xr-standard gamepad mapping;
 * optional hand tracking where a pinch is the trigger) or the desktop
 * (pointer-locked mouse look + keyboard).
 *
 * Quest:  trigger = that hand's tether (hold to stay attached)
 *         grip on a tethered hand = yank that rope
 *         left stick = move / swing / air control, relative to HEAD yaw
 *         right stick X = smooth turn (no snap), right stick Y = reel (up = in)
 *         A = jump (+ confirm)   B = pause (+ back while a panel is up)
 *         hold X = restart while paused / dead (never mid-run)
 *         hold Y = recenter (horizontal only: the player-height calibration is kept)
 *         hold X = TETHERS.md: the left gun shoots the first end, point somewhere else, let go: the second end bites there
 *         X twice, quickly = cut every tether; hold Y while one is out = haul on them
 *         left stick click = brake (held); a quick tap toggles THE HOOD (plans/LANTERN_HOOD.md)
 *         right grip with the right hand at the lantern (left bracer) = THE HOOD (held)
 *         Both controllers are required: losing one (put down → tracked hands,
 *         battery, disconnect) for ctrlLostPauseS mid-run raises a pause edge.
 * Desktop: see desktopInput.js (LMB right tether, RMB left tether, WASD, …).
 *
 * Frame model (as in the 2D game): device events and per-frame polls mutate
 * raw state and OR edge flags; update(dt) builds `intent` from that state and
 * is idempotent within a frame; endFrame() clears the edges. A tether button
 * pressed and released inside one frame is delivered as a press this frame
 * and a release the next, so a quick tap is never lost.
 *
 * Trigger ownership: a press made while a VR panel is up (setUIMode(true))
 * clicks the panel and never reaches the tethers, even after the panel
 * closes, until that trigger is physically released. A tether that was
 * already held when a panel opened stays held. Window blur, tab hide, XR
 * 'visible-blurred' / 'hidden' and session start/end release everything; a
 * trigger still held when input returns must be pressed again.
 *
 * Poses: three.js updates the controller Groups (children of the rig) and
 * the XR head camera at the start of each XR frame. Everything here composes
 * them with the rig's CURRENT transform, so handPose() called after the Game
 * moved the rig (e.g. by the rope view) is exact for this frame.
 */

import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { CONFIG, U, VIEW } from '../sim/config3d.js';
import { makeGripToggle, resetGripToggle, stepGripToggle, makeRopeLatch, ropeLatchRise } from './assistLatch.js'; // ASSIST PACK
import { XRInput, tetherDown, makeHandVel, trackHandVel, handVelOf } from './xrInput.js';
import { DesktopInput } from './desktopInput.js';
import { TouchInput } from './touchInput.js';
import { makeBagGesture, updateBagGesture } from './bagGesture.js';

export const HANDS = ['left', 'right'];

export const INPUT_TUNING = {
  // --- XR controls ----------------------------------------------------------
  triggerOn: 0.55, // trigger counts as pressed at this value …
  triggerOff: 0.35, // … and released below this one (hysteresis)
  buttonOn: 0.5,
  stickDeadzone: 0.16, // radial, left stick (move)
  turnDeadzone: 0.18,
  reelDeadzone: 0.22,
  rightStickAxisLockDeg: 28, // right stick within this of an axis → pure turn / pure reel
  turnRate: 2.6, // rad/s at full deflection, × settings.turnSpeed
  turnExponent: 1.6, // response curve: fine control near the centre
  gripDeadzone: 0.25, // a resting finger on the grip is not a yank
  recenterHoldS: 0.8, // hold Y this long to recenter
  restartHoldS: 1.0, // hold X this long to restart (a tap would throw away the whole descent)
  hoodReach: 0.12, // THE HOOD: the right grip pose within this of the lantern starts covering it (m)
  hoodKeep: 0.18, // ... and keeps covering it while within this (hysteresis, m)
  xTwiceS: 0.35, // TETHERS.md: X again within this cuts every tether (s)
  haulHoldS: 0.18, // Y held longer than this hauls on them (shorter: the goggles)
  hoodTapS: 0.3, // a left stick click released within this toggles the hood (longer = the brake only)
  ctrlLostPauseS: 0.5, // a run pauses once a controller has been missing (or is a tracked hand) this long
  eyeCalMin: VIEW.measureMin, // plausible eye heights (m above the real floor) for a measurement …
  eyeCalMax: VIEW.measureMax, // … outside this the reading is ignored
  // --- desktop ---------------------------------------------------------------
  mouseRadPerPx: 0.0022, // × settings.mouseSensitivity
  keyLookRate: 1.9, // rad/s arrow-key look, × settings.mouseSensitivity
  pitchLimit: 1.48,
  desktopHand: { x: 0.2, y: -0.2, z: -0.48 }, // virtual right hand in camera space (left mirrors x)
  desktopScale: 0.72, // virtual launchers are drawn a little smaller than life on a flat screen
  desktopConverge: 16, // virtual launchers point at the view centre this far ahead (m)
  // --- hands -----------------------------------------------------------------
  muzzle: { x: 0, y: 0.03, z: -0.17 }, // launcher muzzle in the hand-socket frame = rope origin
  xrFallbackHand: { x: 0.2, y: -0.4, z: -0.22 }, // head-relative stand-in while a controller is lost
  localSpaceEyeHeight: VIEW.standEye, // eye height above the feet assumed when only a 'local' reference space is granted
  // --- haptics ---------------------------------------------------------------
  hapticMaxMs: 2000,
};

const DEG = Math.PI / 180;

function makeRay() {
  return { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };
}

function makePose() {
  return { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
}

function makeHandIntent() {
  return { aim: null, pressed: false, held: false, released: false, yank: 0 };
}

/** A fresh intent object (CONTRACT §2) plus a few documented extras. */
export function makeIntent() {
  return {
    move: { x: 0, z: 0 },
    reel: 0,
    jumpPressed: false,
    brake: false,
    turnRate: 0,
    hands: { left: makeHandIntent(), right: makeHandIntent() },
    pausePressed: false,
    restartPressed: false,
    confirmPressed: false,
    backPressed: false,
    holsterPressed: false, // stow / draw both rope guns (sim/holster3d.js): desktop H, VR right stick click
    mapPressed: false, // open / close the wrist computer's map (desktop M; in a headset raise the right wrist)
    jetPressed: false, // light the jetpack (sim/jetpack3d.js): desktop J; both triggers together do it too (game.js reads the two presses)
    nvPressed: false, // the night vision goggles (sim/nightVision3d.js): desktop N, VR Y tap (a hold still recenters), touch GOGGLES
    ui: { ray: null, click: false },
    // The bag (WP-BAG): slot 0..3 = quick-use that item (desktop 1-4, VR radial release), use = apply the selected one
    // (G), cycle = wheel steps since last frame, cancel = stop applying (X; VR: X tap or grip at the bag), vr = the
    // hip-bag gesture state (bagGesture.js; null on the desktop).
    // gadget / gadgetCycle (SOLDIER_WEAPONS.md): select the thrown / fired item G uses (desktop 5 6 7 = knocker / grenade / revolver,
    // T cycles; touch: the bag's KNOCK / GRENADE / REVOLVER buttons; VR: X tapped with the bag ring open cycles, weaponGlue.js)
    bag: { slot: -1, use: false, cycle: 0, cancel: false, vr: null, gadget: -1, gadgetCycle: 0 },
    // THE KNOCKER (sim/knocker3d.js): desktop G: pressed / released edges and held (the charge); touch KNOCK: tap = pressed +
    // released. VR throws it with the hand (intent.bag.vr: the bag gesture's draw / throw edges, handVelocity()).
    knocker: { pressed: false, held: false, released: false },
    // TETHERS.md (sim/tethers3d.js, tetherGlue.js): the button's edges and held (desktop Z / middle button, touch TETHER, VR X), reel = haul on them
    // (Tab / U, touch REEL, VR Y held while one is out), cut = off with all of them (desktop X, touch CUT, VR X twice)
    tether: { pressed: false, held: false, released: false, reel: false, cut: false },
    // THE HOOD (sim/lanternHood.js, plans/LANTERN_HOOD.md): hood = the cover input held (VR: right grip with the right hand at the
    // lantern; desktop V; touch HOOD), hoodToggle = a toggle edge (VR: a quick left stick click).
    hood: false,
    hoodToggle: false,
    // Grip climbing (WP-CLIMB): VR grip per hand + the palm points; desktop F + the view axes (see makeClimbIntent).
    climb: makeClimbIntent(),
    // extras (not in the contract; harmless to ignore)
    anyPressed: false,
    source: 'desktop',
  };
}

/** Grip climbing intent (WP-CLIMB, sim/climb3d.js): grab = grip squeezed (VR, hand points in world space) / F held (desktop). */
function makeClimbIntent() {
  const hand = () => ({ ok: false, x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 }); // x,y,z: palm in world; rx,ry,rz: relative to the body (the Game fills them)
  return { vr: false, grab: { left: false, right: false }, fwd: 0, side: 0, rx: 1, rz: 0, fx: 0, fz: -1, hands: { left: hand(), right: hand() } };
}

function makeTrigger() {
  return {
    phys: false, // physical button state as last seen
    game: false, // gameplay "held" (what the tether sees)
    blocked: false, // physically held, but the press belongs to the UI / predates a release-all
    reblock: false, // XR: on the next poll, a still-held trigger becomes blocked
    pressEdge: false,
    releaseEdge: false,
    pendingRelease: false, // released in the same frame it was pressed → deliver next frame
  };
}

function makeButton() {
  return { prev: false, down: false, blocked: false };
}

/** Polls a button; returns true on a press edge. Blocked buttons need a physical release first. */
function pollButton(b, raw) {
  if (b.blocked) {
    if (!raw) b.blocked = false;
    b.prev = raw;
    b.down = false;
    return false;
  }
  const edge = raw && !b.prev;
  b.prev = raw;
  b.down = raw;
  return edge;
}

/** Deadzone + rescale + response curve for one axis. */
function shapeAxis(v, dz, exp) {
  const a = Math.abs(v);
  if (a <= dz) return 0;
  const t = Math.min(1, (a - dz) / (1 - dz));
  return Math.sign(v) * (exp === 1 ? t : Math.pow(t, exp));
}

/** Heading (rotation about +Y) of a rotation matrix, YXZ convention (robust looking straight up/down). */
export function yawOfMatrix(te) {
  if (Math.abs(te[9]) < 0.9999) return Math.atan2(te[8], te[10]);
  return Math.atan2(-te[2], te[0]);
}

function rayFromMatrix(te, out) {
  out.ox = te[12];
  out.oy = te[13];
  out.oz = te[14];
  let dx = -te[8];
  let dy = -te[9];
  let dz = -te[10];
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l;
  dy /= l;
  dz /= l;
  out.dx = dx;
  out.dy = dy;
  out.dz = dz;
  return out;
}

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

/** Copies the per-frame debug override (Game debug.setInput) onto the intent. */
function applyOverride(I, o) {
  if (!o || typeof o !== 'object') return;
  if (o.move) {
    if (typeof o.move.x === 'number') I.move.x = o.move.x;
    if (typeof o.move.z === 'number') I.move.z = o.move.z;
  }
  if (typeof o.reel === 'number') I.reel = o.reel;
  if (typeof o.turnRate === 'number') I.turnRate = o.turnRate;
  for (const k of ['hood', 'hoodToggle', 'jumpPressed', 'brake', 'pausePressed', 'restartPressed', 'confirmPressed', 'backPressed', 'nvPressed', 'holsterPressed', 'jetPressed', 'mapPressed', 'anyPressed']) {
    if (k in o) I[k] = !!o[k];
  }
  if (o.hands) {
    for (const h of HANDS) {
      const src = o.hands[h];
      if (!src) continue;
      const dst = I.hands[h];
      for (const k of ['pressed', 'held', 'released']) if (k in src) dst[k] = !!src[k];
      if (typeof src.yank === 'number') dst.yank = src.yank;
      if ('aim' in src) dst.aim = src.aim;
    }
  }
  if (o.tether) for (const k of ['pressed', 'held', 'released', 'reel', 'cut']) if (k in o.tether) I.tether[k] = !!o.tether[k];
  if (o.knocker) {
    // THE KNOCKER's key (desktop G) for bots / tests / captures: pressed, held, released
    for (const k of ['pressed', 'held', 'released']) if (k in o.knocker) I.knocker[k] = !!o.knocker[k];
  }
  if (o.ui) {
    if ('ray' in o.ui) I.ui.ray = o.ui.ray;
    if ('click' in o.ui) I.ui.click = !!o.ui.click;
  }
}

// =============================================================================
// InputManager
// =============================================================================
export class InputManager {
  /**
   * @param {object} opts
   * @param {THREE.WebGLRenderer} opts.renderer  (a Renderer3D is accepted too)
   * @param {THREE.PerspectiveCamera} opts.camera  child of the rig
   * @param {THREE.Object3D} opts.rig     the Group the Game moves; controllers are parented here
   * @param {HTMLCanvasElement} [opts.canvas]  defaults to renderer.domElement
   * @param {object} opts.settings  live settings object (read every frame)
   * @param {EventBus} [opts.bus]
   * @param {object} [opts.tuning]  overrides for INPUT_TUNING
   * @param {object} [opts.env]     { window, document } overrides for tests
   */
  constructor(opts = {}) {
    let renderer = opts.renderer || null;
    this.renderer3d = null;
    if (renderer && !renderer.xr && renderer.renderer && renderer.renderer.xr) {
      this.renderer3d = renderer;
      renderer = renderer.renderer;
    }
    const r3 = this.renderer3d;
    this.renderer = renderer;
    this.camera = opts.camera || (r3 && r3.camera) || null;
    this.rig = opts.rig || (r3 && r3.rig) || (this.camera && this.camera.parent) || null;
    this.canvas = opts.canvas || (renderer && renderer.domElement) || null;
    this.settings = opts.settings || {};
    this.bus = opts.bus || null;
    /** Optional Game3D (read-only: its `state` gates desktop capture and the X restart). */
    this.game = opts.game || null;
    this.tuning = Object.assign({}, INPUT_TUNING, opts.tuning || {});

    this.mode = 'desktop';
    this.uiMode = false;
    this.uiHand = this._dominant();
    /** Rig-local head position captured by the last recenter (XR). */
    this.recenterOffset = { x: 0, y: 0, z: 0 };
    /** XR: the eye height above the real floor read at the last recenter (NaN until then; info only: the rig is 1:1). */
    this.xrEyeHeight = NaN;
    /** XR: true while a controller is missing or replaced by a tracked hand (the run auto-pauses). */
    this.controllersLost = false;
    this.lastError = null;

    this.intent = makeIntent();
    this._edges = { jump: false, pause: false, restart: false, confirm: false, back: false, any: false, click: false, nv: false, holster: false, jet: false, map: false, hoodToggle: false };
    /** THE HOOD: the cover input is held this frame (VR right grip at the lantern / desktop V / touch HOOD); see _updateHoodXR. */
    this.hood = false;
    this._hoodXR = false; // VR: the right grip is covering the lantern (hysteresis + latched until the grip opens)
    this._hoodGrip = false; // VR: the right grip squeezed (hysteresis)
    this._l3T = 0; // VR: how long the left stick has been clicked (a short click toggles the hood, a hold is the brake)
    this._hv = new Vector3();
    this._bagEdges = { slot: -1, use: false, cycle: 0, cancel: false, gadget: -1, gcycle: 0 };
    this._knock = { down: false, up: false, held: false };
    this._teth = { down: false, up: false, held: false, cut: false, reel: false, tap: 0 };
    this.tethersOut = 0; // how many tethers hang (tetherGlue.js): VR's Y held hauls on them instead of recentering
    this._handVel = [makeHandVel(), makeHandVel()]; // VR: each hand's world velocity (the knocker's throw)
    this._gripOn = [false, false]; // climb grab per hand (grip squeeze with hysteresis)
    // ASSIST PACK (input/assistLatch.js): gripMode 'toggle' (VR per hand; [2] = the desktop / touch cling) and ropeLatch per hand
    this._gripTog = [makeGripToggle(), makeGripToggle(), makeGripToggle()];
    this._ropeLatch = { left: makeRopeLatch(), right: makeRopeLatch() };
    this._gripRelEv = { left: { hand: 'left' }, right: { hand: 'right' } };
    this._bagGesture = makeBagGesture();
    this._bagHands = [
      { ok: false, x: 0, y: 0, z: 0, grip: 0 },
      { ok: false, x: 0, y: 0, z: 0, grip: 0 },
    ];
    this._bagState = { live: false, applying: false, hx: 0, hy: 0, hz: 0, yaw: 0, hands: this._bagHands, counts: null };
    this._noCounts = new Int8Array(5);
    this._bagDt = 0;
    this._ht = { left: makeTrigger(), right: makeTrigger() };
    this._btn = { a: makeButton(), b: makeButton(), x: makeButton(), y: makeButton(), l3: makeButton(), r3: makeButton() };
    this._aim = { left: makeRay(), right: makeRay() };
    this._uiRay = makeRay();
    this._pose = { left: makePose(), right: makePose() };
    this._head = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, yaw: 0 };
    this._rigPos = { x: 0, y: 0, z: 0 };
    this._override = null;
    this._yHold = 0;
    this._recenterLatched = false;
    this._recenterPending = false;
    this._xHold = 0;
    this._xLatched = false;
    this._pivotYaw = NaN; // rig yaw at the last xrRigPosition (turns pivot about the head)
    this._ctrlLostT = 0;
    this._haptic = { left: { until: 0, i: 0 }, right: { until: 0, i: 0 } };
    this._look = { x: 0, y: 0 };
    this._savedCam = null;
    // Game state seen on the bus: X restarts only while paused / dead (never mid-run).
    this._gameState = null;
    this._playerDead = false;
    this._unsub = [];
    if (this.bus && typeof this.bus.on === 'function') {
      const on = (type, fn) => {
        const off = this.bus.on(type, fn);
        if (typeof off === 'function') this._unsub.push(off);
      };
      on('game:state', (p) => {
        this._gameState = p && typeof p.state === 'string' ? p.state : null;
      });
      on('player:death', () => {
        this._playerDead = true;
      });
      // ASSIST PACK: a latched rope whose line ended on its own (a miss, a break, a cut, a cancel) unlatches: the next tap fires
      const drop = (p) => this._ropeLatchDrop(p && p.hand);
      on('grapple:miss', drop);
      on('grapple:break', drop);
      on('rope:cancel', (p) => {
        if (p && p.reason !== 'input') drop(p);
      });
      on('grapple:release', (p) => {
        if (p && p.reason !== 'input') drop(p);
      });
      for (const t of ['game:start', 'game:restart', 'game:respawn', 'game:menu']) {
        on(t, () => {
          this._playerDead = false;
        });
      }
    }

    // Scratch (no per-frame allocation).
    this._m1 = new Matrix4();
    this._m2 = new Matrix4();
    this._m3 = new Matrix4();
    this._q = new Quaternion();
    this._v = new Vector3();
    this._v2 = new Vector3();
    this._s = new Vector3();
    this._muzzle = new Vector3(this.tuning.muzzle.x, this.tuning.muzzle.y, this.tuning.muzzle.z);

    // Hand sockets: XR → under the hand's grip Group, aligned with its target ray;
    // desktop → virtual hands near the bottom corners of the view. Hand visuals
    // (HandsView) hang their launcher meshes here.
    this.sockets = { left: new Group(), right: new Group() };
    this.sockets.left.name = 'AT3D-hand-left';
    this.sockets.right.name = 'AT3D-hand-right';
    this._deskQuat = { left: new Quaternion(), right: new Quaternion() };
    this._computeDesktopHands();

    this.xrIn = new XRInput(renderer, this.rig, this.tuning);
    this.xrIn.onStart = () => this._onSessionStart();
    this.xrIn.onEnd = () => this._onSessionEnd();
    this.xrIn.onVisibility = (state) => this._onXRVisibility(state);
    this.xrIn.onReset = () => {
      // The system re-aligned the reference space (Quest: hold the Meta button).
      this._recenterPending = true;
    };

    this.desktop = new DesktopInput(this, this.canvas, opts.env);
    // WP-TOUCH: the phone / tablet layer (inert unless the device or the setting asks for it; never alive in XR)
    this.touch = new TouchInput(this, this.canvas, opts.env);
    this._tlook = { yaw: 0, pitch: 0 };
    this.touch.refresh();
    this._placeDesktopSockets();
  }

  // ---------------------------------------------------------------------------
  // Public state
  // ---------------------------------------------------------------------------

  /** True while an immersive XR session is presenting. */
  get xrActive() {
    return this.xrIn.presenting;
  }

  /** Current rig yaw (rad). */
  get yaw() {
    return this.rig ? this.rig.rotation.y : this.camera ? this.camera.rotation.y : 0;
  }

  /** Desktop: true while the pointer is locked to the view. */
  get pointerLocked() {
    return this.desktop.locked;
  }

  // ---------------------------------------------------------------------------
  // Per-frame API
  // ---------------------------------------------------------------------------

  /**
   * Rebuilds `intent` for this frame and returns it (the same object every
   * frame — read it, don't keep it). Idempotent until endFrame().
   * @param {number} dt seconds
   */
  update(dt) {
    const step = isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const xr = this.xrActive;
    if ((xr ? 'xr' : 'desktop') !== this.mode) this._setMode(xr ? 'xr' : 'desktop');
    this._bagDt = step;
    const I = this.intent;
    I.source = this.mode;
    if (xr) this._updateXR(step);
    else this._updateDesktop(step);

    for (const h of HANDS) {
      const ht = this._ht[h];
      const hi = I.hands[h];
      hi.pressed = ht.pressEdge;
      hi.released = ht.releaseEdge;
      hi.held = ht.game;
    }
    const E = this._edges;
    I.jumpPressed = E.jump && !this.uiMode;
    I.pausePressed = E.pause;
    I.restartPressed = E.restart;
    I.nvPressed = E.nv;
    I.holsterPressed = E.holster;
    I.jetPressed = E.jet && !this.uiMode;
    I.mapPressed = E.map && !this.uiMode;
    I.confirmPressed = E.confirm;
    I.backPressed = E.back;
    I.anyPressed = E.any;
    I.ui.click = E.click;
    I.hood = this.hood && !this.uiMode;
    I.hoodToggle = E.hoodToggle && !this.uiMode;
    const BE = this._bagEdges;
    const IB = I.bag;
    IB.slot = BE.slot;
    IB.use = BE.use;
    IB.cycle = BE.cycle;
    IB.cancel = BE.cancel;
    IB.gadget = BE.gadget;
    IB.gadgetCycle = BE.gcycle;
    IB.vr = xr ? this._bagGesture : null;
    const KN = this._knock;
    const IK = I.knocker;
    IK.pressed = KN.down && !this.uiMode;
    IK.released = KN.up;
    IK.held = KN.held && !this.uiMode && !xr;
    const TE = this._teth;
    const IT = I.tether;
    IT.pressed = TE.down && !this.uiMode;
    IT.released = TE.up;
    IT.held = TE.held && !this.uiMode;
    IT.cut = TE.cut && !this.uiMode;
    IT.reel = TE.reel && !this.uiMode;
    if (this._override) applyOverride(I, this._override);
    return I;
  }

  /** Clears this frame's edges. Call once at the very end of every frame. */
  endFrame() {
    const E = this._edges;
    E.jump = false;
    E.pause = false;
    E.restart = false;
    E.confirm = false;
    E.back = false;
    E.any = false;
    E.click = false;
    E.nv = false;
    E.holster = false;
    E.jet = false;
    E.map = false;
    E.hoodToggle = false;
    const BE = this._bagEdges;
    BE.slot = -1;
    BE.use = false;
    BE.cycle = 0;
    BE.cancel = false;
    BE.gadget = -1;
    BE.gcycle = 0;
    this._knock.down = false;
    this._knock.up = false;
    this._teth.down = false;
    this._teth.up = false;
    this._teth.cut = false;
    for (const h of HANDS) {
      const ht = this._ht[h];
      ht.pressEdge = false;
      ht.releaseEdge = false;
      if (ht.pendingRelease) {
        ht.pendingRelease = false;
        ht.game = false;
        ht.releaseEdge = true; // delivered next frame
      }
    }
  }

  /**
   * Gameplay vs VR panel. While on, trigger presses click the panel (intent.ui.click)
   * and never fire tethers. Desktop: turning it on frees the mouse for the DOM menus,
   * turning it off re-captures it (works when called from a click handler).
   */
  setUIMode(on) {
    const v = !!on;
    if (v === this.uiMode) return;
    this.uiMode = v;
    if (v) {
      this.uiHand = this._dominant();
      this._edges.jump = false;
      if (!this.xrActive) this.desktop.exitLock();
    } else if (!this.xrActive && this._inPlay()) {
      this.desktop.requestLock();
    }
  }

  /** Replaces the live settings object (if the Game swaps it instead of mutating it). */
  setSettings(settings) {
    if (settings && typeof settings === 'object') this.settings = settings;
  }

  /** Game.applySettings hook: settings are read live every frame; adopt a replaced object. */
  applySettings(settings) {
    this.setSettings(settings);
    if (this.touch) this.touch.applySettings();
  }

  /** Releases every held tether / button now (e.g. on pause). Held triggers must be pressed again. */
  releaseAll() {
    this._releaseAll('external');
  }

  /**
   * Faces a world yaw (rig) and, on desktop, a camera pitch. In XR only the rig yaw
   * changes (the head keeps its own pitch).
   */
  setLook(yaw, pitch) {
    if (typeof yaw === 'number' && isFinite(yaw)) {
      if (this.rig) this.rig.rotation.y = yaw;
      else if (this.camera) this.camera.rotation.y = yaw;
    }
    if (!this.xrActive && this.camera) {
      const p = typeof pitch === 'number' && isFinite(pitch) ? pitch : 0;
      const lim = this.tuning.pitchLimit;
      this.camera.rotation.x = U.clamp(p, -lim, lim);
      if (this.rig) {
        this.camera.rotation.y = 0;
        this.camera.rotation.z = 0;
      }
    }
  }

  /** Debug: merge `partial` (intent-shaped) over every built intent; null clears. */
  setOverride(partial) {
    this._override = partial && typeof partial === 'object' ? partial : null;
  }

  /** Desktop: pointer lock (call from a user gesture). */
  lockPointer() {
    return this.desktop.requestLock();
  }

  unlockPointer() {
    this.desktop.exitLock();
  }

  /** Resets the desktop look (pitch 0; rig yaw too when given). */
  resetLook(yaw) {
    if (this.camera) this.camera.rotation.x = 0;
    if (typeof yaw === 'number' && isFinite(yaw)) {
      if (this.rig) this.rig.rotation.y = yaw;
      else if (this.camera) this.camera.rotation.y = yaw;
    }
  }

  // ---------------------------------------------------------------------------
  // XR session
  // ---------------------------------------------------------------------------

  /** Resolves true when immersive VR can be entered here (Quest Browser over HTTPS). */
  isVRSupported() {
    return XRInput.isSupported();
  }

  /**
   * Enters immersive VR. Call directly from a click / select handler (the
   * session request happens synchronously). Resolves true on success, false
   * on failure (reason in `lastError`, also emitted as bus 'xr:error').
   */
  enterVR() {
    let p;
    try {
      p = this.xrIn.enter();
    } catch (err) {
      p = Promise.reject(err);
    }
    return p.then(
      () => true,
      (err) => {
        this.lastError = err || new Error('XR session failed');
        this._emit('xr:error', { message: String((err && err.message) || err) });
        return false;
      },
    );
  }

  /** Ends the XR session (resolves when the request was made). */
  exitVR() {
    return this.xrIn.exit().then(() => true);
  }

  /**
   * Captures the current head position (rig-local) as the body's centre, so
   * xrRigPosition() keeps the head over the body however far the player has
   * drifted in the room. Automatic at session start and after a system
   * recenter; hold Y to do it by hand. It is horizontal only: the vertical
   * mapping is the 1:1 floor mapping plus the player-height calibration
   * (settings.heightMode / heightCal / heightOffset), which a recenter never
   * touches. It does read the current eye height into `xrEyeHeight` (info).
   * Desktop: resets the look pitch.
   */
  recenter() {
    this._recenterPending = false;
    if (!this.xrActive) {
      if (this.camera) this.camera.rotation.x = 0;
      return true;
    }
    const cam = this.xrIn.headCamera();
    if (!cam) {
      this._recenterPending = true;
      return false;
    }
    const e = cam.matrix.elements;
    this.recenterOffset.x = e[12];
    this.recenterOffset.y = e[13];
    this.recenterOffset.z = e[14];
    this._pivotYaw = NaN;
    if (this.xrIn.refSpaceType === 'local-floor') {
      const h = e[13];
      if (h >= this.tuning.eyeCalMin && h <= this.tuning.eyeCalMax) this.xrEyeHeight = h;
    }
    this._emit('input:recenter', { x: e[12], y: e[13], z: e[14] });
    this.haptic('both', 0.25, 30);
    return true;
  }

  /** Fine height trim in metres (settings.heightOffset, ±VIEW.offsetMax). Applies in VR and on the desktop. */
  heightTrim() {
    const v = this.settings ? this.settings.heightOffset : 0;
    return typeof v === 'number' && isFinite(v) ? U.clamp(v, -VIEW.offsetMax, VIEW.offsetMax) : 0;
  }

  /**
   * Metres the real floor is lifted under the player in XR (local-floor): 0 when Standing (real height, 1:1),
   * the calibrated seated offset in Seated mode, plus the fine trim.
   */
  heightLift() {
    const s = this.settings || {};
    const cal = s.heightMode === 'seated' && typeof s.heightCal === 'number' && isFinite(s.heightCal) ? U.clamp(s.heightCal, VIEW.calMin, VIEW.calMax) : 0;
    return cal + this.heightTrim();
  }

  /** XR (local-floor): the headset's live eye height above the real floor; NaN otherwise or when implausible. */
  measureEyeHeight() {
    if (!this.xrActive || this.xrIn.refSpaceType !== 'local-floor') return NaN;
    const cam = this.xrIn.headCamera();
    if (!cam) return NaN;
    const h = cam.matrix.elements[13];
    return h >= this.tuning.eyeCalMin && h <= this.tuning.eyeCalMax ? h : NaN;
  }

  /**
   * XR: where the Game should put the rig so the recentred head point sits
   * over the body, 1:1 in height. local-floor: the real floor is the ground
   * under the body (the sphere rests on it at body.y − radius), so
   * rig = player − (0, radius, 0) + (0, heightLift, 0) − R(rigYaw)·(recenterOffset.x, 0, recenterOffset.z)
   * and a standing user's real eye height IS the in-game eye height. A 'local'
   * space has no floor: the head at the recenter is taken to be at
   * VIEW.standEye above the ground. Before any recenter the offset is 0.
   * A rig yaw change since the last call (smooth turn) pivots about the HEAD,
   * not the body: the offset is rotated so the head keeps its world position.
   */
  xrRigPosition(px, py, pz, out) {
    const o = out || this._rigPos;
    const yaw = this.rig ? this.rig.rotation.y : 0;
    if (this._pivotYaw === this._pivotYaw && yaw !== this._pivotYaw) this._turnAboutHead(yaw - this._pivotYaw);
    this._pivotYaw = yaw;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const hx = this.recenterOffset.x;
    const hz = this.recenterOffset.z;
    o.x = px - (hx * c + hz * s);
    o.z = pz - (-hx * s + hz * c);
    const ground = py - CONFIG.player.radius;
    if (this.xrIn.refSpaceType === 'local') o.y = ground + this.tuning.localSpaceEyeHeight - this.recenterOffset.y + this.heightTrim();
    else o.y = ground + this.heightLift();
    return o;
  }

  /**
   * Keeps the head's world position through a rig rotation by `d` (rad):
   * world head = body + R(yaw)·(h − o), so o' = h − R(−d)·(h − o).
   */
  _turnAboutHead(d) {
    const cam = this.xrIn.headCamera();
    if (!cam || !isFinite(d)) return;
    const e = cam.matrix.elements;
    const o = this.recenterOffset;
    const dx = e[12] - o.x;
    const dz = e[14] - o.z;
    const c = Math.cos(d);
    const s = Math.sin(d);
    o.x = e[12] - (dx * c - dz * s);
    o.z = e[14] - (dx * s + dz * c);
  }

  // ---------------------------------------------------------------------------
  // Haptics
  // ---------------------------------------------------------------------------

  /**
   * Controller pulse. hand: 'left' | 'right' | 'both'. Ignored on desktop or when
   * settings.haptics is false. A weaker pulse never cuts a stronger one short.
   * @returns {boolean} true when a pulse was sent
   */
  haptic(hand, intensity, ms) {
    const s = this.settings;
    if (s && s.haptics === false) return false;
    if (hand === 'both' || hand == null) {
      const a = this.haptic('left', intensity, ms);
      const b = this.haptic('right', intensity, ms);
      return a || b;
    }
    if (!this.xrActive || (hand !== 'left' && hand !== 'right')) return false;
    const gp = this.xrIn.gamepadFor(hand);
    if (!gp) return false;
    const hs = s && typeof s.hapticStrength === 'number' && isFinite(s.hapticStrength) ? s.hapticStrength : 1; // WP-UX slider
    const i = U.clamp((Number(intensity) || 0) * hs, 0, 1);
    const d = U.clamp(Math.round(Number(ms) || 0), 1, this.tuning.hapticMaxMs);
    if (i <= 0) return false;
    const t = nowMs();
    const st = this._haptic[hand];
    if (t < st.until && i <= st.i) return false;
    try {
      const act = gp.hapticActuators && gp.hapticActuators.length ? gp.hapticActuators[0] : null;
      if (act && typeof act.pulse === 'function') {
        const p = act.pulse(i, d);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else if (gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function') {
        const p = gp.vibrationActuator.playEffect('dual-rumble', { duration: d, strongMagnitude: i, weakMagnitude: i });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else {
        return false;
      }
    } catch {
      return false;
    }
    st.until = t + d;
    st.i = i;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Poses
  // ---------------------------------------------------------------------------

  /**
   * World pose of a hand's launcher muzzle — the rope origin — and its
   * orientation (barrel = local −Z). XR: the controller grip aligned with the
   * target ray; desktop: virtual hands near the bottom corners of the view.
   * Returns a shared object per hand unless `out` is given.
   */
  handPose(hand, out) {
    const o = out || this._pose[hand] || this._pose.right;
    const sock = this.sockets[hand] || this.sockets.right;
    const xr = this.xrActive;
    if (xr) this._bindSockets();
    const usable = sock.parent && (xr ? sock.visible && this._handTracked(hand) : !!this.camera);
    if (usable) {
      sock.updateWorldMatrix(true, false);
      this._m1.copy(sock.matrixWorld);
    } else {
      // Head-relative stand-in so a rope still has an origin.
      this._headMatrix(this._m2);
      const f = this.tuning.xrFallbackHand;
      this._m1.makeTranslation(hand === 'left' ? -f.x : f.x, f.y, f.z).premultiply(this._m2);
    }
    this._v.copy(this._muzzle).applyMatrix4(this._m1);
    this._m1.decompose(this._v2, this._q, this._s);
    o.x = this._v.x;
    o.y = this._v.y;
    o.z = this._v.z;
    o.qx = this._q.x;
    o.qy = this._q.y;
    o.qz = this._q.z;
    o.qw = this._q.w;
    return o;
  }

  /** The Object3D a hand's visuals hang from (see handPose). */
  handSocket(hand) {
    return this.sockets[hand] || null;
  }

  /** Grip squeeze 0..1 of a hand (XR; 0 on the desktop). */
  gripValue(hand) {
    const st = this.xrActive ? this.xrIn.hands[hand] : null;
    return st ? st.grip : 0;
  }

  /** True when the hand's controller (or tracked hand) currently has a pose. */
  handTracked(hand) {
    return this.xrActive ? this._handTracked(hand) : true;
  }

  /**
   * Current-frame world aim ray of a hand into `out` ({ox,oy,oz,dx,dy,dz}).
   * Desktop: the view centre for both hands. Returns null when untracked.
   */
  aimRay(hand, out) {
    const o = out || makeRay();
    if (this.xrActive) return this._xrAim(hand, o) ? o : null;
    if (!this.camera) return null;
    this.camera.updateWorldMatrix(true, false);
    return rayFromMatrix(this.camera.matrixWorld.elements, o);
  }

  /**
   * Current-frame head pose in world space (XR: this frame's viewer pose;
   * desktop: the camera). Returns a shared object {x,y,z,qx,qy,qz,qw,yaw}.
   */
  headPose() {
    this._headMatrix(this._m3);
    const h = this._head;
    this._m3.decompose(this._v, this._q, this._s);
    h.x = this._v.x;
    h.y = this._v.y;
    h.z = this._v.z;
    h.qx = this._q.x;
    h.qy = this._q.y;
    h.qz = this._q.z;
    h.qw = this._q.w;
    h.yaw = yawOfMatrix(this._m3.elements);
    return h;
  }

  /** Writes the head's world matrix into `out` (Matrix4). */
  headMatrix(out) {
    return this._headMatrix(out || new Matrix4());
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  dispose() {
    for (const off of this._unsub) off();
    this._unsub.length = 0;
    this.desktop.detach();
    if (this.touch) this.touch.detach();
    this.xrIn.dispose();
    for (const h of HANDS) {
      const s = this.sockets[h];
      if (s.parent) s.parent.remove(s);
    }
  }

  // ===========================================================================
  // Internals
  // ===========================================================================

  /** Game state: the Game's own field when we have it, else the last bus 'game:state'. */
  _liveState() {
    const g = this.game;
    if (g && typeof g.state === 'string') return g.state;
    return this._gameState;
  }

  /** Desktop mouse capture / mouse tethers only while a run is live (or the state is unknown). */
  _inPlay() {
    const s = this._liveState();
    return s == null || s === 'playing' || s === 'dead';
  }

  /** X restarts while paused / dead / on the victory panel — never during a live run. */
  _restartAllowed() {
    const gs = this._liveState();
    if (gs) return gs === 'paused' || gs === 'dead' || gs === 'victory';
    return this.uiMode || this._playerDead;
  }

  _dominant() {
    return this.settings && this.settings.dominantHand === 'left' ? 'left' : 'right';
  }

  _emit(type, payload) {
    if (this.bus && typeof this.bus.emit === 'function') this.bus.emit(type, payload || {});
  }

  _edge(name) {
    if (name in this._edges) this._edges[name] = true;
  }

  /** Bag key edges from the desktop: 'slot' (value 0..3), 'use', 'cancel', 'cycle' (value +-1, accumulates). */
  _bagEdge(name, value) {
    const B = this._bagEdges;
    if (name === 'slot') B.slot = value | 0;
    else if (name === 'use') B.use = true;
    else if (name === 'cancel') B.cancel = true;
    else if (name === 'cycle') B.cycle += value < 0 ? -1 : 1;
    else if (name === 'gadget') B.gadget = value | 0; // SOLDIER_WEAPONS.md: the item G uses (4 knocker, 5 grenade, 6 revolver)
    else if (name === 'gcycle') B.gcycle += value < 0 ? -1 : 1;
  }

  /** The knocker key (desktop G down / up, touch KNOCK tap): edges for this frame + the held state. */
  _knockEdge(down) {
    const K = this._knock;
    if (down) {
      if (!K.held) K.down = true;
      K.held = true;
    } else if (K.held) {
      K.held = false;
      K.up = true;
    }
  }

  /** TETHERS.md: the tether button (desktop Z / middle, touch TETHER, VR X). */
  _tetherEdge(down) {
    const K = this._teth;
    if (down) {
      if (!K.held) K.down = true;
      K.held = true;
    } else if (K.held) {
      K.held = false;
      K.up = true;
    }
  }

  /** VR: a hand's world velocity (m/s) over the last ~70 ms into `out` {x,y,z} (the knocker's release velocity). */
  handVelocity(hand, out) {
    const o = out || { x: 0, y: 0, z: 0 };
    return handVelOf(this._handVel[hand === 'left' ? 0 : 1], o);
  }

  /**
   * Physical tether-button transition for a hand (desktop events call this
   * directly; XR calls it from the per-frame poll with the current state).
   */
  _handPhysical(hand, down, source) {
    const ht = this._ht[hand];
    if (!ht) return;
    let d = !!down;
    if (this._ropeLatchOn(source)) {
      // ASSIST PACK rope latch: only a fresh press counts; it flips the tether (fire-and-stay / let go). A press over a panel clicks.
      if (!ropeLatchRise(this._ropeLatch[hand], d)) return;
      if (this.uiMode) {
        this._edges.any = true;
        if (source !== 'desktop') {
          this.uiHand = hand;
          this._edges.click = true;
        }
        return;
      }
      ht.reblock = false;
      ht.blocked = false;
      d = !ht.phys;
    }
    if (ht.reblock) {
      ht.reblock = false;
      if (d) {
        ht.phys = true;
        ht.blocked = true;
        return;
      }
    }
    if (d === ht.phys) return;
    ht.phys = d;
    if (d) {
      this._edges.any = true;
      if (this.uiMode) {
        ht.blocked = true;
        if (source !== 'desktop') {
          this.uiHand = hand;
          this._edges.click = true;
        }
        return;
      }
      ht.game = true;
      ht.pressEdge = true;
      ht.pendingRelease = false;
    } else {
      if (ht.blocked) {
        ht.blocked = false;
        return;
      }
      if (!ht.game) return;
      if (ht.pressEdge) ht.pendingRelease = true;
      else {
        ht.game = false;
        ht.releaseEdge = true;
      }
    }
  }

  /** ASSIST PACK: the rope latch applies to this source (settings.ropeLatch; VR triggers and the mouse / keys, not the touch layer). */
  _ropeLatchOn(source) {
    if (!this.settings || this.settings.ropeLatch !== true || source === 'touch') return false;
    return !(source === 'desktop' && this.touch && this.touch.active); // (touch keeps its own touchRopeMode latch)
  }

  /** ASSIST PACK: a latched tether whose line ended by itself lets go of its latch. */
  _ropeLatchDrop(hand) {
    const ht = hand ? this._ht[hand] : null;
    if (!ht || !this._ropeLatchOn(this.mode === 'xr' ? 'xr' : 'desktop') || !ht.game) return;
    ht.game = false;
    ht.phys = false;
    ht.pressEdge = false;
    ht.pendingRelease = false;
    ht.releaseEdge = true;
  }

  /** ASSIST PACK: climb3d holds on with this hand (last frame). */
  _climbHolding(hand) {
    const g = this.game;
    const cl = g && g.physics ? g.physics.climb : null;
    return !!(cl && cl.hands && cl.hands[hand] && cl.hands[hand].gripping);
  }

  /** ASSIST PACK: settings.gripMode 'toggle'. */
  get gripToggle() {
    return !!this.settings && this.settings.gripMode === 'toggle';
  }

  /** Releases every held input (blur, tab hidden, XR blur, mode switch). */
  _releaseAll(reason) {
    const xr = this.mode === 'xr';
    for (const h of HANDS) {
      const ht = this._ht[h];
      if (ht.game) {
        ht.game = false;
        ht.releaseEdge = true;
      }
      ht.pressEdge = false;
      ht.pendingRelease = false;
      ht.phys = false;
      ht.blocked = false;
      ht.reblock = xr;
    }
    for (const k of Object.keys(this._btn)) {
      const b = this._btn[k];
      b.blocked = true; // a button still held on return must be released first
      b.down = false;
    }
    this._tetherEdge(false);
    this._teth.reel = false;
    this._edges.jump = false;
    this._yHold = 0;
    this._recenterLatched = false;
    this._xHold = 0;
    this._xLatched = false;
    this._ctrlLostT = 0;
    this.desktop.clear();
    if (this.touch) this.touch.clear();
    this._emit('input:release', { reason: reason || 'release' });
  }

  _desktopLockChanged(locked, pause) {
    if (!locked && pause && !this.uiMode && !this.xrActive) this._edges.pause = true;
  }

  _setMode(mode) {
    const prev = this.mode;
    this.mode = mode;
    if (this.touch) this.touch.refresh(); // the touch layer is off while a session is presenting
    const cam = this.camera;
    if (mode === 'xr') {
      if (cam) {
        this._savedCam = this._savedCam || { p: new Vector3(), q: new Quaternion() };
        this._savedCam.p.copy(cam.position);
        this._savedCam.q.copy(cam.quaternion);
      }
      this.desktop.exitLock();
    } else if (prev === 'xr') {
      if (cam && this._savedCam) {
        // three.js leaves the last head pose in the camera; restore the desktop view.
        cam.position.copy(this._savedCam.p);
        cam.quaternion.copy(this._savedCam.q);
        cam.updateMatrixWorld(true);
      }
      this.recenterOffset.x = 0;
      this.recenterOffset.y = 0;
      this.recenterOffset.z = 0;
      this.xrEyeHeight = NaN;
      this.controllersLost = false;
    }
    this._pivotYaw = NaN;
    this._releaseAll(`mode:${mode}`);
    this._placeDesktopSockets();
    this._emit('input:mode', { mode });
  }

  _onSessionStart() {
    if (this.mode !== 'xr') this._setMode('xr');
    this._recenterPending = true;
    this._emit('xr:start', { refSpace: this.xrIn.refSpaceType });
  }

  _onSessionEnd() {
    if (this.mode !== 'desktop') this._setMode('desktop');
    this._emit('xr:end', {});
  }

  _onXRVisibility(state) {
    if (state !== 'visible') this._releaseAll(`xr-${state}`);
    this._emit('xr:visibility', { state });
  }

  // ---- rig / head -----------------------------------------------------------

  /** Up-to-date rig world matrix (the Game may have moved the rig since the last render). */
  _rigWorld() {
    if (!this.rig) return null;
    this.rig.updateWorldMatrix(true, false);
    return this.rig.matrixWorld;
  }

  _headMatrix(out) {
    const cam = this.xrIn.headCamera();
    if (cam) {
      const rw = this._rigWorld();
      if (rw) out.multiplyMatrices(rw, cam.matrix);
      else out.copy(cam.matrix);
      return out;
    }
    if (this.camera) {
      this.camera.updateWorldMatrix(true, false);
      return out.copy(this.camera.matrixWorld);
    }
    return out.identity();
  }

  // ---- sockets ----------------------------------------------------------------

  _computeDesktopHands() {
    const T = this.tuning;
    const target = new Vector3(0, 0, -T.desktopConverge);
    const up = new Vector3(0, 1, 0);
    const m = new Matrix4();
    for (const h of HANDS) {
      const eye = new Vector3(h === 'left' ? -T.desktopHand.x : T.desktopHand.x, T.desktopHand.y, T.desktopHand.z);
      m.lookAt(eye, target, up);
      this._deskQuat[h].setFromRotationMatrix(m);
    }
  }

  _placeDesktopSockets() {
    if (this.mode === 'xr') {
      this._bindSockets();
      return;
    }
    const T = this.tuning;
    for (const h of HANDS) {
      const s = this.sockets[h];
      if (this.camera) {
        if (s.parent !== this.camera) this.camera.add(s);
        s.position.set(h === 'left' ? -T.desktopHand.x : T.desktopHand.x, T.desktopHand.y, T.desktopHand.z);
        s.quaternion.copy(this._deskQuat[h]);
        s.scale.setScalar(T.desktopScale);
        s.visible = true;
      } else if (s.parent) {
        s.parent.remove(s);
      }
    }
  }

  _handTracked(hand) {
    const st = this.xrIn.hands[hand];
    return st.connected && (st.gripTracked || st.rayTracked);
  }

  /** XR: hang each socket under its hand's grip, aligned so −Z follows the target ray. */
  _bindSockets() {
    for (const h of HANDS) {
      const sock = this.sockets[h];
      const slot = this.xrIn.slot(h);
      const st = this.xrIn.hands[h];
      if (!slot) {
        sock.visible = false;
        continue;
      }
      const useGrip = !!slot.grip && (st.gripTracked || !st.rayTracked);
      const parent = useGrip ? slot.grip : slot.ray;
      if (sock.parent !== parent) parent.add(sock);
      sock.position.set(0, 0, 0);
      sock.scale.setScalar(1);
      if (useGrip && st.rayTracked) {
        this._m1.copy(slot.grip.matrix).invert().multiply(slot.ray.matrix);
        sock.quaternion.setFromRotationMatrix(this._m1);
      } else if (!useGrip) {
        sock.quaternion.identity();
      }
      sock.visible = st.gripTracked || st.rayTracked;
    }
  }

  _xrAim(hand, out) {
    const slot = this.xrIn.slot(hand);
    const st = this.xrIn.hands[hand];
    if (!slot || !st.rayTracked) return false;
    const rw = this._rigWorld();
    if (rw) this._m1.multiplyMatrices(rw, slot.ray.matrix);
    else this._m1.copy(slot.ray.matrix);
    rayFromMatrix(this._m1.elements, out);
    return true;
  }

  // ---- XR frame ---------------------------------------------------------------

  _updateXR(dt) {
    const X = this.xrIn;
    const T = this.tuning;
    const I = this.intent;
    const s = this.settings || {};
    X.poll();
    this._bindSockets();
    if (this._recenterPending) this.recenter();
    const L = X.hands.left;
    const R = X.hands.right;
    // While the session is blurred (system menu) the controls are frozen and unreadable:
    // leave every button state alone so held buttons stay blocked until really released.
    const readable = X.visibility === 'visible';

    // 1. tether buttons (trigger, or pinch on tracked hands)
    if (readable) for (const h of HANDS) this._handPhysical(h, tetherDown(X.hands[h]), 'xr');

    // 2. face buttons
    const B = this._btn;
    if (readable) {
      if (pollButton(B.a, R.primary)) {
        this._edges.any = true;
        this._edges.confirm = true;
        if (!this.uiMode) this._edges.jump = true;
      }
      if (pollButton(B.b, R.secondary)) {
        this._edges.any = true;
        this._edges.pause = true;
        if (this.uiMode) this._edges.back = true;
      }
      if (pollButton(B.x, L.primary)) {
        this._edges.any = true;
        if (!this.uiMode && this._liveState() === 'playing') {
          // TETHERS.md: X shoots a tether; X twice within xTwiceS cuts them all
          if (this._teth.tap > 0) {
            this._teth.cut = true;
            this._teth.tap = 0;
          } else {
            this._tetherEdge(true);
            this._teth.tap = T.xTwiceS;
          }
        }
        if (!this.uiMode) this._bagEdges.cancel = true; // a tap of X stops applying a bag item (hold X still restarts when paused / dead)
      }
      pollButton(B.y, L.secondary);
      pollButton(B.l3, L.stickClick);
      if (pollButton(B.r3, R.stickClick) && !this.uiMode) this._edges.holster = true; // right stick click: stow / draw both rope guns
    }
    if (this._teth.tap > 0) this._teth.tap -= dt;
    if (this._teth.held && !B.x.down) this._tetherEdge(false);
    // TETHERS.md: with a tether out, Y held hauls on it (a tap is still the goggles, and it recenters again once none is out)
    const hauls = B.y.down && this.tethersOut > 0 && !this.uiMode;
    this._teth.reel = hauls && this._yHold > T.haulHoldS;
    if (B.y.down) {
      this._yHold += dt;
      if (hauls && this._yHold > T.haulHoldS) this._recenterLatched = true;
      if (!this._recenterLatched && this._yHold >= T.recenterHoldS) {
        this._recenterLatched = true;
        this.recenter();
      }
    } else {
      // Y released: a hold recentered (above); a TAP is the night vision goggles
      if (this._yHold > 0 && !this._recenterLatched && !this.uiMode) this._edges.nv = true;
      this._yHold = 0;
      this._recenterLatched = false;
    }
    // X restarts only when HELD (it mirrors A, 'rise again', on the other hand): a tap does nothing.
    if (B.x.down && this._restartAllowed()) {
      this._xHold += dt;
      if (!this._xLatched && this._xHold >= T.restartHoldS) {
        this._xLatched = true;
        this._edges.restart = true;
        this.haptic('left', 0.5, 60);
      }
    } else {
      this._xHold = 0;
      this._xLatched = false;
    }
    I.brake = B.l3.down;
    // THE HOOD: a quick click of the left stick (released within hoodTapS) toggles it; holding it stays the brake
    if (B.l3.down) this._l3T += dt;
    else {
      if (this._l3T > 0 && this._l3T <= T.hoodTapS && !this.uiMode) this._edges.hoodToggle = true;
      this._l3T = 0;
    }

    // Both controllers are needed (move, reel, turn, jump, pause): when one goes missing or
    // becomes a tracked hand mid-run (put down, battery, disconnect), pause the run.
    const ctrlOk = L.connected && L.kind === 'controller' && R.connected && R.kind === 'controller';
    if (readable) this.controllersLost = !ctrlOk;
    if (readable && !ctrlOk && !this.uiMode && this._liveState() === 'playing') {
      this._ctrlLostT += dt;
      if (this._ctrlLostT > T.ctrlLostPauseS) {
        this._ctrlLostT = 0;
        this._edges.pause = true;
        this._emit('input:controllers', { ok: false, left: L.kind, right: R.kind });
      }
    } else {
      this._ctrlLostT = 0;
    }

    // 3. left stick → world move relative to head yaw
    this._headMatrix(this._m3);
    const yaw = yawOfMatrix(this._m3.elements);
    let sx = L.stickX;
    let sy = L.stickY;
    const m = Math.hypot(sx, sy);
    if (m <= T.stickDeadzone) {
      sx = 0;
      sy = 0;
    } else {
      const k = Math.min(1, (m - T.stickDeadzone) / (1 - T.stickDeadzone)) / m;
      sx *= k;
      sy *= k;
    }
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    // right = (cos, 0, −sin), forward = (−sin, 0, −cos); stick up is −Y.
    I.move.x = sx * c + sy * sn;
    I.move.z = -sx * sn + sy * c;

    // 4. right stick → smooth turn (X) and reel (Y), each locked near its axis
    let rx = R.stickX;
    let ry = R.stickY;
    const ang = Math.atan2(Math.abs(ry), Math.abs(rx)); // 0 = sideways, π/2 = up/down
    const lock = T.rightStickAxisLockDeg * DEG;
    if (ang < lock) ry = 0;
    else if (ang > Math.PI / 2 - lock) rx = 0;
    const turnMul = U.clamp(typeof s.turnSpeed === 'number' ? s.turnSpeed : 1, 0.25, 3);
    I.turnRate = -shapeAxis(rx, T.turnDeadzone, T.turnExponent) * T.turnRate * turnMul;
    I.reel = shapeAxis(-ry, T.reelDeadzone, 1);

    // 5. grip → yank
    for (const h of HANDS) {
      const g = X.hands[h].grip;
      I.hands[h].yank = g <= T.gripDeadzone ? 0 : Math.min(1, (g - T.gripDeadzone) / (1 - T.gripDeadzone));
    }

    // 5b. the bag at the hip: a hand in the zone + grip opens the radial; release on an icon applies it (bagGesture.js)
    this._updateBagGesture();

    // 5c. climbing: a squeezed grip is a grab (the Game decides whether a hold is in reach), the palm points in world space
    this._updateClimbXR(I, readable);
    // 5d. THE HOOD: the right hand over the lantern + grip covers it (that grip is not a climb grab nor a yank)
    this._updateHoodXR(I, readable);

    // 6. aim rays (world space, from each controller's target ray)
    for (const h of HANDS) I.hands[h].aim = this._xrAim(h, this._aim[h]) ? this._aim[h] : null;

    // 7. UI pointer: the dominant hand, or whichever hand last pulled its trigger on a panel
    let uh = this.uiHand;
    if (!I.hands[uh].aim) uh = uh === 'left' ? 'right' : 'left';
    const src = I.hands[uh].aim;
    if (src) {
      const r = this._uiRay;
      r.ox = src.ox;
      r.oy = src.oy;
      r.oz = src.oz;
      r.dx = src.dx;
      r.dy = src.dy;
      r.dz = src.dz;
      I.ui.ray = r;
    } else {
      I.ui.ray = null;
    }
  }

  /** WP-CLIMB: grip -> grab with hysteresis (not at the bag), and each palm's world position (the grip socket, a little forward). */
  _updateClimbXR(I, readable) {
    const C = I.climb;
    const K = CONFIG.climb;
    const g = this._bagGesture;
    C.vr = true;
    C.fwd = 0;
    C.side = 0;
    for (let i = 0; i < 2; i++) {
      const h = HANDS[i];
      const grip = this.xrIn.hands[h].grip;
      let on = this._gripOn[i] ? grip > K.gripOff : grip > K.gripOn;
      if (!readable || this.uiMode) on = false;
      // A grip at the hip belongs to the bag.
      const bagHand = (g.open && g.hand === i) || g.knocker === i;
      if (bagHand || (g.zone === i && g.gripDown[i])) on = false; // (a hand holding a knocker does not climb)
      this._gripOn[i] = on;
      if (this.gripToggle) {
        // ASSIST PACK: one squeeze grabs, the next lets go (a squeeze that is the bag's toggles nothing)
        const T = this._gripTog[i];
        const raw = readable && !this.uiMode && grip > (T.raw ? K.gripOff : K.gripOn);
        const blocked = !readable || this.uiMode || bagHand || (g.zone === i && g.gripDown[i]);
        const latched = stepGripToggle(T, raw, this._bagDt, this._climbHolding(h), blocked);
        if (T.released) this._emit('input:gripRelease', this._gripRelEv[h]);
        C.grab[h] = latched && readable && !this.uiMode && !bagHand;
      } else C.grab[h] = on;
      const hi = C.hands[h];
      const sock = this.sockets[h];
      hi.ok = this._handTracked(h) && !!sock && !!sock.parent;
      if (hi.ok) {
        sock.updateWorldMatrix(true, false);
        this._v.set(0, -0.01, -0.07).applyMatrix4(sock.matrixWorld);
        hi.x = this._v.x;
        hi.y = this._v.y;
        hi.z = this._v.z;
      }
    }
  }

  /**
   * THE HOOD in a headset (plans/LANTERN_HOOD.md): the right grip squeezed while the right grip pose is within hoodReach of the
   * lantern (Renderer3D.lanternGroup, which hangs from the left bracer; the left grip socket without it), and the right hand is not
   * already holding on (climb3d gripping with it last frame). Once covering it holds while the grip stays squeezed and the hand stays
   * within hoodKeep; meanwhile the right grip is neither a climb grab nor a rope yank. No allocation (one reused vector).
   */
  _updateHoodXR(I, readable) {
    const T = this.tuning;
    const K = CONFIG.climb;
    const grip = this.xrIn.hands.right.grip;
    this._hoodGrip = this._hoodGrip ? grip > K.gripOff : grip > K.gripOn;
    let on = false;
    const sock = this.sockets.right;
    if (readable && !this.uiMode && this._hoodGrip && this._handTracked('right') && sock && sock.parent) {
      const lp = this._lanternWorld(this._hv);
      if (lp) {
        sock.updateWorldMatrix(true, false);
        const e = sock.matrixWorld.elements;
        const dx = e[12] - lp.x;
        const dy = e[13] - lp.y;
        const dz = e[14] - lp.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (this._hoodXR) on = d2 <= T.hoodKeep * T.hoodKeep;
        else {
          const g = this.game;
          const cl = g && g.physics ? g.physics.climb : null;
          const holding = !!(cl && cl.hands && cl.hands.right && cl.hands.right.gripping);
          const bag = this._bagGesture;
          on = d2 <= T.hoodReach * T.hoodReach && !holding && !(bag.open && bag.hand === 1) && bag.knocker !== 1;
        }
      }
    }
    if (on && !this._hoodXR) this.haptic('right', 0.22, 30); // the palm closes over the hot glass
    this._hoodXR = on;
    this.hood = on;
    if (on) {
      I.climb.grab.right = false;
      this._gripOn[1] = false;
      if (this._gripTog[1].on && !this._gripTog[1].held) resetGripToggle(this._gripTog[1]); // (ASSIST PACK: the squeeze was the hood's)
      I.hands.right.yank = 0;
    }
  }

  /** World position of the carried lantern into `out` (a Vector3), or null. */
  _lanternWorld(out) {
    const g = this.game;
    const r = g && g.renderer;
    const lg = r && r.lanternGroup;
    if (lg && lg.parent) {
      lg.updateWorldMatrix(true, false);
      const e = lg.matrixWorld.elements;
      return out.set(e[12], e[13], e[14]);
    }
    const ls = this.sockets.left;
    if (ls && ls.parent && this._handTracked('left')) {
      ls.updateWorldMatrix(true, false);
      const e = ls.matrixWorld.elements;
      return out.set(e[12], e[13] - 0.08, e[14]); // the lantern hangs a hand's breadth under the left grip
    }
    return null;
  }

  /** Feeds the bag gesture with this frame's head / hand poses and turns its edges into intent.bag (+ no yank at the bag). */
  _updateBagGesture() {
    const I = this.intent;
    const g = this._bagGesture;
    const S = this._bagState;
    const bag = this.game ? this.game.bag : null;
    S.live = !!bag && !this.uiMode && this._liveState() === 'playing';
    S.applying = !!(bag && bag.applying && bag.applying.active);
    S.left = !!(this.settings && this.settings.dominantHand === 'left');
    S.counts = bag && bag.counts ? bag.counts : this._noCounts;
    const kn = this.game ? this.game.knocker : null;
    // SOLDIER_WEAPONS.md: the pull-up draws the selected gadget (the knocker, a grenade, the revolver: weaponGlue.js sets gadget / drawable)
    const wp = this.game ? this.game.weapons : null;
    S.gadget = wp && wp.gadget >= 4 ? wp.gadget : 4;
    S.knocker = S.gadget === 4 ? !!(kn && kn.drawable) : !!wp.drawable; // a knocker may be pulled out of the bag now (the game sets it each frame)
    const hm = this._m3.elements; // the head matrix of this frame (set for the left stick)
    S.hx = hm[12];
    S.hy = hm[13];
    S.hz = hm[14];
    S.yaw = yawOfMatrix(hm);
    for (let i = 0; i < 2; i++) {
      const h = HANDS[i];
      const o = this._bagHands[i];
      const sock = this.sockets[h];
      o.ok = this._handTracked(h) && !!sock && !!sock.parent;
      o.grip = this.xrIn.hands[h].grip;
      if (o.ok) {
        sock.updateWorldMatrix(true, false);
        const e = sock.matrixWorld.elements;
        o.x = e[12];
        o.y = e[13];
        o.z = e[14];
        trackHandVel(this._handVel[i], o.x, o.y, o.z, this._bagDt);
      } else this._handVel[i].n = 0;
    }
    updateBagGesture(g, S);
    const BE = this._bagEdges;
    if (g.chosen >= 0) BE.slot = g.chosen;
    if (g.cancel) BE.cancel = true;
    if (g.entered) this.haptic(HANDS[g.zone] || 'right', 0.18, 25);
    // A grip at the bag is not a rope yank.
    for (let i = 0; i < 2; i++) if ((g.open && g.hand === i) || (g.zone === i && g.gripDown[i]) || g.knocker === i || g.thrown === i) I.hands[HANDS[i]].yank = 0;
    if (g.drawn >= 0) this.haptic(HANDS[g.drawn], 0.35, 40); // the knocker comes out of the bag into the hand
  }

  // ---- desktop frame ----------------------------------------------------------

  _applyLook(dYaw, dPitch) {
    const cam = this.camera;
    if (this.rig) this.rig.rotation.y += dYaw;
    else if (cam) {
      cam.rotation.order = 'YXZ';
      cam.rotation.y += dYaw;
    }
    if (cam) {
      const lim = this.tuning.pitchLimit;
      cam.rotation.x = U.clamp(cam.rotation.x + dPitch, -lim, lim);
    }
  }

  _updateDesktop(dt) {
    const D = this.desktop;
    const T = this.tuning;
    const I = this.intent;
    const s = this.settings || {};
    const TI = this.touch;
    if (TI) TI.update(dt);
    const tOn = !!TI && TI.active;

    // look (mouse while locked; arrow keys always)
    const look = D.consumeLook(this._look);
    if (!this.uiMode) {
      const sens = U.clamp(typeof s.mouseSensitivity === 'number' ? s.mouseSensitivity : 1, 0.1, 5);
      let dYaw = -look.x * T.mouseRadPerPx * sens;
      let dPitch = -look.y * T.mouseRadPerPx * sens;
      const kx = (D.key('ArrowRight') ? 1 : 0) - (D.key('ArrowLeft') ? 1 : 0);
      const ky = (D.key('ArrowUp') ? 1 : 0) - (D.key('ArrowDown') ? 1 : 0);
      dYaw -= kx * T.keyLookRate * sens * dt;
      dPitch += ky * T.keyLookRate * sens * dt;
      if (tOn) {
        const tl = TI.consumeLook(this._tlook);
        dYaw += tl.yaw;
        dPitch += tl.pitch;
      }
      if (dYaw !== 0 || dPitch !== 0) this._applyLook(dYaw, dPitch);
    }

    // move: WASD relative to the view's heading
    this._headMatrix(this._m3);
    const yaw = yawOfMatrix(this._m3.elements);
    let fx = (D.key('KeyD') ? 1 : 0) - (D.key('KeyA') ? 1 : 0);
    let fz = (D.key('KeyW') ? 1 : 0) - (D.key('KeyS') ? 1 : 0);
    if (tOn) {
      fx += TI.stick.x;
      fz += TI.stick.y;
    }
    const ml = Math.hypot(fx, fz);
    if (ml > 1) {
      fx /= ml;
      fz /= ml;
    }
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    I.move.x = fx * c - fz * sn;
    I.move.z = -fx * sn - fz * c;

    const shift = D.key('ShiftLeft') || D.key('ShiftRight');
    I.reel = (D.key('Space') ? 1 : 0) - (shift ? 1 : 0);
    if (tOn) I.reel = U.clamp(I.reel + TI.reel, -1, 1);
    I.brake = D.key('KeyC');
    this._teth.reel = D.key('Tab') || D.key('KeyU') || (tOn && TI.reel > 0 && this.tethersOut > 0); // TETHERS.md: haul
    this.hood = !this.uiMode && (D.key('KeyV') || (tOn && TI.hoodHeld)); // THE HOOD: V held / touch HOOD held
    I.turnRate = 0;
    const yank = D.key('KeyF') || (tOn && TI.gripHeld) ? 1 : 0;

    // climbing: F clings to a marked surface in reach, W/S climb, A/D traverse (view relative), Space hops off
    const C = I.climb;
    C.vr = false;
    let cling = !!yank && !this.uiMode;
    if (this.gripToggle) {
      // ASSIST PACK: F / GRIP once clings, once more lets go (and pulls a Holdfast hand free)
      const T = this._gripTog[2];
      cling = stepGripToggle(T, !!yank, this._bagDt, this._climbHolding('left') || this._climbHolding('right'), this.uiMode) && !this.uiMode;
      if (T.released) {
        this._emit('input:gripRelease', this._gripRelEv.right);
        this._emit('input:gripRelease', this._gripRelEv.left);
      }
    }
    C.grab.left = cling;
    C.grab.right = cling;
    C.fwd = (D.key('KeyW') ? 1 : 0) - (D.key('KeyS') ? 1 : 0);
    C.side = (D.key('KeyD') ? 1 : 0) - (D.key('KeyA') ? 1 : 0);
    if (tOn) {
      C.fwd = U.clamp(C.fwd + TI.stick.y, -1, 1);
      C.side = U.clamp(C.side + TI.stick.x, -1, 1);
    }
    C.rx = c;
    C.rz = -sn;
    C.fx = -sn;
    C.fz = -c;
    C.hands.left.ok = false;
    C.hands.right.ok = false;

    // both hands aim along the view centre
    const ok = this.camera ? rayFromMatrix(this._m3.elements, this._aim.right) : null;
    if (ok) {
      const a = this._aim.right;
      const b = this._aim.left;
      b.ox = a.ox;
      b.oy = a.oy;
      b.oz = a.oz;
      b.dx = a.dx;
      b.dy = a.dy;
      b.dz = a.dz;
    }
    for (const h of HANDS) {
      I.hands[h].aim = ok ? this._aim[h] : null;
      I.hands[h].yank = yank;
    }
    I.ui.ray = null;
  }
}
