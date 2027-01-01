/**
 * PITCH - water-sim.js: the waterfall as a fluid. Two parts that pass the water on to each other, both cheap enough for a headset:
 *   Parcels  the falling water: some hundred to some thousand parcels. Each step they write their mass and their movement into a coarse net of cells and read
 *            back what the cell does as a whole (particle-in-cell): they drag each other along, hold together in strands, push apart where it is too tight; and what flies
 *            in the slipstream of others meets less air, so lumps form, run ahead and tear the stream into the long arrowheads a real fall is made of.
 *   Runoff   the water on the floor: shallow water on the real rock (every cell a column, joined to its neighbours by pipes): it spreads from where the parcels
 *            strike, fills hollows, runs round stones and off downhill.
 * No three.js, no DOM: the tests and tools/pitch/fall.mjs run the same code.
 */
const G = 9.81;

export class Runoff {
  /** n x n cells of `cell` metres from (x0, z0); ground: the rock's height, below -1e8 where there is none */
  constructor(n, cell, x0, z0, ground, h) {
    Object.assign(this, { n, cell, x0, z0, ground });
    const m = n * n;
    this.h = h ? Float32Array.from(h) : new Float32Array(m);
    this.flow = new Float32Array(m * 4); // out to the left, the right, back, front
    this.vx = new Float32Array(m);
    this.vz = new Float32Array(m);
    this.foam = new Float32Array(m);
    this.was = new Float32Array(m);
    this.open = Uint8Array.from(ground, (g) => (g > -1e8 ? 1 : 0));
    this.out = 0; // m3 that have run off
    // whoever stands on it asks for the height between the points
    this.pictured = new Float32Array(m * 4);
  }

  at(x, z) {
    const i = Math.round((x - this.x0) / this.cell);
    const j = Math.round((z - this.z0) / this.cell);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  /** the rock's height, or -1e9 */
  floor(x, z) {
    const n = this.n;
    const u = (x - this.x0) / this.cell;
    const v = (z - this.z0) / this.cell;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return -1e9;
    const g = this.ground;
    const a = j * n + i;
    if (!(this.open[a] && this.open[a + 1] && this.open[a + n] && this.open[a + n + 1])) return -1e9;
    const s = u - i;
    const t = v - j;
    return (g[a] * (1 - s) + g[a + 1] * s) * (1 - t) + (g[a + n] * (1 - s) + g[a + n + 1] * s) * t;
  }

  /** v m3 of water come down here */
  rain(x, z, v, froth = 0) {
    const a = this.at(x, z);
    if (a < 0 || !this.open[a]) return;
    this.h[a] += v / (this.cell * this.cell);
    this.foam[a] = Math.min(1, this.foam[a] + froth);
  }

  step(dt) {
    const { n, cell, ground: b, h, flow: F, open, vx, vz } = this;
    const A = cell * cell;
    const k = dt * A * G / cell;
    const rub = Math.exp(-dt * 2.6); // (rough ground)
    const film = 0.0011; // what clings to the rock does not run
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const c = j * n + i;
        const o = c * 4;
        if (!open[c] || h[c] <= film) {
          F[o] = F[o + 1] = F[o + 2] = F[o + 3] = 0;
          continue;
        }
        const H = b[c] + h[c];
        const edge = b[c] - 0.03; // (past the net's edge it simply runs on)
        const d0 = i ? (open[c - 1] ? H - b[c - 1] - h[c - 1] : 0) : H - edge;
        const d1 = i < n - 1 ? (open[c + 1] ? H - b[c + 1] - h[c + 1] : 0) : H - edge;
        const d2 = j ? (open[c - n] ? H - b[c - n] - h[c - n] : 0) : H - edge;
        const d3 = j < n - 1 ? (open[c + n] ? H - b[c + n] - h[c + n] : 0) : H - edge;
        const f0 = d0 > 0 ? F[o] * rub + k * d0 : 0;
        const f1 = d1 > 0 ? F[o + 1] * rub + k * d1 : 0;
        const f2 = d2 > 0 ? F[o + 2] * rub + k * d2 : 0;
        const f3 = d3 > 0 ? F[o + 3] * rub + k * d3 : 0;
        const sum = (f0 + f1 + f2 + f3) * dt;
        const q = sum > 0 ? Math.min(1, ((h[c] - film) * A * 0.6) / sum) : 0;
        F[o] = f0 * q;
        F[o + 1] = f1 * q;
        F[o + 2] = f2 * q;
        F[o + 3] = f3 * q;
      }
    const was = this.was;
    was.set(this.foam);
    const fade = Math.exp(-dt * 0.8);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const c = j * n + i;
        if (!open[c]) continue;
        const o = c * 4;
        const l = i ? F[o - 3] : 0;
        const r = i < n - 1 ? F[o + 4] : 0;
        const t = j ? F[o - n * 4 + 3] : 0;
        const u = j < n - 1 ? F[o + n * 4 + 2] : 0;
        h[c] = Math.max(0, h[c] + ((l + r + t + u - F[o] - F[o + 1] - F[o + 2] - F[o + 3]) * dt) / A);
        if (!i) this.out += F[o] * dt;
        if (i === n - 1) this.out += F[o + 1] * dt;
        if (!j) this.out += F[o + 2] * dt;
        if (j === n - 1) this.out += F[o + 3] * dt;
        const w = 2 * cell * Math.max(h[c], 0.004);
        const x = Math.max(-2.5, Math.min(2.5, (l - F[o] + F[o + 1] - r) / w));
        const z = Math.max(-2.5, Math.min(2.5, (t - F[o + 2] + F[o + 3] - u) / w));
        vx[c] += (x - vx[c]) * 0.25;
        vz[c] += (z - vz[c]) * 0.25;
        // froth goes where the water goes
        const p = Math.max(0, Math.min(n - 1, Math.round(i - (vx[c] * dt) / cell + (Math.random() - 0.5) * 0.9)));
        const q = Math.max(0, Math.min(n - 1, Math.round(j - (vz[c] * dt) / cell + (Math.random() - 0.5) * 0.9)));
        this.foam[c] = (was[c] * 0.5 + was[q * n + p] * 0.5) * fade;
      }
  }

  /** for the graphics card: depth, froth, which way */
  picture() {
    const P = this.pictured;
    for (let c = 0, o = 0; c < this.h.length; c++, o += 4) {
      P[o] = this.h[c];
      P[o + 1] = this.foam[c];
      P[o + 2] = this.vx[c];
      P[o + 3] = this.vz[c];
    }
    return P;
  }
}

const CX = 9;
const CZ = 9;
const WIDE = 0.24;
const TALL = 0.45;

export class Parcels {
  /** lip: { x, y, z, ox, oz } where the water leaves the rock and which way; rock(x, y, z): metres to the wall; runoff takes what comes down; flow: m3 a second */
  constructor(n, lip, rock, runoff, flow = 0.014) {
    Object.assign(this, { n, lip, rock, runoff, flow });
    this.p = new Float32Array(n * 4); // place, and how big
    this.v = new Float32Array(n * 4); // movement, and what it is: 0 waiting, 1 falling, 2 thrown up again
    this.age = new Float32Array(n);
    this.low = lip.y - 60;
    const f = runoff?.floor(lip.x, lip.z);
    this.deep = f > -1e8 ? lip.y - f : 36;
    this.cy = Math.ceil(this.deep / TALL) + 3;
    const m = CX * CZ * this.cy;
    this.rho = new Float32Array(m);
    this.mu = new Float32Array(m * 3);
    this.t = 0;
    this.turn = 0;
    this.need = 0;
    this.next = 0;
    this.each = (flow * (this.deep / 8.5)) / (n * 0.8); // m3 one of them stands for
    this.struck = 0;
    this.hit = [lip.x + lip.ox, lip.z + lip.oz]; // where most of it comes down
  }

  /** as if it had run for a long time */
  fill() {
    for (let i = 0; i < 260; i++) this.step(1 / 40);
  }

  born(i) {
    const { p, v, lip } = this;
    const o = i * 4;
    const a = Math.random() * 6.283;
    const r = Math.sqrt(Math.random());
    const s = Math.sin(a) * r * 0.34; // along the crack it comes out of
    const t = Math.cos(a) * r * 0.1;
    p[o] = lip.x + lip.ox * t - lip.oz * s;
    p[o + 1] = lip.y + (Math.random() - 0.5) * 0.25;
    p[o + 2] = lip.z + lip.oz * t + lip.ox * s;
    p[o + 3] = 0.7 + Math.random() * 0.6;
    const q = 0.34 + 0.09 * Math.sin(this.t * 1.7) + 0.12 * Math.random();
    v[o] = lip.ox * q + (Math.random() - 0.5) * 0.25;
    v[o + 1] = -0.9 - Math.random() * 0.5;
    v[o + 2] = lip.oz * q + (Math.random() - 0.5) * 0.25;
    v[o + 3] = 1;
    this.age[i] = 0;
  }

  /** you: { x, y, z } at the feet of someone who may stand in it */
  step(dt, you) {
    const { p, v, n, lip, rho, mu, cy } = this;
    this.t += dt;
    this.turn = (this.turn + 1) % 3;
    // surges: no water falls evenly
    const surge = 1 + 0.45 * Math.sin(this.t * 2.3) * Math.sin(this.t * 0.71 + 1) + 0.3 * Math.sin(this.t * 7.1);
    this.need = Math.min(n / 10, this.need + (this.flow / this.each) * surge * dt);
    for (let k = 0; k < n && this.need >= 1; k++) {
      const i = this.next;
      this.next = (i + 1) % n;
      if (v[i * 4 + 3] === 0) {
        this.born(i);
        this.need--;
      }
    }
    // everyone tells their cell
    rho.fill(0);
    mu.fill(0);
    // (the net shifts about by a part of a cell every step, so its lines never show)
    const jx = Math.random();
    const jy = Math.random();
    const jz = Math.random();
    const x0 = lip.x + lip.ox * 0.7 - (CX / 2) * WIDE - jx * WIDE;
    const z0 = lip.z + lip.oz * 0.7 - (CZ / 2) * WIDE - jz * WIDE;
    const y0 = lip.y + TALL * (0.5 + jy);
    const cellOf = (o) => {
      const i = ((p[o] - x0) / WIDE) | 0;
      const k = ((p[o + 2] - z0) / WIDE) | 0;
      const j = ((y0 - p[o + 1]) / TALL) | 0;
      return i < 0 || k < 0 || j < 0 || i >= CX || k >= CZ || j >= cy || p[o] < x0 || p[o + 2] < z0 ? -1 : (j * CZ + k) * CX + i;
    };
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (v[o + 3] !== 1) continue;
      const c = cellOf(o);
      if (c < 0) continue;
      const m = p[o + 3];
      rho[c] += m;
      mu[c * 3] += m * v[o];
      mu[c * 3 + 1] += m * v[o + 1];
      mu[c * 3 + 2] += m * v[o + 2];
    }
    const full = (this.flow / this.each / 8.5) * TALL * 0.34; // what a cell in the middle of an even stream would hold
    const drag = Math.exp(-dt * 7);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const kind = v[o + 3];
      if (!kind) continue;
      this.age[i] += dt;
      let hide = 0;
      if (kind === 1) {
        const c = cellOf(o);
        if (c >= 0 && rho[c] > 0) {
          const m = rho[c];
          // dragged along by the others
          const w = (1 - drag) * Math.min(1, m / (full * 0.5 + m));
          v[o] += (mu[c * 3] / m - v[o]) * w;
          v[o + 1] += (mu[c * 3 + 1] / m - v[o + 1]) * w * 0.8;
          v[o + 2] += (mu[c * 3 + 2] / m - v[o + 2]) * w;
          // too tight: apart; rather loose: together (that is what makes strands)
          const gx = (c % CX < CX - 1 ? rho[c + 1] : 0) - (c % CX ? rho[c - 1] : 0);
          const r = ((c / CX) | 0) % CZ;
          const gz = (r < CZ - 1 ? rho[c + CX] : 0) - (r ? rho[c - CX] : 0);
          const s = (m > full * 1.6 ? -2.4 : 1.1) / (full + m);
          v[o] += gx * s * dt;
          v[o + 2] += gz * s * dt;
          const above = c >= CX * CZ ? rho[c - CX * CZ] : 0;
          const below = c + CX * CZ < rho.length ? rho[c + CX * CZ] : 0;
          hide = Math.min(1, (m * 0.5 + below * 0.8) / (full * 2.4)); // in the slipstream of what falls ahead
          v[o + 1] += ((above - below) * 0.5 * dt) / (full + m);
        }
      }
      // the air
      const a = Math.sqrt(v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2]);
      const k = (kind === 1 ? 0.15 - 0.105 * hide : 0.3) * a * dt;
      const q = 1 / (1 + k);
      v[o] *= q;
      v[o + 1] = (v[o + 1] - G * dt) * q;
      v[o + 2] *= q;
      if (kind === 1) {
        const e = a * 0.34 * Math.sqrt(dt) * (1 - 0.6 * hide);
        v[o] += (Math.random() - 0.5) * e;
        v[o + 2] += (Math.random() - 0.5) * e;
      }
      p[o] += v[o] * dt;
      p[o + 1] += v[o + 1] * dt;
      p[o + 2] += v[o + 2] * dt;
      const x = p[o];
      const y = p[o + 1];
      const z = p[o + 2];
      // somebody stands in it
      if (you && y < you.y + 1.9 && y > you.y && kind === 1) {
        const dx = x - you.x;
        const dz = z - you.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.3) {
          const w = (1.2 + Math.random() * 1.8) / (d + 0.05);
          v[o] = dx * w;
          v[o + 2] = dz * w;
          v[o + 1] = Math.random() * 1.6;
          v[o + 3] = 2;
          p[o + 3] *= 0.5;
          continue;
        }
      }
      const f = this.runoff.floor(x, z);
      if (y < f || y < this.low || this.age[i] > 12) {
        if (kind === 1) {
          this.struck++;
          this.hit[0] += (x - this.hit[0]) * 0.002;
          this.hit[1] += (z - this.hit[1]) * 0.002;
          this.runoff.rain(x, z, this.each * p[o + 3], 0.22);
        }
        // some of it leaps up again
        if (kind === 1 && f > -1e8 && Math.random() < 0.62) {
          const b = Math.random() * 6.283;
          const s = 0.5 + Math.random() * 2.3;
          p[o + 1] = f + 0.03;
          v[o] = Math.cos(b) * s;
          v[o + 2] = Math.sin(b) * s;
          v[o + 1] = 0.8 + 3.1 * Math.random() ** 1.6;
          v[o + 3] = 2;
          p[o + 3] = 0.2 + 0.5 * Math.random();
          this.age[i] = 0;
        } else v[o + 3] = 0;
        continue;
      }
      // the wall, asked now and then
      if (i % 3 === this.turn && this.rock(x, y, z) < 0.05) {
        if (kind === 2) v[o + 3] = 0;
        else {
          v[o] = lip.ox * (0.2 + 0.6 * Math.random()) + (Math.random() - 0.5) * 1.2;
          v[o + 2] = lip.oz * (0.2 + 0.6 * Math.random()) + (Math.random() - 0.5) * 1.2;
          v[o + 1] *= 0.55;
          p[o] += v[o] * 0.05;
          p[o + 2] += v[o + 2] * 0.05;
        }
      }
    }
  }
}
