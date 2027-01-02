/**
 * PITCH - corner.js: what the graphics card reads about one corner of the cave, in every look it has (rock.js on a screen, vr/look.js in a headset): of the skin, its dripstone, crystals
 * and loose stones (packed by tools/pitch/light.mjs), or, with KIT, of a whole scanned rock (kit.js). Where it is, which way it looks, its light, what it is made of.
 */
import * as THREE from 'three';

// how the rocks' table is laid out (kit.js): points for one rock, rocks side by side; and where the middling detail of one ends, times where the full one does
export const COLS = 6;
export const WIDE = 8;
export const FAR2 = 2.5;

/** a rock's corner: where it stands in the cave. (Six points of the table: middle and size; turn; light; where that comes from, wet; the wall behind; its number, seam, lies by itself) */
const KIT_VERT = /* glsl */ `
#ifdef GL_ANGLE_multi_draw
#define DRAWN gl_DrawID
#else
uniform int _gl_DrawID;
#define DRAWN _gl_DrawID
#endif
attribute vec4 aPos, aTo; attribute vec2 aUv, aToUv;
uniform highp sampler2D tRocks, tList; uniform vec3 uHead; uniform float uNear;
ivec2 kAt; vec4 kA, kQ;
vec4 row(int k){ return texelFetch(tRocks, kAt + ivec2(k, 0), 0); }
vec3 turned(vec4 q, vec3 v){ return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 kit(out vec2 uv){
  int e = int(texelFetch(tList, ivec2(DRAWN % 64, DRAWN / 64), 0).r + .5), i = e / 4, l = e - i * 4; kAt = ivec2((i % ${WIDE}) * ${COLS}, i / ${WIDE}); kA = row(0); kQ = row(1);
  float d = distance(kA.xyz, uHead) / (uNear * clamp(kA.w / 1.7, .3, 1.5)), m = l == 0 ? smoothstep(.66, .98, d) : l == 1 ? smoothstep(${(FAR2 * 0.66).toFixed(2)}, ${(FAR2 * 0.98).toFixed(2)}, d) : 0.;
  uv = mix(aUv, aToUv, m); return kA.xyz + turned(kQ, mix(aPos.xyz, aTo.xyz, m) * (.62 / 32767. * kA.w));
}`;

/** and what it looks like there: wants GRIT, and uMeF, the colour of the ground */
export const SCAN = /* glsl */ `
#ifdef KIT
uniform mediump sampler2DArray tKC, tKN; varying vec3 vUv; flat varying vec4 vQ, vSelf; varying float vOut; flat varying vec3 vFrom;
vec3 turned(vec4 q, vec3 v){ return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
/** a real rock with its own photograph. Of its colour the cave gives the tone, the photograph everything else */
vec3 scan(highp vec3 gp, float far, out vec3 b, out mediump vec2 ra, out float h){
  mediump vec4 c = texture(tKC, vUv), n = texture(tKN, vUv); vec3 rel = c.rgb * c.rgb * 4.; float id = vSelf.x;
  // where the photograph is drawn out (kit.mjs, drawn) only its tone is left, and the grain of the stone itself takes its place
  float pull = vMix.y; vec3 lie = vec3(0); if (pull > .02){ mediump vec4 f = grit(gp + 1.7, 2.9), e = grit(gp.zxy + 2.9, 7.9); vec3 m = textureLod(tKC, vUv, 5.).rgb; rel = mix(rel, m * m * 4. * (.55 + .9 * UP(f.r)) * (.7 + .6 * UP(e.r)), pull); lie = -(f.gba * .5 + e.gba * .6) * pull; }
  float grey = dot(rel, vec3(.33));
  vec3 own = mix(uRaA[1] * .55 + uRaA[2] * .45, uRaB[1] * .55 + uRaB[2] * .45, step(.5, vMix.x + (fract(id * .618) - .5) * .5)); if (abs(vK.z) > .5) own = vK.z > 0. ? uRaD[1] : uRaC[1];
  own *= .58 + .36 * fract(id * .377); own *= mix(vec3(1.), vec3(1.10, .98, .86), fract(id * .271));
  vec3 col = own * mix(vec3(grey), rel, .62); h = clamp(.25 + grey * .3, 0., 1.);
  // where it goes into the wall: dark, and full of what has run down
  float out_ = smoothstep(-.02, .13, vOut); b = lie;
  // and close by what no photograph of a whole rock can show: how it is broken, its hair cracks, its grain. The noise goes through the rock, so it fits at every edge
  float near = 1. - smoothstep(2.5, 7., far), at = 1. - smoothstep(1.2, 4., far);
  if (near > .01){
    mediump vec4 f0 = grit(gp + 3.1, 1.3), k = chip(gp.yzx + (f0.gba) * .09 + .21, 2.1), f = grit(gp + .37, 9.1), e = at > .01 ? grit(gp.zxy + .7, 29.) : vec4(.5, 0., 0., 0.); f.r = UP(f.r); e.r = UP(e.r);
    float crack = (1. - smoothstep(.01, .05, k.r + (f.r - .5) * .05)) * smoothstep(.52, .70, f0.r * .6 + vSlow.w * .5);
    b -= (k.gba * .26 + f.gba * .42) * near + e.gba * .46 * at; h = clamp(h + ((k.r - .3) * .2 + (f.r - .5) * .25 - crack * .3) * near, 0., 1.);
    col *= mix(1., (.90 + .3 * k.r) * (.66 + .68 * f.r) * (1. - .6 * crack), near) * mix(1., .68 + .64 * e.r, at);
  }
  float dust = smoothstep(.45, .95, gN.y + (h - .5) * .5) * .55; dust = max(dust, (1. - out_) * .5); col = mix(col, uMeF * (.5 + .5 * grey), dust);
  col *= mix(.42, 1., out_); ra = vec2(n.a * .5 + .42, c.a * mix(.45, 1., out_)); return col;
}
#endif`;

/**
 * from one level of detail to the next (tools/pitch/fold.mjs): every corner of a finer level knows which corner of the coarser one it becomes. As you step back it goes there,
 * with its direction, its light and what it is made of. By the time the coarser level takes its place (lots.js) the two are the same surface: nothing to see, nothing to hide
 */
const MELT = /* glsl */ `
attribute vec4 aTo; uniform vec3 uHead; uniform vec4 uBand; // (where that happens: from, to, from, to, in metres from the head, the same for both eyes)
float melted(vec3 p){ float d = distance(p, uHead), l = mod(aTo.w * 65535. + .5, 256.); return l < 1. ? smoothstep(uBand.x, uBand.y, d) : l < 2. ? smoothstep(uBand.z, uBand.w, d) : 0.; }`;

/** vLight: the light there, and how closed in it is. vMix: second stone, floor, extra, wet. vK: what it is (and which loose stone), how thin, the seam to the next room, how far it stands out of what is round it */
export const CORNER = /* glsl */ `
varying vec4 vLight, vMix, vK;
#ifdef SHOW
varying float vLevel;
#endif
#ifdef KIT
${KIT_VERT}
varying vec3 vUv; flat varying vec4 vQ, vSelf; varying float vOut; flat varying vec3 vFrom;
vec3 corner(out vec3 n){
  vec2 uv; vec3 p = kit(uv); vec4 a = row(3), b = row(4), c = row(5);
  vUv = vec3(uv, aPos.w); vQ = kQ; vLight = row(2); vMix = vec4(c.w, aTo.w / 32767., 0., a.w); vFrom = a.xyz; vSelf = vec4(c.x, kA.w, c.z, 0.); vOut = dot(p - kA.xyz, b.xyz) - b.w; vK = vec4(0., 0., c.y, 0.);
  #ifdef SHOW
  vLevel = float(int(texelFetch(tList, ivec2(DRAWN % 64, DRAWN / 64), 0).r + .5) % 4);
  #endif
  n = normalize(p - kA.xyz); return p;
}
#else
attribute vec4 aPos, aNor, aLight, aMix;
uniform vec3 uLo, uSize;
attribute vec4 aToN, aToL, aToM;
#ifdef CRYSTAL
flat varying vec3 vAx;
#endif
${MELT}
vec3 corner(out vec3 n){
  vec3 p = uLo + aPos.xyz * uSize; float k = aPos.w * 65535. + .5, b = floor(k / 256.);
  float m = melted(p); p = mix(p, uLo + aTo.xyz * uSize, m); n = mix(aNor.xyz, aToN.xyz, m); vLight = mix(aLight, aToL, m); vMix = mix(aMix, aToM, m);
  #ifdef SHOW
  vLevel = floor(mod(aTo.w * 65535. + .5, 256.));
  #endif
  float kd = floor(mod(k, 256.) / 64. + .002), w = mix(aNor.w, aToN.w, m);
  vK = vec4(kd + (mod(k, 256.) - kd * 64.) / 91., kd > 1.5 ? max(w, 0.) : 0., (mix(b, floor((aTo.w * 65535. + .5) / 256.), m) - 128.) / 127., kd > 1.5 ? 0. : w); // (what is left over: which loose stone, stones.js)
  #ifdef CRYSTAL
  vAx = aMix.xyz * 2. - 1. + (vec3(b, aNor.w * 127. + 127., aMix.w * 255.) - vec3(128., 127., 128.)) / 32385.;
  #endif
  return p;
}
#endif`;

/** which corners move is the same for every look: where the head is, where the levels of detail turn into one another (lots.js sets them); the looked-into ground and the grain, how much of them there is */
export const bands = () => ({ uHead: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector4(1, 2, 3, 4) }, uNear: { value: 5 }, uEase: { value: new THREE.Vector2(1, 1) }, uRich: { value: 2 } });

const BLACK = '#include <packing>\nvoid main(){ gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }';
/** for the lamp's shadow: the same corners in the same places. base: bands() */
export const shadows = (base) => ({
  depth: (lo, size) =>
    new THREE.ShaderMaterial({
      uniforms: { uLo: { value: lo }, uSize: { value: size }, uHead: base.uHead, uBand: base.uBand },
      vertexShader: `attribute vec4 aPos; uniform vec3 uLo, uSize; ${MELT}\nvoid main(){ vec3 p = uLo + aPos.xyz * uSize; gl_Position = projectionMatrix * viewMatrix * vec4(mix(p, uLo + aTo.xyz * uSize, melted(p)), 1.); }`,
      fragmentShader: BLACK,
    }),
  kitDepth: (list) =>
    new THREE.ShaderMaterial({ uniforms: { uHead: base.uHead, uNear: base.uNear, ...list }, vertexShader: `${KIT_VERT}\nvoid main(){ vec2 uv; gl_Position = projectionMatrix * viewMatrix * vec4(kit(uv), 1.); }`, fragmentShader: BLACK }),
});
