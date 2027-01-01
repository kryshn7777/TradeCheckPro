/**
 * PITCH - sound.js: what you hear. Recorded sounds (the pack and the Mason's voice of The Lantern), each placed where it happens, muffled behind rock,
 * and answered by the room: every chamber has an echo of its own size.
 */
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
    this.far = [];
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
    lim.threshold.value = -10;
    lim.ratio.value = 8;
    this.out.connect(lim).connect(c.destination);
    this.wet = [0, 1].map(() => {
      const v = c.createConvolver();
      const g = c.createGain();
      g.gain.value = 0;
      v.connect(g).connect(this.out);
      return { v, g };
    });
    this.wetIn = c.createGain();
    for (const w of this.wet) this.wetIn.connect(w.v);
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
        (this.buf[k] ||= []).push(await this.ctx.decodeAudioData(await (await fetch(`${BASE}${v}.mp3`)).arrayBuffer()));
      }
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

  /** the echo of a room, made once: early slaps from its walls, then a tail that darkens */
  ir(id) {
    if (this.irs[id]) return this.irs[id];
    const [T, lp] = ROOM[id];
    return (this.irs[id] = this.noise(T * 1.15, (d, sr) => {
      let y = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        const k = Math.exp((-2 * Math.PI * (lp * Math.exp(-t * 1.6) + 300)) / sr);
        y = y * k + (Math.random() * 2 - 1) * (1 - k);
        d[i] = y * Math.exp((-6.9 * t) / T) * Math.min(1, t * 60) * 5;
      }
      for (let e = 0; e < 7; e++) {
        const at = (0.006 + 0.011 * T * (e + Math.random())) * sr;
        for (let i = 0; i < 90; i++) d[(at + i) | 0] += (Math.random() - 0.5) * 0.9 * (1 - i / 90) * 0.8 ** e;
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
    const loop = (name, buf, type, f, q, rate = 1) => {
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
      s.connect(fl).connect(g).connect(this.out);
      s.start();
      this.loops[name] = { g: g.gain, f: fl.frequency, s };
      return g;
    };
    loop('air', brown, 'lowpass', 260, 0.4);
    loop('wind', white, 'bandpass', 420, 1.6);
    loop('rush', white, 'bandpass', 900, 0.5); // past your ears
    loop('fall', white, 'bandpass', 1500, 0.35, 0.8).connect(this.wetIn); // the waterfall
    loop('low', brown, 'lowpass', 70, 2.5, 0.5); // it is near
  }

  set(name, v, f) {
    const l = this.loops[name];
    if (!l) return;
    const t = this.ctx.currentTime;
    l.g.setTargetAtTime(v, t, 0.18);
    if (f) l.f.setTargetAtTime(f, t, 0.18);
  }

  listen(cam) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const e = cam.matrixWorld.elements;
    this.lp = [e[12], e[13], e[14]];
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

  /** a sound from the pack: at a place { x, y, z } or, without one, at yourself */
  play(slot, { at, gain = 0, rate = 1, wet = 1, ref = 2.2, lp = 0, delay = 0 } = {}) {
    const list = this.buf[slot];
    if (!list || !this.ctx || this.live > 34) return null;
    const c = this.ctx;
    const k = this.n++;
    const s = c.createBufferSource();
    s.buffer = list[k % list.length];
    s.playbackRate.value = rate * [1, 0.965, 1.03, 0.985, 1.045, 0.95, 1.015][k % 7];
    const g = c.createGain();
    g.gain.value = db(gain);
    let node = s.connect(g);
    let dist = 0;
    let through = false;
    if (at && this.lp) {
      dist = Math.hypot(at.x - this.lp[0], at.y - this.lp[1], at.z - this.lp[2]);
      through = dist > 1.5 && this.cave.blocked(...this.lp, at.x, at.y, at.z);
    }
    const cut = Math.min(lp || 20000, through ? 900 : 20000, 20000 * Math.exp(-dist / 42));
    if (cut < 15000) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cut;
      node = node.connect(f);
    }
    const w = c.createGain();
    w.gain.value = wet * (at ? Math.min(1.6, 0.5 + dist * 0.05) : 0.45);
    if (at) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = ref;
      p.rolloffFactor = through ? 1.25 : 1;
      p.positionX ? ((p.positionX.value = at.x), (p.positionY.value = at.y), (p.positionZ.value = at.z)) : p.setPosition(at.x, at.y, at.z);
      const e = c.createGain();
      e.gain.value = ref / (ref + Math.max(0, dist - ref) * 0.55);
      node.connect(e).connect(w).connect(this.wetIn);
      node.connect(p).connect(this.out);
    } else {
      node.connect(this.out);
      node.connect(w).connect(this.wetIn);
    }
    this.live++;
    s.onended = () => this.live--;
    s.start(c.currentTime + delay + dist / 343);
    return s;
  }
}
