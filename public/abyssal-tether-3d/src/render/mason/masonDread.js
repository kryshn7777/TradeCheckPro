/* THE LANTERN — render/mason/masonDread.js
 * MASON_BODY.md: how the whole of it reacts to you. Pure (no three), deterministic, no allocation per frame.
 *
 *   the head      looks at you in darts, like a bird: it holds still, then the gaze jumps. While it stares, the head tips over in hard little
 *                 steps (a crack each); on the lock it is upright again at once and dead still.
 *   the sections  each spine point has its own springs (hump, side, roll). When the head has found you every section turns its flank to you, one
 *                 after the other down to the tail. Before the blow a swelling runs from the tail to the head, faster and faster (the legs of the
 *                 section it passes tap); on the lock all of it clenches; the blow cracks through it like a whip; a wound runs out both ways.
 *   the mood      what the legs (masonLegs.js) and the voice read: brace / tap / flinch per section, raise, reach, feel, scrabble, the aim
 *
 *   update(dt, ph, s)          ph: attackPhase.js; s {mode: the pattern's mode, grab: {x, y, z}|null, speed, reduced}
 *   apply(dt, F, n, size)      over the spine frames (F: pos, fwd, up, right x n), before the bones; scale(S): the block sizes
 *   hurt(k, i)                 a wound at spine point i
 */
export const DREAD = Object.freeze({
  dart: 0.055, // rad: how far you get off its gaze before the head jumps after you
  dartMax: 0.7, // s: it looks again at least this often
  tilt: 0.62, // rad: how far the head tips while it stares
  tiltStill: 0.95,
  tiltAbove: 1.25,
  tiltStep: 0.15, // rad a crack
  hump: 0.24, // m (x size): the swelling that runs up the body
  swell: 0.05, // ... and how much thicker the section gets
  crouch: 0.2, // m (x size): the braced body goes down on its legs
  roll: 0.44, // rad a section turns toward you
  lean: 0.22, // m (x size)
  whip: 7.5, // m/s (x size) the blow gives each section
  whipSpeed: 52, // sections/s
});

const PULSES = 8;
const WAVES = 4;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (v) => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  return t * t * (3 - 2 * t);
};
const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** track, tilt, brace, raise, reach, gather (the swellings), clench, scrabble. */
const P = Object.freeze({
  idle: [0, 0, 0, 0, 0, 0, 0, 0],
  stalk: [0.7, 0.35, 0, 0, 0, 0.12, 0, 0],
  dash: [1, 0, 0, 0, 0, 0, 0, 0],
  rise: [1, 0, 1, 1, 0, 0.45, 0, 0],
  stare: [1, 1, 1, 1, 0, 1, 0, 0],
  lock: [1, 0, 1, 1, 0, 0, 1, 0],
  strike: [1, 0, 1, 1, 1, 0, 0, 0],
  recoil: [1, 0, 0.6, 0.8, 0, 0, 0, 0],
  feint: [1, 0, 0.6, 1, 0.55, 0, 0.4, 0],
  crouch: [1, 0, 1, 0.25, 0, 1, 0.5, 0],
  leap: [1, 0, 0, 1, 0.7, 0, 0, 0],
  panic: [1, 0, 0, 0, 0, 0.3, 0, 1],
  heave: [1, 0, 1, 0, 0, 0.8, 0.3, 0.25],
  still: [1, 1.5, 0.7, 0.6, 0, 0, 0.35, 0],
  bite: [1, 0, 0.4, 0.5, 0.3, 0.3, 0, 0.45],
  rage: [1, 0, 0.6, 0.7, 0.3, 1, 0, 0.6],
});

export class MasonDread {
  constructor(n = 20) {
    this.n = n;
    this.on = false; // it knows where you are: the head follows `look`
    this.track = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.lookZ = 0;
    this.tilt = 0;
    this.cracks = 0;
    this.darts = 0;
    this.onCrack = null; // (k 0..1) => void
    this.hump = new Float32Array(n);
    this.humpV = new Float32Array(n);
    this.side = new Float32Array(n);
    this.sideV = new Float32Array(n);
    this.roll = new Float32Array(n);
    this.rollV = new Float32Array(n);
    this.swell = new Float32Array(n);
    this.notice = new Float32Array(n);
    this.mood = {
      brace: new Float32Array(n),
      flinch: new Float32Array(n),
      tap: new Uint16Array(n), // counts the swellings that have passed
      raise: 0,
      reach: 0,
      feel: 0,
      scrabble: 0,
      clench: 0,
      aimX: 0,
      aimY: 0,
      aimZ: 0,
      grab: false,
      gx: 0,
      gy: 0,
      gz: 0,
      t: 0,
      side: 1,
    };
    this._pp = new Float32Array(PULSES).fill(-9); // where each swelling is (spine points)
    this._pa = new Float32Array(PULSES);
    this._wi = new Int16Array(WAVES).fill(-1); // the whips: from which point, how old, how hard
    this._wt = new Float32Array(WAVES);
    this._wk = new Float32Array(WAVES);
    this._n = 0; // attacks seen (picks the side)
    this.reset();
  }

  reset() {
    for (const a of [this.hump, this.humpV, this.side, this.sideV, this.roll, this.rollV, this.swell, this.notice, this.mood.brace, this.mood.flinch]) a.fill(0);
    this._pp.fill(-9);
    this._wi.fill(-1);
    this.on = false;
    this.track = this.tilt = this._tiltV = this._tiltGoal = this._stareT = 0;
    this._have = false;
    this._dartT = this._gather = this._clench = this._next = 0;
    this._phase = 'idle';
    this._still = true;
    const m = this.mood;
    m.raise = m.reach = m.feel = m.scrabble = m.clench = 0;
    m.grab = false;
  }

  hurt(k, i = 2) {
    this._wave(clamp(i | 0, 0, this.n - 1), clamp(k, 0.2, 1.4));
  }

  _wave(i, k) {
    let w = 0;
    for (let j = 1; j < WAVES; j++) if (this._wi[j] < 0 || (this._wi[w] >= 0 && this._wt[j] > this._wt[w])) w = j;
    this._wi[w] = i;
    this._wt[w] = 0;
    this._wk[w] = k;
  }

  update(dt, ph, s) {
    dt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    const name = ph && P[ph.phase] ? ph.phase : 'idle';
    const T = P[name];
    const u = ph ? clamp(ph.t01 || 0, 0, 1) : 0;
    const above = s && (s.mode === 'above' || s.mode === 'face');
    const m = this.mood;
    m.t += dt;
    if (name !== this._phase) {
      if (name === 'rise' || name === 'crouch' || name === 'still') {
        this._n++;
        m.side = hash(this._n) < 0.5 ? -1 : 1;
      }
      if (name === 'strike' || name === 'leap') this._wave(0, 1);
      else if (name === 'recoil') this._wave(0, 0.55);
      else if (name === 'feint') this._wave(0, 0.5);
      this._phase = name;
      this._stareT = 0;
    }
    const e = (r) => 1 - Math.exp(-dt * r);
    this.track += ((above ? 1 : T[0]) - this.track) * e(5);
    this.on = this.track > 0.05;
    m.raise += (T[3] * (name === 'rise' ? smooth(u * 1.4) : name === 'still' ? smooth(this._stareT / 3) : 1) - m.raise) * e(T[3] > m.raise ? 6 : 3);
    m.reach += (T[4] * (name === 'feint' && u > 0.6 ? 0 : 1) - m.reach) * e(T[4] > m.reach ? 34 : 7);
    m.feel += ((s && s.mode === 'above' ? 1 : 0) - m.feel) * e(0.45); // one long leg comes down at you, slowly
    m.scrabble += (T[7] - m.scrabble) * e(8);
    this._clench += (T[6] - this._clench) * e(T[6] > this._clench ? 40 : 6);
    m.clench = this._clench;
    const g = s && s.grab;
    m.grab = !!g;
    if (g) {
      m.gx = g.x;
      m.gy = g.y;
      m.gz = g.z;
    }
    // ---- the braced legs, from the tail to the neck ----
    const n = this.n;
    const br = m.brace;
    br[n - 1] += (T[2] - br[n - 1]) * e(12);
    for (let i = n - 2; i >= 0; i--) br[i] += (br[i + 1] - br[i]) * e(34);
    // ---- the head finds you, then each section in turn ----
    this.notice[0] += (this.track - this.notice[0]) * e(9);
    for (let i = 1; i < n; i++) this.notice[i] += (this.notice[i - 1] - this.notice[i]) * e(20);
    // ---- the gaze ----
    if (ph && ph.aimX === ph.aimX && ph.aimX !== undefined) {
      m.aimX = ph.aimX;
      m.aimY = ph.aimY;
      m.aimZ = ph.aimZ;
      const dx = ph.aimX - this.lookX;
      const dy = ph.aimY - this.lookY;
      const dz = ph.aimZ - this.lookZ;
      const off = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const hx = s && s.hx === s.hx ? ph.aimX - s.hx : 8;
      const hy = s && s.hx === s.hx ? ph.aimY - s.hy : 0;
      const hz = s && s.hx === s.hx ? ph.aimZ - s.hz : 0;
      const dist = Math.max(2, Math.sqrt(hx * hx + hy * hy + hz * hz));
      this._dartT -= dt;
      if (!this._have || off > 12) {
        this.lookX = ph.aimX;
        this.lookY = ph.aimY;
        this.lookZ = ph.aimZ;
        this._have = true;
      } else if (name === 'strike' || name === 'lock' || off / dist > DREAD.dart || this._dartT <= 0) {
        if (this._dartT <= 0 || off / dist > DREAD.dart) this.darts++;
        // (a hair beside your eyes, another place each time: it is looking you over)
        const j = name === 'lock' || name === 'strike' ? 0 : 0.03 * dist;
        this.lookX = ph.aimX + (hash(this.darts) - 0.5) * j;
        this.lookY = ph.aimY + (hash(this.darts + 0.3) - 0.5) * j;
        this.lookZ = ph.aimZ + (hash(this.darts + 0.6) - 0.5) * j;
        this._dartT = DREAD.dartMax * (0.35 + 0.65 * hash(this.darts + 0.9));
      }
    }
    // ---- the tilt, a crack at a time ----
    this._stareT += dt;
    const amp = above ? DREAD.tiltAbove : name === 'still' ? DREAD.tiltStill : DREAD.tilt * T[1];
    const want = amp * smooth(above ? this._stareT / 5 : name === 'stare' ? 0.15 + u * 1.1 : name === 'still' ? this._stareT / 3 : name === 'stalk' ? this._stareT / 4 : 0);
    const step = Math.floor(want / DREAD.tiltStep + 0.001) * DREAD.tiltStep;
    if (step > this._tiltGoal + 0.01) {
      this._tiltGoal = step;
      this.cracks++;
      if (this.onCrack) this.onCrack(clamp(0.35 + step, 0, 1));
    } else if (want < this._tiltGoal - DREAD.tiltStep * 1.2) {
      if (this._tiltGoal > 0.3 && (name === 'lock' || name === 'strike') && this.onCrack) this.onCrack(1);
      this._tiltGoal = step;
    }
    const h = dt / 4;
    for (let k = 0; k < 4 && dt > 0; k++) {
      this._tiltV += (1500 * (this._tiltGoal * m.side - this.tilt) - 40 * this._tiltV) * h;
      this.tilt += this._tiltV * h;
    }
    // ---- the swellings ----
    const gather = Math.max(T[5] * (name === 'stare' || name === 'crouch' || name === 'rise' ? 0.45 + 0.55 * u : 1), above ? 0.16 : 0);
    this._gather += (gather - this._gather) * e(5);
    if (name === 'lock') this._gather = 0;
    this._next -= dt;
    if (this._gather > 0.06 && this._next <= 0) {
      let j = 0;
      for (let i = 1; i < PULSES; i++) if (this._pp[i] < this._pp[j]) j = i;
      this._pp[j] = n;
      this._pa[j] = 0.45 + 0.55 * this._gather;
      this._next = 1.25 - 0.98 * this._gather;
    }
    const v = (10 + 24 * this._gather) * dt;
    for (let j = 0; j < PULSES; j++) {
      if (this._pp[j] < -3) continue;
      const a = Math.ceil(this._pp[j]);
      this._pp[j] -= v;
      for (let i = Math.min(n - 1, a - 1); i >= 0 && i >= this._pp[j]; i--) m.tap[i]++;
    }
    for (let j = 0; j < WAVES; j++) if (this._wi[j] >= 0) this._wt[j] += dt;
    const f = m.flinch;
    for (let i = 0; i < n; i++) f[i] = Math.max(0, f[i] - dt * 1.7);
    this._reduced = !!(s && s.reduced);
  }

  /** The thickness of each section (after the view has sized its blocks). */
  scale(S) {
    for (let i = 1; i < S.length && i < this.n; i++) S[i] *= 1 + this.swell[i];
  }

  apply(dt, F, n, size) {
    n = Math.min(n, this.n);
    dt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    const m = this.mood;
    const D = DREAD;
    const sub = dt > 0 ? Math.max(1, Math.ceil(dt / 0.01)) : 0;
    const h = sub ? dt / sub : 0;
    for (let j = 0; j < WAVES; j++) {
      const i0 = this._wi[j];
      if (i0 < 0) continue;
      const r1 = this._wt[j] * D.whipSpeed;
      const r0 = r1 - dt * D.whipSpeed - 1e-4;
      for (let i = 1; i < n; i++) {
        const r = Math.abs(i - i0);
        if (r < r0 || r >= r1) continue;
        const k = this._wk[j] * Math.exp(-r / 16) * D.whip * size;
        this.sideV[i] += k * (i % 2 ? 0.55 : -0.55) + k * 0.7 * Math.sin(i * 0.7);
        this.humpV[i] += k * 0.75;
        this.rollV[i] += this._wk[j] * 5 * Math.sin(i * 1.3 + 0.8);
        if (this._wk[j] < 1 || i0 > 0) m.flinch[i] = Math.max(m.flinch[i], this._wk[j] * Math.exp(-r / 5));
      }
      if (r0 > this.n) this._wi[j] = -1;
    }
    const tremble = this._clench * (this._reduced ? 0.004 : 0.012) * size;
    for (let i = 1; i < n; i++) {
      const o = i * 12;
      const t = i / (n - 1);
      const w = i === 1 ? 0.4 : i === 2 ? 0.75 : 1;
      let p = 0;
      for (let j = 0; j < PULSES; j++) {
        const d = i - this._pp[j];
        if (d < 3 && d > -3) p += this._pa[j] * Math.exp(-d * d * 0.8);
      }
      if (p > 1.2) p = 1.2;
      // where you are, seen from this section
      const ax = m.aimX - F[o];
      const ay = m.aimY - F[o + 1];
      const az = m.aimZ - F[o + 2];
      const ar = ax * F[o + 9] + ay * F[o + 10] + az * F[o + 11];
      const au = ax * F[o + 6] + ay * F[o + 7] + az * F[o + 8];
      const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      const no = this.notice[i] * (1 - 0.55 * t);
      const tr = no * clamp(Math.atan2(ar, Math.abs(au) + 0.3 * al), -1, 1) * D.roll;
      const th = p * D.hump * size - m.brace[i] * (i > 3 ? D.crouch : 0) * size - this._clench * 0.07 * size;
      const ts = i < 9 ? no * D.lean * size * (ar / al) : 0;
      const w2 = 190 - 90 * t;
      const zz = 2 * 0.42 * Math.sqrt(w2);
      for (let k = 0; k < sub; k++) {
        this.humpV[i] += (w2 * (th - this.hump[i]) - zz * this.humpV[i]) * h;
        this.hump[i] += this.humpV[i] * h;
        this.sideV[i] += (w2 * (ts - this.side[i]) - zz * this.sideV[i]) * h;
        this.side[i] += this.sideV[i] * h;
        this.rollV[i] += (120 * (tr - this.roll[i]) - 13 * this.rollV[i]) * h;
        this.roll[i] += this.rollV[i] * h;
      }
      this.swell[i] = p * D.swell - this._clench * 0.05;
      const lim = 0.62 * size;
      const tm = tremble ? tremble * Math.sin(m.t * 71 + i * 1.9) : 0;
      const u = clamp(this.hump[i], -lim, lim) * w + tm;
      const s = clamp(this.side[i], -lim, lim) * w;
      F[o] += F[o + 6] * u + F[o + 9] * s;
      F[o + 1] += F[o + 7] * u + F[o + 10] * s;
      F[o + 2] += F[o + 8] * u + F[o + 11] * s;
      // turned about its own length: the back comes round to you
      const a = clamp(this.roll[i], -0.7, 0.7) * w - this.tilt * (i === 1 ? 0.5 : i === 2 ? 0.22 : 0); // (and the neck goes some of the way with the head)
      const c = Math.cos(a);
      const q = Math.sin(a);
      for (let k = 0; k < 3; k++) {
        const U = F[o + 6 + k];
        const R = F[o + 9 + k];
        F[o + 6 + k] = U * c + R * q;
        F[o + 9 + k] = R * c - U * q;
      }
    }
  }
}
