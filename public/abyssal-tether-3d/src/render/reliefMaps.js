/* THE LANTERN (ABYSSAL TETHER 3D) — render/reliefMaps.js
 * Normal maps for the objects that had none (docs/abyssal-tether-3d/plans/SURFACE_NOISE_AND_RELIEF.md).
 *
 * Every hand-made prop of the game (pickups, dropped items, the weapon in the hand, the knocker, fuel cans, anchor mounts, spikes, gratings,
 * climb studs, rubble, skeletons, the facility and its drones, the launchers and gloves) is vertex-coloured geometry: right shape, plastic
 * skin. This gives them a real tangent-space relief without a single download and without uv maps:
 *
 *  the array   ONE sampler2DArray (one texture unit), 12 tileable 256² layers painted at boot from the noise fields of surfaceNoise.js:
 *              cast iron, scratched steel, hammered brass, wood, bone, woven cloth, leather, broken stone, chipped enamel, rope, chitin,
 *              glazed ceramic. Two images per material, in the same array:
 *                relief     RG the slope of the surface (signed), B its height, A the wear mask (rust, tarnish, chips, stains)
 *                roughness  R cavity occlusion, G ROUGHNESS, B metalness: oily smears on steel, thumb-polished brass, dry rust, waxed
 *                           leather ridges, glossy enamel with matt chips, dusty glaze; what the lantern's highlight actually shows
 *  projection  triplanar in OBJECT space (metres, the instance's own scale folded in; the bind pose of a skinned mesh), so it needs no uv
 *              and never swims. The slope is applied through the screen derivatives of the object-space position (Mikkelsen 2010, with an
 *              analytic gradient instead of a differenced height: no 2x2 blocks), so no tangents and no extra matrices either.
 *  response    each layer is a material, not only a bump: cavities darken, the wear mask tints, the roughness map breaks the highlight
 *              up, and the per-vertex mode takes roughness / metalness from the map outright, so brass, linen and iron on ONE merged mesh
 *              stop sharing one plastic value (the uniform modes modulate the material's own).
 *  modes       { layer }                one layer for the whole material (uniforms: the program is shared by every such material)
 *              { layer, metalLayer }    a glTF atlas that mixes leather and steel: the metalness map picks the layer per fragment
 *              { attr: true }           a per-vertex layer (attribute aRel, float, < 0 = none) for merged multi-material props
 *  cost        2 fetches per projection plane a fragment really faces (1 or 2 of the 3) within RELIEF.uRelK.z metres, nothing beyond (one branch). Off (strength 0) in Chapter II.
 */

import * as THREE from 'three';
import { cellField, fbmField, noiseRng, slopeField, sstep } from './surfaceNoise.js';

export const RELIEF_SIZE = 256;

/** Layer ids. */
export const REL = Object.freeze({
  IRON: 0,
  STEEL: 1,
  BRASS: 2,
  WOOD: 3,
  BONE: 4,
  CLOTH: 5,
  LEATHER: 6,
  STONE: 7,
  PAINT: 8,
  ROPE: 9,
  CHITIN: 10,
  CERAMIC: 11,
});
export const REL_NAMES = Object.freeze(Object.keys(REL));

/**
 * What each layer does on a surface. tile: metres per repeat; slope: tan of the steepest encoded facet; cav: how much cavities darken and
 * ridges lighten; tint / wear: the mask's colour (linear) and strength; rough / metal: the clean material's own values, kRM how strongly
 * the per-vertex mode imposes the map (0..1). The roughness map is painted around `rough`: swing = extra gloss on the ridges (rubbed) and
 * dullness in the pits, smear = [cells u, cells v, amplitude] of the films on it (oil, wax, dust), worn = the roughness of the wear mask.
 */
export const REL_TABLE = Object.freeze([
  { tile: 0.34, slope: 0.95, cav: 0.55, swing: 0.25, smear: [4, 5, 0.22], worn: 0.95, tint: [0.12, 0.04, 0.014], wear: 0.8, rough: 0.62, metal: 0.65, kRM: 0.85 }, // IRON
  { tile: 0.2, slope: 0.5, cav: 0.3, swing: 0.3, smear: [3, 11, 0.34], worn: 0.9, tint: [0.11, 0.045, 0.018], wear: 0.55, rough: 0.4, metal: 0.8, kRM: 0.85 }, // STEEL
  { tile: 0.2, slope: 0.45, cav: 0.35, swing: 0.25, smear: [5, 4, 0.36], worn: 0.78, tint: [0.045, 0.085, 0.07], wear: 0.6, rough: 0.42, metal: 0.8, kRM: 0.85 }, // BRASS
  { tile: 0.3, slope: 0.85, cav: 0.6, swing: 0.2, smear: [9, 2, 0.2], worn: 0.95, tint: [0.03, 0.02, 0.013], wear: 0.6, rough: 0.72, metal: 0, kRM: 0.9 }, // WOOD
  { tile: 0.17, slope: 0.7, cav: 0.55, swing: 0.2, smear: [4, 4, 0.24], worn: 0.85, tint: [0.085, 0.05, 0.024], wear: 0.65, rough: 0.68, metal: 0, kRM: 0.9 }, // BONE
  { tile: 0.085, slope: 1.0, cav: 0.5, swing: 0.05, smear: [3, 3, 0.06], worn: 0.98, tint: [0.06, 0.045, 0.03], wear: 0.45, rough: 0.96, metal: 0, kRM: 1 }, // CLOTH
  { tile: 0.13, slope: 0.75, cav: 0.55, swing: 0.3, smear: [4, 4, 0.34], worn: 0.85, tint: [0.02, 0.013, 0.009], wear: 0.5, rough: 0.6, metal: 0, kRM: 0.9 }, // LEATHER
  { tile: 0.55, slope: 1.05, cav: 0.55, swing: 0.1, smear: [4, 4, 0.16], worn: 0.7, tint: [0.045, 0.042, 0.037], wear: 0.5, rough: 0.92, metal: 0, kRM: 0.9 }, // STONE
  { tile: 0.26, slope: 0.7, cav: 0.25, swing: 0.15, smear: [4, 7, 0.32], worn: 0.94, tint: [0.055, 0.032, 0.022], wear: 0.9, rough: 0.46, metal: 0.05, kRM: 0.85 }, // PAINT
  { tile: 0.07, slope: 1.1, cav: 0.6, swing: 0.05, smear: [3, 3, 0.06], worn: 0.98, tint: [0.05, 0.035, 0.02], wear: 0.4, rough: 0.94, metal: 0, kRM: 1 }, // ROPE
  { tile: 0.12, slope: 0.8, cav: 0.5, swing: 0.3, smear: [5, 5, 0.28], worn: 0.7, tint: [0.02, 0.008, 0.006], wear: 0.5, rough: 0.38, metal: 0, kRM: 0.8 }, // CHITIN
  { tile: 0.24, slope: 0.22, cav: 0.12, swing: 0.3, smear: [4, 6, 0.3], worn: 0.8, tint: [0.06, 0.055, 0.045], wear: 0.3, rough: 0.26, metal: 0, kRM: 0.8 }, // CERAMIC
]);

// -----------------------------------------------------------------------------
// The layers: height 0..1 and wear mask 0..1, tileable, deterministic
// -----------------------------------------------------------------------------

/** Straight scratches as a height image (negative grooves with a burr), wrapped; `n` lines of length lo..hi (tile units). */
function scratches(size, seed, n, lo, hi, spread = Math.PI) {
  const h = new Float32Array(size * size);
  const rng = noiseRng(seed);
  const base = rng() * Math.PI;
  for (let k = 0; k < n; k++) {
    const a = base + (rng() - 0.5) * spread;
    const len = (lo + (hi - lo) * rng()) * size;
    const depth = 0.25 + 0.75 * rng() * rng();
    let x = rng() * size;
    let y = rng() * size;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    for (let s = 0; s < len; s++) {
      const w = Math.sin((s / len) * Math.PI) * depth; // a stroke bites in and lifts out
      const xi = ((Math.floor(x) % size) + size) % size;
      const yi = ((Math.floor(y) % size) + size) % size;
      const i = yi * size + xi;
      if (-w < h[i]) h[i] = -w;
      const j = ((yi + (Math.abs(dx) > Math.abs(dy) ? 1 : 0)) % size) * size + ((xi + (Math.abs(dx) > Math.abs(dy) ? 0 : 1)) % size);
      if (h[j] >= 0) h[j] = Math.max(h[j], w * 0.35);
      x += dx;
      y += dy;
    }
  }
  return h;
}

const PAINTERS = [
  // IRON: sand-cast grain, corrosion pits, scaly rust blooms standing proud
  (n) => {
    const big = fbmField(n, 0x101, 5, 5, 5, 0.55);
    const grain = fbmField(n, 0x102, 44, 44, 2, 0.6);
    const rust = fbmField(n, 0x103, 5, 5, 5, 0.6);
    const scale = fbmField(n, 0x104, 28, 28, 3, 0.6);
    const pit = cellField(n, 0x105, 24);
    return (i) => {
      const r = sstep(0.48, 0.66, rust[i]);
      const p = pit.id[i] > 0.62 ? (1 - sstep(0.05, 0.12 + 0.34 * (pit.id[i] - 0.4), pit.f1[i] + (grain[i] - 0.5) * 0.3)) * sstep(0.4, 0.56, big[i]) : 0;
      return [0.5 + (big[i] - 0.5) * 0.62 + (grain[i] - 0.5) * 0.2 - p * 0.2 + r * (0.08 + (scale[i] - 0.5) * 0.42), Math.min(1, r * (0.55 + 0.6 * scale[i]) + p * 0.5)];
    };
  },
  // STEEL: rolled plate, scratched by handling, specks of rust
  (n) => {
    const dent = fbmField(n, 0x201, 4, 4, 3, 0.45);
    const roll = fbmField(n, 0x202, 96, 5, 2, 0.5);
    const rust = fbmField(n, 0x203, 9, 9, 4, 0.62);
    const sc = scratches(n, 0x204, 90, 0.08, 0.5);
    const fine = scratches(n, 0x205, 260, 0.03, 0.16);
    return (i) => {
      const r = sstep(0.6, 0.74, rust[i]);
      return [0.5 + (dent[i] - 0.5) * 0.55 + (roll[i] - 0.5) * 0.05 + sc[i] * 0.16 + fine[i] * 0.07 + r * (rust[i] - 0.6) * 0.5, r];
    };
  },
  // BRASS: planished with a round hammer, tarnish in the hollows
  (n) => {
    const dim = cellField(n, 0x301, 11, 0.8);
    const tar = fbmField(n, 0x302, 5, 5, 5, 0.58);
    const sc = scratches(n, 0x303, 70, 0.05, 0.3);
    const grain = fbmField(n, 0x304, 60, 60, 2);
    return (i) => {
      const bowl = sstep(0.05, 0.75, dim.f1[i]) * (0.5 + 0.5 * dim.id[i]); // soft hollows of uneven depth, no hard ridge between them
      return [0.4 + bowl * 0.2 + (tar[i] - 0.5) * 0.2 + sc[i] * 0.09 + (grain[i] - 0.5) * 0.05, sstep(0.44, 0.7, tar[i])];
    };
  },
  // WOOD: grain along v, raised where the soft wood wore away, splits, a few knots
  (n) => {
    const ring = fbmField(n, 0x401, 7, 1, 4, 0.5);
    const fib = fbmField(n, 0x402, 88, 3, 2, 0.6);
    const split = fbmField(n, 0x403, 18, 1, 3, 0.55);
    const rot = fbmField(n, 0x404, 4, 3, 5, 0.58);
    return (i) => {
      const g = 0.5 + 0.5 * Math.sin(ring[i] * 58);
      const s = 1 - sstep(0.0, 0.035, Math.abs(split[i] - 0.5));
      return [0.5 + (g - 0.5) * 0.3 + (fib[i] - 0.5) * 0.34 - s * 0.4, Math.min(1, sstep(0.52, 0.72, rot[i]) * 0.85 + s * 0.7)];
    };
  },
  // BONE: long striations, open pores, foxed brown in the low parts
  (n) => {
    const stri = fbmField(n, 0x501, 46, 6, 3, 0.55);
    const swell = fbmField(n, 0x502, 5, 5, 4, 0.5);
    const pore = cellField(n, 0x503, 34);
    const fox = fbmField(n, 0x504, 6, 4, 5, 0.6);
    const crack = fbmField(n, 0x505, 9, 3, 4, 0.55);
    return (i) => {
      const p = pore.id[i] > 0.5 ? 1 - sstep(0.06, 0.24, pore.f1[i]) : 0;
      const c = (1 - sstep(0, 0.018, Math.abs(crack[i] - 0.5))) * sstep(0.48, 0.6, swell[i]);
      return [0.5 + (stri[i] - 0.5) * 0.36 + (swell[i] - 0.5) * 0.3 - p * 0.26 - c * 0.28, Math.min(1, sstep(0.46, 0.68, fox[i]) * 0.8 + p * 0.5 + c * 0.7)];
    };
  },
  // CLOTH: a plain weave of uneven yarns over soft creases, grimed
  (n) => {
    const T = 32; // threads across the tile (even: the over / under pattern closes)
    const crease = fbmField(n, 0x601, 3, 3, 4, 0.5);
    const yarn = fbmField(n, 0x602, 32, 32, 3, 0.6);
    const dirt = fbmField(n, 0x603, 4, 4, 5, 0.6);
    return (i) => {
      const x = ((i % n) / n) * T;
      const y = (Math.floor(i / n) / n) * T;
      const over = (Math.floor(x) + Math.floor(y)) & 1;
      const warp = Math.sin((x % 1) * Math.PI);
      const weft = Math.sin((y % 1) * Math.PI);
      const h = over ? warp * (0.55 + 0.45 * weft) : weft * (0.55 + 0.45 * warp);
      return [0.2 + h * 0.34 + (yarn[i] - 0.5) * 0.24 + (crease[i] - 0.5) * 0.7, sstep(0.45, 0.72, dirt[i])];
    };
  },
  // LEATHER: pebbled grain, flex wrinkles, scuffs
  (n) => {
    const cell = cellField(n, 0x701, 30);
    const wr = fbmField(n, 0x702, 6, 12, 4, 0.55);
    const scuff = fbmField(n, 0x703, 6, 6, 5, 0.62);
    return (i) => {
      const pebble = sstep(0.0, 0.42, cell.f2[i] - cell.f1[i]);
      const w = 1 - sstep(0, 0.05, Math.abs(wr[i] - 0.5));
      return [0.3 + pebble * 0.3 * (0.6 + 0.4 * cell.id[i]) - w * 0.22 + (scuff[i] - 0.5) * 0.2, Math.min(1, (1 - pebble) * 0.6 + sstep(0.56, 0.75, scuff[i]) * 0.6 + w * 0.5)];
    };
  },
  // STONE: a broken face: facets, chips, grit
  (n) => {
    const big = fbmField(n, 0x801, 4, 4, 6, 0.58);
    const chip = cellField(n, 0x802, 9);
    const grit = fbmField(n, 0x803, 50, 50, 2, 0.6);
    const damp = fbmField(n, 0x804, 4, 4, 5, 0.55);
    return (i) => [0.5 + (big[i] - 0.5) * 0.95 + (chip.id[i] - 0.5) * 0.1 + (chip.f1[i] - 0.4) * 0.22 + (grit[i] - 0.5) * 0.16, sstep(0.46, 0.7, damp[i])];
  },
  // PAINT: enamel with an orange-peel skin, chipped to the iron, rust creeping from the chips
  (n) => {
    const peel = fbmField(n, 0x901, 34, 34, 2, 0.5);
    const chip = fbmField(n, 0x902, 7, 7, 5, 0.62);
    const sc = scratches(n, 0x903, 46, 0.05, 0.35);
    const rust = fbmField(n, 0x904, 40, 40, 2, 0.6);
    return (i) => {
      const c = sstep(0.62, 0.64, chip[i]);
      const halo = sstep(0.55, 0.62, chip[i]) * 0.35;
      return [0.62 + (peel[i] - 0.5) * 0.09 - c * (0.3 + (rust[i] - 0.5) * 0.24) + sc[i] * 0.12, Math.min(1, c + halo + (sc[i] < -0.35 ? 0.5 : 0))];
    };
  },
  // ROPE: laid strands on the diagonal, stray fibres
  (n) => {
    const fib = fbmField(n, 0xa01, 40, 40, 3, 0.6);
    const dirt = fbmField(n, 0xa02, 5, 5, 4, 0.6);
    return (i) => {
      const p = ((i % n) / n) * 6 + (Math.floor(i / n) / n) * 6;
      return [0.2 + Math.abs(Math.sin(p * Math.PI)) * 0.6 + (fib[i] - 0.5) * 0.16, sstep(0.45, 0.75, dirt[i])];
    };
  },
  // CHITIN: overlapping plates with pores
  (n) => {
    const plate = cellField(n, 0xb01, 9);
    const pore = cellField(n, 0xb02, 40);
    const wave = fbmField(n, 0xb03, 5, 5, 4, 0.5);
    return (i) => {
      const e = sstep(0, 0.2, plate.f2[i] - plate.f1[i]);
      return [0.3 + e * 0.34 - plate.f1[i] * 0.24 + (wave[i] - 0.5) * 0.3 - (1 - sstep(0.08, 0.26, pore.f1[i])) * 0.08, Math.min(1, 1 - e + sstep(0.55, 0.75, wave[i]) * 0.4)];
    };
  },
  // CERAMIC / GLASS: a poured skin, dust in the low places, a few scratches
  (n) => {
    const flow = fbmField(n, 0xc01, 4, 4, 3, 0.45);
    const sc = scratches(n, 0xc02, 40, 0.05, 0.25);
    const dust = fbmField(n, 0xc03, 7, 7, 5, 0.6);
    return (i) => [0.5 + (flow[i] - 0.5) * 0.7 + sc[i] * 0.07, sstep(0.5, 0.75, dust[i])];
  },
];

/** Wrapped box blur (radius r px), separable. */
function blur(h, size, r) {
  const t = new Float32Array(h.length);
  const o = new Float32Array(h.length);
  const w = 1 / (2 * r + 1);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let a = 0;
    for (let k = -r; k <= r; k++) a += h[row + ((k + size) % size)];
    for (let x = 0; x < size; x++) {
      t[row + x] = a * w;
      a += h[row + ((x + r + 1) % size)] - h[row + ((x - r + size) % size)];
    }
  }
  for (let x = 0; x < size; x++) {
    let a = 0;
    for (let k = -r; k <= r; k++) a += t[((k + size) % size) * size + x];
    for (let y = 0; y < size; y++) {
      o[y * size + x] = a * w;
      a += t[((y + r + 1) % size) * size + x] - t[((y - r + size) % size) * size + x];
    }
  }
  return o;
}

/**
 * RGBA8 pixels of one material (see the header): the relief image into `out` at `offset` and, when `offset2` is given, its roughness
 * image (R occlusion, G roughness, B metalness) at `offset2`.
 */
export function buildReliefLayer(layer, size = RELIEF_SIZE, out = new Uint8Array(size * size * 4), offset = 0, offset2 = -1) {
  const f = PAINTERS[layer](size);
  const n = size * size;
  const h = new Float32Array(n);
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = f(i);
    h[i] = v[0];
    m[i] = v[1];
  }
  const s = slopeField(h, size);
  const b = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));
  for (let i = 0; i < n; i++) {
    const o = offset + i * 4;
    out[o] = b(0.5 + (0.5 * s.du[i]) / s.peak);
    out[o + 1] = b(0.5 + (0.5 * s.dv[i]) / s.peak);
    out[o + 2] = b(h[i]);
    out[o + 3] = b(m[i]);
  }
  if (offset2 >= 0) {
    const T = REL_TABLE[layer];
    const film = fbmField(size, 0x5000 + layer * 17, T.smear[0], T.smear[1], 5, 0.58);
    const low = blur(h, size, 5);
    for (let i = 0; i < n; i++) {
      const o = offset2 + i * 4;
      const cav = low[i] - h[i]; // > 0 below its surroundings
      const wear = Math.min(1, m[i]);
      // films come in patches with an edge, not as a haze: a soft threshold of the fBm
      const patch = sstep(0.34, 0.66, film[i]) - 0.5;
      const clean = T.rough + patch * T.smear[2] + cav * T.swing * 2.2;
      const chip = layer === REL.PAINT ? sstep(0.75, 1, wear) * 0.35 : 0; // bare iron in the middle of a chip
      out[o] = b(1 - Math.max(0, cav) * 3.2);
      out[o + 1] = b(Math.max(0.08, clean + (T.worn - clean) * wear));
      out[o + 2] = b(T.metal * (1 - wear) + chip);
      out[o + 3] = 255;
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// The texture array (painted a layer at a time, so the boot never stalls on it)
// -----------------------------------------------------------------------------

let _tex = null;
let _next = 0;

/** The shared array. Flat until every layer is painted (reliefReady()); painting starts by itself in a browser. */
export function reliefTexture() {
  if (_tex) return _tex;
  const n = RELIEF_SIZE;
  const data = new Uint8Array(n * n * 4 * PAINTERS.length * 2).fill(128); // flat: the strength stays 0 until it is painted
  _tex = new THREE.DataArrayTexture(data, n, n, PAINTERS.length * 2);
  _tex.name = 'at3dRelief';
  _tex.format = THREE.RGBAFormat;
  _tex.type = THREE.UnsignedByteType;
  _tex.colorSpace = THREE.NoColorSpace;
  _tex.wrapS = _tex.wrapT = THREE.RepeatWrapping;
  _tex.magFilter = THREE.LinearFilter;
  _tex.minFilter = THREE.LinearMipmapLinearFilter;
  _tex.generateMipmaps = true;
  _tex.anisotropy = 4;
  _tex.needsUpdate = true;
  if (typeof window !== 'undefined' && typeof setTimeout === 'function') {
    const step = () => {
      if (!paintNextRelief()) setTimeout(step, 0);
    };
    setTimeout(step, 0);
  }
  return _tex;
}

/** Paints one more layer; the single upload happens when the last one is done. True once all are painted. */
export function paintNextRelief() {
  const t = reliefTexture();
  if (_next >= PAINTERS.length) return true;
  const bytes = RELIEF_SIZE * RELIEF_SIZE * 4;
  buildReliefLayer(_next, RELIEF_SIZE, t.image.data, _next * bytes, (PAINTERS.length + _next) * bytes);
  _next++;
  if (_next < PAINTERS.length) return false;
  t.needsUpdate = true;
  return true;
}
export const reliefReady = () => _next >= PAINTERS.length;

/**
 * A normal map from a painted RGBA atlas (its luminance read as height, holes kept flat), cell by cell so no slope leaks across a border.
 * W x H pixels, `cell` px per side; strength = slope per full-scale step between neighbouring pixels. RGBA8, OpenGL convention, row 0 = v 0.
 */
export function atlasNormals(src, W, H, cell, strength = 1.6) {
  const out = new Uint8Array(W * H * 4);
  const lum = (x, y) => {
    const o = (y * W + x) * 4;
    return src[o + 3] < 90 ? 0.35 : (src[o] * 0.3 + src[o + 1] * 0.6 + src[o + 2] * 0.1) / 255;
  };
  for (let y = 0; y < H; y++) {
    const y0 = y % cell === 0 ? y : y - 1;
    const y1 = y % cell === cell - 1 ? y : y + 1;
    for (let x = 0; x < W; x++) {
      const x0 = x % cell === 0 ? x : x - 1;
      const x1 = x % cell === cell - 1 ? x : x + 1;
      const dx = (lum(x0, y) - lum(x1, y)) * strength;
      const dy = (lum(x, y0) - lum(x, y1)) * strength;
      const l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const o = (y * W + x) * 4;
      out[o] = Math.round((dx * l * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((dy * l * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((l * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Uniforms
// -----------------------------------------------------------------------------

/** uRelK: x strength (0 = off: one branch), y / z distance (m) over which the relief fades out. */
export const RELIEF = {
  uRelief: { value: null },
  uRelK: { value: new THREE.Vector4(0, 5, 10, 0) },
};
export const RELIEF_TIERS = Object.freeze({
  low: Object.freeze({ k: 0.8, near: 2, far: 4.5 }),
  quest: Object.freeze({ k: 1, near: 5, far: 11 }),
  high: Object.freeze({ k: 1.1, near: 9, far: 20 }),
});
/** Normal maps an object derives from its own painted texture (sceneDetail.js): their normalScale follows the same switch. */
const _scales = [];
export function registerNormalScale(vec2, base = 1) {
  _scales.push({ v: vec2, base });
  vec2.set(0, 0);
}

/** Per frame: tier, chapter (Chapter I only) and the `?relief=` gain. */
export function driveRelief(tier, chapter, gain = 1) {
  const T = RELIEF_TIERS[tier] || RELIEF_TIERS.quest;
  const k = chapter === 2 || !reliefReady() ? 0 : T.k * gain;
  RELIEF.uRelK.value.set(k, T.near, T.far, 0);
  for (let i = 0; i < _scales.length; i++) _scales[i].v.set(_scales[i].base * k, _scales[i].base * k);
}

const vec4A = (t) => new THREE.Vector4(1 / t.tile, t.slope, t.cav, 1);
const vec4B = (t) => new THREE.Vector4(t.tint[0], t.tint[1], t.tint[2], t.wear);
const vec4C = (t, k) => new THREE.Vector4(t.rough, t.metal, k, 0);
const f = (v) => {
  const s = Number(v.toFixed(5)).toString();
  return /[.e]/.test(s) ? s : s + '.0';
};
const glslTable = (name, pick) => `const vec4 ${name}[ ${REL_TABLE.length} ] = vec4[ ${REL_TABLE.length} ]( ${REL_TABLE.map((t) => { const v = pick(t); return `vec4( ${f(v.x)}, ${f(v.y)}, ${f(v.z)}, ${f(v.w)} )`; }).join(', ')} );\n`;

const VERT_DECL = 'varying vec3 vRelP;\nvarying vec3 vRelN;\nuniform float uRelU;\n';
const VERT_ATTR = `uniform vec4 uRelM;
flat varying float vRelL;
flat varying vec4 vRelA;
flat varying vec4 vRelB;
flat varying vec4 vRelC;
${glslTable('AT_RA', vec4A)}${glslTable('AT_RB', vec4B)}${glslTable('AT_RC', (t) => vec4C(t, t.kRM))}`;
/** The object-space position in metres (instance and object scale folded in; uRelU: a skinned / quantised mesh's own unit). */
const vertBody = (attr, expr, space) => `
  {
    vec3 atRs = vec3( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ), length( modelMatrix[ 2 ].xyz ) ) * uRelU;
    #ifdef USE_BATCHING
      atRs *= vec3( length( batchingMatrix[ 0 ].xyz ), length( batchingMatrix[ 1 ].xyz ), length( batchingMatrix[ 2 ].xyz ) );
    #endif
    #ifdef USE_INSTANCING
      atRs *= vec3( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 1 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
    #endif
    vRelP = ${space ? 'aRelP' : 'position'} * atRs;
    vRelN = ${space ? 'aRelN' : 'normal'};${
      attr
        ? `
    float atRl = ${expr || 'aRel'};
    int atRi = clamp( int( atRl + 0.5 ), 0, ${REL_TABLE.length - 1} );
    vRelL = float( atRi );
    vRelA = AT_RA[ atRi ] * vec4( 1.0, uRelM.x, uRelM.z, 1.0 ) * ( atRl < - 0.5 ? 0.0 : 1.0 );
    vRelB = AT_RB[ atRi ] * vec4( 1.0, 1.0, 1.0, uRelM.y );
    vRelC = AT_RC[ atRi ] * vec4( 1.0, 1.0, atRl < - 0.5 ? 0.0 : uRelM.w, 1.0 );`
        : ''
    }
  }
`;
const FRAG_DECL = 'precision highp sampler2DArray;\nuniform sampler2DArray uRelief;\nuniform vec4 uRelK;\nvarying vec3 vRelP;\nvarying vec3 vRelN;\n';
const FRAG_ATTR = 'flat varying float vRelL;\nflat varying vec4 vRelA;\nflat varying vec4 vRelB;\nflat varying vec4 vRelC;\n';
const FRAG_UNI = 'uniform float uRelL;\nuniform vec4 uRelA;\nuniform vec4 uRelB;\nuniform vec4 uRelC;\n';
const FRAG_SPLIT = 'uniform float uRelL2;\nuniform vec4 uRelA2;\nuniform vec4 uRelB2;\nuniform vec4 uRelC2;\n';
const PICK = {
  attr: '\tfloat atRL = vRelL;\n\tvec4 atRA = vRelA;\n\tvec4 atRB = vRelB;\n\tvec4 atRC = vRelC;\n',
  uni: '\tfloat atRL = uRelL;\n\tvec4 atRA = uRelA;\n\tvec4 atRB = uRelB;\n\tvec4 atRC = uRelC;\n',
  split: '\tbool atRm = metalnessFactor > 0.5;\n\tfloat atRL = atRm ? uRelL2 : uRelL;\n\tvec4 atRA = atRm ? uRelA2 : uRelA;\n\tvec4 atRB = atRm ? uRelB2 : uRelB;\n\tvec4 atRC = atRm ? uRelC2 : uRelC;\n',
};
/** After the material's own normal map (if any): colour, roughness, metalness, then the shading normal. */
const fragBody = (mode) => `
if ( uRelK.x > 0.0 ) {
	vec3 atRpx = dFdx( vRelP );
	vec3 atRpy = dFdy( vRelP );
	vec3 atRsx = dFdx( - vViewPosition );
	vec3 atRsy = dFdy( - vViewPosition );
${PICK[mode]}	vec2 atRrm = atRC.xy; // the clean material's roughness / metalness; the map takes over up close
	float atRd = length( vViewPosition );
	float atRf = atRA.y > 0.0 ? uRelK.x * ( 1.0 - smoothstep( uRelK.y, uRelK.z, atRd ) ) : 0.0;
	if ( atRf > 0.01 ) {
		vec3 atRw = normalize( vRelN );
		atRw *= atRw;
		atRw *= atRw;
		atRw = max( atRw - 0.04, 0.0 );
		atRw /= max( atRw.x + atRw.y + atRw.z, 1e-4 );
		vec3 atRp = vRelP * atRA.x;
		vec3 atRgx = atRpx * atRA.x;
		vec3 atRgy = atRpy * atRA.x;
		vec3 atRg = vec3( 0.0 );
		vec2 atRh = vec2( 0.0 );
		vec3 atRo = vec3( 0.0 );
		if ( atRw.x > 0.0 ) {
			vec4 t = textureGrad( uRelief, vec3( atRp.zy, atRL ), atRgx.zy, atRgy.zy );
			atRo += textureGrad( uRelief, vec3( atRp.zy, atRL + 12.0 ), atRgx.zy, atRgy.zy ).rgb * atRw.x;
			atRg.zy += ( t.rg * 2.0 - 1.0 ) * atRw.x;
			atRh += t.ba * atRw.x;
		}
		if ( atRw.y > 0.0 ) {
			vec4 t = textureGrad( uRelief, vec3( atRp.xz, atRL ), atRgx.xz, atRgy.xz );
			atRo += textureGrad( uRelief, vec3( atRp.xz, atRL + 12.0 ), atRgx.xz, atRgy.xz ).rgb * atRw.y;
			atRg.xz += ( t.rg * 2.0 - 1.0 ) * atRw.y;
			atRh += t.ba * atRw.y;
		}
		if ( atRw.z > 0.0 ) {
			vec4 t = textureGrad( uRelief, vec3( atRp.xy, atRL ), atRgx.xy, atRgy.xy );
			atRo += textureGrad( uRelief, vec3( atRp.xy, atRL + 12.0 ), atRgx.xy, atRgy.xy ).rgb * atRw.z;
			atRg.xy += ( t.rg * 2.0 - 1.0 ) * atRw.z;
			atRh += t.ba * atRw.z;
		}
		// wear: the mask tints, roughens and takes the metal away; cavities darken, ridges are rubbed lighter
		float atRk = min( atRf, 1.0 );
		float atRwear = clamp( atRh.y * atRB.a * atRk, 0.0, 1.0 );
		diffuseColor.rgb *= max( 1.0 + atRA.z * ( atRh.x - 0.5 ) * 2.4 * atRk, 0.15 );
		diffuseColor.rgb = mix( diffuseColor.rgb, atRB.rgb, atRwear ) * mix( 1.0, atRo.r, 0.7 * atRk );
		atRrm = mix( atRrm, atRo.gb, atRk );
		// the slope, from object space to the screen: dh = grad . dp, then the surface gradient (Mikkelsen); eased off at grazing angles,
		// where a relief on a curved silhouette would only notch it
		float atRnv = abs( dot( normal, vViewPosition ) ) / max( atRd, 1e-3 );
		atRg *= atRA.y * atRf * smoothstep( 0.03, 0.3, atRnv );
		vec3 atR1 = cross( atRsy, normal );
		vec3 atR2 = cross( normal, atRsx );
		float atRdet = dot( atRsx, atR1 ) * faceDirection;
		vec3 atRgr = sign( atRdet ) * ( dot( atRg, atRpx ) * atR1 + dot( atRg, atRpy ) * atR2 );
		vec3 atRnn = abs( atRdet ) * normal - atRgr;
		if ( dot( atRnn, atRnn ) > 1e-20 ) normal = normalize( atRnn );
	}
	// the roughness / metalness map: outright where the vertex says what it is made of (z = 1), else as a modulation of the material's own
	float atRms = min( uRelK.x, 1.0 );
	roughnessFactor = clamp( mix( roughnessFactor, mix( roughnessFactor * atRrm.x / atRC.x, atRrm.x, atRC.z ), atRms ), 0.06, 1.0 );
	metalnessFactor = clamp( mix( metalnessFactor, mix( metalnessFactor * atRrm.y / max( atRC.y, 0.05 ), atRrm.y, atRC.z ), atRms ), 0.0, 1.0 );
}
`;

/**
 * Gives a MeshStandardMaterial its relief (idempotent; chains onto its onBeforeCompile and program key, like attachLanternShadow).
 * @param {THREE.MeshStandardMaterial} mat
 * @param {{ layer?: number, metalLayer?: number, attr?: boolean, expr?: string, decl?: string, slope?: number, tile?: number, wear?: number,
 *   cav?: number, unit?: number, rm?: number, space?: boolean }} o  layer / metalLayer / attr: see the header; expr: GLSL for the per-vertex layer instead of the attribute
 *   aRel; space: the projection space comes from the attributes aRelP / aRelN (props whose `position` is rewritten in world space as they
 *   tumble); slope / wear / cav / tile: multipliers on the layer's own; unit: metres per position unit; rm: 0..1 how strongly the
 *   layer's roughness / metalness replace the material's (default 0 in the uniform modes: the material keeps its own; 1 per vertex)
 * @returns {boolean} true when newly attached
 */
export function attachRelief(mat, o = {}) {
  if (!mat || !mat.isMeshStandardMaterial || (mat.userData && mat.userData.relief)) return false;
  RELIEF.uRelief.value = reliefTexture();
  const mode = o.attr || o.expr ? 'attr' : o.metalLayer != null ? 'split' : 'uni';
  const U = { uRelU: { value: o.unit || 1 } };
  const put = (id, tag) => {
    const t = REL_TABLE[id] || REL_TABLE[0];
    const A = vec4A(t);
    A.x /= o.tile || 1;
    A.y *= o.slope != null ? o.slope : 1;
    A.z *= o.cav != null ? o.cav : 1;
    const B = vec4B(t);
    B.w = Math.min(1, B.w * (o.wear != null ? o.wear : 1));
    U['uRelL' + tag] = { value: id };
    U['uRelA' + tag] = { value: A };
    U['uRelB' + tag] = { value: B };
    U['uRelC' + tag] = { value: vec4C(t, o.rm || 0) };
  };
  if (mode === 'attr') U.uRelM = { value: new THREE.Vector4(o.slope != null ? o.slope : 1, o.wear != null ? o.wear : 1, o.cav != null ? o.cav : 1, o.rm != null ? o.rm : 1) };
  else put(o.layer || 0, '');
  if (mode === 'split') put(o.metalLayer, '2');
  mat.userData.relief = { mode, layer: o.layer, metalLayer: o.metalLayer, uniforms: U };
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (shader, renderer) {
    if (typeof prev === 'function') prev.call(mat, shader, renderer);
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <normal_fragment_maps>')) return;
    Object.assign(shader.uniforms, RELIEF, U);
    const attr = mode === 'attr';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_DECL + (o.space ? 'attribute vec3 aRelP;\nattribute vec3 aRelN;\n' : '') + (attr ? (o.expr ? o.decl || '' : 'attribute float aRel;\n') + VERT_ATTR : ''))
      .replace('#include <project_vertex>', vertBody(attr, o.expr, o.space) + '#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_DECL + (attr ? FRAG_ATTR : FRAG_UNI + (mode === 'split' ? FRAG_SPLIT : '')))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + fragBody(mode));
  };
  const tag = `|rel:${mode}${o.space ? ':space' : ''}${o.expr ? ':' + o.expr : ''}`;
  mat.customProgramCacheKey = function () {
    return prevKey.call(mat) + tag;
  };
  mat.needsUpdate = true;
  return true;
}

/** Metres per position unit of a skinned mesh (a quantised glTF keeps its scale in the inverse bind matrices). */
export function skinUnit(mesh) {
  const sk = mesh && mesh.skeleton;
  if (!sk || !sk.bones.length) return 1;
  const len = (m) => Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
  sk.bones[0].updateWorldMatrix(true, false);
  const s = len(sk.bones[0].matrixWorld) * len(sk.boneInverses[0]);
  return s > 1e-6 && Number.isFinite(s) ? s : 1;
}
