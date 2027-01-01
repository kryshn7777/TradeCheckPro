/**
 * PITCH - ears.js: where a sound is. ("8D": it moves round your head, and the cave answers from its own sides.)
 *   Voice  one sound at one place: the ear's own shape (HRTF), a deeper shadow on the far side of your head, duller behind you, and the way round a corner if rock is between
 *   Walls  rays feel for the rock round you; every wall sends back what it hears, from its side, as late as it is far, and hands it on to the next: the echo runs round you.
 *          Where there is no wall, nothing comes back: you can hear a shaft before you see it
 *   Tail   the long echo does not sit in your head but hangs in the cave, on four sides, and turns slowly
 * All of it wants headphones. `much` (0..1, the setting) says how strong.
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
  constructor(S, { ref = 2.2, roll = 1, cheap = false, wet = 1, far = true } = {}) {
    const c = S.ctx;
    Object.assign(this, { S, ref, roll, wetK: wet, far });
    this.in = c.createBiquadFilter();
    this.in.type = 'lowpass';
    this.in.Q.value = 0.3;
    this.in.frequency.value = 20000;
    const p = (this.p = c.createPanner());
    p.panningModel = cheap ? 'equalpower' : 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = far ? roll : 0;
    const split = c.createChannelSplitter(2);
    const join = c.createChannelMerger(2);
    this.l = c.createGain();
    this.r = c.createGain();
    this.in.connect(p).connect(split);
    split.connect(this.l, 0).connect(join, 0, 0);
    split.connect(this.r, 1).connect(join, 0, 1);
    join.connect(S.out);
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
  }

  /** put it there (the world's metres). how: { cut, through } from round() */
  put(x, y, z, cut = 20000, d0 = 0) {
    const { S, p } = this;
    const e = S.lp;
    const t = S.ctx.currentTime;
    const h = shape(x - e[0], y - e[1], z - e[2], S.right, S.front, S.much);
    const d = d0 || h.d;
    const set = this.first ? (a, v) => (a.value = v) : (a, v) => a.setTargetAtTime(v, t, 0.035);
    if (p.positionX) (set(p.positionX, x), set(p.positionY, y), set(p.positionZ, z));
    else p.setPosition(x, y, z);
    set(this.l.gain, h.l);
    set(this.r.gain, h.r);
    set(this.in.frequency, Math.max(120, Math.min(cut, h.cut, this.far ? 20000 * Math.exp(-d / 42) : 20000)));
    if (this.wet) {
      const w = this.far ? (this.ref / (this.ref + Math.max(0, d - this.ref) * 0.55)) * Math.min(1.5, 0.26 + d * 0.05) * this.wetK * (1 - 0.42 * S.much) : this.wetK; // (the more echo, the less one hears from where)
      set(this.wet[0].gain, w * (1 - 0.9 * S.much * h.side));
      set(this.wet[1].gain, w * (1 + 0.9 * S.much * h.side));
    }
    this.first = false;
    return h;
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
      const w = { i, d: new DelayNode(c, { maxDelayTime: 0.6, channelCount: 1, channelCountMode: 'explicit' }), f: c.createBiquadFilter(), g: c.createGain(), on: c.createGain(), v: new Voice(S, { far: false, wet: 0, cheap: few && i === UP }) };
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
      ways[i] = Math.min(REACH, S.cave.ray ? S.cave.ray(e[0], e[1], e[2], w[0], w[1], w[2], REACH) : REACH);
      const a = this.all.find((q) => q.i === i);
      if (!a) continue;
      const d = ways[i];
      const none = d >= REACH;
      if (!none) a.d.delayTime.setTargetAtTime((2 * d) / SPEED, t, 0.12);
      a.f.frequency.setTargetAtTime(700 + 5200 * Math.exp(-d / 24), t, 0.12);
      a.g.gain.setTargetAtTime(none ? 0 : ((0.25 + 1.1 * S.much) * 1.15 * Math.min(1, 0.35 + d * 0.3)) / (1 + d * 0.085), t, 0.12);
      a.on.gain.setTargetAtTime(0.34 * S.much, t, 0.2);
    }
    for (const a of this.all) {
      const w = WAYS[a.i];
      a.v.put(e[0] + w[0] * 3, e[1] + w[1] * 3, e[2] + w[2] * 3);
    }
  }
}

/** the long echo, hung up in the cave round you */
export class Tail {
  constructor(S, few) {
    const c = S.ctx;
    this.S = S;
    this.in = c.createGain();
    this.a = 0;
    const split = c.createChannelSplitter(2);
    this.in.channelCount = 2;
    this.in.channelCountMode = 'explicit';
    this.in.connect(split);
    const near = c.createGain(); // half of it stays on the side it came from, half hangs in the cave
    near.gain.value = 0.6;
    this.in.connect(near).connect(S.out);
    this.all = [[0, 0, 0, 0.1], [1, Math.PI, 0, 0.25], ...(few ? [] : [[1, Math.PI / 2, 0.019, 0.5], [0, -Math.PI / 2, 0.027, -0.1]])].map(([ch, a, late, y]) => {
      const v = new Voice(S, { far: false, wet: 0 });
      const g = c.createGain();
      g.gain.value = few ? 0.6 : 0.42;
      const d = c.createDelay(0.1);
      d.delayTime.value = late;
      split.connect(d, ch).connect(g).connect(v.in);
      return { v, a, y };
    });
  }

  update(dt) {
    const e = this.S.lp;
    this.a += dt * 0.16 * this.S.much;
    for (const { v, a, y } of this.all) v.put(e[0] + Math.cos(a + this.a) * 4, e[1] + y * 4, e[2] + Math.sin(a + this.a) * 4);
  }
}
