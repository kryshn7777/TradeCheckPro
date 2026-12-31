/* THE LANTERN — sim/bloodPool.js
 * MASON_BLOOD.md: blood on the floor, as a fluid. ("The blood from the Mason needs to be poured on the floor … make a low resolution fluid simulation.")
 *
 * Shallow water made thick: a few square patches of floor, each a grid of coarse cells (12 cm). A cell knows the stone under it and how deep the blood
 * stands in it; blood runs to the lower of two neighbours, the faster the deeper it is, and stops when only a film is left. So it
 *   spreads into a pool with tongues, along the unevenness of the stone,
 *   stops at walls, runs down steps,
 *   runs over an edge and drips from it (`onSpill`), into a pool on the ledge below,
 *   dries, and leaves its mark for a while.
 *
 *   pour(level, x, y, z, volume)   m3 of blood arrive on a floor        step(dt, level)        depthAt(x, y, z)
 * Pure (no three.js, no DOM), deterministic, no garbage per frame. The drawing (render/bloodPoolView.js) reads `patches`.
 */
export const POOL = Object.freeze({
  patches: 5,
  n: 44, // cells along a side
  cell: 0.12, // m
  hz: 30,
  film: 0.0024, // m that clings to the stone and does not run any more
  fast: 0.014, // m deep: it runs as fast as it can
  relief: 0.026, // m: the unevenness of the stone
  dry: 2.6e-5, // m/s
  full: 0.034, // m3 a patch takes; the nearer to it, the less of what falls still counts
  stain: 45, // s the mark stays when it has dried
  spill: 2.6e-4, // m3 that hang at an edge before a drop falls
  rays: 40, // looks at the stone per step
});

const N = POOL.n;
const NN = N * N;
const C = POOL.cell;
const WALL = 1e3;
const HOLE = -1e3;
const STEP = [1, 0, -1, 0, 0, 1, 0, -1];

const hash = (i, j) => {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const wave = (x, z) => {
  const i = Math.floor(x);
  const j = Math.floor(z);
  let u = x - i;
  let v = z - j;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  const a = hash(i, j);
  const b = hash(i, j + 1);
  return a + (hash(i + 1, j) - a) * u + (b + (hash(i + 1, j + 1) - b) * u - a - (hash(i + 1, j) - a) * u) * v;
};
/** The unevenness of the stone at a place, metres. */
export const reliefAt = (x, z) => POOL.relief * (0.55 * wave(x * 1.1, z * 1.1) + 0.45 * Math.abs(2 * wave(x * 2.3 + 9, z * 2.3) - 1));

class Patch {
  constructor(k) {
    this.k = k;
    this.on = false;
    this.ox = 0; // the corner of cell 0, 0
    this.oz = 0;
    this.y = 0;
    this.G = new Float32Array(NN); // the stone; NaN = not looked at yet
    this.R = new Float32Array(NN); // the stone and its unevenness
    this.D = new Float32Array(NN); // the blood on it
    this.S = new Float32Array(NN); // the mark it leaves
    this.F = new Float32Array(NN); // what flows this step
    this.vol = 0; // of blood, in metres of depth
    this.quiet = 0; // s since something fell on it
    this.lo = new Int32Array(2); // the cells in use
    this.hi = new Int32Array(2);
    this.version = 0; // changes when other cells are wet
  }
}

export class BloodPool {
  constructor() {
    this.patches = [];
    for (let k = 0; k < POOL.patches; k++) this.patches.push(new Patch(k));
    this.onSpill = null; // (x, y, z, nx, nz) a drop leaves an edge
    this._hit = {};
    this._acc = 0;
    this._rays = 0;
    this._edge = 0;
    this.changed = 0;
    this.stats = { poured: 0, spilled: 0, lost: 0, dried: 0 };
  }

  reset() {
    for (const p of this.patches) p.on = false;
    this._edge = 0;
    this.changed++;
  }

  _find(x, y, z) {
    for (const p of this.patches) {
      if (!p.on || Math.abs(p.y - y) > 1.1) continue;
      const i = Math.floor((x - p.ox) / C);
      const j = Math.floor((z - p.oz) / C);
      if (i < 3 || j < 3 || i > N - 4 || j > N - 4) continue;
      const g = p.G[j * N + i];
      if (g === g && (g > 900 || g < -900 || Math.abs(g - y) > 0.25)) continue; // (another floor)
      return p;
    }
    return null;
  }

  /** Depth of the blood at a place on a floor (0 = none), metres. */
  depthAt(x, y, z) {
    for (const p of this.patches) {
      if (!p.on) continue;
      const i = Math.floor((x - p.ox) / C);
      const j = Math.floor((z - p.oz) / C);
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const o = j * N + i;
      if (p.D[o] > 0 && Math.abs(p.G[o] - y) < 0.3) return p.D[o];
    }
    return 0;
  }

  _open(x, y, z) {
    let best = null;
    for (const p of this.patches) {
      if (!p.on) {
        best = p;
        break;
      }
      if (!best || p.quiet > best.quiet) best = p;
    }
    const p = best;
    p.on = true;
    p.ox = (Math.floor(x / C) - (N >> 1)) * C;
    p.oz = (Math.floor(z / C) - (N >> 1)) * C;
    p.y = y;
    p.G.fill(NaN);
    p.D.fill(0);
    p.S.fill(0);
    p.F.fill(0);
    p.vol = 0;
    p.lo.fill(N >> 1);
    p.hi.fill(N >> 1);
    p.version++;
    this.changed++;
    return p;
  }

  /** The stone under a cell, seen from a neighbour that stands at height y. */
  _look(level, p, o, i, j, y) {
    if (this._rays <= 0) return false;
    this._rays--;
    const x = p.ox + (i + 0.5) * C;
    const z = p.oz + (j + 0.5) * C;
    const h = level.raycast(x, y + 0.42, z, 0, -1, 0, 1.3, this._hit);
    const g = !h ? HOLE : h.t < 0.02 ? WALL : h.y;
    p.G[o] = g;
    p.R[o] = g + (g > -900 && g < 900 ? reliefAt(x, z) : 0);
    return true;
  }

  pour(level, x, y, z, volume) {
    if (!level || !level.raycast || !(volume > 0)) return false;
    let p = this._find(x, y, z);
    if (!p) p = this._open(x, y, z);
    const i0 = Math.floor((x - p.ox) / C);
    const j0 = Math.floor((z - p.oz) / C);
    const o0 = j0 * N + i0;
    this._rays = Math.max(this._rays, 1);
    if (p.G[o0] !== p.G[o0] && !this._look(level, p, o0, i0, j0, y)) return false;
    if (p.G[o0] > 900 || p.G[o0] < -900) return false;
    const room = Math.max(0, 1 - (p.vol * C * C) / POOL.full);
    const d = (volume * room) / (C * C);
    // half of it here, the rest round about
    p.D[o0] += d * 0.5;
    let put = d * 0.5;
    for (let k = 0; k < 8; k += 2) {
      const o = o0 + STEP[k] + STEP[k + 1] * N;
      const g = p.G[o];
      const q = g === g && Math.abs(g - p.G[o0]) < 0.05 ? o : o0;
      p.D[q] += d * 0.125;
      put += d * 0.125;
    }
    p.vol += put;
    p.quiet = 0;
    p.lo[0] = Math.min(p.lo[0], i0 - 1);
    p.lo[1] = Math.min(p.lo[1], j0 - 1);
    p.hi[0] = Math.max(p.hi[0], i0 + 1);
    p.hi[1] = Math.max(p.hi[1], j0 + 1);
    this.stats.poured += put * C * C;
    return true;
  }

  step(dt, level) {
    this._acc = Math.min(this._acc + dt, 0.1);
    const h = 1 / POOL.hz;
    while (this._acc >= h) {
      this._acc -= h;
      this._rays = POOL.rays;
      for (const p of this.patches) if (p.on) this._run(p, h, level);
    }
  }

  _run(p, dt, level) {
    const { G, R, D, S, F } = p;
    p.quiet += dt;
    let i0 = N;
    let i1 = -1;
    let j0 = N;
    let j1 = -1;
    let any = false;
    if (p.vol > 0) {
      // where it runs
      for (let j = p.lo[1]; j <= p.hi[1]; j++) {
        for (let i = p.lo[0]; i <= p.hi[0]; i++) {
          const o = j * N + i;
          const d = D[o];
          if (d <= 0) continue;
          if (S[o] === 0) {
            // newly wet: the stone all round it is needed (to run on, and to draw its edge)
            let all = true;
            for (let b = -1; b <= 1; b++) {
              for (let a = -1; a <= 1; a++) {
                const q = o + a + b * N;
                if (G[q] !== G[q] && !this._look(level, p, q, i + a, j + b, G[o])) all = false;
              }
            }
            if (!all) continue; // (next step)
            p.version++;
          }
          if (S[o] < 1) S[o] = Math.min(1, S[o] + 0.02 + dt * 5);
          const run = d - POOL.film;
          if (run <= 0) continue;
          const top = R[o] + d;
          const rate = 0.24 * Math.min(1, 0.12 + d / POOL.fast);
          for (let k = 0; k < 8; k += 2) {
            const a = i + STEP[k];
            const b = j + STEP[k + 1];
            if (a < 1 || b < 1 || a > N - 2 || b > N - 2) continue; // the end of the patch holds it
            const q = b * N + a;
            const g = G[q];
            if (g !== g || g > 900) continue;
            if (g < -900) {
              const v = run * rate;
              F[o] -= v;
              this._drip(v * C * C, p, i, j, k, G[o]);
              continue;
            }
            const fall = top - R[q] - D[q];
            if (fall <= 0) continue;
            const v = Math.min(run, fall * 0.5) * rate;
            F[o] -= v;
            F[q] += v;
          }
        }
      }
    }
    let vol = 0;
    const lose = POOL.dry * dt;
    const fade = dt / POOL.stain;
    const a0 = Math.max(1, p.lo[0] - 1);
    const a1 = Math.min(N - 2, p.hi[0] + 1);
    const b1 = Math.min(N - 2, p.hi[1] + 1);
    for (let j = Math.max(1, p.lo[1] - 1); j <= b1; j++) {
      for (let i = a0; i <= a1; i++) {
        const o = j * N + i;
        let d = D[o] + F[o];
        F[o] = 0;
        if (d > 0) {
          d -= lose;
          if (d <= 0) d = 0;
        } else if (S[o] > 0) S[o] = Math.max(0, S[o] - fade);
        D[o] = d;
        vol += d;
        if (d > 0 || S[o] > 0) {
          any = true;
          if (i < i0) i0 = i;
          if (i > i1) i1 = i;
          if (j < j0) j0 = j;
          if (j > j1) j1 = j;
        }
      }
    }
    p.vol = vol;
    if (!any) {
      p.on = false;
      this.changed++;
      return;
    }
    p.lo[0] = i0;
    p.lo[1] = j0;
    p.hi[0] = i1;
    p.hi[1] = j1;
  }

  _drip(v, p, i, j, k, y) {
    this._edge += v;
    if (this._edge < POOL.spill) return;
    this._edge = 0;
    this.stats.spilled++;
    const nx = STEP[k];
    const nz = STEP[k + 1];
    if (this.onSpill) this.onSpill(p.ox + (i + 0.5 + nx * 0.62) * C, y - 0.04, p.oz + (j + 0.5 + nz * 0.62) * C, nx, nz);
  }
}
