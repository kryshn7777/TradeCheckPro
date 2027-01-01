/**
 * PITCH - ears.js: where a sound is. ("8D": it moves round your head, and the cave answers from its own sides.)
 *   Voice  one sound at one place: the ear's own shape (HRTF), a deeper shadow on the far side of your head, duller behind you, and the way round a corner if rock is between.
 *          Only the few that matter most have the ear's shape (it costs ten times as much); the others are told apart by side, distance and dullness
 *   Walls  rays feel for the rock round you; every wall sends back what it hears, from its side, as late as it is far, and hands it on to the next: the echo runs round you.
 *          Where there is no wall, nothing comes back: you can hear a shaft before you see it
 *   Tail   the long echo does not sit in your head but hangs in the cave, on four sides, and turns slowly. Eight late lines that feed each other, no recorded room:
 *          it costs a tenth, and going from room to room only turns its knobs
 * All of it wants headphones. `much` (0..1, the setting) says how strong.
 *
 * Nothing here may cost much: a headset's sound has one small processor to itself, and when that is late there is a hole in everything one hears. So the listener never moves
 * (a moving one makes every voice be worked out anew for every single sample): each voice is put where it is as seen from your head, a few times a second.
 */
const SPEED = 343;

/** fifteen ways to look for rock: six level ones, four up, three down, straight up, straight down */
export const WAYS = [
  ...[0, 60, 120, 180, 240, 300].map((a) => [Math.cos((a * Math.PI) / 180), 0.04, Math.sin((a * Math.PI) / 180)]),
  ...[45, 135, 225, 315].map((a) => [Math.cos((a * Math.PI) / 180) * 0.72, 0.694, Math.sin((a * Math.PI) / 180) * 0.72]),
  ...[30, 150, 270].map((a) => [Math.cos((a * Math.PI) / 180) * 0.78, -0.626, Math.sin((a * Math.PI) / 180) * 0.78]),
  [0, 1, 0],
  [0, -1, 0],
];
const UP = 13;
export const REACH = 42;

/** how each ear hears something in a direction: dx dy dz from your head, R F your right and your front, much: 0..1 */
export function shape(dx, dy, dz, R, F, much) {
  const d = Math.hypot(dx, dy, dz) || 1e-6;
  const k = Math.min(1, d / 0.35) / d; // (what is inside your head has no side)
  const side = (dx * R[0] + dy * R[1] + dz * R[2]) * k;
  const front = (dx * F[0] + dy * F[1] + dz * F[2]) * k;
  const l = 1 + much * (side > 0 ? -0.74 * side : -0.3 * side);
  const r = 1 + much * (side < 0 ? 0.74 * side : 0.3 * side);
  const back = Math.max(0, -front);
  const cut = 20000 * (1 - much * (0.79 * back * back + 0.3 * Math.max(0, -dy * k) ** 2));
  return { d, side, front, l, r, cut };
}

/** the way a sound takes to you when rock stands between: round the corner, if one of the ways you can look down leads to it. { x, y, z: where it seems to be, d: how far that is, cut } */
export function round(cave, ear, ways, x, y, z) {
  const d = Math.hypot(x - ear[0], y - ear[1], z - ear[2]);
  if (d < 1.5 || !cave.blocked(ear[0], ear[1], ear[2], x, y, z)) return { x, y, z, d, cut: 20000, open: true };
  const C = [];
  WAYS.forEach((w, i) => {
    for (const k of [0.45, 0.92]) {
      const a = ways[i] * k;
      if (a < 0.7) continue;
      const p = [ear[0] + w[0] * a, ear[1] + w[1] * a, ear[2] + w[2] * a];
      C.push([a + Math.hypot(x - p[0], y - p[1], z - p[2]), a, p, w]);
    }
  });
  C.sort((a, b) => a[0] - b[0]);
  for (const [all, , p, w] of C.slice(0, 9)) {
    if (all > d * 2.6 + 6) break;
    if (!cave.blocked(p[0], p[1], p[2], x, y, z)) return { x: ear[0] + w[0] * all, y: ear[1] + w[1] * all, z: ear[2] + w[2] * all, d: all, cut: 5200 / (1 + (all / d - 1) * 1.5), open: false };
  }
  return { x, y, z, d: d * 1.35, cut: 760, open: false, stone: true };
}

export class Voice {
  /** cheap: by side, distance and dullness only (no panner at all) */
  constructor(S, { ref = 2.2, roll = 1, cheap = false, wet = 1, far = true } = {}) {
    const c = S.ctx;
    Object.assign(this, { S, ref, roll, wetK: wet, far, cheap });
    this.in = c.createBiquadFilter();
    this.in.type = 'lowpass';
    this.in.Q.value = 0.3;
    this.in.frequency.value = 20000;
    this.in.channelCount = 1;
    this.in.channelCountMode = 'explicit';
    this.join = c.createChannelMerger(2);
    this.l = c.createGain();
    this.r = c.createGain();
    if (cheap) {
      this.in.connect(this.l);
      this.in.connect(this.r);
    } else {
      const p = (this.p = c.createPanner());
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = ref;
      p.rolloffFactor = far ? roll : 0;
      const split = c.createChannelSplitter(2);
      this.in.connect(p).connect(split);
      split.connect(this.l, 0);
      split.connect(this.r, 1);
    }
    this.l.connect(this.join, 0, 0);
    this.r.connect(this.join, 0, 1);
    this.join.connect(S.out);
    if (wet) {
      // (its echo begins on its own side, too)
      this.wet = [S.wetL, S.wetR].map((to) => {
        const g = c.createGain();
        g.gain.value = 0;
        this.in.connect(g).connect(to);
        return g;
      });
    }
    this.first = true;
    this.next = 0;
  }

  /** put it there (the world's metres). Worked out S.rate times a second, however often it is asked for */
  put(x, y, z, cut = 20000, d0 = 0) {
    const { S, p } = this;
    const t = S.ctx.currentTime;
    if (t < this.next || !Number.isFinite(x + y + z + cut)) return this.h || { d: 1 }; // (a place that is none would silence everything for good)
    this.next = t + 0.9 / S.rate;
    const e = S.lp;
    const [dx, dy, dz] = [x - e[0], y - e[1], z - e[2]];
    const h = (this.h = shape(dx, dy, dz, S.right, S.front, S.much));
    const d = d0 || h.d;
    const soon = this.first ? (a, v) => (a.value = v) : (a, v) => a.setTargetAtTime(v, t, 0.03);
    if (p) {
      // (as seen from your head: right, up, behind)
      const [R, F] = [S.right, S.front];
      const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
      const v = [dx * R[0] + dy * R[1] + dz * R[2], dx * U[0] + dy * U[1] + dz * U[2], -(dx * F[0] + dy * F[1] + dz * F[2])];
      if (p.positionX) ((p.positionX.value = v[0]), (p.positionY.value = v[1]), (p.positionZ.value = v[2]));
      else p.setPosition(...v);
      soon(this.l.gain, h.l);
      soon(this.r.gain, h.r);
    } else {
      const g = this.far ? this.ref / (this.ref + this.roll * Math.max(0, d - this.ref)) : 1;
      const a = (Math.max(-1, Math.min(1, h.side * (0.55 + 0.37 * S.much))) + 1) * 0.785398;
      // (what is ahead comes a little stronger than what is behind)
      const k = g * (1 + 0.12 * S.much * h.front) * (1 + 0.16 * S.much * Math.abs(h.side));
      soon(this.l.gain, Math.cos(a) * k);
      soon(this.r.gain, Math.sin(a) * k);
    }
    const f = Math.max(120, Math.min(cut, h.cut, this.far ? 20000 * Math.exp(-d / 42) : 20000));
    if (this.first || Math.abs(f - this.f) > this.f * 0.04) this.in.frequency.value = this.f = f;
    if (this.wet) {
      const w = this.far ? (this.ref / (this.ref + Math.max(0, d - this.ref) * 0.55)) * Math.min(1.5, 0.26 + d * 0.05) * this.wetK * (1 - 0.42 * S.much) : this.wetK; // (the more echo, the less one hears from where)
      soon(this.wet[0].gain, w * (1 - 0.9 * S.much * h.side));
      soon(this.wet[1].gain, w * (1 + 0.9 * S.much * h.side));
    }
    this.first = false;
    return h;
  }

  /** gone, with everything it was made of */
  end() {
    for (const n of [this.in, this.p, this.l, this.r, this.join, ...(this.wet || [])]) n?.disconnect();
  }
}

/** the rock round you, felt with rays, answering */
export class Walls {
  constructor(S, few) {
    this.S = S;
    this.ways = WAYS.map(() => 6);
    this.turn = 0;
    const c = S.ctx;
    this.all = (few ? [0, 2, 4, UP] : [0, 1, 2, 3, 4, 5, UP]).map((i) => {
      const w = { i, d: new DelayNode(c, { maxDelayTime: 0.6, channelCount: 1, channelCountMode: 'explicit' }), f: c.createBiquadFilter(), g: c.createGain(), on: c.createGain(), v: new Voice(S, { far: false, wet: 0, cheap: true }) };
      w.f.type = 'lowpass';
      w.f.Q.value = 0.2;
      w.g.gain.value = 0;
      w.on.gain.value = 0;
      S.wetIn.connect(w.d);
      w.d.connect(w.f).connect(w.g).connect(w.v.in);
      return w;
    });
    // from wall to wall, round you
    const n = this.all.length - 1;
    this.all.forEach((w, i) => w.g.connect(w.on).connect(this.all[i < n ? (i + (few ? 1 : 2)) % n : 0].d));
  }

  update() {
    const { S, ways } = this;
    const e = S.lp;
    const t = S.ctx.currentTime;
    for (let n = 0; n < 2; n++) {
      const i = (this.turn = (this.turn + 1) % WAYS.length);
      const w = WAYS[i];
      const far = S.cave.ray ? S.cave.ray(e[0], e[1], e[2], w[0], w[1], w[2], REACH) : REACH;
      if (Number.isNaN(far)) continue;
      ways[i] = Math.min(REACH, far);
      const a = this.all.find((q) => q.i === i);
      if (!a) continue;
      const d = ways[i];
      const none = d >= REACH;
      if (Math.abs(d - (a.was ?? -9)) < 0.04 * d && a.much === S.much) continue; // (as it was)
      a.was = d;
      a.much = S.much;
      if (!none) a.d.delayTime.setTargetAtTime((2 * d) / SPEED, t, 0.12);
      a.f.frequency.value = 700 + 5200 * Math.exp(-d / 24);
      a.g.gain.setTargetAtTime(none ? 0 : ((0.25 + 1.1 * S.much) * 0.92 * Math.min(1, 0.35 + d * 0.3)) / (1 + d * 0.085), t, 0.12);
      a.on.gain.setTargetAtTime(0.34 * S.much, t, 0.2);
    }
    for (const a of this.all) {
      const w = WAYS[a.i];
      a.v.put(e[0] + w[0] * 3, e[1] + w[1] * 3, e[2] + w[2] * 3);
    }
  }
}

/** how late each line of the long echo is, in s: none a multiple of another (so nothing rings) */
const LINES = [0.0731, 0.0839, 0.0967, 0.1091, 0.0787, 0.0907, 0.1033, 0.1181];

const LOUD = 0.205;

/** the long echo, hung up in the cave round you */
export class Tail {
  constructor(S) {
    const c = S.ctx;
    this.S = S;
    this.a = 0;
    const n = LINES.length;
    // a clap becomes a cloud of claps first: a short burst of noise, the same for every room
    const blur = (this.blur = c.createConvolver());
    blur.normalize = false;
    const sr = c.sampleRate;
    const b = c.createBuffer(2, Math.round(0.16 * sr), sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let e = 0;
      let y = 0;
      for (let i = 0; i < d.length; i++) {
        const k = i / d.length;
        y += (Math.random() * 2 - 1 - y) * 0.6;
        d[i] = y * Math.min(1, k * 7) * (1 - k) ** 1.3;
        e += d[i] * d[i];
      }
      for (let i = 0; i < d.length; i++) d[i] /= Math.sqrt(e);
    }
    blur.buffer = b;
    S.wetIn.connect(blur);
    const split = c.createChannelSplitter(2);
    blur.connect(split);
    // eight lines; each hears itself and, turned round, the sum of all: nothing is lost but what T says
    const all = c.createGain();
    all.gain.value = -2 / n;
    this.level = c.createGain();
    this.level.channelCount = 2;
    this.level.channelCountMode = 'explicit';
    this.level.gain.value = 0;
    const ears = [0, 1].map(() => c.createGain());
    // (the first tenth of a second is the burst itself: a room answers at once)
    this.soon = ears.map((e, i) => {
      const g = c.createGain();
      split.connect(g, i).connect(e);
      return g;
    });
    this.lines = LINES.map((late, i) => {
      const d = c.createDelay(0.2);
      d.delayTime.value = late;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = -3.1; // (never more than comes in: it must not feed itself up)
      const g = c.createGain();
      g.gain.value = 0;
      split.connect(d, i < n / 2 ? 0 : 1);
      d.connect(f).connect(g);
      g.connect(d);
      g.connect(all).connect(d);
      const s = c.createGain();
      s.gain.value = [1, -1, 1, 1, 1, 1, -1, 1][i];
      g.connect(s).connect(ears[i < n / 2 ? 0 : 1]);
      return { late, f, g };
    });
    // what begins on a side begins on that side. Then it goes over to the other and back, slowly: the cave turns round you (both ears always get as much)
    const out = c.createChannelMerger(2);
    this.turn = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([from, to]) => {
      const g = c.createGain();
      g.gain.value = from === to ? 1 : 0;
      ears[from].connect(g).connect(out, 0, to);
      return g.gain;
    });
    out.connect(this.level).connect(S.out);
  }

  /** a room: T s until it is gone, lp Hz how dark, k how loud */
  room(T, lp, k) {
    const t = this.S.ctx.currentTime;
    for (const { late, f, g } of this.lines) {
      g.gain.setTargetAtTime(10 ** ((-3.4 * late) / T), t, 0.3);
      f.frequency.cancelScheduledValues(t); // (a ramp comes to an end, and then it costs nothing: a target never does)
      f.frequency.setValueAtTime(this.lp ?? lp * 2.4, t);
      f.frequency.linearRampToValueAtTime(lp * 2.4, t + 1.2);
    }
    this.lp = lp * 2.4;
    for (const g of this.soon) g.gain.setTargetAtTime(0.9, t, 0.3);
    this.level.gain.setTargetAtTime(k * LOUD, t, 0.4);
  }

  update(dt) {
    this.a += dt * 0.16;
    const t = this.S.ctx.currentTime;
    if (t < (this.next || 0)) return;
    this.next = t + 0.15;
    const a = 0.62 * this.S.much * Math.sin(this.a);
    [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a)].forEach((v, i) => this.turn[i].setTargetAtTime(v, t, 0.15));
  }
}
