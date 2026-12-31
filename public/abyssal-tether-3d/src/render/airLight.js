/* THE LANTERN — render/airLight.js
 * ATMOSPHERIC LIGHT: the haze has the light of the place it hangs in, not one colour per section. Looking toward a lit hall the far end glows
 * warm, toward a light shaft it is pale and cold, and down the pit it goes black (docs/abyssal-tether-3d/plans/GLOBAL_ILLUMINATION.md).
 *
 * How: a small baked volume says how brightly the AIR is lit every 3.2 m (assets/lighting/air_ch<N>.bin, bake/bake_air.mjs). A few times a second
 * the CPU looks through it from the eye in 32 directions and folds the answer into nine colours (spherical harmonics, order 2). Every fogged
 * material and the sky read those nine colours in atFogColor() (materials.js): no texture, no extra pass, no draw call, the same on Quest. They MULTIPLY
 * the section's fog colour (1 = as bright as this section usually is), so the moods of the sections, the darkness and the threat stay in charge.
 * The same nine colours tint the ambient light of everything that moves, so hands and creatures sit in the light of the place too.
 *
 * AIR_SH is ONE Float32Array shared by every material (three.js copies typed arrays by reference when it clones uniforms); all zeros = off, and
 * the fog is exactly the old one. The functions without THREE in their names run in Node (tests/render/test-air-light.mjs).
 */
import { readAirHead, sampleAir, airFile } from './airFormat.js';
import { undelta } from './giFormat.js';

export const AIR_SH = new Float32Array(27);

export const AIR_TUNE = {
  place: 0.5, // how strongly "this place is twice as bright as the section usually is" shows (1 = fully, 0 = not at all)
  placeLo: 0.62, // the haze of the darkest / brightest place, x the section's fog. The upper end is low on purpose: a bright even haze reads as a
  placeHi: 1.25, // coloured sheet stuck to the eye, not as light
  power: 0.85, // how strongly the brighter and darker DIRECTIONS part from each other: this is where the light lives
  lo: 0.12,
  hi: 2.6,
  tint: 0.4, // how much of the light's own colour the haze takes
  reach: 0.42, // how deep the eye looks into the haze, x the fog's far distance
  ambient: 0.75, // how much of it reaches the ambient light of moving things
  settle: 1.6, // 1/s: how fast the haze follows the eye
};

const N_DIRS = 32;
const PER_FRAME = 8;
const STEPS = 11;
/** Even directions over the sphere (a Fibonacci spiral). */
export const AIR_DIRS = (() => {
  const a = new Float32Array(N_DIRS * 3);
  for (let i = 0; i < N_DIRS; i++) {
    const y = 1 - (2 * (i + 0.5)) / N_DIRS;
    const r = Math.sqrt(1 - y * y);
    const p = i * 2.399963229728653;
    a[i * 3] = Math.cos(p) * r;
    a[i * 3 + 1] = y;
    a[i * 3 + 2] = Math.sin(p) * r;
  }
  return a;
})();
// the constants of the nine functions, squared (projection x evaluation), and a window that keeps the highest order from ringing
const K0 = 0.282095 ** 2;
const K1 = 0.488603 ** 2 * 0.88;
const K2 = 1.092548 ** 2 * 0.6;
const K20 = 0.315392 ** 2 * 0.6;
const K22 = 0.546274 ** 2 * 0.6;

/** Folds one colour per AIR_DIRS direction into 9 x rgb, so that airAt() gives a smooth version of them back. */
export function foldAir(rgb, out) {
  out.fill(0);
  const w = (4 * Math.PI) / N_DIRS;
  for (let i = 0; i < N_DIRS; i++) {
    const x = AIR_DIRS[i * 3];
    const y = AIR_DIRS[i * 3 + 1];
    const z = AIR_DIRS[i * 3 + 2];
    for (let c = 0; c < 3; c++) {
      const v = rgb[i * 3 + c] * w;
      out[c] += v * K0;
      out[3 + c] += v * K1 * y;
      out[6 + c] += v * K1 * z;
      out[9 + c] += v * K1 * x;
      out[12 + c] += v * K2 * x * y;
      out[15 + c] += v * K2 * y * z;
      out[18 + c] += v * K20 * (3 * z * z - 1);
      out[21 + c] += v * K2 * x * z;
      out[24 + c] += v * K22 * (x * x - y * y);
    }
  }
  return out;
}

/** The haze's multiplier in world direction (x, y, z): the JS twin of the shader. */
export function airAt(sh, x, y, z, out) {
  for (let c = 0; c < 3; c++) {
    const v =
      sh[c] + sh[3 + c] * y + sh[6 + c] * z + sh[9 + c] * x + sh[12 + c] * x * y + sh[15 + c] * y * z + sh[18 + c] * (3 * z * z - 1) + sh[21 + c] * x * z + sh[24 + c] * (x * x - y * y);
    out[c] = Math.max(v, 0.08);
  }
  return out;
}

/** GLSL: vec3 atAir( vec3 worldDir ), 1.0 while nothing is loaded. */
export const AIR_GLSL = `	uniform vec3 atAirSH[ 9 ];
	vec3 atAir( vec3 d ) {
		if ( atAirSH[ 0 ].x <= 0.0 ) return vec3( 1.0 );
		return max( atAirSH[ 0 ] + atAirSH[ 1 ] * d.y + atAirSH[ 2 ] * d.z + atAirSH[ 3 ] * d.x + atAirSH[ 4 ] * ( d.x * d.y ) + atAirSH[ 5 ] * ( d.y * d.z )
			+ atAirSH[ 6 ] * ( 3.0 * d.z * d.z - 1.0 ) + atAirSH[ 7 ] * ( d.x * d.z ) + atAirSH[ 8 ] * ( d.x * d.x - d.y * d.y ), vec3( 0.08 ) );
	}
`;

/** Gives every built-in material and everything built from UniformsLib.fog the shared nine colours. Once, before the first material is compiled. */
export function installAirUniforms(THREE) {
  if (!THREE.UniformsLib.fog.atAirSH) THREE.UniformsLib.fog.atAirSH = { value: AIR_SH };
  for (const k of Object.keys(THREE.ShaderLib)) {
    const u = THREE.ShaderLib[k].uniforms;
    if (u && u.fogColor && !u.atAirSH) u.atAirSH = { value: AIR_SH };
  }
}

const _s = [0, 0, 0, 0];

/**
 * How bright the air is along a ray, as the eye sees it: near air counts more, stone ends it. `dim(y)` 0..1 is what is left of the light at a height
 * (Chapter II: the Evening puts the lamps out from the top down). out = rgb.
 */
export function lookThrough(vol, px, py, pz, dx, dy, dz, reach, dim, out) {
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  let t = 1.2;
  let step = 1.6;
  const end = reach * 2.6;
  for (let i = 0; i < STEPS && t < end; i++) {
    const y = py + dy * t;
    sampleAir(vol, px + dx * t, y, pz + dz * t, _s);
    if (_s[3] < 0.2) {
      if (i > 0) break; // stone: what is behind it does not light this haze
    } else {
      const k = Math.exp(-t / reach) * step * _s[3];
      const d = dim ? dim(y) : 1;
      r += _s[0] * k * d;
      g += _s[1] * k * d;
      b += _s[2] * k * d;
      w += k;
    }
    t += step;
    step *= 1.42;
  }
  const q = w > 1e-5 ? 1 / w : 0;
  out[0] = r * q;
  out[1] = g * q;
  out[2] = b * q;
  return out;
}

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Light of the air in every AIR_DIRS direction -> the multipliers of the section's fog colour, in place (`out`, same layout). `ref` is how bright this
 * section's air usually is. The place as a whole moves the haze a little, the directions move it a lot.
 */
export function airTone(rgb, ref, out, T = AIR_TUNE) {
  let mean = 0;
  for (let i = 0; i < N_DIRS; i++) mean += lum(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  mean = Math.max(1e-6, mean / N_DIRS);
  const place = Math.min(T.placeHi, Math.max(T.placeLo, Math.pow(mean / Math.max(ref, 1e-4), T.place)));
  let sum = 0;
  for (let i = 0; i < N_DIRS; i++) {
    const l = lum(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
    const f = Math.min(T.hi, Math.max(T.lo, Math.pow(Math.max(l, 1e-6) / mean, T.power)));
    sum += f;
    for (let c = 0; c < 3; c++) {
      const hue = l > 1e-6 ? Math.min(2.2, rgb[i * 3 + c] / l) : 1;
      out[i * 3 + c] = f * (1 + (hue - 1) * T.tint);
    }
  }
  const k = (place * N_DIRS) / sum; // the directions share out the place's light, they do not add to it
  for (let i = 0; i < N_DIRS * 3; i++) out[i] *= k;
  return out;
}

export class AirLight {
  constructor() {
    this.vols = new Map(); // chapter -> volume, or a promise of one
    this.vol = null;
    this.chapter = 0;
    this.on = true; // ?air=off (tests, photos)
    this.snuffY = 1e9; // lamps above this height are out
    this.snuffFade = 14;
    this.lampK = 1; // the lamps' share now (the last lamp gone: 0.1)
    this.stats = { state: 'none', bytes: 0 };
    this._light = new Float32Array(N_DIRS * 3); // what the eye sees of the lit air, per direction
    this._rgb = new Float32Array(N_DIRS * 3).fill(1); // the haze's multiplier, per direction
    this._want = new Float32Array(27);
    this._i = 0;
    this._fresh = true;
    this._o = [0, 0, 0];
    this._m = [1, 1, 1];
    this._dim = (y) => this.lampK * (0.1 + 0.9 * Math.min(1, Math.max(0, (this.snuffY - y) / this.snuffFade)));
  }

  /** The level changed: its chapter's volume (loaded once each); `hash` is levelGiHash(level): a stale bake stays off. */
  setLevel(level, hash, base) {
    const ch = level && level.data && level.data.c2 ? 2 : 1;
    this.chapter = level ? ch : 0;
    this.vol = null;
    this._fresh = true;
    this.snuffY = 1e9;
    this.lampK = 1;
    AIR_SH.fill(0);
    if (!level) return Promise.resolve(false);
    const use = (v) => {
      if (this.chapter !== ch) return false;
      if (!v || v.head.hash !== hash) {
        this.stats.state = v ? 'stale' : this.stats.state;
        if (v && typeof console !== 'undefined') console.warn('[AT3D] the air light is stale for this level (re-run tools/abyssal-tether-3d/bake/bake_air.mjs)');
        return false;
      }
      this.vol = v;
      this.stats.state = 'ok';
      return true;
    };
    if (!this.vols.has(ch)) this.vols.set(ch, this._load(base + airFile(ch)));
    return this.vols.get(ch).then(use);
  }

  async _load(url) {
    try {
      if (typeof fetch !== 'function' || typeof DecompressionStream !== 'function') throw new Error('unsupported');
      const res = await fetch(url);
      if (!res || !res.ok) throw new Error('missing');
      const buf = new Uint8Array(await res.arrayBuffer());
      const head = readAirHead(buf);
      if (!head) throw new Error('bad header');
      const raw = new Uint8Array(await new Response(new Blob([buf.subarray(head.bodyAt)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      if (raw.length !== head.rawLength) throw new Error('bad length');
      this.stats.bytes += buf.length;
      return { head, data: undelta(raw) };
    } catch (err) {
      this.stats.state = String((err && err.message) || err);
      return null; // the old fog: nothing else depends on it
    }
  }

  /**
   * Per frame. `blend` = the section blend (ia, ib, w); `far` = the fog's far distance; `flick` 0..1 = the lamps' flicker; `flat` 0..1 pulls the haze back to
   * one even colour (the night vision goggles).
   */
  update(dt, eye, blend, far, flick, flat) {
    const vol = this.vol;
    if (!vol || !this.on) {
      if (AIR_SH[0] !== 0) AIR_SH.fill(0);
      this._fresh = true;
      return;
    }
    const refs = vol.head.ref;
    const a = refs[Math.min(refs.length - 1, Math.max(0, blend.ia))];
    const b = refs[Math.min(refs.length - 1, Math.max(0, blend.ib))];
    const ref = a + (b - a) * blend.w;
    const n = this._fresh ? N_DIRS : PER_FRAME;
    const reach = Math.max(6, far * AIR_TUNE.reach);
    const o = this._o;
    for (let k = 0; k < n; k++) {
      const i = this._i;
      this._i = (i + 1) % N_DIRS;
      lookThrough(vol, eye.x, eye.y, eye.z, AIR_DIRS[i * 3], AIR_DIRS[i * 3 + 1], AIR_DIRS[i * 3 + 2], reach, this._dim, o);
      for (let c = 0; c < 3; c++) this._light[i * 3 + c] = o[c];
    }
    airTone(this._light, ref, this._rgb);
    const e = 0.93 + 0.07 * flick;
    for (let i = 0; i < N_DIRS * 3; i++) this._rgb[i] = this._rgb[i] * e * (1 - flat) + flat;
    foldAir(this._rgb, this._want);
    const q = this._fresh ? 1 : 1 - Math.exp(-AIR_TUNE.settle * dt);
    for (let i = 0; i < 27; i++) AIR_SH[i] += (this._want[i] - AIR_SH[i]) * q;
    this._fresh = false;
  }

  /** 0..1: how many of the lamps still burn around this height (Chapter II's Evening): the baked lamp light goes out with them. */
  lampsLeftAt(y) {
    return this.chapter === 2 ? this._dim(y || 0) : 1;
  }

  /** Tints a hemisphere light (the ambient of everything without a baked light of its own) with the air's light from above and below. */
  tint(hemi, amount = AIR_TUNE.ambient) {
    if (AIR_SH[0] <= 0) return;
    const m = this._m;
    airAt(AIR_SH, 0, 0.7, 0, m);
    hemi.color.setRGB(hemi.color.r * soft(m[0], amount), hemi.color.g * soft(m[1], amount), hemi.color.b * soft(m[2], amount));
    airAt(AIR_SH, 0, -0.7, 0, m);
    hemi.groundColor.setRGB(hemi.groundColor.r * soft(m[0], amount), hemi.groundColor.g * soft(m[1], amount), hemi.groundColor.b * soft(m[2], amount));
  }
}

/** Ambient never falls below 60 % or above 170 % of the section's: moving things must stay readable. */
const soft = (v, k) => Math.min(1.7, Math.max(0.6, 1 + (v - 1) * k));
