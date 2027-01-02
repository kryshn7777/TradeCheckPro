/**
 * PITCH - grit.js: what no picture can do: noise in all three directions, for the stone on a screen (rock.js) and in the headset (vr/look.js). It lies in the rock itself, so nothing
 * can draw it out or make it come round again on a wall. Two small cubes, made when the game starts, and what is made of them: broken rock, dripstone.
 */
import * as THREE from 'three';

const N = 64;

/** random numbers on a lattice, sixty-four a side */
export function lattice() {
  const d = new Uint8Array(N * N * N);
  let s = 12345;
  for (let i = 0; i < d.length; i++) d[i] = (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  return d;
}

/**
 * the grain of stone in all three directions: height, and which way it rises. Sixty-four points a side, and it begins again at the far side without a seam. One look gives the
 * bump and the colour of a place; and as it is cut by the rock at a slant, one never sees the same cut twice.
 */
export function grain() {
  const h = new Float32Array(N * N * N);
  const d = lattice();
  const add = (cells, k, turn, f) => {
    const step = N / cells;
    const at = (x, y, z) => d[((z % cells) + turn) * 4096 + ((y % cells) + turn) * 64 + (x % cells) + turn] / 255;
    for (let z = 0, o = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++, o++) {
          const [i, j, l] = [Math.floor(x / step), Math.floor(y / step), Math.floor(z / step)];
          let [u, v, w] = [x / step - i, y / step - j, z / step - l];
          (u *= u * (3 - 2 * u)), (v *= v * (3 - 2 * v)), (w *= w * (3 - 2 * w));
          const a = (at(i, j, l) * (1 - u) + at(i + 1, j, l) * u) * (1 - v) + (at(i, j + 1, l) * (1 - u) + at(i + 1, j + 1, l) * u) * v;
          const b = (at(i, j, l + 1) * (1 - u) + at(i + 1, j, l + 1) * u) * (1 - v) + (at(i, j + 1, l + 1) * (1 - u) + at(i + 1, j + 1, l + 1) * u) * v;
          h[o] += k * f(a * (1 - w) + b * w);
        }
  };
  add(4, 0.34, 3, (x) => x);
  add(8, 0.3, 11, (x) => 1 - Math.abs(2 * x - 1) ** 0.8); // (cracks and edges)
  add(16, 0.24, 21, (x) => x);
  add(16, 0.2, 40, (x) => Math.min(1, x / 0.42)); // (pits)
  add(32, 0.16, 27, (x) => x);
  return packed(h, 420);
}

/**
 * broken stone in all three directions: lumps that lie side by side, each broken off at its own slant. However the rock is cut through, the cut shows facets and edges. The first
 * number is not a height but how far it is to the nearest crack: that lies so smoothly between the points that a crack can be drawn much finer than they stand apart
 */
export function chips() {
  const C = 5; // (lumps a side)
  const k = N / C;
  let s = 777;
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const seed = new Float32Array(C * C * C * 7); // (where its middle is, how high it stands, its slant)
  for (let z = 0, i = 0; z < C; z++)
    for (let y = 0; y < C; y++)
      for (let x = 0; x < C; x++, i += 7) {
        const g = [r() - 0.5, r() - 0.5, r() - 0.5];
        const l = Math.hypot(...g) || 1;
        seed.set([(x + 0.1 + 0.8 * r()) * k, (y + 0.1 + 0.8 * r()) * k, (z + 0.1 + 0.8 * r()) * k, r() * 0.5, ...g.map((v) => ((v / l) * (0.5 + r())) / k)], i);
      }
  const h = new Float32Array(N * N * N);
  const far = new Float32Array(N * N * N);
  for (let z = 0, o = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++, o++) {
        const [cx, cy, cz] = [Math.floor(x / k), Math.floor(y / k), Math.floor(z / k)];
        let [a, b, v] = [1e9, 1e9, 0];
        for (let n = 0; n < 27; n++) {
          const [i, j, l] = [cx - 1 + (n % 3), cy - 1 + (((n / 3) | 0) % 3), cz - 1 + ((n / 9) | 0)];
          const q = (((l + C) % C) * C * C + ((j + C) % C) * C + ((i + C) % C)) * 7;
          const dx = x - seed[q] - Math.floor(i / C) * N;
          const dy = y - seed[q + 1] - Math.floor(j / C) * N;
          const dz = z - seed[q + 2] - Math.floor(l / C) * N;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < a) (b = a), (a = d), (v = seed[q + 3] + dx * seed[q + 4] + dy * seed[q + 5] + dz * seed[q + 6]);
          else if (d < b) b = d;
        }
        far[o] = Math.min(1, (Math.sqrt(b) - Math.sqrt(a)) / (0.9 * k));
        h[o] = v - 0.3 * Math.max(0, 1 - (Math.sqrt(b) - Math.sqrt(a)) / 2.2);
      }
  return packed(h, 620, far);
}

/** height (or what is to stand in its place) and slope, a byte each */
function packed(h, steep, first) {
  let lo = 1e9;
  let hi = -1e9;
  for (const v of h) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  const o = new Uint8Array(N * N * N * 4);
  const at = (x, y, z) => h[((z + N) % N) * 4096 + ((y + N) % N) * 64 + ((x + N) % N)];
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let z = 0, i = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++, i += 4) {
        o[i] = byte((first ? first[i / 4] : (at(x, y, z) - lo) / (hi - lo)) * 255);
        o[i + 1] = byte(128 + (at(x + 1, y, z) - at(x - 1, y, z)) * steep);
        o[i + 2] = byte(128 + (at(x, y + 1, z) - at(x, y - 1, z)) * steep);
        o[i + 3] = byte(128 + (at(x, y, z + 1) - at(x, y, z - 1)) * steep);
      }
  return o;
}

/** as a picture with depth, 64 points a side */
export function cube(data, format, mips) {
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = format;
  t.type = THREE.UnsignedByteType;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = mips ? THREE.LinearMipmapNearestFilter : THREE.LinearFilter;
  t.generateMipmaps = mips;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return { value: t };
}

/** both, as uniforms */
export const cubes = () => ({ tGrit: cube(grain(), THREE.RGBAFormat, true), tChip: cube(chips(), THREE.RGBAFormat, true) });

/** it wants: n31, vW, gN (which way the rock looks), gLod (one picture point in metres, as a power of two), vSlow (what changes over metres), uMeF (the colour of the floor) */
export const GRIT = /* glsl */ `
uniform mediump sampler3D tGrit, tChip; // the grain of stone and how it breaks, in all three directions: height, and which way it rises
uniform vec3 uRaA[3], uRaB[3], uRaC[3], uRaD[3]; // the colours of this room's two kinds of rock and of its neighbours', from the scans: in the cracks, mostly, on the edges
const mat3 SLANT = mat3(.36, .48, -.8, -.8, .6, 0., .48, .64, .6); // (the grain lies across every wall at a slant: no cut through it looks like the one beside it)
/** the grain at p (already slanted), s times a metre: height, and where it rises to */
mediump vec4 grit(highp vec3 p, float s){ mediump vec4 g = textureLod(tGrit, p * s, max(gLod + log2(s * 64.) + .35, 0.)); return vec4(g.r, (g.gba * 2. - 1.) * SLANT); }
/** the same, drawn out along the cave's own directions: what water does */
mediump vec4 flute(highp vec3 p, vec3 s){ float m = max(s.x, s.y); mediump vec4 g = textureLod(tGrit, p * s, max(gLod + log2(m * 64.) + .35, 0.)); return vec4(g.r, (g.gba * 2. - 1.) * s / m); }
mediump vec4 chip(highp vec3 p, float s){ mediump vec4 g = textureLod(tChip, p * s, max(gLod + log2(s * 64.) + .2, 0.)); return vec4(g.r, (g.gba * 2. - 1.) * SLANT); }
#define UP(x) smoothstep(.16, .84, x) // (the grain is mostly neither high nor low: more of both)
vec3 ramp(vec3 r[3], float t){ return t < .5 ? mix(r[0], r[1], t * 2.) : mix(r[1], r[2], t * 2. - 1.); }
/** the rock itself. Nothing is laid on it: how it is broken, its cracks and its grain go right through it, and what one sees is where the cave cuts them */
vec3 rock(highp vec3 gp, float far, float two, float seam, out vec3 b, out mediump vec2 ra, out float h){
  float near = 1. - smoothstep(3., 9., far), at = 1. - smoothstep(1.5, 5., far);
  vec4 w = grit(gp, .31); highp vec3 q = gp + (w.r - .5) * .16;
  // blocks as large as a chest, as the beds lie; lumps as a fist, as a walnut; then the grain
  highp vec3 o = vec3(vW.x * .8 + vW.z * .6, vW.y, vW.z * .8 - vW.x * .6) + (w.r - .5) * .35; vec3 so = vec3(.36, .62, .36);
  mediump vec4 a = textureLod(tChip, o * so, max(gLod + log2(.62 * 64.) + .2, 0.)); a.gba = a.gba * 2. - 1.; a.gba = vec3(a.g * .8 - a.a * .6, a.b, a.g * .6 + a.a * .8);
  vec4 c = chip(q + 3.1, 1.31), n = chip(gp.yzx + (w.gba) * .05, 4.1), g = grit(gp, 2.3), f = near > .01 ? grit(gp + .37, 9.1) : vec4(.5, 0., 0., 0.), e = at > .01 ? grit(gp.zxy + .7, 29.) : vec4(.5, 0., 0., 0.);
  f.r = UP(f.r); e.r = UP(e.r); g.r = UP(g.r);
  // where it has cracked: not everywhere, and never the whole way round
  vec2 gap = (1. - smoothstep(vec2(.02, .01), vec2(.085, .075), vec2(a.r, c.r) + (f.r - .5) * .035)) * smoothstep(vec2(.44, .60), vec2(.60, .74), vec2(vSlow.w, w.r * .6 + vSlow.y * .4)) * vec2(.9, .7); float crack = max(gap.x, gap.y);
  h = .5 + (a.r - .3) * .22 + (c.r - .3) * .18 + (n.r - .3) * .10 + (g.r - .5) * .42 + (f.r - .5) * .20 * near + (w.r - .5) * .3 - crack * .30;
  b = -(a.gba * .60 + c.gba * .58 + n.gba * .48 + g.gba * .50 + f.gba * .70 * near + e.gba * .45 * at + w.gba * .12);
  float t = clamp(.50 + (h - .5) * 1.5 + (w.r - .5) * .7 + (f.r - .5) * .42 * near + (e.r - .5) * .25 * at, .10, 1.), k = smoothstep(.42, .58, two + (c.r - .3) * .3 + (f.r - .5) * .3);
  vec3 col = mix(ramp(uRaA, t), ramp(uRaB, t), k);
  if (abs(seam) > .04) col = mix(col, seam > 0. ? ramp(uRaD, t) : ramp(uRaC, t), smoothstep(.35, .65, abs(seam) + (c.r - .3) * .3));
  col *= (.50 + .66 * smoothstep(.20, .62, h)) * (.66 + .68 * f.r) * (.72 + .56 * e.r) * (1. - .78 * crack);
  float dust = smoothstep(.30, .85, gN.y + (g.r - .5) * .6 - (h - .5) * .8) * (1. - .6 * crack); col = mix(col, uMeF * (.45 + .6 * f.r), dust * .7); // (what has come down lies on everything that looks up)
  ra = vec2(.76 + .16 * (f.r - .5) + .1 * dust, .22 + .78 * smoothstep(.20, .55, h)); return col;
}
/** dripstone and flowstone: not broken rock but what water has left there, a skin at a time. Flutes down it, fine ripples round it, a rough crystal grain; rust and black where the water
    brought them, dirt in the grooves. All of it noise in the rock itself: there is no picture of it, so there is none to see */
vec3 calcite(highp vec3 gp, float far, out vec3 b, out float rough, out float cav, out float h){
  float steep = 1. - smoothstep(.5, .95, abs(gN.y)), near = 1. - smoothstep(3., 9., far), at = 1. - smoothstep(1.2, 4., far);
  vec4 w = grit(gp, .47); highp vec3 p = vW + (w.gba + .2) * vec3(.03, .05, .03);
  // folds a hand wide, flutes a finger wide, both running down; beds of growth round it, a few centimetres high; the crystals
  // (water takes its own way down, and each thread of it begins and ends at a height of its own: drawn out straight, noise shows its little boxes)
  mediump vec4 jag = textureLod(tGrit, vec3(vW.x * .8 + vW.z * .6, .37, vW.z * .8 - vW.x * .6) * vec3(1.7, 1., 1.7), max(gLod + 7.1, 0.)); highp float y = vW.y + jag.r * 5. + w.r * 1.6;
  highp vec3 s = vec3(vW.x * .8 + vW.z * .6, y, vW.z * .8 - vW.x * .6); s.xz += (w.gb + vec2(n31(vec3(3., vW.y * 2.3, 7.)), n31(vec3(9., vW.y * 2.7, 1.))) - .5) * .07; const mat3 UN = mat3(.8, 0., .6, 0., 1., 0., -.6, 0., .8);
  vec4 m = flute(s, vec3(.83, .05, .83)), f = flute(s * vec3(1., 1.7, 1.) + .31, vec3(3.1, .12, 3.1)), r = flute(p + m.r * .05, vec3(.37, 2.9, .37)), g = grit(gp, 5.3); m.gba = UN * m.gba; f.gba = UN * f.gba;
  vec4 c = at > .01 ? chip(gp.yzx, 11.) : vec4(.5, 0., 0., 0.), q = near > .01 ? grit(gp + .5, 17.) : vec4(.5, 0., 0., 0.);
  m.r = UP(m.r); f.r = UP(f.r); r.r = UP(r.r); g.r = UP(g.r); q.r = UP(q.r); w.r = UP(w.r);
  // and the finest: one skin of stone over the other, a pencil line apart, wandering
  float ph = (p.y + .02 * m.r) * 430. + 9. * f.r + 7. * r.r + 5. * g.r, thin = (1. - smoothstep(1.2, 3.4, far)) * steep * smoothstep(.35, .6, w.r + (r.r - .5) * .8), line = sin(ph);
  h = .5 + (m.r - .5) * .34 * steep + (f.r - .5) * .36 * steep + (r.r - .5) * .26 * steep + (g.r - .5) * .30 + line * .05 * thin;
  b = -(m.gba * 1.3 * steep + f.gba * 1.0 * (.25 + .75 * steep) + r.gba * .9 * steep + g.gba * .55 + q.gba * .5 * near + c.gba * .24 * at); b.y -= cos(ph) * .28 * thin;
  float old = smoothstep(.34, .66, m.r * .6 + w.r * .4 + (r.r - .5) * .3), run_ = n31(vec3(s.xz * 5.3, y * .31) + 19.) * .6 + n31(vec3(s.xz * 17., y * .5) + 5.) * .4;
  vec3 k = mix(vec3(.43, .30, .175), vec3(.66, .575, .44), old); // honey where it is young and damp, cream where it is old
  k = mix(k, vec3(.37, .165, .062), .85 * smoothstep(.52, .70, f.r * .45 + vSlow.z * .35 + run_ * .25 + (g.r - .5) * .2)); // rust
  k = mix(k, vec3(.085, .072, .062), .72 * smoothstep(.58, .76, run_ * .5 + f.r * .3 + w.r * .2 + (g.r - .5) * .25)); // black, in streaks
  float dust = smoothstep(.25, .9, gN.y + (g.r - .5) * .9 - (h - .5)) * .75 + .5 * smoothstep(.55, .25, h); k = mix(k, vec3(.20, .15, .10) * (.6 + .8 * q.r), min(dust, .85)); // and dirt: on what looks up, and in the grooves
  k *= (.54 + .62 * smoothstep(.18, .66, h)) * (.72 + .56 * g.r) * (.70 + .60 * q.r) * (1. + .10 * line * thin) * (.88 + .24 * c.r);
  rough = clamp(.78 + .3 * (g.r - .5) + .1 * vSlow.w - .30 * at * smoothstep(.55, .75, c.r), .38, 1.); cav = .30 + .70 * smoothstep(.20, .55, h); return k;
}`;

/** wants GRIT, and uMeD and uMeF: the colours of the stone round it and of the ground */
export const PEBBLE = /* glsl */ `
/** a stone that lies there by itself. Each is a rock of its own: its colour, its bands, its vein or its grains all come out of the noise, none out of a picture */
vec3 pebble(float id, highp vec3 p, float far, out vec3 b, out mediump vec2 ra, out float h){
  vec3 r = fract(id * vec3(.6180340, .7548777, .5698403) + .13), ax = normalize(fract(id * vec3(.137, .731, .419) + .2) - .5 + vec3(.01, .02, .03));
  vec4 g = grit(p + r * 3., 1.9), f = grit(p + r.zxy * 5., 8.3); float run = dot(vW, ax) + g.r * .035;
  vec3 own = mix(uMeF, uMeD, .25 + .7 * r.x), c = mix(vec3(dot(own, vec3(.33))), own, .30 + .55 * r.y) * (.50 + .95 * fract(id * .377 + .3)); c = mix(c, c * vec3(1.12, .97, .84), step(.78, fract(id * .271)) * .6);
  if (r.z < .24) c *= .80 + .42 * smoothstep(.3, .7, n31(vec3(run * 60. + g.r * 2., id, r.x * 9.)));
  else if (r.z < .36) c = mix(c * (.8 + .4 * g.r), vec3(.42, .40, .36), .6 * smoothstep(.06, .03, abs(fract(run * 6. + r.x) - .5)));
  else c *= (.72 + .56 * smoothstep(.34, .66, f.r)) * mix(1., .62, smoothstep(.62, .76, n31(vW * 190. + id)) * step(.62, r.z));
  c *= mix(vec3(1.), vec3(.62, .56, .48), .8 * smoothstep(.35, -.35, gN.y + (g.r - .5))); // (earth still on its underside)
  c *= .68 + .62 * g.r; c = mix(c, c * vec3(1.02, .76, .55), .45 * smoothstep(.66, .86, g.r + r.y * .2)); // (rust, here and there)
  b = -g.gba * .30 - f.gba * .26; h = g.r * .6 + f.r * .4; ra = vec2(.72 + .24 * f.r, .55 + .45 * smoothstep(.1, .55, h)); return c;
}`;
