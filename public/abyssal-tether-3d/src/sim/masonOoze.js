/* THE LANTERN — sim/masonOoze.js
 * MASON_BLOOD.md: what runs from the Mason's mouth, always. ("The creature must ooze blood from its mouth continuously; sometimes the player only
 * spots it from random blood oozing from above.")
 *
 *   STRANDS  hang from the lower jaw: thick, slow, swinging as the head moves, growing longer until the end lets go
 *   DROPS    fall, are thrown when the head whips round, fly in front of it when it strikes; each knows from the start where it will land
 *   STAINS   where they land, on floor and wall; more where more has fallen; the oldest go first
 *   POOLS    what lands on a floor runs together and spreads there as a fluid (sim/bloodPool.js); a strand that reaches the floor lies on it and
 *            pours into its pool; an open mouth pours in streams
 *
 * Hanging over you without a sound (masonPattern.js: 'climb' 'above' 'face') the drops are all there is to tell you: first a few metres off,
 * then nearer, then on you ('mason:drip' {x, y, z, near, above}, 'mason:drip:you').
 *
 *   update(dt, ctx)   ctx {on, mouth: Float32Array xyz x n (world), out: [x, y, z] the way the mouth points, open 0..1, deep 0..1,
 *                          mode '' | 'above' | 'strike' | 'hurt', level, player}
 * Pure (no three.js, no DOM), deterministic.
 */
import { BloodPool } from './bloodPool.js';

export const OOZE = Object.freeze({
  strands: 11,
  nodes: 6,
  drops: 96,
  stains: 56,
  lenLo: 0.22,
  lenHi: 1.9, // m a strand grows to before it lets go (its head is as tall as a door)
  grow: 0.34, // m/s at the top of the shaft; twice that at the bottom
  gravity: 13.5,
  fall: 42, // m a drop is followed
  stainT: 75, // s a stain stays when nobody needs its place
  range: 46, // m from you: farther off nothing runs
  weight: 0.34, // of a drop's volume that counts in the pool (it is a very big head)
  lie: 3.2e-4, // m3/s a strand pours that lies on the floor
  gush: 3, // strands that pour when the mouth stands open
  gushT: 0.055, // s between the drops of such a stream
});

const N = OOZE.nodes;
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

export class MasonOoze {
  constructor(bus) {
    this.bus = bus || null;
    this.t = 0;
    this._seed = 7;
    this.pos = new Float32Array(OOZE.strands * N * 3); // the strands' nodes
    this.prev = new Float32Array(OOZE.strands * N * 3);
    this.len = new Float32Array(OOZE.strands);
    this.rate = new Float32Array(OOZE.strands);
    this.drops = [];
    for (let i = 0; i < OOZE.drops; i++) this.drops.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, t: 0, T: 0, land: false, lx: 0, ly: 0, lz: 0, nx: 0, ny: 1, nz: 0, above: false, run: false, near: false });
    this.stains = [];
    for (let i = 0; i < OOZE.stains; i++) this.stains.push({ on: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, size: 0, want: 0, age: 0, seed: 0, run: 0 });
    this.floor = new Float32Array(OOZE.strands).fill(-1e9); // the stone under each strand
    this._fi = 0;
    this.pool = new BloodPool();
    this.pool.onSpill = (x, y, z, nx, nz) => this._spill(x, y, z, nx, nz);
    this._c = null;
    this._gushT = 0;
    this._gi = 0;
    this._si = 0;
    this._di = 0;
    this.live = false; // strands are placed
    this.shown = false;
    this._sprayT = 0;
    this._youT = 0;
    this._aboveT = 0;
    this._dripT = 0;
    this._hit = {};
    this._e = { x: 0, y: 0, z: 0, near: 0, above: false };
    this.stats = { drops: 0, stains: 0, onYou: 0 };
    for (let i = 0; i < OOZE.strands; i++) this._retie(i);
  }

  _rnd() {
    this._seed = (Math.imul(this._seed, 1664525) + 1013904223) >>> 0;
    return this._seed / 4294967296;
  }

  _retie(i) {
    this.len[i] = OOZE.lenLo * (0.5 + this._rnd());
    this.rate[i] = 0.55 + this._rnd() * 0.9;
  }

  reset() {
    for (const d of this.drops) d.on = false;
    for (const s of this.stains) s.on = false;
    this.pool.reset();
    this.live = false;
    this.shown = false;
  }

  _emit(type, x, y, z, near, above) {
    if (!this.bus) return;
    const e = this._e;
    e.x = x;
    e.y = y;
    e.z = z;
    e.near = near;
    e.above = above;
    this.bus.emit(type, e);
  }

  update(dt, c) {
    if (!(dt > 0)) return;
    if (dt > 0.05) dt = 0.05;
    this.t += dt;
    if (this._youT > 0) this._youT -= dt;
    if (this._dripT > 0) this._dripT -= dt;
    this._c = c;
    this._fall(dt, c);
    this._age(dt);
    if (c.level) this.pool.step(dt, c.level);
    this.shown = !!c.on;
    if (!c.on) {
      this.live = false;
      this._aboveT = 0;
      return;
    }
    if (!this.live) this._place(c);
    this._feel(c);
    this._aboveT = c.mode === 'above' ? this._aboveT + dt : 0;
    this._strands(dt, c);
    if (c.mode === 'strike' || c.mode === 'hurt') {
      // flung out ahead of it
      this._sprayT -= dt;
      while (this._sprayT <= 0) {
        this._sprayT += c.mode === 'hurt' ? 0.018 : 0.03;
        this._spray(c);
      }
    } else this._sprayT = 0;
    if ((c.open || 0) > 0.3 && this.live) {
      // an open mouth pours: from the ends of a few strands, drop on drop
      this._gushT -= dt;
      while (this._gushT <= 0) {
        this._gushT += OOZE.gushT / OOZE.gush;
        this._gi = (this._gi + 1) % OOZE.gush;
        const a = (Math.floor(((this._gi + 0.5) * OOZE.strands) / OOZE.gush) * N + 2) * 3;
        const P = this.pos;
        this._drop(c, P[a], P[a + 1], P[a + 2], (this._rnd() - 0.5) * 0.22, -1.2, (this._rnd() - 0.5) * 0.22, 0.026 + 0.016 * this._rnd(), false).run = true;
      }
    } else this._gushT = 0;
  }

  /** Blood that ran over an edge. */
  _spill(x, y, z, nx, nz) {
    if (this._c) this._drop(this._c, x, y, z, nx * 0.25, 0, nz * 0.25, 0.034 + 0.014 * this._rnd(), false);
  }

  /** The stone under the strands, two of them a frame. */
  _feel(c) {
    const lv = c.level;
    if (!lv || !lv.raycast) return;
    for (let k = 0; k < 2; k++) {
      const i = this._fi;
      this._fi = (i + 1) % OOZE.strands;
      const a = i * N * 3;
      const h = lv.raycast(this.pos[a], this.pos[a + 1] + 0.05, this.pos[a + 2], 0, -1, 0, OOZE.lenHi * 1.3, this._hit);
      this.floor[i] = h && h.t > 0.02 ? h.y : -1e9;
    }
  }

  _place(c) {
    const n = c.mouth.length / 3;
    for (let i = 0; i < OOZE.strands; i++) {
      const m = (i % n) * 3;
      for (let k = 0; k < N; k++) {
        const o = (i * N + k) * 3;
        this.pos[o] = this.prev[o] = c.mouth[m];
        this.pos[o + 1] = this.prev[o + 1] = c.mouth[m + 1] - (this.len[i] * k) / (N - 1);
        this.pos[o + 2] = this.prev[o + 2] = c.mouth[m + 2];
      }
    }
    this.live = true;
  }

  /** Verlet ropes of something thick: they swing with the head, lag, and drip. */
  _strands(dt, c) {
    const P = this.pos;
    const Q = this.prev;
    const n = c.mouth.length / 3;
    const H = Math.min(dt, 1 / 45);
    const g = OOZE.gravity * H * H;
    const keep = Math.exp(-dt * 3.4);
    for (let i = 0; i < OOZE.strands; i++) {
      const m = (i % n) * 3;
      const a = i * N * 3;
      const seg = this.len[i] / (N - 1);
      // (jumped: hang it anew)
      if (len3(P[a] - c.mouth[m], P[a + 1] - c.mouth[m + 1], P[a + 2] - c.mouth[m + 2]) > 2.5) {
        this.live = false;
        return;
      }
      for (let k = 1; k < N; k++) {
        const o = a + k * 3;
        const x = P[o];
        const y = P[o + 1];
        const z = P[o + 2];
        P[o] += (x - Q[o]) * keep;
        P[o + 1] += (y - Q[o + 1]) * keep - g;
        P[o + 2] += (z - Q[o + 2]) * keep;
        Q[o] = x;
        Q[o + 1] = y;
        Q[o + 2] = z;
      }
      P[a] = Q[a] = c.mouth[m];
      P[a + 1] = Q[a + 1] = c.mouth[m + 1];
      P[a + 2] = Q[a + 2] = c.mouth[m + 2];
      for (let it = 0; it < 5; it++) {
        for (let k = 0; k < N - 1; k++) {
          const o = a + k * 3;
          const dx = P[o + 3] - P[o];
          const dy = P[o + 4] - P[o + 1];
          const dz = P[o + 5] - P[o + 2];
          const d = len3(dx, dy, dz) || 1e-6;
          const w = k === 0 ? 1 : 0.5;
          const e = (d - seg) / d;
          P[o + 3] -= dx * e * w;
          P[o + 4] -= dy * e * w;
          P[o + 5] -= dz * e * w;
          if (k > 0) {
            P[o] += dx * e * w;
            P[o + 1] += dy * e * w;
            P[o + 2] += dz * e * w;
          }
        }
      }
      // the floor: it lies on it, sticks to it, and pours into the pool there
      const fy = this.floor[i] + 0.012;
      let down = 0;
      for (let k = 1; k < N; k++) {
        const o = a + k * 3;
        if (P[o + 1] >= fy || P[a + 1] <= fy) continue;
        P[o + 1] = Q[o + 1] = fy;
        P[o] = Q[o] += (P[o] - Q[o]) * 0.2;
        P[o + 2] = Q[o + 2] += (P[o + 2] - Q[o + 2]) * 0.2;
        if (!down) down = o;
      }
      if (down && c.level) {
        this.pool.pour(c.level, P[down], this.floor[i], P[down + 2], OOZE.lie * (1 + 2 * (c.open || 0)) * dt);
        if (this.len[i] > P[a + 1] - fy + 0.3) this.len[i] -= 0.8 * dt; // what reaches the pool runs off into it
        else this.len[i] += OOZE.grow * 0.3 * dt;
        continue;
      }
      // it grows, and its end lets go: heavier the longer it hung; whipped about, sooner
      const e = a + (N - 1) * 3;
      const v = len3(P[e] - Q[e], P[e + 1] - Q[e + 1], P[e + 2] - Q[e + 2]) / dt;
      const slow = c.mode === 'above' ? 0.75 : 1;
      this.len[i] += OOZE.grow * this.rate[i] * (1 + (c.deep || 0)) * (1 + 0.8 * (c.open || 0)) * slow * dt;
      const limit = OOZE.lenHi * (0.45 + 0.75 * ((i * 0.37) % 1)) * (v > 5 ? 0.35 : 1);
      if (this.len[i] > limit) {
        const r = 0.042 + 0.016 * this.len[i] + 0.022 * this._rnd();
        this._drop(c, P[e], P[e + 1], P[e + 2], ((P[e] - Q[e]) / dt) * 0.8, Math.min(0, (P[e + 1] - Q[e + 1]) / dt) * 0.5, ((P[e + 2] - Q[e + 2]) / dt) * 0.8, r, true);
        this._retie(i);
        // what is left springs back up
        const s = this.len[i] / (N - 1);
        for (let k = 1; k < N; k++) {
          const o = a + k * 3;
          P[o] = Q[o] = P[a];
          P[o + 1] = P[a + 1] - s * k;
          Q[o + 1] = P[o + 1] - 0.01;
          P[o + 2] = Q[o + 2] = P[a + 2];
        }
      }
    }
  }

  _spray(c) {
    const n = c.mouth.length / 3;
    const m = Math.floor(this._rnd() * n) * 3;
    const s = c.mode === 'hurt' ? 4 : 7;
    const a = (this._rnd() - 0.5) * 5;
    const b = (this._rnd() - 0.2) * 4;
    const d = (this._rnd() - 0.5) * 5;
    this._drop(c, c.mouth[m], c.mouth[m + 1], c.mouth[m + 2], c.out[0] * s + a, c.out[1] * s + b, c.out[2] * s + d, 0.016 + 0.034 * this._rnd(), false);
  }

  _drop(c, x, y, z, vx, vy, vz, r, own) {
    const d = this.drops[this._di];
    this._di = (this._di + 1) % OOZE.drops;
    const p = c.player;
    d.above = c.mode === 'above';
    d.run = false; // one of a stream: drawn as a piece of it (oozeView.js)
    d.near = false;
    if (d.above && own && p) {
      // over you: they fall ever nearer to you (its head follows you), a hand's breadth at last
      const h = Math.max(1, y - (p.y + 0.6));
      const T = Math.sqrt((2 * h) / OOZE.gravity);
      const k = Math.max(0, 1 - this._aboveT / 7);
      const a = this._rnd() * 6.283;
      const off = 0.12 + k * (1.1 + 1.4 * this._rnd()) + 0.25 * this._rnd();
      const wx = (p.x + Math.cos(a) * off - x) / T;
      const wz = (p.z + Math.sin(a) * off - z) / T;
      const w = Math.sqrt(wx * wx + wz * wz);
      const cap = w > 2.6 ? 2.6 / w : 1; // (never so far aside that you would see it)
      vx = wx * cap;
      vz = wz * cap;
      vy = 0;
    }
    d.on = true;
    d.x = x;
    d.y = y;
    d.z = z;
    d.vx = vx;
    d.vy = vy;
    d.vz = vz;
    d.r = r;
    d.t = 0;
    d.land = false;
    d.T = 3.2;
    this.stats.drops++;
    // where it will land: along the arc, a few straight pieces
    const lv = c.level;
    if (!lv || !lv.raycast) return d;
    let ax = x;
    let ay = y;
    let az = z;
    let t = 0;
    for (let i = 0; i < 16; i++) {
      const v = Math.abs(vy) + OOZE.gravity * t;
      const s = Math.min(0.45, 2.6 / Math.max(2, v + Math.abs(vx) + Math.abs(vz)));
      const q = t + s;
      const bx = x + vx * q;
      const by = y + vy * q - 0.5 * OOZE.gravity * q * q;
      const bz = z + vz * q;
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const l = len3(dx, dy, dz);
      const h = l > 1e-6 ? lv.raycast(ax, ay, az, dx / l, dy / l, dz / l, l, this._hit) : null;
      if (h && h.t > 0.01) {
        d.T = t + (s * h.t) / l;
        d.land = true;
        d.lx = h.x;
        d.ly = h.y;
        d.lz = h.z;
        this._face(h.solid, h.x, h.y, h.z, d);
        return d;
      }
      ax = bx;
      ay = by;
      az = bz;
      t = q;
      if (y - by > OOZE.fall) break;
    }
    d.T = t;
    return d;
  }

  _face(s, x, y, z, o) {
    o.nx = o.nz = 0;
    o.ny = 1;
    if (!s) return;
    let b = Math.abs(s.maxY - y);
    const take = (d, nx, ny, nz) => {
      if (Math.abs(d) >= b) return;
      b = Math.abs(d);
      o.nx = nx;
      o.ny = ny;
      o.nz = nz;
    };
    take(y - s.minY, 0, -1, 0);
    take(x - s.minX, -1, 0, 0);
    take(s.maxX - x, 1, 0, 0);
    take(z - s.minZ, 0, 0, -1);
    take(s.maxZ - z, 0, 0, 1);
  }

  _fall(dt, c) {
    const p = c.player;
    for (const d of this.drops) {
      if (!d.on) continue;
      const y0 = d.y;
      d.t += dt;
      d.vy -= OOZE.gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      // on you
      if (p && p.alive !== false && y0 > p.y + 0.3 && d.y <= p.y + 0.95 && Math.abs(d.x - p.x) < 0.26 && Math.abs(d.z - p.z) < 0.26) {
        d.on = false;
        this.stats.onYou++;
        if (this._youT <= 0) {
          this._youT = 1.4;
          this._emit('mason:drip:you', d.x, p.y + 0.9, d.z, 0, d.above);
        }
        continue;
      }
      if (d.t < d.T) continue;
      d.on = false;
      if (!d.land) continue;
      this._land(d, c.level);
      const near = p ? len3(d.lx - p.x, d.ly - p.y, d.lz - p.z) : 99;
      if (near < 16 && d.r > 0.02 && this._dripT <= 0) {
        this._dripT = 0.09;
        this._emit('mason:drip', d.lx, d.ly, d.lz, near, d.above);
      }
    }
  }

  /** On a floor it joins the pool; from a wall half of it runs down to the floor below. */
  _land(d, level) {
    const v = 4.19 * d.r * d.r * d.r * OOZE.weight;
    if (d.ny > 0.5) {
      const deep = this.pool.depthAt(d.lx, d.ly, d.lz);
      this.pool.pour(level, d.lx, d.ly, d.lz, v);
      if (deep > 0.001) return;
    } else if (d.ny > -0.5 && level && level.raycast) {
      const x = d.lx + d.nx * 0.1;
      const z = d.lz + d.nz * 0.1;
      const h = level.raycast(x, d.ly, z, 0, -1, 0, 3.5, this._hit);
      if (h && h.t > 0.02) this.pool.pour(level, h.x, h.y, h.z, v * 0.5);
    }
    this._stain(d.lx, d.ly, d.lz, d.nx, d.ny, d.nz, d.r, d.t);
  }

  _stain(x, y, z, nx, ny, nz, r, t) {
    this.stats.stains++;
    const size = 0.12 + r * 6.5 + 0.05 * Math.min(2, t);
    // where blood has fallen already it only spreads
    for (const s of this.stains) {
      if (!s.on || s.nx !== nx || s.ny !== ny || s.nz !== nz) continue;
      const d = len3(s.x - x, s.y - y, s.z - z);
      if (d < s.want * 0.3) {
        s.want = Math.min(ny > 0.5 ? 1.35 : 0.8, s.want + 0.05);
        s.age = Math.min(s.age, 2);
        return;
      }
    }
    const s = this.stains[this._si];
    this._si = (this._si + 1) % OOZE.stains;
    s.on = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.nx = nx;
    s.ny = ny;
    s.nz = nz;
    s.want = size * (0.8 + 0.5 * this._rnd());
    s.size = s.want * 0.35;
    s.age = 0;
    s.seed = this._rnd();
  }

  _age(dt) {
    const k = 1 - Math.exp(-dt * 7);
    for (const s of this.stains) {
      if (!s.on) continue;
      s.age += dt;
      s.size += (s.want - s.size) * k;
      if (s.age > OOZE.stainT) s.on = false;
    }
  }
}
