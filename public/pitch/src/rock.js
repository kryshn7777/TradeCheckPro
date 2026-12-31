/**
 * PITCH - rock.js: what stone looks like. Seven scanned surfaces, laid on along the two sides a face turns to most (no stretching, no seams to hide), at three sizes:
 * the bed, the surface, the grain. Which of them lies where, how wet it is, how closed in it is and how much light finds its way there was worked out by bake.py.
 */
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

export const LAYERS = ['marble_cliff_05', 'rock_face_03', 'dark_rock_02', 'marble_cliff_01', 'rocky_trail', 'river_small_rocks', 'mossy_rock'];
const SIZE = [3.1, 3.4, 2.9, 2.6, 2.1, 1.5, 2.2]; // metres one picture covers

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

export async function loadStone(renderer, base, vendor, onStep) {
  const k = new KTX2Loader().setTranscoderPath(`${vendor}addons/libs/basis/`).detectSupport(renderer);
  let n = 0;
  const get = (f) => k.loadAsync(`${base}${f}.ktx2`).then((t) => (onStep?.(++n / (LAYERS.length * 2)), t));
  const [c, m] = await Promise.all(['c', 'n'].map((s) => Promise.all(LAYERS.map((l) => get(`${l}_${s}`)))));
  k.dispose();
  const out = { colour: stack(c), normal: stack(m) };
  out.colour.anisotropy = out.normal.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return out;
}

/** shared by everything in the cave: the lamp, its light coming back off the rock, time */
export const shared = {
  uTime: { value: 0 },
  uLampPos: { value: new THREE.Vector3() },
  uLampDir: { value: new THREE.Vector3(0, 0, -1) },
  uLampCol: { value: new THREE.Color() },
  uBounceP: { value: new THREE.Vector3() },
  uBounceC: { value: new THREE.Color() },
  uShy: { value: new THREE.Vector4() }, // the glow-worms go dark where the Mason passes
};

const NOISE = /* glsl */ `
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n31(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`;

/** light that is not the lamp's own beam: baked + what the beam throws back off the rock it hits */
const AMBIENT = /* glsl */ `
uniform vec3 uBounceP, uBounceC;
vec3 bounce(vec3 p, vec3 n){
  vec3 d = uBounceP - p; float r = dot(d, d); d /= sqrt(r + 1e-4);
  float w = dot(n, d) * .5 + .5;
  return uBounceC * (w * w * .85 + .15) / (r + 2.2);
}`;

// a lamp has a size, and an eye closes: light does not grow without end as things come near it
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace('1.0 / max( pow( lightDistance, decayExponent ), 0.01 )', '1.0 / ( pow( lightDistance, decayExponent ) + 3.2 )');

export function rockMaterial(stone, room, tier) {
  const L = room.look;
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.name = `rock:${room.id}`;
  const u = {
    ...shared,
    tC: { value: stone.colour },
    tN: { value: stone.normal },
    uTint: { value: new THREE.Vector3(...L.tint) },
    uWetK: { value: { throat: 0.5, sump: 0.7, pitch: 0.8, crystal: 0.75 }[room.id] ?? 0.9 },
    uDrip: { value: new THREE.Vector3(...({ throat: [0.4, 0.42, 0.44], sump: [0.5, 0.54, 0.56], pitch: [0.62, 0.66, 0.68], glow: [0.62, 0.68, 0.7] }[room.id] || [1, 1, 1])) },
    uWater: { value: room.water ? room.water.y : -1e4 },
  };
  m.defines = { LA: `${L.a}.`, LB: `${L.b}.`, LF: `${L.floor}.`, LE: `${L.extra}.`, SA: (1 / SIZE[L.a]).toFixed(4), SB: (1 / SIZE[L.b]).toFixed(4), SF: (1 / SIZE[L.floor]).toFixed(4), SE: (1 / SIZE[L.extra]).toFixed(4), ...(tier.grain ? { GRAIN: 1 } : {}) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aLight, aMix, aKind;\nvarying vec4 vLight, vMix;\nvarying vec3 vW, vN; varying vec2 vK;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = aLight; vMix = aMix; vW = position; vN = normal.xyz; vK = vec2(aKind.x * 255. / 64., aThin);')
      .replace('attribute vec4 aLight', 'attribute float aThin;\nattribute vec4 aLight');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray tC, tN;
uniform vec3 uTint, uLampPos, uLampDir, uLampCol;
uniform float uTime, uWater, uWetK; uniform vec3 uDrip;
varying vec4 vLight, vMix; varying vec3 vW, vN; varying vec2 vK;
${NOISE}
${AMBIENT}
vec3 gN; vec3 gW; ivec2 gAx; float gWet; float gCav;
// two sides of three: the ones the face looks to most
struct Two { vec2 a, b, ax, ay, bx, by; float wa, wb; };
Two g2;
void two(vec3 p, vec3 n){
  vec3 dx = dFdx(p), dy = dFdy(p), a = abs(n);
  int i = a.x > a.y ? (a.x > a.z ? 0 : 2) : (a.y > a.z ? 1 : 2);
  int s = a.x < a.y ? (a.x < a.z ? 0 : 2) : (a.y < a.z ? 1 : 2);
  int j = 3 - i - s; if (i == s) j = (i + 1) % 3;
  gAx = ivec2(i, j);
  #define UV(v, k) (k == 0 ? (v).zy : k == 1 ? (v).xz : (v).xy)
  g2.a = UV(p, i); g2.ax = UV(dx, i); g2.ay = UV(dy, i);
  g2.b = UV(p, j) + 17.3; g2.bx = UV(dx, j); g2.by = UV(dy, j);
  float w0 = pow(clamp((a[i] - .5773) / (1. - .5773), 0., 1.), .125 * 6.), w1 = pow(clamp((a[j] - .5773) / (1. - .5773), 0., 1.), .125 * 6.);
  float t = w0 + w1 + 1e-4; g2.wa = w0 / t; g2.wb = 1. - g2.wa;
}
vec4 col(float l, float s){
  vec4 c = vec4(0);
  if (g2.wa > .02) c += g2.wa * textureGrad(tC, vec3(g2.a * s, l), g2.ax * s, g2.ay * s);
  if (g2.wb > .02) c += g2.wb * textureGrad(tC, vec3(g2.b * s, l), g2.bx * s, g2.by * s);
  return c;
}
vec3 lift(vec2 t, int k, float f){ // a picture's own bumps, turned onto the side it lies on
  vec3 sg = sign(gN) + step(abs(gN), vec3(0));
  return k == 0 ? vec3(0, t.y, t.x) * f : k == 1 ? vec3(t.x, 0, t.y) * f : vec3(t.x, t.y, 0) * f;
}
// normal in xyz (what to add), roughness and closeness out
vec3 nrm(float l, float s, float f, out vec2 ra){
  vec3 n = vec3(0); ra = vec2(0);
  if (g2.wa > .02){ vec4 t = textureGrad(tN, vec3(g2.a * s, l), g2.ax * s, g2.ay * s); n += lift(t.xy * 2. - 1., gAx.x, f) * g2.wa; ra += t.zw * g2.wa; }
  if (g2.wb > .02){ vec4 t = textureGrad(tN, vec3(g2.b * s, l), g2.bx * s, g2.by * s); n += lift(t.xy * 2. - 1., gAx.y, f) * g2.wb; ra += t.zw * g2.wb; }
  return n;
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
gN = normalize(vN); gW = vW;
two(vW, gN);
float far = length(vViewPosition);
vec4 w = vec4(1. - vMix.x, vMix.x, 0., 0.);
float drip = step(1.5, vK.x);
// heights decide who is on top where two surfaces meet
vec4 cA = w.x > .02 ? col(LA, SA) : vec4(0), cB = w.y > .02 ? col(LB, SB) : vec4(0);
float hA = cA.a + w.x * 1.3, hB = cB.a + w.y * 1.3, m0 = max(hA, hB) - .22;
vec2 ab = max(vec2(hA, hB) - m0, 0.); ab /= ab.x + ab.y;
vec4 c = cA * ab.x + cB * ab.y;
float fl = vMix.y, ex = vMix.z;
vec2 ra, r1; vec3 bump = vec3(0); ra = vec2(0);
float closer = 1. - smoothstep(9., 22., far) * .55;
if (ab.x > .02){ bump += nrm(LA, SA, 1.15, r1) * ab.x; ra += r1 * ab.x; }
if (ab.y > .02){ bump += nrm(LB, SB, 1.15, r1) * ab.y; ra += r1 * ab.y; }
#ifdef DRIPSTONE_ROOM
#endif
if (fl > .02){
  vec4 f = col(LF, SF); float t = smoothstep(.28, .72, fl + (f.a - c.a) * .5);
  if (t > .02){ c = mix(c, f, t); bump = mix(bump, nrm(LF, SF, 1., r1), t); ra = mix(ra, r1, t); }
}
if (ex > .02){
  vec4 f = col(LE, SE); float up = smoothstep(-.3, .5, gN.y), t = smoothstep(.36, .66, ex * mix(.75, 1., up) + (f.a - c.a) * .45);
  if (t > .02){ c = mix(c, f, t); bump = mix(bump, nrm(LE, SE, 1., r1), t); ra = mix(ra, r1, t); }
}
if (drip > .5){ // flowstone: smooth, banded, cream to rust
  float s = 1. / 2.6; c = col(3., s); vec3 mean = textureLod(tC, vec3(.5, .5, 3.), 9.).rgb; c.rgb = mix(c.rgb, mean, .62); vec2 r2; bump = nrm(3., s, .55, r2) + nrm(3., s * 3.7, .35, r1); ra = r2 * vec2(.62, 1.);
  float band = n31(vec3(vW.xz * 2.1, vW.y * 7.)) * .6 + n31(vW * vec3(5., 19., 5.)) * .4;
  c.rgb = mix(c.rgb, vec3(dot(c.rgb, vec3(.33))), .45) * mix(vec3(1.34, 1.08, .80), vec3(1.55, 1.42, 1.22), band) * 1.12;
  c.rgb = mix(vec3(dot(c.rgb, vec3(.33))), c.rgb, uDrip.x) * uDrip; // in the dark rooms it is older and dirtier
}
// the bed: the same stone at a quarter of the size, so no picture is seen twice
vec4 big = col(LA, SA * .21); float bl = dot(big.rgb, vec3(.33));
c.rgb *= mix(1., clamp(bl * 3.4, .5, 1.7), .5 * (1. - drip));
c.rgb *= .8 + .42 * n31(vW * .37) ;
#ifdef GRAIN
if (far < 7.){ // the grain, up close
  vec2 r3; vec3 g = nrm(LA, SA * 6.3, 1., r3); float k = (1. - smoothstep(2.5, 7., far)) * (1. - .6 * drip);
  bump += g * .62 * k; ra.x = mix(ra.x, ra.x * (.7 + .6 * r3.x), k); c.rgb *= mix(1., .72 + r3.y * .4, k);
}
#endif
// water: a film where bake.py says so, thicker in the low places; it runs
float run = n31(vec3(vW.x * 5.3, vW.y * .7 + uTime * .22 * step(.4, abs(gN.y) < .7 ? 1. : 0.), vW.z * 5.3));
gWet = clamp(vMix.w * 1.25 * uWetK - .12 + (run - .5) * .55 - (c.a - .5) * .7, 0., 1.);
float under = smoothstep(.05, -.12, vW.y - uWater);
gWet = max(gWet, max(under, smoothstep(.55, 0., vW.y - uWater) * .9));
gWet = smoothstep(.12, .8, gWet);
gCav = ra.y;
c.rgb *= uTint;
c.rgb = pow(c.rgb, vec3(1. + .32 * gWet)) * (1. - .34 * gWet);
diffuseColor.rgb = c.rgb;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(mix(max(ra.x, .5) * 1.02, .25 + ra.x * .3, gWet), .16, 1.);')
      .replace('#include <normal_fragment_begin>', 'vec3 geo = normalize(mat3(viewMatrix) * gN); vec3 normal = geo; vec3 nonPerturbedNormal = geo;')
      .replace('#include <normal_fragment_maps>', '{ vec3 b = bump * (1. - .22 * gWet) * closer; b -= gN * dot(b, gN); normal = normalize(mat3(viewMatrix) * normalize(gN + b)); }')
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `#include <lights_fragment_begin>
{
  vec3 wn = inverseTransformDirection(normal, viewMatrix);
  float ao = vLight.a * mix(.55, 1., gCav);
  vec3 baked = vLight.rgb * vLight.rgb * 4. * (.72 + .28 * clamp(dot(wn, gN), 0., 1.)) * mix(1., gCav, .5);
  vec3 b = bounce(vW, wn) * mix(ao, 1., .12);
  irradiance = (baked + b) * PI;
  #if defined( RE_IndirectSpecular )
    float fr = pow(1. - saturate(dot(normal, geometryViewDir)), 4.);
    radiance += (baked + b) * (.35 + 1.2 * fr) * (1. - roughnessFactor);
  #endif
  // thin stone lets light through
  float thin = vK.y;
  if (thin > .2){
    vec3 d = uLampPos - vW; float q = dot(d, d); vec3 l = d / sqrt(q);
    float cone = smoothstep(.72, .93, dot(-l, uLampDir));
    vec3 V = normalize(cameraPosition - vW);
    float back = pow(saturate(dot(V, -normalize(l + gN * .35))), 2.2) * .9 + saturate(-dot(gN, l) * .6 + .4) * .32;
    reflectedLight.directDiffuse += uLampCol * cone * back * thin * thin / (q + 2.6) * vec3(1., .50, .22) * (.5 + c.rgb) * .55;
  }
}`,
      )
      .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= mix(1., gCav, .6) * mix(1., vLight.a, .25); reflectedLight.directSpecular *= mix(1., gCav, .7);');
  };
  m.customProgramCacheKey = () => `rock:${JSON.stringify(m.defines)}`;
  m.userData.uniforms = u;
  return m;
}

export function crystalMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xf3e6dc, roughness: 0.16, metalness: 0, ior: 1.52, specularIntensity: 1, clearcoat: 0.6, clearcoatRoughness: 0.06 });
  m.name = 'crystal';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aLight;\nvarying vec4 vLight; varying vec3 vW, vN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = aLight; vW = position; vN = normal.xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vLight; varying vec3 vW, vN; uniform vec3 uLampPos, uLampDir, uLampCol; uniform float uTime;\n${NOISE}\n${AMBIENT}`)
      .replace('#include <normal_fragment_begin>', 'vec3 wn = normalize(vN); vec3 normal = normalize(mat3(viewMatrix) * wn); vec3 nonPerturbedNormal = normal;')
      .replace('#include <map_fragment>', `vec3 ax = normalize(cross(vN, vec3(.31, .87, .38)) + 1e-4);
  float along = dot(vW, ax), across = dot(vW, normalize(cross(ax, vN) + 1e-4));
  // what one sees lies inside, not on the face: clouds and old cracks, moved by where one stands
  vec3 into = refract(normalize(vW - cameraPosition), normalize(vN), .66);
  vec3 q1 = vW + into * .10, q2 = vW + into * .34;
  float d1 = dot(q1, normalize(cross(ax, vN) + 1e-4)), d2 = dot(q2, normalize(cross(ax, vN) + 1e-4));
  float cloud = smoothstep(.15, .95, n31(vec3(d2 * 5., along * .8, 2.)) * .45 + n31(vec3(d1 * 21., along * 1.7, 8.)) * .25 + n31(q2 * 1.5) * .3);
  // a few flat breaks across it catch the light
  float crack = (1. - smoothstep(0., .012, abs(fract(along * 1.13 + d1 * .8 + n31(q1 * .9) * .5) - .5))) * step(.62, n31(vec3(floor(along * 1.13), ax.xy * 40.)));
  float grow = n31(vec3(across * 46., along * 1.3, 4.)) * .6 + n31(vec3(across * 120., along * 3., 9.)) * .4;
  float veil = clamp(cloud + crack * .5, 0., 1.);
  float dirt = smoothstep(.5, .75, n31(vW * 1.3 + 5.) * .7 + n31(vW * 11.) * .3);
  diffuseColor.rgb = mix(vec3(.060, .054, .047), vec3(.27, .25, .215), veil) * (.75 + .4 * grow); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.095, .058, .034), dirt * .65);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = .08 + .22 * grow * grow + .4 * dirt;')
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `#include <lights_fragment_begin>
{
  vec3 b = vLight.rgb * vLight.rgb * 4. + bounce(vW, wn) * vLight.a;
  irradiance = b * PI;
  vec3 d = uLampPos - vW; float q = dot(d, d); vec3 l = d / sqrt(q), V = normalize(cameraPosition - vW);
  float cone = smoothstep(.70, .94, dot(-l, uLampDir));
  // light runs along inside and comes out somewhere else
  vec3 inside = refract(-V, wn, .66);
  float glow = .03 + .34 * pow(saturate(dot(inside, l) * .5 + .5), 4.) + .22 * pow(1. - saturate(dot(V, wn)), 3.); glow *= (.18 + 1.0 * veil) * (1. - .7 * dirt);
  vec3 tint = mix(vec3(1., .72, .5), vec3(1., .93, .86), veil);
  reflectedLight.directDiffuse += uLampCol * cone * glow * tint / (q + 3.2) * .12;
  reflectedLight.directDiffuse += bounce(vW + inside * .8, -inside) * tint * (.06 + .16 * veil) * (1. - .7 * dirt);
}`,
      );
  };
  return m;
}
