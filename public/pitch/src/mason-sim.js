/**
 * PITCH - mason-sim.js: the Mason of The Lantern, its whole mind and body (../../abyssal-tether-3d/src/sim), let loose in a natural cave.
 * There it crawled on boxes; here every question it asks its surroundings (where is the wall, can I see you, may I pass, what can a leg hold on to)
 * is answered by the cave's distance field. Nothing of the old game is changed: this file only overrides the methods that touch the level.
 */
import { Creature3D, CREATURE_TUNING as T } from '../../abyssal-tether-3d/src/sim/creature3d.js';
import { SurfaceNav } from '../../abyssal-tether-3d/src/sim/creatureNav.js';
import { pace } from './mason-legs.js';

export const LESS = 0.9; // a tenth smaller than it once was. Only its body: how fast it is, and where it goes, is what it was
export const SIZE = 0.72 * LESS; // it must fit through a passage 3 m wide
export const HUG = 1.12; // the places it knows lie this high over the rock (tools/pitch/bake.py, HUG)
const RIDE = HUG * LESS; // and this high its head rides
export const BOLT = 15.5; // m/s: when it has to be somewhere else it runs there, three times as fast as it hunts
const N = { x: 0, y: 1, z: 0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** what the Mason does in each room */
export const HABITS = {
  crawl: { mode: 'stalk', lethal: true, speedMul: 0.8, spawnOffsetY: 34 },
  crystal: { mode: 'hunt', lethal: true, speedMul: 0.86, spawnOffsetY: 30 },
  throat: { mode: 'frenzy', lethal: true, speedMul: 0.92, spawnOffsetY: 34 },
  sump: { mode: 'hunt', lethal: true, speedMul: 0.92, spawnOffsetY: 30 },
};

export class CaveNav extends SurfaceNav {
  constructor(cave, pack) {
    super({ cave, solids: [], bounds: null, segmentBlocked: (...a) => blocked(cave, ...a) }, Object.assign({ structural: () => true, hug: HUG, clear: 0.6, cell: 3, link: 3.6, corridor: 0.5 }, { pack }));
  }

  _build() {
    // (the constructor of SurfaceNav calls this before `pack` could be stored: it travels in the static below)
    const { p, n } = CaveNav.pack;
    const c = p.length / 3;
    const at = (a, k) => Array.from({ length: c }, (_, i) => a[i * 3 + k]);
    this._setNodes(at(p, 0), at(p, 1), at(p, 2), at(n, 0), at(n, 1), at(n, 2));
    this.nx = Float32Array.from(at(n, 0));
    this.ny = Float32Array.from(at(n, 1));
    this.nz = Float32Array.from(at(n, 2));
    this._link();
    if (this.regions < 2) return;
    // one net, no islands: a place nothing leads to is no place
    const size = new Int32Array(this.regions);
    for (let i = 0; i < this.count; i++) size[this.region[i]]++;
    const big = size.indexOf(Math.max(...size));
    const keep = Array.from({ length: this.count }, (_, i) => i).filter((i) => this.region[i] === big);
    const of = (a) => keep.map((i) => a[i]);
    const N6 = [this.px, this.py, this.pz, this.nx, this.ny, this.nz].map(of);
    this._setNodes(...N6);
    [this.nx, this.ny, this.nz] = N6.slice(3).map((a) => Float32Array.from(a));
    this._link();
  }

  _free(x, y, z) {
    return this.level.cave.dist(x, y, z) > this.clear;
  }

  _corridorFree(ax, ay, az, bx, by, bz) {
    return !this.level.cave.blocked(ax, ay, az, bx, by, bz, this.corridor);
  }

  static from(cave, pack) {
    CaveNav.pack = pack;
    const nav = new CaveNav(cave);
    CaveNav.pack = null;
    return nav;
  }

  /** the ways along the rock from one place to all others up to `max` m away: how far, by way of which, and the places from near to far */
  tree(from, max) {
    const d = new Float32Array(this.count).fill(Infinity);
    const prev = new Int32Array(this.count).fill(-1);
    const order = [];
    d[from] = 0;
    const q = [from];
    while (q.length) {
      // (small graph: a plain list, nearest first, is quick enough for something done once in a while)
      let b = 0;
      for (let i = 1; i < q.length; i++) if (d[q[i]] < d[q[b]]) b = i;
      const c = q[b];
      q[b] = q[q.length - 1];
      q.pop();
      order.push(c);
      for (let e = this.adjStart[c]; e < this.adjStart[c + 1]; e++) {
        const j = this.adjTo[e];
        const v = d[c] + this.adjCost[e];
        if (v < d[j] && v < max) {
          if (d[j] === Infinity) q.push(j);
          d[j] = v;
          prev[j] = c;
        }
      }
    }
    return { d, prev, order };
  }
}

function blocked(cave, ax, ay, az, bx, by, bz, trim = 0) {
  const l = Math.hypot(bx - ax, by - ay, bz - az);
  if (l <= trim + 0.05) return false;
  const k = (l - trim) / l;
  return cave.blocked(ax, ay, az, ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k);
}

export function caveLevel(cave, habits = HABITS) {
  const r = cave.rooms;
  return {
    cave,
    sections: r.map((q) => ({ id: q.id, name: q.name, yTop: q.y[0], yBottom: q.y[1], creature: habits[q.id] || { mode: 'dormant', lethal: false } })),
    sectionIndexAt: (y) => {
      const i = r.findIndex((q) => y > q.y[1]);
      return i < 0 ? r.length - 1 : i;
    },
    spawn: { x: cave.spawn[0], y: cave.spawn[1], z: cave.spawn[2] },
    goal: { x: cave.goal[0], y: cave.goal[1], z: cave.goal[2], maxY: cave.goal[1] + 1 },
    bounds: { minX: -52, maxX: 46, minY: cave.bottom, maxY: cave.top, minZ: -72, maxZ: 22 },
    segmentBlocked: (...a) => blocked(cave, ...a),
  };
}

export class CaveMason extends Creature3D {
  constructor(cave, nav, diff, bus, options = {}) {
    super(caveLevel(cave, options.habits), diff, bus, options);
    this.cave = cave;
    this._nav = nav;
    this._navTried = true;
    const s = SIZE;
    this._scale = s;
    this._hug = RIDE;
    this._minClear = 0.62;
    this._arch = T.arch * s;
    this._rearMax = T.rear * s;
    this._spacing = T.spacing * s;
    this.body.size = s;
    for (const l of this.body.limbs) l.reach *= s;
    let off = 0;
    for (let i = 0; i < this.body.scale.length; i++) {
      if (i > 0) off += this._spacing * 0.5 * (this.body.scale[i - 1] + this.body.scale[i]);
      this._segOff[i] = off;
      if (i > 0) this.body.rest[i] = off - this._segOff[i - 1];
    }
    this.body.rest[0] = this.body.rest[1];
    this.bodyLength = off;
    this.berth = off / LESS + 1; // m of dark rock it wants for itself
    this.walk = 0; // m/s its body goes along its own way
    this.gait = 0; // rounds its legs have gone through
    this.parade = null; // { path: [node, ...], i, speed, then }: it passes by, and does not care
    this.reset(null);
  }

  _navMesh() {
    return this._nav;
  }

  // ---- being put somewhere: always on the rock, always out of your sight, a way off along the walls

  _dark(p, j, far = 70) {
    const nav = this._nav;
    return Math.hypot(nav.px[j] - p.x, nav.py[j] - p.y, nav.pz[j] - p.z) > far || blocked(this.cave, p.x, p.y, p.z, nav.px[j], nav.py[j], nav.pz[j], 0.1);
  }

  /** how many places of its body you could see if you looked there */
  seenBy(p, far = 70) {
    const s = this.body.spine;
    let n = 0;
    for (let i = 0; i < s.length; i += 6) if (Math.hypot(s[i] - p.x, s[i + 1] - p.y, s[i + 2] - p.z) < far && !blocked(this.cave, p.x, p.y, p.z, s[i], s[i + 1], s[i + 2])) n++;
    return n;
  }

  /** its head about `want` m along the rock from you and all the rest of it behind, where you cannot see it */
  _placeOn(player, want, up = 0.6) {
    const nav = this._nav;
    const from = nav.nearest(player.x, player.y, player.z, 14);
    if (from < 0) return false;
    const long = this.berth;
    const { d, prev, order } = nav.tree(from, want * 1.7 + long);
    const dark = new Float32Array(nav.count); // m of way up to here that you do not see
    let best = -1;
    let tail = -1;
    let bc = Infinity;
    for (const t of order) {
      const i = prev[t];
      if (i < 0) continue;
      dark[t] = this._dark(player, t) ? dark[i] + d[t] - d[i] : 0;
      let j = t;
      const whole = dark[t] >= long;
      if (whole) while (d[t] - d[j] < long - 2) j = prev[j]; // (the head, if this is where its tail ends)
      if (d[j] < want * 0.55) continue;
      let c = Math.abs(d[j] - want) + this._rand() * 5 + (whole ? 0 : dark[t] > 0 ? 200 - dark[t] * 4 : 400);
      if (nav.py[j] < player.y - 2) c += 14 * up; // it comes from where you came from
      if (c >= bc) continue;
      bc = c;
      best = j;
      tail = whole ? t : -1;
    }
    if (best < 0) return false;
    this.x = nav.px[best];
    this.y = nav.py[best];
    this.z = nav.pz[best];
    this.nx = nav.nx[best];
    this.ny = nav.ny[best];
    this.nz = nav.nz[best];
    this._navLen = 0;
    this._tail = tail;
    return true;
  }

  _enterPlay(player, above, grace, below = false) {
    const p = player || this.level.spawn;
    this.parade = null;
    super._enterPlay(player, above, grace, below);
    this._put(p, clamp(above * 0.8, 22, 42));
  }

  /** it is stuck, or you are out of its reach there: it runs round to where it can get at you */
  _relocate(player) {
    if (!this._runTo(player, 26) && !this.seenBy(player)) this._put(player, 26);
    this._hugT = 0;
  }

  /** the old game switches it off when it is done with you. Here it is a beast: it runs, until you see nothing of it any more */
  _leavePlay() {
    const was = this.inPlay;
    super._leavePlay();
    if (was && this._px !== undefined) this._runOff({ x: this._px, y: this._py, z: this._pz });
  }

  _placeFar(player) {
    if (!this.parade) super._placeFar(player);
  }

  _put(p, want) {
    if (!this._nav || !this._placeOn(p, want)) return;
    this.vx = this.vy = this.vz = 0;
    let dx = p.x - this.x;
    let dy = p.y - this.y;
    let dz = p.z - this.z;
    const dn = dx * this.nx + dy * this.ny + dz * this.nz;
    dx -= this.nx * dn;
    dy -= this.ny * dn;
    dz -= this.nz * dn;
    const l = Math.hypot(dx, dy, dz) || 1;
    this.hx = dx / l;
    this.hy = dy / l;
    this.hz = dz / l;
    this._layBody(this.hx, this.hy, this.hz, this._tail);
  }

  onRespawn(player) {
    super.onRespawn(player);
    if (this.inPlay && player) this._put(player, 38);
    this.leave(12);
  }

  /** it has struck you: it drags itself off into the dark and leaves you alone for a while (less, the deeper you are) */
  bit() {
    this.caughtPlayer = false;
    this.leave(this.mode === 'frenzy' ? 14 : 22);
  }

  leave(s) {
    this._frightN = 0; // (each time as long as the first)
    this.frighten(s, 'bite');
  }

  // ---- touch and sight

  _losBlocked(player) {
    const p = player || { x: this._px, y: this._py, z: this._pz };
    return blocked(this.cave, this.x, this.y, this.z, p.x, p.y, p.z, 1.2);
  }

  _detourOnce() {
    return false; // the net of places knows the ways round
  }

  _occlusion(dx, dy, dz, d, len) {
    this._occBy = null;
    const t = this.cave.ray(this.x, this.y, this.z, dx / d, dy / d, dz / d, len, 0);
    return t <= len ? t : Infinity;
  }

  _findSurface(px, py, pz, radius, o) {
    const d = this.cave.normal(px, py, pz, N);
    if (d >= radius || d <= -0.99) return Infinity;
    o.nx = N.x;
    o.ny = N.y;
    o.nz = N.z;
    o.x = px - N.x * d;
    o.y = py - N.y * d;
    o.z = pz - N.z * d;
    return d < 0 ? 0 : d;
  }

  _keepClear() {
    const r = this._minClear;
    for (let k = 0; k < 3; k++) {
      const d = this.cave.normal(this.x, this.y, this.z, N);
      if (d >= r) return;
      if (d < -0.35 && this.cave.dist(this._ox, this._oy, this._oz) > 0) {
        this.x = this._ox;
        this.y = this._oy;
        this.z = this._oz;
        continue;
      }
      const push = Math.min(r - d, 0.7);
      this.x += N.x * push;
      this.y += N.y * push;
      this.z += N.z * push;
      const vn = this.vx * N.x + this.vy * N.y + this.vz * N.z;
      if (vn < 0) {
        this.vx -= N.x * vn;
        this.vy -= N.y * vn;
        this.vz -= N.z * vn;
      }
    }
  }

  _clearAt(x, y, z) {
    return this.cave.dist(x, y, z) >= this._minClear * 0.9;
  }

  _clampToBounds() {}

  _rayWall(ox, oy, oz, az, max) {
    const t = this.cave.ray(ox, oy, oz, Math.cos(az), 0, Math.sin(az), max, 0);
    if (t > max || t < 0.05) return false;
    this._hit.t = t;
    this._hit.az = az;
    return true;
  }

  /** the way its body takes is a little shorter than its head's: where that would lead through an edge, it goes round it */
  _layCrumb(x, y, z, nx, ny, nz) {
    for (let k = 0; k < 5; k++) {
      const d = this.cave.normal(x, y, z, N);
      if (d >= 0.45) break;
      const m = Math.min(0.5 - d, 0.5);
      x += N.x * m;
      y += N.y * m;
      z += N.z * m;
    }
    super._layCrumb(x, y, z, nx, ny, nz);
  }

  /** each block of the body lies on the rock under it */
  _conformBody(dt) {
    dt *= Math.max(1, this.speed / 5); // (the faster it runs, the faster it has to give way to the rock)
    const B = this.body;
    const sp = B.spine;
    const up = B.up;
    const ke = 1 - Math.exp(-T.bodyRate * dt);
    const ku = 1 - Math.exp(-6 * dt);
    const lift = this._bodyLift;
    const bp = this._bpush;
    for (let i = 1; i < B.scale.length; i++) {
      const a = i * 3;
      let x = sp[a];
      let y = sp[a + 1];
      let z = sp[a + 2];
      const d = this.cave.normal(x, y, z, N);
      const want = this._hug * B.scale[i];
      let err = want - d;
      err = clamp(err, -0.6, 1.1) * (err > 0 ? 1 : this._stone[i]);
      const near = d < 4.5;
      lift[a] += ((near ? N.x * err : 0) - lift[a]) * ke;
      lift[a + 1] += ((near ? N.y * err : 0) - lift[a + 1]) * ke;
      lift[a + 2] += ((near ? N.z * err : 0) - lift[a + 2]) * ke;
      x += lift[a];
      y += lift[a + 1];
      z += lift[a + 2];
      const w = near ? (1 - smooth(want + 1, want + 3, d)) * this._stone[i] * ku : 0;
      up[a] += (N.x - up[a]) * w;
      up[a + 1] += (N.y - up[a + 1]) * w;
      up[a + 2] += (N.z - up[a + 2]) * w;
      const l = Math.hypot(up[a], up[a + 1], up[a + 2]) || 1;
      up[a] /= l;
      up[a + 1] /= l;
      up[a + 2] /= l;
      // never inside: what the easing has not done yet is done at once, up to a hand's breadth a frame
      const q = this.cave.normal(x, y, z, N);
      const r = T.bodyClear * SIZE * B.scale[i];
      const push = q < r ? Math.min(r - q, 0.9) : 0;
      const kp = 1 - Math.exp(-16 * dt);
      bp[a] += (N.x * push - bp[a]) * kp;
      bp[a + 1] += (N.y * push - bp[a + 1]) * kp;
      bp[a + 2] += (N.z * push - bp[a + 2]) * kp;
      sp[a] = x + bp[a];
      sp[a + 1] = y + bp[a + 1];
      sp[a + 2] = z + bp[a + 2];
    }
  }

  _findGrip(L) {
    const d = this.cave.normal(L.d.x, L.d.y, L.d.z, N);
    if (d > L.reach * 0.8 || d <= -0.99) return false;
    const x = L.d.x - N.x * d;
    const y = L.d.y - N.y * d;
    const z = L.d.z - N.z * d;
    if (Math.hypot(x - L.hip.x, y - L.hip.y, z - L.hip.z) > L.reach) return false;
    const j = 0.25;
    L.t.x = x + (this._rand() - 0.5) * j * (1 - Math.abs(N.x)) - N.x * 0.08;
    L.t.y = y + (this._rand() - 0.5) * j * (1 - Math.abs(N.y)) - N.y * 0.08;
    L.t.z = z + (this._rand() - 0.5) * j * (1 - Math.abs(N.z)) - N.z * 0.08;
    return true;
  }

  // ---- passing by

  /**
   * It crosses the rock in front of you and does not care: from one place out of your sight to another, with as much of the way as possible
   * where you look. `gaze` is a unit vector. False if there is no such way here (ask again a little later).
   */
  passNear(player, gaze, speed = 5) {
    const s = this._seekPass(player, gaze, speed);
    for (;;) {
      const r = s.next();
      if (r.done) return r.value;
    }
  }

  /** the same, a little in every picture: to look at every place round you and try two hundred ways takes as long as several of them. null: still looking */
  passSoon(player, gaze, speed = 5, ms = 1) {
    this._seek ||= this._seekPass({ ...player }, { ...gaze }, speed, player);
    const t = performance.now();
    do {
      const r = this._seek.next();
      if (!r.done) continue;
      this._seek = null;
      return r.value;
    } while (performance.now() - t < ms);
    return null;
  }

  /** now: where the one it is meant for is by the time a way has been found */
  *_seekPass(player, gaze, speed, now = player) {
    if (this.inPlay || this.parade) return false;
    const nav = this._nav;
    const seen = new Int8Array(nav.count); // 1 in sight, 2 in view, -1 hidden, 0 too far
    const hidden = [];
    for (let j = 0; j < nav.count; j++) {
      const x = nav.px[j] - player.x;
      const y = nav.py[j] - player.y;
      const z = nav.pz[j] - player.z;
      const l = Math.hypot(x, y, z);
      if (l > 42) continue;
      if (j % 16 === 0) yield;
      const out = !this._dark(player, j);
      const k = (x * gaze.x + y * gaze.y + z * gaze.z) / (l || 1);
      seen[j] = l < 4.8 ? -2 : out ? (l > 28 ? 0 : k > 0.62 ? 2 : 1) : -1;
      if (seen[j] === -1 && l > 9) hidden.push(j);
    }
    if (hidden.length < 2) return false;
    const buf = new Int32Array(768);
    let best = null;
    let most = 4.5;
    let tail = -1;
    for (let q = 0; q < 240 && most < 16; q++) {
      const a = hidden[Math.floor(this._rand() * hidden.length)];
      const b = hidden[Math.floor(this._rand() * hidden.length)];
      if (a === b || Math.hypot(nav.px[a] - nav.px[b], nav.py[a] - nav.py[b], nav.pz[a] - nav.pz[b]) < 10) continue;
      yield;
      const n = nav.findPath(a, b, buf);
      if (n < 5 || n > 44) continue;
      let c = 0;
      for (let i = 0; i < n; i++) c += seen[buf[i]] === 2 ? 2 : seen[buf[i]] === 1 ? 0.6 : seen[buf[i]] === -2 ? -4 : -0.2;
      if (c <= most) continue;
      const t = this._tailFor(player, a, buf[1]);
      if (t < 0) continue; // (it would be there all at once)
      most = c;
      tail = t;
      best = Array.from(buf.subarray(0, n));
    }
    if (!best || this.inPlay || this.parade) return false;
    if (now !== player && !this._dark(now, best[0])) return false; // (you have gone on, and would see it appear)
    const P = this._line(best);
    [this.x, this.y, this.z] = P[0];
    this.cave.normal(this.x, this.y, this.z, N);
    this.nx = N.x;
    this.ny = N.y;
    this.nz = N.z;
    const l = Math.hypot(P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]) || 1;
    this.hx = (P[2][0] - P[0][0]) / l;
    this.hy = (P[2][1] - P[0][1]) / l;
    this.hz = (P[2][2] - P[0][2]) / l;
    this.vx = this.hx * speed;
    this.vy = this.hy * speed;
    this.vz = this.hz * speed;
    this._layBody(this.hx, this.hy, this.hz, tail);
    this._run(P, speed, 'pass');
    return true;
  }

  /** where its tail can lie when its head is at `a` and you are to see nothing of it: -1 if nowhere */
  _tailFor(player, a, ahead) {
    const nav = this._nav;
    const long = this.berth;
    const { d, prev, order } = nav.tree(a, long + 5);
    const ok = new Uint8Array(nav.count);
    ok[a] = 1;
    for (const j of order) {
      if (prev[j] < 0 || !ok[prev[j]] || j === ahead) continue;
      ok[j] = this._dark(player, j) ? 1 : 0;
      if (ok[j] && d[j] >= long) return j;
    }
    return -1;
  }

  /** a way from place to place as a smooth line over the rock (from where it is now, if `here`) */
  _line(way, here = false) {
    const nav = this._nav;
    const W = way.map((j) => [nav.px[j], nav.py[j], nav.pz[j]]);
    if (here) {
      const me = [this.x, this.y, this.z];
      const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      while (W.length > 2 && far(me, W[1]) < far(W[0], W[1]) + 0.8) W.shift(); // (not back to the place it has just passed)
      W.unshift(me);
    }
    const P = [];
    const at = (i) => W[clamp(i, 0, W.length - 1)];
    const cr = (k, i, t) => {
      const [p0, p1, p2, p3] = [at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k]];
      return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
    };
    for (let i = 0; i < W.length - 1; i++) for (let t = 0; t < 1; t += 0.125) P.push([cr(0, i, t), cr(1, i, t), cr(2, i, t)]);
    const from = here ? 1 : 0;
    // it rides at its own height over the rock, whatever lies between two places
    for (const q of P.slice(from))
      for (let k = 0; k < 3; k++) {
        const d = this.cave.normal(q[0], q[1], q[2], N);
        const m = clamp(RIDE - d, -0.5, 0.8);
        q[0] += N.x * m;
        q[1] += N.y * m;
        q[2] += N.z * m;
      }
    for (let r = 0; r < 4; r++) for (let i = 1; i < P.length - 1; i++) for (let k = 0; k < 3; k++) P[i][k] = (P[i - 1][k] + 2 * P[i][k] + P[i + 1][k]) / 4;
    // where two places lie on either side of a hollow it does not fly across: that stretch sinks in, until it lies on the rock again
    const off = P.map((q) => this.cave.dist(q[0], q[1], q[2]) > RIDE + 0.5);
    for (let r = 0; r < 16 && off.includes(true); r++) {
      for (let i = Math.max(1, from); i < P.length - 1; i++) {
        if (!(off[i - 2] || off[i - 1] || off[i] || off[i + 1] || off[i + 2])) continue;
        const q = P[i];
        const m = clamp(RIDE - this.cave.normal(q[0], q[1], q[2], N), -0.4, 0.5);
        q[0] += N.x * m;
        q[1] += N.y * m;
        q[2] += N.z * m;
        for (let k = 0; k < 3; k++) q[k] = (P[i - 1][k] + 2 * q[k] + P[i + 1][k]) / 4;
      }
      // (it gets longer by that: new places in between)
      if (r % 4 === 3)
        for (let i = P.length - 1; i > 0; i--)
          if (Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]) > 0.8) {
            P.splice(i, 0, [0, 1, 2].map((k) => (P[i][k] + P[i - 1][k]) / 2));
            off.splice(i, 0, off[i] || off[i - 1]);
          }
    }
    // (the smoothing may have cut a corner)
    for (const q of P.slice(from))
      for (let k = 0; k < 4; k++) {
        const d = this.cave.normal(q[0], q[1], q[2], N);
        if (d >= this._minClear) break;
        for (const [e, n] of [[0, N.x], [1, N.y], [2, N.z]]) q[e] += n * (this._minClear - d);
      }
    return P;
  }

  // ---- led by hand (end.js)

  /** along a line through the air, whatever the rock says, its body straight behind it; where the line ends it stays */
  act(line, speed) {
    const [a, b] = [line[0], line[Math.min(3, line.length - 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
    [this.x, this.y, this.z] = a;
    [this.hx, this.hy, this.hz] = [0, 1, 2].map((k) => (b[k] - a[k]) / l);
    [this.vx, this.vy, this.vz] = [this.hx * speed, this.hy * speed, this.hz * speed];
    [this.nx, this.ny, this.nz] = [0, 1, 0];
    this.attack.phase = null;
    this._withdraw = null;
    this.inPlay = false;
    this._run(line, speed, 'act');
    this._layBody(this.hx, this.hy, this.hz);
    this._writeBodyFlags();
  }

  /** not here any more */
  gone() {
    this.parade = this.sighting = null;
    this.inPlay = false;
    this._setState('DORMANT');
    this._writeBodyFlags();
  }

  // ---- running

  /** along a line; then: 'pass' and 'off' end where you do not see it, 'hunt' goes on hunting */
  _run(line, speed, then) {
    this.parade = { line, i: 0, speed, from: then === 'pass' ? speed : Math.hypot(this.vx, this.vy, this.vz), t: 0, dark: 0, then };
    this.sighting = { x: this.x, y: this.y, z: this.z, dx: this.hx, dy: this.hy, dz: this.hz, span: 0, t: 0, duration: 1e9, dir: 1 }; // the views show it, the mind sleeps
    this.attack.phase = null;
    this.caveWay = null;
    this._setState('DISTANT');
  }

  /** the ways from where it is, without those that lead past your nose; cost(j, d, dark) says how good a place is, Infinity: not at all */
  _ways(p, max, cost) {
    const nav = this._nav;
    const from = nav.nearest(this.x, this.y, this.z, 9);
    if (from < 0) return null;
    const { d, prev, order } = nav.tree(from, max);
    const dark = new Float32Array(nav.count);
    const to = (j) => Math.hypot(nav.px[j] - p.x, nav.py[j] - p.y, nav.pz[j] - p.z);
    let best = -1;
    let bc = Infinity;
    for (const j of order) {
      const i = prev[j];
      if (i < 0) continue;
      const l = to(j);
      if (dark[i] < 0 || (l < 3.4 && l < to(i))) {
        dark[j] = -1;
        continue;
      }
      dark[j] = this._dark(p, j) ? dark[i] + d[j] - d[i] : 0;
      const c = cost(j, d[j], dark[j], l);
      if (c < bc) {
        bc = c;
        best = j;
      }
    }
    if (best < 0) return null;
    const way = [];
    for (let j = best; j >= 0; j = prev[j]) way.unshift(j);
    return way.length > 1 ? way : null;
  }

  /** up and away, to the nearest stretch of rock as long as itself of which you see nothing. If there is none: as far as it gets */
  _runOff(p) {
    const nav = this._nav;
    const up = (j) => nav.py[j] - this.y;
    const way = this._ways(p, 95, (j, d, dark, l) => (dark < this.berth || l < 12 ? Infinity : d - 0.7 * up(j) + this._rand() * 3)) || this._ways(p, 95, (j, d, dark, l) => (l < 20 ? Infinity : -l - 0.5 * up(j) - dark));
    if (!way) return false;
    this._run(this._line(way, true), BOLT, 'off');
    this._emit('creature:bolt', { x: this.x, y: this.y, z: this.z });
    return true;
  }

  /** round to a place about `want` m along the rock from you, out of sight, and from there it hunts on */
  _runTo(p, want) {
    const nav = this._nav;
    const at = nav.nearest(p.x, p.y, p.z, 14);
    if (at < 0) return false;
    const { d: far } = nav.tree(at, want * 2);
    const way = this._ways(p, 95, (j, d, dark) => (far[j] === Infinity || far[j] < want * 0.5 || d < 6 ? Infinity : Math.abs(far[j] - want) + 0.2 * d + (dark > 0 ? 0 : 12) + (nav.py[j] < p.y - 2 ? 8 : 0) + this._rand() * 5));
    if (!way) return false;
    this._run(this._line(way, true), BOLT, 'hunt');
    this._emit('creature:bolt', { x: this.x, y: this.y, z: this.z });
    return true;
  }

  /** the line is at its end */
  _arrived(dt, player) {
    const Q = this.parade;
    if (Q.then === 'hunt') {
      this.parade = this.sighting = null;
      this._stuck = 0;
      this._wdT = 0;
      this._wdD = this.distance;
      this._navLen = 0;
      this._setState('APPROACHING');
      this._writeBodyFlags();
      return;
    }
    // (asked a few times a second; while you see a hand's breadth of it, it is there)
    Q.ask = (Q.ask || 0) - dt;
    if (Q.ask > 0) return;
    Q.ask = 0.12;
    if (this.seenBy(player)) {
      Q.dark = 0;
      if (!(Q.wait > this._t) && !this._runOff(player)) Q.wait = this._t + 1;
      return;
    }
    if (++Q.dark < 3) return;
    if (Q.then === 'pass') this.sightingDone = true;
    this.parade = this.sighting = null;
    this._setState('DORMANT');
    this._placeFar(player);
    this._writeBodyFlags();
  }

  /**
   * Where the rock opens wide, its way leads a few metres through the air while its grip pulls it back: it would hang there for ever.
   * When it gets nowhere for a second it makes up its mind and crosses along the way it had planned.
   */
  caveCross(dt, player, x, y, z) {
    if (this.parade) return;
    const s = this.state;
    if (!this.inPlay || this.distance < 3.5 || !(s === 'PURSUING' || s === 'APPROACHING' || s === 'BURST' || s === 'RECOVERING')) {
      this.caveStill = 0;
      this.caveWay = null;
      return;
    }
    const nav = this._nav;
    if (!this.caveWay) {
      if (this.caveStill === undefined || Math.hypot(x - this.caveX, y - this.caveY, z - this.caveZ) > 0.9) this.caveStill = 0;
      if (this.caveStill === 0) [this.caveX, this.caveY, this.caveZ] = [x, y, z];
      this.caveStill += dt;
      if (this.caveStill < 1.1 || (s === 'RECOVERING' && this.caveStill < 4)) return;
      const a = nav.nearest(x, y, z, 9);
      const b = nav.nearest(player.x, player.y, player.z, 14);
      const buf = (this.caveBuf ||= new Int32Array(768));
      const n = a >= 0 && b >= 0 ? nav.findPath(a, b, buf) : 0;
      this.caveStill = 0;
      if (n < 2) return;
      this.caveWay = { n, i: 1, t: 0 };
    }
    const W = this.caveWay;
    W.t += dt;
    let go = 6.2 * Math.min(1, W.t * 3) * dt;
    while (go > 0 && W.i < W.n) {
      const j = this.caveBuf[W.i];
      const dx = nav.px[j] - x;
      const dy = nav.py[j] - y;
      const dz = nav.pz[j] - z;
      const l = Math.hypot(dx, dy, dz);
      if (l < go + 0.3) {
        W.i++;
        continue;
      }
      x += (dx / l) * go;
      y += (dy / l) * go;
      z += (dz / l) * go;
      this.vx = (dx / l) * 6.2;
      this.vy = (dy / l) * 6.2;
      this.vz = (dz / l) * 6.2;
      go = 0;
    }
    this.x = x;
    this.y = y;
    this.z = z;
    this._keepClear();
    if (W.t > 2.2 || W.i >= W.n) this.caveWay = null;
  }

  update(dt, player, time) {
    this._live(dt, player, time);
    if (!(dt > 0)) return;
    // how fast the middle of it goes along its own way, and how many rounds its legs have gone through (mason-legs.js)
    const sp = this.body.spine;
    const o = 18;
    const P = (this._mid ||= { x: sp[o], y: sp[o + 1], z: sp[o + 2] });
    const dx = sp[o] - P.x;
    const dy = sp[o + 1] - P.y;
    const dz = sp[o + 2] - P.z;
    [P.x, P.y, P.z] = [sp[o], sp[o + 1], sp[o + 2]];
    const fx = sp[o - 3] - sp[o + 3];
    const fy = sp[o - 2] - sp[o + 4];
    const fz = sp[o - 1] - sp[o + 5];
    const go = (dx * fx + dy * fy + dz * fz) / (Math.hypot(fx, fy, fz) || 1);
    if (Math.abs(go) > 2) return; // (it has been put somewhere else)
    this.walk += (go / dt - this.walk) * (1 - Math.exp(-dt * 12));
    this.gait += Math.abs(go) / pace(Math.abs(this.walk)).round;
  }

  /** it goes in pulls: its front legs haul, left, right (on the whole it is as fast as without) */
  heave() {
    const a = 0.3 * clamp(1 - (Math.abs(this.walk) - 2.5) / 8, 0, 1);
    return (1 + a * Math.cos(4 * Math.PI * (this.gait - 0.16))) / Math.sqrt(1 - a * a);
  }

  _live(dt, player, time) {
    if (!this.parade) {
      // it has bitten, or it is hurt: it starts back, and then it is off
      if (this._withdraw && this._withdrawT > 1.5) this._withdrawT = 1e3;
      const { x, y, z } = this;
      const walks = (this.state === 'PURSUING' || this.state === 'APPROACHING') && !this.attack.phase && dt > 0;
      super.update(walks ? Math.min(dt, 0.1) * this.heave() : dt, player, time);
      if (dt > 0) this.caveCross(Math.min(dt, 0.1), player, x, y, z);
      return;
    }
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    const Q = this.parade;
    this._bodyDt = dt;
    this._t += dt;
    this.time = time;
    Q.t += dt;
    const at = this.gaze || player; // (what it looks at when it stands still)
    this._px = at.x;
    this._py = at.y;
    this._pz = at.z;
    this._pvx = this._pvy = this._pvz = 0;
    // in spurts, like an insect
    Q.pace = (Q.pace ?? 1) + ((Q.halt ? 0 : 1) - (Q.pace ?? 1)) * (1 - Math.exp(-dt * (Q.halt ? 9 : 2.5)));
    if (Q.halt && Q.pace < 0.03) Q.pace = 0;
    const v = this.heave() * Q.pace * (Q.speed === BOLT ? Q.from + (BOLT - Q.from) * smooth(0, 0.55, Q.t) : Q.speed * (0.8 + 0.45 * Math.sin(Q.t * 1.7) * Math.sin(Q.t * 0.6 + 1)));
    let go = v * dt;
    this._ox = this.x;
    this._oy = this.y;
    this._oz = this.z;
    while (go > 0 && Q.i < Q.line.length) {
      const q = Q.line[Q.i];
      const dx = q[0] - this.x;
      const dy = q[1] - this.y;
      const dz = q[2] - this.z;
      const l = Math.hypot(dx, dy, dz);
      if (l <= go) {
        Q.i++;
        [this.x, this.y, this.z] = q;
        go -= l;
        continue;
      }
      this.x += (dx / l) * go;
      this.y += (dy / l) * go;
      this.z += (dz / l) * go;
      go = 0;
    }
    const k = 1 - Math.exp(-dt * 6);
    this.vx += ((this.x - this._ox) / dt - this.vx) * k;
    this.vy += ((this.y - this._oy) / dt - this.vy) * k;
    this.vz += ((this.z - this._oz) / dt - this.vz) * k;
    this.cave.normal(this.x, this.y, this.z, N);
    if (Q.then === 'act') [N.x, N.y, N.z] = [0, 1, 0]; // (the right way up, even close under a roof)
    this.nx += (N.x - this.nx) * k;
    this.ny += (N.y - this.ny) * k;
    this.nz += (N.z - this.nz) * k;
    const nl = Math.hypot(this.nx, this.ny, this.nz) || 1;
    this.nx /= nl;
    this.ny /= nl;
    this.nz /= nl;
    this.onSurface = true;
    if (Q.then !== 'act') this._keepClear();
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    this.distance = Math.hypot(player.x - this.x, player.y - this.y, player.z - this.z);
    this.stateTime += dt;
    this._stepCd -= dt;
    this._updateHeading(dt);
    this._neck = 0;
    this._updateTrail();
    this._updateSpine();
    this._updateLimbs(dt, player);
    this._updateCrown(dt);
    this._updateAudio(player);
    this._writeBodyFlags();
    if (Q.i >= Q.line.length && !Q.halt) Q.then === 'act' ? (Q.halt = true) : this._arrived(dt, player);
  }
}
