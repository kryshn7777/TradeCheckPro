/** PITCH - mason-view.js: the Mason's own model and animation (The Lantern's rig), with its feet and its head taught to feel natural rock. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MasonRigView } from '../../abyssal-tether-3d/src/render/masonRigView.js';
import { MasonLegs } from '../../abyssal-tether-3d/src/render/mason/masonLegs.js';
import { HeadFit } from '../../abyssal-tether-3d/src/render/mason/masonFit.js';
import { SIZE } from './mason-sim.js';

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
  // (measured at the size the rig is drawn in)
  const target = clamp(Math.min(cap, (c[0] + c[1] - 0.3) / ((E.down + E.up) * SIZE), (c[2] - 0.15) / (E.right * SIZE), (c[3] - 0.15) / (E.left * SIZE)), this.minScale, this.maxScale);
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

export async function loadMason(scene, renderer, old, tier = 'high') {
  const k = new KTX2Loader().setTranscoderPath(`${old}vendor/three/addons/libs/basis/`).detectSupport(renderer);
  const l = new GLTFLoader().setKTX2Loader(k).setMeshoptDecoder(MeshoptDecoder);
  const g = await l.loadAsync(`${old}assets/models/mason_rig.glb`);
  k.dispose();
  const v = new MasonRigView(scene, g, { size: SIZE, fogHide: 0, lodDistance: { low: 8, medium: 16 }[tier] ?? 30, hideDistance: 90 });
  v.root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  // its stone and bone were painted for a darker lamp: here they are old, dirty bone and dark flesh
  for (const m of v.materials) {
    m.envMapIntensity = 0;
    if (m.name === 'MasonCrown') m.color.setRGB(0.088, 0.09, 0.074);
    else if (m.name === 'MasonBody') m.color.setRGB(0.082, 0.068, 0.054);
  }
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
    this.e.i = on ? 0.5 + 3.4 * (b.glow || 0) : 0;
    if (on) this.e.p.set(h.x + h.fx * 1.1 + h.ux * 0.4, h.y + h.fy * 1.1 + h.uy * 0.4, h.z + h.fz * 1.1 + h.uz * 0.4);
  }
}
