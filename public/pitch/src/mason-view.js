/** PITCH - mason-view.js: the Mason's own model and animation (The Lantern's rig), with its feet and its head taught to feel natural rock. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MasonRigView } from '../../abyssal-tether-3d/src/render/masonRigView.js';
import { MasonLegs } from '../../abyssal-tether-3d/src/render/mason/masonLegs.js';
import { HeadFit } from '../../abyssal-tether-3d/src/render/mason/masonFit.js';
import { LESS, SIZE } from './mason-sim.js';
import { NOISE, shared } from './rock.js';
import { growPalps, mendFingers } from './mason-jaws.js';

const N = { x: 0, y: 1, z: 0 };
const MAX = 14;

/** a foot looks for rock: from the hip through the place it wants, else the nearest rock to that place */
MasonLegs.prototype._probeSurface = function (L, level, hx, hy, hz, ix, iy, iz, ux, uy, uz, reach) {
  const c = level.cave;
  L.air = false;
  let dx = ix - hx;
  let dy = iy - hy;
  let dz = iz - hz;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l;
  dy /= l;
  dz /= l;
  const max = Math.min(reach * 1.25, l * 1.5 + 1);
  const t = c.ray(hx, hy, hz, dx, dy, dz, max, 0);
  let x = ix;
  let y = iy;
  let z = iz;
  if (t < max) {
    x = hx + dx * t;
    y = hy + dy * t;
    z = hz + dz * t;
  }
  let d = c.normal(x, y, z, N);
  for (let k = 0; k < 2; k++) {
    x -= N.x * d;
    y -= N.y * d;
    z -= N.z * d;
    d = c.normal(x, y, z, N);
  }
  if (Math.hypot(x - hx, y - hy, z - hz) > reach * 1.3) {
    L.air = true;
    return;
  }
  L.tx = x;
  L.ty = y;
  L.tz = z;
  L.nx = N.x;
  L.ny = N.y;
  L.nz = N.z;
};

/** the head shrinks and lifts to fit the passage */
HeadFit.prototype.update = function (dt, level, hx, hy, hz, ux, uy, uz, rx, ry, rz, cap) {
  const c = this.clear;
  const f = level.cave;
  c[0] = Math.min(MAX, f.ray(hx, hy, hz, -ux, -uy, -uz, MAX, 0));
  c[1] = Math.min(MAX, f.ray(hx, hy, hz, ux, uy, uz, MAX, 0));
  c[2] = Math.min(MAX, f.ray(hx, hy, hz, rx, ry, rz, MAX, 0));
  c[3] = Math.min(MAX, f.ray(hx, hy, hz, -rx, -ry, -rz, MAX, 0));
  const E = this.ext;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // (measured at the size the rig is drawn in; where it is narrow the head, too, is LESS than would just fit)
  const S = SIZE / LESS;
  const target = clamp(Math.min(cap, (c[0] + c[1] - 0.3) / ((E.down + E.up) * S), (c[2] - 0.15) / (E.right * S), (c[3] - 0.15) / (E.left * S)), this.minScale, this.maxScale);
  let lift = clamp(E.down * target - c[0] / SIZE + 0.4, 0, E.down * target);
  const room = c[1] / SIZE - E.up * target - 0.25;
  if (lift > room) lift = Math.max(0, room);
  if (!this._init) {
    this.scale = target;
    this.lift = lift;
    this._init = true;
    return;
  }
  const kd = dt > 0 ? Math.min(dt, 0.1) : 0;
  this.scale += (target - this.scale) * (1 - Math.exp(-kd * (target < this.scale ? 7 : 1.4)));
  this.lift += (lift - this.lift) * (1 - Math.exp(-kd * (lift < this.lift ? 3 : 2)));
};

/** what a thing looks like that has lived down here: clotted meat, skin with pores and folds and dried mud on it, wet only in places */
function weather(mat, fear) {
  const was = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (s, r) => {
    was.call(mat, s, r);
    if (shared.tNoise) s.uniforms.tNoise = shared.tNoise;
    s.uniforms.uGoreT = shared.uTime;
    s.uniforms.uFear = fear.fear;
    s.uniforms.uWalk = fear.crawl;
    s.uniforms.uShut = fear.shut;
    s.uniforms.uEyes = fear.eyes;
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', /* glsl */ `${NOISE}
uniform float uGoreT, uFear, uWalk, uShut; uniform vec3 uEyes[2]; float wA, wB, wC, wMud, wGore, wPit, wBulge, wPx;
// holes in the skin, many, close together: how deep (0..1), what sits in them
vec2 pits(vec3 p){
  vec3 c = floor(p - .5); float d = 9., id = 0.;
  for (int i = 0; i < 8; i++){ vec3 q = c + vec3(i & 1, (i >> 1) & 1, i >> 2); vec3 h = fract(sin(vec3(dot(q, vec3(127.1, 311.7, 74.7)), dot(q, vec3(269.5, 183.3, 246.1)), dot(q, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
    float e = length(p - q - .22 - .56 * h); if (e < d){ d = e; id = h.x; } }
  return vec2(d, id); }
vec3 wear(vec3 n, float h){ // bumps from a height, whatever the skin does
  vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), a = cross(py, n), b = cross(n, px); float d = dot(px, a);
  return normalize(abs(d) * n - sign(d) * (dFdx(h) * a + dFdy(h) * b)); }
void main() {`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
wA = n31(vRest * 2.7); wB = n31(vRest * 11.); wC = n31(vRest * 43.);
wPx = length(fwidth(vRest)); // how much of it one pixel covers: what is finer than that is left out, and makes the surface duller instead (or it glitters)
{
  float meat = vMasonMask.r, skin = vMasonMask.a, bone = vMasonMask.g;
  wMud = smoothstep(.42, .72, wA * .62 + wB * .38) * clamp(skin + bone * .75 + meat * .25, 0., 1.);
  // what walks about under it: along the veins, and in lumps as thick as a thumb
  float vein = pow(1. - abs(n31(vRest * vec3(2.7, 2.7, 1.9) + 4.) * 2. - 1.), 9.), near = 1. - smoothstep(5., 9., length(vViewPosition)), soft = clamp(skin + meat * .6, 0., 1.) * (1. - bone);
  float walks = smoothstep(.5, .78, n31(vRest * vec3(1.7, 1.7, 1.2) + vec3(0., uWalk * .35, -uWalk * 1.25)));
  float lump = smoothstep(.66, .86, n31(vRest * vec3(4.6, 4.6, 3.4) + vec3(uWalk * .5, -uWalk * .9, uWalk * 1.3)));
  wBulge = soft * near * (vein * (.005 + .030 * walks * uFear) + lump * .034 * uFear); wPit = 0.;
  float nest = soft * (1. - smoothstep(4., 6.5, length(vViewPosition))) * smoothstep(.53, .62, n31(vRest * 1.25 + 7.3)) * (1. - smoothstep(.2, .6, wPx * 15.));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.07, .012, .02), soft * near * vein * (.35 + .4 * walks * uFear));
  if (nest > .01){
    vec2 h = pits(vRest * 15.); float open = nest * (.25 + .10 * uFear + .09 * uFear * sin(uGoreT * 1.9 + h.y * 40.));
    wPit = 1. - smoothstep(open * .72, open, h.x); wBulge += nest * .010 * smoothstep(open + .2, open, h.x) * (1. - wPit);
    float egg = step(.45, h.y) * (1. - smoothstep(open * .30, open * .42, h.x + .03 * sin(uGoreT * 5. + h.y * 60.)));
    diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(.030, .002, .002), wPit), vec3(.34, .29, .19), egg); wPit -= egg * .55;
  }
  float l = dot(diffuseColor.rgb, vec3(.33));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(l), diffuseColor.rgb, .72) * mix(vec3(.13, .09, .085), vec3(.74, .50, .42), smoothstep(.25, .8, wB * .6 + wC * .4)), meat);
  diffuseColor.rgb *= mix(1., .45 + .9 * wC, .55 * (1. - meat)) * mix(vec3(1.), mix(vec3(.72, .60, .55), vec3(1.05, 1., .9), wB), skin);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.0125, .0098, .0075) * (.6 + .8 * wC), wMud * .78 * (1. - wPit));
  // its mouth has been full of blood for a long time: it runs over the teeth, down the chin, in strings
  float run = n31(vec3(vRest.x * 11., vRest.y * .9 - uGoreT * .12, vRest.z * 7.)) * .62 + n31(vec3(vRest.x * 31., vRest.y * 2.1 - uGoreT * .3, vRest.z * 19.)) * .38, far = length((vRest - vec3(0., -1.15, -1.35)) * vec3(.85, .8, 1.));
  wGore = smoothstep(.44, .58, run + .55 * (1. - smoothstep(.25, 1.5, far)) - .16) * (1. - smoothstep(1.2, 1.7, far));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.024, .0008, .0006) * (.7 + .6 * wB), wGore * .96);
}
#include <roughnessmap_fragment>
roughnessFactor = mix(mix(max(roughnessFactor, .52), .30 + .42 * wB, vMasonMask.r), .92, wMud * .85); roughnessFactor = mix(roughnessFactor, .24, smoothstep(.62, .74, n31(vRest * vec3(3., 3., 5.) + 9.)) * .7 * (1. - wMud)); roughnessFactor = mix(roughnessFactor, .11, wGore); roughnessFactor = mix(roughnessFactor, .2, max(wPit, 0.)); roughnessFactor = sqrt(roughnessFactor * roughnessFactor + .07 * smoothstep(.1, .6, wPx * 43.) + .05 * smoothstep(.2, .8, wPx * 17.));`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
{ float fold = 1. - abs(n31(vRest * vec3(17., 17., 9.)) * 2. - 1.), pore = n31(vRest * 90.);
  normal = wear(normal, (fold * fold * .0050 * (1. - smoothstep(.3, .9, wPx * 17.)) + wC * .0026 * (1. - smoothstep(.25, .75, wPx * 43.)) + pore * .0010 * (1. - smoothstep(.2, .6, wPx * 90.)) + wMud * .004) * (1. - .55 * vMasonMask.g) + wBulge - .022 * wPit); }`)
      // close by its eyes light the holes they sit in (from afar a haze does, mason-fear.js)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
{ vec3 a = vRest - uEyes[0], b = vRest - uEyes[1]; float e = exp(-dot(a, a) * 4.5) + exp(-dot(b, b) * 4.5);
  totalEmissiveRadiance += (diffuseColor.rgb + .012) * vec3(1., .05, .025) * e * 7. * (1. - uShut) * (1. - smoothstep(4., 9., length(vViewPosition))); }`);
  };
  mat.customProgramCacheKey = () => `${key.call(mat)}-pitch3`;
}

/** from its near model to its far one and back: for half a second both are there, each with the grains the other leaves out. Never at once */
function blend(v) {
  const [near, far] = v.meshes;
  if (near === far) return;
  const uFade = (v.part = { value: 0 });
  for (const [list, k] of [[near, 0], [far, 1]])
    for (const o of list) o.geometry.setAttribute('aFar', new THREE.BufferAttribute(new Uint8Array(o.geometry.attributes.position.count).fill(k), 1));
  for (const m of v.materials) {
    const was = m.onBeforeCompile;
    const key = m.customProgramCacheKey;
    m.onBeforeCompile = (s, r) => {
      was.call(m, s, r);
      s.uniforms.uFade = uFade;
      s.vertexShader = s.vertexShader.replace('void main() {', 'attribute float aFar; varying float vFar;\nvoid main() { vFar = aFar;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float uFade; varying float vFar;\nvoid main() { if ((vFar > .5) == (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= uFade)) discard;');
    };
    m.customProgramCacheKey = () => `${key.call(m)}-two`;
  }
  const update = v.update.bind(v);
  v.update = (m, dt, camera) => {
    update(m, dt, camera);
    const to = v._lod;
    uFade.value = v.faded === undefined || !v.root.visible ? to : Math.max(0, Math.min(1, uFade.value + Math.sign(to - uFade.value) * (dt / 0.5)));
    v.faded = uFade.value;
    const ball = v.meshes[to][0].boundingSphere;
    for (const o of v.meshes[1 - to]) o.boundingSphere?.copy(ball);
    for (const o of near) o.visible = v.faded < 1;
    for (const o of far) o.visible = v.faded > 0;
  };
}

export async function loadMason(scene, renderer, old, tier = 'high') {
  const k = new KTX2Loader().setTranscoderPath(`${old}vendor/three/addons/libs/basis/`).detectSupport(renderer);
  const l = new GLTFLoader().setKTX2Loader(k).setMeshoptDecoder(MeshoptDecoder);
  const g = await l.loadAsync(`${old}assets/models/mason_rig.glb`);
  k.dispose();
  const mended = mendFingers(g);
  growPalps(g);
  const v = new MasonRigView(scene, g, { size: SIZE, fogHide: 0, lodDistance: { low: 9, vr: 9, medium: 18 }[tier] ?? 30, hideDistance: 90 });
  v.root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  // its stone and bone were painted for a darker lamp: here they are old, dirty bone and dark flesh
  const fear = (v.fear = { fear: { value: 0 }, crawl: { value: 0 }, shine: { value: 0 }, shut: { value: 0 }, eyes: { value: [0, 1].map(() => new THREE.Vector3(0, 99, 0)) } });
  for (const m of v.materials) {
    m.envMapIntensity = 0;
    if (!/Emissive/i.test(m.name)) weather(m, fear);
    else {
      const was = m.onBeforeCompile;
      m.onBeforeCompile = (s, r) => {
        was.call(m, s, r);
        s.uniforms.uShine = fear.shine;
        s.uniforms.uShut = fear.shut;
        // two coals, not two lamps. And like a cat's they throw the light back at whoever holds it: seven of them, long before there is a face
        s.fragmentShader = s.fragmentShader
          .replace('void main() {', 'uniform float uShine, uShut;\nvoid main() {')
          .replace('float eLid =', 'eB = max(eB, uShut);\nfloat eLid =')
          .replace('vec3 totalDiffuse =', `totalEmissiveRadiance *= vec3(.42, .16, .14);
  totalEmissiveRadiance += uShine * (1. - eLid) * mix(vec3(1., .10, .03), vec3(1., .62, .34), 1. - smoothstep(.0, .5, eR)) * mix(.18 * exp(-eR * eR * 30.), 2.6 * smoothstep(1., .2, eR), eFar) * mix(1., .5, eBlind);
\tvec3 totalDiffuse =`);
      };
    }
    if (m.name === 'MasonCrown') m.color.setRGB(0.088, 0.09, 0.074);
    else if (m.name === 'MasonBody') m.color.setRGB(0.082, 0.068, 0.054);
  }
  v.uniforms.uNear.value.set(0.14, 0.38); // (it thins out only where it would fill your whole eye: when it bites you it is there)
  v.app?.eyes.filter((e) => e.big).forEach((e, i) => fear.eyes.value[i]?.set(...e.c));
  v.mended = mended;
  blend(v);
  return v;
}

/** its eyes light the rock in front of it, a little */
export class Glow {
  constructor() {
    this.e = { p: new THREE.Vector3(), c: new THREE.Color(1, 0.05, 0.03), i: 0 };
  }

  update(m) {
    const b = m.body;
    const on = b.visible && (m.inPlay || m.sighting);
    const h = b.head;
    this.e.i = on ? 0.25 + 1.5 * (b.glow || 0) : 0;
    if (on) this.e.p.set(h.x + h.fx * 1.1 + h.ux * 0.4, h.y + h.fy * 1.1 + h.uy * 0.4, h.z + h.fz * 1.1 + h.uz * 0.4);
  }
}
