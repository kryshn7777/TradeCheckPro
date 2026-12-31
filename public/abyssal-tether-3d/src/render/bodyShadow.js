/* THE LANTERN — render/bodyShadow.js   (docs/abyssal-tether-3d/plans/AREAS.md, "The player's soft shadow")
 * The player's own soft shadow on the floor: the body as ten capsules, and for every point of the floor under it how much of the light that reaches
 * this place they cover. Tight and dark at the feet, wide and faint from the head: the shape of a person, not a disc. No shadow map, no texture,
 * one quad (one draw call), only while a floor is within REACH below.
 *
 * Where the light comes from: the lamps of the level that see the player (one ray each, a few times a second, strongest first), otherwise straight
 * down the shaft. The carried lantern has its own real shadow (render/lanternShadow.js); this one is the light of the place.
 *
 *   const bs = new BodyShadow(scene);   bs.update(dt, game, r3d) once a frame, after the body has been posed
 *   lightOf(level, x, y, z, seen) -> { x, y, z, k }   pure (Node-tested): the direction to the light, k 0..1 how much one lamp rules
 */
import * as THREE from 'three';
import { boxFaceNormal } from './contactShadows.js';

export const REACH = 4.5; // m from the hips to the floor
const N = 10;
const PAD = 0.5; // m of floor around the shadow for its soft edge
const LONG = 2.6; // the shadow never runs farther than this from the body (a lamp near the floor)

const VERT = /* glsl */ `
uniform vec4 uBox; // x0, z0, x1, z1 of the quad
uniform float uY;
varying vec3 vP;
void main() {
  vP = vec3( mix( uBox.x, uBox.z, position.x + 0.5 ), uY, mix( uBox.y, uBox.w, position.y + 0.5 ) );
  gl_Position = projectionMatrix * viewMatrix * vec4( vP, 1.0 );
}`;
const FRAG = /* glsl */ `
uniform vec4 uA[ ${N} ]; // one end, radius
uniform vec3 uB[ ${N} ]; // the other
uniform vec4 uL; // to the light, half width of the light (tan)
uniform float uK;
varying vec3 vP;
void main() {
  float lit = 1.0;
  for ( int i = 0; i < ${N}; i ++ ) {
    // where the ray from the floor to the light comes nearest to the capsule's axis
    vec3 a = uA[ i ].xyz - vP;
    vec3 ab = uB[ i ] - uA[ i ].xyz;
    float d1 = dot( ab, uL.xyz );
    float d2 = max( dot( ab, ab ), 1e-5 );
    float d3 = dot( a, uL.xyz );
    float d4 = dot( a, ab );
    float s = clamp( ( d1 * d3 - d4 ) / max( d2 - d1 * d1, 1e-4 ), 0.0, 1.0 );
    float t = max( dot( a + ab * s, uL.xyz ), 0.0 );
    float d = length( a + ab * s - uL.xyz * t ) - uA[ i ].w;
    float w = 0.03 + t * uL.w; // the penumbra grows with the way
    float c = 1.0 - smoothstep( - w, w, d );
    lit *= 1.0 - c * min( 1.0, uA[ i ].w / ( w * 0.55 ) ); // an arm high above the floor covers a part of the light only
  }
  float a = ( 1.0 - lit ) * uK;
  if ( a < 0.006 ) discard;
  gl_FragColor = vec4( 0.0, 0.0, 0.0, a );
}`;

/** To the light of this place: the lamps that `seen(lamp)` lets through, weighted by what they give here, and the glow down the shaft. */
export function lightOf(level, x, y, z, seen, out = { x: 0, y: 1, z: 0, k: 0 }) {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let sum = 0;
  let best = 0;
  for (const l of (level && level.lights) || []) {
    const dx = l.x - x;
    const dy = l.y - y;
    const dz = (l.z || 0) - z;
    const r = (l.range || 12) * 1.3;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r * r || dy < 0.25) continue; // (a lamp below the hips throws no shadow on the floor)
    const d = Math.sqrt(d2);
    const f = 1 - (d / r) ** 4;
    const e = ((l.intensity == null ? 1 : l.intensity) * f * f * (l.range || 12)) / Math.max(d2, 1.5);
    if (e < 0.02 || !seen(l, dx / d, dy / d, dz / d, d)) continue;
    sx += (dx / d) * e;
    sy += (dy / d) * e;
    sz += (dz / d) * e;
    sum += e;
    if (e > best) best = e;
  }
  sy += 0.25; // the shaft
  const n = Math.hypot(sx, sy, sz) || 1;
  // never flatter than the floor lets a shadow be read
  const h = Math.max(sy / n, 0.42);
  const g = Math.hypot(sx, sz) / n;
  const q = g > 1e-6 ? Math.sqrt(1 - h * h) / Math.max(g, Math.sqrt(1 - h * h)) : 0;
  const lx = (sx / n) * q;
  const lz = (sz / n) * q;
  const ln = Math.hypot(lx, h, lz);
  out.x = lx / ln;
  out.y = h / ln;
  out.z = lz / ln;
  out.k = sum > 0 ? best / (sum + 0.25) : 0;
  return out;
}

export class BodyShadow {
  constructor(scene) {
    this.on = true;
    this.k = 0;
    this._A = Array.from({ length: N }, () => new THREE.Vector4());
    this._B = Array.from({ length: N }, () => new THREE.Vector3());
    this._light = { x: 0, y: 1, z: 0, k: 0 };
    this._want = { x: 0, y: 1, z: 0, k: 0 };
    this._at = 0;
    this._hit = {};
    this._n = { x: 0, y: 1, z: 0 };
    this._v = Array.from({ length: 12 }, () => new THREE.Vector3());
    this.uniforms = { uBox: { value: new THREE.Vector4() }, uY: { value: 0 }, uA: { value: this._A }, uB: { value: this._B }, uL: { value: new THREE.Vector4(0, 1, 0, 0.1) }, uK: { value: 0 } };
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false, toneMapped: false, side: THREE.DoubleSide });
    m.name = 'bodyShadow';
    m.userData.noLook = true;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
    this.mesh.name = 'BodyShadow';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** True while it draws (the round blob under the body steps back then). */
  get active() {
    return this.mesh.visible;
  }

  update(dt, game, r3d) {
    const M = this.mesh;
    M.visible = false;
    const bv = game && game.bodyView;
    const lv = game && game.level;
    const p = game && game.player;
    const st = game && game.state;
    const tier = r3d && r3d.lighting ? r3d.lighting.tier : 'quest';
    if (!this.on || tier === 'low' || !bv || !bv.bones || !bv.bones.Pelvis || !lv || !lv.raycast || !p || p.alive === false || game.hidePlayer || !(st === 'playing' || st === 'paused')) {
      this.k = 0;
      return;
    }
    const B = bv.bones;
    const V = this._v;
    const at = (n, i) => V[i].setFromMatrixPosition(B[n].matrixWorld);
    const hip = at('Pelvis', 0);
    const hit = lv.raycast(hip.x, hip.y, hip.z, 0, -1, 0, REACH, this._hit);
    const f = hit && hit.solid ? boxFaceNormal(hit.solid, hit.x, hit.y, hit.z, 0, -1, 0, this._n) : null;
    if (!f || f.y < 0.7) {
      this.k = 0;
      return;
    }
    const floor = hit.y;
    const S = hit.solid;
    const far = hit.t / REACH;
    // the light, a few times a second, and eased: the shadow turns, it never jumps
    this._at -= dt;
    if (this._at <= 0) {
      this._at = 0.22;
      const o = this._hit;
      lightOf(lv, hip.x, hip.y, hip.z, (l, dx, dy, dz, d) => !lv.raycast(hip.x, hip.y, hip.z, dx, dy, dz, Math.max(0.1, d - 0.6), o), this._want);
      if (this.k === 0) Object.assign(this._light, this._want);
    }
    const e = 1 - Math.exp(-4 * dt);
    const L = this._light;
    for (const c of ['x', 'y', 'z', 'k']) L[c] += (this._want[c] - L[c]) * e;
    const ln = Math.hypot(L.x, L.y, L.z) || 1;
    // a single lamp has an edge, the glow of the shaft has none
    this.uniforms.uL.value.set(L.x / ln, L.y / ln, L.z / ln, 0.34 - 0.2 * L.k);
    // the body
    const neck = at('Neck', 1);
    const chest = at('Spine2', 2);
    const set = (i, a, b, r) => {
      this._A[i].set(a.x, a.y, a.z, r);
      this._B[i].copy(b);
    };
    const head = V[3].copy(neck).addScaledVector(V[4].copy(neck).sub(chest).normalize(), 0.2);
    set(0, V[5].copy(neck).lerp(head, 0.6), head, 0.11);
    set(1, chest, neck, 0.17);
    set(2, hip, chest, 0.16);
    let i = 3;
    for (const s of ['L', 'R']) {
      const kn = at(`Shin_${s}`, 6);
      const ft = at(`Foot_${s}`, 7);
      set(i++, at(`Thigh_${s}`, 8), kn, 0.085);
      set(i++, kn, ft, 0.065);
      const el = at(`Forearm_${s}`, 9);
      const sh = at(`UpperArm_${s}`, 10);
      const sock = game.input && game.input.handSocket ? game.input.handSocket(s === 'L' ? 'left' : 'right') : null;
      // (one capsule an arm: shoulder to hand is close enough to a bent arm's shadow, and costs half)
      const h = sock && sock.visible ? V[11].setFromMatrixPosition(sock.matrixWorld) : el;
      if (i < N) set(i++, V[8].copy(sh).lerp(el, 0.5), h, 0.055);
    }
    while (i < N) set(i++, hip, hip, 0.05);
    // the piece of floor it can fall on: every end thrown along the light, inside this slab
    let x0 = 1e9;
    let x1 = -1e9;
    let z0 = 1e9;
    let z1 = -1e9;
    const lx = L.x / ln;
    const ly = Math.max(L.y / ln, 0.2);
    const lz = L.z / ln;
    const put = (q) => {
      const t = Math.min(Math.max(0, q.y - floor) / ly, LONG / Math.max(Math.hypot(lx, lz), 0.05));
      const x = q.x - lx * t;
      const z = q.z - lz * t;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    };
    for (let k = 0; k < N; k++) {
      put(this._A[k]);
      put(this._B[k]);
    }
    const pad = PAD + 0.25 * hit.t;
    x0 = Math.max(x0 - pad, S.minX);
    x1 = Math.min(x1 + pad, S.maxX);
    z0 = Math.max(z0 - pad, S.minZ);
    z1 = Math.min(z1 + pad, S.maxZ);
    if (!(x1 > x0 && z1 > z0)) return;
    this.uniforms.uBox.value.set(x0, z0, x1, z1);
    this.uniforms.uY.value = floor + 0.013;
    this.k += (1 - this.k) * (1 - Math.exp(-8 * dt));
    this.uniforms.uK.value = this.k * (0.5 + 0.22 * L.k) * (1 - far * far);
    M.visible = this.uniforms.uK.value > 0.01;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
