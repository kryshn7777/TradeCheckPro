/**
 * PITCH - vr/look.js: the same stone, crystal and air as rock.js and post.js make, in one pass and for two eyes at once.
 * A headset has no time for a chain of pictures: here every surface brings its own light, shadow, haze, exposure and film curve. What changes slowly (the haze between
 * eye and rock, the sun's column, the torch's beam in the mist) is worked out per corner, what one sees up close per pixel, noise comes out of a small 3D picture.
 */
import * as THREE from 'three';
import { GRADE } from '../grade.js';
import { shared, noiseFrom, GORE, CLOSE_SPAN, CLOSE_HIGH, AMBIENT, roomLook } from '../rock.js';
import { lattice, cube, GRIT, PEBBLE } from '../grit.js';
import { CORNER, SCAN, bands, shadows } from '../corner.js';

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
  shared.tNoise = cube(lattice(), THREE.RedFormat, false);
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

const VERT = /* glsl */ `
${CORNER}
varying highp vec3 vW, vE; varying vec3 vN; varying vec4 vAir, vSlow;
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
  vec3 p = corner(vN); vW = p; vE = p - cameraPosition; // (small numbers near the eye: what is asked of them from one point on the glass to the next comes out clean)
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
uniform mediump sampler2DArray tDC, tDN;
uniform vec3 uTint, uTintA, uTintB, uDrip; uniform float uWater, uWetK, uPix;
uniform vec4 uClo, uCloS; // close, floor, extra
uniform vec3 uKs; // how much of each
uniform vec3 uMeC, uMeD, uMeF; // the colour of the cliff, of the stone close by, of the floor, each as a whole
${LIGHT}
${GORE}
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
vec3 gM; float gBank = 0.; // how the rock really lies there (gN is eased); how much of the ground lies on a step: there it is laid on from the side
void ground(){
  float i = vSlow.x * 5. + vSlow.z * 2., f = fract(i); i = floor(i); Way w = side(vec3(0., 1., 0.)); vec3 m = gM;
  if (m.y > .84){ FA = turned(w, i); wF = smoothstep(.34, .66, f); if (wF > 0.) FB = turned(w, i + 1.); else FB = FA; return; }
  FA = turned(w, i + step(.5, f)); FB = turned(side(abs(m.x) > abs(m.z) ? vec3(m.x < 0. ? -1. : 1., 0., 0.) : vec3(0., 0., m.z < 0. ? -1. : 1.)), i); wF = gBank = smoothstep(.84, .62, m.y);
}
/** of two pictures w into each other: the higher stone wins, so the seam runs round the stones and not through them */
float over(float a, float b, float w){ return smoothstep(-.13, .13, w - .5 + (b - a) * 2. * w * (1. - w)); }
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
${GRIT}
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
${PEBBLE}
${SCAN}
vec3 stone(vec3 V, float far, vec3 dx, vec3 dy, vec3 T, vec3 l, float lit){
  float ln; gX = dx; gY = dy; highp vec3 gp = SLANT * vW;
  // one picture point for one point on the glass, between what it is along and across the slope
  gLod = log2(far * uPix / sqrt(max(abs(dot(V, gN)), .12))) + .1;
  mediump vec3 bump = vec3(0); mediump vec4 c = vec4(0); mediump vec2 ra = vec2(.8, 1.), r1;
  float drip = step(1.5, vK.x), loose = vK.x > .008 && vK.x < .9 ? vK.x * 2.9 : 0., fl = vMix.y * smoothstep(.15, .45, gN.y), ex = vMix.z, top = vMix.z * smoothstep(.74, .92, gN.y), seam = abs(vK.z), relief = .5, soft = 0., q0, q1;
  vec3 tint = mix(uTint, vK.z > 0. ? uTintB : uTintA, seam);
  #ifdef KIT
  c.rgb = scan(gp, far, bump, ra, relief) * tint; loose = 0.;
  #else
  gM = normalize(cross(dx, dy)); gM *= dot(gM, gN) < 0. ? -1. : 1.;
  if (loose == 0. && drip < .5 && max(fl, top) > .03) ground();
  // (depth is seen in the torch's light only, and given up where that ends)
  if (uRich > 1.5 && far < DEEP && drip < .5 && loose == 0. && lit > NIGHT * 2.){
    float on_ = (1. - smoothstep(DEEP * .5, DEEP, far)) * uEase.x * smoothstep(NIGHT * 2., NIGHT * 5., lit) * (1. - gBank);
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
    float near = (1. - smoothstep(4., 10., far)) * uKs.x; vec3 an = smoothstep(.62, .86, min(abs(gN), abs(gM)));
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
    vec3 b; float r, v, h; vec3 k = calcite(gp, far, b, r, v, h); k = mix(vec3(dot(k, vec3(.33))), k, uDrip.x * .6 + .4) * uDrip * .34 * (1. + .25 * clamp(vK.w, 0., 1.) + .4 * clamp(vK.w, -1., 0.));
    c.rgb = mix(c.rgb, k, cal); bump = mix(bump, b, cal); ra = mix(ra, vec2(r, v), cal); relief = mix(relief, h, cal); soft = cal;
  }
  #endif
  c.rgb *= .84 + .30 * vSlow.x;
  // (it runs where the rock is steep and stands where it is level. One goes over into the other softly, and by how the rock lies as a whole: each of its small bumps has a slope of its own)
  float run = mix(n31(vec3(vW.x * 4.3, vW.y * .5, vW.z * 4.3)), n31(vec3(vW.x * 4.3, vW.y * .5 + uTime * .16, vW.z * 4.3)), smoothstep(.85, .55, abs(normalize(vN).y)));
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
  #ifdef KIT
  #define WAY_ * max(.2, 1. + 1.2 * dot(n, vFrom))
  #else
  #define WAY_
  #endif
  vec3 base = (vLight.rgb * vLight.rgb * 4. WAY_ * (.72 + .28 * max(dot(n, gN), 0.)) * mix(1., cav, .6) + bounce(vW, n) * mix(ao, 1., .06));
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
  #ifdef KIT
  gN = normalize(turned(vQ, texture(tKN, vUv).xyz * 2. - 1.004));
  #endif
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

/** everything the rooms are made of, for lots.js. `fine`: a PC draws it; n: steps through the mist */
export function looks(stone, cave, tier) {
  const n = { AIR_N: tier.mist, ...(tier.full ? {} : { LITE: 1 }) };
  const mean = stone.means;
  Object.assign(shared, stone.cubes);
  const inv = (v) => 1 / v;
  if (!tier.full) for (const t of Object.values(stone.u)) t.value.anisotropy = Math.min(4, t.value.anisotropy); // (each of these costs four looks at a picture, on a slope)
  const base = { ...shared, ...sky, uShadePx: { value: 1.6 / tier.shadow }, uPix: { value: 0.0006 }, uBias: { value: 0.00025 }, ...bands() };
  const made = (fragmentShader, defines, uniforms) => Object.assign(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, defines: { ...n, ...(tier.show ? { SHOW: 1 } : {}), ...defines }, uniforms: { ...base, uGrow: { value: 1 }, ...uniforms } }), { userData: { eye: true } }); // (toEye has nothing to add)
  /** what belongs to a room, whatever of its stone is drawn */
  const own = (room) => {
    const k = roomLook(room, cave.rooms);
    const L = room.look;
    return {
      ...stone.u, ...k.u,
      uClo: { value: new THREE.Vector4(L.d, L.floor, L.extra, 0) }, uCloS: { value: new THREE.Vector4(...[L.d, L.floor, L.extra].map((q) => inv(CLOSE_SPAN[q])), 0) },
      uHigh: { value: new THREE.Vector3(...[L.d, L.floor, L.extra].map((q) => CLOSE_HIGH[q])) },
      uKs: { value: new THREE.Vector3(k.kd, k.ka, k.kb) },
      uMeC: { value: mean[0][L.a].all }, uMeD: { value: mean[1][L.d].all }, uMeF: { value: mean[1][L.floor].all },
      uRaA: { value: mean[0][L.a].ramp }, uRaB: { value: mean[0][L.b].ramp }, uRaC: { value: mean[0][k.before].ramp }, uRaD: { value: mean[0][L.b].ramp },
    };
  };
  const sizes = { DIG: tier.fine ? 16 : 6, SHY: tier.fine ? 6 : 2, DEEP: tier.fine ? '7.5' : '5.', GRIT: tier.fine ? '7.' : '4.' };
  return {
    base,
    /** the scanned rocks of a room (kit.js); list: which of them, and how finely */
    kit: (room, kit) => (list) => Object.assign(made(ROCK, { KIT: 1, ...sizes }, { ...own(room), ...kit.u, ...list }), { name: `kit:${room.id}` }),
    rock(room, lo, size) {
      const m = made(ROCK, { ...(room.look.flow > 0 ? { FLOW: 1 } : {}), ...sizes }, { ...own(room), uLo: { value: lo }, uSize: { value: size } });
      m.name = `rock:${room.id}`;
      return m;
    },
    crystal(room, lo, size) {
      const m = made(CRYSTAL, { CRYSTAL: 1 }, { uLo: { value: lo }, uSize: { value: size } });
      m.name = 'crystal';
      return m;
    },
    ...shadows(base),
  };
}
