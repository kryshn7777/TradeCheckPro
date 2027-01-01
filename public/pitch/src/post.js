/**
 * PITCH - post.js: what the air and the lens do. The picture is made in light (HDR), then: crevices darkened, the lamp's beam and the mist it lies in,
 * still water (with what stands over it in it), glare, film. Nothing here ever moves the camera.
 */
import { GRADE } from './grade.js';
import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }';
const COMMON = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth; uniform mat4 uProjInv, uView, uViewInv, uProj; uniform vec2 uRes; uniform float uTime, uNear, uFar;
float zAt(vec2 uv){ float d = texture2D(tDepth, uv).x; float n = d * 2. - 1.; return 2. * uNear * uFar / (uFar + uNear - n * (uFar - uNear)); }
vec3 viewAt(vec2 uv){ float z = zAt(uv); vec4 p = uProjInv * vec4(uv * 2. - 1., 1., 1.); vec3 r = p.xyz / p.w; return r / -r.z * z; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float n31(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

const AO = /* glsl */ `
uniform float uK;
void main(){
  vec3 p = viewAt(vUv); if (-p.z > 70.){ gl_FragColor = vec4(1); return; }
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  float r = .55, px = min(r * uK / -p.z, 90.), a0 = ign(gl_FragCoord.xy) * 6.2831853, o = 0.;
  for (int i = 0; i < AO_N; i++){
    float f = (float(i) + .5) / float(AO_N), a = a0 + f * 6.2831853 * 3.;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * px * f / uRes;
    vec3 v = viewAt(uv) - p; float d = dot(v, v);
    o += max(0., dot(v, n) - .02 + p.z * .0012) / (d + .02) * smoothstep(r * r * 2.2, 0., d);
  }
  gl_FragColor = vec4(clamp(1. - o * .62 * r * 2. / float(AO_N) * 2., 0., 1.), -p.z * .02, 0., 1.);
}`;

const BLUR = /* glsl */ `
uniform sampler2D tIn; uniform vec2 uDir;
void main(){
  vec4 c = texture2D(tIn, vUv); float w = 1., s = c.r;
  for (int i = -3; i <= 3; i++){ if (i == 0) continue; vec4 q = texture2D(tIn, vUv + uDir * float(i)); float k = max(0., 1. - abs(q.g - c.g) * 40. / (c.g + .02)) ; s += q.r * k; w += k; }
  gl_FragColor = vec4(s / w, c.g, 0., 1.);
}`;

const AIR = /* glsl */ `
#include <packing>
uniform sampler2D tShadow; uniform mat4 uShadowM; uniform vec3 uLampPos, uLampDir, uLampCol, uAmb, uSun; uniform float uMist, uLampOn, uSunOn;
uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform vec4 uFall;
float hg(float c, float g){ float k = 1. + g * g - 2. * g * c; return (1. - g * g) / (12.566 * k * sqrt(k)); }
void main(){
  vec3 vp = viewAt(vUv); float zmax = length(vp); vec3 dir = normalize(mat3(uViewInv) * vp), o = uViewInv[3].xyz;
  float far = min(zmax, 34.), j = ign(gl_FragCoord.xy), T = 1.; vec3 L = vec3(0);
  float prev = .15;
  for (int i = 0; i < AIR_N; i++){
    float f = (float(i) + j) / float(AIR_N), t = .15 + (far - .15) * f * f, dt = max(t - prev, 0.); prev = t;
    vec3 p = o + dir * t;
    float m = uMist * (.25 + 1.5 * smoothstep(.3, .8, n31(p * vec3(.42, .6, .42) + vec3(uTime * .06, -uTime * .035, uTime * .04))));
    float fd = length((p - uFall.xyz).xz); if (uFall.w > 0. && p.y < uFall.y) m += uFall.w * exp(-fd * fd * .16) * smoothstep(0., 3.5, uFall.y - p.y);
    vec3 s = uAmb;
    vec3 l = uLampPos - p; float q = dot(l, l); l /= sqrt(q);
    float cone = smoothstep(.72, .97, dot(-l, uLampDir)); cone *= cone;
    if (cone > .001 && uLampOn > 0.){
      vec4 sc = uShadowM * vec4(p, 1.); vec3 u = sc.xyz / sc.w; float lit = 1.;
      #ifdef AIR_SHADOW
      if (u.x > 0. && u.x < 1. && u.y > 0. && u.y < 1.) lit = step(u.z - .0006, unpackRGBAToDepth(texture2D(tShadow, u.xy)));
      #endif
      s += uLampCol * cone * lit * hg(dot(l, dir), .4) / (q + 1.) * smoothstep(.15, 6., q);
    }
    if (uSunOn > 0.){ // daylight falls through the mouth in a slanted column
      vec3 g = p + uSun * max(0., (5. - p.y) / uSun.y); float r = length(g.xz + vec2(n31(g * .5) * 1.6 - .8));
      float inn = smoothstep(4.6, 3.2, r) * smoothstep(-24., -2., p.y) * (.55 + .45 * n31(vec3(g.xz * 1.1, 3.)));
      s += vec3(1., .93, .78) * inn * uSunOn * (hg(dot(uSun, dir), .5) + .05);
    }
    float e = exp(-(m * .009 + .0012) * dt); L += T * s * (1. - e); T *= e;
  }
  // the glow in the air round small lights, in one step
  for (int i = 0; i < 4; i++){
    if (uGlowC[i].r + uGlowC[i].g + uGlowC[i].b < .001) continue;
    vec3 v = uGlowP[i] - o; float b = dot(v, dir), h = sqrt(max(dot(v, v) - b * b, 0.) + .012);
    float a = (atan((zmax - b) / h) + atan(b / h)) / h; L += uGlowC[i] * a * uMist * .0046;
  }
  gl_FragColor = vec4(L, T);
}`;

const WATER = /* glsl */ `
#ifdef MIRROR
uniform sampler2D tMirror; uniform mat4 uMirror; uniform float uMirrorOn;
#endif
uniform sampler2D tIn; uniform vec4 uPool; uniform vec3 uLampPos, uLampDir, uLampCol, uDeep, uAmb; uniform vec3 uRing[6]; uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform vec3 uFlow; // (where it runs, m/s, and how wild)
vec3 rip(vec2 w, float d){
  vec2 g = vec2(0), p = w - uFlow.xy * uTime;
  float e = .06, k = 1. / (1. + d * .09);
  float a = n31(vec3(p * 1.7, uTime * .28)), ax = n31(vec3((p + vec2(e, 0)) * 1.7, uTime * .28)), ay = n31(vec3((p + vec2(0, e)) * 1.7, uTime * .28));
  g += (vec2(ax, ay) - a) / e * .0085 * k;
  a = n31(vec3(p * 6.1, uTime * .5)); ax = n31(vec3((p + vec2(e, 0)) * 6.1, uTime * .5)); ay = n31(vec3((p + vec2(0, e)) * 6.1, uTime * .5));
  g += (vec2(ax, ay) - a) / e * .0013 * k; g *= 1. + 7. * uFlow.z; p = w;
  for (int i = 0; i < 6; i++){ float t = uTime - uRing[i].z; if (t < 0. || t > 5.) continue; vec2 v = p - uRing[i].xy; float r = length(v) + 1e-3, w = r - t * .85;
    g += v / r * sin(w * 21.) * exp(-w * w * 9.) * .16 * exp(-t * .9) / (.5 + r); }
  return normalize(vec3(-g.x, 1., -g.y));
}
void main(){
  vec4 c = texture2D(tIn, vUv); gl_FragColor = c;
  vec3 vp = viewAt(vUv); float zmax = length(vp); vec3 dir = normalize(mat3(uViewInv) * vp), o = uViewInv[3].xyz;
  bool under = o.y < uPool.y;
  if (under){ vec3 T = exp(-vec3(.55, .22, .19) * zmax * 1.1); gl_FragColor = vec4(c.rgb * T + uDeep * (1. - T.g), 1.); if (dir.y < 0.01) return; }
  float t = (uPool.y - o.y) / dir.y; if (t <= 0. || t > zmax) return;
  vec3 p = o + dir * t; if (length(p.xz - uPool.xz) > uPool.w) return;
  vec3 n = rip(p.xz, t); if (under) n = -n;
  float cos0 = clamp(dot(-dir, n), 0., 1.), F = .025 + .975 * pow(1. - cos0, 4.);
  // down: the bed, bent and swallowed
  vec2 off = (mat3(uView) * vec3(n.x, 0., n.z)).xy * .16 / (1. + t * .12) * min(1., (zmax - t) * 1.5);
  vec2 uv = clamp(vUv + off, .002, .998); float z2 = length(viewAt(uv)); if (z2 < t){ uv = vUv; z2 = zmax; }
  vec3 bed = texture2D(tIn, uv).rgb, T = exp(-vec3(.52, .20, .17) * (z2 - t) * 1.35);
  vec3 low = under ? c.rgb : bed * T + uDeep * (1. - T.g);
  // up: what stands over it
  vec3 r = reflect(dir, n); vec3 sky = uAmb * .5; vec3 vr = mat3(uView) * r, q = (uView * vec4(p, 1.)).xyz; float s = .12; bool hit = false; vec2 at = vec2(0);
  #ifdef MIRROR
  if (uMirrorOn > 0.){ // the cave as it looks from under the water: whatever stands there, in the picture or not
    vec3 far = p + r * (.5 + 1.3 * smoothstep(0., .6, r.y)); vec4 m = uMirror * vec4(far, 1.); vec2 w = m.xy / m.w * .5 + .5, e = smoothstep(vec2(-.02), vec2(.03), w) * smoothstep(vec2(1.02), vec2(.97), w); w = clamp(w, .004, .996);
    vec2 d = vec2(.0007) * (1. + t * .05); sky = mix(sky, (texture2D(tMirror, w).rgb * 2. + texture2D(tMirror, w + d).rgb + texture2D(tMirror, w - d).rgb) * .25, .25 + .75 * e.x * e.y);
  } else {
  #endif
  float jj = ign(gl_FragCoord.xy); s *= .7 + .6 * jj;
  for (int i = 0; i < WATER_N; i++){
    q += vr * s; s *= 1.19; vec4 h = uProj * vec4(q, 1.); if (h.w <= 0.) break; vec2 u = h.xy / h.w * .5 + .5;
    if (u.x < 0. || u.x > 1. || u.y < 0. || u.y > 1.) break;
    float z = zAt(u), d = -q.z - z; if (d > 0. && d < s * 2.2 + .25){ hit = true; at = u;
      vec3 b = q - vr * s / 1.19, a = q; for (int k = 0; k < 4; k++){ vec3 m = (a + b) * .5; vec4 g = uProj * vec4(m, 1.); vec2 w = g.xy / g.w * .5 + .5; if (-m.z > zAt(w)) { a = m; at = w; } else b = m; }
      break; }
  }
  if (hit){ vec2 e = smoothstep(vec2(0), vec2(.09), at) * smoothstep(vec2(1), vec2(.91), at); sky = mix(sky, texture2D(tIn, at).rgb, e.x * e.y); }
  #ifdef MIRROR
  }
  #endif
  vec3 col = mix(low, sky, F);
  vec3 l = uLampPos - p; float ld = dot(l, l); l /= sqrt(ld); vec3 H = normalize(l - dir);
  col += uLampCol * smoothstep(.78, .96, dot(-l, uLampDir)) * pow(max(dot(n, H), 0.), 900.) * 26. * F / (ld + .5);
  for (int i = 0; i < 4; i++){ vec3 g = uGlowP[i] - p; float gd = dot(g, g); g /= sqrt(gd); col += uGlowC[i] * pow(max(dot(n, normalize(g - dir)), 0.), 500.) * 9. * F / (gd + .4); }
  if (uFlow.z > .2){ // white water: lace, torn the way it runs, thick where a stone is close under it
    vec2 a = normalize(uFlow.xy), q = p.xz - uFlow.xy * uTime * 1.15; vec3 u = vec3(dot(q, a) * .8, dot(q, vec2(-a.y, a.x)) * 2.1, uTime * .5);
    float big = n31(u * .7), l1 = 1. - abs(n31(u * 2.3 + big * 1.5) * 2. - 1.), l2 = 1. - abs(n31(u * 6.1 + l1) * 2. - 1.), l3 = 1. - abs(n31(u * 15.) * 2. - 1.);
    float f = smoothstep(.64, .95, l1 * .5 + l2 * .33 + l3 * .17 + .34 * smoothstep(.9, 0., (z2 - t) * abs(dir.y)) + .3 * (big - .5)) * uFlow.z * smoothstep(34., 6., t);
    vec3 lit = uAmb * 2. + uLampCol * smoothstep(.78, .96, dot(-l, uLampDir)) * max(dot(l, n), 0.) * .019 / (ld + .5); for (int i = 0; i < 4; i++){ vec3 g = uGlowP[i] - p; lit += uGlowC[i] * .05 / (dot(g, g) + .6); }
    col = mix(col, lit, f * .75); }
  gl_FragColor = vec4(col, 1.);
}`;

const DOWN = /* glsl */ `
uniform sampler2D tIn; uniform vec2 uPx; uniform float uFirst;
vec3 s(vec2 o){ vec3 c = min(texture2D(tIn, vUv + o * uPx).rgb, vec3(60.)); if (uFirst > 0.){ float l = max(c.r, max(c.g, c.b)); c *= max(l - .9, 0.) / (l + 1e-4) + .035; c /= 1. + l * .06; } return c; }
void main(){
  vec3 c = s(vec2(0)) * .125 + (s(vec2(-1, -1)) + s(vec2(1, -1)) + s(vec2(-1, 1)) + s(vec2(1, 1))) * .125
    + (s(vec2(-2, 0)) + s(vec2(2, 0)) + s(vec2(0, 2)) + s(vec2(0, -2))) * .0625 + (s(vec2(-2, -2)) + s(vec2(2, -2)) + s(vec2(-2, 2)) + s(vec2(2, 2))) * .03125;
  gl_FragColor = vec4(c, 1.);
}`;
const UP = /* glsl */ `
uniform sampler2D tIn, tAdd; uniform vec2 uPx; uniform float uW;
void main(){
  vec3 c = vec3(0); for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) c += texture2D(tIn, vUv + vec2(x, y) * uPx).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  gl_FragColor = vec4(c / 16. * uW + texture2D(tAdd, vUv).rgb, 1.);
}`;

const LENS = /* glsl */ `
uniform sampler2D tIn, tAO, tAir, tBloom; uniform float uExp, uHurt, uFade, uAOk, uBreath; uniform vec2 uHalf; uniform vec4 uCam; uniform mat3 uTurn; // uCam: 1 for a body camera; how much its lens bends; how wide the picture is for its height; how long the shutter is open
${GRADE}
vec3 film(vec3 x){ // a gentle shoulder, deep but not crushed blacks
  mat3 a = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777), b = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  x = a * x; x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .4329510) + .238081); return clamp(b * x, 0., 1.);
}
void main(){
  // the lens of a body camera: it sees wide, and what lies at the edge is bent round the middle. Only the corners stay where they are
  vec2 d = vUv - .5; float r2 = dot(d, d), edge = (d.x * d.x * uCam.z * uCam.z + d.y * d.y) * 4. / (1. + uCam.z * uCam.z); // (0 in the middle, 1 in the corners)
  vec2 uv = .5 + d * (1. + uCam.y * edge) / (1. + uCam.y);
  vec3 c; vec2 ca = d * mix(r2 * .006, edge * .0062, uCam.x);
  c.r = texture2D(tIn, uv - ca).r; c.g = texture2D(tIn, uv).g; c.b = texture2D(tIn, uv + ca).b;
  { // a good lens is sharp: a little more of what the neighbours do not have, never past them
    vec2 e = 1. / uRes; vec3 n = texture2D(tIn, uv + vec2(0, e.y)).rgb, s = texture2D(tIn, uv - vec2(0, e.y)).rgb, w = texture2D(tIn, uv - vec2(e.x, 0)).rgb, o = texture2D(tIn, uv + vec2(e.x, 0)).rgb;
    vec3 lo = min(c, min(min(n, s), min(w, o))), hi = max(c, max(max(n, s), max(w, o))); c = clamp(c + (c * 4. - n - s - w - o) * mix(.05, .10, uCam.x), lo, hi);
  }
  if (uCam.w > 0. && zAt(uv) > .8){ // the shutter is open for a while, and the camera turns meanwhile (your hands turn with it)
    vec2 f = vec2(1. / uProj[0][0], 1. / uProj[1][1]); vec3 b = uTurn * vec3((uv * 2. - 1.) * f, -1.); vec2 way = (uv - (b.xy / -b.z / f * .5 + .5)) * uCam.w; float l = length(way * uRes);
    if (l > 1.5){ way *= min(1., .035 / length(way)); vec3 m = c; for (int i = 1; i < 6; i++) m += min(texture2D(tIn, uv - way * (float(i) / 5. - .1)).rgb, vec3(40.)); c = mix(c, m / 6., smoothstep(1.5, 4., l)); }
  }
  float ao = 1.;
  #ifdef HAS_AO
    ao = texture2D(tAO, uv).r; c *= mix(1., ao, uAOk);
  #endif
  #ifdef HAS_AIR
    // the air was made at half the size: take the neighbours that lie as deep as this
    float z = zAt(uv); vec4 A = vec4(0); float W = 0.;
    for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++){ vec2 u = (floor(uv * uHalf - .5) + vec2(x, y) + .5) / uHalf; vec2 f = 1. - abs(uv * uHalf - .5 - floor(uv * uHalf - .5) - vec2(x, y)); float w = f.x * f.y / (.04 + abs(zAt(u) - z) / z) + 1e-4; A += texture2D(tAir, u) * w; W += w; }
    A /= W; c = c * A.a + A.rgb;
  #endif
  c += texture2D(tBloom, uv).rgb * mix(.06, .072, uCam.x);
  c *= uExp * (1. - .5 * smoothstep(.12, .6, r2));
  float top = max(c.r, max(c.g, c.b)); if (top > .7) c *= (.7 + .4 * log(1. + (top - .7) * 2.5)) / top; // (what stands in the full beam keeps its colour and its marks)
  if (uCam.x > 0.){ // a small chip: strong light runs out to white, colours are a little weak, and the barrel of the lens is round
    top = max(c.r, max(c.g, c.b)); float g = dot(c, vec3(.3, .55, .15)); c = mix(c, vec3(g), .12 + .22 * smoothstep(.6, 1.6, top)) * .80;
    c *= 1. - .93 * smoothstep(.74, 1.03, edge + .015 * (ign(gl_FragCoord.xy) - .5));
  }
  c = mix(c, c * vec3(1.5, .25, .2) + vec3(.05, 0., 0.) , clamp(uHurt * smoothstep(.02, .42, r2), 0., 1.));
  c = grade(film(c * 1.05));
  c = pow(c, vec3(1. / 2.2));
  c += (ign(gl_FragCoord.xy) - .5) / 255.; // (less than one step of brightness, and it stands still: no bands in the dark, no grain)
  gl_FragColor = vec4(c * uFade, 1.);
}`;

const BALL = new THREE.Sphere();
const FR = new THREE.Frustum();
const MM = new THREE.Matrix4();
const PL = new THREE.Plane();
const M3 = new THREE.Matrix3();
const [F3, P3] = [new THREE.Vector3(), new THREE.Vector3()];
const [C4, Q4] = [new THREE.Vector4(), new THREE.Vector4()];

export class Post {
  constructor(renderer, tier, shared) {
    this.r = renderer;
    this.tier = tier;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fs = new THREE.Scene();
    this.fs.add(this.quad);
    const v3 = () => new THREE.Vector3();
    this.u = {
      tDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uViewInv: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() },
      uTime: shared.uTime, uNear: { value: 0.05 }, uFar: { value: 140 }, uLampPos: shared.uLampPos, uLampDir: shared.uLampDir, uLampCol: shared.uLampCol, uAmb: { value: new THREE.Color(0, 0, 0) },
      uGlowP: { value: [v3(), v3(), v3(), v3()] }, uGlowC: { value: [v3(), v3(), v3(), v3()] },
    };
    const mk = (frag, uniforms, defines) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: COMMON + frag, uniforms: { ...this.u, ...uniforms }, defines, depthTest: false, depthWrite: false, toneMapped: false });
    const T = () => ({ value: null });
    this.ao = tier.ao && mk(AO, { uK: { value: 1 } }, { AO_N: tier.ao });
    this.blur = tier.ao && mk(BLUR, { tIn: T(), uDir: { value: new THREE.Vector2() } });
    this.air = tier.air && mk(AIR, { tShadow: T(), uShadowM: { value: new THREE.Matrix4() }, uMist: { value: 1 }, uLampOn: { value: 1 }, uSun: { value: v3() }, uSunOn: { value: 0 }, uFall: { value: new THREE.Vector4() } }, { AIR_N: tier.air, AIR_SHADOW: 1 });
    this.water = mk(WATER, { tIn: T(), uPool: { value: new THREE.Vector4() }, uFlow: { value: new THREE.Vector3() }, uDeep: { value: new THREE.Color(0.002, 0.006, 0.007) }, uRing: { value: Array.from({ length: 6 }, () => new THREE.Vector3(0, 0, -99)) }, tMirror: T(), uMirror: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 } }, { WATER_N: tier.water, ...(tier.mirror ? { MIRROR: 1 } : {}) });
    if (tier.mirror) this.below = new THREE.PerspectiveCamera();
    this.unseen = []; // what the water does not show: your own hands, the dust before your eyes
    this.down = mk(DOWN, { tIn: T(), uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = mk(UP, { tIn: T(), tAdd: T(), uPx: { value: new THREE.Vector2() }, uW: { value: 1 } });
    this.lens = mk(LENS, { tIn: T(), tAO: T(), tAir: T(), tBloom: T(), uExp: { value: 1 }, uHurt: { value: 0 }, uFade: { value: 1 }, uAOk: { value: 0.85 }, uHalf: { value: new THREE.Vector2() }, uCam: { value: new THREE.Vector4(0, 0, 1, 0) }, uTurn: { value: new THREE.Matrix3() } }, { ...(tier.ao ? { HAS_AO: 1 } : {}), ...(tier.air ? { HAS_AIR: 1 } : {}) });
    this.pool = null;
    this.before = new THREE.Matrix4(); // where the camera looked in the last picture
  }

  size(w, h) {
    for (const t of this.all || []) t.dispose();
    const H = THREE.HalfFloatType;
    const rt = (a, b, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, a | 0), Math.max(1, b | 0), { type: H, depthBuffer: false, ...o });
    const d = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.main = rt(w, h, { depthBuffer: true, depthTexture: d, samples: this.tier.msaa });
    this.wet = rt(w, h);
    this.glass = this.below && rt(w * this.tier.mirror, h * this.tier.mirror, { depthBuffer: true });
    const hw = (w / 2) | 0;
    const hh = (h / 2) | 0;
    this.a0 = this.ao && rt(hw, hh);
    this.a1 = this.ao && rt(hw, hh);
    this.fog = this.air && rt(hw, hh);
    this.mip = [];
    this.mipU = [];
    let x = w;
    let y = h;
    for (let i = 0; i < 6; i++) {
      x = Math.max(2, x >> 1);
      y = Math.max(2, y >> 1);
      this.mip.push(rt(x, y));
      this.mipU.push(rt(x, y));
    }
    this.all = [this.main, this.wet, this.glass, this.a0, this.a1, this.fog, ...this.mip, ...this.mipU].filter(Boolean);
    this.w = w;
    this.h = h;
    this.half = [hw, hh];
    this.u.uRes.value.set(w, h);
    this.lens.uniforms.uHalf.value.set(hw, hh);
  }

  pass(mat, to) {
    this.quad.material = mat;
    this.r.setRenderTarget(to);
    this.r.render(this.fs, this.cam);
  }

  /** the scene once more, seen from where your eye's mirror image is, under the water: only what stands over it, and only while the pool is in sight */
  reflect(scene, cam) {
    const { c, y, r } = this.pool;
    const e = cam.matrixWorld.elements;
    if (e[13] < y + 0.02) return false;
    BALL.center.set(c[0], y, c[1]);
    BALL.radius = r;
    if (!FR.setFromProjectionMatrix(MM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)).intersectsSphere(BALL)) return false;
    if (this.sight && !this.sight(this.pool, cam.position)) return false;
    const m = this.below;
    // turned over at the surface. (a mirrored view turns left into right: so the picture is taken turned over too, and read the same way)
    m.position.set(e[12], 2 * y - e[13], e[14]);
    const f = F3.set(-e[8], e[9], -e[10]);
    m.up.set(-e[4], e[5], -e[6]).multiplyScalar(-1);
    m.lookAt(P3.copy(m.position).add(f));
    m.updateMatrix();
    m.matrixWorld.copy(m.matrix);
    m.matrixWorldInverse.copy(m.matrixWorld).invert();
    m.far = Math.min(cam.far, 45);
    m.near = cam.near;
    m.fov = cam.fov;
    m.aspect = cam.aspect;
    m.updateProjectionMatrix();
    // its near side is the surface itself: what lies under the water does not stand in the way (Lengyel, oblique near plane)
    PL.set(P3.set(0, 1, 0), -y + 0.01).applyMatrix4(m.matrixWorldInverse);
    const p = m.projectionMatrix.elements;
    Q4.set((Math.sign(PL.normal.x) + p[8]) / p[0], (Math.sign(PL.normal.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    C4.set(PL.normal.x, PL.normal.y, PL.normal.z, PL.constant);
    C4.multiplyScalar(2 / C4.dot(Q4));
    p[2] = C4.x;
    p[6] = C4.y;
    p[10] = C4.z + 1;
    p[14] = C4.w;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    const W = this.water.uniforms;
    W.uMirror.value.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse);
    const shown = this.unseen.map((o) => o.visible);
    for (const o of this.unseen) o.visible = false;
    this.r.setRenderTarget(this.glass);
    this.r.clear();
    this.r.render(scene, m);
    this.unseen.forEach((o, i) => (o.visible = shown[i]));
    W.tMirror.value = this.glass.texture;
    return true;
  }

  render(scene, cam, lamp) {
    const { r, u } = this;
    r.setRenderTarget(this.main);
    r.clear();
    r.render(scene, cam);
    r.shadowMap.autoUpdate = false;
    u.tDepth.value = this.main.depthTexture;
    u.uProj.value.copy(cam.projectionMatrix);
    u.uProjInv.value.copy(cam.projectionMatrixInverse);
    u.uViewInv.value.copy(cam.matrixWorld);
    u.uView.value.copy(cam.matrixWorldInverse);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    let img = this.main.texture;
    if (this.ao) {
      this.ao.uniforms.uK.value = cam.projectionMatrix.elements[5] * 0.5 * this.h;
      this.pass(this.ao, this.a0);
      this.blur.uniforms.tIn.value = this.a0.texture;
      this.blur.uniforms.uDir.value.set(1 / this.half[0], 0);
      this.pass(this.blur, this.a1);
      this.blur.uniforms.tIn.value = this.a1.texture;
      this.blur.uniforms.uDir.value.set(0, 1 / this.half[1]);
      this.pass(this.blur, this.a0);
      this.lens.uniforms.tAO.value = this.a0.texture;
    }
    if (this.pool) {
      const W = this.water.uniforms;
      W.uPool.value.set(this.pool.c[0], this.pool.y, this.pool.c[1], this.pool.r);
      W.uFlow.value.set(...(this.pool.flow || [0, 0, 0]));
      W.tIn.value = img;
      if (this.below) W.uMirrorOn.value = this.reflect(scene, cam) ? 1 : 0;
      this.pass(this.water, this.wet);
      img = this.wet.texture;
    }
    if (this.air) {
      const A = this.air.uniforms;
      A.tShadow.value = lamp.shadow.map?.texture ?? null;
      A.uShadowM.value.copy(lamp.shadow.matrix);
      A.uLampOn.value = lamp.visible && lamp.intensity > 0 && lamp.shadow.map ? 1 : 0;
      this.pass(this.air, this.fog);
      this.lens.uniforms.tAir.value = this.fog.texture;
    }
    const D = this.down.uniforms;
    let src = img;
    let px = 1 / this.w;
    let py = 1 / this.h;
    this.mip.forEach((m, i) => {
      D.tIn.value = src;
      D.uPx.value.set(px, py);
      D.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.down, m);
      src = m.texture;
      px = 1 / m.width;
      py = 1 / m.height;
    });
    const U = this.up.uniforms;
    for (let i = this.mip.length - 2; i >= 0; i--) {
      U.tIn.value = src;
      U.tAdd.value = this.mip[i].texture;
      U.uPx.value.set(1 / this.mip[i + 1].width, 1 / this.mip[i + 1].height);
      U.uW.value = 0.86;
      this.pass(this.up, this.mipU[i]);
      src = this.mipU[i].texture;
    }
    const L = this.lens.uniforms;
    L.uCam.value.z = cam.aspect;
    // how the camera has turned since the last picture (all of a picture's time at once would smear it: half of it, as film does)
    M3.setFromMatrix4(cam.matrixWorld);
    L.uTurn.value.setFromMatrix4(this.before).multiply(M3);
    this.before.copy(cam.matrixWorldInverse);
    this.lens.uniforms.tBloom.value = src;
    this.lens.uniforms.tIn.value = img;
    this.pass(this.lens, null);
    r.shadowMap.autoUpdate = true;
  }
}
