/**
 * PITCH - mason-fear.js: why one does not want to point the torch at it. What the Mason does with its hands, its jaws and its eyes, and what the light does to it.
 *
 * Each of these is an old fear, and they work on each other:
 *   eyes in the dark     they throw your own light back before there is anything else to see; held on them, they close. Then you do not know where it is
 *   the predator stops   the light finds it and everything stops at once, hands half-way, the sound too. Then only the eyes move. They move to you
 *   it is like us        human hands that do human things, a little wrong: wave, point, hush, count down on their fingers, hide the face and look through
 *   it copies you        your head leans, and a moment later its head leans as well
 *   it is not like us    jaws that knead on their own, joints that go too far, arms that are longer than they were, things that walk about under the skin
 *   it plays dead        all strings cut at once. And then it is not dead
 *   the spell           as long as you hold the light on it, it stays and shows you things, a few seconds. Look away, and it comes
 *   what you missed      your torch fails for half a second, and when it is back the thing is the same and holds itself differently, and is nearer
 *   the cramp            the whole body draws in, slowly, like a dying spider, and bursts open again from the tail to the head, cracking
 *
 * Nothing here decides where it goes or when it bites (mason-sim.js does). No three.js, no DOM: numbers in, bones out, `events` for the ears (main.js).
 */
import { AttackPhase } from '../../abyssal-tether-3d/src/render/mason/attackPhase.js';
import { MasonDread } from '../../abyssal-tether-3d/src/render/mason/masonDread.js';
import { SnakePose } from '../../abyssal-tether-3d/src/render/mason/snakePose.js';
import { spring } from '../../abyssal-tether-3d/src/render/mason/masonAppendages.js';

const D = Math.PI / 180;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, k) => a + (b - a) * k;
const S = () => ({ x: 0, v: 0 });
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// ---- rotations as [x, y, z, w]
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const inv = (q) => [-q[0], -q[1], -q[2], q[3]];
const about = (x, y, z, a) => [x * Math.sin(a / 2), y * Math.sin(a / 2), z * Math.sin(a / 2), Math.cos(a / 2)];
const toward = (a, b, k) => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = [0, 1, 2, 3].map((i) => a[i] + (b[i] * s - a[i]) * k);
  const l = Math.hypot(...q) || 1;
  return q.map((v) => v / l);
};
/** the shortest turn from one direction to another */
const turn = (u, v) => {
  const c = cross(u, v);
  const w = 1 + dot(u, v);
  if (w < 1e-4) return about(0, 1, 0, Math.PI);
  const l = Math.hypot(...c, w);
  return [c[0] / l, c[1] / l, c[2] / l, w / l];
};
/** the turn that takes one pair of directions (a way and the side of it) to another */
const turnPair = (f0, n0, f1, n1) => {
  const q = turn(f0, f1);
  const n = rotate(q, n0);
  let m = [n1[0] - f1[0] * dot(f1, n1), n1[1] - f1[1] * dot(f1, n1), n1[2] - f1[2] * dot(f1, n1)];
  m = unit(m);
  const s = dot(cross(n, m), f1);
  return mul(about(...f1, Math.atan2(s, dot(n, m))), q);
};
export const rotate = (q, v) => {
  const u = [q[0], q[1], q[2]];
  const t = cross(u, v).map((x) => 2 * x);
  const c = cross(u, t);
  return [v[0] + q[3] * t[0] + c[0], v[1] + q[3] * t[1] + c[1], v[2] + q[3] * t[2] + c[2]];
};
const read = (q) => [q.x, q.y, q.z, q.w];
const write = (q, a) => {
  q.x = a[0];
  q.y = a[1];
  q.z = a[2];
  q.w = a[3];
};

/** What it does with its hands, seconds each. far: it can be read from a distance; near: only when you are close */
export const GESTURES = {
  rub: { time: 5, dark: true },
  wave: { time: 5.2, far: true },
  point: { time: 3.6, far: true, near: true },
  count: { time: 6.2, far: true, near: true },
  dead: { time: 3.4, far: true, near: true },
  peek: { time: 5.4, near: true },
  hush: { time: 3.8, near: true },
  pull: { time: 4.6, near: true },
  reach: { time: 3.6, near: true, dark: true },
};

/** degrees its big mandibles are turned in when it does nothing with them: half way between straight ahead and shut (they meet at 31) */
const HALF = 16;

export class Fear {
  /** view: MasonRigView (design v3); cave: for what the rock leaves room for; lot: 0..1 chance, replaceable in tests */
  constructor(view, cave, lot = Math.random) {
    this.view = view;
    this.cave = cave;
    this.lot = lot;
    this.events = [];
    this.lit = 0; // the torch on its face, 0..1
    this.on = 0; // s in the light without a break
    this.off = 9; // s in the dark
    this.frozen = 0; // s it stays like stone
    this.spell = 0; // s it stays where it is, for you to look at
    this.cool = 0;
    this.lamp = 1; // what is left of your torch
    this.hush = 0; // how silent the cave goes
    this.clock = 0; // the time its small movements live in: it stands still when they do
    this.g = { name: '', t: 0, n: 0 };
    this.next = 2;
    this.last = [];
    this.dark = { t: -1, cool: 9 };
    this.blind = 0;
    this.shut = 0;
    this.gape = 0;
    this.still = 0;
    this.lean = []; // how your head leaned a moment ago
    this.roll = S();
    this.nod = S();
    this.lunge = S();
    this.lungeTo = 0;
    this.shock = 0;
    this.cramp = { t: -4, k: 0 };
    this.body = Array.from({ length: 20 }, S);
    const H = (this.head = [0, 0, 0]);
    this.face = { get x() { return H[0]; }, get y() { return H[1]; }, get z() { return H[2]; } }; // (where its voice comes from)
    this.look = 0;
    this.seen = true;
    this.clack = [S(), S()];
    this.clackT = 2;
    this.palp = Array.from({ length: 4 }, () => [S(), S()]);
    this.phase = new AttackPhase();
    this.dread = new MasonDread();
    this.dread.onCrack = (k) => this.say('crack', k);
    this.snake = new SnakePose();
    this.ds = { mode: '', grab: null, reduced: false, hx: NaN, hy: NaN, hz: NaN };
    if (view) this.mount(view);
  }

  /** it does not go anywhere now (main.js lets its mind stand still) */
  get holds() {
    return this.frozen > 0 || this.spell > 0;
  }

  say(t, k = 1) {
    if (this.events.length < 12) this.events.push({ t, k });
  }

  mount(v) {
    const A = v.app;
    v.dread = this.dread;
    v.snake = this.snake;
    this.app = A;
    this.crown = this._mine(A.crown.quaternion);
    this.crownAt = { b: A.crown, clean: null, wrote: null };
    this.arms = A.arms.map((a, n) => {
      const p = a.hand.position;
      const F = A.fingers.filter((f) => f.hand === n);
      const long = F.filter((f) => f.b);
      let f = [0, 0, 0];
      for (const k of long) f = [f[0] + k.a.position.x, f[1] + k.a.position.y, f[2] + k.a.position.z];
      f = unit(f);
      const len = Math.hypot(p.x, p.y, p.z);
      // (the palm is where the fingers go when they close)
      return { a, n, side: a.b.position.x < 0 ? -1 : 1, rest: [p.x, p.y, p.z], len, d: unit([p.x, p.y, p.z]), f, palm: unit(cross(long[0].curl, f)), F, b: this._mine(a.b.quaternion), h: this._mine(a.hand.quaternion), w: 0, P: null, R: null, o: {}, curl: [S(), S(), S(), S(), S()], far: S() };
    });
    for (const a of this.arms) a.far.x = 1;
    const B = v.bones;
    this.palps = ['palp_R_0', 'palp_R_1', 'palp_L_0', 'palp_L_1'].map((n) => B[n]).filter(Boolean);
    // the clips' pace goes with its own clock; its small movements are laid over what the appendages do by themselves
    const mix0 = v.mixer.timeScale;
    const update = A.update.bind(A);
    A.update = (dt, F, c) => {
      const k = this.frozen > 0 ? 0 : 1;
      v.mixer.timeScale = mix0 * k;
      for (const m of [this.crown, ...this.arms.flatMap((a) => [a.b, a.h])]) m.before();
      this.clock += dt * k;
      c.t = this.clock;
      c.gape = Math.max(c.gape, this.gape);
      this._eyes(dt, c);
      update(dt * k, F, c);
      if (this.shut > A.blink) A.blink = this.shut;
      this._lay(dt, dt * k, c);
    };
    const swell = this.dread.apply.bind(this.dread);
    this.dread.apply = (dt, F, n, size) => {
      swell(dt, F, n, size);
      v.legs?.haul?.(this.frozen > 0 ? 0 : dt, F, n, size);
      this._heave(dt, F, n, size);
    };
    const rear = this.snake.apply.bind(this.snake);
    this.snake.apply = (F, none, n, size) => {
      rear(F, none, n, size);
      this._room(F, size);
    };
    const ride = v.eyes.ride.bind(v.eyes);
    v.eyes.ride = (...a) => {
      ride(...a);
      // (a flat haze: close by the brow would cut it in two)
      v.eyes.haloMaterial.opacity *= (1 - 0.97 * this.shut) * smooth(3, 9, this.far ?? 30);
    };
    const glow = v.eyes.update.bind(v.eyes);
    v.eyes.update = (...a) => {
      glow(...a);
      if (this.burn > v.eyes.glow) v.eyes.boost(this.burn);
    };
  }

  /** a bone others write as well: what was laid over it is taken off before they go on */
  _mine(q) {
    const m = { q, clean: null, wrote: null };
    const same = (a) => a && q.x === a[0] && q.y === a[1] && q.z === a[2] && q.w === a[3];
    m.before = () => same(m.wrote) && write(q, m.clean);
    m.put = (to) => {
      m.clean = read(q);
      write(q, to);
      m.wrote = read(q);
    };
    return m;
  }

  reset() {
    this.g.name = '';
    this.on = this.frozen = this.spell = this.lit = this.gape = this.shut = this.still = this.hush = 0;
    this.off = 9;
    this.lamp = 1;
    this.dark.t = -1;
    this.cramp.t = -4;
    this.lungeTo = this.lunge.x = this.lunge.v = 0;
    this.dread.reset();
    this.snake.reset();
    for (const a of this.arms || []) a.w = 0;
  }

  /**
   * Once a frame, before the view. m: the Mason; eye {x, y, z}: yours, and how your head leans (roll, rad; + to your left); lamp {pos, dir, on}; live: you play.
   */
  update(dt, m, eye, lamp, live) {
    dt = clamp(dt, 0, 0.1);
    const E = this.view?.bones?.crown?.matrixWorld?.elements;
    const here = !!(m?.body?.visible && (m.inPlay || m.parade || m.sighting) && E && this.view.root.visible);
    const H = this.head;
    const h = m?.body?.head;
    if (here) [H[0], H[1], H[2]] = [E[12], E[13], E[14]];
    else if (h) [H[0], H[1], H[2]] = [h.x, h.y, h.z];
    const dx = H[0] - eye.x;
    const dy = H[1] - eye.y;
    const dz = H[2] - eye.z;
    const far = (this.far = Math.hypot(dx, dy, dz) || 1);
    // ---- is the light on it
    let want = 0;
    if (here && live && lamp.on) {
      const lx = H[0] - lamp.pos.x;
      const ly = H[1] - lamp.pos.y;
      const lz = H[2] - lamp.pos.z;
      const l = Math.hypot(lx, ly, lz) || 1;
      const c = (lx * lamp.dir.x + ly * lamp.dir.y + lz * lamp.dir.z) / l;
      want = smooth(0.9, 0.972, c + clamp(2.2 - l, 0, 1) * 0.1) * (1 - smooth(26, 36, l));
      if (want > 0 && (this.look -= dt) <= 0) {
        this.look = 0.12;
        const k = Math.max(0, 1 - 1.3 / l);
        this.seen = !this.cave.blocked(lamp.pos.x, lamp.pos.y, lamp.pos.z, lamp.pos.x + lx * k, lamp.pos.y + ly * k, lamp.pos.z + lz * k);
      }
      if (!this.seen) want = 0;
    }
    this.lit += (want - this.lit) * (1 - Math.exp(-dt * 16));
    const was = this.on > 0;
    if (this.lit > 0.5) {
      this.on += dt;
      if (!was) this._found(m, far);
      this.off = 0;
    } else if (this.lit < 0.3 && this.lamp > 0.5) {
      // (while your torch fails nothing has ended)
      this.off += dt;
      if (was && this.off > 0.5) {
        this.on = 0;
        if (this.g.name && !GESTURES[this.g.name].dark) this._end(0.8);
      }
    }
    // ---- its mind: the phases of the hunt, and the dread that goes through its whole body (The Lantern's)
    const ph = this.phase;
    const step = this.frozen > 0 ? 0 : dt;
    const at = (m?.parade && m.gaze) || eye; // (what it looks for when it does not know where you are)
    ph.update(here ? m : null, { x: at.x, y: at.y, z: at.z, head: true }, step);
    this.calm = !!m?.calm;
    this.snake.update(step, ph, false);
    const d = this.ds;
    d.mode = m?.pattern?.mode || '';
    [d.hx, d.hy, d.hz] = H;
    if (step > 0) this.dread.update(step, ph, d);
    const busy = (this.busy = ['dash', 'lock', 'strike', 'recoil', 'feint', 'crouch', 'leap'].includes(ph.phase) || m?.state === 'BURST' || m?.bolting || (m?.speed || 0) > 6);
    if (ph.changed && ph.phase === 'lock' && here) this.shock = 0.4; // (the hands fly open, and then it strikes)
    if (!here) {
      this.frozen = this.spell = 0;
      this.hush += (0 - this.hush) * (1 - Math.exp(-dt * 3));
      this.lamp = 1;
      if (this.g.name) this._end(1);
      return;
    }
    // ---- like stone
    this.cool -= dt;
    if (this.frozen > 0) {
      const f = this.frozen;
      this.frozen -= dt;
      if (far < 3 || busy) this.frozen = 0;
      if (f > 0.55 && this.frozen <= 0.55) {
        this.eyesFirst = 1; // nothing moves but the eyes
        this.say('eyes');
      }
      if (this.frozen <= 0) {
        this.say('wake');
        this.still = 1;
        if (this.on > 0 && !busy) this.spell = 0.5 + GESTURES[this._choose(far, true)].time;
      }
    } else if (this.spell > 0) {
      this.spell -= dt;
      if (this.off > 0.3 || far < 3.2 || busy) this.spell = 0;
    }
    this.hush += ((this.frozen > 0 ? 1 : this.still > 0.3 ? 0.55 : 0) - this.hush) * (1 - Math.exp(-dt * (this.frozen > 0 ? 9 : 1.2)));
    this.still = Math.max(0, this.still - dt / 3);
    // ---- held on its eyes from far off, they close. And open again, on you
    if (this.blind > 0) {
      this.blind -= dt;
      if (this.blind <= 0) this.say('open');
    }
    const lids = this.blind > 0 || this.g.name === 'dead' ? 1 : 0;
    this.shut += (lids - this.shut) * (1 - Math.exp(-dt * (lids ? 11 : 26)));
    // ---- the eyes open up the longer you look, and burn
    const greed = this.on > 0 && !this.frozen ? smooth(1.2, 5, this.on) : 0;
    this.burn = (this.burn || 0) + (greed * 1.62 - (this.burn || 0)) * (1 - Math.exp(-dt * (greed ? 2 : 3)));
    this._torch(dt, far, busy);
    this._hands(dt, m, far, busy);
    // ---- your head, half a second ago
    this.lean.push([(this.time = (this.time || 0) + dt), clamp(eye.roll || 0, -0.6, 0.6)]);
    while (this.lean.length > 2 && this.lean[1][0] < this.time - 0.55) this.lean.shift();
    // ---- the cramp
    const c = this.cramp;
    c.t += this.frozen > 0 ? 0 : dt;
    if (c.t > 2.3) c.t = -(5 + 7 * this.lot());
    if (c.t > -0.5 && c.t < 0 && (busy || (m.speed || 0) > 3.4)) c.t = -1.5;
    if (c.t >= 0 && !c.k) {
      c.k = 1;
      this.say('cramp');
    } else if (c.t >= 1.45 && c.k === 1) {
      c.k = 2;
      this.say('burst');
    } else if (c.t < 0) c.k = 0;
    const U = this.view.fear;
    if (U) {
      U.shut.value = this.shut;
      U.shine.value += ((want * (1 - this.shut) * (0.35 + 0.65 * smooth(3, 10, far))) - U.shine.value) * (1 - Math.exp(-dt * 20));
      const crawl = this.frozen > 0 ? 0 : clamp(0.35 + 0.65 * smooth(0.3, 4, this.on) + 0.5 * (c.t > 0 ? 1 : 0), 0, 1.3);
      U.fear.value += (crawl - U.fear.value) * (1 - Math.exp(-dt * 2.5));
      U.crawl.value = (U.crawl.value + dt * (this.frozen > 0 ? 0 : 0.35 + 0.65 * U.fear.value)) % 1000;
    }
  }

  /** the light has just found it */
  _found(m, far) {
    if (m.keen) return void (this.cool = Math.max(this.cool, 12)); // (near enough: this time it does not stand there and play. It comes, mason-mind.js)
    const calm = !this.busy && ['', 'idle', 'stalk', 'stare', 'rise'].includes(m.attackPhase || '');
    if (calm && this.cool <= 0 && far > 3.4) {
      this.frozen = 0.95 + 0.75 * this.lot();
      this.cool = 13 + 6 * this.lot();
      this.say('freeze', clamp(1.3 - far / 28, 0.3, 1));
      if (this.g.name && this.g.name !== 'rub') this.g.name = '';
      if (far > 13 && this.lot() < 0.6) {
        this.blind = 1.3 + this.lot(); // the two lights go out
        this.say('close');
      }
    } else if (calm) this.next = Math.min(this.next, 0.5);
  }

  /** your torch: it does not like to be held on that */
  _torch(dt, far, busy) {
    const d = this.dark;
    d.cool -= dt;
    if (d.t < 0) {
      this.lamp += (1 - this.lamp) * (1 - Math.exp(-dt * 30));
      if (this.on > 3.4 && far < 20 && d.cool <= 0 && !busy && this.frozen <= 0) {
        d.t = 0;
        d.long = 0.5 + 0.3 * this.lot();
        d.done = false;
        d.cool = 15 + 8 * this.lot();
        this.say('dark');
      }
      return;
    }
    d.t += dt;
    // (it fails like a real one: a flutter, out, a flutter)
    const t = d.t;
    this.lamp = t < 0.07 ? 0.3 : t < 0.12 ? 0.9 : t < 0.12 + d.long ? 0.015 : t < 0.18 + d.long ? 0.6 : t < 0.23 + d.long ? 0.1 : 1;
    if (!d.done && t > 0.2 + 0.4 * d.long) {
      // you did not see it move
      d.done = true;
      this._choose(far, true, ['reach', 'pull', 'point', 'peek', 'dead']);
      if (this.g.name !== 'dead') {
        this.g.t = 0.9;
        for (const a of this.arms) a.jump = true;
        this.lungeTo = 0.75;
        this.lunge.x = 0.75;
        this.lunge.v = 0;
        this.nearer = 2.2;
      }
      this.roll.x = (this.lot() < 0.5 ? -1 : 1) * (24 + 12 * this.lot());
      this.roll.v = 0;
      this.hold = { t: 1.6, roll: this.roll.x };
    }
    if (t > 0.3 + d.long) {
      d.t = -1;
      this.say('light');
    }
  }

  _end(rest) {
    this.g.name = '';
    this.next = rest;
    this.gape = 0;
  }

  _choose(far, light, from) {
    let pool = from || Object.keys(GESTURES).filter((k) => (light ? (far > 12 ? GESTURES[k].far : GESTURES[k].near) : GESTURES[k].dark));
    if (far > 9) pool = pool.filter((k) => k !== 'reach');
    const fresh = pool.filter((k) => !this.last.includes(k));
    if (fresh.length) pool = fresh;
    const name = pool[Math.min(pool.length - 1, Math.floor(this.lot() * pool.length))];
    this.last = [...this.last, name].slice(-3);
    Object.assign(this.g, { name, t: 0, n: 0, s: this.lot() < 0.5 ? -1 : 1 });
    this.say('hands', 1);
    return name;
  }

  _hands(dt, m, far, busy) {
    const g = this.g;
    this.shock = Math.max(0, this.shock - dt);
    if (this.nearer > 0 && (this.nearer -= dt) <= 0) this.lungeTo = 0;
    if (this.frozen > 0) return;
    if (busy) {
      if (g.name) this._end(0.3);
      this.lungeTo = 0;
      return;
    }
    if (!g.name) {
      this.gape = Math.max(0, this.gape - dt * 1.5);
      if ((this.next -= dt) > 0 || (m.speed || 0) > 3) return;
      if (far > 30) return;
      this._choose(far, this.on > 0.1);
      return;
    }
    g.t += dt;
    const t = g.t;
    const G = GESTURES[g.name];
    const beat = (n, at, f) => {
      if (g.n === n && t >= at) {
        g.n = n + 1;
        f();
      }
    };
    if (g.name === 'count') {
      // five, four, three ...
      for (let i = 0; i < 5; i++) beat(i, 1.1 + i * 0.78 - i * i * 0.03, () => this.say('knuckle', 0.6 + 0.1 * i));
      beat(5, 5.3, () => this._bluff());
    } else if (g.name === 'dead') {
      beat(0, 0.02, () => this.say('drop'));
      beat(1, 2.3, () => this._bluff());
      this.gape = t < 2.3 ? 0.55 * smooth(0, 0.5, t) : this.gape;
      if (t > 2.3 && g.name) g.name === 'dead' && this._end(1.4);
    } else if (g.name === 'peek') {
      beat(0, 3.9, () => {
        this.say('boo');
        this.shock = 0.9;
        this.gape = 1;
      });
      if (g.n) this.gape = Math.max(0, this.gape - dt * 0.9);
    } else if (g.name === 'pull') {
      beat(0, 1.0, () => this.say('tear'));
      this.gape = smooth(0.9, 3.4, t) * 1.05 * (1 - smooth(4.1, 4.6, t));
    } else if (g.name === 'rub') {
      beat(Math.floor(t / 0.36), 0, () => this.say('rub', 0.5));
    } else if (g.name === 'reach') this.gape = 0.35 * smooth(0.5, 2.5, t);
    if (g.name && t > G.time) this._end((this.on > 0.1 ? 0.6 : 2.5) + 1.4 * this.lot());
  }

  /** it throws its head at you and stops short */
  _bluff() {
    this.say('bluff', clamp(1.25 - (this.far || 9) / 22, 0.25, 1));
    this.lunge.v = 15;
    this.gape = 1;
    this.shock = 0.8;
    this.shut = 0;
    this._clack(1);
  }

  _clack(k) {
    for (const c of this.clack) c.v -= 620 * k;
    this.say('clack', k);
  }

  /** what an arm does in a gesture, in the head's frame (x right, y up, z back): where the wrist goes, where the fingers point, where the palm looks. null: nothing */
  _pose(a, c) {
    const g = this.g;
    const t = g.t;
    const s = a.side;
    const o = a.o;
    o.wide = 0;
    o.rate = 5;
    o.shake = 0;
    o.curl = [12, 12, 12, 12, 10];
    const A = a.a.b.position;
    const T = c.target || [0, 0, -8];
    const way = unit([T[0] - A.x, T[1] - A.y, T[2] - A.z]);
    if (this.shock > 0 && !this.frozen) {
      // hands thrown open beside the face
      o.P = [s * (2.1 + 0.25 * (a.n % 2)), A.y + 0.6, -1.9];
      o.f = [s * 0.45, 0.85, -0.3];
      o.n = [0, 0, -1];
      o.curl = [-16, -14, -14, -16, -12];
      o.wide = 20;
      o.rate = 26;
      o.shake = 3;
      return o;
    }
    if (!g.name) return null;
    const low = a.n === 0 || a.n === 4;
    const mid = a.n === 1 || a.n === 3;
    if (g.name === 'rub') {
      if (!low) return null;
      // like a fly
      const w = t * 8.5;
      const rest = t % 2.6 > 1.9 ? 0 : 1;
      o.P = [s * 0.34, -2.15 + 0.13 * Math.cos(w) * s * rest, -1.95 + 0.3 * Math.sin(w) * s * rest];
      o.f = [-s * 0.12, 0.38, -0.92];
      o.n = [-s, 0, 0];
      o.curl = [6, 6, 6, 6, 4];
      o.rate = 16;
    } else if (g.name === 'wave') {
      if (a.n !== (g.s > 0 ? 3 : 1)) return null;
      o.P = [s * 2.7, 1.9, -1.7];
      o.f = [s * (0.2 + 0.28 * Math.sin(t * 2.1)), 1, -0.2];
      o.n = [0, -0.1, -1];
      const w = smooth(0.7, 1.3, t);
      o.curl = [0, 1, 2, 3].map((i) => 4 + w * 52 * Math.max(0, Math.sin(t * 3.1 - i * 0.5)) ** 1.5).concat(4);
      o.wide = 9;
      o.rate = 3.2;
    } else if (g.name === 'point') {
      if (a.n !== (g.s > 0 ? 3 : 1)) return null;
      const l = a.len * mix(0.9, 1.62, smooth(0.2, 2.2, t));
      o.P = [A.x + way[0] * l, A.y + way[1] * l, A.z + way[2] * l];
      o.f = way;
      o.n = [0, -1, 0];
      o.curl = [72, 70, 66, -6, 46];
      o.rate = 3.4;
      o.shake = 1.2 * smooth(1.6, 2.6, t);
    } else if (g.name === 'count') {
      if (a.n !== (g.s > 0 ? 3 : 1)) return null;
      o.P = [s * 2.15, 1.05, -2.5];
      o.f = [s * 0.12, 1, -0.16];
      o.n = [0, -0.05, -1];
      // the thumb first, then from the smallest; the one that points at you last
      o.curl = [1, 2, 3, 4, 0].map((k) => (g.n > k ? 76 : -3));
      o.wide = 13;
      o.rate = 4;
    } else if (g.name === 'hush') {
      if (a.n !== (g.s > 0 ? 4 : 0)) return null;
      o.P = [s * 0.22, -1.95, -2.8];
      o.f = [-s * 0.07, 1, 0.1];
      o.n = [0, 0, 1];
      o.curl = [74, 72, 70, -2, 40];
      o.rate = 3;
    } else if (g.name === 'peek') {
      if (!mid) return null;
      if (t < 3.9) {
        const k = smooth(1.9, 2.6, t);
        o.P = [s * 1.5, a.n === 3 ? 1.5 : 1.35, -1.95];
        o.f = [-s * 1, 0.05 + 0.06 * s, -0.04];
        o.n = [0, 0, 1];
        // and then a gap between two fingers, just wide enough
        o.curl = [8 + 6 * k, 8 + 15 * k, 8 - 24 * k, 8 - 26 * k, 20];
        o.wide = -3 + 22 * k;
        o.rate = 3.6;
      } else {
        o.P = [s * 2.5, 1.9, -1.9];
        o.f = [s * 0.5, 0.85, -0.25];
        o.n = [0, 0, -1];
        o.curl = [6, 2, 0, 0, 0];
        o.wide = 18;
        o.rate = 7;
      }
    } else if (g.name === 'pull') {
      if (!low) return null;
      const k = smooth(0.9, 3.4, t);
      o.P = [s * mix(1.45, 1.95, k), mix(-1.15, -1.75, k), -2.35];
      o.f = [-s * 0.9, 0.28, 0.42];
      o.n = [-s * 0.2, 0.3, 1];
      o.curl = [30 + 24 * k, 32 + 24 * k, 34 + 24 * k, 30 + 24 * k, 20];
      o.rate = 4.5;
      o.shake = 2.2 * k;
    } else if (g.name === 'dead') {
      if (t > 2.3) return null;
      // all strings cut
      const d = this.down;
      o.P = [A.x + d[0] * a.len * 1.04 + s * 0.12, A.y + d[1] * a.len * 1.04, A.z + d[2] * a.len * 1.04 - 0.25];
      o.f = d;
      o.n = [-s, 0, -0.3];
      o.curl = [26, 24, 22, 20, 16];
      o.rate = 9;
    } else if (g.name === 'reach') {
      if (low) return null;
      const l = a.len * mix(0.95, 1.72, smooth(0.1, 2.6, t) * (0.8 + 0.2 * Math.sin(t * 1.7 + a.n)));
      o.P = [A.x + way[0] * l, A.y + way[1] * l + 0.3, A.z + way[2] * l];
      o.f = way;
      o.n = [0, -1, 0];
      o.curl = [0, 1, 2, 3].map((i) => 6 + 24 * Math.sin(t * 3.3 - i * 0.9 + a.n)).concat(8);
      o.wide = 14;
      o.rate = 2.6;
      o.shake = 1.6;
    }
    return o;
  }

  /** the big eyes alone, when the rest of it stands still */
  _eyes(dt, c) {
    if (!this.eyesFirst || !c.target || c.target[2] > -1) return;
    const A = this.app;
    for (const e of A.eyes) {
      const dx = c.target[0] - e.c[0];
      const dy = c.target[1] - e.c[1];
      const dz = e.c[2] - c.target[2];
      const ty = clamp(Math.atan2(dx, dz) - Math.atan2(e.dir[0], -e.dir[2]), -24 * D, 24 * D);
      const tp = clamp(Math.atan2(dy, Math.hypot(dx, dz)) - Math.asin(clamp(e.dir[1], -1, 1)), -16 * D, 16 * D);
      const k = 1 - Math.exp(-dt * 34);
      e.yaw += (ty - e.yaw) * k;
      e.pitch += (tp - e.pitch) * k;
    }
    A.eyeGain = 1;
    if (this.frozen <= 0) this.eyesFirst = 0;
  }

  /** over what the appendages have written: hands, head, jaws. real: seconds, dt: its own (0 while it stands like stone) */
  _lay(real, dt, c) {
    const A = this.app;
    const t = this.clock;
    const nw = this.view.neck.matrixWorld.elements;
    const s = Math.hypot(nw[0], nw[1], nw[2]) || 1;
    this.down = unit([-nw[1] / s, -nw[5] / s, -nw[9] / s]); // down, as its head has it
    const dead = this.g.name === 'dead' && this.g.t < 2.3;
    const cr = this.cramp.t;
    const draw = cr > 0 && cr < 1.45 ? smooth(0, 1.2, cr) : 0;
    // ---- the head: leans as you lean, hangs when it plays dead, is thrown at you
    const lean = this.lean.length ? this.lean[0][1] / D : 0;
    const eager = this.on > 0.4 || ((this.far || 99) < 9 && !this.calm) ? 1 : 0;
    if (dt > 0) {
      const h = this.hold;
      if (h) h.t -= dt;
      spring(this.roll, dead ? 20 * (this.g.s || 1) : h?.t > 0 ? h.roll : clamp(-lean * 1.25, -34, 34) * eager, dead ? 9 : 7.5, dead ? 0.35 : 0.6, dt);
      spring(this.nod, dead ? -30 : 10 * draw, dead ? 8 : 6, 0.4, dt);
      spring(this.lunge, this.lungeTo, 11, 0.62, dt);
    }
    this.crown.put(mul(mul(read(A.crown.quaternion), about(0, 0, 1, clamp(this.roll.x, -42, 42) * D)), about(1, 0, 0, clamp(this.nod.x, -36, 20) * D)));
    {
      const k = this.crownAt;
      const p = k.b.position;
      if (!(k.wrote && p.x === k.wrote[0] && p.y === k.wrote[1] && p.z === k.wrote[2])) k.clean = [p.x, p.y, p.z];
      p.x = k.clean[0];
      p.y = k.clean[1] - 0.22 * (dead ? 1 : 0);
      p.z = k.clean[2] - clamp(this.lunge.x, -0.3, 1.5);
      k.wrote = [p.x, p.y, p.z];
    }
    // ---- the arms and the hands
    for (const a of this.arms) {
      const bq = read(a.a.b.quaternion);
      const hq = read(a.a.hand.quaternion);
      const B = a.a.b.position;
      const o = this._pose(a, c);
      // where it is without us: that is where a gesture begins
      const free = rotate(bq, a.rest);
      if (!a.P || a.w < 0.01) {
        a.P = [B.x + free[0] * a.far.x, B.y + free[1] * a.far.x, B.z + free[2] * a.far.x];
        a.R = mul(bq, hq);
      }
      if (o && dt > 0) {
        const k = a.jump ? 1 : 1 - Math.exp(-dt * o.rate);
        const R = turnPair(a.f, a.palm, unit(o.f), unit(o.n));
        for (let i = 0; i < 3; i++) a.P[i] += (o.P[i] - a.P[i]) * k;
        a.R = toward(a.R, R, k);
      }
      if (dt > 0) a.w = a.jump && o ? 1 : clamp(a.w + (o ? dt * 4.5 : -dt * (this.busy ? 7 : 1.8)));
      a.jump = false;
      const w = a.w * a.w * (3 - 2 * a.w);
      // its length is its own affair: drawn in by the cramp, flung out by the burst, never quite the same
      const own = 1 + 0.07 * Math.sin(t * (0.8 + 0.11 * a.n) + a.n * 2) - 0.2 * draw + (cr > 1.45 ? 0.5 * Math.exp(-(cr - 1.45) * 3.5) : 0);
      let long = own;
      if (w > 0) {
        const to = [a.P[0] - B.x, a.P[1] - B.y, a.P[2] - B.z];
        const l = Math.hypot(...to) || 1;
        const q = turn(a.d, unit(to));
        a.b.put(toward(bq, q, w));
        long = mix(own, clamp(l / a.len, 0.62, 1.8), w);
        a.h.put(toward(hq, mul(inv(read(a.a.b.quaternion)), a.R), w));
      } else {
        a.b.put(bq);
        a.h.put(hq);
      }
      if (dt > 0) spring(a.far, long, 16, 0.55, dt);
      const p = a.a.hand.position;
      p.x = a.rest[0] * a.far.x;
      p.y = a.rest[1] * a.far.x;
      p.z = a.rest[2] * a.far.x;
      // ---- the fingers; in the cramp they close to claws, and now and then one goes the wrong way
      for (const f of a.F) {
        const sp = a.curl[f.i];
        const odd = Math.sin(Math.floor(t / 1.7) * 91.7 + a.n * 17.3 + f.i * 5.1) > 0.93 && t % 1.7 < 0.5 ? -44 : 0;
        if (dt > 0) spring(sp, o ? o.curl[f.i] : odd || f.s.x, this.shock > 0 ? 40 : 15 - f.i, 0.5, dt);
        const k = Math.max(w, odd ? 0.9 : 0);
        if (k < 0.01 && !draw) continue;
        const thumb = !f.b;
        const x = clamp(mix(mix(clamp(f.s.x, -26, 80), sp.x, k), 74 - 6 * f.i, draw * 0.85) + (o ? o.shake : 0) * Math.sin(t * 43 + f.i * 1.9 + a.n), -52, 84);
        const wide = mix(clamp(f.w.x, -20, 24), (o ? o.wide : 0) * f.out, w);
        write(f.a.quaternion, mul(about(...f.side, wide * D), about(...f.curl, x * (thumb ? 0.75 : 0.85) * D)));
        if (f.b) write(f.b.quaternion, about(...f.curl, (x > 0 ? x * 1.05 : x * 0.55) * D));
      }
    }
    this._jaws(real, dt, t, dead, draw);
  }

  /** the mandibles: the two big ones work against each other like shears, the two small ones knead and stuff */
  _jaws(real, dt, t, dead, draw) {
    const A = this.app;
    const lit = this.on > 0 ? smooth(0.2, 2.6, this.on) : 0;
    const hungry = clamp(1 - ((this.far || 30) - 4) / 16);
    const pull = this.g.name === 'pull' ? smooth(0.9, 3, this.g.t) : 0;
    if (dt > 0) {
      this.clackT -= dt * (0.6 + 1.5 * hungry);
      if (this.clackT <= 0 && !dead) {
        // twice, quickly: bone on bone
        this.clacks = this.clacks ? 0 : 1;
        this.clackT = this.clacks ? 0.16 : 1.6 + 3.2 * this.lot();
        this._clack(0.45 + 0.4 * hungry);
      }
    }
    const wind = this.view.graph.snapshot.phase === 'windup' || this.phase.phase === 'lock';
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1; // + = the right one
      const c = this.clack[i];
      const w = t * (1.05 + 0.13 * i) + i * 2.4;
      // half closed before its face, both points on you (HALF). One opens a little while the other closes; in the light they shiver
      let open = 5 * Math.sin(w) + 2.5 * Math.sin(w * 2.7 + 1) - 2 * hungry;
      open = mix(open, 5 + 1.6 * Math.sin(t * 39 + i), lit * 0.85) + 7 * pull - 7 * draw;
      if (dead) open = -4;
      if (dt > 0) spring(c, open, 19, 0.42, dt);
      const lift = dead ? -16 : 7 * Math.sin(w * 0.83 + 1.7) * (1 - 0.6 * lit) + 9 * lit - 8 * draw;
      const k = (this.lift ||= [S(), S()])[i];
      if (dt > 0) spring(k, lift, 8, 0.5, dt);
      // what the hunt does with them (The Lantern's masonMandibles.js): aims them, and tears them open only to strike
      const M = this.view.mandibles;
      const yaw = clamp(HALF - c.x + (M.aim[i] - M.open * 0.5 * (M.open < 0 || wind ? 1 : 0.25)) / D, -34, 31);
      write(A.tusks[i].quaternion, mul(about(0, 1, 0, s * yaw * D), mul(about(1, 0, 0, clamp(5 + k.x, -18, 22) * D), about(0, 0, 1, s * 7 * Math.sin(w * 0.6) * D))));
    }
    if (this.palps.length < 4) return;
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1;
      const [r0, r1] = [this.palp[i * 2], this.palp[i * 2 + 1]];
      const p = t * (3.1 + 1.6 * hungry) + i * Math.PI;
      // out and up, then in toward the mouth, one after the other, as crabs eat
      let yaw = 9 + 11 * Math.sin(p);
      let up = 9 * Math.sin(p + 1.2);
      let curl = 20 + 24 * Math.sin(p + 0.7);
      let bend = 12 * Math.sin(p + 2.1);
      if (lit > 0) {
        // in the light: wide open, points up, quivering
        yaw = mix(yaw, -16 + 1.5 * Math.sin(t * 51 + i), lit);
        up = mix(up, 13 + 2 * Math.sin(t * 67 + i * 2), lit);
        curl = mix(curl, -14 + 3 * Math.sin(t * 58), lit);
        bend = mix(bend, 20, lit);
      }
      if (this.shock > 0) [yaw, up, curl, bend] = [-26, 20, -20, 26];
      if (dead) [yaw, up, curl, bend] = [4, -20, 8, -14];
      const snap = this.busy && this.phase.phase === 'strike';
      if (snap) [yaw, up, curl, bend] = [26, 8, 46, 10];
      if (dt > 0) {
        spring(r0[0], yaw, snap ? 40 : 15, 0.5, dt);
        spring(r0[1], up, snap ? 40 : 15, 0.5, dt);
        spring(r1[0], curl, snap ? 44 : 17, 0.45, dt);
        spring(r1[1], bend, snap ? 44 : 17, 0.45, dt);
      }
      write(this.palps[i * 2].quaternion, mul(about(0, 1, 0, s * r0[0].x * D), about(1, 0, 0, r0[1].x * D)));
      write(this.palps[i * 2 + 1].quaternion, mul(about(0, 1, 0, s * r1[0].x * D), about(1, 0, 0, r1[1].x * D)));
    }
  }

  /** the cramp: section after section sinks to the rock, the legs fold up over its back; then it bursts up again, from the tail to the head */
  _heave(dt, F, n, size) {
    const t = this.cramp.t;
    const stone = this.frozen > 0;
    for (let i = 0; i < Math.min(n, 20); i++) {
      const b = this.body[i];
      const k = i / (n - 1);
      let to = 0;
      if (t > 0 && t < 1.45) to = -0.5 * smooth(0, 0.8, t - (1 - k) * 0.35);
      if (!stone && dt > 0) {
        // (the head goes along half the way: its own place is where it looks from)
        if (t >= 1.45 && t - dt < 1.45 + (1 - k) * 0.28 && t >= 1.45 + (1 - k) * 0.28) b.v += 7.5;
        spring(b, to, 15 - 3 * k, 0.3, dt);
      }
      const o = i * 12;
      const shiver = t > 0.5 && t < 1.45 ? 0.012 * Math.sin(this.clock * 83 + i * 2.1) : 0;
      let h = (clamp(b.x, -0.56, 0.62) * (i < 2 ? 0.45 : 1) + shiver) * size;
      if (Math.abs(h) < 1e-4) h = 0;
      if (h > 0) h = Math.min(h, Math.max(0, this.cave.dist(F[o] + F[o + 6] * h, F[o + 1] + F[o + 7] * h, F[o + 2] + F[o + 8] * h) - 0.5 * size)); // (there may be a roof)
      F[o] += F[o + 6] * h;
      F[o + 1] += F[o + 7] * h;
      F[o + 2] += F[o + 8] * h;
    }
    this._room(F, size, n, 0.6);
  }

  /** whatever it does, it stays out of the rock: the first n sections */
  _room(F, size, n = 5, wide = 0.75) {
    const N = (this.N ||= {});
    for (let i = 0; i < Math.min(n, 20); i++) {
      const o = i * 12;
      for (let k = 0; k < 2; k++) {
        const need = (i ? wide : Math.max(wide, 1)) * size;
        const d = this.cave.normal(F[o], F[o + 1], F[o + 2], N);
        if (d > need || !Number.isFinite(N.x)) break;
        F[o] += N.x * (need - d);
        F[o + 1] += N.y * (need - d);
        F[o + 2] += N.z * (need - d);
      }
    }
  }
}
