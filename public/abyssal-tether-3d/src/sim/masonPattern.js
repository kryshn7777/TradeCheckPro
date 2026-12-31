/* THE LANTERN — sim/masonPattern.js
 * MASON_PATTERN.md: what the Mason does BETWEEN and AROUND its strikes. The snake (creature3d.js: rise / lock / strike / recoil / stare) is one
 * blow; this is the fight it belongs to. Everything it does here happens ON the masonry (sim/creatureNav.js), except the one leap.
 *
 * The pattern (PATTERN: per difficulty, always in this order, so it can be learnt):
 *   strike   one honest blow
 *   feint    it snaps out half way, hisses, and strikes again at once: whoever dodged the first and stopped is where the second lands
 *   flank    it drops out of the coil and scuttles round you over the stone to another side (behind you, above you, when it can)
 *   double   a second blow right after the first one misses
 *   leap     it presses flat, then crosses the shaft through where you are, from wall to wall
 *   leave    it is gone: up into the dark, out of your sight. Seconds of nothing. Then it comes from where you are not looking (the ambush)
 * and round again. In a rest, before the keystone, in the scripted escape and with no way round it keeps to plain blows.
 *
 * Above you (the drip): it climbs over you without a sound and hangs there. Nothing tells you but the blood from its mouth, on the floor beside
 * you, then on you (render/mason/masonGore.js). Look up and it is looking back; do not, and it comes down all the same. It does this instead of
 * the ambush now and then, and on its own while you are well (Creature3D._prowlStep).
 *
 * Out of its reach (you hang in the middle of a shaft) it does not swim through the air at you: it leaps (`outOfReach`), or looms at the edge.
 *
 * The gaze (game.js: Creature3D.setGaze, the way your eyes point; the bots have none and nothing here depends on it):
 *   it stands dead still while you look at it before it hunts you (at most `holdStill` s), it comes faster when you do not, it strikes as soon as
 *   the cadence allows when you look away from the coil, and it breaks cover the moment you find it lurking.
 *
 * Pure (no three.js, no DOM), deterministic (its own seeded stream), allocation-free after the constructor.
 */
import { U } from './config3d.js';

export const PATTERN = Object.freeze({
  normal: Object.freeze(['strike', 'feint', 'flank', 'double', 'leap', 'leave']),
  nightmare: Object.freeze(['strike', 'flank', 'feint', 'leap', 'double', 'leave']),
  abyss: Object.freeze(['feint', 'flank', 'double', 'leap', 'flank', 'double', 'leave']),
});

/**
 *   feint      s: the false blow, out and back           feintOut  share of the way it goes
 *   again      s: the short recoil between the two blows of a double
 *   crouch     s: pressed flat before the leap (it still tracks you; then the lock, as before every blow)
 *   leapSpeed  m/s in the leap                            leapCd    s between two leaps
 *   flankMax   s: the longest scuttle round you           flankPath m: ... and the longest way
 *   hideMax    s: the longest climb away                  lurk      [lo, hi] s it waits in the dark
 *   ambushMax  s: the longest rush out of it
 */
export const PATTERN_TUNE = Object.freeze({
  normal: Object.freeze({ feint: 0.5, feintOut: 0.42, again: 0.32, crouch: 0.75, leapSpeed: 18, leapCd: 9, flankMax: 2.6, flankPath: 30, hideMax: 4.5, lurk: Object.freeze([3, 5.5]), ambushMax: 3.6, above: Object.freeze([8, 13]) }),
  nightmare: Object.freeze({ feint: 0.46, feintOut: 0.45, again: 0.3, crouch: 0.65, leapSpeed: 20, leapCd: 8, flankMax: 2.4, flankPath: 32, hideMax: 4, lurk: Object.freeze([2.5, 4.5]), ambushMax: 3.4, above: Object.freeze([6.5, 11]) }),
  abyss: Object.freeze({ feint: 0.42, feintOut: 0.5, again: 0.28, crouch: 0.55, leapSpeed: 22, leapCd: 7, flankMax: 2.2, flankPath: 34, hideMax: 3.5, lurk: Object.freeze([2, 3.8]), ambushMax: 3.2, above: Object.freeze([5, 9]) }),
});

export const PATTERN_COMMON = Object.freeze({
  watchCos: Math.cos((26 * Math.PI) / 180), // you look at it: its head within this of the middle of your view
  watchRange: 34, // m
  awayT: 0.35, // s of not looking that count as looking away
  holdStill: 2.6, // s it stands still under your eyes before it stops caring
  stillBack: 0.45, // s of that won back per second out of your sight
  unseenMul: 1.2, // x its stalking speed while you do not look
  minTurn: 1.15, // rad: a flank ends at least this far round you (seen from above)
  arrive: 2.4, // m from the perch that count as there
  hideNear: 13,
  hideFar: 27, // m from you: where it goes to be gone
  scurry: 1.5, // s of running on after a leap (its body is still coming over)
  leapMin: 6,
  leapMax: 27, // m, wall to wall
  tries: 5, // paths looked for per choice
  aboveLo: 6.5, // m over you: where it hangs
  aboveHi: 16,
  aboveOff: 5, // m to the side of straight above, at most
  layClear: 5, // m its body keeps from you when it is put there
  aboveShare: 0.5, // of its ambushes come from there
  prowlShare: 0.7, // ... and of its passes while you are well
  climbMax: 14, // s: the longest climb there
  climbMul: 1.5, // x the pursuit speed: quick, and not a sound
  face: 0.55, // s: you looked up. It looks at you.
});

const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const CAND = 320;
/** Ways its tail may lie from there. */
const LAY = [[0, 1, 0], [0.7, 0.7, 0], [-0.7, 0.7, 0], [0, 0.7, 0.7], [0, 0.7, -0.7], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

export class MasonPattern {
  /** @param {import('./creature3d.js').Creature3D} c  the Mason (variants never use it) */
  constructor(c) {
    this.c = c;
    this.enabled = !c.v;
    this.seq = PATTERN[c.tuneKey] || PATTERN.normal;
    this.tune = PATTERN_TUNE[c.tuneKey] || PATTERN_TUNE.normal;
    this._rand = U.rng((c.seed ^ 0x3a77e2b) >>> 0);
    this.i = 0; // the next move's place in the pattern
    this.next = 'strike'; // the blow of the next striking rise
    /** '' | 'flank' | 'ambush' | 'scurry' (creature state BURST) | 'hide' | 'lurk' | 'climb' | 'above' | 'face' (RECOVERING): what it is about */
    this.mode = '';
    this.t = 0;
    this.dur = 0;
    this.node = -1; // the navigation node it is going to
    this.leapCd = 0;
    this.dark = 0; // s your light has been covered while it hangs over you
    this.gaze = { on: false, x: 0, y: 0, z: -1 };
    this.watched = false; // you are looking at it
    this.awayT = 0; // s you have not
    this.still = PATTERN_COMMON.holdStill; // what is left of its patience under your eyes
    this.frozen = false; // stands still because you look
    this.stats = { flanks: 0, feints: 0, doubles: 0, leaps: 0, leaves: 0, ambushes: 0, aboves: 0, found: 0, freezes: 0, refused: 0 };
    this.land = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }; // where the leap ends
    this._list = new Int32Array(CAND);
    this._lay = new Int32Array(768);
    this._tail = -1;
    this._score = new Float32Array(CAND);
    this._path = new Int32Array(768);
  }

  /** TETHERS.md: the stone it would run to from you (a node, or -1). */
  awayNode(player) {
    const c = this.c;
    const nav = c._navMesh();
    if (!nav) return -1;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    if (from < 0) return -1;
    const n = nav.collect(c.x, c.y, c.z, 16, nav.region[from], this._list);
    let best = -1;
    let bs = -1e9;
    for (let q = 0; q < n; q++) {
      const j = this._list[q];
      const s = len3(nav.px[j] - player.x, nav.py[j] - player.y, nav.pz[j] - player.z) + (nav.py[j] - player.y) * 0.4;
      if (s > bs) {
        bs = s;
        best = j;
      }
    }
    return best;
  }

  /** TETHERS.md: torn loose near the top: it runs from you. False: nowhere to run. */
  bolt(player) {
    return !!player && this.free && this._leave(player) !== false && this.mode !== '';
  }

  /** A draw from its own stream. */
  roll() {
    return this._rand();
  }

  /** A new run, a new section, a respawn: from the first move. */
  reset() {
    this.i = 0;
    this.next = 'strike';
    this.cancel();
    this.leapCd = 0;
    this.watched = false;
    this.awayT = 0;
    this.still = PATTERN_COMMON.holdStill;
    this.frozen = false;
  }

  /** Whatever it was about is off (hurt, a knocker, a rest, the player gone). */
  cancel() {
    this.mode = '';
    this.node = -1;
    this.t = 0;
  }

  /** More than plain blows here? Not in a rest / the keystone niche, not in the scripted escape, not without the mesh. */
  get free() {
    const c = this.c;
    return this.enabled && c.refuge === 0 && !c._override && !c.scriptedNow && !!c._nav;
  }

  /** Per frame while it is in play: the gaze, the clocks. */
  update(dt, player) {
    if (!this.enabled) return;
    const c = this.c;
    const C = PATTERN_COMMON;
    if (this.leapCd > 0) this.leapCd -= dt;
    this.t += dt;
    // a state change from outside (a fright, a knocker, a withdraw, the leash) ends it
    if (this.mode && (c._withdraw || (this.hiding ? c.state !== 'RECOVERING' : c.state !== 'BURST'))) this.cancel();
    const G = this.gaze;
    const d = c.distance;
    let w = false;
    if (G.on && c.inPlay && d < C.watchRange && player.alive !== false) {
      const dx = c.x - player.x;
      const dy = c.y - (player.y + 0.7);
      const dz = c.z - player.z;
      const l = len3(dx, dy, dz) || 1;
      w = (dx * G.x + dy * G.y + dz * G.z) / l > C.watchCos && c.sense._vis;
    }
    this.watched = w;
    this.awayT = w ? 0 : this.awayT + dt;
    // it stands still under your eyes: only while it has not made up its mind (no chase), not right on top of you
    const st = c.state;
    const mind = c.sense.sight.chasing || c.creeping === true;
    const was = this.frozen;
    this.frozen = w && !mind && this.still > 0 && d > 7 && (st === 'APPROACHING' || st === 'PURSUING');
    if (this.frozen) {
      this.still -= dt;
      if (!was) this.stats.freezes++;
    } else if (!w) this.still = Math.min(C.holdStill, this.still + dt * C.stillBack);
  }

  /** Away from you, or over you, and quiet about it. */
  get hiding() {
    const m = this.mode;
    return m === 'hide' || m === 'lurk' || m === 'climb' || m === 'above' || m === 'face';
  }

  /** Not a sound from it: no step, no call, no scrape (the audio, the captions and the threat meter know nothing). */
  get silent() {
    const m = this.mode;
    return m === 'lurk' || m === 'climb' || m === 'above';
  }

  /** x its stalking speed: faster while you are not looking (only with a gaze to go by). */
  get stalkMul() {
    return this.gaze.on && !this.watched ? PATTERN_COMMON.unseenMul : 1;
  }

  /** The blow of a striking rise. */
  takeBlow() {
    const m = this.free ? this.next : 'strike';
    this.next = 'strike';
    return m;
  }

  /**
   * After a blow (the recoil is over): the next move of the pattern. Returns true when it left the coil (flank, leave); false: it stays and
   * stares, and `next` says which blow comes.
   */
  afterBlow(player) {
    if (!this.free) return false;
    for (let n = 0; n < this.seq.length; n++) {
      const move = this.seq[this.i];
      this.i = (this.i + 1) % this.seq.length;
      if (move === 'flank') {
        if (this._flank(player)) return true;
      } else if (move === 'leave') {
        if (this._leave(player)) return true;
      } else {
        this.next = move;
        return false;
      }
    }
    this.next = 'strike';
    return false;
  }

  // ---- places ----------------------------------------------------------------------------------------------------------------------

  _los(j, player) {
    const c = this.c;
    const nav = c._nav;
    return !c.level.segmentBlocked(nav.px[j], nav.py[j], nav.pz[j], player.x, player.y + 0.4, player.z, 0.8);
  }

  /** The best `tries` of the scored candidates, in order, that can be reached over at most `maxPath` m of stone: the node or -1. */
  _pick(n, maxPath, los, player, wide = 0) {
    const c = this.c;
    const nav = c._nav;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    if (from < 0) return -1;
    const S = this._score;
    let looked = 0;
    for (let guard = 0; guard < 40 && looked < PATTERN_COMMON.tries; guard++) {
      let b = -1;
      for (let q = 0; q < n; q++) if (S[q] > -1e8 && (b < 0 || S[q] > S[b])) b = q;
      if (b < 0) return -1;
      const j = this._list[b];
      S[b] = -1e9;
      if (los !== 0 && this._los(j, player) !== (los > 0)) continue;
      looked++;
      const m = nav.findPath(from, j, this._path);
      if (m === 0) continue;
      let L = 0;
      for (let k = 1; k < m; k++) {
        const a = this._path[k - 1];
        const e = this._path[k];
        L += len3(nav.px[a] - nav.px[e], nav.py[a] - nav.py[e], nav.pz[a] - nav.pz[e]);
        // (going unseen: not past your face)
        if (wide > 0 && k > 3 && len3(nav.px[e] - player.x, nav.py[e] - player.y, nav.pz[e] - player.z) < wide) L += 200;
      }
      if (L <= maxPath) return j;
    }
    return -1;
  }

  /** A perch round you: in reach of a blow, in the open to you, well round from where it is now, behind your eyes and above you if it can. */
  _perch(player, maxPath, behind) {
    const c = this.c;
    const nav = c._nav;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    if (from < 0) return -1;
    const R = c._reach() - 0.6;
    const n = nav.collect(player.x, player.y, player.z, R, nav.region[from], this._list);
    const S = this._score;
    const a0 = Math.atan2(c.z - player.z, c.x - player.x);
    const G = this.gaze;
    const so = c.strikeK.standOff;
    for (let q = 0; q < n; q++) {
      const j = this._list[q];
      const dx = nav.px[j] - player.x;
      const dy = nav.py[j] - player.y;
      const dz = nav.pz[j] - player.z;
      const d = len3(dx, dy, dz);
      let da = Math.abs(Math.atan2(dz, dx) - a0) % (Math.PI * 2);
      if (da > Math.PI) da = Math.PI * 2 - da;
      if (d < 3.6 || (!behind && da < PATTERN_COMMON.minTurn)) {
        S[q] = -1e9;
        continue;
      }
      let s = da * 0.9 - Math.abs(d - so) * 0.5 + U.clamp(dy, -3, 5) * 0.14;
      if (G.on) s -= ((dx * G.x + dy * G.y + dz * G.z) / d) * (behind ? 3 : 1.4);
      S[q] = s + this._rand() * 0.35;
    }
    return this._pick(n, maxPath, 1, player);
  }

  _go(mode, reason, node, dur) {
    const c = this.c;
    c.attack.phase = null;
    c.attack.sp = '';
    c.listening = false;
    c.creeping = false;
    c.staring = false;
    this.mode = mode;
    this.node = node;
    this.t = 0;
    this.dur = dur;
    c._navT = 0;
    c._navLen = 0;
    c.burstCommit = true;
    c.burstReason = reason;
    c.stateDur = dur;
    c._setState('BURST');
    c._emit('creature:move', { move: mode, x: c.x, y: c.y, z: c.z, distance: c.distance });
  }

  _flank(player) {
    const j = this._perch(player, this.tune.flankPath, false);
    if (j < 0) {
      this.stats.refused++;
      return false;
    }
    this.stats.flanks++;
    this.next = 'strike';
    this._go('flank', 'flank', j, this.tune.flankMax);
    return true;
  }

  /** Up and away, to stone you cannot see it on. */
  _leave(player) {
    const c = this.c;
    if (c.profile.holdOnRecover) return false; // the escape never lets go of you
    const nav = c._nav;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    if (from < 0) return false;
    const C = PATTERN_COMMON;
    const n = nav.collect(player.x, player.y + 6, player.z, C.hideFar, nav.region[from], this._list);
    const S = this._score;
    const G = this.gaze;
    for (let q = 0; q < n; q++) {
      const j = this._list[q];
      const dx = nav.px[j] - player.x;
      const dy = nav.py[j] - player.y;
      const dz = nav.pz[j] - player.z;
      const d = len3(dx, dy, dz);
      const own = len3(nav.px[j] - c.x, nav.py[j] - c.y, nav.pz[j] - c.z);
      if (d < C.hideNear) {
        S[q] = -1e9;
        continue;
      }
      let s = U.clamp(dy, -6, 12) * 0.16 - own * 0.07;
      if (G.on) s -= ((dx * G.x + dy * G.y + dz * G.z) / d) * 1.2;
      S[q] = s + this._rand() * 0.6;
    }
    let j = this._pick(n, 48, -1, player); // out of your sight
    if (j < 0) {
      // nowhere out of sight: at least far
      const m = nav.collect(player.x, player.y + 8, player.z, C.hideFar, nav.region[from], this._list);
      for (let q = 0; q < m; q++) {
        const k = this._list[q];
        const d = len3(nav.px[k] - player.x, nav.py[k] - player.y, nav.pz[k] - player.z);
        S[q] = d < 18 ? -1e9 : (nav.py[k] - player.y) * 0.1 + this._rand();
      }
      j = this._pick(m, 48, 0, player);
    }
    if (j < 0) {
      this.stats.refused++;
      return false;
    }
    this.stats.leaves++;
    this._go('hide', 'leave', j, this.tune.hideMax);
    c._setState('RECOVERING');
    return true;
  }

  /** RECOVERING while it hides / lurks (Creature3D._updateHunt). Returns true while it is about that. */
  hideStep(player, dist) {
    const c = this.c;
    const T = this.tune;
    if (this.mode === 'hide') {
      const nav = c._nav;
      const there = this.node >= 0 && len3(nav.px[this.node] - c.x, nav.py[this.node] - c.y, nav.pz[this.node] - c.z) < PATTERN_COMMON.arrive;
      if (there || this.t >= this.dur) {
        this.mode = 'lurk';
        this.t = 0;
        this.dur = T.lurk[0] + this._rand() * (T.lurk[1] - T.lurk[0]);
        c._emit('creature:move', { move: 'lurk', x: c.x, y: c.y, z: c.z, distance: dist });
      }
      return true;
    }
    if (this.mode === 'climb') return this._climbStep(player, dist);
    if (this.mode === 'above' || this.mode === 'face') return this._aboveStep(player, dist);
    if (this.mode !== 'lurk') return false;
    const found = this.watched && dist < 24 && this.t > 0.6;
    if (!found && this.t < this.dur) return true;
    c.stamina = Math.max(c.stamina, 0.7);
    if (found) this.stats.found++;
    if (player.alive !== false && c.lethal && c.refuge === 0 && dist < 40) {
      if (!found && this._rand() < PATTERN_COMMON.aboveShare && this.above(player)) return true;
      const j = this._perch(player, 60, true);
      if (j >= 0) {
        this.stats.ambushes++;
        this._go('ambush', 'ambush', j, T.ambushMax);
        return true;
      }
    }
    this.cancel();
    c._setState(dist < 38 ? 'PURSUING' : 'APPROACHING');
    return true;
  }

  // ---- above you -------------------------------------------------------------------------------------------------------------------

  /** The stone over your head: a node, or -1. `maxPath` 0: any (it is not on its way, it is put there). */
  _over(player, maxPath) {
    const c = this.c;
    const nav = c._nav;
    const C = PATTERN_COMMON;
    const from = nav.nearest(c.x, c.y, c.z, maxPath ? 8 : 90);
    if (from < 0) return -1;
    const G = this.gaze;
    const n = nav.collect(player.x, player.y + 10, player.z, 9, nav.region[from], this._list);
    const S = this._score;
    for (let q = 0; q < n; q++) {
      const j = this._list[q];
      const dy = nav.py[j] - player.y;
      const h = Math.hypot(nav.px[j] - player.x, nav.pz[j] - player.z);
      // a ceiling best, then a wall; never the top of a ledge (you would not see it, it would not drip on you)
      S[q] = dy < C.aboveLo || dy > C.aboveHi || h > C.aboveOff || nav.ny[j] > 0.5 ? -1e9 : 2 - h * 0.35 - Math.abs(dy - 9) * 0.12 - nav.ny[j] * 1.2 + this._rand() * 0.4;
      if (!maxPath && G.on && S[q] > -1e8) {
        // it must not appear before your eyes
        const dx = nav.px[j] - player.x;
        const dz = nav.pz[j] - player.z;
        if ((dx * G.x + dy * G.y + dz * G.z) / len3(dx, dy, dz) > 0.35) S[q] = -1e9;
      }
    }
    if (maxPath) return this._pick(n, maxPath, 1, player, 5.5);
    for (let guard = 0; guard < 12; guard++) {
      let b = -1;
      for (let q = 0; q < n; q++) if (S[q] > -1e8 && (b < 0 || S[q] > S[b])) b = q;
      if (b < 0) return -1;
      S[b] = -1e9;
      if (this._los(this._list[b], player) && this._layAway(this._list[b], player)) return this._list[b];
    }
    return -1;
  }

  /** Where its tail lies when it is put over you: a way over the stone from there that comes nowhere near you, up if there is one (this._tail). */
  _layAway(j, player) {
    const c = this.c;
    const nav = c._nav;
    const len = c.bodyLength;
    this._tail = -1;
    let best = 0;
    for (let q = 0; q < LAY.length; q++) {
      const D = LAY[q];
      const to = nav.nearest(nav.px[j] + D[0] * len * 1.2, nav.py[j] + D[1] * len * 1.2, nav.pz[j] + D[2] * len * 1.2, 18, nav.region[j]);
      if (to < 0 || to === j) continue;
      const n = nav.findPath(j, to, this._lay, 1200);
      if (n < 3) continue;
      let near = Infinity;
      let way = 0;
      let k = 1;
      for (; k < n && way < len; k++) {
        const a = this._lay[k - 1];
        const b = this._lay[k];
        way += len3(nav.px[b] - nav.px[a], nav.py[b] - nav.py[a], nav.pz[b] - nav.pz[a]);
        const dy = nav.py[b] - player.y;
        const d = len3(nav.px[b] - player.x, dy > 2 ? dy - 2 : dy < 0 ? dy : 0, nav.pz[b] - player.z);
        if (d < near) near = d;
      }
      if (near < PATTERN_COMMON.layClear || way < len * 0.6) continue;
      const s = 1 + 0.05 * Math.min(near, 9) + 0.04 * (nav.py[this._lay[k - 1]] - nav.py[j]);
      if (this._tail < 0 || s > best) {
        best = s;
        this._tail = to;
      }
    }
    return this._tail >= 0;
  }

  /** It was there all the time: put over you, unseen (a pass while you were well). False: no stone there. */
  placeAbove(player) {
    if (!this.free) return false;
    const c = this.c;
    const nav = c._nav;
    const j = this._over(player, 0);
    if (j < 0) return false;
    c._shift(nav.px[j] - c.x, nav.py[j] - c.y, nav.pz[j] - c.z);
    c.vx = c.vy = c.vz = 0;
    c.nx = nav.nx[j];
    c.ny = nav.ny[j];
    c.nz = nav.nz[j];
    const dx = player.x - c.x;
    const dz = player.z - c.z;
    c._layBody(dx * 0.2, -1, dz * 0.2, this._tail); // it came down to you: the rest of it lies on up the stone
    c.distance = len3(dx, player.y - c.y, dz);
    this._go('climb', 'above', j, PATTERN_COMMON.climbMax);
    c._setState('RECOVERING');
    return true;
  }

  /** Off to the stone over your head, without a sound. False: there is none, or no way there. */
  above(player) {
    if (!this.free) return false;
    const c = this.c;
    const C = PATTERN_COMMON;
    const j = this._over(player, 110);
    if (j < 0) return false;
    this._go('climb', 'above', j, C.climbMax);
    c._setState('RECOVERING');
    return true;
  }

  _climbStep(player, dist) {
    const c = this.c;
    const nav = c._nav;
    const j = this.node;
    const near = len3(nav.px[j] - c.x, nav.py[j] - c.y, nav.pz[j] - c.z);
    const T = this.tune;
    if (near < PATTERN_COMMON.arrive) {
      this.mode = 'above';
      this.t = 0;
      this.dur = T.above[0] + this._rand() * (T.above[1] - T.above[0]);
      this.stats.aboves++;
      c._emit('creature:move', { move: 'above', x: c.x, y: c.y, z: c.z, distance: dist });
      return true;
    }
    // you moved on: over you again from where you are now, or it gives the idea up
    const off = Math.hypot(nav.px[j] - player.x, nav.pz[j] - player.z);
    if (off > 9 || nav.py[j] - player.y > 24 || nav.py[j] - player.y < 4) {
      if (this._rand() < 0.7 && this.above(player)) return true;
      return this._drop(player, dist);
    }
    if (this.t > this.dur || (this.watched && dist < 22 && this.t > 0.8)) return this._drop(player, dist);
    return true;
  }

  _aboveStep(player, dist) {
    const c = this.c;
    if (this.mode === 'above') {
      const off = Math.hypot(c.x - player.x, c.z - player.z);
      const up = c.y - player.y;
      if (this.watched && this.t > 0.4) {
        this.stats.found++;
        this.mode = 'face';
        this.t = 0;
        this.dur = PATTERN_COMMON.face;
        c._emit('creature:move', { move: 'face', x: c.x, y: c.y, z: c.z, distance: dist });
        return true;
      }
      if (!c.sense.lit) this.dark += c._bodyDt || 0; // you covered your light: it hangs there, listening, and then it is not there any more
      else this.dark = 0;
      if (this.dark > 4) return this._giveUp(player);
      if (off > 9 || up > 24 || up < 3) return this.above(player) || this._drop(player, dist); // it goes where you go
      if (this.t < this.dur && player.alive !== false) return true;
    } else if (this.t < this.dur) return true;
    return this._drop(player, dist);
  }

  /** It lost you in the dark: off again, as quietly as it came. */
  _giveUp(player) {
    const c = this.c;
    this.dark = 0;
    c._emit('creature:move', { move: 'lost', x: c.x, y: c.y, z: c.z, distance: c.distance });
    this.cancel();
    if (!c.lethal) c._prowlEnd = 0; // the pass is over
    else if (!this._leave(player)) c._setState('APPROACHING');
    return true;
  }

  /** It has waited long enough (or you looked up): it comes. */
  _drop(player, dist) {
    const c = this.c;
    c.stamina = Math.max(c.stamina, 0.8);
    c._emit('creature:move', { move: 'drop', x: c.x, y: c.y, z: c.z, distance: dist });
    if (!c.lethal && !c.sense.spring(dist)) return this._giveUp(player); // on a pass while you were well: now it hunts
    if (player.alive !== false && c.refuge === 0 && dist < 40) {
      const j = this._perch(player, 60, true);
      if (j >= 0) {
        this.stats.ambushes++;
        this._go('ambush', 'ambush', j, this.tune.ambushMax);
        return true;
      }
    }
    this.cancel();
    c._setState(dist < 38 ? 'PURSUING' : 'APPROACHING');
    return true;
  }

  /** BURST while it scuttles to its perch: true = there (or out of time), the blow may begin. */
  arrived(player) {
    const c = this.c;
    if (this.t >= this.dur) return true;
    if (this.mode === 'scurry' || this.node < 0) return false;
    const nav = c._nav;
    const j = this.node;
    if (len3(nav.px[j] - c.x, nav.py[j] - c.y, nav.pz[j] - c.z) < PATTERN_COMMON.arrive) return true;
    // you moved on: the perch is worth nothing any more, but if it has you in reach it takes that
    return len3(nav.px[j] - player.x, nav.py[j] - player.y, nav.pz[j] - player.z) > c._reach() + 3;
  }

  // ---- the leap --------------------------------------------------------------------------------------------------------------------

  /**
   * Somewhere to land behind you, with nothing in the way: writes `land`. The way there runs through where you are.
   */
  findLeap(player) {
    if (!this.free || this.leapCd > 0) return false;
    const c = this.c;
    const nav = c._nav;
    const C = PATTERN_COMMON;
    const dx = player.x - c.x;
    const dy = player.y - c.y;
    const dz = player.z - c.z;
    const d = len3(dx, dy, dz);
    if (d < 4 || d > 18) return false;
    if (!nav._corridorFree(c.x, c.y, c.z, player.x, player.y, player.z, c.level)) return false;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    if (from < 0) return false;
    const n = nav.collect(player.x + (dx / d) * 7, player.y + (dy / d) * 7, player.z + (dz / d) * 7, 13, nav.region[from], this._list);
    const S = this._score;
    for (let q = 0; q < n; q++) {
      const j = this._list[q];
      const ex = nav.px[j] - player.x;
      const ey = nav.py[j] - player.y;
      const ez = nav.pz[j] - player.z;
      const e = len3(ex, ey, ez) || 1;
      const L = len3(nav.px[j] - c.x, nav.py[j] - c.y, nav.pz[j] - c.z);
      const al = (ex * dx + ey * dy + ez * dz) / (e * d); // straight on: 1
      // the stone it lands on must face it
      const face = -(ex * nav.nx[j] + ey * nav.ny[j] + ez * nav.nz[j]) / e;
      S[q] = al < 0.55 || e < 2.5 || L < C.leapMin || L > C.leapMax || face < 0.2 ? -1e9 : al * 2 + face - L * 0.03 + this._rand() * 0.2;
    }
    for (let guard = 0; guard < 10; guard++) {
      let b = -1;
      for (let q = 0; q < n; q++) if (S[q] > -1e8 && (b < 0 || S[q] > S[b])) b = q;
      if (b < 0) return false;
      const j = this._list[b];
      S[b] = -1e9;
      if (!nav._corridorFree(player.x, player.y, player.z, nav.px[j], nav.py[j], nav.pz[j], c.level)) continue;
      const l = this.land;
      l.x = nav.px[j];
      l.y = nav.py[j];
      l.z = nav.pz[j];
      l.nx = nav.nx[j];
      l.ny = nav.ny[j];
      l.nz = nav.nz[j];
      return true;
    }
    return false;
  }

  /** It landed: it runs on over the stone while the rest of its body comes over. */
  scurry(player) {
    const c = this.c;
    const nav = c._nav;
    const from = nav.nearest(c.x, c.y, c.z, 8);
    let j = -1;
    if (from >= 0) {
      const n = nav.collect(c.x, c.y, c.z, 22, nav.region[from], this._list);
      const S = this._score;
      for (let q = 0; q < n; q++) {
        const k = this._list[q];
        const o = len3(nav.px[k] - c.x, nav.py[k] - c.y, nav.pz[k] - c.z);
        const d = len3(nav.px[k] - player.x, nav.py[k] - player.y, nav.pz[k] - player.z);
        S[q] = o < 12 ? -1e9 : -Math.abs(d - 9) * 0.2 + this._rand();
      }
      j = this._pick(n, 34, 0, player);
    }
    this._go('scurry', 'scurry', j, PATTERN_COMMON.scurry);
  }
}
