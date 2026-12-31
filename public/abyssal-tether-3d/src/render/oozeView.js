/* THE LANTERN — render/oozeView.js
 * MASON_BLOOD.md: draws what runs from the Mason's mouth (sim/masonOoze.js).
 *   the strands and the drops in one mesh (rounded tubes, tears drawn out along their fall): one draw call, ~2,000 triangles at most
 *   the pools on the floor: render/bloodPoolView.js, one draw call
 *   the stains as instanced quads of the blood atlas (assets/textures/blood_atlas.png), wet: they catch the light: one draw call
 *
 *   new OozeView(scene, sim)   .load()   .update()   .dispose()
 */
import * as THREE from 'three';
import { patchMaterial } from './materials.js';
import { OOZE } from '../sim/masonOoze.js';
import { BloodPoolView, bloodBlend } from './bloodPoolView.js';
import { INK_VR } from './inkShade.js';

const ATLAS = new URL('../../assets/textures/blood_atlas.png', import.meta.url).href;
// cells of the atlas (blood_atlas.json): [u0, v0, u1, v1]
const FLOOR = [[0.75, 0.5, 1, 0.75], [0.5, 0, 0.75, 0.25], [0.5, 0.5, 0.75, 0.75], [0.5, 0.75, 0.75, 1], [0.25, 0.5, 0.5, 0.75], [0.75, 0.75, 1, 1]];
const WALL = [[0.25, 0, 0.5, 0.25], [0.75, 0.75, 1, 1], [0.5, 0.75, 0.75, 1]];
const RINGS = (OOZE.nodes - 1) * 2 + 1;
const SIDES = 5;
const DROP_V = 2 + 2 * SIDES;
const TAU = Math.PI * 2;
const COS = [];
const SIN = [];
for (let i = 0; i < SIDES; i++) {
  COS.push(Math.cos((i / SIDES) * TAU));
  SIN.push(Math.sin((i / SIDES) * TAU));
}

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aUV;
attribute float aFade;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
varying float vFade;
void main() {
  vUv = mix(aUV.xy, aUV.zw, uv);
  vFade = aFade;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(instanceMatrix) * vec3(0.0, 0.0, 1.0));
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uMap;
uniform vec4 uInkVR[ 5 ];
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
varying float vFade;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float a = t.a * vFade;
  if (a < 0.02) discard;
  if (uInkVR[0].x + uInkVR[0].w > 0.0) { // the stylized look: red and nothing else (inkShade.js)
    float k = smoothstep(0.35, 0.35 + fwidth(a) + 0.02, a);
    if (k < 0.02) discard;
    gl_FragColor = vec4(mix(vec3(0.3, 0.0, 0.01), vec3(0.72, 0.03, 0.03), smoothstep(0.42, 0.5, a + 0.25 * t.r)), k);
    return;
  }
  vec3 V = cameraPosition - vW;
  float d = length(V);
  V /= d;
  // wet: it stands a little proud of the stone and shines at its rim (the light comes from beside your eye)
  float h1 = texture2D(uMap, vUv + vec2(0.006, 0.0)).a;
  float h2 = texture2D(uMap, vUv + vec2(0.0, 0.006)).a;
  vec3 T = normalize(abs(vN.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : cross(vec3(0.0, 1.0, 0.0), vN));
  vec3 B = cross(vN, T);
  vec3 n = normalize(vN + (T * (t.a - h1) + B * (t.a - h2)) * 0.55);
  vec3 L = normalize(V + vec3(0.12, 0.2, 0.0));
  float s = pow(max(dot(n, normalize(L + V)), 0.0), 140.0);
  float lit = 0.12 + 1.05 * exp(-d / 11.0);
  gl_FragColor = vec4(t.rgb * vec3(1.05, 0.42, 0.38) * lit * (0.55 + 0.45 * max(dot(vN, L), 0.0)) + vec3(0.42, 0.26, 0.22) * s * exp(-d / 9.0), a * 0.95);
  #include <fog_fragment>
}
`;

export class OozeView {
  constructor(scene, sim) {
    this.scene = scene;
    this.sim = sim;
    this.stats = { tris: 0, stains: 0 };
    const nv = OOZE.strands * RINGS * SIDES + OOZE.drops * DROP_V;
    this.pos = new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.nor = new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const ix = [];
    for (let s = 0; s < OOZE.strands; s++) {
      for (let r = 0; r < RINGS - 1; r++) {
        for (let k = 0; k < SIDES; k++) {
          const a = s * RINGS * SIDES + r * SIDES;
          const b = (k + 1) % SIDES;
          ix.push(a + k, a + SIDES + k, a + b, a + b, a + SIDES + k, a + SIDES + b);
        }
      }
    }
    this.strandIx = ix.length;
    const at = OOZE.strands * RINGS * SIDES;
    for (let d = 0; d < OOZE.drops; d++) {
      const a = at + d * DROP_V;
      for (let k = 0; k < SIDES; k++) {
        const b = (k + 1) % SIDES;
        ix.push(a, a + 2 + b, a + 2 + k, a + 2 + k, a + 2 + b, a + 2 + SIDES + k, a + 2 + b, a + 2 + SIDES + b, a + 2 + SIDES + k, a + 1, a + 2 + SIDES + k, a + 2 + SIDES + b);
      }
    }
    this.all = Uint16Array.from(ix);
    this.index = new THREE.BufferAttribute(new Uint16Array(ix.length), 1).setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.pos);
    geo.setAttribute('normal', this.nor);
    geo.setIndex(this.index).setDrawRange(0, 0);
    this.material = new THREE.MeshStandardMaterial({ color: 0xa00c08, roughness: 0.13, metalness: 0, emissive: 0x5a0402, emissiveIntensity: 0.75 });
    this.material.name = 'mason-blood';
    this.material.defines = { ...this.material.defines, AT_DREAD: 'atDread( atDc * 1.6, atDn, atDv, 1.0, vec4( 1.0, 0.0, 0.0, 0.0 ) )' }; // the stylized look: red, whatever the colours of the place
    patchMaterial(this.material, { lit: true, grade: true });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'mason-blood';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.pools = new BloodPoolView(scene, sim.pool);
    this.stainMesh = null;
    this._loading = false;
    this._m = new THREE.Matrix4();
  }

  load() {
    if (this._loading) return;
    this._loading = true;
    new THREE.TextureLoader().loadAsync(ATLAS).then((t) => (this._dead ? t.dispose() : this.setAtlas(t)), () => {});
  }

  setAtlas(t) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.atlas = t;
    const g = new THREE.PlaneGeometry(1, 1);
    this.uv = new THREE.InstancedBufferAttribute(new Float32Array(OOZE.stains * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(OOZE.stains), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aUV', this.uv);
    g.setAttribute('aFade', this.fade);
    const m = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null } }]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      ...bloodBlend(),
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    m.uniforms.uMap.value = t;
    m.uniforms.uInkVR = { value: INK_VR };
    this.stainMesh = new THREE.InstancedMesh(g, m, OOZE.stains);
    this.stainMesh.name = 'mason-stains';
    this.stainMesh.frustumCulled = false;
    this.stainMesh.renderOrder = 5;
    this.stainMesh.count = 0;
    this.stainMesh.visible = false;
    this.scene.add(this.stainMesh);
  }

  update() {
    const s = this.sim;
    let n = 0;
    if (s.shown && s.live) {
      for (let i = 0; i < OOZE.strands; i++) this._strand(i);
      this.index.array.set(this.all.subarray(0, this.strandIx), 0);
      n = this.strandIx;
    }
    const at = OOZE.strands * RINGS * SIDES;
    const per = SIDES * 12;
    for (let i = 0; i < OOZE.drops; i++) {
      const d = s.drops[i];
      if (!d.on) continue;
      this._drop(at + i * DROP_V, d);
      const from = this.strandIx + i * per;
      this.index.array.set(this.all.subarray(from, from + per), n);
      n += per;
    }
    this.mesh.visible = n > 0;
    this.mesh.geometry.setDrawRange(0, n);
    this.stats.tris = n / 3;
    if (n) {
      this.pos.needsUpdate = true;
      this.nor.needsUpdate = true;
      this.index.clearUpdateRanges();
      this.index.addUpdateRange(0, n);
      this.index.needsUpdate = true;
    }
    this._stains();
    this.pools.t = s.t % 1000;
    this.pools.update();
  }

  /** A strand: a tube along its nodes, thick at the lip, thin in the middle, a bead at its end. */
  _strand(i) {
    const S = this.sim.pos;
    const M = OOZE.nodes;
    const P = this.pos.array;
    const Q = this.nor.array;
    const a = i * M * 3;
    const fat = 0.55 + 0.8 * ((i * 0.61) % 1);
    for (let r = 0; r < RINGS; r++) {
      const u = (r / (RINGS - 1)) * (M - 1);
      const k = Math.min(M - 2, u | 0);
      const f = u - k;
      const o = a + k * 3;
      const p0 = k > 0 ? o - 3 : o;
      const p3 = k < M - 2 ? o + 6 : o + 3;
      const f2 = f * f;
      const f3 = f2 * f;
      const b0 = -0.5 * f3 + f2 - 0.5 * f;
      const b1 = 1.5 * f3 - 2.5 * f2 + 1;
      const b2 = -1.5 * f3 + 2 * f2 + 0.5 * f;
      const b3 = 0.5 * f3 - 0.5 * f2;
      const x = S[p0] * b0 + S[o] * b1 + S[o + 3] * b2 + S[p3] * b3;
      const y = S[p0 + 1] * b0 + S[o + 1] * b1 + S[o + 4] * b2 + S[p3 + 1] * b3;
      const z = S[p0 + 2] * b0 + S[o + 2] * b1 + S[o + 5] * b2 + S[p3 + 2] * b3;
      let tx = S[o + 3] - S[o];
      let ty = S[o + 4] - S[o + 1];
      let tz = S[o + 5] - S[o + 2];
      const l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= l;
      ty /= l;
      tz /= l;
      const v = r / (RINGS - 1);
      const w = r === RINGS - 1 ? 0.001 : fat * (0.085 * (1 - v) * (1 - v) * (1 - v) + 0.019 + 0.045 * Math.exp(-((v - 0.9) * (v - 0.9)) / 0.0045));
      this._ring(P, Q, (i * RINGS + r) * SIDES, x, y, z, tx, ty, tz, w);
    }
  }

  _ring(P, Q, at, x, y, z, tx, ty, tz, w) {
    // two directions across the tangent
    let ax = ty;
    let ay = -tx;
    let az = 0;
    let l = Math.sqrt(ax * ax + ay * ay);
    if (l < 0.05) {
      ax = 1;
      ay = 0;
      az = 0;
      l = 1;
    }
    ax /= l;
    ay /= l;
    const bx = ty * az - tz * ay;
    const by = tz * ax - tx * az;
    const bz = tx * ay - ty * ax;
    for (let k = 0; k < SIDES; k++) {
      const c = COS[k];
      const s = SIN[k];
      const nx = ax * c + bx * s;
      const ny = ay * c + by * s;
      const nz = az * c + bz * s;
      const o = (at + k) * 3;
      P[o] = x + nx * w;
      P[o + 1] = y + ny * w;
      P[o + 2] = z + nz * w;
      Q[o] = nx;
      Q[o + 1] = ny;
      Q[o + 2] = nz;
    }
  }

  /** A drop: round in front, drawn to a tail by its speed. */
  _drop(at, d) {
    const P = this.pos.array;
    const Q = this.nor.array;
    const v = Math.sqrt(d.vx * d.vx + d.vy * d.vy + d.vz * d.vz) || 1;
    const tx = d.vx / v;
    const ty = d.vy / v;
    const tz = d.vz / v;
    const r = d.r;
    const tail = d.run ? Math.max(r * 2, v * OOZE.gushT * 1.25) : r * (1.6 + Math.min(4.5, v * 0.32));
    const o = at * 3;
    P[o] = d.x - tx * tail;
    P[o + 1] = d.y - ty * tail;
    P[o + 2] = d.z - tz * tail;
    P[o + 3] = d.x + tx * r;
    P[o + 4] = d.y + ty * r;
    P[o + 5] = d.z + tz * r;
    Q[o] = -tx;
    Q[o + 1] = -ty;
    Q[o + 2] = -tz;
    Q[o + 3] = tx;
    Q[o + 4] = ty;
    Q[o + 5] = tz;
    this._ring(P, Q, at + 2, d.x - tx * r * 0.45, d.y - ty * r * 0.45, d.z - tz * r * 0.45, tx, ty, tz, r * 0.78);
    this._ring(P, Q, at + 2 + SIDES, d.x + tx * r * 0.45, d.y + ty * r * 0.45, d.z + tz * r * 0.45, tx, ty, tz, r * 0.86);
  }

  _stains() {
    const M = this.stainMesh;
    if (!M) return;
    const A = M.instanceMatrix.array;
    let n = 0;
    for (const s of this.sim.stains) {
      if (!s.on) continue;
      const list = s.ny > 0.5 ? FLOOR : WALL;
      const c = list[(s.want > 0.75 && s.ny > 0.5 ? 2 + ((s.seed * 97) & 1) * 2 : (s.seed * 997) | 0) % list.length];
      this.uv.array.set(c, n * 4);
      this.fade.array[n] = Math.min(1, s.age * 9, Math.max(0, (OOZE.stainT - s.age) / 8));
      // its own axes: x, y across the stone (on a wall y is up: it has run down), z out of it
      let ux;
      let uy;
      let uz;
      let vx;
      let vy;
      let vz;
      if (Math.abs(s.ny) > 0.5) {
        const a = s.seed * TAU;
        ux = Math.cos(a);
        uy = 0;
        uz = Math.sin(a);
        vx = Math.sin(a) * s.ny;
        vy = 0;
        vz = -Math.cos(a) * s.ny;
      } else {
        ux = s.nz;
        uy = 0;
        uz = -s.nx;
        vx = 0;
        vy = 1;
        vz = 0;
      }
      const w = s.size;
      const h = Math.abs(s.ny) > 0.5 ? s.size : s.size * (1.2 + 0.7 * Math.min(1, s.age / 5));
      const o = n * 16;
      A[o] = ux * w;
      A[o + 1] = uy * w;
      A[o + 2] = uz * w;
      A[o + 3] = 0;
      A[o + 4] = vx * h;
      A[o + 5] = vy * h;
      A[o + 6] = vz * h;
      A[o + 7] = 0;
      A[o + 8] = s.nx;
      A[o + 9] = s.ny;
      A[o + 10] = s.nz;
      A[o + 11] = 0;
      A[o + 12] = s.x + s.nx * 0.012;
      A[o + 13] = s.y + s.ny * 0.012 - (Math.abs(s.ny) > 0.5 ? 0 : (h - w) * 0.5);
      A[o + 14] = s.z + s.nz * 0.012;
      A[o + 15] = 1;
      n++;
    }
    M.count = n;
    M.visible = n > 0;
    this.stats.stains = n;
    if (n) {
      M.instanceMatrix.needsUpdate = true;
      this.uv.needsUpdate = true;
      this.fade.needsUpdate = true;
    }
  }

  dispose() {
    this._dead = true;
    for (const m of [this.mesh, this.stainMesh]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    if (this.atlas) this.atlas.dispose();
    this.pools.dispose();
  }
}
