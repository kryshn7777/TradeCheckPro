/**
 * PITCH - rock.js: what stone looks like. Scanned cliffs, laid on along the two sides a face turns to most; where the rock turns away from both, and for the grain and the
 * dripstone, noise that goes right through it (grit.js): nothing is drawn out, nothing comes round again. Which of them lies where, how wet it is, how closed in it is and how much light finds its way there was worked out by bake.py.
 */
import * as THREE from 'three';
import { cubes, means, GRIT } from './grit.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

export const CLIFFS = ['marble_cliff_05', 'marble_cliff_06', 'dark_rock_02', 'marble_cliff_04']; // whole cliffs, at the size they are: bake.py cut their relief into the rock in the same place
export const CLIFF_SPAN = [10, 8.14, 5, 9]; // metres one picture covers (tools/pitch/field.py has the same)
export const CLOSE = ['marble_rock_01', 'rock_face_03', 'lichen_rock', 'rocky_trail', 'ganges_river_pebbles', 'mossy_rock', 'gray_rocks']; // stone from an arm's length, and what lies on the ground
export const CLOSE_SPAN = [2, 2.7, 2, 2, 2.16, 3, 1.8];
export const CLOSE_HIGH = [0.06, 0.07, 0.05, 0.07, 0.07, 0.06, 0.08]; // how far their tops stand over their gaps

/** the pictures of one kind, stacked into one GPU texture */
function stack(list) {
  const f = list[0];
  const mips = f.mipmaps.map((m, i) => {
    const one = m.data.byteLength;
    const data = new Uint8Array(one * list.length);
    list.forEach((t, k) => data.set(new Uint8Array(t.mipmaps[i].data.buffer, t.mipmaps[i].data.byteOffset, one), k * one));
    return { data, width: m.width, height: m.height };
  });
  const t = new THREE.CompressedArrayTexture(mips, f.image.width, f.image.height, list.length, f.format, f.type);
  t.colorSpace = f.colorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  for (const x of list) x.dispose();
  return t;
}

async function load(renderer, base, vendor, sets, onStep) {
  const k = new KTX2Loader().setTranscoderPath(`${vendor}addons/libs/basis/`).detectSupport(renderer);
  const all = sets.reduce((a, l) => a + l.length, 0);
  let n = 0;
  const out = await Promise.all(sets.map((l) => Promise.all(l.map((f) => k.loadAsync(`${base}${f}.ktx2`).then((t) => (onStep?.(++n / all), t))))));
  k.dispose();
  return out.map((l) => {
    const t = stack(l);
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  });
}

/** the stone, as uniforms every rock material shares: small pictures first; `finer()` puts the big ones in their place */
export async function loadStone(renderer, base, vendor, onStep) {
  const of = (names, s) => names.map((l) => `${l}_${s}`);
  const [mc, mn, dc, dn] = await load(renderer, base, vendor, [of(CLIFFS, 'c'), of(CLIFFS, 'n'), of(CLOSE, 'c'), of(CLOSE, 'n')], onStep);
  const u = { tMC: { value: mc }, tMN: { value: mn }, tDC: { value: dc }, tDN: { value: dn } };
  const finer = async () => {
    const [c, n] = await load(renderer, base, vendor, [of(CLIFFS, 'c2'), of(CLIFFS, 'n2')]);
    for (const t of [c, n]) renderer.initTexture(t);
    const old = [u.tMC.value, u.tMN.value];
    u.tMC.value = c;
    u.tMN.value = n;
    for (const t of old) t.dispose();
  };
  return { u, finer, cubes: cubes(), means: means(renderer, u) };
}

export const BLOODS = 16;

/** shared by everything in the cave: the lamp, its light coming back off the rock, time */
export const shared = {
  uTime: { value: 0 },
  uLampPos: { value: new THREE.Vector3() },
  uLampDir: { value: new THREE.Vector3(0, 0, -1) },
  uLampCol: { value: new THREE.Color() },
  uBounceP: { value: new THREE.Vector3() },
  uBounceC: { value: new THREE.Color() },
  uShy: { value: new THREE.Vector4() }, // the glow-worms go dark where the Mason passes
  // blood on the rock (blood.js): where and how wide; how far it has run down, how wet it still is, how much is left; all of it lies in this ball
  uBlood: { value: Array.from({ length: BLOODS }, () => new THREE.Vector4()) },
  uBloodB: { value: Array.from({ length: BLOODS }, () => new THREE.Vector3()) },
  uBloodAt: { value: new THREE.Vector4() },
  uBloods: { value: 0 },
};

/** how much blood there is on a grain of rock (x) and how wet it is (y). `low`: 1 in the gaps between the stones, where it gathers */
export const GORE = /* glsl */ `
uniform vec4 uBlood[${BLOODS}]; uniform vec3 uBloodB[${BLOODS}]; uniform vec4 uBloodAt; uniform int uBloods;
vec2 gore(vec3 p, vec3 n, float low){
  if (uBloods < 1 || distance(p, uBloodAt.xyz) > uBloodAt.w) return vec2(0);
  float up = max(n.y, 0.), k = 0., wet = 0., rag = n31(p * 9.) * .55 + n31(p * 31.) * .45 - .5, vein = n31(vec3(p.x * 23., p.y * 1.7, p.z * 23.)) - .5;
  for (int i = 0; i < uBloods; i++){
    vec4 b = uBlood[i]; vec3 c = uBloodB[i], d = p - b.xyz; float fell = clamp(-d.y / max(c.x, .01), 0., 1.); d.y += fell * c.x;
    float w = b.w * mix(1., .38, fell), e = 1. - length(d) / max(w * 1.25, .01) + rag * .55 + vein * (1. - up) * .9 + (low - .5) * .7 * step(.06, w);
    e = smoothstep(.16, .34, e) * smoothstep(1.7, 1.2, length(d) / max(w, .01)) * c.z; if (e > k){ k = e; wet = c.y; } }
  return vec2(k, wet);
}`;

export let NOISE = /* glsl */ `
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n31(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`;

/** a headset takes its noise from a picture (vr/look.js); to be said before any material is made */
export const noiseFrom = (glsl) => (NOISE = glsl);

/** light that is not the lamp's own beam: baked + what the beam throws back off the rock it hits */
export const AMBIENT = /* glsl */ `
uniform vec3 uBounceP, uBounceC;
vec3 bounce(vec3 p, vec3 n){
  vec3 d = uBounceP - p; float r = dot(d, d); d /= sqrt(r + 1e-4);
  float w = dot(n, d) * .5 + .5;
  return uBounceC * (w * w * .85 + .15) / (r + 2.2);
}`;

// a lamp has a size, and an eye closes: light does not grow without end as things come near it
// Where a surface's bumps turn within one point of the picture, its shine is spread over what they turn through: else single points light up and go out as one moves, and
// that looks like grain (three itself does this for the shape, not for the bumps)
THREE.ShaderChunk.lights_physical_fragment = THREE.ShaderChunk.lights_physical_fragment.replace(
  /float geometryRoughness = [^;]+;/,
  'vec3 dnx = dFdx( normal ), dny = dFdy( normal ); float geometryRoughness = max( max( max( dxy.x, dxy.y ), dxy.z ), min( .5 * sqrt( dot( dnx, dnx ) + dot( dny, dny ) ), .45 ) );',
);
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace('1.0 / max( pow( lightDistance, decayExponent ), 0.01 )', '1.0 / ( pow( lightDistance, decayExponent ) + 3.2 )');

/** what makes one room's stone its own (and the headset's, too) */
export function roomLook(room, rooms) {
  const L = room.look;
  const before = rooms[Math.max(0, room.index - 1)].look;
  const after = rooms[Math.min(rooms.length - 1, room.index + 1)].look;
  const mid = (o) => new THREE.Vector3(...L.tint.map((v, i) => (v + o.tint[i]) / 2));
  return {
    before: before.b,
    kd: L.d === 2 ? 0.48 : 0.72,
    ka: L.a === 0 && L.b === 2 ? 0.8 : 1,
    kb: L.a === 2 && L.b === 0 ? 0.55 : L.a === 0 && L.b === 2 ? 1.55 : 1,
    u: {
      uTint: { value: new THREE.Vector3(...L.tint) },
      uTintA: { value: mid(before) },
      uTintB: { value: mid(after) },
      uWetK: { value: { throat: 0.7, sump: 0.8, pitch: 0.9, crystal: 0.75 }[room.id] ?? 0.9 },
      uDrip: { value: new THREE.Vector3(...({ throat: [0.5, 0.42, 0.38], sump: [0.62, 0.66, 0.68], pitch: [0.6, 0.62, 0.63], glow: [0.72, 0.77, 0.78] }[room.id] || [1, 1, 1])) },
      uWater: { value: room.water ? room.water.y : -1e4 },
    },
  };
}

export function rockMaterial(stone, room, tier, rooms) {
  const L = room.look;
  const k = roomLook(room, rooms);
  const { before } = k;
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.name = `rock:${room.id}`;
  const C = stone.means;
  const u = { ...shared, ...stone.u, ...stone.cubes, ...k.u, uMeD: { value: C[1][L.d].all }, uMeF: { value: C[1][L.floor].all }, uRaA: { value: C[0][L.a].ramp }, uRaB: { value: C[0][L.b].ramp }, uRaC: { value: C[0][before].ramp }, uRaD: { value: C[0][L.b].ramp } };
  const f = (v) => v.toFixed(4);
  m.defines = {
    LA: `${L.a}.`, LB: `${L.b}.`, LP: `${before}.`, LN: `${L.b}.`, SA: f(1 / CLIFF_SPAN[L.a]), SB: f(1 / CLIFF_SPAN[L.b]), SP: f(1 / CLIFF_SPAN[before]), SN: f(1 / CLIFF_SPAN[L.b]),
    LD: `${L.d}.`, KD: f(k.kd), KA: f(k.ka), KB: f(k.kb), SD: f(1 / CLOSE_SPAN[L.d]), LF: `${L.floor}.`, SF: f(1 / CLOSE_SPAN[L.floor]), LE: `${L.extra}.`, SE: f(1 / CLOSE_SPAN[L.extra]),
    ...(L.flow > 0 ? { FLOW: 1 } : {}), ...(tier.grain ? { GRAIN: 1 } : {}),
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aThin;\nattribute vec4 aLight, aMix, aKind;\nvarying vec4 vLight, vMix;\nvarying vec3 vW, vN; varying vec3 vK; varying vec4 vSlow;\n${NOISE}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = aLight; vMix = aMix; vW = position; vN = normal.xyz; vK = vec3(aKind.x * 255. / 64., aThin, (aKind.y * 255. - 128.) / 127.);\nvSlow = vec4(n31(position * .31), n31(position * .6 + 7.), n31(position * vec3(.9, .28, .9) + 3.), n31(position * 1.7));');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray tMC, tMN, tDC, tDN;
uniform vec3 uTint, uTintA, uTintB, uLampPos, uLampDir, uLampCol;
uniform float uTime, uWater, uWetK; uniform vec3 uDrip;
varying vec4 vLight, vMix; varying vec3 vW, vN; varying vec3 vK;
${NOISE}
${AMBIENT}
varying vec4 vSlow; uniform vec3 uMeD, uMeF; float gLod;
${GORE}
vec2 gGore;
vec3 gN;
${GRIT}
ivec2 gAx; float gWet; float gCav; float gSun; float gSoft;
// two sides of three: the ones the face looks to most. Every side has a place of its own in the pictures, and up is up in all of them
struct Two { vec2 a, b, ax, ay, bx, by; float wa, wb; };
Two g2;
vec2 side(vec3 v, int k){ return k == 0 ? vec2(v.z, -v.y) : k == 1 ? v.xz : vec2(v.x, -v.y); }
const vec3 PUT = vec3(0., 5.3, 11.7);
void two(vec3 p, vec3 n){
  vec3 dx = dFdx(p), dy = dFdy(p), a = abs(n);
  int i = a.x > a.y ? (a.x > a.z ? 0 : 2) : (a.y > a.z ? 1 : 2);
  int s = a.x < a.y ? (a.x < a.z ? 0 : 2) : (a.y < a.z ? 1 : 2);
  int j = 3 - i - s; if (i == s) j = (i + 1) % 3;
  gAx = ivec2(i, j);
  g2.a = side(p, i) + PUT[i]; g2.ax = side(dx, i) * 1.2; g2.ay = side(dy, i) * 1.2; // (a picture point a little wider than a point on the glass: finer than that it only sparkles)
  g2.b = side(p, j) + PUT[j]; g2.bx = side(dx, j) * 1.2; g2.by = side(dy, j) * 1.2;
  float w0 = pow(clamp((a[i] - .5773) / (1. - .5773), 0., 1.), 1.1), w1 = pow(clamp((a[j] - .5773) / (1. - .5773), 0., 1.), 1.1);
  float t = w0 + w1 + 1e-4; g2.wa = clamp(w0 / t, 0., 1.); g2.wb = 1. - g2.wa;
}
// the ground, where it is level: from two places in the picture, each turned its own way, the higher stone over the lower. So it does not come round again
struct Spot { vec2 p, x, y; float c, s; }; Spot sA, sB; float sW, sQ, gLie = 0.;
Spot spot(float i, vec3 dx, vec3 dy){ Spot o; float a = i * 2.4; o.c = cos(a); o.s = sin(a); mat2 m = mat2(o.c, o.s, -o.s, o.c); o.p = m * vW.xz + vec2(i * 3.17, i * 1.73); o.x = m * dx.xz * 1.2; o.y = m * dy.xz * 1.2; return o; }
void spots(vec3 dx, vec3 dy){ float i = vSlow.x * 5. + vSlow.z * 2., f = fract(i); i = floor(i); sA = spot(i, dx, dy); sW = smoothstep(.34, .66, f); sB = spot(i + 1., dx, dy); }
vec3 back(vec2 t, Spot o){ t = t * 2. - 1.; t.y = -t.y; t = vec2(o.c * t.x + o.s * t.y, -o.s * t.x + o.c * t.y); return vec3(t.x, 0., t.y); }
vec4 col(sampler2DArray t, float l, float s){
  vec4 c = vec4(0);
  if (g2.wa > .02) c += g2.wa * textureGrad(t, vec3(g2.a * s, l), g2.ax * s, g2.ay * s);
  if (g2.wb > .02) c += g2.wb * textureGrad(t, vec3(g2.b * s, l), g2.bx * s, g2.by * s);
  return c;
}
vec3 lift(vec2 t, int k){ return k == 0 ? vec3(0, t.y, t.x) : k == 1 ? vec3(t.x, 0, -t.y) : vec3(t.x, t.y, 0); } // a picture's own bumps, turned onto the side it lies on
// normal in xyz (what to add), roughness and closeness out
vec3 nrm(sampler2DArray m, float l, float s, out vec2 ra){
  vec3 n = vec3(0); ra = vec2(0);
  if (g2.wa > .02){ vec4 t = textureGrad(m, vec3(g2.a * s, l), g2.ax * s, g2.ay * s); n += lift(t.xy * 2. - 1., gAx.x) * g2.wa; ra += t.zw * g2.wa; }
  if (g2.wb > .02){ vec4 t = textureGrad(m, vec3(g2.b * s, l), g2.bx * s, g2.by * s); n += lift(t.xy * 2. - 1., gAx.y) * g2.wb; ra += t.zw * g2.wb; }
  return n;
}
vec4 lay(float l, float s){
  vec4 f = gLie < .98 ? col(tDC, l, s) : vec4(0);
  if (gLie > .02){ vec4 a = textureGrad(tDC, vec3(sA.p * s, l), sA.x * s, sA.y * s); sQ = 0.; if (sW > .01){ vec4 b = textureGrad(tDC, vec3(sB.p * s, l), sB.x * s, sB.y * s); sQ = smoothstep(-.13, .13, sW - .5 + (b.a - a.a) * sW); a = mix(a, b, sQ); } f = mix(f, a, gLie); }
  return f;
}
vec3 layN(float l, float s, out vec2 ra){
  ra = vec2(0); vec3 n = gLie < .98 ? nrm(tDN, l, s, ra) : vec3(0);
  if (gLie > .02){ vec4 m = vec4(0); vec3 o = vec3(0); if (sQ < .97){ vec4 a = textureGrad(tDN, vec3(sA.p * s, l), sA.x * s, sA.y * s); m += a * (1. - sQ); o += back(a.xy, sA) * (1. - sQ); }
    if (sQ > .03){ vec4 b = textureGrad(tDN, vec3(sB.p * s, l), sB.x * s, sB.y * s); m += b * sQ; o += back(b.xy, sB) * sQ; } n = mix(n, o, gLie); ra = mix(ra, m.zw, gLie); }
  return n;
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
gN = normalize(vN);
vec3 dx = dFdx(vW), dy = dFdy(vW), fN = normalize(cross(dx, dy)) * (gl_FrontFacing ? 1. : -1.), gp = SLANT * vW;
gLod = log2(max(length(dx), length(dy)) * .8 + 1e-6);
two(vW, normalize(gN + .35 * fN));
float far = length(vViewPosition), drip = step(1.5, vK.x), fl = vMix.y, ex = vMix.z, seam = abs(vK.z);
vec2 ra = vec2(.8, 1.), r1; vec3 bump = vec3(0); vec4 c = vec4(0); gSoft = 0.; float relief = .5;
vec3 tint = mix(uTint, vK.z > 0. ? uTintB : uTintA, seam);
#ifdef FLOW
float cal = drip > .5 ? 1. : step(.02, ex) * .5 + step(.93, ex) * .5;
#else
float cal = drip;
#endif
if (cal < .98){
  // the cliff
  float wB = vMix.x;
  vec4 cA = wB < .98 ? col(tMC, LA, SA) * vec4(vec3(KA), 1.) : vec4(0), cB = wB > .02 ? col(tMC, LB, SB) * vec4(vec3(KB), 1.) : vec4(0);
  float k2 = n31(vW * 1.7) * .5 + n31(vW * 6.1) * .25 - .375, hA = cA.a + (1. - wB) * 1.3, hB = cB.a + (wB + k2 * .8 * step(.02, wB)) * 1.3, m0 = max(hA, hB) - .6;
  vec2 ab = max(vec2(hA, hB) - m0, 0.); ab /= ab.x + ab.y;
  c = cA * ab.x + cB * ab.y; ra = vec2(0);
  if (ab.x > .02){ bump += nrm(tMN, LA, SA, r1) * ab.x; ra += r1 * ab.x; }
  if (ab.y > .02){ bump += nrm(tMN, LB, SB, r1) * ab.y; ra += r1 * ab.y; }
  if (seam > .02){ // where a room ends, its stone becomes the next one's
    float l = vK.z > 0. ? LN : LP, k = vK.z > 0. ? SN : SP; vec4 e = col(tMC, l, k); float t = smoothstep(.35, .65, seam + (e.a - c.a) * .4);
    if (t > .02){ c = mix(c, e, t); bump = mix(bump, nrm(tMN, l, k, r1), t); ra = mix(ra, r1, t); }
  }
  bump *= 1.1;
  // the same stone from close by
  float near = 1. - smoothstep(7., 20., far) * .75;
  vec4 d = col(tDC, LD, SD); vec3 mean = textureLod(tDC, vec3(.5, .5, LD), 9.).rgb; relief = d.a;
  float mine = 1. - seam * .8;
  c.rgb *= mix(vec3(1.), clamp(d.rgb / (mean + .01), .25, 2.2), KD * near * mine);
  bump += nrm(tDN, LD, SD, r1) * near * 1.05; ra = vec2(mix(ra.x, r1.x, .5), ra.y * mix(1., r1.y, near));
  // and where the rock has turned away from every picture it is no picture at all
  vec3 tN = normalize(gN + .6 * fN); float an = abs(tN[gAx.x]) * g2.wa + abs(tN[gAx.y]) * g2.wb, off = smoothstep(.80, .58, an + (relief - .5) * .25) * (1. - smoothstep(9., 16., far));
  if (off > .02){ vec3 b; vec2 r3; float h; vec3 k = rock(gp, far, vMix.x, vK.z, b, r3, h); c.rgb = mix(c.rgb, k * 1.15, off); bump = mix(bump, b, off); ra = mix(ra, r3, off); relief = mix(relief, h, off); }
  #ifdef GRAIN
  if (far < 7.){ float k = 1. - smoothstep(2., 7., far), k2 = 1. - smoothstep(1., 3.5, far); vec4 g = grit(gp, 2.3), q = grit(gp + .37, 9.1), z = k2 > .01 ? grit(gp.zxy + .7, 29.) : vec4(.5, 0., 0., 0.);
    k *= 1. - off; k2 *= 1. - off; c.rgb *= mix(1., (.72 + .56 * UP(g.r)) * (.70 + .60 * UP(q.r)), k * .6) * mix(1., .74 + .52 * UP(z.r), k2); bump -= (g.gba * .25 + q.gba * .42) * k + z.gba * .40 * k2; ra.y *= mix(1., smoothstep(-.1, .5, q.r), k * .5); }
  #endif
}
#ifdef FLOW
if (drip < .5) cal = smoothstep(.34, .60, ex + (n31(vW * vec3(9., 1.4, 9.)) * .6 + n31(vW * vec3(31., 6., 31.)) * .4 - .5) * .42 - (relief - .5) * .3) * (1. - smoothstep(.45, .8, fl));
#endif
if ((fl > .02 || ex > .02) && drip < .5){ gLie = smoothstep(.62, .80, gN.y); if (gLie > .02) spots(dx, dy); }
if (fl > .02 && drip < .5){ // what lies on it
  vec4 f = lay(LF, SF); float t = smoothstep(.30, .70, fl + (f.a - relief) * .55);
  if (t > .02){ float big = .74 + .52 * n31(vW * .6 + 7.); c = mix(c, f * vec4(vec3(big), 1.), t); bump = mix(bump, layN(LF, SF, r1) * 1.25, t); ra = mix(ra, r1, t); relief = mix(relief, f.a, t); cal *= 1. - t; }
}
#ifndef FLOW
if (ex > .02 && drip < .5){
  vec4 f = lay(LE, SE); float up = LE == 5. ? mix(.75, 1., smoothstep(.1, .6, gN.y)) : smoothstep(.60, .86, gN.y), t = smoothstep(.36, .66, ex * up + (f.a - relief) * .5); // (moss grows on a wall, loose stones do not lie on one)
  if (t > .02){ c = mix(c, f, t); bump = mix(bump, layN(LE, SE, r1) * 1.2, t); ra = mix(ra, r1, t); relief = mix(relief, f.a, t); }
}
#endif
c.rgb *= tint;
if (cal > .02){ // what water has left there
  vec3 b; float r, v, h; vec3 k = calcite(gp, far, b, r, v, h); k = mix(vec3(dot(k, vec3(.33))), k, uDrip.x * .6 + .4) * uDrip * .62;
  c.rgb = mix(c.rgb, k, cal); bump = mix(bump, b, cal); ra = mix(ra, vec2(r, v), cal); relief = mix(relief, h, cal); gSoft = cal;
}
{ // what no picture has: how the stone changes over the metres, where iron has run out of it
  vec4 g = grit(gp, .31); float v = g.r, grey = dot(c.rgb, vec3(.33)), iron = smoothstep(.58, .80, v * .55 + vSlow.z * .6) * (1. - .6 * fl) * (1. - cal);
  c.rgb = mix(vec3(grey), c.rgb, .72 + .5 * vSlow.y) * mix(vec3(.80, .84, .88), vec3(1.18, 1.11, 1.01), smoothstep(.28, .72, v)); c.rgb = mix(c.rgb, grey * vec3(1.55, .88, .46), iron * .4); bump -= g.gba * .10 * (1. - .5 * fl);
}
c.rgb *= .84 + .30 * vSlow.x;
// water: a film where bake.py says so, thicker in the low places; it runs
float run = n31(vec3(vW.x * 4.3, vW.y * .5 + uTime * .16 * step(abs(gN.y), .7), vW.z * 4.3));
gWet = clamp(vMix.w * 1.1 * uWetK - .14 + (run - .5) * .8 - (relief - .5) * .8, 0., 1.) * (1. - gSoft * smoothstep(.72, .56, run)); // (down the flowstone in threads)
float under = smoothstep(.05, -.12, vW.y - uWater);
gWet = max(gWet, max(under, smoothstep(.55, 0., vW.y - uWater) * .9));
gWet = smoothstep(.2, .7, gWet);
gCav = ra.y;
// what stands up out of the stone keeps the lamp off what lies behind it
gSun = 1.;
if (far < 12. && cal < .5){
  float SH = SD;
  vec3 l = normalize(uLampPos - vW); vec2 lt = side(l, gAx.x); float ln = max(dot(l, gN), .02), h0 = textureGrad(tDC, vec3(g2.a * SH, LD), g2.ax * SH, g2.ay * SH).a, o = 0.;
  float q = length(lt) + 1e-3; lt /= q;
  for (int i = 1; i <= 3; i++){ float e = float(i) * .014; o = max(o, (textureGrad(tDC, vec3((g2.a + lt * e) * SH, LD), g2.ax * SH, g2.ay * SH).a - h0) * .075 - e * ln / q); }
  gSun = 1. - clamp(o * 55., 0., .6) * (1. - fl) * (1. - smoothstep(6., 12., far));
}
c.rgb = pow(max(c.rgb, 0.), vec3(1. + .35 * gWet * (1. - .6 * gSoft))) * (1. - .28 * gWet * (1. - .6 * gSoft));
gGore = gore(vW, gN, 1. - relief);
c.rgb = mix(c.rgb, mix(vec3(.016, .0024, .0018), vec3(.030, .0008, .0006), gGore.y) * (1.35 - .6 * gGore.x), smoothstep(0., .7, gGore.x) * .98); bump *= 1. - .62 * gGore.x; gCav = mix(gCav, 1., gGore.x * .6);
diffuseColor.rgb = c.rgb;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(clamp(mix(max(ra.x, .6), mix(.24 + ra.x * .3, .42 + ra.x * .3, gSoft), gWet), .2, 1.), mix(.5, .1, gGore.y), gGore.x);')
      .replace('#include <normal_fragment_begin>', 'vec3 geo = normalize(mat3(viewMatrix) * gN); vec3 normal = geo; vec3 nonPerturbedNormal = geo;')
      .replace('#include <normal_fragment_maps>', '{ vec3 b = bump * (1. - .3 * gWet); b -= gN * dot(b, gN); normal = normalize(mat3(viewMatrix) * normalize(gN + b)); }')
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `#include <lights_fragment_begin>
{
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  float ao = vLight.a * mix(.35, 1., gCav);
  vec3 baked = vLight.rgb * vLight.rgb * 4. * (.72 + .28 * clamp(dot(wn, gN), 0., 1.)) * mix(1., gCav, .6);
  vec3 b = bounce(vW, wn) * mix(ao, 1., .06);
  irradiance = (baked + b) * PI;
  #if defined( RE_IndirectSpecular )
    float fr = pow(1. - saturate(dot(normal, geometryViewDir)), 4.);
    radiance += (baked + b) * (.35 + 1.2 * fr) * (1. - roughnessFactor);
  #endif
  // where stone is no thicker than a finger, a little light comes through
  float thin = vK.y;
  if (thin > .2){
    vec3 d = uLampPos - vW; float q = dot(d, d); vec3 l = d / sqrt(q);
    float cone = smoothstep(.72, .93, dot(-l, uLampDir));
    vec3 V = normalize(cameraPosition - vW);
    float back = pow(saturate(dot(V, -normalize(l + gN * .35))), 2.2) * .9 + saturate(-dot(gN, l) * .6 + .4) * .32;
    reflectedLight.directDiffuse += uLampCol * cone * back * thin * thin / (q + 2.6) * vec3(1., .62, .36) * (.1 + c.rgb) * .22;
  }
}`,
      )
      .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= gSun * mix(1., gCav, .7) * mix(1., vLight.a, .35); reflectedLight.directSpecular *= gSun * mix(1., gCav, .8);');
  };
  m.customProgramCacheKey = () => `rock:${JSON.stringify(m.defines)}`;
  m.userData.uniforms = u;
  return m;
}

/** selenite: glass with milk in it. One sees through it, but not far; its faces are ribbed the way it grew */
export function crystalMaterial(tier) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.1, metalness: 0, ior: 1.52, specularIntensity: 1, transmission: tier.glass ? 1 : 0, thickness: 0.35, attenuationColor: new THREE.Color(0.86, 0.9, 0.86), attenuationDistance: 1.4 });
  m.name = 'crystal';
  if (!tier.glass) m.defines.SOLID = 1;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aThin;\nattribute vec4 aLight, aMix, aKind;\nvarying vec4 vLight; varying vec3 vW, vN; flat varying vec3 vAx;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = aLight; vAx = aMix.xyz * 2. - 1. + (vec3(aKind.y, aThin * .5 + .5, aMix.w) * vec3(255., 254., 255.) - vec3(128., 127., 128.)) / 32385.; vW = position; vN = normal.xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vLight; varying vec3 vW, vN; flat varying vec3 vAx; uniform vec3 uLampPos, uLampDir, uLampCol; uniform float uTime;\n#ifdef SOLID\n#define SEEN .5\n#else\n#define SEEN 1.\n#endif\n${NOISE}\n${AMBIENT}\nfloat clear, veil, dirt, rib;`)
      .replace('#include <normal_fragment_begin>', '')
      .replace('#include <map_fragment>', /* glsl */ `
  vec3 gN = normalize(vN), ax = normalize(vAx), ac = normalize(cross(ax, gN) + 1e-5);
  float id = floor(fract(dot(floor(ax * 60. + .5), vec3(.137, .391, .713))) * 200.), along = dot(vW, ax), across = dot(vW, ac), far = length(vViewPosition);
  // ribs along the way it grew, finer and finer; breaks across them
  float e = .0012, fine = 1. - smoothstep(2., 9., far);
  #define RIB(x) (n31(vec3((x) * 38., along * .35, id)) * .55 + n31(vec3((x) * 150., along * .9, id + 3.)) * .30 * fine)
  float flank = 1. - smoothstep(.05, .14, abs(dot(gN, ax))); rib = mix(.4, RIB(across), flank); float slope = flank * (RIB(across + e) - RIB(across)) / e;
  vec3 etch = (vec3(n31(vW * 41.), n31(vW * 41. + 9.), n31(vW * 41. + 17.)) - .5) * .34 * fine;
  vec3 wn = normalize(gN + etch - gN * dot(etch, gN) - ac * slope * .0062 + (vec3(n31(vW * 2.3), n31(vW * 2.3 + 9.), n31(vW * 2.3 + 17.)) - .5) * .05);
  vec3 normal = normalize(mat3(viewMatrix) * wn), nonPerturbedNormal = normalize(mat3(viewMatrix) * gN);
  // what one sees lies inside it, not on the face: milk, old breaks, moved by where one stands
  vec3 into = refract(normalize(vW - cameraPosition), wn, .66);
  veil = 0.; float th = 1.;
  for (int i = 0; i < 4; i++){ vec3 q = vW + into * (.03 + .075 * float(i)); float a = dot(q, ax), b = dot(q, ac), c = dot(q, cross(ax, ac));
    float m = smoothstep(.50, .86, n31(vec3(b * 7., a * .55, c * 7. + id)) * .6 + n31(vec3(b * 24., a * 1.6, c * 24. + id)) * .4);
    float y = a * (.7 + .5 * fract(id * .37)) + (b + c) * .55 + id; float cr = (1. - smoothstep(.0, .035, abs(fract(y) - .5))) * step(.55, h31(vec3(floor(y), id, 2.)));
    veil += th * (m * .55 + cr * .35); th *= .72; }
  veil = clamp(veil * .75, 0., 1.);
  float worn = n31(vW * 17.) * .55 + n31(vW * 53.) * .45; // its skin is old: etched, chalky, clay in the ribs
  dirt = smoothstep(.42, .78, n31(vW * 1.1 + 5.) * .55 + n31(vW * 9.) * .25 + (1. - rib) * .16 + max(gN.y, 0.) * .2);
  clear = (1. - veil * .85) * (1. - dirt * .8) * .78;
  diffuseColor.rgb = mix(mix(vec3(.44, .41, .36), vec3(.70, .67, .61), veil), vec3(.25, .18, .12), dirt * .85) * (.62 + .62 * worn);
  #ifdef SOLID
    diffuseColor.rgb *= .72 - clear * .78;
  #endif`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(.20 + .22 * rib * rib + .55 * dirt + .34 * worn * worn, .2, 1.);')
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `#include <lights_fragment_begin>
{
  vec3 b = vLight.rgb * vLight.rgb * 4. + bounce(vW, wn) * mix(vLight.a, 1., .2);
  irradiance = b * PI;
  float fr = pow(1. - saturate(dot(normal, geometryViewDir)), 4.); radiance += b * (.25 + 1.1 * fr) * (1. - roughnessFactor);
  vec3 d = uLampPos - vW; float q = dot(d, d); vec3 l = d / sqrt(q), V = normalize(cameraPosition - vW);
  float cone = smoothstep(.70, .94, dot(-l, uLampDir));
  // light runs along inside and comes out at the edges and through the milk
  vec3 inside = refract(-V, wn, .66);
  float glow = .05 + .45 * pow(saturate(dot(inside, l) * .5 + .5), 3.) + .75 * pow(1. - saturate(dot(V, gN)), 2.5); glow *= (.45 + 1.4 * veil) * (1. - .8 * dirt);
  vec3 warm = mix(vec3(1., .84, .66), vec3(.95, .98, 1.), veil);
  reflectedLight.directDiffuse += (uLampCol * cone / (q + 3.2) * .19 + bounce(vW + inside * .8, -inside) * .7) * glow * warm * SEEN;
  #ifdef SOLID
    // nothing is drawn behind it here, so it is worked out what one would see in it: the rock a good way in, bent; planes it would split along, that catch the light; its edges
    vec3 bp = vW + refract(-V, gN, .66) * .9, bd = bp - V * .9 - uLampPos; float bq = dot(bd, bd), rk = n31(bp * 3.1) * .6 + n31(bp * 9.) * .4;
    vec3 back = mix(vec3(.045, .036, .028), vec3(.36, .30, .23), smoothstep(.25, .8, rk)) * (uLampCol * smoothstep(.72, .95, dot(bd / sqrt(bq), uLampDir)) / (bq + 3.2) * .2 + b * 1.1);
    float pl = flank * smoothstep(.64, .74, n31(vec3(dot(bp, ac) * 27., along * .12, id))) * (.4 + .6 * n31(vec3(along * 1.3, id, dot(bp, ac) * 4.)));
    reflectedLight.directDiffuse += back * (1. + 1.8 * pl) * clear * (1. - fr);
    reflectedLight.directSpecular += uLampCol * cone / (q + 3.2) * (.11 * pow(1. - saturate(dot(V, gN)), 3.) + .05 * pl * clear) * (1. - dirt);
  #endif
}`,
      )
      .replace('#include <transmission_fragment>', THREE.ShaderChunk.transmission_fragment.replace('material.transmission = transmission;', 'material.transmission = transmission * clear;'));
  };
  return m;
}
