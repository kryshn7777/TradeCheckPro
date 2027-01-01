/**
 * PITCH - vr/look.js: the same stone, crystal and air as rock.js and post.js make, in one pass and for two eyes at once.
 * A headset has no time for a chain of pictures: here every surface brings its own light, shadow, haze, exposure and film curve. What changes slowly (the haze between
 * eye and rock, the sun's column, the torch's beam in the mist) is worked out per corner, what one sees up close per pixel, noise comes out of a small 3D picture.
 */
import * as THREE from 'three';
import { GRADE } from '../grade.js';
import { shared, noiseFrom, GORE, CLIFF_SPAN, CLOSE_SPAN, CLOSE_HIGH, AMBIENT, roomLook } from '../rock.js';
import { lattice, grain, chips } from './grain.js';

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
  const cube = (data, format, mips) => {
    const t = new THREE.Data3DTexture(data, 64, 64, 64);
    t.format = format;
    t.type = THREE.UnsignedByteType;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = mips ? THREE.LinearMipmapNearestFilter : THREE.LinearFilter;
    t.generateMipmaps = mips;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return { value: t };
  };
  shared.tNoise = cube(lattice(), THREE.RedFormat, false);
  shared.tGrit = cube(grain(), THREE.RGBAFormat, true);
  shared.tChip = cube(chips(), THREE.RGBAFormat, true);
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
 * from one level of detail to the next (tools/pitch/fold.mjs): every corner of a finer level knows which corner of the coarser one it becomes. As you step back it goes there,
 * with its direction, its light and what it is made of. By the time the coarser level takes its place (lots.js) the two are the same surface: nothing to see, nothing to hide
 */
const MELT = /* glsl */ `
attribute vec4 aTo; uniform vec3 uHead; uniform vec4 uBand; // (where that happens: from, to, from, to, in metres from the head, the same for both eyes)
float melted(vec3 p){ float d = distance(p, uHead), l = mod(aTo.w * 65535. + .5, 256.); return l < 1. ? smoothstep(uBand.x, uBand.y, d) : l < 2. ? smoothstep(uBand.z, uBand.w, d) : 0.; }`;

const VERT = /* glsl */ `
attribute vec4 aPos, aNor, aLight, aMix;
uniform vec3 uLo, uSize;
attribute vec4 aToN, aToL, aToM;
${MELT}
varying highp vec3 vW, vE; varying vec3 vN; varying vec4 vLight, vMix, vK, vAir, vSlow;
#ifdef CRYSTAL
flat varying vec3 vAx;
#endif
#ifdef SHOW
varying float vLevel;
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
  float m = melted(p); p = mix(p, uLo + aTo.xyz * uSize, m); vN = mix(aNor.xyz, aToN.xyz, m); vLight = mix(aLight, aToL, m); vMix = mix(aMix, aToM, m);
  #ifdef SHOW
  vLevel = floor(mod(aTo.w * 65535. + .5, 256.));
  #endif
  vW = p; vE = p - cameraPosition; // (small numbers near the eye: what is asked of them from one point on the glass to the next comes out clean)
  float kd = floor(mod(k, 256.) / 64. + .002), w = mix(aNor.w, aToN.w, m);
  vK = vec4(kd + (mod(k, 256.) - kd * 64.) / 91., kd > 1.5 ? max(w, 0.) : 0., (mix(b, floor((aTo.w * 65535. + .5) / 256.), m) - 128.) / 127., kd > 1.5 ? 0. : w); // (what is left over: which loose stone, stones.js)
  #ifdef CRYSTAL
  vAx = aMix.xyz * 2. - 1. + (vec3(b, aNor.w * 127. + 127., aMix.w * 255.) - vec3(128., 127., 128.)) / 32385.;
  #endif
  vAir = haze(cameraPosition, p); vSlow = vec4(n31(p * .31), n31(p * .6 + 7.), n31(p * vec3(.9, .28, .9) + 3.), n31(p * 1.7)); // (what changes over metres is asked for once a corner)
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

const LIGHT = /* glsl */ `
precision highp sampler2DShadow;
varying highp vec3 vW, vE; varying vec3 vN; varying vec4 vLight, vMix, vK, vAir, vSlow;
uniform vec3 uLampPos, uLampDir, uLampCol; uniform float uTime, uLampOn, uExp;
uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform int uGlows;
uniform sampler2DShadow tShade; uniform sampler2D tCookie; uniform mat4 uShadeM; uniform float uShadePx, uBias;
uniform vec3 uHead; uniform vec4 uBand; uniform float uGrow;
#ifdef SHOW
varying float vLevel;
#define SHOWN gl_FragColor.rgb = gl_FragColor.rgb * .6 + (vLevel < .5 ? vec3(.0, .30, .05) : vLevel < 1.5 ? vec3(.0, .08, .42) : vec3(.42, .02, .0));
#else
#define SHOWN gl_FragColor.rgb *= uGrow; // (a room that has just been loaded comes up out of the dark, as if the light had only now got there)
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
uniform mediump sampler3D tGrit, tChip; // the grain of stone and how it breaks, in all three directions: height, and which way it rises
uniform vec3 uRaA[3], uRaB[3], uRaC[3], uRaD[3]; // the colours of this room's two kinds of rock and of its neighbours', from the scans: in the cracks, mostly, on the edges
uniform float uRich; // 2: height one can look into; 1: grain up close; 0: the plain way, for a headset that cannot keep up
uniform vec2 uEase; // how much there is of the first and of the grain: they come and go slowly
uniform vec3 uHigh; // how far the tops stand over the gaps, in metres: close, floor, extra
// A scan is laid on flat from one of six sides, and only where the rock looks to that side. FA, FB, wF: two places for the ground, so that it does not come round again
struct Way { vec3 T, B; highp vec2 p; }; // along and up, as they lie in the cave; where on the scans, in metres
vec3 gN; highp vec3 gX, gY; float gLod, wF; Way FA, FB;
Way side(vec3 a){ // (a: one of the six sides)
  Way w; w.B = vec3(0., 1., 0.);
  if (a.y != 0.){ w.T = vec3(a.y, 0., 0.); w.B = vec3(0., 0., -1.); w.p = vec2(vW.x * a.y, vW.z) + 5.3; }
  else if (a.x != 0.){ w.T = vec3(0., 0., -a.x); w.p = vec2(-vW.z * a.x, -vW.y) + 11.7; }
  else { w.T = vec3(a.z, 0., 0.); w.p = vec2(vW.x * a.z, -vW.y); }
  return w;
}
Way turned(Way w, float i){ float a = i * 2.4, c = cos(a), s = sin(a); Way o; o.p = mat2(c, s, -s, c) * w.p + vec2(i * 3.17, i * 1.73); o.T = w.T * c + w.B * s; o.B = w.B * c - w.T * s; return o; }
void ground(){ float i = vSlow.x * 5. + vSlow.z * 2., f = fract(i); i = floor(i); Way w = side(vec3(0., 1., 0.)); FA = turned(w, i); wF = smoothstep(.34, .66, f); if (wF > 0.) FB = turned(w, i + 1.); else FB = FA; }
/** of two pictures w into each other: the higher stone wins, so the seam runs round the stones and not through them */
float over(float a, float b, float w){ return smoothstep(-.13, .13, w - .5 + (b - a) * w); }
#define SOFT 1.35 // (a picture point a little wider than a point on the glass: finer than that it does not get sharper, it only sparkles)
#ifdef LITE
#define PIC(t, w, l, s, big) textureLod(t, vec3((w).p * (s), l), gLod + log2((s) * (big)))
#else
vec2 on(Way w, vec3 d){ return vec2(dot(d, w.T), -dot(d, w.B)); }
#define PIC(t, w, l, s, big) (uRich > .5 ? textureGrad(t, vec3((w).p * (s), l), on(w, gX) * ((s) * SOFT), on(w, gY) * ((s) * SOFT)) : textureLod(t, vec3((w).p * (s), l), gLod + log2((s) * (big))))
#endif
/** two pictures of one kind, the higher stone over the lower; q: how much of the second came of it */
mediump vec4 col(mediump sampler2DArray t, Way a, Way b, float w, float l, float s, out float q){
  mediump vec4 c = PIC(t, a, l, s, 1024.); q = 0.; if (w > 0.){ mediump vec4 d = PIC(t, b, l, s, 1024.); q = over(c.a, d.a, w); c = mix(c, d, q); } return c;
}
mediump vec3 nor(mediump sampler2DArray t, Way a, Way b, float q, float l, float s, out mediump vec2 ra){
  mediump vec3 n = vec3(0); ra = vec2(0);
  if (q < .97){ mediump vec4 c = PIC(t, a, l, s, 1024.); ra = c.zw * (1. - q); n = (a.T * (c.x * 2. - 1.) + a.B * (c.y * 2. - 1.)) * (1. - q); }
  if (q > .03){ mediump vec4 c = PIC(t, b, l, s, 1024.); ra += c.zw * q; n += (b.T * (c.x * 2. - 1.) + b.B * (c.y * 2. - 1.)) * q; }
  return n;
}
const mat3 SLANT = mat3(.36, .48, -.8, -.8, .6, 0., .48, .64, .6); // (the grain lies across every wall at a slant: no cut through it looks like the one beside it)
/** the grain at p (already slanted), s times a metre: height, and where it rises to */
mediump vec4 grit(highp vec3 p, float s){ mediump vec4 g = textureLod(tGrit, p * s, max(gLod + log2(s * 64.) + .35, 0.)); return vec4(g.r, (g.gba * 2. - 1.) * SLANT); }
/** the same, drawn out along the cave's own directions: what water does */
mediump vec4 flute(highp vec3 p, vec3 s){ float m = max(s.x, s.y); mediump vec4 g = textureLod(tGrit, p * s, max(gLod + log2(m * 64.) + .35, 0.)); return vec4(g.r, (g.gba * 2. - 1.) * s / m); }
// height that is not there. On a PC the line of sight is followed down between the stones until it meets one. A headset only asks what stands between a place and the torch
float gPit = 0., gSelf = 1., pL, pS, pH = 0., pLod; Way P;
#ifdef LITE
float crest(vec2 p){ return textureLod(tDC, vec3(p * pS, pL), pLod).a; }
void sink(inout Way A, inout Way B, vec3 V, float l, float s, float high, float far){ P = A; pL = l; pS = s; pH = high; pLod = max(gLod + log2(s * 1024.), 0.) + 2.6; gPit = crest(A.p); }
void hide(vec3 l){ if (pH > 0.) gSelf = 1. - .75 * smoothstep(.05, .30, crest(P.p + vec2(dot(l, P.T), -dot(l, P.B)) / max(dot(l, cross(P.T, P.B)), .35) * .022) - gPit) * min(1., pH * 40.); }
#else
float pit(vec2 p){ return 1. - textureLod(tDC, vec3(p * pS, pL), pLod).a; }
void sink(inout Way A, inout Way B, vec3 V, float l, float s, float high, float far){
  pL = l; pS = s; pH = high *= .6; pLod = max(gLod + .9 + log2(s * 1024.), 0.); vec3 D = cross(A.T, A.B);
  vec2 way = -vec2(dot(V, A.T), -dot(V, A.B)) / max(dot(V, D), .3) * high; way *= min(1., high * 2.2 / (length(way) + 1e-4));
  float n = floor(mix(float(DIG), 5., clamp(far / 6.5, 0., 1.))), dz = 1. / n, z = 0., h = pit(A.p), z0 = 0., h0 = h;
  for (int i = 0; i < DIG; i++){ if (z >= h || z > .999) break; z0 = z; h0 = h; z += dz; h = pit(A.p + way * z); }
  float a = h0 - z0, b = z - h; if (z > 0.) z = mix(z0, z, clamp(a / max(a + b, 1e-4), 0., 1.));
  gPit = z; A.p += way * z; B.p += -vec2(dot(V, B.T), -dot(V, B.B)) / max(dot(V, cross(B.T, B.B)), .3) * high * z; P = A;
}
void hide(vec3 l){
  if (pH <= 0. || gPit < .04) return;
  vec2 way = vec2(dot(l, P.T), -dot(l, P.B)) / max(dot(l, cross(P.T, P.B)), .2) * pH * gPit; way *= min(1., .16 / (length(way) + 1e-4)); float o = 0.;
  for (int i = 1; i <= SHY; i++){ float t = (float(i) - .35) / float(SHY); o = max(o, (gPit * (1. - t) - pit(P.p + way * t)) * (1.3 - t * .6)); }
  gSelf = 1. - smoothstep(.03, .26, o) * .88 * min(1., pH * 40.);
}
#endif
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
}
/** dripstone and flowstone: not broken rock but what water has left there, a skin at a time. Flutes down it, fine ripples round it, a rough crystal grain; rust and black where the water
    brought them, dirt in the grooves. All of it noise in the rock itself: there is no picture of it, so there is none to see */
vec3 calcite(highp vec3 gp, float far, out vec3 b, out float rough, out float cav, out float h){
  float steep = 1. - smoothstep(.5, .95, abs(gN.y)), near = 1. - smoothstep(3., 9., far), at = 1. - smoothstep(1.2, 4., far);
  vec4 w = grit(gp, .47); highp vec3 p = vW + (w.gba + .2) * vec3(.03, .05, .03);
  // folds a hand wide, flutes a finger wide, both running down; beds of growth round it, a few centimetres high; the crystals
  vec4 m = flute(p, vec3(.83, .05, .83)), f = flute(p + .31, vec3(3.1, .21, 3.1)), r = flute(p + m.r * .05, vec3(.37, 2.9, .37)), g = grit(gp, 5.3);
  vec4 c = at > .01 ? chip(gp.yzx, 11.) : vec4(.5, 0., 0., 0.), q = near > .01 ? grit(gp + .5, 17.) : vec4(.5, 0., 0., 0.);
  m.r = UP(m.r); f.r = UP(f.r); r.r = UP(r.r); g.r = UP(g.r); q.r = UP(q.r); w.r = UP(w.r);
  // and the finest: one skin of stone over the other, a pencil line apart, wandering
  float ph = (p.y + .02 * m.r) * 430. + 9. * f.r + 7. * r.r + 5. * g.r, thin = (1. - smoothstep(1.2, 3.4, far)) * steep * smoothstep(.35, .6, w.r + (r.r - .5) * .8), line = sin(ph);
  h = .5 + (m.r - .5) * .34 * steep + (f.r - .5) * .36 * steep + (r.r - .5) * .26 * steep + (g.r - .5) * .30 + line * .05 * thin;
  b = -(m.gba * 1.3 * steep + f.gba * 1.0 * (.25 + .75 * steep) + r.gba * .9 * steep + g.gba * .55 + q.gba * .5 * near + c.gba * .24 * at); b.y -= cos(ph) * .28 * thin;
  float old = smoothstep(.34, .66, m.r * .6 + w.r * .4 + (r.r - .5) * .3), run_ = n31(vec3(p.xz * 5.3, p.y * .31) + 19.);
  vec3 k = mix(vec3(.43, .30, .175), vec3(.66, .575, .44), old); // honey where it is young and damp, cream where it is old
  k = mix(k, vec3(.37, .165, .062), .85 * smoothstep(.52, .70, f.r * .45 + vSlow.z * .35 + run_ * .25 + (g.r - .5) * .2)); // rust
  k = mix(k, vec3(.085, .072, .062), .85 * smoothstep(.57, .70, run_ * .5 + f.r * .3 + w.r * .2 + (g.r - .5) * .25)); // black, in streaks
  float dust = smoothstep(.25, .9, gN.y + (g.r - .5) * .9 - (h - .5)) * .75 + .5 * smoothstep(.55, .25, h); k = mix(k, vec3(.20, .15, .10) * (.6 + .8 * q.r), min(dust, .85)); // and dirt: on what looks up, and in the grooves
  k *= (.40 + .80 * smoothstep(.20, .60, h)) * (.72 + .56 * g.r) * (.70 + .60 * q.r) * (1. + .10 * line * thin) * (.88 + .24 * c.r);
  rough = clamp(.78 + .3 * (g.r - .5) + .1 * vSlow.w - .30 * at * smoothstep(.55, .75, c.r), .38, 1.); cav = .30 + .70 * smoothstep(.20, .55, h); return k;
}
vec3 stone(vec3 V, float far, vec3 dx, vec3 dy, vec3 T, vec3 l, float lit){
  float ln; gX = dx; gY = dy; highp vec3 gp = SLANT * vW;
  // one picture point for one point on the glass, between what it is along and across the slope
  gLod = log2(far * uPix / sqrt(max(abs(dot(V, gN)), .12))) + .1;
  mediump vec3 bump = vec3(0); mediump vec4 c = vec4(0); mediump vec2 ra = vec2(.8, 1.), r1;
  float drip = step(1.5, vK.x), loose = vK.x > .008 && vK.x < .9 ? vK.x * 2.9 : 0., lie = smoothstep(.66, .86, gN.y), fl = vMix.y * lie, ex = vMix.z, top = vMix.z * smoothstep(.74, .92, gN.y), seam = abs(vK.z), relief = .5, soft = 0., q0, q1;
  vec3 tint = mix(uTint, vK.z > 0. ? uTintB : uTintA, seam);
  if (loose == 0. && drip < .5 && max(fl, top) > .03) ground();
  // (depth is seen in the torch's light only, and given up where that ends)
  if (uRich > 1.5 && far < DEEP && drip < .5 && loose == 0. && lit > NIGHT * 2.){
    float on_ = (1. - smoothstep(DEEP * .5, DEEP, far)) * uEase.x * smoothstep(NIGHT * 2., NIGHT * 5., lit);
    if (fl > .42) sink(FA, FB, V, uClo.y, uCloS.y, uHigh.y * on_ * smoothstep(.42, .75, fl), far);
    #ifndef FLOW
    else if (top > .55) sink(FA, FB, V, uClo.z, uCloS.z, uHigh.z * on_ * smoothstep(.55, .8, top), far);
    #endif
  }
  #ifdef FLOW
  float cal = drip > .5 ? 1. : step(.02, ex) * .5 + step(.93, ex) * .5;
  #else
  float cal = drip;
  #endif
  if (loose > 0.){ c.rgb = pebble(floor(loose * 31.4 + .5), gp, far, bump, ra, relief); cal = 0.;
  } else if (cal < .98 && fl < .975){ // (under a full floor there is nothing to see of the wall)
    c.rgb = rock(gp, far, vMix.x, vK.z, bump, ra, relief);
    // close by, the scans' own small marks on it, where they lie flat: as they turn away from a picture it fades, and never draws out
    float near = (1. - smoothstep(4., 10., far)) * uKs.x; vec3 an = smoothstep(.62, .86, abs(gN));
    for (int i = 0; i < 3; i++) if (an[i] * near > .02){
      vec3 ax = vec3(0); ax[i] = gN[i] < 0. ? -1. : 1.; Way w = side(ax); float k = an[i] * near; mediump vec4 d = PIC(tDC, w, uClo.x, uCloS.x, 1024.), e = PIC(tDN, w, uClo.x, uCloS.x, 1024.);
      c.rgb *= mix(vec3(1.), clamp(d.rgb / (uMeD + .01), .35, 1.9), k); bump += (w.T * (e.x * 2. - 1.) + w.B * (e.y * 2. - 1.)) * k * 1.3; ra.x = mix(ra.x, e.z, .4 * k); ra.y *= mix(1., .5 + .5 * smoothstep(.08, .5, d.a), k); relief += (d.a - .5) * .5 * k;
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
  if (fl > .03 && drip < .5 && loose == 0.){
    mediump vec4 f = col(tDC, FA, FB, wF, uClo.y, uCloS.y, q0); float q = smoothstep(.30, .70, fl + (f.a - relief) * .55);
    if (q > .03){ float big = .74 + .52 * vSlow.y; c = mix(c, f * vec4(vec3(big), 1.), q); bump = mix(bump, nor(tDN, FA, FB, q0, uClo.y, uCloS.y, r1) * 1.55, q); r1.y *= mix(.45, 1., smoothstep(.05, .6, f.a)); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); cal *= 1. - q; }
  }
  #ifndef FLOW
  if (top > .05 && drip < .5 && loose == 0.){
    mediump vec4 f = col(tDC, FA, FB, wF, uClo.z, uCloS.z, q0); float q = smoothstep(.36, .66, top + (f.a - relief) * .5);
    if (q > .03){ c = mix(c, f, q); bump = mix(bump, nor(tDN, FA, FB, q0, uClo.z, uCloS.z, r1) * 1.5, q); r1.y *= mix(.5, 1., smoothstep(.05, .6, f.a)); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); }
  }
  #endif
  c.rgb *= tint * (loose > 0. ? .9 : 1.);
  // what no picture has: how the stone changes over the metres, where iron has run out of it, which edges are worn and which corners hold the dirt
  {
    mediump vec4 g = grit(gp, .31); float v = g.r, grey = dot(c.rgb, vec3(.33)), up = vK.w;
    c.rgb = mix(vec3(grey), c.rgb, .62 + .7 * vSlow.y) * mix(vec3(.74, .79, .84), vec3(1.24, 1.15, 1.02), smoothstep(.28, .72, v)); // cold and dark here, warm and light there
    float iron = smoothstep(.58, .80, v * .55 + vSlow.z * .6) * (1. - .6 * fl) * step(loose, 0.); c.rgb = mix(c.rgb, grey * vec3(1.55, .88, .46), iron * .5);
    c.rgb *= 1. + .30 * clamp(up, 0., 1.) + .42 * clamp(up, -1., 0.); ra.x = clamp(ra.x + (v - .5) * .16 + .08 * up, .3, 1.); bump -= g.gba * .10 * (1. - .5 * fl);
  }
  // and from arm's length the grain of the stone itself
  if (uRich > .5 && far < GRIT && loose == 0. && cal < .97 && fl > .03 && lit > NIGHT * 2.){
    float k = fl * (1. - smoothstep(GRIT * .35, GRIT, far)) * uEase.y * smoothstep(NIGHT * 2., NIGHT * 5., lit); mediump vec4 g = grit(gp, 2.3), f = grit(gp + .37, 9.1);
    c.rgb *= mix(1., (.66 + .66 * g.r) * (.72 + .56 * f.r), k * .55 * fl); bump -= (g.gba * .30 + f.gba * .34) * k * .6 * fl; ra.y *= mix(1., smoothstep(-.15, .45, g.r * .5 + f.r * .5), k * .5); relief += (f.r - .5) * .18 * k;
  }
  if (cal > .03){ // what water has left there
    vec3 b; float r, v, h; vec3 k = calcite(gp, far, b, r, v, h); k = mix(vec3(dot(k, vec3(.33))), k, uDrip.x * .6 + .4) * uDrip * .60 * (1. + .25 * clamp(vK.w, 0., 1.) + .4 * clamp(vK.w, -1., 0.));
    c.rgb = mix(c.rgb, k, cal); bump = mix(bump, b, cal); ra = mix(ra, vec2(r, v), cal); relief = mix(relief, h, cal); soft = cal;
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
  { // (where the bumps turn within one point on the glass, its shine is spread: else single points light up and go out as the head moves)
    vec3 nx = dFdx(n), ny = dFdy(n); rough = sqrt(sqrt(min(1., rough * rough * rough * rough + min(.35 * (dot(nx, nx) + dot(ny, ny)), .3)))); }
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
  vec3 V = cameraPosition - vW, dx = dFdx(vE), dy = dFdy(vE); float far = length(V); V /= far; gN = normalize(vN);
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
  vec3 c = mix(mix(vec3(.44, .41, .36), vec3(.70, .67, .61), veil), vec3(.25, .18, .12), dirt * .85) * (.62 + .62 * worn) * (.15 + .6 * max(veil, dirt)), l; float ln, nv = max(dot(n, V), .03), fr = pow(1. - nv, 4.);
  vec3 T = torch(gN, l, ln); ln = max(dot(n, l), 0.);
  vec3 b = vLight.rgb * vLight.rgb * 4. + bounce(vW, n) * mix(vLight.a, 1., .2), sum = b * c + b * (.25 + 1.1 * fr) * (1. - rough) * (.06 + .6 * fr), h = normalize(l + V);
  sum += T * ln * (c * .3183 + (.05 + .95 * pow(1. - max(dot(h, V), 0.), 5.)) * ggx(max(dot(n, h), 0.), ln, nv, rough));
  // light runs along inside and comes out at the edges and through the milk
  vec3 d = uLampPos - vW; float q = dot(d, d), cone = smoothstep(.70, .94, dot(-l, uLampDir)), glow = .05 + .45 * pow(clamp(dot(into, l) * .5 + .5, 0., 1.), 3.) + .75 * pow(1. - clamp(dot(V, gN), 0., 1.), 2.5); glow *= (.45 + 1.4 * veil) * (1. - .8 * dirt);
  sum += (uLampCol * uLampOn * cone / (q + 3.2) * .19 + bounce(vW + into * .8, -into) * .7) * glow * .5 * mix(vec3(1., .84, .66), vec3(.95, .98, 1.), veil);
  // what one would see in it: the rock behind, bent; planes it would split along; its edges (rock.js)
  float see = (1. - veil * .85) * (1. - dirt * .8) * .78; vec3 bp = vW + refract(-V, gN, .66) * .9, bd = bp - V * .9 - uLampPos; float bq = dot(bd, bd), pl = flank * smoothstep(.64, .74, n31(vec3(dot(bp, ac) * 27., along * .12, id)));
  sum += mix(vec3(.045, .036, .028), vec3(.36, .30, .23), smoothstep(.25, .8, n31(bp * 4.))) * (uLampCol * uLampOn * smoothstep(.72, .95, dot(bd * inversesqrt(bq), uLampDir)) / (bq + 3.2) * .2 + b * 1.1) * .8 * (1. + 1.1 * pl) * see * (1. - fr);
  sum += uLampCol * uLampOn * cone / (q + 3.2) * (.11 * pow(1. - clamp(dot(V, gN), 0., 1.), 3.) + .035 * pl * see) * (1. - dirt);
  for (int g = 0; g < uGlows; g++){ vec3 e = uGlowP[g] - vW; float r = dot(e, e); e *= inversesqrt(r); sum += uGlowC[g] * (max(dot(n, e), 0.) * .3 + glow * .2) * c / (r + 3.2); }
  gl_FragColor = vec4(sum * vAir.a + vAir.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  SHOWN
}`;

/** the colours of every scanned stone: asked of the pictures once, not for every point on the glass. Of each: as a whole; and in its cracks, mostly, and on its edges */
function means(renderer, u) {
  const n = 32;
  const t = new THREE.WebGLRenderTarget(n, n * 8, { depthBuffer: false });
  const m = new THREE.ShaderMaterial({
    uniforms: { t: { value: null } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `precision highp sampler2DArray; uniform sampler2DArray t; void main(){ gl_FragColor = vec4(sqrt(textureLod(t, vec3(gl_FragCoord.xy / ${n}., floor(gl_FragCoord.y / ${n}.)), 3.).rgb), 1.); }`,
    toneMapped: false,
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  q.frustumCulled = false;
  const c = new THREE.Camera();
  const px = new Uint8Array(n * n * 32);
  const was = renderer.getRenderTarget();
  const out = [u.tMC.value, u.tDC.value].map((v) => {
    m.uniforms.t.value = v;
    renderer.setRenderTarget(t);
    renderer.render(q, c);
    renderer.readRenderTargetPixels(t, 0, 0, n, n * 8, px);
    return Array.from({ length: 8 }, (_, l) => {
      const all = Array.from({ length: n * n }, (_, i) => [0, 1, 2].map((k) => (px[(l * n * n + i) * 4 + k] / 255) ** 2)).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
      const mean = (a, b) => ((part) => new THREE.Vector3(...[0, 1, 2].map((k) => part.reduce((s, x) => s + x[k], 0) / part.length)))(all.slice(a * n * n, b * n * n));
      return { all: mean(0, 1), ramp: [mean(0.03, 0.12), mean(0.38, 0.62), mean(0.86, 0.97)].map((x) => x.multiplyScalar(0.95 * ((x.x + x.y + x.z) / 3 + 0.01) ** 0.3)) }; // (not as white as paper)
    });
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
  const base = { ...shared, ...sky, uShadePx: { value: 1.6 / tier.shadow }, uPix: { value: 0.0006 }, uRich: { value: 2 }, uBias: { value: 0.00025 }, uHead: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector4(1, 2, 3, 4) }, uEase: { value: new THREE.Vector2(1, 1) } };
  const made = (fragmentShader, defines, uniforms) => Object.assign(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, defines: { ...n, ...(tier.show ? { SHOW: 1 } : {}), ...defines }, uniforms: { ...base, uGrow: { value: 1 }, ...uniforms } }), { userData: { eye: true } }); // (toEye has nothing to add)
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
        uMeC: { value: mean[0][L.a].all }, uMeD: { value: mean[1][L.d].all }, uMeF: { value: mean[1][L.floor].all },
        uRaA: { value: mean[0][L.a].ramp }, uRaB: { value: mean[0][L.b].ramp }, uRaC: { value: mean[0][k.before].ramp }, uRaD: { value: mean[0][L.b].ramp },
      });
      m.name = `rock:${room.id}`;
      return m;
    },
    crystal(room, lo, size) {
      const m = made(CRYSTAL, { CRYSTAL: 1 }, { uLo: { value: lo }, uSize: { value: size } });
      m.name = 'crystal';
      return m;
    },
    depth(lo, size) {
      return new THREE.ShaderMaterial({
        uniforms: { uLo: { value: lo }, uSize: { value: size }, uHead: base.uHead, uBand: base.uBand },
        vertexShader: `attribute vec4 aPos; uniform vec3 uLo, uSize; ${MELT}\nvoid main(){ vec3 p = uLo + aPos.xyz * uSize; gl_Position = projectionMatrix * viewMatrix * vec4(mix(p, uLo + aTo.xyz * uSize, melted(p)), 1.); }`,
        fragmentShader: '#include <packing>\nvoid main(){ gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }',
      });
    },
  };
}
