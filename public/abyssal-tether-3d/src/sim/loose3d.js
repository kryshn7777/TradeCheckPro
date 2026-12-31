/* THE LANTERN — sim/loose3d.js
 * LOOSE_OBJECTS.md: things with a weight. Crates, barrels, urns, blocks (looseKinds.js) that lie about the levels, that a tether hauls
 * (sim/tethers3d.js calls pull), a blast throws, you walk aside, and the Mason scatters, or picks up and throws at you (sim/masonThrow.js).
 *
 * Rigid bodies: boxes and drums (a true rim: a barrel on its side rolls), sequential impulses with friction and a little bounce, a positional
 * pass for what overlaps, and sleep: what lies still costs nothing. They meet the level's boxes, each other, you (you push them, they do not
 * stop you) and the Mason (it is far heavier than any of them). Only what is within `range` of you moves.
 *
 *   new Loose3D(bus)   .load(level, list)   .step(dt, ctx)      ctx {x, y, z, vx, vy, vz, alive, creature}
 *   raycast / toLocal / toWorld / alive / pull                  what sim/tethers3d.js wants of `loose`
 *   blast(x, y, z, r, power)   knock(id, x, y, z, ix, iy, iz)   throwBody(id, vx, vy, vz, by)   grip(id, x, y, z)   release(id)
 * Events: 'loose:hit' {id, kind, sound, kg, speed, x, y, z, on}    it struck stone / another body
 *         'loose:mason' {id, kind, sound, kg, speed, x, y, z}      one you flung struck the Mason
 *         'loose:player' {id, kind, kg, speed, x, y, z}            one the Mason threw struck you
 * Pure (no three.js, no DOM), deterministic, no allocation per frame once warm.
 */
import { CONFIG } from './config3d.js';
import { LOOSE_KINDS } from './looseKinds.js';

export const LOOSE = Object.freeze({
  range: 34, // m around you: farther things stand still
  sub: 1 / 100, // s, the longest substep
  maxSpeed: 27, // m/s
  slop: 0.006, // m of overlap that is left alone
  iterations: 7,
  roll: 2.6, // rad/s2: how fast a rolling drum runs down
  sleepV: 0.09,
  sleepW: 0.22,
  sleepT: 0.45, // s that still before it sleeps
  bounce: 0.16,
  bounceMin: 1.4, // m/s: slower than this it does not bounce at all
  mu: Object.freeze({ wood: 0.55, iron: 0.42, stone: 0.68 }),
  pull: 6200, // N a taut tether pulls with
  haulV: 13.5, // m/s: as fast as a hauled one comes
  ropeV: 5, // m/s: what a rope that is merely taut gives back
  yours: 4, // s a thing you flung counts as yours
  hurtV: 5.5, // m/s against the Mason ...
  hurtP: 130, // ... and kg m/s: enough to hurt it
  hitV: 6, // m/s against you: a throw that lands
  gone: 75, // m below you: it is gone
  push: 60, // kg: how heavy you are to them
});

const G = CONFIG.physics && CONFIG.physics.gravity ? CONFIG.physics.gravity : 13.5;
const abs = Math.abs;
const MAXC = 220;

/** Points that stand for a box: its corners and the middle of its faces. A drum: two rims of six. */
function hullOf(k) {
  const p = [];
  if (k.shape === 'drum') {
    const r = (k.hx + k.hz) / 2;
    for (const y of [-k.hy, k.hy]) for (let i = 0; i < 6; i++) p.push(r * Math.cos((i * Math.PI) / 3), y, r * Math.sin((i * Math.PI) / 3));
  } else {
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) p.push(x * k.hx, y * k.hy, z * k.hz);
    for (const s of [-1, 1]) p.push(s * k.hx, 0, 0, 0, s * k.hy, 0, 0, 0, s * k.hz);
  }
  return new Float32Array(p);
}
const HULLS = {};

class Body {
  constructor(id, row) {
    const k = LOOSE_KINDS[row[0]];
    this.id = id;
    this.kind = row[0];
    this.k = k;
    this.drum = k.shape === 'drum';
    this.r = this.drum ? (k.hx + k.hz) / 2 : 0;
    this.hx = this.drum ? this.r : k.hx;
    this.hy = k.hy;
    this.hz = this.drum ? this.r : k.hz;
    this.rad = Math.sqrt(this.hx * this.hx + this.hy * this.hy + this.hz * this.hz);
    this.hull = HULLS[row[0]] || (HULLS[row[0]] = hullOf(k));
    this.im = 1 / k.kg;
    const X = this.hx * this.hx;
    const Y = this.hy * this.hy;
    const Z = this.hz * this.hz;
    const t = this.drum ? 3 * X + 4 * Y : 0; // 12 I / m of a drum about x, z (its half height is hy)
    this.ix = this.drum ? (12 * this.im) / t : (3 * this.im) / (Y + Z);
    this.iy = this.drum ? (2 * this.im) / X : (3 * this.im) / (X + Z);
    this.iz = this.drum ? this.ix : (3 * this.im) / (X + Y);
    this.mu = LOOSE.mu[k.sound] || 0.5;
    this.home = row;
    this.R = new Float64Array(9);
    this.near = []; // the level's boxes around it
    this.reset();
  }

  reset() {
    const w = this.home;
    this.x = w[1];
    this.y = w[2];
    this.z = w[3];
    const a = (w[4] || 0) / 2;
    const b = (w[5] || 0) / 2; // laid over (about its own x)
    // yaw * pitch
    this.qw = Math.cos(a) * Math.cos(b);
    this.qx = Math.cos(a) * Math.sin(b);
    this.qy = Math.sin(a) * Math.cos(b);
    this.qz = -Math.sin(a) * Math.sin(b);
    this.vx = this.vy = this.vz = this.wx = this.wy = this.wz = 0;
    this.asleep = true;
    this.still = 0;
    this.gone = false;
    this.by = '';
    this.byT = 0;
    this.gripped = false;
    this.gx = this.gy = this.gz = 0;
    this.hitT = 0;
    this.strikeT = 0;
    this.floor = null; // what it lies on
    this.rev = (this.rev | 0) + 1; // changes whenever it has moved (the view)
    this.rot();
  }

  rot() {
    const { qx, qy, qz, qw, R } = this;
    R[0] = 1 - 2 * (qy * qy + qz * qz);
    R[1] = 2 * (qx * qy - qz * qw);
    R[2] = 2 * (qx * qz + qy * qw);
    R[3] = 2 * (qx * qy + qz * qw);
    R[4] = 1 - 2 * (qx * qx + qz * qz);
    R[5] = 2 * (qy * qz - qx * qw);
    R[6] = 2 * (qx * qz - qy * qw);
    R[7] = 2 * (qy * qz + qx * qw);
    R[8] = 1 - 2 * (qx * qx + qy * qy);
  }

  wake() {
    if (this.gone) return;
    this.asleep = false;
    this.still = 0;
  }

  /** How far from its middle its surface lies along the unit direction (world). */
  exit(dx, dy, dz) {
    const R = this.R;
    const lx = abs(R[0] * dx + R[3] * dy + R[6] * dz);
    const ly = abs(R[1] * dx + R[4] * dy + R[7] * dz);
    const lz = abs(R[2] * dx + R[5] * dy + R[8] * dz);
    const ty = this.hy / (ly || 1e-9);
    if (this.drum) return Math.min(ty, this.r / Math.max(1e-9, Math.sqrt(lx * lx + lz * lz)));
    return Math.min(ty, this.hx / (lx || 1e-9), this.hz / (lz || 1e-9));
  }

  /** The impulse (ix, iy, iz) at the point (px, py, pz). */
  push(px, py, pz, ix, iy, iz) {
    const im = this.gripped ? 0 : this.im;
    this.vx += ix * im;
    this.vy += iy * im;
    this.vz += iz * im;
    const rx = px - this.x;
    const ry = py - this.y;
    const rz = pz - this.z;
    this.spin(ry * iz - rz * iy, rz * ix - rx * iz, rx * iy - ry * ix);
  }

  /** The angular impulse (tx, ty, tz). */
  spin(tx, ty, tz) {
    const R = this.R;
    const a = (R[0] * tx + R[3] * ty + R[6] * tz) * this.ix;
    const b = (R[1] * tx + R[4] * ty + R[7] * tz) * this.iy;
    const c = (R[2] * tx + R[5] * ty + R[8] * tz) * this.iz;
    this.wx += R[0] * a + R[1] * b + R[2] * c;
    this.wy += R[3] * a + R[4] * b + R[5] * c;
    this.wz += R[6] * a + R[7] * b + R[8] * c;
  }

  /** 1 / the mass a push along (nx, ny, nz) at the offset (rx, ry, rz) feels. */
  give(rx, ry, rz, nx, ny, nz) {
    const R = this.R;
    const tx = ry * nz - rz * ny;
    const ty = rz * nx - rx * nz;
    const tz = rx * ny - ry * nx;
    const a = R[0] * tx + R[3] * ty + R[6] * tz;
    const b = R[1] * tx + R[4] * ty + R[7] * tz;
    const c = R[2] * tx + R[5] * ty + R[8] * tz;
    return (this.gripped ? 0 : this.im) + a * a * this.ix + b * b * this.iy + c * c * this.iz;
  }

  turn(h) {
    const { wx, wy, wz, qx, qy, qz, qw } = this;
    const k = 0.5 * h;
    let x = qx + k * (wx * qw + wy * qz - wz * qy);
    let y = qy + k * (wy * qw + wz * qx - wx * qz);
    let z = qz + k * (wz * qw + wx * qy - wy * qx);
    let w = qw - k * (wx * qx + wy * qy + wz * qz);
    const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    this.qx = x *= l;
    this.qy = y *= l;
    this.qz = z *= l;
    this.qw = w *= l;
    this.rot();
  }
}

const makeContact = () => ({ a: null, b: null, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, depth: 0, vx: 0, vy: 0, vz: 0, jn: 0, jx: 0, jy: 0, jz: 0, kn: 0, kt: 0, mu: 0, want: 0, cap: 0, what: 0 });

export class Loose3D {
  constructor(bus) {
    this.bus = bus || null;
    this.level = null;
    this.list = [];
    this.contacts = [];
    this.nc = 0;
    this._near = [];
    this._nearT = 0;
    this._ev = { id: 0, kind: '', sound: '', kg: 0, speed: 0, x: 0, y: 0, z: 0, on: '' };
    this._t = { n: 0, nx: 0, ny: 0, nz: 0, d: 0 };
    this._spine = null; // where the Mason's blocks were a frame ago
    this._spineOk = false;
    this._masonT = 0;
    this.stats = { awake: 0, near: 0, contacts: 0, hits: 0, masonHits: 0, playerHits: 0, thrown: 0 };
  }

  load(level, list) {
    this.level = level || null;
    this.list = (list || []).filter((r) => LOOSE_KINDS[r[0]]).map((r, i) => new Body(i, r));
    this._near.length = 0;
    this._nearT = 0;
    this._spineOk = false;
  }

  reset() {
    for (const b of this.list) b.reset();
    this._nearT = 0;
    this._spineOk = false;
    this._masonT = 0;
  }

  get count() {
    return this.list.length;
  }

  _emit(type, p) {
    if (this.bus && typeof this.bus.emit === 'function') this.bus.emit(type, p);
  }

  _event(type, b, speed, x, y, z, on) {
    const e = this._ev;
    e.id = b.id;
    e.kind = b.kind;
    e.sound = b.k.sound;
    e.kg = b.k.kg;
    e.speed = speed;
    e.x = x;
    e.y = y;
    e.z = z;
    e.on = on;
    this._emit(type, e);
  }

  // ---- for the tethers ------------------------------------------------------------------------------------------------------------

  alive(id) {
    const b = this.list[id];
    return !!b && !b.gone;
  }

  toLocal(id, x, y, z, out) {
    const b = this.list[id];
    const R = b.R;
    x -= b.x;
    y -= b.y;
    z -= b.z;
    out.x = R[0] * x + R[3] * y + R[6] * z;
    out.y = R[1] * x + R[4] * y + R[7] * z;
    out.z = R[2] * x + R[5] * y + R[8] * z;
    return out;
  }

  toWorld(id, x, y, z, out) {
    const b = this.list[id];
    const R = b.R;
    out.x = b.x + R[0] * x + R[1] * y + R[2] * z;
    out.y = b.y + R[3] * x + R[4] * y + R[5] * z;
    out.z = b.z + R[6] * x + R[7] * y + R[8] * z;
    return out;
  }

  /** The nearest body the ray (unit direction) meets within `range`: its id, -1 none; `hit` {t, x, y, z, nx, ny, nz}. */
  raycast(ox, oy, oz, dx, dy, dz, range, hit) {
    let best = -1;
    let bt = range;
    for (const b of this.list) {
      if (b.gone) continue;
      const cx = b.x - ox;
      const cy = b.y - oy;
      const cz = b.z - oz;
      const along = cx * dx + cy * dy + cz * dz;
      if (along < -b.rad || along - b.rad > bt) continue;
      if (cx * cx + cy * cy + cz * cz - along * along > b.rad * b.rad) continue;
      const R = b.R;
      let t0 = 0;
      let t1 = bt;
      let ax = -1;
      let sg = 0;
      for (let i = 0; i < 3 && t0 <= t1; i++) {
        const o = -(R[i] * cx + R[3 + i] * cy + R[6 + i] * cz);
        const d = R[i] * dx + R[3 + i] * dy + R[6 + i] * dz;
        const h = i === 0 ? b.hx : i === 1 ? b.hy : b.hz;
        if (abs(d) < 1e-9) {
          if (abs(o) > h) t1 = -1;
          continue;
        }
        let a = (-h - o) / d;
        let c = (h - o) / d;
        if (a > c) [a, c] = [c, a];
        if (a > t0) {
          t0 = a;
          ax = i;
          sg = d > 0 ? -1 : 1;
        }
        if (c < t1) t1 = c;
      }
      if (t0 > t1 || ax < 0 || t0 >= bt) continue;
      bt = t0;
      best = b.id;
      hit.nx = R[ax] * sg;
      hit.ny = R[3 + ax] * sg;
      hit.nz = R[6 + ax] * sg;
    }
    if (best >= 0) {
      hit.t = bt;
      hit.x = ox + dx * bt;
      hit.y = oy + dy * bt;
      hit.z = oz + dz * bt;
    }
    return best;
  }

  /** A taut rope at (x, y, z) pulls along (dx, dy, dz): `over` m too long; hauled, it comes flying. */
  pull(id, x, y, z, dx, dy, dz, over, dt, haul) {
    const b = this.list[id];
    if (!b || b.gone || !(over > 0)) return;
    b.wake();
    b.by = 'you';
    b.byT = LOOSE.yours;
    const rx = x - b.x;
    const ry = y - b.y;
    const rz = z - b.z;
    const v = (b.vx + b.wy * rz - b.wz * ry) * dx + (b.vy + b.wz * rx - b.wx * rz) * dy + (b.vz + b.wx * ry - b.wy * rx) * dz;
    const want = haul ? Math.min(LOOSE.haulV, 5 + over * 14) : Math.min(LOOSE.ropeV, over * 9);
    if (v >= want) return;
    // (most of it at its middle: a hook in a corner would only set it spinning)
    let j = (want - v) / (b.im * 1.25);
    const cap = LOOSE.pull * dt + (dy > 0 ? (b.k.kg * G * dt * dy) : 0);
    if (j > cap) j = cap;
    b.vx += dx * j * b.im * 0.8;
    b.vy += dy * j * b.im * 0.8;
    b.vz += dz * j * b.im * 0.8;
    b.push(x, y, z, dx * j * 0.2, dy * j * 0.2, dz * j * 0.2);
    const d = Math.exp(-dt * 2.2);
    b.wx *= d;
    b.wy *= d;
    b.wz *= d;
  }

  // ---- what else moves them -------------------------------------------------------------------------------------------------------

  /** A blast: everything within r metres is thrown away from it. Returns how many. */
  blast(x, y, z, r, power, by = 'you') {
    let n = 0;
    for (const b of this.list) {
      if (b.gone || b.gripped) continue;
      const dx = b.x - x;
      const dy = b.y - y;
      const dz = b.z - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > r) continue;
      if (this.level && this.level.segmentBlocked && d > 0.6 && this.level.segmentBlocked(x, y + 0.2, z, b.x, b.y + 0.1, b.z, 0.3)) continue;
      const k = power * (1 - d / r) * Math.max(0.3, Math.min(1.5, 45 / b.k.kg));
      const i = 1 / Math.max(0.2, d);
      b.wake();
      b.vx += dx * i * k;
      b.vy += Math.max(0.25, dy * i + 0.45) * k;
      b.vz += dz * i * k;
      // (which way it tumbles: from where it stands, never by chance)
      b.wx += Math.sin(b.x * 3.1 + b.id) * k * 0.7;
      b.wy += Math.sin(b.z * 2.3 + b.id * 2) * k * 0.4;
      b.wz += Math.sin(b.y * 1.7 + b.id * 3) * k * 0.7;
      b.by = by;
      b.byT = LOOSE.yours;
      n++;
    }
    return n;
  }

  /** The impulse (N s) at a point (a round, a blow). */
  knock(id, x, y, z, ix, iy, iz, by = 'you') {
    const b = this.list[id];
    if (!b || b.gone) return;
    b.wake();
    b.push(x, y, z, ix, iy, iz);
    b.by = by;
    b.byT = LOOSE.yours;
  }

  throwBody(id, vx, vy, vz, by) {
    const b = this.list[id];
    if (!b || b.gone) return;
    b.gripped = false;
    b.wake();
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.wx = Math.sin(b.id * 2.1) * 5;
    b.wy = Math.sin(b.id * 3.7) * 3;
    b.wz = Math.sin(b.id * 5.3 + 1) * 5;
    b.by = by || '';
    b.byT = LOOSE.yours;
    this.stats.thrown++;
  }

  /** Held at (x, y, z): it follows, and hangs there. */
  grip(id, x, y, z) {
    const b = this.list[id];
    if (!b || b.gone) return false;
    b.gripped = true;
    b.gx = x;
    b.gy = y;
    b.gz = z;
    b.wake();
    return true;
  }

  release(id) {
    const b = this.list[id];
    if (b) b.gripped = false;
  }

  // ---- the step -------------------------------------------------------------------------------------------------------------------

  step(dt, ctx) {
    if (!(dt > 0) || !this.level || !this.list.length) return;
    if (dt > 0.06) dt = 0.06;
    this._nearT -= dt;
    if (this._masonT > 0) this._masonT -= dt;
    const N = this._near;
    if (this._nearT <= 0) {
      this._nearT = 0.3;
      N.length = 0;
      const R = LOOSE.range * LOOSE.range;
      for (const b of this.list) {
        if (b.gone) continue;
        const dx = b.x - ctx.x;
        const dy = b.y - ctx.y;
        const dz = b.z - ctx.z;
        if (dx * dx + dy * dy + dz * dz < R || b.gripped) {
          N.push(b);
          // the floor it lay on has given way
          if (b.asleep && b.floor && b.floor.active === false) b.wake();
        } else if (dy < -LOOSE.gone && !b.asleep) b.gone = true;
      }
    }
    const spine = this._mason(ctx.creature, dt);
    let awake = 0;
    for (const b of N) {
      if (b.byT > 0 && (b.byT -= dt) <= 0) b.by = '';
      if (b.hitT > 0) b.hitT -= dt;
      if (b.strikeT > 0) b.strikeT -= dt;
      if (b.asleep && ((spine && this._masonNear(b, spine)) || this._youNear(b, ctx))) b.wake();
      if (b.asleep || b.gone) continue;
      awake++;
      const m = b.rad + 0.05 + (abs(b.vx) + abs(b.vy) + abs(b.vz)) * dt + 0.1;
      this.level.querySolids(b.x - m, b.y - m, b.z - m, b.x + m, b.y + m, b.z + m, b.near);
    }
    this.stats.near = N.length;
    this.stats.awake = awake;
    if (awake) {
      const n = Math.max(1, Math.ceil(dt / LOOSE.sub - 1e-6));
      const h = dt / n;
      for (let i = 0; i < n; i++) this._sub(h, N, ctx, spine);
      for (const b of N) if (!b.asleep) this._settle(b, dt, ctx);
    }
  }

  _settle(b, dt, ctx) {
    b.rev++;
    if (!isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz + b.qw + b.wx)) {
      b.reset();
      return;
    }
    if (b.y < ctx.y - LOOSE.gone) {
      b.gone = true;
      return;
    }
    if (b.drum && b.touch) {
      // stone is not smooth: what rolls runs down
      const l = Math.sqrt(b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
      const k = l > 1e-6 ? Math.max(0, l - LOOSE.roll * dt) / l : 0;
      b.wx *= k;
      b.wy *= k;
      b.wz *= k;
    }
    const v = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
    const w = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz;
    if (!b.gripped && b.touch && v < LOOSE.sleepV * LOOSE.sleepV && w < LOOSE.sleepW * LOOSE.sleepW) {
      b.still += dt;
      if (b.still > LOOSE.sleepT) {
        b.asleep = true;
        b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
        b.by = '';
      }
    } else b.still = 0;
  }

  /** The Mason's front blocks with their speed: a flat list [x, y, z, r, vx, vy, vz] x n (null: not here). */
  _mason(c, dt) {
    if (!c || c.isNull || !c.active || !c.inPlay || !c.body || c.body.visible === false) {
      this._spineOk = false;
      return null;
    }
    const sp = c.body.spine;
    const n = Math.min(12, (sp.length / 3) | 0);
    const S = this._spine || (this._spine = new Float64Array(12 * 7));
    const s = c._scale || 1;
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      const x = sp[i * 3];
      const y = sp[i * 3 + 1];
      const z = sp[i * 3 + 2];
      let vx = 0;
      let vy = 0;
      let vz = 0;
      if (this._spineOk) {
        vx = (x - S[o]) / dt;
        vy = (y - S[o + 1]) / dt;
        vz = (z - S[o + 2]) / dt;
        const v = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const k = v > 40 ? 0 : v > 16 ? 16 / v : 1; // (moved elsewhere by the director: no speed)
        vx *= k;
        vy *= k;
        vz *= k;
      }
      S[o] = x;
      S[o + 1] = y;
      S[o + 2] = z;
      S[o + 3] = 0.62 * (c.body.scale ? c.body.scale[i] : 1) * s;
      S[o + 4] = vx;
      S[o + 5] = vy;
      S[o + 6] = vz;
    }
    this._spineN = n;
    this._spineOk = true;
    return S;
  }

  _masonNear(b, S) {
    for (let i = 0; i < this._spineN; i++) {
      const o = i * 7;
      const dx = b.x - S[o];
      const dy = b.y - S[o + 1];
      const dz = b.z - S[o + 2];
      const r = b.rad + S[o + 3];
      if (dx * dx + dy * dy + dz * dz < r * r) return true;
    }
    return false;
  }

  _youNear(b, ctx) {
    if (!ctx.alive) return false;
    const dx = b.x - ctx.x;
    const dz = b.z - ctx.z;
    const r = b.rad + 0.36;
    return dx * dx + dz * dz < r * r && b.y > ctx.y - 0.5 - b.rad && b.y < ctx.y + 1.5 + b.rad;
  }

  _contact(a, b, x, y, z, nx, ny, nz, depth, what) {
    if (this.nc >= MAXC) return null;
    const c = this.contacts[this.nc] || (this.contacts[this.nc] = makeContact());
    this.nc++;
    c.a = a;
    c.b = b;
    c.x = x;
    c.y = y;
    c.z = z;
    c.nx = nx;
    c.ny = ny;
    c.nz = nz;
    c.depth = depth;
    c.what = what; // 0 stone, 1 a body, 2 the Mason, 3 you
    c.vx = c.vy = c.vz = 0;
    c.jn = c.jx = c.jy = c.jz = 0;
    c.mu = b ? (a.mu + b.mu) / 2 : what === 3 ? 0.15 : a.mu;
    c.cap = 0;
    return c;
  }

  _sub(h, N, ctx, spine) {
    this.nc = 0;
    for (const b of N) {
      if (b.asleep || b.gone) continue;
      b.touch = false;
      if (b.gripped) {
        const k = 14;
        b.vx = (b.gx - b.x) * k;
        b.vy = (b.gy - b.y) * k;
        b.vz = (b.gz - b.z) * k;
        const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
        if (v > 12) {
          b.vx *= 12 / v;
          b.vy *= 12 / v;
          b.vz *= 12 / v;
        }
        b.wx *= 0.98;
        b.wy *= 0.98;
        b.wz *= 0.98;
      } else {
        b.vy -= G * h;
        const d = 1 - 0.05 * h;
        const e = 1 - (b.drum ? 0.7 : 0.9) * h;
        b.vx *= d;
        b.vy *= d;
        b.vz *= d;
        b.wx *= e;
        b.wy *= e;
        b.wz *= e;
        const v2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
        if (v2 > LOOSE.maxSpeed * LOOSE.maxSpeed) {
          const k = LOOSE.maxSpeed / Math.sqrt(v2);
          b.vx *= k;
          b.vy *= k;
          b.vz *= k;
        }
      }
      if (!b.gripped) this._stone(b);
      if (ctx.alive) this._you(b, ctx);
      if (spine && !b.gripped && b.by !== 'mason') this._it(b, spine);
    }
    // each other
    for (let i = 0; i < N.length; i++) {
      const a = N[i];
      if (a.gone) continue;
      for (let j = i + 1; j < N.length; j++) {
        const b = N[j];
        if (b.gone || (a.asleep && b.asleep)) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dz = a.z - b.z;
        const r = a.rad + b.rad;
        if (dx * dx + dy * dy + dz * dz < r * r) this._pair(a, b);
      }
    }
    this._solve(h);
    for (const b of N) {
      if (b.asleep || b.gone) continue;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.z += b.vz * h;
      b.turn(h);
    }
    this._separate();
  }

  /** Against the level's boxes. */
  _stone(b) {
    const H = b.hull;
    const R = b.R;
    for (const s of b.near) {
      if (s.active === false) continue;
      // which of its faces the body's middle is before
      const ox = b.x < s.minX ? -1 : b.x > s.maxX ? 1 : 0;
      const oy = b.y < s.minY ? -1 : b.y > s.maxY ? 1 : 0;
      const oz = b.z < s.minZ ? -1 : b.z > s.maxZ ? 1 : 0;
      const n = abs(ox) + abs(oy) + abs(oz);
      const all = n === 0; // its middle is in the stone: the shortest way out
      const qx = ox < 0 ? s.minX : ox > 0 ? s.maxX : b.x;
      const qy = oy < 0 ? s.minY : oy > 0 ? s.maxY : b.y;
      const qz = oz < 0 ? s.minZ : oz > 0 ? s.maxZ : b.z;
      if (!all) {
        // the point of the box nearest its middle: a ledge's edge under a crate, a post
        let dx = b.x - qx;
        let dy = b.y - qy;
        let dz = b.z - qz;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > b.rad + 0.02) continue;
        dx /= d;
        dy /= d;
        dz /= d;
        const depth = b.exit(-dx, -dy, -dz) - d;
        if (depth > 0) this._touch(b, s, qx, qy, qz, dx, dy, dz, depth);
        if (n === 1 && b.drum) {
          // the lowest point of either rim, exactly: it rolls
          const lx = R[0] * dx + R[3] * dy + R[6] * dz;
          const lz = R[2] * dx + R[5] * dy + R[8] * dz;
          const l = Math.sqrt(lx * lx + lz * lz);
          if (l > 0.12) {
            const ux = (-lx / l) * b.r;
            const uz = (-lz / l) * b.r;
            for (let e = -1; e <= 1; e += 2) this._point(b, s, ux, e * b.hy, uz, ox, oy, oz, false);
            if (l > 0.96) continue;
          }
        }
      }
      for (let i = 0; i < H.length; i += 3) this._point(b, s, H[i], H[i + 1], H[i + 2], ox, oy, oz, all);
    }
  }

  /** A point of the body (its own axes) in the box `s`? Out through the face its middle is before. */
  _point(b, s, lx, ly, lz, ox, oy, oz, all) {
    const R = b.R;
    const x = b.x + R[0] * lx + R[1] * ly + R[2] * lz;
    if (x <= s.minX || x >= s.maxX) return;
    const y = b.y + R[3] * lx + R[4] * ly + R[5] * lz;
    if (y <= s.minY || y >= s.maxY) return;
    const z = b.z + R[6] * lx + R[7] * ly + R[8] * lz;
    if (z <= s.minZ || z >= s.maxZ) return;
    let d = Infinity;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    if (ox < 0 || all) (d = x - s.minX), (nx = -1);
    if ((ox > 0 || all) && s.maxX - x < d) (d = s.maxX - x), (nx = 1);
    if ((oy < 0 || all) && y - s.minY < d) (d = y - s.minY), (nx = 0), (ny = -1);
    if ((oy > 0 || all) && s.maxY - y < d) (d = s.maxY - y), (nx = 0), (ny = 1);
    if ((oz < 0 || all) && z - s.minZ < d) (d = z - s.minZ), (nx = ny = 0), (nz = -1);
    if ((oz > 0 || all) && s.maxZ - z < d) (d = s.maxZ - z), (nx = ny = 0), (nz = 1);
    if (d === Infinity) return;
    this._touch(b, s, x, y, z, nx, ny, nz, d);
  }

  _touch(b, s, x, y, z, nx, ny, nz, depth) {
    b.touch = true;
    if (ny > 0.7) b.floor = s;
    this._contact(b, null, x, y, z, nx, ny, nz, depth, 0);
  }

  /** You: three balls from the hips to the head. They push; what they push is not stopped by you for long. */
  _you(b, ctx) {
    if (!this._youNear(b, ctx)) return;
    for (let i = 0; i < 3; i++) {
      const c = this._ball(b, ctx.x, ctx.y - 0.06 + i * 0.58, ctx.z, 0.33, 3);
      if (!c) continue;
      c.vx = ctx.vx;
      c.vy = 0;
      c.vz = ctx.vz;
      c.cap = LOOSE.push;
      const v = Math.sqrt((b.vx - ctx.vx) ** 2 + (b.vy - ctx.vy) ** 2 + (b.vz - ctx.vz) ** 2);
      if (b.by === 'mason' && v > LOOSE.hitV && b.strikeT <= 0) {
        b.strikeT = 1.5;
        this.stats.playerHits++;
        this._event('loose:player', b, v, c.x, c.y, c.z, 'player');
        b.by = '';
      }
    }
  }

  /** The Mason's blocks: nothing of ours moves them. */
  _it(b, S) {
    for (let i = 0; i < this._spineN; i++) {
      const o = i * 7;
      const dx = b.x - S[o];
      const dy = b.y - S[o + 1];
      const dz = b.z - S[o + 2];
      const r = b.rad + S[o + 3];
      if (dx * dx + dy * dy + dz * dz > r * r) continue;
      const c = this._ball(b, S[o], S[o + 1], S[o + 2], S[o + 3], 2);
      if (!c) continue;
      c.vx = S[o + 4];
      c.vy = S[o + 5];
      c.vz = S[o + 6];
      const v = Math.sqrt((b.vx - c.vx) ** 2 + (b.vy - c.vy) ** 2 + (b.vz - c.vz) ** 2);
      if (b.by === 'you' && v > LOOSE.hurtV && v * b.k.kg > LOOSE.hurtP && this._masonT <= 0) {
        this._masonT = 1.2;
        this.stats.masonHits++;
        this._event('loose:mason', b, v, c.x, c.y, c.z, 'mason');
      }
    }
  }

  /** A ball against the body: the contact, or null. */
  _ball(b, x, y, z, r, what) {
    const R = b.R;
    const dx = x - b.x;
    const dy = y - b.y;
    const dz = z - b.z;
    let lx = R[0] * dx + R[3] * dy + R[6] * dz;
    let ly = R[1] * dx + R[4] * dy + R[7] * dz;
    let lz = R[2] * dx + R[5] * dy + R[8] * dz;
    let px = lx;
    let pz = lz;
    if (b.drum) {
      const l = Math.sqrt(lx * lx + lz * lz);
      if (l > b.r) {
        px *= b.r / l;
        pz *= b.r / l;
      }
    } else {
      px = lx < -b.hx ? -b.hx : lx > b.hx ? b.hx : lx;
      pz = lz < -b.hz ? -b.hz : lz > b.hz ? b.hz : lz;
    }
    const py = ly < -b.hy ? -b.hy : ly > b.hy ? b.hy : ly;
    lx -= px;
    ly -= py;
    lz -= pz;
    let d = Math.sqrt(lx * lx + ly * ly + lz * lz);
    if (d >= r) return null;
    let nx;
    let ny;
    let nz;
    if (d < 1e-5) {
      // its middle is inside: away from it, level
      const l = Math.sqrt(dx * dx + dz * dz);
      nx = l > 1e-5 ? -dx / l : 1;
      ny = 0;
      nz = l > 1e-5 ? -dz / l : 0;
      d = -Math.min(b.hx, b.hz) * 0.5;
    } else {
      nx = -(R[0] * lx + R[1] * ly + R[2] * lz) / d;
      ny = -(R[3] * lx + R[4] * ly + R[5] * lz) / d;
      nz = -(R[6] * lx + R[7] * ly + R[8] * lz) / d;
    }
    b.touch = true;
    return this._contact(b, null, b.x + R[0] * px + R[1] * py + R[2] * pz, b.y + R[3] * px + R[4] * py + R[5] * pz, b.z + R[6] * px + R[7] * py + R[8] * pz, nx, ny, nz, r - d, what);
  }

  _pair(a, b) {
    const n = this.nc;
    this._hullIn(a, b);
    this._hullIn(b, a);
    if (this.nc === n) return;
    const v = abs(a.vx - b.vx) + abs(a.vy - b.vy) + abs(a.vz - b.vz);
    if (a.asleep && (v > 0.25 || !b.touch)) a.wake();
    if (b.asleep && (v > 0.25 || !a.touch)) b.wake();
    a.touch = b.touch = true;
  }

  /** Points of `a` inside `b`. */
  _hullIn(a, b) {
    const H = a.hull;
    const A = a.R;
    const B = b.R;
    for (let i = 0; i < H.length; i += 3) {
      const x = a.x + A[0] * H[i] + A[1] * H[i + 1] + A[2] * H[i + 2];
      const y = a.y + A[3] * H[i] + A[4] * H[i + 1] + A[5] * H[i + 2];
      const z = a.z + A[6] * H[i] + A[7] * H[i + 1] + A[8] * H[i + 2];
      const dx = x - b.x;
      const dy = y - b.y;
      const dz = z - b.z;
      const ly = B[1] * dx + B[4] * dy + B[7] * dz;
      const ey = b.hy - abs(ly);
      if (ey <= 0) continue;
      const lx = B[0] * dx + B[3] * dy + B[6] * dz;
      const lz = B[2] * dx + B[5] * dy + B[8] * dz;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let d = ey;
      if (b.drum) {
        const l = Math.sqrt(lx * lx + lz * lz);
        if (l >= b.r) continue;
        if (b.r - l < d) {
          d = b.r - l;
          nx = l > 1e-6 ? lx / l : 1;
          nz = l > 1e-6 ? lz / l : 0;
        } else ny = ly < 0 ? -1 : 1;
      } else {
        const ex = b.hx - abs(lx);
        const ez = b.hz - abs(lz);
        if (ex <= 0 || ez <= 0) continue;
        if (ex < d && ex <= ez) (d = ex), (nx = lx < 0 ? -1 : 1);
        else if (ez < d) (d = ez), (nz = lz < 0 ? -1 : 1);
        else ny = ly < 0 ? -1 : 1;
      }
      this._contact(a, b, x, y, z, B[0] * nx + B[1] * ny + B[2] * nz, B[3] * nx + B[4] * ny + B[5] * nz, B[6] * nx + B[7] * ny + B[8] * nz, d, 1);
    }
  }

  _solve(h) {
    const C = this.contacts;
    this.stats.contacts = this.nc;
    for (let i = 0; i < this.nc; i++) {
      const c = C[i];
      const a = c.a;
      const b = c.b;
      const rx = c.x - a.x;
      const ry = c.y - a.y;
      const rz = c.z - a.z;
      let k = a.asleep ? 0 : a.give(rx, ry, rz, c.nx, c.ny, c.nz);
      let vx = a.vx + a.wy * rz - a.wz * ry - c.vx;
      let vy = a.vy + a.wz * rx - a.wx * rz - c.vy;
      let vz = a.vz + a.wx * ry - a.wy * rx - c.vz;
      if (b) {
        const sx = c.x - b.x;
        const sy = c.y - b.y;
        const sz = c.z - b.z;
        if (!b.asleep) k += b.give(sx, sy, sz, c.nx, c.ny, c.nz);
        vx -= b.vx + b.wy * sz - b.wz * sy;
        vy -= b.vy + b.wz * sx - b.wx * sz;
        vz -= b.vz + b.wx * sy - b.wy * sx;
      }
      c.kn = k > 1e-9 ? 1 / k : 0;
      c.kt = c.kn * 0.8;
      const vn = vx * c.nx + vy * c.ny + vz * c.nz;
      c.want = vn < -LOOSE.bounceMin ? -vn * LOOSE.bounce : 0;
      // its knock
      if (vn < -1.1 && c.what < 3) {
        const m = b && b.k.kg > a.k.kg && !b.asleep ? b : a;
        if (m.hitT <= 0) {
          m.hitT = a.hitT = 0.14;
          if (b) b.hitT = 0.14;
          this.stats.hits++;
          this._event('loose:hit', m, -vn, c.x, c.y, c.z, c.what === 1 ? 'body' : c.what === 2 ? 'mason' : 'stone');
        }
      }
    }
    for (let it = 0; it < LOOSE.iterations; it++) {
      for (let i = 0; i < this.nc; i++) {
        const c = C[i];
        if (!(c.kn > 0)) continue;
        const a = c.a;
        const b = c.b;
        const rx = c.x - a.x;
        const ry = c.y - a.y;
        const rz = c.z - a.z;
        let vx = a.vx + a.wy * rz - a.wz * ry - c.vx;
        let vy = a.vy + a.wz * rx - a.wx * rz - c.vy;
        let vz = a.vz + a.wx * ry - a.wy * rx - c.vz;
        if (b) {
          const sx = c.x - b.x;
          const sy = c.y - b.y;
          const sz = c.z - b.z;
          vx -= b.vx + b.wy * sz - b.wz * sy;
          vy -= b.vy + b.wz * sx - b.wx * sz;
          vz -= b.vz + b.wx * sy - b.wy * sx;
        }
        const vn = vx * c.nx + vy * c.ny + vz * c.nz;
        let jn = c.jn + (c.want - vn) * c.kn;
        if (jn < 0) jn = 0;
        if (c.cap && jn > c.cap * 260 * h) jn = c.cap * 260 * h;
        const d = jn - c.jn;
        c.jn = jn;
        // friction: against the way it slides, never more than the grip
        let jx = c.jx - (vx - vn * c.nx) * c.kt;
        let jy = c.jy - (vy - vn * c.ny) * c.kt;
        let jz = c.jz - (vz - vn * c.nz) * c.kt;
        const f = Math.sqrt(jx * jx + jy * jy + jz * jz);
        const m = c.mu * jn;
        if (f > m) {
          const k = f > 0 ? m / f : 0;
          jx *= k;
          jy *= k;
          jz *= k;
        }
        const px = d * c.nx + jx - c.jx;
        const py = d * c.ny + jy - c.jy;
        const pz = d * c.nz + jz - c.jz;
        c.jx = jx;
        c.jy = jy;
        c.jz = jz;
        if (!a.asleep) a.push(c.x, c.y, c.z, px, py, pz);
        if (b && !b.asleep) b.push(c.x, c.y, c.z, -px, -py, -pz);
      }
    }
  }

  /** What overlaps is moved apart (positions only: it gives no speed). */
  _separate() {
    const C = this.contacts;
    for (let i = 0; i < this.nc; i++) {
      const c = C[i];
      const o = c.depth - LOOSE.slop;
      if (o <= 0 || !(c.kn > 0)) continue;
      const a = c.a;
      const b = c.b;
      const j = Math.min(0.06, o * 0.24) / (a.im + (b && !b.asleep ? b.im : 0));
      if (!a.asleep && !a.gripped) {
        a.x += c.nx * j * a.im;
        a.y += c.ny * j * a.im;
        a.z += c.nz * j * a.im;
      }
      if (b && !b.asleep && !b.gripped) {
        b.x -= c.nx * j * b.im;
        b.y -= c.ny * j * b.im;
        b.z -= c.nz * j * b.im;
      }
    }
  }
}
