/* THE LANTERN (ABYSSAL TETHER 3D) — render/skitterlingModel.js
 * THE SKITTERLINGS, ONE SPECIES (docs/abyssal-tether-3d/plans/SKITTERLINGS.md): the red, glossy cockroach model and its wet-chitin shader,
 * shared by both tiers so they are plainly the same animal:
 *
 *   swarm skitterlings   tiny (3.4 cm), ambient, harmless: sim/roaches.js + render/roachView.js, ONE InstancedMesh of the 27-triangle model
 *   hunter skitterlings  the big ones that bite (sim/skitter3d.js, unchanged): render/skitterlingView.js, the HUNTER model (LOD0, ~1,900
 *                        triangles) near, the swarm's 27-triangle model (LOD1) far, the same shader with the HUNTER define (rear-up / lunge)
 *
 * MODEL (1 unit long, +z forward, +y off the surface, origin at the middle of the body on the surface). Per vertex aRig = (part, weight,
 * tripod phase, side): part 0 carapace / 1 head (and cerci) / 2 + 0.1 * pair a leg (pair 0 front, 1 middle, 2 hind) / 3 antenna; weight 0 at
 * the root .. 1 at the tip; the alternating tripod L1 R2 L3 (phase 0) against R1 L2 R3 (phase PI); side -1 left / +1 right.
 * Per instance aAnim = (gait phase, speed 0..1 (< 0: a swarm smear, -1 fresh .. 0 gone), seed 0..1, antenna twitch 0..1); the HUNTER define
 * adds aPose = (rear 0..1: the front legs raised and pawing, antennae up; lunge 0..1: the legs flung out; glint 0..1: the faint red sheen
 * on the head, never eyes (the Mason's two red eyes stay its own); agitation 0..1: a shiver).
 * LOOK: the carried lantern only (the shared LOOK uniforms the lighting drives), a lacquered red with a hard glint, the wing-case seam, a lighter
 * pronotum, darker legs; the level's fog. No textures, no outlines, no banded shading (the realistic dark look: plain lit PBR only).
 */
import * as THREE from 'three';
import { LOOK } from './materials.js';
import { REL, REL_NAMES, RELIEF, reliefTexture } from './reliefMaps.js';
import { SSS } from './subsurface.js';

export const SWARM_TRIS = 27;

export const SKITTERLING_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aRig;   // part, weight, tripod phase, side
attribute vec4 aAnim;  // gait phase, speed (< 0 smear), seed, twitch
#ifdef HUNTER
attribute vec4 aPose;  // rear, lunge, glint, agitation
varying float vGlint;
varying vec3 vRx;
varying vec3 vRz;
#endif
uniform float uTime;
varying vec3 vN;
varying vec3 vW;
varying vec3 vObj;
varying vec4 vInfo;    // part, seed, smear 0..1 (1 fresh), weight
void main() {
  vec3 p = position;
  vec3 n = normal;
  float part = aRig.x;
  float w = aRig.y;
  float spd = clamp(aAnim.y, 0.0, 1.0);
  float smear = aAnim.y < 0.0 ? -aAnim.y : 0.0;
  float seed = aAnim.z;
  float tw = aAnim.w;
#ifdef HUNTER
  float rear = aPose.x;
  float lunge = aPose.y;
  vGlint = aPose.z;
#endif
  if (smear > 0.0) {
    // squished: flat, splayed, shrinking away as it dries
    float k = sqrt(smear);
    p.y *= 0.04;
    if (part > 2.5) p *= 0.0; // the antennae are gone
    else if (part > 1.5) p.xz *= 0.55; // the legs: a few stubs at the rim
    else if (part > 0.5) p.xz *= vec2(1.4, 0.72); // the head pressed into it
    else p.xz *= vec2(1.75, 1.35) * (1.0 + 0.22 * sin(p.z * 19.0 + p.x * 11.0 + seed * 30.0)); // an irregular splat
    p.xz *= k;
    n = vec3(0.0, 1.0, 0.0);
  } else {
    float ph = aAnim.x;
    if (part > 1.5 && part < 2.5) {
      // the tripod: a foot swings forward lifted, plants and pulls back
      float g = ph + aRig.z;
      float amp = 0.05 + 0.95 * spd;
      p.z += sin(g) * 0.16 * amp * w;
      p.y += max(0.0, cos(g)) * 0.07 * amp * w;
      p.x += sin(uTime * 23.0 + seed * 37.0 + aRig.z * 3.0) * 0.012 * (1.0 - spd) * w * tw; // a twitch at rest
#ifdef HUNTER
      float pair = floor((part - 2.0) * 10.0 + 0.5);
      if (pair < 0.5) {
        // the front pair rises and paws the air (the telegraph), then is thrown forward in the lunge
        p.y += rear * 0.42 * w + rear * sin(uTime * 26.0 + aRig.w * 1.7) * 0.06 * w;
        p.z += rear * 0.2 * w + lunge * 0.3 * w;
      } else {
        // the others brace back and out
        p.z -= (rear * 0.06 + lunge * 0.16) * w * pair;
        p.x += aRig.w * (rear * 0.05 + lunge * 0.08) * w;
      }
#endif
    } else if (part > 2.5) {
      // the antennae sweep and twitch (harder when it freezes)
      float a = sin(uTime * (5.0 + seed * 6.0) + seed * 21.0 + aRig.w) * (0.08 + 0.3 * tw) + sin(uTime * 17.0 + seed * 9.0) * 0.08 * tw;
      p.x += a * w * w * 0.8;
      p.y += sin(uTime * 7.3 + seed * 13.0 + aRig.w * 2.0) * 0.06 * tw * w;
#ifdef HUNTER
      p.y += rear * 0.3 * w;
      p.x += aRig.w * rear * 0.12 * w;
#endif
    } else {
#ifdef HUNTER
      if (part > 0.15 && part < 0.5) { // the back breathes, a wave down its plates
        float br = sin(uTime * (4.0 + 7.0 * aPose.w) + p.z * 9.0 + seed * 19.0) * 0.045;
        p.x *= 1.0 + br;
        p.y = 0.05 + (p.y - 0.05) * (1.0 + br * 1.6);
      } else if (part > 1.1 && part < 1.25 && p.z > 0.0) { // the jaws work, hard before it leaps
        p.x *= 1.0 + (0.16 + 0.5 * rear) * sin(uTime * (7.0 + 16.0 * rear) + seed * 11.0) * smoothstep(0.54, 0.64, p.z);
      }
#endif
      p.y *= 1.0 + sin(ph * 2.0) * 0.06 * spd; // the body bobs as it runs
#ifdef HUNTER
      p.x += sin(uTime * 41.0 + p.z * 9.0 + seed * 17.0) * 0.008 * aPose.w; // the shiver
#endif
    }
  }
  vObj = p;
  vInfo = vec4(part, seed, smear, w);
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
#ifdef HUNTER
  vRx = normalize((modelMatrix * instanceMatrix[0]).xyz);
  vRz = normalize((modelMatrix * instanceMatrix[2]).xyz);
#endif
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const SKITTERLING_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uLanternW;
uniform vec4 uLanternC;
uniform vec2 uLanternR;
uniform vec3 uAmb;
varying vec3 vN;
varying vec3 vW;
varying vec3 vObj;
varying vec4 vInfo;
#ifdef HUNTER
varying float vGlint;
varying vec3 vRx;
varying vec3 vRz;
uniform highp sampler2DArray uRelief;
uniform vec4 uRelK;
#endif
uniform vec4 uSssK;
#ifdef HUNTER
#define SPEC_K 0.42
#else
#define SPEC_K 0.16
#endif
void main() {
  float part = vInfo.x;
  float seed = vInfo.y;
  float smear = vInfo.z;
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  // albedo: a lacquered red, darker legs, a lighter pronotum behind the head, a dark seam down the wing cases
#ifdef HUNTER
  vec3 red = mix(vec3(0.17, 0.012, 0.008), vec3(0.27, 0.022, 0.011), seed); // the big ones: old blood under lacquer
#else
  vec3 red = mix(vec3(0.40, 0.030, 0.018), vec3(0.62, 0.075, 0.030), seed);
#endif
  vec3 alb = red;
  float gloss = 1.0;
  if (part > 1.5) {
    alb = red * vec3(0.45, 0.32, 0.30);
    gloss = 0.25;
#ifdef HUNTER
    if (part < 2.5) { // legs: dark at the joints, amber where the shell is thin
      alb = mix(red * vec3(0.32, 0.22, 0.22), red * vec3(0.9, 1.3, 1.1) + vec3(0.012, 0.005, 0.0), smoothstep(0.05, 0.3, vInfo.w) * (1.0 - smoothstep(0.34, 0.42, vInfo.w)) + smoothstep(0.75, 1.0, vInfo.w) * 0.7);
      gloss = 0.6;
    }
#endif
  } else if (part > 0.5) {
    alb = red * 0.55;
#ifdef HUNTER
    if (part > 1.25) { // the eyes: black glass
      alb = vec3(0.006, 0.004, 0.004);
      gloss = 1.7;
    } else if (part > 1.1) alb = mix(red * 0.5, vec3(0.03, 0.012, 0.01), smoothstep(0.56, 0.64, vObj.z));
  } else if (part > 0.15) { // the back under the wing cases: wet plates, pale skin between them
    alb = mix(red * vec3(0.62, 0.5, 0.5), vec3(0.3, 0.13, 0.085), smoothstep(0.35, 0.9, vInfo.w));
    gloss = 1.35;
  } else if (part > 0.05) { // a wing case: thinner and browner to its ragged end, veined
    float vv = abs(fract((abs(vObj.x) + vObj.z * 0.12) * 26.0) - 0.5);
    alb = mix(red * 1.05, red * vec3(0.75, 1.15, 0.8) + vec3(0.018, 0.007, 0.0), smoothstep(0.1, -0.5, vObj.z));
    alb *= 0.72 + 0.28 * smoothstep(0.06, 0.2, vv);
    gloss = 0.95;
#endif
  } else {
    float pron = smoothstep(0.16, 0.22, vObj.z);
    alb = mix(alb, red * vec3(1.15, 1.25, 1.1) + vec3(0.03, 0.006, 0.0), pron);
    alb *= mix(1.0, 0.45, (1.0 - smoothstep(0.0, 0.025, abs(vObj.x))) * (1.0 - pron));
#ifdef HUNTER
    alb *= mix(1.0, 0.5, 1.0 - smoothstep(0.0, 0.012, abs(vObj.z - 0.17))); // the pronotum's rim over the wing cases
#endif
  }
  if (smear > 0.0) {
    alb = vec3(0.16, 0.012, 0.008);
    gloss = 0.7;
  }
#ifdef HUNTER
  // the shell's own normal, wear and roughness map (reliefMaps.js, the chitin layer), laid over the back in the model's space
  if (uRelK.x > 0.0) {
    // long veins down a wing case, fine pits on the shield and the plates, next to nothing on a leg
    bool wing = part > 0.05 && part < 0.15;
    vec2 ruv = vObj.xz * (wing ? vec2(11.0, 1.3) : vec2(7.5, 6.5)) + seed * 3.7;
    vec4 rh = texture(uRelief, vec3(ruv, ${REL.CHITIN}.0));
    vec3 rr = texture(uRelief, vec3(ruv, ${REL.CHITIN + REL_NAMES.length}.0)).rgb;
    float rk = min(uRelK.x, 1.0) * (1.0 - smoothstep(5.0, 11.0, distance(cameraPosition, vW))) * (part > 0.5 ? 0.25 : wing ? 0.75 : 0.6);
    vec2 rs = (rh.rg * 2.0 - 1.0) * 0.9 * rk;
    vec3 up = N - vRx * rs.x - vRz * rs.y;
    N = normalize(mix(N, normalize(up), smoothstep(0.05, 0.45, abs(dot(N, cross(vRz, vRx))))));
    alb *= mix(1.0, (0.45 + 0.75 * rh.b) * (1.0 - 0.45 * rh.a), rk);
    gloss *= mix(1.0, clamp(1.75 - 1.6 * rr.g, 0.15, 1.5) * rr.r, rk);
  }
#endif
  vec3 V = normalize(cameraPosition - vW);
  vec3 col = alb * uAmb;
  vec3 Lv = uLanternW - vW;
  float d = length(Lv);
  if (d < uLanternR.x) {
    vec3 l = Lv / max(d, 1e-3);
    float at = pow2(saturate(1.0 - pow4(d / uLanternR.x))) / max(pow(d, uLanternR.y), 0.01);
    float nl = dot(N, l);
#ifdef HUNTER
    float wrap = saturate((nl + 0.12) / 1.12) * mix(0.4, 1.0, smoothstep(0.0, 0.09, vObj.y)); // modelled, not lit from inside; dark where it hugs the wall
#else
    float wrap = saturate((nl + 0.35) / 1.35);
#endif
    vec3 H = normalize(l + V);
    float nh = saturate(dot(N, H));
    float spec = pow(nh, 70.0) * 2.2 + pow(nh, 12.0) * 0.12; // a hard chitin glint over a soft sheen
    float rim = pow(1.0 - saturate(dot(N, V)), 4.0) * 0.35;
    vec3 Lc = uLanternC.rgb * at;
#ifdef HUNTER
    Lc /= 1.0 + 0.13 * max(Lc.r, max(Lc.g, Lc.b)); // arm's length from the lamp a red shell would burn out to orange
#endif
    col += alb * Lc * wrap * RECIPROCAL_PI;
    // thin shell with the lantern behind it: legs, feelers and the ends of the wing cases light up amber (subsurface.js)
    if (uSssK.x > 0.0 && smear <= 0.0) {
      float thin = part > 1.5 ? 1.0 : part > 0.5 ? 0.25 : part > 0.05 && part < 0.15 ? mix(0.35, 0.9, smoothstep(0.1, -0.45, vObj.z)) : 0.22;
      float thru = saturate(dot(V, -normalize(l + N * 0.3)));
      col += Lc * vec3(0.5, 0.075, 0.016) * (thin * (0.35 * saturate(-nl) + 1.1 * thru * thru * thru) * uSssK.x * RECIPROCAL_PI);
    }
    col += Lc * (spec * gloss * saturate(nl * 4.0) + rim * gloss * 0.25) * vec3(1.0, 0.86, 0.72) * SPEC_K;
  }
#ifdef HUNTER
  // a faint wet red sheen on the head and the front of the shield when it hunts: a glint, not eyes
  float hg = (part > 0.5 && part < 1.5 && vObj.z > 0.3) ? 1.0 : smoothstep(0.3, 0.46, vObj.z) * (part < 0.5 ? 0.5 : 0.0);
  col += vec3(0.11, 0.006, 0.003) * vGlint * hg * pow(1.0 - saturate(dot(N, V)), 1.5);
#endif
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/** The species material. `hunter`: the HUNTER define (aPose: rear-up, lunge, glint, shiver). No toon, no outline. */
export function makeSkitterlingMaterial(hunter = false, amb = null) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uAmb: { value: amb || new THREE.Color(0.05, 0.035, 0.03) } }]);
  // the shared lantern uniforms (driven by the lighting each frame), by reference
  uniforms.uLanternW = LOOK.uLanternW;
  uniforms.uLanternC = LOOK.uLanternC;
  uniforms.uLanternR = LOOK.uLanternR;
  uniforms.uSssK = SSS.uSssK;
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: SKITTERLING_VERT, fragmentShader: SKITTERLING_FRAG, fog: true, side: THREE.DoubleSide });
  if (hunter) {
    mat.defines = { HUNTER: '' };
    uniforms.uRelief = RELIEF.uRelief;
    uniforms.uRelK = RELIEF.uRelK;
    RELIEF.uRelief.value = reliefTexture();
  }
  mat.userData.noLook = true;
  return mat;
}

function builder() {
  const P = [];
  const Nn = [];
  const R = [];
  const idx = [];
  const add = (x, y, z, nx, ny, nz, part, w, ph, side) => {
    P.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    Nn.push(nx / l, ny / l, nz / l);
    R.push(part, w, ph, side);
    return P.length / 3 - 1;
  };
  const geo = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
    g.setAttribute('aRig', new THREE.Float32BufferAttribute(R, 4));
    g.setIndex(idx);
    return g;
  };
  return { add, idx, geo };
}

/** The tripod: L1 R2 L3 move together (phase 0), R1 L2 R3 against them (phase PI). pair 0 front, 1 middle, 2 hind; side -1 / +1. */
export function tripodPhase(pair, side) {
  return (pair % 2 === 0) === side < 0 ? 0 : Math.PI;
}

/** The swarm skitterling (and the hunter's far LOD): 27 triangles, 1 unit long. */
export function buildSwarmGeometry() {
  const { add, idx, geo } = builder();
  // carapace: an 8-point oval base (a = 0.5 along z, b = 0.27 across) tented to a spine ridge (front and back ridge points)
  const A = 0.5;
  const Bw = 0.27;
  const Hh = 0.2;
  const ring = [];
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2; // 0 = front
    const x = Math.sin(t) * Bw;
    const z = Math.cos(t) * A - 0.04;
    ring.push(add(x, 0.03, z, x / (Bw * Bw), 0.6, (z + 0.04) / (A * A), 0, 0, 0, 0));
  }
  const rf = add(0, Hh, 0.16, 0, 1, 0.25, 0, 0, 0, 0);
  const rb = add(0, Hh * 0.92, -0.22, 0, 1, -0.3, 0, 0, 0, 0);
  // ring 0 front, 1 front-right ... 4 back ... 7 front-left; the front ridge point owns 7,0,1,2 and 6..; the back one 2..6
  const front = [6, 7, 0, 1, 2];
  for (let k = 0; k < front.length - 1; k++) idx.push(rf, ring[front[k]], ring[front[k + 1]]);
  const back = [2, 3, 4, 5, 6];
  for (let k = 0; k < back.length - 1; k++) idx.push(rb, ring[back[k]], ring[back[k + 1]]);
  idx.push(rf, ring[2], rb); // the ridge's two sides
  idx.push(rf, rb, ring[6]);
  // head: a small blunt wedge under the front of the shield
  const h0 = add(0, 0.11, 0.62, 0, 0.6, 1, 1, 0, 0, 0);
  const h1 = add(-0.11, 0.03, 0.47, -1, 0.4, 0.4, 1, 0, 0, 0);
  const h2 = add(0.11, 0.03, 0.47, 1, 0.4, 0.4, 1, 0, 0, 0);
  const h3 = add(0, 0.02, 0.66, 0, -0.2, 1, 1, 0, 0, 0);
  idx.push(h0, h1, h2, h0, h3, h1, h0, h2, h3);
  // legs: 3 pairs of thin quads, hip -> foot, splayed
  const legs = [
    // z hip, foot dx, foot dz
    [0.24, 0.4, 0.3],
    [0.04, 0.5, -0.1],
    [-0.16, 0.48, -0.56],
  ];
  for (let j = 0; j < 3; j++) {
    for (const side of [-1, 1]) {
      const [zh, fx, fz] = legs[j];
      const ph = tripodPhase(j, side);
      const part = 2 + j * 0.1;
      const hx = side * 0.16;
      const tx = side * fx;
      const tz = zh + fz;
      // the quad's width across the leg's direction
      const dx = tx - hx;
      const dz = tz - zh;
      const l = Math.hypot(dx, dz);
      const wx = (-dz / l) * 0.025;
      const wz = (dx / l) * 0.025;
      const a = add(hx - wx, 0.06, zh - wz, 0, 1, 0, part, 0, ph, side);
      const b = add(hx + wx, 0.06, zh + wz, 0, 1, 0, part, 0, ph, side);
      const c = add(tx + wx * 0.4, 0.0, tz + wz * 0.4, 0, 1, 0, part, 1, ph, side);
      const d = add(tx - wx * 0.4, 0.0, tz - wz * 0.4, 0, 1, 0, part, 1, ph, side);
      if (side > 0) idx.push(a, b, c, a, c, d);
      else idx.push(a, c, b, a, d, c);
    }
  }
  // antennae: one long thin triangle each, from the head forward and out, longer than the body
  for (const side of [-1, 1]) {
    const a = add(side * 0.035, 0.08, 0.62, 0, 1, 0, 3, 0, 0, side);
    const b = add(side * 0.06, 0.08, 0.6, 0, 1, 0, 3, 0, 0, side);
    const c = add(side * 0.3, 0.14, 1.3, 0, 1, 0, 3, 1, 0, side);
    if (side > 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  }
  return geo();
}

// the hunter's legs: hip, knee (femur end), foot, per pair (right side; x mirrored for the left). Front short and forward, hind long and back.
export const HUNTER_LEGS = [
  { hip: [0.13, 0.06, 0.24], knee: [0.3, 0.15, 0.36], foot: [0.42, 0.0, 0.56] },
  { hip: [0.15, 0.06, 0.05], knee: [0.38, 0.17, 0.07], foot: [0.58, 0.0, -0.1] },
  { hip: [0.14, 0.06, -0.14], knee: [0.36, 0.18, -0.34], foot: [0.56, 0.0, -0.78] },
];

/**
 * The hunter skitterling, LOD0 (about 1,900 triangles, 1 unit long; three live at once at most): a starved cockroach. A flared shield over a head that hangs
 * under it, black eyes, jaws and feelers; two wing cases laid one over the other, ragged, the left one half torn off a wet segmented back that breathes;
 * six legs of thigh, shin and foot, the shins set with thorns; whips for antennae; two cerci.
 * aRig.x inside a part tells the shader what it is: 0 shield, 0.1 wing case, 0.2 the back under it (weight 1 = the skin between two plates),
 * 1 head, 1.2 jaws, feelers and cerci, 1.3 eyes, 2.x legs, 3 antennae.
 */
export function buildHunterGeometry() {
  const { add, idx, geo } = builder();
  const ring = (n, f) => Array.from({ length: n }, (_, k) => f(k, (k / n) * Math.PI * 2));
  /** Rows of vertex ids -> quads (closed round the row, or an open sheet). */
  const skin = (rows, closed = true) => {
    for (let i = 0; i + 1 < rows.length; i++) {
      const p = rows[i];
      const q = rows[i + 1];
      const n = closed ? p.length : p.length - 1;
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % p.length;
        idx.push(p[k], p[k1], q[k1], p[k], q[k1], q[k]);
      }
    }
  };
  /** A tapering limb through `pts`, radii `rad`, weights `wt` (0 root .. 1 tip), closed at its end. */
  const limb = (pts, rad, wt, sides, part, ph, side) => {
    const rows = pts.map((c, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const u = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize();
      const v = new THREE.Vector3().crossVectors(d, u);
      return ring(sides, (_, t) => {
        const x = u.x * Math.cos(t) + v.x * Math.sin(t);
        const y = u.y * Math.cos(t) + v.y * Math.sin(t);
        const z = u.z * Math.cos(t) + v.z * Math.sin(t);
        return add(c[0] + x * rad[i], c[1] + y * rad[i], c[2] + z * rad[i], x, y, z, part, wt[i], ph, side);
      });
    });
    skin(rows);
    const e = rows[rows.length - 1];
    for (let k = 1; k + 1 < e.length; k++) idx.push(e[0], e[k], e[k + 1]);
  };
  const thorn = (c, d, l, w, part, ph, side) => {
    const o = new THREE.Vector3(...d).normalize();
    const x = new THREE.Vector3(o.z, 0, -o.x).normalize().multiplyScalar(w);
    const b = [
      [c[0] + x.x, c[1], c[2] + x.z],
      [c[0] - x.x, c[1], c[2] - x.z],
      [c[0], c[1] + w * 1.4, c[2]],
    ].map((q) => add(q[0], q[1], q[2], q[0] - c[0], q[1] - c[1] + 0.001, q[2] - c[2], part[0], part[1], ph, side));
    const t = add(c[0] + o.x * l, c[1] + o.y * l, c[2] + o.z * l, o.x, o.y, o.z, part[0], part[1], ph, side);
    idx.push(b[0], b[1], t, b[1], b[2], t, b[2], b[0], t);
  };

  // the back: nine plates, each one's edge over the next, narrowing to the tail; flat below
  const N = 18;
  const wide = (u) => 0.225 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * u)), 0.55) * (1 - 0.28 * u);
  const rows = [];
  const plates = 9;
  for (let i = 0; i <= plates; i++) {
    const u = i / plates;
    const z = 0.26 - 0.82 * u;
    const w = i === plates ? 0.035 : wide(u);
    const h = i === plates ? 0.02 : 0.085 * (1 - 0.35 * u);
    for (const lip of i === 0 ? [0] : i === plates ? [1] : [1, 0]) {
      // (lip 1: the edge of the plate before; lip 0: the soft skin it covers)
      const g = lip ? 1.07 : 0.93;
      rows.push(
        ring(N, (_, t) => {
          const x = Math.sin(t);
          const y = Math.cos(t);
          return add(x * w * g, 0.062 + (y > 0 ? y * h * g : y * 0.034), z - (lip ? 0.016 : 0.008), x, y, lip ? -0.3 : 0.1, 0.2, lip ? 0 : 1, 0, 0);
        }),
      );
    }
  }
  skin(rows.map((q) => q.slice().reverse()));

  // the wing cases: sheets that lie on it, the right over the left; the left has been torn off half way
  const sheet = (side, len, lift, seed) => {
    const S = [];
    for (let i = 0; i <= 9; i++) {
      const u = i / 9;
      const row = [];
      for (let k = 0; k <= 6; k++) {
        const v = k / 6; // 0 past the middle .. 1 the outer edge
        const rag = i === 9 ? 0.05 * Math.sin(k * 2.7 + seed) + 0.03 * Math.sin(k * 5.1 + seed * 2) : 0;
        const z = 0.24 - len * (u + rag) * (1 - 0.16 * v * v);
        const w = 0.262 * Math.pow(Math.sin(Math.PI * (0.22 + 0.6 * u * len)), 0.5);
        const x = side * (-0.05 * (1 - u) + (w + 0.05 * (1 - u)) * v);
        const e = Math.min(1, Math.abs(x) / (w + 0.02));
        const y = 0.062 + (0.098 + lift) * Math.sqrt(Math.max(0, 1 - e * e * 0.93)) * (1 - 0.3 * u) + 0.0065 * Math.cos(k * Math.PI) * (0.3 + u) + 0.03 * u * u * (seed > 2 ? 1 : 0.25);
        row.push(add(x, y, z, side * e, 1 - 0.5 * e, 0, 0.1, 0, 0, side));
      }
      S.push(side > 0 ? row : row.reverse());
    }
    skin(S, false);
  };
  sheet(-1, 0.44, 0.0, 3);
  sheet(1, 0.8, 0.012, 1);

  // the shield: a dished disc with a rolled rim that overhangs the head
  const D = [
    [0.02, 0.168],
    [0.45, 0.166],
    [0.8, 0.14],
    [0.98, 0.102],
    [1.04, 0.088],
    [0.94, 0.078],
  ].map(([q, y]) => ring(20, (_, t) => add(Math.sin(t) * 0.245 * q * (1 + 0.1 * Math.cos(t) * -1), y + 0.012 * Math.cos(2 * t) * q, 0.33 + Math.cos(t) * 0.155 * q, Math.sin(t) * q, 1.05 - q, Math.cos(t) * q, 0, 0, 0, 0)));
  skin(D);

  // the head hangs under it, face down and forward
  const hc = [0, 0.055, 0.475];
  const head = [];
  for (let i = 0; i <= 5; i++) {
    const v = (i / 5) * Math.PI;
    const q = Math.max(0.03, Math.sin(v));
    head.push(ring(12, (_, t) => add(Math.sin(t) * 0.092 * q * (1 - 0.2 * Math.cos(v) * -1), hc[1] + Math.cos(t) * 0.062 * q - 0.02 * (i / 5), hc[2] + (i / 5 - 0.45) * 0.17, Math.sin(t) * q, Math.cos(t) * q, -Math.cos(v), 1, 0, 0, 0)));
  }
  skin(head.map((q) => q.slice().reverse()));
  for (const side of [-1, 1]) {
    // the eye: a black blister round the side of the head
    const E = [];
    for (let i = 0; i <= 3; i++) {
      const v = (i / 3) * Math.PI * 0.5;
      E.push(
        ring(8, (_, t) => {
          const a = Math.cos(t) * Math.cos(v);
          const b = Math.sin(t) * Math.cos(v);
          const c = Math.sin(v);
          return add(side * (0.066 + 0.036 * c), 0.07 + 0.036 * b, 0.485 + 0.032 * a, side * c, b, a, 1.3, 0, 0, side);
        }),
      );
    }
    skin(side > 0 ? E.map((q) => q.slice().reverse()) : E);
    // the jaw, hooked inward, and two feelers
    limb([[side * 0.05, 0.03, 0.55], [side * 0.066, 0.018, 0.6], [side * 0.05, 0.008, 0.64], [side * 0.014, 0.002, 0.656]], [0.02, 0.019, 0.013, 0.002], [0, 0, 0, 0], 5, 1.2, 0, side);
    limb([[side * 0.04, 0.012, 0.53], [side * 0.1, -0.004, 0.6], [side * 0.092, 0.0, 0.68], [side * 0.075, -0.012, 0.73]], [0.009, 0.008, 0.0075, 0.003], [0, 0, 0, 0], 4, 1.2, 0, side);
    limb([[side * 0.02, 0.006, 0.54], [side * 0.044, -0.012, 0.6], [side * 0.03, -0.014, 0.66]], [0.007, 0.006, 0.002], [0, 0, 0], 4, 1.2, 0, side);
    // antennae: whips, half again the body's length
    const an = [
      [0.036, 0.085, 0.545],
      [0.066, 0.115, 0.62],
      [0.1, 0.135, 0.76],
      [0.145, 0.15, 0.92],
      [0.2, 0.152, 1.08],
      [0.262, 0.145, 1.24],
      [0.325, 0.13, 1.39],
      [0.39, 0.108, 1.53],
    ];
    limb(an.map((q) => [side * q[0], q[1], q[2]]), [0.0085, 0.0058, 0.0046, 0.0039, 0.0032, 0.0026, 0.0019, 0.0009], an.map((_, i) => i / (an.length - 1)), 4, 3, 0, side);
    // cerci
    limb([[side * 0.03, 0.05, -0.53], [side * 0.075, 0.056, -0.59], [side * 0.112, 0.066, -0.65], [side * 0.135, 0.078, -0.71]], [0.017, 0.016, 0.011, 0.001], [0, 0, 0, 0], 5, 1.2, 0, side);
  }

  // legs: a broad thigh, a thin shin with thorns, a jointed foot with two claws
  for (let j = 0; j < 3; j++) {
    const L = HUNTER_LEGS[j];
    for (const side of [-1, 1]) {
      const ph = tripodPhase(j, side);
      const part = 2 + j * 0.1;
      const m = (v) => new THREE.Vector3(v[0] * side, v[1], v[2]);
      const hip = m(L.hip);
      const knee = m(L.knee);
      const foot = m(L.foot);
      const at = (p, q, f) => p.clone().lerp(q, f);
      const thick = 1 + 0.18 * j;
      const under = at(hip, knee, -0.35);
      under.y = 0.04;
      limb([under, hip, at(hip, knee, 0.4), at(hip, knee, 0.8), knee].map((v) => v.toArray()), [0.03, 0.034 * thick, 0.036 * thick, 0.026 * thick, 0.017], [0, 0, 0.16, 0.32, 0.4], 6, part, ph, side);
      const ankle = at(knee, foot, 0.7);
      ankle.y += 0.012;
      limb([knee, at(knee, ankle, 0.12), at(knee, ankle, 0.6), ankle].map((v) => v.toArray()), [0.015, 0.0185, 0.0145, 0.0105], [0.4, 0.45, 0.65, 0.82], 5, part, ph, side);
      const out = foot.clone().sub(ankle);
      limb([ankle, at(ankle, foot, 0.5), foot].map((v) => v.toArray()), [0.0095, 0.0082, 0.005], [0.82, 0.92, 1], 4, part, ph, side);
      for (const s of [-1, 1]) thorn(foot.toArray(), [out.x + s * out.z * 0.7, -0.03, out.z - s * out.x * 0.7], 0.034, 0.0045, [part, 1], ph, side);
      const d = ankle.clone().sub(knee);
      for (let t = 0; t < 7; t++) {
        const f = 0.16 + 0.12 * t;
        const c = at(knee, ankle, f);
        const s = t % 2 ? 1 : -1;
        const l = (0.075 - 0.035 * f) * thick;
        thorn(c.toArray(), [d.x * 0.7 - s * d.z, 0.12 + 0.1 * (t % 3), d.z * 0.7 + s * d.x], l, 0.007, [part, 0.4 + 0.42 * f], ph, side);
      }
    }
  }
  const g = geo();
  g.computeVertexNormals(); // (the hand-set ones only say which way is out)
  return g;
}

/** Triangle count of a model geometry. */
export function trianglesOf(g) {
  return g.index ? g.index.count / 3 : g.attributes.position.count / 3;
}
