/**
 * PITCH - mason-legs.js: the Mason's thirty-six legs on natural rock. They carry it: nothing here is a played animation.
 *   a hold      before a leg is lifted it knows where it will stand next: beside the way the body is about to take, on rock it can reach. Of nine places it takes the one with
 *               the best hold: an edge to hook over rather than a hollow, rock that faces it, not behind other rock, not where another foot stands.
 *   a step      the claw comes out the way it went in, the leg swings over whatever is in between, opens, strikes a little past the place, and is drawn back onto it, and in.
 *   a stand     from then on the claw does not move by a hair until it is lifted again. The body goes past it: first the leg pulls, then it pushes.
 *   the wave    a clock that goes with the way travelled (mason-sim.js: gait) lifts the legs one after the other from the tail to the head, left against right.
 *   the body    hangs on what stands (haul): every section is drawn to the side whose legs pull, sinks (down, as the world has it) where legs are in the air, and rolls to the side without
 *               a hold. The whole of it goes forward in pulls, as the front legs haul (mason-sim.js: heave).
 * Frames as in The Lantern (masonLegs.js): twelve numbers a section: place, forward, up, right. Nothing is allocated while it runs.
 */
import { MasonLegs, GAIT_MASON } from '../../abyssal-tether-3d/src/render/mason/masonLegs.js';
import { frame, frameMap, setWorld, solve2 } from '../../abyssal-tether-3d/src/render/mason/masonPose.js';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const ease = (t) => t * t * (3 - 2 * t);
const hash = (n) => {
  const s = Math.sin(n * 91.7 + 47.3) * 43758.5453;
  return s - Math.floor(s);
};

/** how it walks at a speed (m/s): how far a foot is carried from before the hip to behind it, what share of the time it stands, and the way the body goes in a whole round (shares of a leg's length, m) */
export const LONG = 5.35; // a leg, m
export function pace(v) {
  const k = clamp(v / 10);
  const half = 0.19 + 0.12 * k;
  const stand = 0.72 - 0.17 * k;
  return { half, stand, round: (2 * half * LONG) / stand };
}
const WAVE = 0.14; // how much later than the leg behind it a leg is lifted (of a round)
/** the places it weighs against each other: further on, further out (of a leg's length) */
const TRY = [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.13], [0, -0.13], [0.1, 0.11], [-0.1, 0.11], [0.1, -0.12], [-0.1, -0.12]];
/** ... and when none of those will do */
const SEEK = [[0.24, 0.02], [-0.24, 0.02], [0, 0.26], [0, -0.24], [0.2, 0.2], [-0.2, 0.2], [0.22, -0.2], [-0.22, -0.2], [0.4, 0], [-0.4, 0], [0.05, 0.4], [0.35, 0.3], [-0.35, 0.3]];
const IN = 0.085; // m the claw goes into the rock
const AS = 0.36; // m to either side: is it an edge?

export class CaveLegs extends MasonLegs {
  constructor(bones, meta, size) {
    super(bones, meta, GAIT_MASON, size);
    this.cave = null; // (comes with the level)
    this.v = 0; // m/s along its own way, and the clock (cycle): the creature says it
    this.stride = Infinity; // (the clock is the creature's own)
    const n = (this.n = 1 + Math.max(...this.legs.map((L) => L.point)));
    for (const L of this.legs) {
      // from the neck to the tail: in front they reach out and haul, behind they shove
      const k = (L.point - 1) / (n - 2);
      Object.assign(L, { led: L.kind === 'lead', kind: 'follower', long: L.reach * size, fore: 0.2 - 0.42 * k, wide: 0.42 + 0.1 * Math.sin(Math.PI * k), load: 0, due: -1, low: 0, q: 0 });
      Object.assign(L, { mx: 0, my: 1, mz: 0, hi: 0, gx: 0, gy: -1, gz: 0, ex: 0, ey: 0, ez: 0, idle: 2 + 9 * hash(L.seed * 3.7), fixed: false, turned: false });
      this._size(L, L.long);
      L.phi = -L.point * WAVE + (L.side > 0 ? 0.5 : 0);
      L.cw = 14;
    }
    this.pair = this.legs.map((L) => this.legs.find((M) => M !== L && M.point === L.point));
    this.near = this.legs.map((L) => this.legs.filter((M) => M !== L && Math.abs(M.point - L.point) <= 2 && M.side === L.side));
    this.at = new Float64Array(32);
    this.qa = new Float64Array(12);
    this.qb = new Float64Array(12);
    this.best = new Float64Array(9);
    this.G = { x: 0, y: -1, z: 0 };
    this.N = { x: 0, y: 1, z: 0 };
    this.P = { x: 0, y: 0, z: 0 };
    // the body on its legs: to the side, down, roll; where and how fast
    this.b = new Float64Array(20 * 6);
    this.up = new Float64Array(20 * 2).fill(1); // what stands on either side of a section, eased
  }

  /** how long its parts are: the nearest and the furthest the wrist can be from the hip (it does not fold up altogether) */
  _size(L, long) {
    const P = L.proto;
    const s = clamp((long * 1.04) / P.total, 0.5 * this.size, 1.9);
    Object.assign(L, { long, sl: s, hl: P.h * s, lo: Math.abs(P.a - P.b) * s * 1.07, hi2: (P.a + P.b) * s * 0.985 });
  }

  reset() {
    super.reset();
    for (const L of this.legs) (L.load = 1), (L.due = -1);
    this.b?.fill(0);
    this.up?.fill(1);
  }

  /** the body `a` metres further along its own way than section i: a frame into Q */
  ahead(F, i, a, Q) {
    const at = this.at;
    const end = 19;
    const s = at[i] - a;
    if (s <= 0 || s >= at[end]) {
      const j = s <= 0 ? 1 : end;
      const d = s <= 0 ? -s : at[end] - s;
      const e = (s <= 0 ? 0 : end) * 12;
      for (let k = 3; k < 12; k++) Q[k] = F[j * 12 + k];
      for (let k = 0; k < 3; k++) Q[k] = F[e + k] + Q[3 + k] * d;
      return Q;
    }
    let j = i;
    while (j > 0 && at[j] > s) j--;
    while (j < end - 1 && at[j + 1] < s) j++;
    const t = (s - at[j]) / (at[j + 1] - at[j] || 1);
    const o = j * 12;
    for (let k = 0; k < 12; k++) Q[k] = F[o + k] + (F[o + 12 + k] - F[o + k]) * t;
    for (let g = 3; g < 12; g += 3) {
      const l = Math.hypot(Q[g], Q[g + 1], Q[g + 2]) || 1;
      Q[g] /= l;
      Q[g + 1] /= l;
      Q[g + 2] /= l;
    }
    return Q;
  }

  /** the rock beside a place at the body's height: the nearest way down to it. False: none within a leg's length */
  _stone(hx, hy, hz, x, y, z, Q, side, long) {
    const c = this.cave;
    const P = this.P;
    let dx;
    let dy;
    let dz;
    let max;
    if (c.dist(x, y, z) < 0.06) {
      // (that place is in the rock: then the rock before it)
      dx = x - hx;
      dy = y - hy;
      dz = z - hz;
      max = Math.hypot(dx, dy, dz);
      x = hx;
      y = hy;
      z = hz;
    } else {
      const w = 0.34 * side;
      dx = w * Q[9] - Q[6];
      dy = w * Q[10] - Q[7];
      dz = w * Q[11] - Q[8];
      max = long;
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l;
    dy /= l;
    dz /= l;
    const t = c.ray(x, y, z, dx, dy, dz, max, 0);
    if (!(t <= max)) return false;
    P.x = x + dx * t;
    P.y = y + dy * t;
    P.z = z + dz * t;
    return true;
  }

  /** onto the surface exactly */
  _touch() {
    const { P, N, cave: c } = this;
    for (let k = 0; k < 6; k++) {
      const d = c.normal(P.x, P.y, P.z, N, k ? 0.12 : 0.22);
      if (Math.abs(d) < 0.01) return true;
      const m = d * (k < 2 ? 1 : 0.6); // (on a sharp edge a full step jumps from side to side)
      P.x -= N.x * m;
      P.y -= N.y * m;
      P.z -= N.z * m;
    }
    return Math.abs(c.dist(P.x, P.y, P.z)) < 0.06;
  }

  /** how a claw goes in at P: like an ice axe, from above, towards the body, against the pull (stretched out, it just reaches) */
  _hook(hx, hy, hz, long) {
    const { P, N, G } = this;
    let ix = hx - P.x;
    let iy = hy - P.y;
    let iz = hz - P.z;
    const d = ix * N.x + iy * N.y + iz * N.z;
    ix -= N.x * d;
    iy -= N.y * d;
    iz -= N.z * d;
    const l = Math.hypot(ix, iy, iz) || 1;
    const k = (0.42 * clamp((0.8 - l / long) * 4, -0.6, 1)) / l;
    const down = 0.42; // (down along the rock: -y + n * n.y)
    const x = -N.x + down * N.x * N.y + k * ix;
    const y = -N.y + down * (N.y * N.y - 1) + k * iy;
    const z = -N.z + down * N.z * N.y + k * iz;
    const g = Math.hypot(x, y, z) || 1;
    G.x = x / g;
    G.y = y / g;
    G.z = z / g;
  }

  /** Where leg li stands next, when it comes down in `dur` seconds: L.tx.., the rock's normal, the way the claw goes in (L.g). L.air: nowhere */
  _plan(li, F, v, dur, far, wide) {
    const L = this.legs[li];
    const { P, N, G: H, best, cave: c } = this;
    const long = L.long;
    const s = L.side;
    const A = this.ahead(F, L.point, v * dur, this.qa);
    const hx = A[0] + A[9] * L.ox0 + A[6] * L.oy0;
    const hy = A[1] + A[10] * L.ox0 + A[7] * L.oy0;
    const hz = A[2] + A[11] * L.ox0 + A[8] * L.oy0;
    const B = this.ahead(F, L.point, v * dur + (far + L.fore) * long, this.qb);
    const out = (L.wide + 0.15 * wide) * long;
    let low = Infinity;
    L.air = false;
    for (let i = -1; i < TRY.length + SEEK.length; i++) {
      if (i === TRY.length && low < 1) break;
      const T = i < TRY.length ? TRY[i] : SEEK[i - TRY.length];
      let cost;
      if (i < 0) {
        // the rock that is nearest to the hip: always something, seldom good
        P.x = hx;
        P.y = hy;
        P.z = hz;
        cost = 1.1;
      } else {
        const a = T[0] * long;
        const b = s * (out + T[1] * long);
        if (!this._stone(hx, hy, hz, B[0] + B[3] * a + B[9] * b + B[6] * L.oy0, B[1] + B[4] * a + B[10] * b + B[7] * L.oy0, B[2] + B[5] * a + B[11] * b + B[8] * L.oy0, B, s, long)) continue;
        cost = Math.abs(T[0]) * 0.9 + Math.abs(T[1]) * 0.7;
      }
      if (!this._touch()) continue;
      const dx = P.x - hx;
      const dy = P.y - hy;
      const dz = P.z - hz;
      const l = Math.hypot(dx, dy, dz);
      this._hook(hx, hy, hz, long);
      const w = Math.hypot(dx - H.x * L.hl, dy - H.y * L.hl, dz - H.z * L.hl); // hip to wrist
      if (w > L.hi2 || w < L.lo) continue;
      if (w > L.hi2 * 0.93) cost += 4 * (w / L.hi2 - 0.93);
      if (w < L.lo * 1.25) cost += 2 * (1.25 - w / L.lo);
      cost += 0.6 * Math.max(0, 0.45 - (N.x * B[6] + N.y * B[7] + N.z * B[8]));
      // an edge is a hold, a hollow is none
      cost -= 0.3 * clamp((c.dist(P.x + B[3] * AS, P.y + B[4] * AS, P.z + B[5] * AS) + c.dist(P.x - B[3] * AS, P.y - B[4] * AS, P.z - B[5] * AS)) * 1.6, -1, 1);
      for (const M of this.near[li]) {
        const q = M.step >= 0;
        const d = Math.hypot((q ? M.tx : M.fx) - P.x, (q ? M.ty : M.fy) - P.y, (q ? M.tz : M.fz) - P.z);
        if (d < long * 0.12) cost += 0.5 * (1 - d / (long * 0.12));
      }
      if (cost < low && l > 0.5 && c.ray(hx, hy, hz, dx / l, dy / l, dz / l, l, 0) < l - 0.45) cost += 1.2;
      if (cost >= low) continue;
      low = cost;
      best[0] = P.x;
      best[1] = P.y;
      best[2] = P.z;
      best[3] = N.x;
      best[4] = N.y;
      best[5] = N.z;
      best[6] = H.x;
      best[7] = H.y;
      best[8] = H.z;
    }
    if (low === Infinity) {
      L.air = true;
      L.tx = hx + B[9] * s * out - B[6] * long * 0.4;
      L.ty = hy + B[10] * s * out - B[7] * long * 0.4;
      L.tz = hz + B[11] * s * out - B[8] * long * 0.4;
      [L.nx, L.ny, L.nz] = [0, 0, 0];
      return;
    }
    L.nx = best[3];
    L.ny = best[4];
    L.nz = best[5];
    L.gx = best[6];
    L.gy = best[7];
    L.gz = best[8];
    L.tx = best[0] + L.gx * IN;
    L.ty = best[1] + L.gy * IN;
    L.tz = best[2] + L.gz * IN;
  }

  /** the leg leaves where it is */
  _go(L, dur, F) {
    const o = L.point * 12;
    const c = this.cave;
    L.ox = L.fx;
    L.oy = L.fy;
    L.oz = L.fz;
    L.step = 0;
    L.dur = dur;
    L.n++;
    L.due = -1;
    L.turned = false;
    L.load = 0;
    // over what lies in between: away from the rock at both ends, as high as it must
    let mx = F[o + 6] + 0.6 * (L.ex + L.nx);
    let my = F[o + 7] + 0.6 * (L.ey + L.ny);
    let mz = F[o + 8] + 0.6 * (L.ez + L.nz);
    const ml = Math.hypot(mx, my, mz) || 1;
    L.mx = mx /= ml;
    L.my = my /= ml;
    L.mz = mz /= ml;
    let h = L.long * (L.feels ? 0.15 : 0.11);
    for (let k = 1; k < 4; k++) {
      const t = k / 4;
      const a = Math.sin(Math.PI * t);
      const d = c.dist(L.ox + (L.tx - L.ox) * t + mx * h * a, L.oy + (L.ty - L.oy) * t + my * h * a, L.oz + (L.tz - L.oz) * t + mz * h * a);
      if (d < 0.3) h = Math.min(L.long * 0.34, h + (0.3 - d) / a);
    }
    L.hi = h;
    [L.ex, L.ey, L.ez] = [L.nx, L.ny, L.nz]; // (the rock it is going to stand on)
  }

  /** (The Lantern's legs that have been up in the air ask this when they come down again) */
  _probeSurface(L) {
    this._plan(this.legs.indexOf(L), this._F, 0, 0, 0, 0);
  }

  /** never both of a pair: one of them holds on (when it runs, they change over in the air) */
  _canStep(li, speed) {
    const P = this.pair[li];
    return !(P && P.step >= 0 && P.step < 0.85 - 0.03 * Math.min(speed, 12) && !P.air);
  }

  /** hip to wrist: how much too far, or too near, for its bones (m; - : within `more` of what they can do) */
  _off(L, x, y, z, more) {
    const d = Math.hypot(x, y, z);
    return Math.max(d - L.hi2, L.lo - d) - more;
  }

  /** one leg's mind. v: how fast its section goes along its own way, m/s (- : backwards) */
  _walk(li, dt, F, v, G, freeze, M) {
    const L = this.legs[li];
    const o = L.point * 12;
    const long = L.long;
    const hx = L.hipX;
    const hy = L.hipY;
    const hz = L.hipZ;
    const wide = M ? M.brace[L.point] : 0;
    const speed = Math.abs(v);
    const dir = v < -0.05 ? -1 : 1;
    if (!L.placed || !(dt > 0)) {
      // the first time it is seen: every leg somewhere in its round, as if it had been walking all along
      const p = this.cycle - L.phi;
      const t = clamp((p - Math.floor(p) - (1 - G.stand)) / G.stand);
      this._plan(li, F, 0, 0, speed > 0.15 ? dir * G.half * (1 - 2 * t) * 0.8 : 0, wide);
      L.fx = L.tx;
      L.fy = L.ty;
      L.fz = L.tz;
      [L.ex, L.ey, L.ez] = [L.nx, L.ny, L.nz];
      L.placed = true;
      L.step = -1;
      L.load = 1;
      L.due = -1;
      L.lastCyc = Math.floor(p);
      L.br = wide;
      return 0;
    }
    if (freeze) return L.step < 0 ? 0 : 1;
    if (L.step >= 0) {
      L.step += dt / L.dur;
      const k = L.step;
      if (k >= 0.4 && !L.turned && !L.air) {
        // (halfway there it looks again: has the body gone another way than it thought?)
        L.turned = true;
        const left = L.dur * (1 - k);
        const Q = this.ahead(F, L.point, v * left, this.qa);
        if (this._off(L, L.tx - L.gx * L.hl - Q[0], L.ty - L.gy * L.hl - Q[1], L.tz - L.gz * L.hl - Q[2], 0.55) > 0) {
          this._plan(li, F, v, Math.max(left, 0.1), speed > 0.3 ? dir * G.half * 0.7 : 0, wide);
          this._go(L, Math.max(left * 1.4, 0.1), F);
          L.turned = true;
          return 1;
        }
      }
      if (k >= 1) {
        L.fx = L.tx;
        L.fy = L.ty;
        L.fz = L.tz;
        L.step = -1;
        L.load = 0;
        L.br = wide;
        L.airT = (0.3 + 0.5 * hash(L.seed + L.n * 1.7)) / (1 + speed);
        if (L.air) return 1;
        if (this._off(L, L.fx - L.gx * L.hl - hx, L.fy - L.gy * L.hl - hy, L.fz - L.gz * L.hl - hz, 0.05) > 0) {
          // (it has come down where the body is not: on, at once)
          this._plan(li, F, v, 0.12, 0, wide);
          this._go(L, 0.12, F);
          return 1;
        }
        if (this.onLand) this.onLand(L.fx, L.fy, L.fz, L.side, L.led ? 1 : clamp(0.35 + speed / 9, 0, 0.9), L.led ? 1 : 0);
        return 0;
      }
      let e;
      let lift;
      let side = 0;
      if (L.feels) {
        // slowly: over to it, a touch beside it, up, a touch nearer, and only then its weight
        e = ease(clamp((k - 0.05) / 0.5));
        side = long * 0.09 * (k < 0.55 ? e : k < 0.76 ? 1 - ((k - 0.55) / 0.21) * 0.5 : 0.5 * (1 - (k - 0.76) / 0.24));
        lift = k < 0.55 ? Math.sin(Math.PI * (k / 0.55) ** 0.75) : 0.3 * Math.abs(Math.sin(((k - 0.55) / 0.225) * Math.PI));
      } else {
        // out, over, a hand's breadth too far, down hard, and drawn back into the hold
        e = k < 0.8 ? 1.055 * ease(clamp((k - 0.07) / 0.73)) : 1.055 - 0.055 * ease((k - 0.8) / 0.2);
        lift = Math.sin(Math.PI * k ** 0.78);
        lift *= 1 + 0.25 * Math.sin(Math.PI * k * 2);
      }
      lift *= L.hi;
      const a = L.seed * 2.4 + L.n;
      const ca = Math.cos(a) * side;
      const sa = Math.sin(a) * side;
      L.fx = L.ox + (L.tx - L.ox) * e + L.mx * lift + F[o + 9] * ca + F[o + 3] * sa;
      L.fy = L.oy + (L.ty - L.oy) * e + L.my * lift + F[o + 10] * ca + F[o + 4] * sa;
      L.fz = L.oz + (L.tz - L.oz) * e + L.mz * lift + F[o + 11] * ca + F[o + 5] * sa;
      return 1;
    }
    if (L.air) {
      // nothing in reach: it paws the air, comes along with the body, and looks again
      const t = this.t * 2.3 + L.seed * 1.7;
      const p = long * 0.08;
      const s = L.side * L.wide * long;
      const k = 1 - Math.exp(-dt * 9);
      const c = Math.cos(t) * p + s;
      const f = Math.sin(t * 1.3) * p + L.fore * long;
      const d = (0.35 + 0.05 * Math.sin(t * 0.7)) * long;
      L.fx += (hx + F[o + 9] * c + F[o + 3] * f - F[o + 6] * d - L.fx) * k;
      L.fy += (hy + F[o + 10] * c + F[o + 4] * f - F[o + 7] * d - L.fy) * k;
      L.fz += (hz + F[o + 11] * c + F[o + 5] * f - F[o + 8] * d - L.fz) * k;
      if ((L.airT -= dt) > 0) return 1;
      L.airT = (0.25 + 0.5 * hash(L.seed + L.n++ * 1.7)) / (1 + speed);
      const dur = clamp(1.2 / (speed + 0.1), 0.1, 0.3);
      this._plan(li, F, v, dur, speed > 0.3 ? dir * G.half * 0.6 : 0, wide);
      if (!L.air) {
        L.feels = 0;
        this._go(L, dur, F);
      }
      return 1;
    }
    // ---- it stands. How far has the body gone past it? 1: just put down, -1: as far behind as it goes
    L.load = Math.min(1, L.load + (dt * Math.max(speed, 1.5)) / (0.3 * long * G.half));
    const dx = L.fx - hx;
    const dy = L.fy - hy;
    const dz = L.fz - hz;
    const off = this._off(L, dx - L.wx * L.hl, dy - L.wy * L.hl, dz - L.wz * L.hl, 0);
    const q = (L.q = (dx * F[o + 3] + dy * F[o + 4] + dz * F[o + 5]) / (long * G.half) - L.fore / G.half);
    const p = this.cycle - L.phi;
    const cyc = Math.floor(p);
    if (cyc !== L.lastCyc) {
      L.lastCyc = cyc;
      if (speed > 0.15) L.due = p;
    }
    let go = L.due >= 0 && q * dir < 0.35;
    if (L.due >= 0 && p - L.due > 0.4) L.due = -1;
    let dur = ((1 - G.stand) * G.round) / Math.max(speed, 0.5);
    let to = dir * G.half;
    let hurry = false;
    if (off > 0 || q * dir < -1.5) {
      hurry = go = true;
      dur = Math.min(dur, 0.3);
    } else if (speed < 0.15) {
      to = 0;
      dur = 0.5;
      // it stands: now and then a leg feels for a better place
      L.idle -= dt * (1 + 4 * Math.min(1, Math.abs(q * G.half) / 0.3));
      if (L.idle <= 0 || Math.abs(wide - L.br) > 0.5) go = true;
      if (M && M.scrabble > 0.1 && (L.sc -= dt * M.scrabble) <= 0) {
        L.sc = 0.12 + 0.5 * hash(L.seed * 5.3 + L.n * 3.9);
        hurry = go = true;
        dur = 0.2;
        to = (hash(L.n * 2.7 + L.seed) - 0.5) * 0.3;
      }
    }
    if (!go || !(this._canStep(li, speed) || off > 0.12)) return 0;
    dur = clamp(dur, 0.085, 0.62);
    L.idle = 5 + 11 * hash(L.seed * 1.3 + L.n * 2.9);
    L.feels = !hurry && speed < 2.2 && hash(L.seed * 1.9 + L.n * 5.1) < 0.4 ? 1 : 0;
    if (L.feels) dur = Math.min(0.9, dur * 1.35);
    this._plan(li, F, v, dur, to, wide);
    this._go(L, dur, F);
    return 2;
  }

  /** the body hangs on its legs. F: the frames, before the last touches (mason-fear.js); uses what the legs did a moment ago */
  haul(dt, F, n, size) {
    if (!(dt > 0)) return;
    const { b, up } = this;
    n = Math.min(n, 20);
    const pull = (this.pulls ||= new Float64Array(40));
    pull.fill(0);
    const hold = (this.holds ||= new Float64Array(40));
    hold.fill(-1);
    for (const L of this.legs) {
      const i = L.point * 2 + (L.side > 0 ? 1 : 0);
      const on = L.step < 0 && !L.air && !L.free ? L.load : 0;
      hold[i] = on;
      pull[i] = on * clamp(L.q, -1, 1); // (in front of the hip it draws the body to itself, behind it pushes it off)
    }
    const h = Math.min(dt, 0.04);
    for (let i = 1; i < n; i++) {
      let side = 0;
      let w = 0;
      for (let j = -1; j <= 1; j++) {
        const g = (i + j) * 2;
        if (i + j < 1 || i + j >= 20 || hold[g] < 0) continue;
        const k = j ? 0.5 : 1;
        side += k * (pull[g + 1] - pull[g]);
        w += k;
      }
      for (let s = 0; s < 2; s++) {
        const g = i * 2 + s;
        const on = hold[g] < 0 ? up[g - 2] : hold[g];
        up[g] += (on - up[g]) * (1 - Math.exp(-h * 13));
      }
      const [l, r] = [up[i * 2], up[i * 2 + 1]];
      const o = i * 6;
      const k = Math.min(1, i / 3); // (the head keeps its place: it is where it looks and bites from)
      const to = [0.15 * k * size * (w ? side / w : 0), 0.3 * k * size * (1 - 0.5 * (l + r)), 0.13 * k * (r - l)];
      for (let a = 0; a < 3; a++) {
        const c = a === 1 ? 15 : 11;
        b[o + 3 + a] += (c * c * (to[a] - b[o + a]) - 1.1 * c * b[o + 3 + a]) * h;
        b[o + a] += b[o + 3 + a] * h;
      }
      const e = i * 12;
      const [x, d, t] = [clamp(b[o], -0.3, 0.3), clamp(b[o + 1], -0.05, 0.35), clamp(b[o + 2], -0.25, 0.25)];
      F[e] += F[e + 9] * x;
      F[e + 1] += F[e + 10] * x - d;
      F[e + 2] += F[e + 11] * x;
      const [cs, sn] = [Math.cos(t), Math.sin(t)];
      for (let a = 0; a < 3; a++) {
        const u = F[e + 6 + a];
        const g = F[e + 9 + a];
        F[e + 6 + a] = u * cs - g * sn;
        F[e + 9 + a] = g * cs + u * sn;
      }
    }
  }

  update(dt, F, S, limbs, level, freeze, lodFar, speed, mood) {
    const M = mood || null;
    this._F = F;
    if (dt > 0) this.t += dt;
    const at = this.at;
    at[0] = 0;
    for (let i = 1; i < 20; i++) at[i] = at[i - 1] + Math.hypot(F[i * 12] - F[i * 12 - 12], F[i * 12 + 1] - F[i * 12 - 11], F[i * 12 + 2] - F[i * 12 - 10]);
    const v = this.v;
    const G = pace(Math.abs(v));
    const ik = this._ik;
    const c = (this.cave = level?.cave || this.cave);
    if (!c) return;
    let nStep = 0;
    let nAir = 0;
    let nFree = 0;
    let slide = 0;
    let left = 0;
    for (let li = 0; li < this.legs.length; li++) {
      const L = this.legs[li];
      if (L.led && !L.fixed && limbs?.[L.simLimb]?.reach) this._size(L, limbs[L.simLimb].reach), (L.fixed = true);
      const o = L.point * 12;
      const s = S[L.point];
      const side = L.side;
      const P = L.proto;
      const fx = F[o + 3];
      const fy = F[o + 4];
      const fz = F[o + 5];
      const ux = F[o + 6];
      const uy = F[o + 7];
      const uz = F[o + 8];
      const rx = F[o + 9];
      const ry = F[o + 10];
      const rz = F[o + 11];
      const a = (L.ox0 = P.H[0] * s);
      const b = (L.oy0 = P.H[1] * s);
      const e = -P.H[2] * s;
      const HX = (L.hipX = F[o] + rx * a + ux * b + fx * e);
      const HY = (L.hipY = F[o + 1] + ry * a + uy * b + fy * e);
      const HZ = (L.hipZ = F[o + 2] + rz * a + uz * b + fz * e);
      const off = M ? this._free(L, dt, HX, HY, HZ, F, o, L.long, level, M) : 0;
      if (!off && L.step === 0 && L.dur === 0.34) this._go(L, 0.3, F); // (it has just come down out of the air)
      const r = off ? 1 : this._walk(li, dt, F, v, G, freeze, M);
      if (r) {
        nStep++;
        if (side < 0) left++;
      }
      if (off) nFree++;
      else if (L.air) nAir++;
      let tx = L.fx;
      let ty = L.fy;
      let tz = L.fz;
      // ---- where the claw points
      let cx = L.gx;
      let cy = L.gy;
      let cz = L.gz;
      let cw = 22;
      if (off) {
        cx = L.cx;
        cy = L.cy;
        cz = L.cz;
        cw = 9 + 26 * M.reach;
      } else if (L.air && L.step < 0) {
        cx = -ux;
        cy = -uy;
        cz = -uz;
        cw = 8;
      } else if (L.step >= 0) {
        // out of the hold backwards, hanging; then open, points first
        const k = L.step;
        const gx = L.tx - L.ox;
        const gy = L.ty - L.oy;
        const gz = L.tz - L.oz;
        const gl = Math.hypot(gx, gy, gz) || 1;
        const w = (k < 0.5 ? -1.2 * Math.sin((k / 0.5) * Math.PI * 0.7) : 0.9 * Math.sin(((k - 0.5) / 0.5) * Math.PI)) / gl;
        cx += gx * w;
        cy += gy * w;
        cz += gz * w;
        cw = Math.max(14, 3.2 / L.dur);
      } else if (M && !freeze) {
        // what runs up the body lifts each leg as it passes, and sets it down again: tak
        const n = M.tap[L.point];
        if (L.tapN < 0) L.tapN = n;
        if (n !== L.tapN) {
          L.tapN = n;
          if (L.tapT <= 0 && Math.abs(v) < 0.3) L.tapT = 0.22;
        }
        if (L.tapT > 0) {
          const was = L.tapT;
          L.tapT -= dt;
          const h = Math.sin(Math.PI * (1 - Math.max(0, L.tapT) / 0.22) ** 1.7) * L.long * 0.06;
          tx += L.nx * h;
          ty += L.ny * h;
          tz += L.nz * h;
          if (was > 0 && L.tapT <= 0 && this.onLand) this.onLand(tx, ty, tz, side, 0.3, 0);
        }
      }
      const l = Math.hypot(cx, cy, cz) || 1;
      const k = L.haveW && dt > 0 ? 1 - Math.exp(-dt * cw) : 1;
      L.wx += (cx / l - L.wx) * k;
      L.wy += (cy / l - L.wy) * k;
      L.wz += (cz / l - L.wz) * k;
      const wl = Math.hypot(L.wx, L.wy, L.wz);
      if (wl < 0.2) {
        L.wx = cx / l;
        L.wy = cy / l;
        L.wz = cz / l;
      } else {
        L.wx /= wl;
        L.wy /= wl;
        L.wz /= wl;
      }
      L.haveW = true;
      // ---- the leg itself: two bones and a claw. The knee goes up and out; under a low roof it lies down
      const { sl, hl } = L;
      const u = 1 - 0.85 * L.low;
      const out = side * (0.62 + 0.5 * L.low);
      const f = L.fore * 1.1;
      const px = ux * u + rx * out + fx * f;
      const py = uy * u + ry * out + fy * f;
      const pz = uz * u + rz * out + fz * f;
      const pl = Math.hypot(px, py, pz) || 1;
      solve2(ik, HX, HY, HZ, tx - L.wx * hl, ty - L.wy * hl, tz - L.wz * hl, P.a * sl, P.b * sl, px / pl, py / pl, pz / pl, 1.05);
      if (dt > 0) {
        const d = c.dist(ik[0], ik[1], ik[2]);
        L.low += ((d < 0.3 ? 1 : d > 0.7 ? 0 : L.low) - L.low) * (1 - Math.exp(-dt * (d < 0.3 ? 9 : 2.5)));
      }
      const gap = (L.gap = Math.hypot(ik[4] + L.wx * hl - tx, ik[5] + L.wy * hl - ty, ik[6] + L.wz * hl - tz));
      if (L.step < 0 && !L.free && !L.air && gap > slide) slide = gap;
      this._pose(L, sl, HX, HY, HZ, ux, uy, uz);
    }
    const q = this.stats;
    q.stepping = nStep;
    q.planted = this.legs.length - nStep;
    q.slide = q.slideLead = slide;
    q.free = nFree;
    q.air = nAir;
    this.loadL = left / 18;
    this.loadR = (nStep - left) / 18;
  }

  /** what has been solved (_ik: knee, stretch, wrist) onto the bones */
  _pose(L, sl, HX, HY, HZ, ux, uy, uz) {
    const ik = this._ik;
    const P = L.proto;
    const sc = sl * ik[3];
    let dx = ik[4] - HX;
    let dy = ik[5] - HY;
    let dz = ik[6] - HZ;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;
    let ax = ik[0] - HX;
    let ay = ik[1] - HY;
    let az = ik[2] - HZ;
    const d = ax * dx + ay * dy + az * dz;
    const qx = ax - dx * d;
    const qy = ay - dy * d;
    const qz = az - dz * d;
    const ql = Math.hypot(qx, qy, qz);
    const flat = ql < 1e-4;
    const nx = flat ? ux : (dy * qz - dz * qy) / ql;
    const ny = flat ? uy : (dz * qx - dx * qz) / ql;
    const nz = flat ? uz : (dx * qy - dy * qx) / ql;
    const al = Math.hypot(ax, ay, az) || 1;
    frame(this._fu, (ax /= al), (ay /= al), (az /= al), nx, ny, nz);
    frameMap(this._r, this._fu, sc, sc, sc, P.Fu);
    setWorld(L.upper.matrixWorld.elements, this._r, HX, HY, HZ);
    const lx = ik[4] - ik[0];
    const ly = ik[5] - ik[1];
    const lz = ik[6] - ik[2];
    const ll = Math.hypot(lx, ly, lz) || 1;
    frame(this._fl, lx / ll, ly / ll, lz / ll, nx, ny, nz);
    frameMap(this._r, this._fl, sc, sc, sc, P.Fl);
    const r = this._r;
    const last = L.lower.length - 1;
    for (let j = 0; j <= last; j++) {
      const f = L.off[j];
      const x = ik[0] + r[0] * f[0] + r[1] * f[1] + r[2] * f[2];
      const y = ik[1] + r[3] * f[0] + r[4] * f[1] + r[5] * f[2];
      const z = ik[2] + r[6] * f[0] + r[7] * f[1] + r[8] * f[2];
      if (j === last && frame(this._fh, L.wx, L.wy, L.wz, nx, ny, nz)) {
        frameMap(this._rh, this._fh, sl, sl, sl, P.Fh);
        setWorld(L.lower[j].matrixWorld.elements, this._rh, x, y, z);
      } else setWorld(L.lower[j].matrixWorld.elements, r, x, y, z);
    }
  }
}
