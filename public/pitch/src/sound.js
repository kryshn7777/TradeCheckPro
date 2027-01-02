/**
 * PITCH - sound.js: what you hear. Recorded sounds (the pack and the Mason's voice of The Lantern), each placed where it happens and staying with what made it,
 * coming round corners, and answered by the walls (ears.js): every chamber has an echo of its own size, and of its own shape.
 */
import { Voice, Walls, Tail, round } from './ears.js';
import { readPack } from '../../abyssal-tether-3d/src/audio/samplePack.js';

const BASE = '../abyssal-tether-3d/assets/audio/sfx/';
const VOICE = ['mason_roar0_0', 'mason_roar0_1', 'mason_roar1_0', 'mason_roar1_1', 'mason_roar2_0', 'mason_roar2_1', 'mason_scream0_0', 'mason_scream1_0', 'mason_scream2_0', 'mason_wail0_0', 'mason_wail0_1', 'mason_breath'];
/** seconds an echo lasts, how dark it is, how loud */
const ROOM = { mouth: [1.6, 5200, 0.2], choke: [1.2, 4200, 0.22], dripstone: [2.6, 4600, 0.34], pitch: [4.2, 3400, 0.42], glow: [3.0, 4200, 0.36], crawl: [0.7, 3000, 0.2], crystal: [2.4, 7000, 0.38], camp: [2.0, 3600, 0.26], throat: [4.6, 3000, 0.44], sump: [3.8, 3600, 0.42], river: [1.9, 3000, 0.4], hall: [6.8, 2600, 0.5] };
const db = (v) => 10 ** (v / 20);

export class Sound {
  constructor(cave) {
    this.cave = cave;
    this.buf = {};
    this.n = 0;
    this.volume = 0.9;
    this.loops = {};
    this.on = new Map(); // what sounds now: when it ends, and what it was made of
    this.much = 1; // how far it goes round your head (the setting)
    this.quiet = 1;
    this.few = false; // a headset's own small computer
    this.spare = 0; // what has been given up because this device's sound could not keep up (watch())
    this.moving = new Set();
    [this.right, this.front] = [[1, 0, 0], [0, 0, -1]];
    this.lp = [0, 0, 0];
  }

  /** how many sounds there are now */
  get live() {
    return this.on.size;
  }

  /** times a second a voice is put in its place */
  get rate() {
    return this.spare ? 14 : this.few ? 22 : 40;
  }

  /** how many sounds at once, and how many of them with the ear's own shape */
  get most() {
    return this.spare > 1 ? [8, 0] : this.spare ? [11, 2] : this.few ? [16, 4] : [32, 14];
  }

  /** needs a click or a key first, as browsers want it */
  start() {
    this.wanted = true;
    if (this.ctx) return void (this.ctx.state !== 'running' && this.ctx.resume()?.catch?.(() => {}));
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    // (a headset gets a little more time to have the next piece of sound ready: 50 ms nobody hears, a hole everybody does)
    const c = (this.ctx = new C(this.few ? { latencyHint: 0.05 } : undefined));
    this.made = (this.made || 0) + 1; // (who keeps something of his own in here, crawl.js, sees that it is a new one)
    c.onstatechange = () => c === this.ctx && this.wanted && c.state !== 'running' && c.state !== 'closed' && c.resume()?.catch?.(() => {});
    this.out = c.createGain();
    this.out.gain.value = this.volume;
    const lim = (this.lim = c.createDynamicsCompressor());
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
    // (your head under water: nothing but the low of it gets in)
    this.ears = c.createBiquadFilter();
    this.ears.type = 'lowpass';
    this.ears.frequency.value = this.sunk ? 340 : 22000;
    this.ears.Q.value = 0.4;
    this.out.connect(this.ears).connect(lim).connect(less).connect(bend).connect(c.destination);
    this.wetIn = c.createChannelMerger(2);
    [this.wetL, this.wetR] = [0, 1].map((i) => {
      const g = c.createGain();
      g.connect(this.wetIn, 0, i);
      return g;
    });
    this.tail = new Tail(this);
    this.walls = new Walls(this, this.few);
    this.id = null;
    this.beds();
    if (!this.loading) this.loading = this.load();
  }

  /** under water (1), and up again (0) */
  sink(k) {
    this.sunk = k;
    const f = this.ears?.frequency;
    if (!f) return;
    const t = this.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(k ? 340 : 22000, t, k ? 0.03 : 0.12);
  }

  /** the headset is off, the game stands still: no sound, and none is wanted */
  rest() {
    this.wanted = false;
    this.ctx?.suspend()?.catch?.(() => {});
  }

  /**
   * Is it still there? A device can take the sound away (a call, a headset put down, a chip that was late too often), and a browser does not always give it back. And one number
   * that is none, once in an echo, stays in it for good. ms: the time by the clock on the wall. Asked every frame.
   */
  watch(ms = performance.now()) {
    const c = this.ctx;
    if (!c || !this.wanted) return void (this.w = null);
    const now = c.currentTime;
    const w = (this.w ||= { ms, at: now, from: ms, begun: now, still: 0, tries: 0 });
    const real = (ms - w.ms) / 1000;
    if (real < 1) return;
    const went = now - w.at;
    w.ms = ms;
    w.at = now;
    if (real > 2.5) return void ([w.from, w.begun] = [ms, now]); // (the page itself stood still)
    if (c.state !== 'running') {
      [w.from, w.begun] = [ms, now];
      return void (c.state === 'closed' || ++w.tries > 4 ? this.renew('taken away') : c.resume()?.catch?.(() => {}));
    }
    w.tries = 0;
    if (!Number.isFinite(this.lim.reduction)) return this.renew('not a number');
    // (its clock stands, though it says it runs)
    w.still = went < 0.05 * real ? w.still + 1 : 0;
    if (w.still > 1) return this.renew('stands still');
    // (its clock goes slower than the one on the wall: there are holes in it. Then it has to do with less)
    const long = (ms - w.from) / 1000;
    if (long < 6) return;
    if (now - w.begun < long * 0.975 && this.spare < 2) this.spare++;
    [w.from, w.begun] = [ms, now];
  }

  /** all of it made anew. What was loaded is kept */
  renew(why) {
    const t = performance.now();
    if (t < (this.again ?? 0)) return; // (not over and over, where there is no sound to be had)
    this.pause = Math.min(60000, (this.pause || 2000) * 2);
    this.again = t + this.pause;
    console.warn('[pitch] the sound is made anew:', why);
    const old = this.ctx;
    for (const q of this.on.values()) q.s.onended = null;
    this.on.clear();
    this.moving.clear();
    this.loops = {};
    this.ctx = this.w = null;
    old.onstatechange = null;
    old.close?.()?.catch?.(() => {});
    this.start();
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

  room(id) {
    if (!this.ctx || this.id === id) return;
    this.id = id;
    const [T, lp, k] = ROOM[id];
    this.tail.room(T, lp, k);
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
      this.loops[name] = { g: g.gain, f: fl.frequency, fl, s, voice, next: 0, off: false };
    };
    const there = (o) => new Voice(this, { far: false, wet: 0, cheap: true, ...o });
    loop('air', brown, 'lowpass', 260, 0.4);
    loop('low', brown, 'lowpass', 70, 2.5, 0.5); // it is near
    // the draught: two of them, going round you, never at the same pace
    loop('wind', white, 'bandpass', 420, 1.6, 1, there({ wet: 0.25 }));
    loop('draught', white, 'bandpass', 760, 2.2, 0.7, there());
    loop('gas', white, 'bandpass', 900, 2.6); // the launcher, drawn
    loop('rush', white, 'bandpass', 900, 0.5, 1, there()); // past your ears
    // the waterfall: the water on its way, and where it strikes
    loop('fall', white, 'bandpass', 2100, 0.5, 0.9, there({ wet: 0.5 }));
    loop('foot', white, 'bandpass', 900, 0.3, 0.7, there({ wet: 1 }));
  }

  set(name, v, f) {
    const l = this.loops[name];
    if (!l || !Number.isFinite(v)) return;
    if (name !== 'low') v *= this.quiet; // (the cave can hold its breath)
    const t = this.ctx.currentTime;
    if (t < l.next) return;
    l.next = t + 0.07;
    // (what is not heard is not worked out either)
    if (v < 1e-4 !== l.off) {
      if (v >= 1e-4) ((l.off = false), (l.mute = 0), l.s.connect(l.fl));
      else if ((l.mute = (l.mute || 0) + 1) > 14) ((l.off = true), l.s.disconnect());
    } else l.mute = 0;
    if (Math.abs(v - (l.v ?? -1)) > 0.02 * Math.abs(v) + 1e-5) l.g.setTargetAtTime((l.v = v), t, 0.14);
    if (f && Math.abs(f - (l.hz || 0)) > 0.01 * f) l.f.value = l.hz = f;
  }

  listen(cam) {
    if (!this.ctx) return;
    const e = cam.matrixWorld.elements;
    if (!Number.isFinite(e[0] + e[5] + e[10] + e[12] + e[13] + e[14])) return;
    this.lp = [e[12], e[13], e[14]];
    this.right = [e[0], e[1], e[2]];
    this.front = [-e[8], -e[9], -e[10]];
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
    // (what never said that it was over)
    for (const [s, q] of this.on) if (this.ctx.currentTime > q.till + 1) this.over(s);
  }

  /** where a living sound is now */
  place(q, dt) {
    q.t += dt;
    let p = q.at;
    if (q.path) p = q.path(Math.min(1, q.t / q.secs));
    else if (q.follow) p = q.follow;
    if (!p || !Number.isFinite(p.x)) return;
    const still = !q.path && !q.follow;
    if (still && this.beat && q.t > dt) return; // (only your head turns: now and then is enough)
    if ((q.ask -= dt) <= 0 || !q.way) {
      q.ask = 0.15;
      q.way = q.path ? { open: true, cut: 20000 } : round(this.cave, this.lp, this.walls.ways, p.x, p.y, p.z);
    }
    const w = q.way;
    const was = q.v.h;
    const h = w.open || w.stone ? q.v.put(p.x, p.y, p.z, Math.min(w.cut, q.lp)) : q.v.put(w.x, w.y, w.z, Math.min(w.cut, q.lp));
    q.since = (q.since || 0) + dt;
    if (still || h === was) return; // (not its turn yet)
    // what comes at you sounds higher, what leaves you lower
    if (q.d !== undefined && q.since > 0) {
      const v = Math.max(-30, Math.min(30, (h.d - q.d) / q.since));
      q.sp = (q.sp || 0) + (v - (q.sp || 0)) * Math.min(1, q.since * 9);
      const r = q.rate * (1 - (q.sp / 343) * (1 + 1.6 * this.much));
      if (Math.abs(r - (q.r || q.rate)) > 0.004) q.s.playbackRate.setTargetAtTime((q.r = r), this.ctx.currentTime, 0.04);
    }
    q.since = 0;
    q.d = h.d;
  }

  /** what the suit says: notes of [Hz, s], one after the other; 0 Hz: a pause */
  tone(notes, k) {
    const c = this.ctx;
    if (!c) return;
    let t = c.currentTime + 0.01;
    for (const [f, s] of notes) {
      if (f) {
        const o = c.createOscillator();
        const e = c.createGain();
        o.type = 'triangle';
        o.frequency.value = f;
        e.gain.setValueAtTime(0, t);
        e.gain.linearRampToValueAtTime(k, t + 0.008);
        e.gain.setValueAtTime(k, t + Math.max(0.01, s - 0.03));
        e.gain.linearRampToValueAtTime(0, t + s);
        o.connect(e).connect(this.out);
        o.start(t);
        o.stop(t + s + 0.02);
      }
      t += s;
    }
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
    if (!list?.length || !this.ctx || this.live >= this.most[0] + (gain > -6 ? 4 : 0)) return null; // (what is loud finds room)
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
      // (the ear's own shape is for what comes at you or stays with something alive, and for what is long enough to be looked for)
      const shaped = [...this.on.values()].filter((o) => o.v && !o.v.cheap).length;
      const v = new Voice(this, { ref, wet, cheap: shaped >= this.most[1] || (this.few && !path && !follow && s.buffer.duration < 0.5) });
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
    const begin = c.currentTime + Math.max(0, delay) + Math.min(1, dist / 343 || 0);
    this.on.set(s, { s, g, q, v: q?.v, till: begin + (s.buffer.duration / rate) * 1.3 });
    s.onended = () => this.over(s);
    s.start(begin);
    return s;
  }

  over(s) {
    const o = this.on.get(s);
    if (!o) return;
    this.on.delete(s);
    this.moving.delete(o.q);
    s.onended = null;
    setTimeout(() => (o.v?.end(), o.g.disconnect(), s.disconnect()), 400);
  }
}
