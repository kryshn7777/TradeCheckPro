/**
 * PITCH - vr/look.js: the same stone, crystal and air as rock.js and post.js make, in one pass and for two eyes at once.
 * A headset has no time for a chain of pictures: here every surface brings its own light, shadow, haze, exposure and film curve. What changes slowly (the haze between
 * eye and rock, the sun's column, the torch's beam in the mist) is worked out per corner, what one sees up close per pixel, noise comes out of a small 3D picture.
 */
import * as THREE from 'three';
import { BLUE } from './blue.js';
import { GRADE } from '../grade.js';
import { shared, noiseFrom, GORE, CLIFF_SPAN, CLOSE_SPAN, CLOSE_HIGH, AMBIENT, roomLook } from '../rock.js';

/** the lens's own curve (post.js, film), for every material that is drawn straight to the eye */
const FILM = /* glsl */ `${GRADE}
vec3 CustomToneMapping( vec3 color ) {
  mat3 a = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777), b = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  float l = max(color.r, max(color.g, color.b)) * toneMappingExposure; if (l > .7) color *= (.7 + .36 * log(1. + (l - .7) * 2.78)) / l; // (what stands in the full beam keeps its colour and its marks)
  vec3 x = a * (color * toneMappingExposure * 1.05); x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081); return grade(clamp(b * x, 0., 1.)); }`;

/** noise from a picture: the lattice of random numbers n31 makes with arithmetic, sixty-four cells a side */
const NOISE3 = /* glsl */ `
uniform highp sampler3D tNoise;
float h31(vec3 p){ return texture(tNoise, (floor(p) + .5) / 64.).r; }
float n31(vec3 p){ vec3 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return texture(tNoise, (i + f + .5) / 64.).r; }`;

/** a lamp's shadow for three's own materials: four places, softened between texels, instead of seventeen hard ones */
const SHADE4 = /* glsl */ `vec2 texelSize = vec2( 1.0 ) / shadowMapSize; vec2 suv = shadowCoord.xy * shadowMapSize - .5, sf = fract( suv ); suv = ( floor( suv ) + .5 ) * texelSize;
      shadow = mix( mix( texture2DCompare( shadowMap, suv, shadowCoord.z ), texture2DCompare( shadowMap, suv + vec2( texelSize.x, 0. ), shadowCoord.z ), sf.x ),
        mix( texture2DCompare( shadowMap, suv + vec2( 0., texelSize.y ), shadowCoord.z ), texture2DCompare( shadowMap, suv + texelSize, shadowCoord.z ), sf.x ), sf.y );`;

let ready = false;
/** once, before any material is made */
export function prepare() {
  if (ready) return;
  ready = true;
  const n = 64;
  const d = new Uint8Array(n * n * n);
  let s = 12345;
  for (let i = 0; i < d.length; i++) d[i] = (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  const t = new THREE.Data3DTexture(d, n, n, n);
  t.format = THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  shared.tNoise = { value: t };
  noiseFrom(NOISE3);
  const C = THREE.ShaderChunk;
  C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', FILM);
  const a = C.shadowmap_pars_fragment.indexOf('vec2 texelSize = vec2( 1.0 ) / shadowMapSize;\n\t\t\tfloat dx0');
  const b = C.shadowmap_pars_fragment.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )');
  if (a > 0 && b > a) C.shadowmap_pars_fragment = `${C.shadowmap_pars_fragment.slice(0, a)}${SHADE4}\n\t\t${C.shadowmap_pars_fragment.slice(b)}`;
}

/** what lives as a small shader of its own (dressing.js, rope.js): it, too, goes straight to the eye */
export function toEye(o) {
  o.traverse((m) => {
    for (const q of [m.material].flat()) {
      if (!q?.isShaderMaterial || q.userData.eye) continue;
      q.userData.eye = true;
      const k = q.fragmentShader.lastIndexOf('}');
      q.fragmentShader = `${q.fragmentShader.slice(0, k)}\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`;
      q.needsUpdate = true;
    }
  });
}

/** uniforms of the air and of everything that shines, one set for all */
export const sky = {
  uMist: { value: 0.3 },
  uSun: { value: new THREE.Vector3(0.34, 0.9, 0.28).normalize() },
  uSunOn: { value: 0 },
  uFall: { value: new THREE.Vector4() },
  uAmb: { value: new THREE.Color(0, 0, 0) },
  uGlowP: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  uGlowC: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  uGlows: { value: 0 },
  tShade: { value: null },
  uShadeM: { value: new THREE.Matrix4() },
  uLampOn: { value: 1 },
  tCookie: { value: null },
  uExp: { value: 1 },
};

/**
 * from one level of detail to the next (tools/pitch/melt.mjs): as you step back every corner the coarser level does without is led to where that runs, with its
 * direction and its light; once it is there the two look the same, and then grain by grain the other one takes over (CHANGE)
 */
const MELT = /* glsl */ `
attribute vec4 aTo; uniform vec2 uMelt; uniform vec3 uHead; uniform vec4 uBand;
float melted(vec3 p){ float d = distance(p, uHead); return aTo.w < .004 ? 0. : aTo.w < .012 ? smoothstep(uBand.x, mix(uBand.x, uBand.y, .7), d) : smoothstep(uBand.z, mix(uBand.z, uBand.w, .7), d); }
#define WAY (aTo.xyz * (aTo.w < .012 ? uMelt.x : uMelt.y))`;

const VERT = /* glsl */ `
attribute vec4 aPos, aNor, aLight, aMix;
uniform vec3 uLo, uSize;
#ifdef FADE
attribute vec4 aToN, aToL;
${MELT}
#endif
varying highp vec3 vW; varying vec3 vN; varying vec4 vLight, vMix; varying vec3 vK; varying vec4 vAir; varying vec4 vSlow;
#ifdef CRYSTAL
flat varying vec3 vAx;
#endif
uniform vec3 uLampPos, uLampDir, uLampCol, uAmb, uSun; uniform float uTime, uMist, uSunOn, uLampOn; uniform vec4 uFall;
${NOISE3}
#ifdef LITE
// (clouds in the mist, without asking a picture for them: this is done for every corner and every step)
float cloud(vec3 p){ return .5 + .32 * sin(p.x * 3.1 + 1.3 * sin(p.y * 2.3 + p.z)) * sin(p.z * 2.7 + 1.1 * sin(p.x * 1.9 - p.y * 1.3)) + .18 * sin(p.y * 4.3 + p.x * 1.7 - p.z * 2.1); }
#else
#define cloud n31
#endif
float hg(float c, float g){ float k = 1. + g * g - 2. * g * c; return (1. - g * g) / (12.566 * k * sqrt(k)); }
// the mist between the eye and this corner: what it swallows, and what it has caught of the torch and of the day
vec4 haze(vec3 o, vec3 p){
  vec3 dir = p - o; float far = length(dir), T = 1., prev = .15; dir /= far; far = min(far, 34.); vec3 L = vec3(0);
  for (int i = 0; i < AIR_N; i++){
    float f = (float(i) + .5) / float(AIR_N), t = .15 + (far - .15) * f * f, e1 = (float(i) + 1.) / float(AIR_N), t1 = .15 + (far - .15) * e1 * e1, dt = max(t1 - prev, 0.); prev = t1;
    vec3 q = o + dir * t; float m = uMist * (.25 + 1.5 * smoothstep(.3, .8, cloud(q * vec3(.42, .6, .42) + vec3(uTime * .06, -uTime * .035, uTime * .04))));
    float fd = length((q - uFall.xyz).xz); if (uFall.w > 0. && q.y < uFall.y) m += uFall.w * exp(-fd * fd * .16) * smoothstep(0., 3.5, uFall.y - q.y);
    vec3 s = uAmb, l = uLampPos - q; float r = dot(l, l); l /= sqrt(r);
    float cone = smoothstep(.72, .97, dot(-l, uLampDir)); s += uLampCol * uLampOn * cone * cone * hg(dot(l, dir), .4) / (r + 1.) * smoothstep(.15, 6., r);
    if (uSunOn > 0.){ vec3 g = q + uSun * max(0., (5. - q.y) / uSun.y); float h = length(g.xz + vec2(cloud(g * .5) * 1.6 - .8));
      s += vec3(1., .93, .78) * smoothstep(4.6, 3.2, h) * smoothstep(-24., -2., q.y) * (.55 + .45 * cloud(vec3(g.xz * 1.1, 3.))) * uSunOn * (hg(dot(uSun, dir), .5) + .05); }
    float e = exp(-(m * .009 + .0012) * dt); L += T * s * (1. - e); T *= e;
  }
  return vec4(L, T);
}
void main(){
  vec3 p = uLo + aPos.xyz * uSize; float k = aPos.w * 65535. + .5, b = floor(k / 256.);
  vN = aNor.xyz; vLight = aLight; vMix = aMix;
  #ifdef FADE
  float m = melted(p); p += WAY * m; vN += aToN.xyz * 2. * m; vLight += aToL * m;
  #endif
  vW = p;
  float kd = floor(mod(k, 256.) / 64. + .002); vK = vec3(kd + (mod(k, 256.) - kd * 64.) / 91., max(aNor.w, 0.), (b - 128.) / 127.); // (what is left over: which loose stone, stones.js)
  #ifdef CRYSTAL
  vAx = aMix.xyz * 2. - 1. + (vec3(b, aNor.w * 127. + 127., aMix.w * 255.) - vec3(128., 127., 128.)) / 32385.;
  #endif
  vAir = haze(cameraPosition, p); vSlow = vec4(n31(p * .31), n31(p * .6 + 7.), n31(p * vec3(.9, .28, .9) + 3.), n31(p * 1.7)); // (what changes over metres is asked for once a corner)
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

const LIGHT = /* glsl */ `
precision highp sampler2DShadow;
varying highp vec3 vW; varying vec3 vN; varying vec4 vLight, vMix; varying vec3 vK; varying vec4 vAir; varying vec4 vSlow;
uniform vec3 uLampPos, uLampDir, uLampCol; uniform float uTime, uLampOn, uExp;
uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform int uGlows;
uniform sampler2DShadow tShade; uniform sampler2D tCookie; uniform mat4 uShadeM; uniform float uShadePx, uBias;
uniform vec3 uHead; uniform vec4 uBand; // where levels of detail give way: from, to, from, to, in metres from the head (the same for both eyes)
// two levels of detail share the rock between them, grain by grain: what one leaves out, the other draws. Further off, more and more grains are the coarser one's.
// (not before the finer one has melted into the shape of the coarser, MELT: a grain that lies a little deeper would be in the other's shadow, a black dot.
// And what comes begins a hand's breadth early: the two do not lie quite in one place, and there must be no holes)
#ifdef FADE
uniform float uLod, uGrow; uniform sampler2D tBlue;
#define CHANGE { float hd = distance(vW, uHead), ig = texelFetch(tBlue, ivec2(gl_FragCoord.xy) & 63, 0).r * .996 + .002; \
  vec2 at = vec2(smoothstep(mix(uBand.x, uBand.y, .68), uBand.y, hd), smoothstep(mix(uBand.z, uBand.w, .68), uBand.w, hd)), on = vec2(smoothstep(mix(uBand.x, uBand.y, .68), uBand.y, hd + .1), smoothstep(mix(uBand.z, uBand.w, .68), uBand.w, hd + .24)); \
  if ((uLod < .5 && ig < at.x) || (uLod > .5 && uLod < 1.5 && (ig >= on.x || ig < at.y)) || (uLod > 1.5 && ig >= on.y)) discard; }
#else
#define CHANGE
#endif
#if defined(FADE) && !defined(SHOW)
#define SHOWN gl_FragColor.rgb *= uGrow; // (a room that has just been loaded comes up out of the dark, as if the light had only now got there)
#elif defined(SHOW)
#define SHOWN gl_FragColor.rgb = gl_FragColor.rgb * .6 + (uLod < .5 ? vec3(.0, .30, .05) : uLod < 1.5 ? vec3(.0, .08, .42) : vec3(.42, .02, .0));
#else
#define SHOWN
#endif
${NOISE3}
${AMBIENT}
/** what of the torch arrives: its picture, its reach, the shadow */
vec3 torch(vec3 n, out vec3 l, out float ln){
  vec3 d = uLampPos - vW; float q = dot(d, d); l = d * inversesqrt(q); ln = dot(n, l);
  float a = dot(-l, uLampDir); if (uLampOn < .5 || a < .607) return vec3(0);
  float far4 = q / 3600., w = 1. - min(far4 * far4, 1.), k = smoothstep(0., .12, ln + .02) * smoothstep(.606, .851, a) * w * w * 1.15 / (q + 7.); if (k < 1e-5) return vec3(0);
  // (asked a little above the rock, more where the light comes in flat: a face must not stand in its own corner's light, in teeth)
  // (and further off, where the coarser rock casts it, more)
  float hd = distance(vW, uHead), up = .01 * smoothstep(uBand.x, uBand.y, hd) + .03 * smoothstep(uBand.z, uBand.w, hd);
  vec4 c = uShadeM * vec4(vW + n * (.01 + up + .05 * (1. - clamp(ln, 0., 1.)) + .004 * sqrt(q)), 1.); c.xyz /= c.w; c.z -= uBias;
  float s = texture(tShade, c.xyz + vec3(-.94, -.40, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(.40, -.94, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(.94, .40, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(-.40, .94, 0.) * uShadePx);
  return uLampCol * texture2D(tCookie, c.xy).rgb * (s * .25 * k);
}
float most(vec3 c){ return max(c.r, max(c.g, c.b)); }
/** how bright a stone can get here, whatever is on it (own: its colour as a whole): where that is as good as black, and that is half of every picture, nobody sees what it is like */
float reach(vec3 T, vec3 b, vec3 own){
  float e = most(T) * .45 + most(b) * 1.1; for (int g = 0; g < uGlows; g++){ vec3 d = uGlowP[g] - vW; e += most(uGlowC[g]) * .5 / (dot(d, d) + 3.2); }
  if (vK.y > .2){ vec3 d = uLampPos - vW; e += most(uLampCol) * uLampOn * smoothstep(.70, .93, dot(-normalize(d), uLampDir)) * .25 / (dot(d, d) + 2.6); }
  return e * uExp * most(own);
}
#define NIGHT .005 // (a screen shows this as 2 of 255)
float ggx(float nh, float nl, float nv, float r){ float a = r * r, a2 = a * a, d = nh * nh * (a2 - 1.) + 1.; return .5 * a2 / (3.14159 * d * d * max(mix(2. * nl * nv, nl + nv, a), .04)); }
`;

const ROCK = /* glsl */ `
precision highp sampler2DArray;
uniform mediump sampler2DArray tMC, tMN, tDC, tDN;
uniform vec3 uTint, uTintA, uTintB, uDrip; uniform float uWater, uWetK, uPix;
uniform vec4 uLay, uLayS; // a, b, before, after: which cliff, and one over its size
uniform vec4 uClo, uCloS; // close, floor, extra
uniform vec3 uKs; // how much of each
uniform vec3 uMeC, uMeD, uMeF; // the colour of the cliff, of the stone close by, of the floor, each as a whole
${LIGHT}
${GORE}
vec3 gN; ivec2 gAx; vec2 gA, gB, dAx, dAy, dBx, dBy; float wa, wb, gLod;
uniform float uRich; // 2: height you can look into; 1: pictures stay sharp on a slope, grain up close; 0: the plain way, for a headset that cannot keep up
uniform vec2 uEase; // how much there is of the first and of the grain: they come and go slowly
uniform vec3 uHigh; // how far the tops stand over the gaps, in metres: close, floor, extra
#ifdef LITE
// (a picture drawn out along a slope costs four to eight times as much as one that is not: only the floor gets two looks, see LONG)
#define PIC(t, p, px, py, l, s, big) textureLod(t, vec3((p) * (s), l), gLod + log2((s) * (big)))
#else
#define PIC(t, p, px, py, l, s, big) (uRich > .5 ? textureGrad(t, vec3((p) * (s), l), (px) * (s), (py) * (s)) : textureLod(t, vec3((p) * (s), l), gLod + log2((s) * (big))))
#endif
vec2 side(vec3 v, int k){ return k == 0 ? vec2(v.z, -v.y) : k == 1 ? v.xz : vec2(v.x, -v.y); }
vec3 lift(vec2 t, int k){ return k == 0 ? vec3(0, t.y, t.x) : k == 1 ? vec3(t.x, 0, -t.y) : vec3(t.x, t.y, 0); }
const vec3 PUT = vec3(0., 5.3, 11.7);
#define COL(t, l, s, big) ((wa > .04 ? wa * PIC(t, gA, dAx, dAy, l, s, big) : vec4(0)) + (wb > .04 ? wb * PIC(t, gB, dBx, dBy, l, s, big) : vec4(0)))
mediump vec3 nrm(mediump vec4 a, mediump vec4 b){ return lift(a.xy * 2. - 1., gAx.x) * wa + lift(b.xy * 2. - 1., gAx.y) * wb; }
mediump vec3 NRM(mediump sampler2DArray t, float l, float s, float big, out mediump vec2 ra){
  mediump vec4 a = vec4(.5, .5, 0., 0.), b = a;
  if (wa > .04) a = PIC(t, gA, dAx, dAy, l, s, big);
  if (wb > .04) b = PIC(t, gB, dBx, dBy, l, s, big);
  ra = a.zw * wa + b.zw * wb; return nrm(a, b);
}
// height that is not there: the line of sight is followed down between the stones until it meets one, for each eye by itself (so two eyes see it deep);
// then from there back up towards the torch, to see whether a stone stands in its way
float gPit = 0., gSelf = 1., pL, pS, pH = 0., pLod;
float pit(vec2 p){ return 1. - textureLod(tDC, vec3(p * pS, pL), pLod).a; }
void sink(vec3 V, float l, float s, float high, float far){
  pL = l; pS = s; pH = high; pLod = max(gLod + .35 + log2(s * 1024.), 0.);
  // (measured on the plane the picture is laid on from, not on every bump of the rock: else the stones swirl)
  float nz = max(abs(V[gAx.x]), .2); vec2 way = -side(V, gAx.x) / nz * high; way *= min(1., high * 2.6 / (length(way) + 1e-4));
  #ifdef LITE
  // (three looks: how deep is it here, how deep is it where that leads to, and once more. Stones of a few centimetres need no more)
  float z = pit(gA); z = mix(z, pit(gA + way * z), .62); z = mix(z, pit(gA + way * z), .62);
  #else
  float n = floor(mix(float(DIG), 5., clamp(far / 6.5, 0., 1.))), dz = 1. / n, z = 0., h = pit(gA), z0 = 0., h0 = h;
  for (int i = 0; i < DIG; i++){ if (z >= h || z > .999) break; z0 = z; h0 = h; z += dz; h = pit(gA + way * z); }
  float a = h0 - z0, b = z - h; if (z > 0.) z = mix(z0, z, clamp(a / max(a + b, 1e-4), 0., 1.));
  #endif
  gPit = z; gA += way * z;
}
void hide(vec3 l){
  if (pH <= 0. || gPit < .04) return;
  vec2 way = side(l, gAx.x) / max(abs(l[gAx.x]), .2) * pH * gPit; way *= min(1., .16 / (length(way) + 1e-4)); float o = 0.;
  #ifdef LITE
  o = (gPit * .55 - pit(gA + way * .45)) * 1.15;
  #else
  for (int i = 1; i <= SHY; i++){ float t = (float(i) - .35) / float(SHY); o = max(o, (gPit * (1. - t) - pit(gA + way * t)) * (1.3 - t * .6)); }
  #endif
  gSelf = 1. - smoothstep(.03, .26, o) * .88 * min(1., pH * 40.);
}
#ifdef FLOW
float drops(vec3 p){ float r = n31(vec3(p.xz * 7., p.y * 1.1)); return n31(vec3(p.xz * 2.2, p.y * 30. + r * 5.)) * .55 + r * .9; }
#endif
vec3 stone(vec3 V, float far, vec3 dx, vec3 dy, vec3 T, vec3 l, float lit){
  float ln; vec3 fN = cross(dx, dy); fN *= inversesqrt(dot(fN, fN) + 1e-20); if (dot(fN, V) < 0.) fN = -fN;
  vec3 a = abs(normalize(gN + fN * .9)); // (pictures are laid on from the side the face itself looks to, not only its corners: else they are drawn out long on a ledge)
  int i = a.x > a.y ? (a.x > a.z ? 0 : 2) : (a.y > a.z ? 1 : 2), s = a.x < a.y ? (a.x < a.z ? 0 : 2) : (a.y < a.z ? 1 : 2), j = 3 - i - s; if (i == s) j = (i + 1) % 3;
  gAx = ivec2(i, j); gA = side(vW, i) + PUT[i]; gB = side(vW, j) + PUT[j];
  float w0 = clamp((a[i] - .5773) * 2.366, 0., 1.), w1 = clamp((a[j] - .5773) * 2.366, 0., 1.), t = w0 + w1 + 1e-4; wa = w0 / t;
  #ifdef LITE
  wa = clamp(wa * 2. - .5, 0., 1.); // (two pictures over each other in a narrower band: each costs as much as the first)
  #endif
  if (wa < .04) wa = 0.; if (wa > .96) wa = 1.; wb = 1. - wa;
  dAx = side(dx, i); dAy = side(dy, i); dBx = side(dx, j); dBy = side(dy, j);
  // one picture point for one point on the glass, between what it is along and across the slope
  gLod = log2(far * uPix / sqrt(max(abs(dot(V, gN)), .12))) - .35;
  mediump vec3 bump = vec3(0); mediump vec4 c = vec4(0); mediump vec2 ra = vec2(.8, 1.), r1;
  float drip = step(1.5, vK.x), loose = vK.x > .008 && vK.x < .9 ? vK.x * 2.9 : 0., fl = vMix.y, ex = vMix.z, seam = abs(vK.z), relief = .5, soft = 0.;
  vec3 tint = mix(uTint, vK.z > 0. ? uTintB : uTintA, seam);
  // (depth is seen in the torch's light only, and given up where that ends)
  if (uRich > 1.5 && far < DEEP && drip < .5 && loose == 0. && wa > .55 && lit > NIGHT * 2.){
    float on = (1. - smoothstep(DEEP * .5, DEEP, far)) * smoothstep(.55, .8, wa) * uEase.x * smoothstep(NIGHT * 2., NIGHT * 5., lit);
    if (fl > .42) sink(V, uClo.y, uCloS.y, uHigh.y * on * smoothstep(.42, .75, fl), far);
    #ifndef FLOW
    else if (ex > .55 && gN.y > .45) sink(V, uClo.z, uCloS.z, uHigh.z * on * smoothstep(.55, .8, ex), far);
    #endif
    else sink(V, uClo.x, uCloS.x, uHigh.x * on * (1. - smoothstep(.2, .42, fl)) * (1. - seam), far);
  }
  #ifdef FLOW
  float cal = drip > .5 ? 1. : step(.02, ex) * .5 + step(.93, ex) * .5;
  #else
  float cal = drip;
  #endif
  if (loose > 0.){ // a stone that lies there: the colour of the ground it came from, each a little its own
    vec3 m = uMeF, own = uMeD; c = COL(tDC, uClo.x, uCloS.x * 1.6, 1024.);
    c.rgb = mix(m, own * .8, .15 + .5 * fract(loose * 7.3)) * clamp(c.rgb / (own + .01), .4, 1.7); relief = c.a; bump = NRM(tDN, uClo.x, uCloS.x * 1.6, 1024., ra) * 1.3; cal = 0.;
  } else if (cal < .98 && fl < .975){ // (under a full floor there is nothing to see of the cliff)
    float wB = vMix.x, k2 =
      #ifdef LITE
      (vSlow.w - .5) * .6
      #else
      (n31(vW * 1.7) * .5 + n31(vW * 6.1) * .25 - .375) * .8
      #endif
      * step(.02, wB);
    mediump vec4 cA = vec4(0), cB = vec4(0);
    if (wB < .98) cA = COL(tMC, uLay.x, uLayS.x, 1024.) * vec4(vec3(uKs.y), 1.);
    if (wB > .02) cB = COL(tMC, uLay.y, uLayS.y, 1024.) * vec4(vec3(uKs.z), 1.);
    if (uLay.x == 1.) cA.rgb = mix(vec3(dot(cA.rgb, vec3(.34))), cA.rgb, .55) * vec3(.90, .88, .86); // (this cliff is the yellow of old paper: less of that)
    if (uLay.y == 1.) cB.rgb = mix(vec3(dot(cB.rgb, vec3(.34))), cB.rgb, .55) * vec3(.90, .88, .86);
    float hA = cA.a + (1. - wB) * 1.3, hB = cB.a + (wB + k2) * 1.3, m0 = max(hA, hB) - .6; vec2 ab = max(vec2(hA, hB) - m0, 0.); ab /= ab.x + ab.y;
    c = cA * ab.x + cB * ab.y; c.rgb *= .95 * pow(dot(c.rgb, vec3(.33)) + .01, .3); ra = vec2(0); // (not as white as paper)
    if (ab.x > .06){ bump += NRM(tMN, uLay.x, uLayS.x, 1024., r1) * ab.x; ra += r1 * ab.x; }
    if (ab.y > .06){ bump += NRM(tMN, uLay.y, uLayS.y, 1024., r1) * ab.y; ra += r1 * ab.y; }
    ra /= max(ab.x * step(.06, ab.x) + ab.y * step(.06, ab.y), .1);
    if (seam > .04){
      float l = vK.z > 0. ? uLay.w : uLay.z, k = vK.z > 0. ? uLayS.w : uLayS.z; vec4 e = COL(tMC, l, k, 1024.); float q = smoothstep(.35, .65, seam + (e.a - c.a) * .4);
      if (q > .03){ c = mix(c, e, q); bump = mix(bump, NRM(tMN, l, k, 1024., r1), q); ra = mix(ra, r1, q); }
    }
    bump *= 1.3;
    float near = 1. - smoothstep(6., 15., far);
    if (near > .01){
      mediump vec4 d = COL(tDC, uClo.x, uCloS.x, 1024.); relief = mix(.5, d.a, near);
      c.rgb *= mix(vec3(1.), clamp(d.rgb / (uMeD + .01), .25, 2.2), uKs.x * near * (1. - seam * .8));
      bump += NRM(tDN, uClo.x, uCloS.x, 1024., r1) * near * 1.45; c.rgb *= mix(1., .5 + .5 * smoothstep(.08, .5, d.a), near * .8); ra = vec2(mix(ra.x, r1.x, .5 * near), ra.y * mix(1., r1.y, near));
    }
  }
  #ifdef FLOW
  if (drip < .5 && loose == 0.) cal = ex < .05 ? 0. : smoothstep(.34, .60, ex + (n31(vW * vec3(9., 1.4, 9.)) * .6 +
    #ifdef LITE
    .2
    #else
    n31(vW * vec3(31., 6., 31.)) * .4
    #endif
    - .5) * .42 - (relief - .5) * .3) * (1. - smoothstep(.45, .8, fl));
  #endif
  if (fl > .03 && drip < .5){
    mediump vec4 f = COL(tDC, uClo.y, uCloS.y, 1024.); float q = smoothstep(.30, .70, fl + (f.a - relief) * .55);
    if (q > .03){ float big = .74 + .52 * vSlow.y; c = mix(c, f * vec4(vec3(big), 1.), q); bump = mix(bump, NRM(tDN, uClo.y, uCloS.y, 1024., r1) * 1.55, q); r1.y *= mix(.45, 1., smoothstep(.05, .6, f.a)); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); cal *= 1. - q; }
  }
  #ifndef FLOW
  if (ex > .05 && drip < .5){
    mediump vec4 f = COL(tDC, uClo.z, uCloS.z, 1024.); float up = smoothstep(.1, .6, gN.y), q = smoothstep(.36, .66, ex * mix(uClo.z == 5. ? .75 : .25, 1., up) + (f.a - relief) * .5);
    if (q > .03){ c = mix(c, f, q); bump = mix(bump, NRM(tDN, uClo.z, uCloS.z, 1024., r1) * 1.5, q); r1.y *= mix(.5, 1., smoothstep(.05, .6, f.a)); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); }
  }
  #endif
  // the grain of the stone itself, from arm's length
  if (uRich > .5 && far < GRIT && cal < .6 && lit > NIGHT * 2.){
    float k = (1. - smoothstep(GRIT * .3, GRIT, far)) * (1. - cal) * (1. - .6 * fl) * uEase.y * smoothstep(NIGHT * 2., NIGHT * 5., lit); vec4 g = PIC(tDN, gA, dAx, dAy, uClo.x, 1.57, 1024.), m = PIC(tDC, gA, dAx, dAy, uClo.x, 1.57, 1024.);
    bump += lift(g.xy * 2. - 1., gAx.x) * 1.05 * k; c.rgb *= mix(vec3(1.), clamp(m.rgb / (uMeD + .01), .35, 1.7) * (.55 + .5 * g.w), .75 * k);
  }
  c.rgb *= tint * (loose > 0. ? .62 + .8 * loose : 1.);
  if (cal > .03){ // flowstone: the scanned stone of this room, its marks closer together than on the cliff, pitted and dull; the water has only drawn bands, stains and dirt on it
    float slow = vSlow.z, rust = smoothstep(.45, .8, n31(vec3(vW.xz * 2.6, vW.y * .5) + 9.) * .75 + slow * .35), h = .7, near = 1. - smoothstep(6., 16., far) * .8, s1 = uLayS.x * 2.1, s2 = uCloS.x * 1.6;
    vec3 b = vec3(0), k = mix(vec3(.60, .52, .42), vec3(.80, .76, .69), slow); k = mix(k, vec3(.47, .27, .13), rust * .62);
    #ifdef FLOW
    #ifdef LITE
    if (far < 9.){ h = drops(vW); float hx = dFdx(h), hy = dFdy(h); vec3 r1_ = cross(dy, gN), r2_ = cross(gN, dx); float k_ = dot(dx, r1_); b = -(hx * r1_ + hy * r2_) * sign(k_) / max(abs(k_), 1e-9) * .014 * (1. - smoothstep(3., 9., far)); b *= min(1., 1.6 / (length(b) + 1e-4)); }
    #else
    if (far < 14.){ const float e = .012; h = drops(vW); vec3 t1 = normalize(cross(gN, vec3(.02, 1., .03))), t2 = cross(gN, t1); b = -(t1 * (drops(vW + t1 * e) - h) + t2 * (drops(vW + t2 * e) - h)) / e * .014 * (1. - smoothstep(7., 14., far)); }
    #endif
    #endif
    k *= (.72 + .36 * h) * mix(1., .55 + .8 *
      #ifdef LITE
      vSlow.w
      #else
      n31(vW * vec3(2.3, 5., 2.3) + 17.)
      #endif
      , .8) * .62; k = mix(vec3(dot(k, vec3(.33))), k, uDrip.x * .5 + .3) * uDrip;
    mediump vec2 r2, r3; mediump vec4 e4 = COL(tMC, uLay.x, s1, 1024.), g4 = COL(tDC, uClo.x, s2, 1024.); vec3 mE = uMeC + .01, mG = uMeD + .01;
    k = mix(k * .6, mE * uKs.y * tint * (.5 + dot(k, vec3(.33)) * .9), .5) * clamp(e4.rgb / mE, .2, 1.9) * mix(vec3(1.), clamp(g4.rgb / mG, .3, 1.9), .85 * near) * (1. - .5 * smoothstep(.42, .1, g4.a) * near);
    b += NRM(tMN, uLay.x, s1, 1024., r2) * 1.3 + NRM(tDN, uClo.x, s2, 1024., r3) * 1.45 * near; relief = mix(relief, g4.a, cal);
    c.rgb = mix(c.rgb, k, cal); bump = mix(bump, b, cal); ra = mix(ra, vec2(clamp((r2.x + r3.x) * .5 + .14, .76, 1.), clamp(.62 + h * .34, 0., 1.) * r2.y * mix(1., r3.y, near)), cal); soft = cal;
  }
  c.rgb *= .84 + .30 * vSlow.x;
  float run = n31(vec3(vW.x * 4.3, vW.y * .5 + uTime * .16 * step(abs(gN.y), .7), vW.z * 4.3));
  float wet = clamp(vMix.w * 1.1 * uWetK - .14 + (run - .5) * .8 - (relief - .5) * .8, 0., 1.) * (1. - soft * smoothstep(.72, .56, run)), under = smoothstep(.05, -.12, vW.y - uWater);
  wet = max(wet, max(under, smoothstep(.55, 0., vW.y - uWater) * .9)); wet = smoothstep(.2, .7, wet);
  float cav = ra.y, rough = clamp(mix(max(ra.x, .6), mix(.24 + ra.x * .3, .42 + ra.x * .3, soft), wet), .2, 1.), kw = wet * (1. - .6 * soft);
  c.rgb = pow(max(c.rgb, 0.), vec3(1. + .35 * kw)) * (1. - .28 * kw);
  vec2 red = gore(vW, gN, 1. - relief);
  if (red.x > 0.){ c.rgb = mix(c.rgb, mix(vec3(.016, .0024, .0018), vec3(.030, .0008, .0006), red.y) * (1.35 - .6 * red.x), smoothstep(0., .7, red.x) * .98); bump *= 1. - .62 * red.x; cav = mix(cav, 1., red.x * .6); rough = mix(rough, mix(.5, .14, red.y), red.x); }
  bump *= 1. - .3 * wet; bump -= gN * dot(bump, gN); vec3 n = normalize(gN + bump);
  // light: the torch, what it throws back, what was there before, small fires
  float ao = vLight.a * mix(.35, 1., cav), nv = max(dot(n, V), .03);
  if (T.r + T.g > 0.) hide(l); T *= gSelf; ln = max(dot(n, l), 0.);
  float fr = pow(1. - nv, 4.); vec3 sum = vec3(0);
  vec3 base = (vLight.rgb * vLight.rgb * 4. * (.72 + .28 * max(dot(n, gN), 0.)) * mix(1., cav, .6) + bounce(vW, n) * mix(ao, 1., .06));
  sum += base * c.rgb * mix(1., cav, .15) + base * (.35 + 1.2 * fr) * (1. - rough) * (.04 + .5 * fr * (1. - rough));
  if (T.r + T.g > 0.){
    vec3 h = normalize(l + V); float F = .04 + .96 * pow(1. - max(dot(h, V), 0.), 5.), keep = mix(1., cav, .7) * mix(1., vLight.a, .35);
    sum += T * ln * (c.rgb * .3183 * keep + F * ggx(max(dot(n, h), 0.), ln, nv, rough) * mix(1., cav, .8));
  }
  float thin = vK.y;
  if (thin > .2){
    vec3 d = uLampPos - vW; float q = dot(d, d), cone = smoothstep(.72, .93, dot(-l, uLampDir));
    float back = pow(clamp(dot(V, -normalize(l + gN * .35)), 0., 1.), 2.2) * .9 + clamp(-dot(gN, l) * .6 + .4, 0., 1.) * .32;
    sum += uLampCol * uLampOn * cone * back * thin * thin / (q + 2.6) * vec3(1., .62, .36) * (.1 + c.rgb) * .22;
  }
  for (int g = 0; g < uGlows; g++){ vec3 d = uGlowP[g] - vW; float q = dot(d, d); d *= inversesqrt(q); vec3 h = normalize(d + V); float k = max(dot(n, d), 0.) / (q + 3.2);
    sum += uGlowC[g] * k * (c.rgb * .3183 * ao + .05 * ggx(max(dot(n, h), 0.), max(dot(n, d), 0.), nv, max(rough, .3))); }
  return sum;
}
void main(){
  CHANGE
  vec3 V = cameraPosition - vW, dx = dFdx(vW), dy = dFdy(vW); float far = length(V); V /= far; gN = normalize(vN);
  vec3 l; float ln; vec3 T = torch(gN, l, ln), b = vLight.rgb * vLight.rgb * 4. + bounce(vW, gN) * mix(vLight.a, 1., .06); vec3 own = mix(uMeC, uMeF, step(.5, vMix.y)) * uTint * .62; float lit = reach(T, b, own);
  vec3 sum = (b * .9 + T * max(ln, 0.) * .3183) * own; if (lit > NIGHT) sum = mix(sum, stone(V, far, dx, dy, T, l, lit), min(1., lit / NIGHT - 1.));
  // under still water the red goes first, then the rest
  float dip = uWater - vW.y; if (dip > 0. && cameraPosition.y > uWater){ vec3 W = exp(-vec3(.52, .20, .17) * 1.35 * dip / max(V.y, .06)); sum = sum * W + vec3(.002, .006, .007) * (1. - W.g); }
  gl_FragColor = vec4(sum * vAir.a + vAir.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  SHOWN
}`;

const CRYSTAL = /* glsl */ `
${LIGHT}
flat varying vec3 vAx;
void main(){
  CHANGE
  vec3 V = cameraPosition - vW; float far = length(V); V /= far;
  vec3 gN = normalize(vN), ax = normalize(vAx), ac = normalize(cross(ax, gN) + 1e-5), cr = cross(ax, ac);
  float id = floor(fract(dot(floor(ax * 60. + .5), vec3(.137, .391, .713))) * 200.), along = dot(vW, ax), across = dot(vW, ac), fine = 1. - smoothstep(2., 9., far);
  #define RIB(x) (n31(vec3((x) * 38., along * .35, id)) * .55 + n31(vec3((x) * 150., along * .9, id + 3.)) * .30 * fine)
  float flank = 1. - smoothstep(.05, .14, abs(dot(gN, ax))), r0 = RIB(across), rib = mix(.4, r0, flank), slope = flank * (RIB(across + .0012) - r0) / .0012;
  vec3 n = normalize(gN - ac * slope * .0055), into = refract(-V, n, .66); float veil = 0., th = 1.;
  for (int i = 0; i < 3; i++){ vec3 q = vW + into * (.03 + .09 * float(i)); float a = dot(q, ax), b = dot(q, ac), c = dot(q, cr);
    float m = smoothstep(.50, .86, n31(vec3(b * 7., a * .55, c * 7. + id)) * .6 + n31(vec3(b * 24., a * 1.6, c * 24. + id)) * .4), y = a * (.7 + .5 * fract(id * .37)) + (b + c) * .55 + id;
    veil += th * (m * .6 + (1. - smoothstep(.0, .035, abs(fract(y) - .5))) * step(.55, h31(vec3(floor(y), id, 2.))) * .4); th *= .7; }
  veil = clamp(veil * .8, 0., 1.);
  float worn = n31(vW * 17.) * .55 + n31(vW * 53.) * .45, dirt = smoothstep(.42, .78, n31(vW * 1.1 + 5.) * .55 + n31(vW * 9.) * .25 + (1. - rib) * .16 + max(gN.y, 0.) * .2), rough = clamp(.22 + .22 * rib * rib + .55 * dirt + .34 * worn * worn, .22, 1.);
  vec3 c = mix(mix(vec3(.44, .41, .36), vec3(.70, .67, .61), veil), vec3(.25, .18, .12), dirt * .85) * (.62 + .62 * worn) * mix(.6, 1., veil), l; float ln, nv = max(dot(n, V), .03), fr = pow(1. - nv, 4.);
  vec3 T = torch(gN, l, ln); ln = max(dot(n, l), 0.);
  vec3 b = vLight.rgb * vLight.rgb * 4. + bounce(vW, n) * mix(vLight.a, 1., .2), sum = b * c + b * (.25 + 1.1 * fr) * (1. - rough) * (.06 + .6 * fr), h = normalize(l + V);
  sum += T * ln * (c * .3183 + (.05 + .95 * pow(1. - max(dot(h, V), 0.), 5.)) * ggx(max(dot(n, h), 0.), ln, nv, rough));
  // light runs along inside and comes out at the edges and through the milk
  vec3 d = uLampPos - vW; float q = dot(d, d), cone = smoothstep(.70, .94, dot(-l, uLampDir)), glow = .05 + .45 * pow(clamp(dot(into, l) * .5 + .5, 0., 1.), 3.) + .75 * pow(1. - clamp(dot(V, gN), 0., 1.), 2.5); glow *= (.45 + 1.4 * veil) * (1. - .8 * dirt);
  sum += (uLampCol * uLampOn * cone / (q + 3.2) * .19 + bounce(vW + into * .8, -into) * .7) * glow * mix(vec3(1., .84, .66), vec3(.95, .98, 1.), veil);
  for (int g = 0; g < uGlows; g++){ vec3 e = uGlowP[g] - vW; float r = dot(e, e); e *= inversesqrt(r); sum += uGlowC[g] * (max(dot(n, e), 0.) * .3 + glow * .2) * c / (r + 3.2); }
  gl_FragColor = vec4(sum * vAir.a + vAir.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  SHOWN
}`;

/** blue noise as a picture */
function grain() {
  const t = new THREE.DataTexture(Uint8Array.from(atob(BLUE), (c) => c.charCodeAt(0)), 64, 64, THREE.RedFormat);
  t.needsUpdate = true;
  return t;
}

/** the colour of every scanned stone as a whole: asked of the pictures once, not for every point on the glass */
function means(renderer, u) {
  const t = new THREE.WebGLRenderTarget(8, 1, { depthBuffer: false });
  const m = new THREE.ShaderMaterial({
    uniforms: { t: { value: null } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'precision highp sampler2DArray; uniform sampler2DArray t; void main(){ gl_FragColor = vec4(sqrt(textureLod(t, vec3(.5, .5, floor(gl_FragCoord.x)), 9.).rgb), 1.); }',
    toneMapped: false,
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  q.frustumCulled = false;
  const c = new THREE.Camera();
  const px = new Uint8Array(32);
  const was = renderer.getRenderTarget();
  const out = [u.tMC.value, u.tDC.value].map((v) => {
    m.uniforms.t.value = v;
    renderer.setRenderTarget(t);
    renderer.render(q, c);
    renderer.readRenderTargetPixels(t, 0, 0, 8, 1, px);
    return Array.from({ length: 8 }, (_, i) => new THREE.Vector3(...[0, 1, 2].map((k) => (px[i * 4 + k] / 255) ** 2)));
  });
  renderer.setRenderTarget(was);
  q.geometry.dispose();
  m.dispose();
  t.dispose();
  return out;
}

/** everything the rooms are made of, for lots.js. `fine`: a PC draws it; n: steps through the mist */
export function looks(stone, cave, tier, renderer) {
  const n = { AIR_N: tier.mist, ...(tier.full ? {} : { LITE: 1 }) };
  const mean = means(renderer, stone.u);
  const inv = (v) => 1 / v;
  if (!tier.full) for (const t of Object.values(stone.u)) t.value.anisotropy = Math.min(4, t.value.anisotropy); // (each of these costs four looks at a picture, on a slope)
  const base = { ...shared, ...sky, uShadePx: { value: 1.6 / tier.shadow }, uPix: { value: 0.0006 }, uRich: { value: 2 }, uBias: { value: 0.00025 }, uMelt: { value: new THREE.Vector2(0.16, 0.5) }, uHead: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector4(1, 2, 3, 4) }, uEase: { value: new THREE.Vector2(1, 1) } };
  const tBlue = { value: grain() };
  // the same stone where levels of detail give way to one another: one for every level (lots.js)
  const pair = (m) => {
    const grow = (m.userData.grow = { value: 1 });
    m.userData.change = [0, 1, 2].map((k) => Object.assign(new THREE.ShaderMaterial({ vertexShader: m.vertexShader, fragmentShader: m.fragmentShader, defines: { ...m.defines, FADE: 1, ...(tier.show ? { SHOW: 1 } : {}) }, uniforms: { ...m.uniforms, tBlue, uGrow: grow, uLod: { value: k } } }), { userData: { eye: true }, name: m.name }));
    return m;
  };
  const made = (fragmentShader, defines, uniforms) => Object.assign(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, defines: { ...n, ...defines }, uniforms: { ...base, ...uniforms } }), { userData: { eye: true } }); // (toEye has nothing to add)
  return {
    base,
    rock(room, lo, size) {
      const k = roomLook(room, cave.rooms);
      const L = room.look;
      const m = made(ROCK, { ...(L.flow > 0 ? { FLOW: 1 } : {}), DIG: tier.fine ? 16 : 6, SHY: tier.fine ? 6 : 2, DEEP: tier.fine ? '7.5' : '5.', GRIT: tier.fine ? '7.' : '4.' }, {
        ...stone.u, ...k.u, uLo: { value: lo }, uSize: { value: size },
        uLay: { value: new THREE.Vector4(L.a, L.b, k.before, L.b) }, uLayS: { value: new THREE.Vector4(...[L.a, L.b, k.before, L.b].map((q) => inv(CLIFF_SPAN[q]))) },
        uClo: { value: new THREE.Vector4(L.d, L.floor, L.extra, 0) }, uCloS: { value: new THREE.Vector4(...[L.d, L.floor, L.extra].map((q) => inv(CLOSE_SPAN[q])), 0) },
        uHigh: { value: new THREE.Vector3(...[L.d, L.floor, L.extra].map((q) => CLOSE_HIGH[q])) },
        uKs: { value: new THREE.Vector3(k.kd, k.ka, k.kb) },
        uMeC: { value: mean[0][L.a] }, uMeD: { value: mean[1][L.d] }, uMeF: { value: mean[1][L.floor] },
      });
      m.name = `rock:${room.id}`;
      return pair(m);
    },
    crystal(room, lo, size) {
      const m = made(CRYSTAL, { CRYSTAL: 1 }, { uLo: { value: lo }, uSize: { value: size } });
      m.name = 'crystal';
      return pair(m);
    },
    depth(lo, size) {
      return new THREE.ShaderMaterial({
        uniforms: { uLo: { value: lo }, uSize: { value: size }, uMelt: base.uMelt, uHead: base.uHead, uBand: base.uBand },
        vertexShader: `attribute vec4 aPos; uniform vec3 uLo, uSize; ${MELT}\nvoid main(){ vec3 p = uLo + aPos.xyz * uSize; gl_Position = projectionMatrix * viewMatrix * vec4(p + WAY * melted(p), 1.); }`,
        fragmentShader: '#include <packing>\nvoid main(){ gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }',
      });
    },
  };
}
