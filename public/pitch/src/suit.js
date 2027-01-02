/**
 * PITCH - suit.js: what hides you. The suit keeps the warmth of your body in, as long as its battery lasts. When that runs low some of it gets out; when it is empty, all of it, and
 * what lives down here feels it from far away (mason-mind.js). Numbers only, and the small picture that shows you how you look to it: a warm shape in the cold.
 */
import { Battery } from './battery.js';

export const SUIT = {
  life: 240, // s a full one lasts
  pocket: 2, // spares you can carry
  low: 0.25, // from here on some warmth gets out
  easy: 1000, // s it would last until it has failed for the first time: first you learn about the torch
  floor: 0.34, // ... and it does not get any lower than that before
  out: 3.2, // s until all of your warmth has come through
  hide: 2.2, // s until it is gone again, with a new one in
};
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

export class Suit extends Battery {
  constructor(chance) {
    super(chance, { life: SUIT.life, pocket: SUIT.pocket, last: false });
  }

  fresh() {
    super.fresh(1);
    this.failed = false; // has it gone out once?
    this.heat = 0; // 0: as cold as the stone, 1: all of you is to be felt
  }

  wake() {
    super.wake();
    this.heat = 0;
  }

  /** it goes out, from one moment to the next */
  fail() {
    this.failed = true;
    this.changing = 0;
    this.cell = 0;
    this.events.push('empty');
  }

  /** how much warmth it lets out now, once that has come through */
  get leaks() {
    if (this.changing > 0 || this.cell <= 0) return 1;
    return this.cell < SUIT.low ? 0.45 * (1 - this.cell / SUIT.low) : 0;
  }

  update(dt) {
    if (this.failed || this.changing > 0) super.update(dt, true);
    else if (this.cell > SUIT.floor) this.cell = Math.max(SUIT.floor, this.cell - dt / SUIT.easy);
    const to = this.leaks;
    this.heat = to > this.heat ? Math.min(to, this.heat + dt / SUIT.out) : Math.max(to, this.heat - dt / SUIT.hide);
  }
}

// ---- what it sees

const W = 92;
const H = 116;
/** the colours of a heat camera: cold to warm */
const IRON = [[0, 2, 3, 10], [0.16, 10, 10, 46], [0.32, 62, 12, 110], [0.48, 150, 24, 110], [0.62, 216, 62, 46], [0.76, 246, 132, 20], [0.9, 255, 214, 78], [1, 255, 252, 226]];
const PAL = new Uint8ClampedArray(256 * 3);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  const k = Math.max(1, IRON.findIndex((c) => c[0] >= v));
  const [a, b] = [IRON[k - 1], IRON[k]];
  for (let j = 0; j < 3; j++) PAL[i * 3 + j] = a[j + 1] + ((b[j + 1] - a[j + 1]) * (v - a[0])) / (b[0] - a[0]);
}
const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const soft = (x, y) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = (x - i) * (x - i) * (3 - 2 * (x - i));
  const g = (y - j) * (y - j) * (3 - 2 * (y - j));
  return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g;
};
/** how far a point is from a limb: a line from a to b, thick at both ends */
const limb = (x, y, [ax, ay, ra, bx, by, rb]) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
  const u = x - ax - dx * t;
  const v = y - ay - dy * t;
  return Math.sqrt(u * u + v * v) - (ra + (rb - ra) * t);
};
const SLICE = 10; // rows at a time: a headset has to have its next picture in no time

/** a small canvas: you, as it sees you */
export class HeatView {
  constructor() {
    this.c = document.createElement('canvas');
    this.c.width = W;
    this.c.height = H;
    this.g = this.c.getContext('2d');
    this.im = this.g.createImageData(W, H);
    this.rock = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.rock[y * W + x] = 0.07 + 0.11 * soft(x * 0.05 + 3, y * 0.035) + 0.05 * soft(x * 0.19, y * 0.13 + 9) + 0.03 * soft(x * 0.5, y * 0.5);
    this.walk = 0;
    this.t = 9;
    this.row = H; // (all of it drawn)
  }

  /** heat: 0..1; far: how far away it is (m); v: how fast you walk; low: do you crouch; up: do you hang. True when there is a new picture (a heat camera is slow) */
  draw(dt, { heat, far, v = 0, low = false, up = false }) {
    this.walk += dt * (1.2 + v * 2.1);
    this.t += dt;
    if (this.row < H) return this.rows(this.now);
    if (this.t < 0.11) return false;
    this.t = 0;
    const s = clamp(11 / Math.max(far, 3), 0.55, 1.9) * 0.9; // (the nearer, the larger)
    const q = Math.sin(this.walk) * Math.min(1, 0.15 + v / 3);
    const b = Math.sin(this.walk * 2) * 0.01 * Math.min(1, v);
    const k = low ? 0.62 : 1;
    const arms = up ? -0.44 : 0;
    // head, neck, chest, belly, hips; arms; legs. A man is two high, his middle at 0
    const B = [
      [0, -0.8 * k + b, 0.105, 0, -0.74 * k + b, 0.1], [0, -0.68 * k, 0.06, 0, -0.6 * k, 0.075], [0, -0.5 * k, 0.185, 0, -0.1 * k, 0.15], [0, -0.1 * k, 0.15, 0, 0.06 * k, 0.16],
      [-0.2, -0.5 * k, 0.07, -0.31 - 0.03 * q, -0.2 * k + arms, 0.055], [-0.31 - 0.03 * q, -0.2 * k + arms, 0.055, -0.26 + 0.09 * q, 0.1 * k + arms * 2, 0.045],
      [0.2, -0.5 * k, 0.07, 0.31 - 0.03 * q, -0.2 * k + arms, 0.055], [0.31 - 0.03 * q, -0.2 * k + arms, 0.055, 0.25 + 0.09 * q, 0.1 * k + arms * 2, 0.045],
      [-0.09, 0.08 * k, 0.095, -0.11 - 0.05 * q, 0.46 * k, 0.07], [-0.11 - 0.05 * q, 0.46 * k, 0.07, -0.11 + 0.1 * q, 0.9 * k, 0.05],
      [0.09, 0.08 * k, 0.095, 0.11 - 0.05 * q, 0.46 * k, 0.07], [0.11 - 0.05 * q, 0.46 * k, 0.07, 0.11 + 0.1 * q, 0.9 * k, 0.05],
    ];
    // (a line tears now and then)
    this.now = { B, s, heat, r0: Math.random() * 99, slip: Math.random() < 0.06 ? Math.floor(Math.random() * H) : -9, walk: this.walk };
    this.row = 0;
    return this.rows(this.now);
  }

  /** the next few rows; true when it is done */
  rows({ B, s, heat, r0, slip, walk }) {
    const warm = [1, 0.92, 0.86, 0.8, 0.66, 0.6, 0.66, 0.6, 0.66, 0.5, 0.66, 0.5];
    const d = this.im.data;
    const end = Math.min(H, this.row + SLICE);
    for (let y = this.row; y < end; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const px = (x + (Math.abs(y - slip) < 3 ? 5 : 0) - W / 2) / (H * 0.46) / s + 0.012 * Math.sin(y * 0.3 + walk);
        const py = (y - H * 0.52) / (H * 0.46) / s;
        let w = this.rock[i] + 0.03 * (hash(x + r0, y) - 0.5);
        let near = 9;
        let part = 0;
        for (let j = Math.abs(px) < 0.78 && Math.abs(py) < 1.4 ? 0 : 99; j < B.length; j++) {
          const e = limb(px, py, B[j]);
          if (e < near) ((near = e), (part = warm[j]));
        }
        // the suit still holds some of it: it comes through in patches
        const gap = near < 0.4 ? soft(px * 7 + 20, py * 7 + walk * 0.1) : 0;
        const open = clamp((heat * 1.5 - gap) * 3 + heat);
        if (near < 0.03) {
          const e = clamp(-near / 0.07);
          const body = part * (0.62 + 0.38 * e) * (0.9 + 0.2 * soft(px * 13, py * 13));
          w = Math.max(w * (1 - 0.35 * (1 - open)), body * open * (0.35 + 0.65 * heat)) * clamp((0.03 - near) / 0.04 + 0.5) + w * clamp(0.5 - (0.03 - near) / 0.04);
        } else if (near < 0.4) w += 0.2 * heat * open * (1 - near / 0.4) ** 2; // the air round you
        const v2 = Math.round(clamp(w) * 255) * 3;
        const scan = y % 2 ? 0.9 : 1;
        d[i * 4] = PAL[v2] * scan;
        d[i * 4 + 1] = PAL[v2 + 1] * scan;
        d[i * 4 + 2] = PAL[v2 + 2] * scan;
        d[i * 4 + 3] = 255;
      }
    this.row = end;
    if (end < H) return false;
    this.g.putImageData(this.im, 0, 0);
    return true;
  }
}
