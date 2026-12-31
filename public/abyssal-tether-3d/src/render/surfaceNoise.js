/* THE LANTERN (ABYSSAL TETHER 3D) — render/surfaceNoise.js
 * Procedural noise: the fields, and what the level's stone and iron do with them (Chapter I only; docs/abyssal-tether-3d/plans/
 * SURFACE_NOISE_AND_RELIEF.md).
 *
 *  fields     tileable value-noise fBm (isotropic or stretched) and cellular noise as Float32Array images, deterministic (a seed, never
 *             Math.random), pure (Node-tested). render/reliefMaps.js builds the objects' normal maps from the same fields.
 *  noise pack ONE RGBA8 tile that replaces the old grey macro noise in its own sampler (no new texture unit on the level's programs):
 *               R  the macro mottling: the same function, seed and layout the old canvas held (puddles, moss, tone: unchanged, both chapters)
 *               GB the slope of a rough-hewn stone surface (signed, 0.5 = flat): relief at 10 cm .. 1.5 m, and the wobble of the joints
 *               A  run-off streaks: long, thin, vertical, wandering
 *  NOISE      shared uniforms (one object for every material; the renderer drives them): zero strength = every use is skipped by one
 *             uniform branch, which is how Chapter II stays exactly as it was.
 *  chunks     GLSL the hq level materials splice in (materials.js patchMaterial): hand-laid joints, hewn relief, damp and mineral run-off,
 *             rust bleeding down iron, hairline cracks, dust that drifts instead of lying evenly, mist that moves through the haze.
 */

import * as THREE from 'three';

// -----------------------------------------------------------------------------
// Fields
// -----------------------------------------------------------------------------

export function noiseRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const sstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Tileable value-noise fBm as a size x size image, 0..1. `px`, `py` = lattice cells of the first octave across the tile (px >> py gives
 * streaks along v). Octaves whose lattice outgrows the image are dropped. Texel (x, y) is sampled at (x / size, y / size).
 */
export function fbmField(size, seed, px, py = px, octaves = 5, gain = 0.5) {
  const rng = noiseRng(seed);
  const out = new Float32Array(size * size);
  const x0 = new Int32Array(size);
  const x1 = new Int32Array(size);
  const sx = new Float32Array(size);
  let amp = 1;
  let norm = 0;
  let cx = px;
  let cy = py;
  for (let o = 0; o < octaves; o++) {
    const g = new Float32Array(cx * cy);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    if (o > 0 && (cx > size || cy > size)) break;
    for (let x = 0; x < size; x++) {
      const f = (x / size) * cx;
      const i = Math.floor(f);
      const t = f - i;
      x0[x] = i % cx;
      x1[x] = (i + 1) % cx;
      sx[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < size; y++) {
      const f = (y / size) * cy;
      const i = Math.floor(f);
      const t = f - i;
      const sy = t * t * (3 - 2 * t);
      const r0 = (i % cy) * cx;
      const r1 = ((i + 1) % cy) * cx;
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const a = g[r0 + x0[x]];
        const b = g[r0 + x1[x]];
        const c = g[r1 + x0[x]];
        const d = g[r1 + x1[x]];
        const top = a + (b - a) * sx[x];
        const bot = c + (d - c) * sx[x];
        out[row + x] += (top + (bot - top) * sy) * amp;
      }
    }
    norm += amp;
    amp *= gain;
    cx *= 2;
    cy *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/**
 * Tileable cellular noise: { f1, f2, id } images. f1 / f2 = distance to the nearest / second nearest feature point in cell units
 * (0 at the point, ~0.5 at a border), id = a 0..1 random per cell. `cells` across the tile.
 */
export function cellField(size, seed, cells, jitter = 0.9) {
  const rng = noiseRng(seed);
  const n = cells * cells;
  const ox = new Float32Array(n);
  const oy = new Float32Array(n);
  const rnd = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ox[i] = 0.5 + (rng() - 0.5) * jitter;
    oy[i] = 0.5 + (rng() - 0.5) * jitter;
    rnd[i] = rng();
  }
  const f1 = new Float32Array(size * size);
  const f2 = new Float32Array(size * size);
  const id = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const py = (y / size) * cells;
    const iy = Math.floor(py);
    for (let x = 0; x < size; x++) {
      const px = (x / size) * cells;
      const ix = Math.floor(px);
      let a = 9;
      let b = 9;
      let who = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const cy = (iy + dy + cells) % cells;
        for (let dx = -1; dx <= 1; dx++) {
          const c = cy * cells + ((ix + dx + cells) % cells);
          const ex = ix + dx + ox[c] - px;
          const ey = iy + dy + oy[c] - py;
          const d = ex * ex + ey * ey;
          if (d < a) {
            b = a;
            a = d;
            who = c;
          } else if (d < b) b = d;
        }
      }
      const i = y * size + x;
      f1[i] = Math.sqrt(a);
      f2[i] = Math.sqrt(b);
      id[i] = rnd[who];
    }
  }
  return { f1, f2, id };
}

/**
 * The slope of a tileable height image: du, dv = the change of height across the whole tile per unit u / v (central differences),
 * and `peak` = the slope magnitude exceeded by ~1.5 % of the texels (the encoding range: the few steepest texels clip).
 */
export function slopeField(h, size) {
  const du = new Float32Array(h.length);
  const dv = new Float32Array(h.length);
  const mag = new Float32Array(h.length);
  const k = size * 0.5;
  for (let y = 0; y < size; y++) {
    const ym = ((y + size - 1) % size) * size;
    const yp = ((y + 1) % size) * size;
    const r = y * size;
    for (let x = 0; x < size; x++) {
      const i = r + x;
      du[i] = (h[r + ((x + 1) % size)] - h[r + ((x + size - 1) % size)]) * k;
      dv[i] = (h[yp + x] - h[ym + x]) * k;
      mag[i] = Math.max(Math.abs(du[i]), Math.abs(dv[i]));
    }
  }
  const s = mag.slice().sort();
  return { du, dv, peak: Math.max(1e-6, s[Math.floor(s.length * 0.985)]) };
}

// -----------------------------------------------------------------------------
// The noise pack
// -----------------------------------------------------------------------------

export const NOISE_PACK_SIZE = 256;

/**
 * RGBA8 pixels of the pack (see the header), row 0 = v 0. R repeats the function of the canvas it replaces, including that canvas's
 * upload flip (its row y landed at v = 1 - y / size), so nothing that already reads the macro noise moves.
 */
export function buildNoisePack(size = NOISE_PACK_SIZE, seed = 91) {
  const macro = fbmField(size, seed, 3, 3, 5, 0.55);
  // hewn stone: broad swells, a chisel's shallow facets, a little ridge where two strokes met
  const swell = fbmField(size, seed + 101, 4, 4, 4, 0.52);
  const ridge = fbmField(size, seed + 137, 7, 7, 4, 0.5);
  const facet = cellField(size, seed + 171, 15);
  const hewn = new Float32Array(size * size);
  for (let i = 0; i < hewn.length; i++) {
    const r = 1 - Math.abs(ridge[i] * 2 - 1);
    hewn[i] = swell[i] * 0.95 + r * r * 0.22 + (facet.id[i] - 0.5) * 0.02 + facet.f1[i] * 0.09;
  }
  const sl = slopeField(hewn, size);
  // run-off: thin vertical threads that wander sideways and change width; two octaves of threads over a broad on / off
  const thread = fbmField(size, seed + 211, 26, 1, 3, 0.62);
  const wander = fbmField(size, seed + 233, 3, 3, 3, 0.5);
  const gate = fbmField(size, seed + 251, 9, 2, 3, 0.5);
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const o = i * 4;
      const src = (size - 1 - y) * size + x;
      px[o] = Math.round(clamp01(macro[src] * 1.25 - 0.12) * 255);
      px[o + 1] = Math.round(clamp01(0.5 + (0.5 * sl.du[i]) / sl.peak) * 255);
      px[o + 2] = Math.round(clamp01(0.5 + (0.5 * sl.dv[i]) / sl.peak) * 255);
      const xf = x + (wander[i] - 0.5) * 34 + size;
      const x0 = Math.floor(xf);
      const a = y * size + (x0 % size);
      const b = y * size + ((x0 + 1) % size);
      const k = xf - x0;
      const s = thread[a] + (thread[b] - thread[a]) * k;
      px[o + 3] = Math.round(clamp01(sstep(0.36, 0.78, s) * (0.35 + 0.65 * sstep(0.32, 0.62, gate[a] + (gate[b] - gate[a]) * k))) * 255);
    }
  }
  return px;
}

/** The pack as a repeating, mipmapped texture (the level materials' uMacroMap). */
export function noisePackTexture(size = NOISE_PACK_SIZE) {
  const tex = new THREE.DataTexture(buildNoisePack(size), size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'at3dNoisePack';
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// -----------------------------------------------------------------------------
// Shared uniforms + tiers
// -----------------------------------------------------------------------------

/**
 * uNzK: x strength of everything here (0 = off, every block branch-skipped), y / z distance (m) over which the near work (joint wobble,
 *       hewn relief, hairline cracks) fades out, w how much the mist thins and thickens the haze (0..1).
 * uNzT: xy drift of the mist (m), z how much steeper the surfaces' own normal maps read (1 = as baked), w spare.
 */
export const NOISE = {
  uNzK: { value: new THREE.Vector4(0, 12, 26, 0) },
  uNzT: { value: new THREE.Vector4(0, 0, 1, 0) },
};

/** Per quality tier: strength, near / far (m), mist, normal-map gain. The low tier keeps the stains (they cost least and show most). */
export const NOISE_TIERS = Object.freeze({
  low: Object.freeze({ k: 0.8, near: 3, far: 7, mist: 0, gain: 1 }),
  quest: Object.freeze({ k: 1, near: 9, far: 20, mist: 0.55, gain: 1.2 }),
  high: Object.freeze({ k: 1, near: 14, far: 32, mist: 0.6, gain: 1.25 }),
});
/** The mist's drift, m/s (a slow fall down the shaft with a sideways lean); wraps with the pack's period, so it never jumps. */
export const MIST_DRIFT = Object.freeze([0.16, 0.07]);
/** World size (m) of one repeat of the pack for each use (GLSL below and the drift's wrap read the same numbers). */
export const NOISE_SCALE = Object.freeze({ hewn: 5.7, streakU: 5.1, streakV: 21, region: 34, mist: 27 });

/** `?noise=0` (or `off`) turns the surface noise off: an A/B for the headset. `?relief=0` does the same for the objects' normal maps. */
export function surfaceSwitch(name, search) {
  let q = search;
  if (q == null) {
    try {
      q = (typeof location !== 'undefined' && location.search) || '';
    } catch {
      q = '';
    }
  }
  const m = new RegExp(`[?&]${name}=([a-z0-9.]+)`, 'i').exec(q || '');
  if (!m) return 1;
  if (/^(off|false|no)$/i.test(m[1])) return 0;
  const v = Number(m[1]);
  return Number.isFinite(v) ? Math.min(2, Math.max(0, v)) : 1;
}

/** Per frame: the noise uniforms from the tier, the chapter (Chapter I only) and the clock. */
export function driveNoise(tier, chapter, time, gain = 1, still = false) {
  const T = NOISE_TIERS[tier] || NOISE_TIERS.quest;
  const on = chapter === 2 ? 0 : gain;
  NOISE.uNzK.value.set(T.k * on, T.near, T.far, T.mist * Math.min(on, 1));
  const t = still ? 0 : time || 0;
  const wrap = NOISE_SCALE.mist;
  NOISE.uNzT.value.set((t * MIST_DRIFT[0]) % wrap, (t * MIST_DRIFT[1]) % wrap, 1 + (T.gain - 1) * Math.min(on, 1), 0);
}

// -----------------------------------------------------------------------------
// GLSL (the hq level materials; spliced by materials.js patchMaterial)
// -----------------------------------------------------------------------------

export const NOISE_DECL = 'uniform vec4 uNzK;\nuniform vec4 uNzT;\nuniform vec4 uNzM;\nuniform vec3 uNzRun;\n';

/**
 * Top of the colour pipeline, before the parallax: one fetch at the hewn scale (atN1: r mottling, gb slope) in the surface's own metric
 * uv, then the joints wobble: the uv every texture is read at (atUv0) slides by up to uNzM.x metres, so no course is ruler-straight.
 */
export const NOISE_HEAD = `vec4 atN1 = vec4( 0.5 );
float atNzN = 0.0;
vec2 atUv0 = vAtUv;
if ( uNzK.x > 0.0 ) {
	float atNs = 1.0 / ( uTexScale * ${NOISE_SCALE.hewn.toFixed(2)} );
	atN1 = textureGrad( uMacroMap, vAtUv * atNs + vec2( 0.17, 0.43 ), dFdx( vAtUv ) * atNs, dFdy( vAtUv ) * atNs );
	atNzN = uNzK.x * ( 1.0 - smoothstep( uNzK.y, uNzK.z, length( vViewPosition ) ) );
	atUv0 += ( atN1.gb - 0.5 ) * ( 2.0 * uNzM.x * uTexScale * atNzN );
}
`;

/** In the tangent-space normal: the set's own relief a little steeper, and the hewn slope under it. */
export const NOISE_NORMAL = `	mapN.xy *= uNzT.z;
	mapN.xy -= ( atN1.gb * 2.0 - 1.0 ) * ( uNzM.y * atNzN );
`;

/**
 * Colour, after the wetness and the crevices are known: which stretch of the shaft this is (a broad region), what ran down it, where it
 * cracked. Walls only for the run-off (vAtTop ~ 0); the threads are read in world space, so they cross every block and decor joint and
 * never repeat with the masonry tile. The diagonal ( x + 0.73 z ) keeps both wall directions unstretched without a normal.
 * atNzS: roughness added by dry deposits; atNzM: metalness lost to rust; atNzG: gloss patches (the stone where hands, water and wax
 * polished it: a roughness multiplier, 0.6 .. 1.15), so the lantern's highlight breaks up instead of sliding over one even sheen.
 */
export const NOISE_COLOR = `  float atNzS = 0.0;
  float atNzM = 0.0;
  float atNzG = 1.0;
  if ( uNzK.x > 0.0 ) {
    vec2 atNw = vec2( vAtW.x + 0.73 * vAtW.z, vAtW.y );
    float atNr = texture2D( uMacroMap, atNw * ${(1 / NOISE_SCALE.region).toFixed(5)} + vec2( 0.61, 0.23 ) ).r;
    float atNwall = 1.0 - smoothstep( 0.35, 0.75, abs( vAtTop ) );
    float atNt = texture2D( uMacroMap, vec2( atNw.x * ${(1 / NOISE_SCALE.streakU).toFixed(5)}, atNw.y * ${(1 / NOISE_SCALE.streakV).toFixed(5)} ) ).a;
    // no two stretches of the shaft weathered alike: value and a breath of warm / cool, broad and mid scale
    diffuseColor.rgb *= mix( vec3( 1.0 ), ( 0.66 + 0.68 * atN1.r ) * mix( vec3( 1.1, 1.0, 0.88 ), vec3( 0.88, 0.99, 1.07 ), smoothstep( 0.3, 0.7, atNr ) ), uNzK.x * uNzM.z );
    // damp run-off: dark, wet threads where the region seeps
    float atRun = atNwall * uNzK.x * uNzM.z;
    float atDamp = atRun * smoothstep( 0.3, 0.8, atNt ) * smoothstep( 0.44, 0.62, atNr );
    diffuseColor.rgb *= 1.0 - 0.62 * atDamp;
    atWet = max( atWet, 0.7 * atDamp );
    // what the water left behind: pale mineral on stone, rust on iron (uNzRun = the deposit's colour, uNzM.w its strength)
    float atDep = atNwall * uNzK.x * uNzM.w * smoothstep( 0.42, 0.9, atNt ) * smoothstep( 0.52, 0.36, atNr );
    atDep = max( atDep, uNzK.x * uNzM.w * mix( 0.12, 0.8, atNwall ) * smoothstep( 0.6, 0.76, atN1.r + 0.35 * ( atNt - 0.4 ) ) );
    diffuseColor.rgb = mix( diffuseColor.rgb, uNzRun * ( 0.55 + 0.9 * atN1.r ), clamp( atDep, 0.0, 0.85 ) );
    atNzG = mix( 1.0, mix( 0.6, 1.15, smoothstep( 0.32, 0.62, atN1.r + 0.18 * ( atNt - 0.4 ) ) ), uNzK.x * uNzM.z );
    atNzS = atDep;
    atNzM = atDep;
    // hairline cracks: an iso-line of the mottling, only here and there, never on wet iron
    float atHair = ( 1.0 - smoothstep( 0.0, 0.012 + 0.6 * fwidth( atN1.r ), abs( atN1.r - 0.47 ) ) ) * smoothstep( 0.55, 0.75, atNt + 0.4 * atNr ) * atNzN * uNzM.z;
    diffuseColor.rgb *= 1.0 - 0.6 * atHair;
  }
`;

/** The dust on upward faces lies in the joints and hollows, thins where feet and water have been, and is gone where it is wet (replaces the even mix). */
export const NOISE_ASH = '  diffuseColor.rgb = mix( diffuseColor.rgb, uAshColor, smoothstep( 0.55, 0.95, vAtTop ) * uAsh * ( uNzK.x > 0.0 ? ( 0.6 + 0.5 * smoothstep( 0.3, 0.7, atN1.r ) ) * mix( 1.5, 0.5, smoothstep( 0.25, 0.65, atHN ) ) * ( 1.0 - 0.85 * clamp( uWet * 1.6, 0.0, 1.0 ) ) : 1.0 ) );\n';

/**
 * The haze is not a flat gradient: banks of mist, read half-way along the view ray (so they float in front of the wall, not on it), drift
 * down the shaft and thin or thicken the fog between here and there. Nothing changes at the two ends (clear at your feet, closed at the
 * far limit), so the distance culling stays hidden.
 */
export const NOISE_FOG = `#ifdef USE_FOG
  float atFg = atFogFactor( vFogDepth );
  if ( uNzK.w > 0.0 ) {
    vec3 atMp = mix( cameraPosition, vAtW, 0.55 );
    float atMs = texture2D( uMacroMap, ( vec2( atMp.x + 0.73 * atMp.z, atMp.y * 1.6 ) + uNzT.xy ) * ${(1 / NOISE_SCALE.mist).toFixed(5)} ).r;
    atFg = clamp( atFg + uNzK.w * ( atMs - 0.48 ) * 3.2 * atFg * ( 1.0 - atFg ), 0.0, 1.0 );
  }
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, atFg );
#endif`;
