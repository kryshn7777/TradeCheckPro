/**
 * PITCH - vr/look.js: the same stone, crystal and air as rock.js and post.js make, in one pass and for two eyes at once.
 * A headset has no time for a chain of pictures: here every surface brings its own light, shadow, haze, exposure and film curve. What changes slowly (the haze between
 * eye and rock, the sun's column, the torch's beam in the mist) is worked out per corner, what one sees up close per pixel, noise comes out of a small 3D picture.
 */
import * as THREE from 'three';
import { shared, noiseFrom, CLIFF_SPAN, CLOSE_SPAN, AMBIENT, roomLook } from '../rock.js';

/** the lens's own curve (post.js, film), for every material that is drawn straight to the eye */
const FILM = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
  mat3 a = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777), b = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  vec3 x = a * (color * toneMappingExposure * 1.05); x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081); return clamp(b * x, 0., 1.); }`;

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
  uFall: { value: new THREE.Vector4(4.2, -100, -44.4, 0) },
  uAmb: { value: new THREE.Color(0, 0, 0) },
  uGlowP: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  uGlowC: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  uGlows: { value: 0 },
  tShade: { value: null },
  uShadeM: { value: new THREE.Matrix4() },
  uLampOn: { value: 1 },
  tCookie: { value: null },
};

const VERT = /* glsl */ `
attribute vec4 aPos, aNor, aLight, aMix;
uniform vec3 uLo, uSize;
varying highp vec3 vW; varying vec3 vN; varying vec4 vLight, vMix; varying vec3 vK; varying vec4 vAir;
#ifdef CRYSTAL
flat varying vec3 vAx;
#endif
uniform vec3 uLampPos, uLampDir, uLampCol, uAmb, uSun; uniform float uTime, uMist, uSunOn, uLampOn; uniform vec4 uFall;
${NOISE3}
float hg(float c, float g){ float k = 1. + g * g - 2. * g * c; return (1. - g * g) / (12.566 * k * sqrt(k)); }
// the mist between the eye and this corner: what it swallows, and what it has caught of the torch and of the day
vec4 haze(vec3 o, vec3 p){
  vec3 dir = p - o; float far = length(dir), T = 1., prev = .15; dir /= far; far = min(far, 34.); vec3 L = vec3(0);
  for (int i = 0; i < AIR_N; i++){
    float f = (float(i) + .5) / float(AIR_N), t = .15 + (far - .15) * f * f, e1 = (float(i) + 1.) / float(AIR_N), t1 = .15 + (far - .15) * e1 * e1, dt = max(t1 - prev, 0.); prev = t1;
    vec3 q = o + dir * t; float m = uMist * (.25 + 1.5 * smoothstep(.3, .8, n31(q * vec3(.42, .6, .42) + vec3(uTime * .06, -uTime * .035, uTime * .04))));
    float fd = length((q - uFall.xyz).xz); if (uFall.w > 0. && q.y < uFall.y) m += uFall.w * exp(-fd * fd * .16);
    vec3 s = uAmb, l = uLampPos - q; float r = dot(l, l); l /= sqrt(r);
    float cone = smoothstep(.72, .97, dot(-l, uLampDir)); s += uLampCol * uLampOn * cone * cone * hg(dot(l, dir), .4) / (r + 1.) * smoothstep(.15, 6., r);
    if (uSunOn > 0.){ vec3 g = q + uSun * max(0., (5. - q.y) / uSun.y); float h = length(g.xz + vec2(n31(g * .5) * 1.6 - .8));
      s += vec3(1., .93, .78) * smoothstep(4.6, 3.2, h) * smoothstep(-24., -2., q.y) * (.55 + .45 * n31(vec3(g.xz * 1.1, 3.))) * uSunOn * (hg(dot(uSun, dir), .5) + .05); }
    float e = exp(-(m * .009 + .0012) * dt); L += T * s * (1. - e); T *= e;
  }
  return vec4(L, T);
}
void main(){
  vec3 p = uLo + aPos.xyz * uSize; float k = aPos.w * 65535. + .5, b = floor(k / 256.);
  vW = p; vN = aNor.xyz; vLight = aLight; vMix = aMix;
  vK = vec3(floor(mod(k, 256.) / 64. + .1), max(aNor.w, 0.), (b - 128.) / 127.);
  #ifdef CRYSTAL
  vAx = aMix.xyz * 2. - 1. + (vec3(b, aNor.w * 127. + 127., aMix.w * 255.) - vec3(128., 127., 128.)) / 32385.;
  #endif
  vAir = haze(cameraPosition, p);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

const LIGHT = /* glsl */ `
precision highp sampler2DShadow;
varying highp vec3 vW; varying vec3 vN; varying vec4 vLight, vMix; varying vec3 vK; varying vec4 vAir;
uniform vec3 uLampPos, uLampDir, uLampCol; uniform float uTime, uLampOn;
uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform int uGlows;
uniform sampler2DShadow tShade; uniform sampler2D tCookie; uniform mat4 uShadeM; uniform float uShadePx;
${NOISE3}
${AMBIENT}
/** what of the torch arrives: its picture, its reach, the shadow */
vec3 torch(vec3 n, out vec3 l, out float ln){
  vec3 d = uLampPos - vW; float q = dot(d, d); l = d * inversesqrt(q); ln = dot(n, l);
  float a = dot(-l, uLampDir); if (uLampOn < .5 || a < .607) return vec3(0);
  vec4 c = uShadeM * vec4(vW + n * (.012 + .004 * sqrt(q)), 1.); c.xyz /= c.w; c.z -= .0009;
  float s = texture(tShade, c.xyz + vec3(-.94, -.40, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(.40, -.94, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(.94, .40, 0.) * uShadePx) + texture(tShade, c.xyz + vec3(-.40, .94, 0.) * uShadePx);
  float w = 1. - min(q * q / 1.296e7, 1.);
  return uLampCol * texture2D(tCookie, c.xy).rgb * (s * .25 * smoothstep(.606, .851, a) * w * w / (q + 3.2));
}
float ggx(float nh, float nl, float nv, float r){ float a = r * r, a2 = a * a, d = nh * nh * (a2 - 1.) + 1.; return .5 * a2 / (3.14159 * d * d * max(mix(2. * nl * nv, nl + nv, a), .04)); }
`;

const ROCK = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tMC, tMN, tDC, tDN;
uniform vec3 uTint, uTintA, uTintB, uDrip; uniform float uWater, uWetK, uPix;
uniform vec4 uLay, uLayS; // a, b, before, after: which cliff, and one over its size
uniform vec4 uClo, uCloS; // close, floor, extra
uniform vec3 uKs; // how much of each
${LIGHT}
vec3 gN; ivec2 gAx; vec2 gA, gB; float wa, wb, gLod;
#ifdef FINE
vec2 dAx, dAy, dBx, dBy;
#define PIC(t, p, px, py, l, s, big) textureGrad(t, vec3((p) * (s), l), (px) * (s), (py) * (s))
#else
#define PIC(t, p, px, py, l, s, big) textureLod(t, vec3((p) * (s), l), gLod + log2((s) * (big)))
#endif
vec2 side(vec3 v, int k){ return k == 0 ? vec2(v.z, -v.y) : k == 1 ? v.xz : vec2(v.x, -v.y); }
vec3 lift(vec2 t, int k){ return k == 0 ? vec3(0, t.y, t.x) : k == 1 ? vec3(t.x, 0, -t.y) : vec3(t.x, t.y, 0); }
const vec3 PUT = vec3(0., 5.3, 11.7);
#define COL(t, l, s, big) ((wa > .04 ? wa * PIC(t, gA, dAx, dAy, l, s, big) : vec4(0)) + (wb > .04 ? wb * PIC(t, gB, dBx, dBy, l, s, big) : vec4(0)))
vec3 nrm(vec4 a, vec4 b){ return lift(a.xy * 2. - 1., gAx.x) * wa + lift(b.xy * 2. - 1., gAx.y) * wb; }
vec3 NRM(sampler2DArray t, float l, float s, float big, out vec2 ra){
  vec4 a = vec4(.5, .5, 0., 0.), b = a;
  if (wa > .04) a = PIC(t, gA, dAx, dAy, l, s, big);
  if (wb > .04) b = PIC(t, gB, dBx, dBy, l, s, big);
  ra = a.zw * wa + b.zw * wb; return nrm(a, b);
}
#ifdef FLOW
float drops(vec3 p){ float r = n31(vec3(p.xz * 7., p.y * 1.1)); return n31(vec3(p.xz * 2.2, p.y * 30. + r * 5.)) * .55 + r * .9; }
#endif
void main(){
  vec3 V = cameraPosition - vW; float far = length(V); V /= far;
  gN = normalize(vN); vec3 a = abs(gN);
  int i = a.x > a.y ? (a.x > a.z ? 0 : 2) : (a.y > a.z ? 1 : 2), s = a.x < a.y ? (a.x < a.z ? 0 : 2) : (a.y < a.z ? 1 : 2), j = 3 - i - s; if (i == s) j = (i + 1) % 3;
  gAx = ivec2(i, j); gA = side(vW, i) + PUT[i]; gB = side(vW, j) + PUT[j];
  float w0 = clamp((a[i] - .5773) * 2.366, 0., 1.), w1 = clamp((a[j] - .5773) * 2.366, 0., 1.), t = w0 + w1 + 1e-4; wa = w0 / t; if (wa < .04) wa = 0.; if (wa > .96) wa = 1.; wb = 1. - wa;
  #ifdef FINE
  vec3 dx = dFdx(vW), dy = dFdy(vW); dAx = side(dx, i); dAy = side(dy, i); dBx = side(dx, j); dBy = side(dy, j);
  #endif
  // one picture point for one point on the glass, between what it is along and across the slope
  gLod = log2(far * uPix / sqrt(max(abs(dot(V, gN)), .12))) - .35;
  float drip = step(1.5, vK.x), fl = vMix.y, ex = vMix.z, seam = abs(vK.z), relief = .5, soft = 0.; vec2 ra = vec2(.8, 1.), r1; vec3 bump = vec3(0); vec4 c = vec4(0);
  vec3 tint = mix(uTint, vK.z > 0. ? uTintB : uTintA, seam);
  #ifdef FLOW
  float cal = drip > .5 ? 1. : step(.02, ex) * .5 + step(.93, ex) * .5;
  #else
  float cal = drip;
  #endif
  if (cal < .98){
    float wB = vMix.x, k2 = (n31(vW * 1.7) * .5 + n31(vW * 6.1) * .25 - .375) * .8 * step(.02, wB);
    vec4 cA = vec4(0), cB = vec4(0);
    if (wB < .98) cA = COL(tMC, uLay.x, uLayS.x, 1024.) * vec4(vec3(uKs.y), 1.);
    if (wB > .02) cB = COL(tMC, uLay.y, uLayS.y, 1024.) * vec4(vec3(uKs.z), 1.);
    float hA = cA.a + (1. - wB) * 1.3, hB = cB.a + (wB + k2) * 1.3, m0 = max(hA, hB) - .6; vec2 ab = max(vec2(hA, hB) - m0, 0.); ab /= ab.x + ab.y;
    c = cA * ab.x + cB * ab.y; ra = vec2(0);
    if (ab.x > .06){ bump += NRM(tMN, uLay.x, uLayS.x, 1024., r1) * ab.x; ra += r1 * ab.x; }
    if (ab.y > .06){ bump += NRM(tMN, uLay.y, uLayS.y, 1024., r1) * ab.y; ra += r1 * ab.y; }
    ra /= max(ab.x * step(.06, ab.x) + ab.y * step(.06, ab.y), .1);
    if (seam > .04){
      float l = vK.z > 0. ? uLay.w : uLay.z, k = vK.z > 0. ? uLayS.w : uLayS.z; vec4 e = COL(tMC, l, k, 1024.); float q = smoothstep(.35, .65, seam + (e.a - c.a) * .4);
      if (q > .03){ c = mix(c, e, q); bump = mix(bump, NRM(tMN, l, k, 1024., r1), q); ra = mix(ra, r1, q); }
    }
    bump *= 1.1;
    float near = 1. - smoothstep(6., 15., far);
    if (near > .01){
      vec4 d = COL(tDC, uClo.x, uCloS.x, 1024.); relief = mix(.5, d.a, near);
      c.rgb *= mix(vec3(1.), clamp(d.rgb / (textureLod(tDC, vec3(.5, .5, uClo.x), 9.).rgb + .01), .25, 2.2), uKs.x * near * (1. - seam * .8));
      bump += NRM(tDN, uClo.x, uCloS.x, 1024., r1) * near * 1.05; ra = vec2(mix(ra.x, r1.x, .5 * near), ra.y * mix(1., r1.y, near));
    }
  }
  #ifdef FLOW
  if (drip < .5) cal = smoothstep(.34, .60, ex + (n31(vW * vec3(9., 1.4, 9.)) * .6 + n31(vW * vec3(31., 6., 31.)) * .4 - .5) * .42 - (relief - .5) * .3) * (1. - smoothstep(.45, .8, fl));
  #endif
  if (fl > .03 && drip < .5){
    vec4 f = COL(tDC, uClo.y, uCloS.y, 1024.); float q = smoothstep(.30, .70, fl + (f.a - relief) * .55);
    if (q > .03){ float big = .74 + .52 * n31(vW * .6 + 7.); c = mix(c, f * vec4(vec3(big), 1.), q); bump = mix(bump, NRM(tDN, uClo.y, uCloS.y, 1024., r1) * 1.25, q); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); cal *= 1. - q; }
  }
  #ifndef FLOW
  if (ex > .05 && drip < .5){
    vec4 f = COL(tDC, uClo.z, uCloS.z, 1024.); float up = smoothstep(.1, .6, gN.y), q = smoothstep(.36, .66, ex * mix(uClo.z == 5. ? .75 : .25, 1., up) + (f.a - relief) * .5);
    if (q > .03){ c = mix(c, f, q); bump = mix(bump, NRM(tDN, uClo.z, uCloS.z, 1024., r1) * 1.2, q); ra = mix(ra, r1, q); relief = mix(relief, f.a, q); }
  }
  #endif
  c.rgb *= tint;
  if (cal > .03){ // flowstone: a skin at a time, over the marks of stone
    float slow = n31(vW * vec3(.9, .28, .9) + 3.), rust = smoothstep(.45, .8, n31(vec3(vW.xz * 2.6, vW.y * .5) + 9.) * .75 + slow * .35), h = .7;
    vec3 b = vec3(0), k = mix(vec3(.60, .52, .42), vec3(.80, .76, .69), slow); k = mix(k, vec3(.47, .27, .13), rust * .62);
    #ifdef FLOW
    if (far < 14.){ const float e = .012; h = drops(vW); vec3 t1 = normalize(cross(gN, vec3(.02, 1., .03))), t2 = cross(gN, t1); b = -(t1 * (drops(vW + t1 * e) - h) + t2 * (drops(vW + t2 * e) - h)) / e * .019 * (1. - smoothstep(7., 14., far)); }
    #endif
    k *= (.80 + .26 * h) * .68; k = mix(vec3(dot(k, vec3(.33))), k, uDrip.x * .6 + .4) * uDrip;
    vec4 e4 = COL(tMC, 3., .1111, 1024.); float l = dot(e4.rgb, vec3(.33)); k *= mix(1., clamp(l * 2.6, .35, 1.35), .62); k = mix(k, k * vec3(1.05, .82, .60), smoothstep(.5, .15, l) * .6);
    vec2 r2; b += NRM(tMN, 3., .1111, 1024., r2) * .45;
    c.rgb = mix(c.rgb, k, cal); bump = mix(bump, b, cal); ra = mix(ra, vec2(mix(.42, r2.x, .35), clamp(.62 + h * .34, 0., 1.)), cal); soft = cal;
  }
  c.rgb *= .84 + .30 * n31(vW * .31);
  float run = n31(vec3(vW.x * 4.3, vW.y * .5 + uTime * .16 * step(abs(gN.y), .7), vW.z * 4.3));
  float wet = clamp(vMix.w * 1.3 * uWetK - .1 + (run - .5) * .8 - (relief - .5) * .8, 0., 1.), under = smoothstep(.05, -.12, vW.y - uWater);
  wet = max(wet, max(under, smoothstep(.55, 0., vW.y - uWater) * .9)); wet = smoothstep(.2, .7, wet);
  float cav = ra.y, rough = clamp(mix(max(ra.x, .42), .15 + ra.x * .25, wet), .16, 1.), kw = wet * (1. - .6 * soft);
  c.rgb = pow(max(c.rgb, 0.), vec3(1. + .35 * kw)) * (1. - .28 * kw);
  bump *= 1. - .3 * wet; bump -= gN * dot(bump, gN); vec3 n = normalize(gN + bump);
  // light: the torch, what it throws back, what was there before, small fires
  float ao = vLight.a * mix(.35, 1., cav), nv = max(dot(n, V), .03), ln; vec3 l, T = torch(gN, l, ln); ln = max(dot(n, l), 0.);
  float fr = pow(1. - nv, 4.); vec3 sum = vec3(0);
  vec3 base = (vLight.rgb * vLight.rgb * 4. * (.72 + .28 * max(dot(n, gN), 0.)) * mix(1., cav, .6) + bounce(vW, n) * mix(ao, 1., .06));
  sum += base * c.rgb * mix(1., cav, .15) + base * (.35 + 1.2 * fr) * (1. - rough) * (.04 + .5 * fr * (1. - rough));
  if (T.r + T.g > 0.){
    vec3 h = normalize(l + V); float F = .04 + .96 * pow(1. - max(dot(h, V), 0.), 5.), keep = mix(1., cav, .7) * mix(1., vLight.a, .35);
    sum += T * ln * (c.rgb * .3183 * keep + F * ggx(max(dot(n, h), 0.), ln, nv, rough) * mix(1., cav, .8));
  }
  float thin = max(vK.y, soft * .3);
  if (thin > .2){
    vec3 d = uLampPos - vW; float q = dot(d, d), cone = smoothstep(.72, .93, dot(-l, uLampDir));
    float back = pow(clamp(dot(V, -normalize(l + gN * .35)), 0., 1.), 2.2) * .9 + clamp(-dot(gN, l) * .6 + .4, 0., 1.) * .32;
    sum += uLampCol * uLampOn * cone * back * thin * thin / (q + 2.6) * vec3(1., .50, .22) * (.5 + c.rgb) * .55;
  }
  for (int g = 0; g < uGlows; g++){ vec3 d = uGlowP[g] - vW; float q = dot(d, d); d *= inversesqrt(q); vec3 h = normalize(d + V); float k = max(dot(n, d), 0.) / (q + 3.2);
    sum += uGlowC[g] * k * (c.rgb * .3183 * ao + .05 * ggx(max(dot(n, h), 0.), max(dot(n, d), 0.), nv, max(rough, .3))); }
  // under still water the red goes first, then the rest
  float dip = uWater - vW.y; if (dip > 0. && cameraPosition.y > uWater){ vec3 W = exp(-vec3(.52, .20, .17) * 1.35 * dip / max(V.y, .06)); sum = sum * W + vec3(.002, .006, .007) * (1. - W.g); }
  gl_FragColor = vec4(sum * vAir.a + vAir.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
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
  float dirt = smoothstep(.52, .8, n31(vW * 1.1 + 5.) * .62 + n31(vW * 9.) * .28 + max(gN.y, 0.) * .18), rough = .10 + .20 * rib * rib + .45 * dirt;
  vec3 c = mix(mix(vec3(.62, .60, .57), vec3(.90, .89, .87), veil), vec3(.34, .25, .17), dirt * .75) * mix(.55, 1., veil), l; float ln, nv = max(dot(n, V), .03), fr = pow(1. - nv, 4.);
  vec3 T = torch(gN, l, ln); ln = max(dot(n, l), 0.);
  vec3 b = vLight.rgb * vLight.rgb * 4. + bounce(vW, n) * mix(vLight.a, 1., .2), sum = b * c + b * (.4 + 1.6 * fr) * (.06 + .6 * fr), h = normalize(l + V);
  sum += T * ln * (c * .3183 + (.05 + .95 * pow(1. - max(dot(h, V), 0.), 5.)) * ggx(max(dot(n, h), 0.), ln, nv, rough));
  // light runs along inside and comes out at the edges and through the milk
  vec3 d = uLampPos - vW; float q = dot(d, d), cone = smoothstep(.70, .94, dot(-l, uLampDir)), glow = .05 + .45 * pow(clamp(dot(into, l) * .5 + .5, 0., 1.), 3.) + .75 * pow(1. - clamp(dot(V, gN), 0., 1.), 2.5); glow *= (.45 + 1.4 * veil) * (1. - .8 * dirt);
  sum += (uLampCol * uLampOn * cone / (q + 3.2) * .19 + bounce(vW + into * .8, -into) * .7) * glow * mix(vec3(1., .84, .66), vec3(.95, .98, 1.), veil);
  for (int g = 0; g < uGlows; g++){ vec3 e = uGlowP[g] - vW; float r = dot(e, e); e *= inversesqrt(r); sum += uGlowC[g] * (max(dot(n, e), 0.) * .3 + glow * .2) * c / (r + 3.2); }
  gl_FragColor = vec4(sum * vAir.a + vAir.rgb, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** everything the rooms are made of, for lots.js. `fine`: a PC draws it; n: steps through the mist */
export function looks(stone, cave, tier) {
  const n = { AIR_N: tier.mist };
  const inv = (v) => 1 / v;
  const base = { ...shared, ...sky, uShadePx: { value: 1.6 / tier.shadow }, uPix: { value: 0.0006 } };
  const made = (fragmentShader, defines, uniforms) => Object.assign(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, defines: { ...n, ...defines }, uniforms: { ...base, ...uniforms } }), { userData: { eye: true } }); // (toEye has nothing to add)
  return {
    base,
    rock(room, lo, size) {
      const k = roomLook(room, cave.rooms);
      const L = room.look;
      const m = made(ROCK, { ...(L.flow > 0 ? { FLOW: 1 } : {}), ...(tier.fine ? { FINE: 1 } : {}) }, {
        ...stone.u, ...k.u, uLo: { value: lo }, uSize: { value: size },
        uLay: { value: new THREE.Vector4(L.a, L.b, k.before, L.b) }, uLayS: { value: new THREE.Vector4(...[L.a, L.b, k.before, L.b].map((q) => inv(CLIFF_SPAN[q]))) },
        uClo: { value: new THREE.Vector4(L.d, L.floor, L.extra, 0) }, uCloS: { value: new THREE.Vector4(...[L.d, L.floor, L.extra].map((q) => inv(CLOSE_SPAN[q])), 0) },
        uKs: { value: new THREE.Vector3(k.kd, k.ka, k.kb) },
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
        uniforms: { uLo: { value: lo }, uSize: { value: size } },
        vertexShader: 'attribute vec4 aPos; uniform vec3 uLo, uSize; void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(uLo + aPos.xyz * uSize, 1.); }',
        fragmentShader: '#include <packing>\nvoid main(){ gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }',
      });
    },
  };
}
