/**
 * PITCH - sound.js: what you hear. Recorded sounds (the pack and the Mason's voice of The Lantern), each placed where it happens and staying with what made it,
 * coming round corners, and answered by the walls (ears.js): every chamber has an echo of its own size, and of its own shape.
 */
import { Voice, Walls, Tail, round } from './ears.js';
import { readPack } from '../../abyssal-tether-3d/src/audio/samplePack.js';

const BASE = '../abyssal-tether-3d/assets/audio/sfx/';
const VOICE = ['mason_roar0_0', 'mason_roar0_1', 'mason_roar1_0', 'mason_roar1_1', 'mason_roar2_0', 'mason_roar2_1', 'mason_scream0_0', 'mason_scream1_0', 'mason_scream2_0', 'mason_wail0_0', 'mason_wail0_1', 'mason_breath'];
/** seconds an echo lasts, how dark it is, how loud */
const ROOM = { mouth: [1.6, 5200, 0.2], choke: [1.2, 4200, 0.22], dripstone: [2.6, 4600, 0.34], pitch: [4.2, 3400, 0.42], glow: [3.0, 4200, 0.36], crawl: [0.7, 3000, 0.2], crystal: [2.4, 7000, 0.38], camp: [2.0, 3600, 0.26], throat: [4.6, 3000, 0.44], sump: [3.8, 3600, 0.42] };
const db = (v) => 10 ** (v / 20);

export class Sound {
  constructor(cave) {
    this.cave = cave;
    this.buf = {};
    this.n = 0;
    this.volume = 0.9;
    this.loops = {};
    this.live = 0;
    this.much = 1; // how far it goes round your head (the setting)
    this.quiet = 1;
    this.few = false; // a headset's own small computer
    this.moving = new Set();
    [this.right, this.front] = [[1, 0, 0], [0, 0, -1]];
  }

  /** needs a click or a key first, as browsers want it */
  start() {
    if (this.ctx) return void this.ctx.resume();
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const c = (this.ctx = new C());
    this.out = c.createGain();
    this.out.gain.value = this.volume;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -12;
    lim.ratio.value = 10;
    lim.attack.value = 0.002;
    // (and what still gets over that bends, it does not break)
    const less = c.createGain();
    less.gain.value = 1 / 3;
    const bend = c.createWaveShaper();
    bend.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 3;
      const a = Math.abs(x);
      return Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38));
    });
    this.out.connect(lim).connect(less).connect(bend).connect(c.destination);
    this.wet = [0, 1].map(() => {
      const v = c.createConvolver();
      const g = c.createGain();
      g.gain.value = 0;
      v.connect(g);
      return { v, g };
    });
    this.wetIn = c.createChannelMerger(2);
    [this.wetL, this.wetR] = [0, 1].map((i) => {
      const g = c.createGain();
      g.connect(this.wetIn, 0, i);
      return g;
    });
    this.lp ||= [0, 0, 0];
    this.tail = new Tail(this, this.few);
    for (const w of this.wet) {
      this.wetIn.connect(w.v);
      w.g.connect(this.tail.in);
    }
    this.walls = new Walls(this, this.few);
    this.irs = {};
    this.beds();
    this.load();
  }

  async load() {
    try {
      const b = await (await fetch(`${BASE}pack.bin`)).arrayBuffer();
      const p = readPack(b);
      for (const s in p.slots) this.buf[s] = await Promise.all(p.slots[s].map(([at, n]) => this.ctx.decodeAudioData(b.slice(p.base + at, p.base + at + n))));
      for (const v of VOICE) {
        const k = v.replace(/_\d$/, '');
        const one = await this.ctx.decodeAudioData(await (await fetch(`${BASE}${v}.mp3`)).arrayBuffer());
        (this.buf[k] ||= []).push(one); // (not before it is there)
      }
      // somebody it has taken, as it remembers them (tools/pitch/voice.py)
      for (let i = 0; i < 6; i++) this.buf[`lost${i}`] = [await this.ctx.decodeAudioData(await (await fetch(`assets/sfx/lost_${i}.ogg`)).arrayBuffer())];
    } catch (e) {
      console.warn('[pitch] sound', e);
    }
  }

  noise(sec, f) {
    const c = this.ctx;
    const b = c.createBuffer(2, sec * c.sampleRate, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) f(b.getChannelData(ch), c.sampleRate);
    return b;
  }

  /** the echo of a room, made once: a tail that darkens (its first slaps come from the walls themselves) */
  ir(id) {
    if (this.irs[id]) return this.irs[id];
    const [T, lp] = ROOM[id];
    return (this.irs[id] = this.noise(T * 1.15, (d, sr) => {
      let y = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        const k = Math.exp((-2 * Math.PI * (lp * Math.exp(-t * 1.6) + 300)) / sr);
        y = y * k + (Math.random() * 2 - 1) * (1 - k);
        d[i] = y * Math.exp((-6.9 * t) / T) * Math.min(1, Math.max(0, t - 0.012) * 40) * 5;
      }
    }));
  }

  room(id) {
    if (!this.ctx || this.id === id) return;
    this.id = id;
    this.cur = this.cur ? 0 : 1;
    const t = this.ctx.currentTime;
    const a = this.wet[this.cur];
    const b = this.wet[1 - this.cur];
    a.v.buffer = this.ir(id);
    a.g.gain.setTargetAtTime(ROOM[id][2], t, 0.5);
    b.g.gain.setTargetAtTime(0, t, 0.5);
  }

  beds() {
    const c = this.ctx;
    const brown = this.noise(7, (d) => {
      let y = 0;
      for (let i = 0; i < d.length; i++) {
        y = (y + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = y * 3.2;
      }
      for (let i = 0; i < 4000; i++) d[i] = d[i] * (i / 4000) + d[d.length - 4000 + i] * (1 - i / 4000);
    });
    const white = this.noise(5, (d) => {
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    });
    const loop = (name, buf, type, f, q, rate = 1, voice = null) => {
      const s = c.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      const fl = c.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(fl).connect(g).connect(voice ? voice.in : this.out);
      s.start(0, Math.random() * buf.duration);
      this.loops[name] = { g: g.gain, f: fl.frequency, s, voice };
    };
    const there = (o) => new Voice(this, { far: false, wet: 0, ...o });
    loop('air', brown, 'lowpass', 260, 0.4);
    loop('low', brown, 'lowpass', 70, 2.5, 0.5); // it is near
    // the draught: two of them, going round you, never at the same pace
    loop('wind', white, 'bandpass', 420, 1.6, 1, there({ wet: 0.25 }));
    loop('draught', white, 'bandpass', 760, 2.2, 0.7, there());
    loop('rush', white, 'bandpass', 900, 0.5, 1, there()); // past your ears
    // the waterfall: the water on its way, and where it strikes
    loop('fall', white, 'bandpass', 2100, 0.5, 0.9, there({ wet: 0.5 }));
    loop('foot', white, 'bandpass', 900, 0.3, 0.7, there({ wet: 1 }));
  }

  set(name, v, f) {
    const l = this.loops[name];
    if (!l) return;
    if (name !== 'low') v *= this.quiet; // (the cave can hold its breath)
    const t = this.ctx.currentTime;
    l.g.setTargetAtTime(v, t, 0.18);
    if (f) l.f.setTargetAtTime(f, t, 0.18);
  }

  listen(cam) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const e = cam.matrixWorld.elements;
    this.lp = [e[12], e[13], e[14]];
    this.right = [e[0], e[1], e[2]];
    this.front = [-e[8], -e[9], -e[10]];
    if (L.positionX) {
      const t = this.ctx.currentTime;
      const put = (a, v) => a.setTargetAtTime(v, t, 0.02);
      put(L.positionX, e[12]);
      put(L.positionY, e[13]);
      put(L.positionZ, e[14]);
      put(L.forwardX, -e[8]);
      put(L.forwardY, -e[9]);
      put(L.forwardZ, -e[10]);
      put(L.upX, e[4]);
      put(L.upY, e[5]);
      put(L.upZ, e[6]);
    } else {
      L.setPosition(e[12], e[13], e[14]);
      L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]);
    }
  }

  /** a bed at a place */
  put(name, x, y, z, cut) {
    this.loops[name]?.voice.put(x, y, z, cut);
  }

  /** every frame, after listen(): the walls, the long echo, the draught, and whatever moves while it sounds */
  update(dt) {
    if (!this.ctx || !this.walls || dt <= 0) return;
    const e = this.lp;
    this.walls.update();
    this.tail.update(dt);
    const t = (this.t = (this.t || 0) + dt);
    const a = (this.a = (this.a || 0) + dt * (0.42 + 0.3 * Math.sin(t * 0.23)));
    this.put('wind', e[0] + Math.cos(a) * 6, e[1] + 1.5 * Math.sin(t * 0.31), e[2] + Math.sin(a) * 6);
    const b = -a * 0.7 + 2;
    this.put('draught', e[0] + Math.cos(b) * 5, e[1] + 2 + 1.5 * Math.sin(t * 0.17), e[2] + Math.sin(b) * 5);
    this.beat = ((this.beat || 0) + 1) % 3;
    for (const q of this.moving) this.place(q, dt);
  }

  /** where a living sound is now */
  place(q, dt) {
    q.t += dt;
    let p = q.at;
    if (q.path) p = q.path(Math.min(1, q.t / q.secs));
    else if (q.follow) p = q.follow;
    if (!p || !Number.isFinite(p.x)) return;
    const still = !q.path && !q.follow;
    if (still && this.beat) return; // (only your head turns: now and then is enough)
    if ((q.ask -= dt) <= 0 || !q.way) {
      q.ask = 0.15;
      q.way = q.path ? { open: true, cut: 20000 } : round(this.cave, this.lp, this.walls.ways, p.x, p.y, p.z);
    }
    const w = q.way;
    const h = w.open || w.stone ? q.v.put(p.x, p.y, p.z, Math.min(w.cut, q.lp)) : q.v.put(w.x, w.y, w.z, Math.min(w.cut, q.lp));
    if (still) return;
    // what comes at you sounds higher, what leaves you lower
    if (q.d !== undefined) {
      const v = Math.max(-30, Math.min(30, (h.d - q.d) / dt));
      q.sp = (q.sp || 0) + (v - (q.sp || 0)) * Math.min(1, dt * 9);
      q.s.playbackRate.setTargetAtTime(q.rate * (1 - (q.sp / 343) * (1 + 1.6 * this.much)), this.ctx.currentTime, 0.04);
    }
    q.d = h.d;
  }

  /** your heart, k: how hard. Not a recording: two low knocks */
  heart(k) {
    const c = this.ctx;
    if (!c) return;
    for (const [late, f, g] of [[0, 62, 1], [0.17, 50, 0.7]]) {
      const t = c.currentTime + late;
      const o = c.createOscillator();
      const e = c.createGain();
      o.frequency.setValueAtTime(f * 1.5, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.62, t + 0.14);
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(0.5 * k * g, t + 0.012);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(e).connect(this.out);
      o.start(t);
      o.stop(t + 0.22);
    }
  }

  /** a point beside you: side -1 left .. 1 right, up and ahead in metres */
  by(side, up = 0, ahead = 0) {
    const { lp: e, right: r, front: f } = this;
    const k = Math.hypot(r[0], r[2]) || 1;
    const n = Math.hypot(f[0], f[2]) || 1;
    return { x: e[0] + (r[0] / k) * side + (f[0] / n) * ahead, y: e[1] + up, z: e[2] + (r[2] / k) * side + (f[2] / n) * ahead };
  }

  /** a way round you: a path for play(). r metres off, turns, where it starts (side as in by()), how high */
  circle(r, turns = 1, from = Math.random() * 6.28, y = 0) {
    return (k) => ({ x: this.lp[0] + Math.cos(from + k * turns * 6.283) * r, y: this.lp[1] + y, z: this.lp[2] + Math.sin(from + k * turns * 6.283) * r });
  }

  /** a sound from the pack: at a place { x, y, z }, or one that stays with something that moves (follow), or goes along a path (k 0..1 in secs); without any of them, at yourself */
  play(slot, { at, follow, path, secs = 0, gain = 0, rate = 1, wet = 1, ref = 2.2, lp = 0, delay = 0 } = {}) {
    const list = this.buf[slot];
    if (!list?.length || !this.ctx || this.live > (this.few ? 24 : 34)) return null;
    const c = this.ctx;
    const k = this.n++;
    const s = c.createBufferSource();
    s.buffer = list[k % list.length];
    rate *= [1, 0.965, 1.03, 0.985, 1.045, 0.95, 1.015][k % 7];
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = db(gain);
    s.connect(g);
    let dist = 0;
    let q = null;
    const p = path ? path(0) : follow && Number.isFinite(follow.x) ? follow : at;
    if (p) {
      const v = new Voice(this, { ref, wet, cheap: this.live > (this.few ? 10 : 24) });
      g.connect(v.in);
      q = { s, v, at, follow, path, rate, t: -delay, secs: secs || s.buffer.duration / rate, lp: lp || 20000, ask: 0, way: null };
      this.beat = 0;
      this.place(q, 0);
      dist = Math.hypot(p.x - this.lp[0], p.y - this.lp[1], p.z - this.lp[2]);
      if (path || follow || q.secs > 0.3) this.moving.add(q);
    } else {
      let node = g;
      if (lp) {
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = lp;
        node = g.connect(f);
      }
      const w = c.createGain();
      w.gain.value = wet * 0.45;
      node.connect(this.out);
      node.connect(w);
      w.connect(this.wetL);
      w.connect(this.wetR);
    }
    this.live++;
    s.onended = () => {
      this.live--;
      if (!q) return;
      this.moving.delete(q);
      setTimeout(() => (q.v.in.disconnect(), g.disconnect()), 400);
    };
    s.start(c.currentTime + delay + dist / 343);
    return s;
  }
}
