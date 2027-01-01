/** PITCH - lamp.js: the lamp in your hand, the flares you throw, and the few small lights of the cave. */
import * as THREE from 'three';
import { shared } from './rock.js';

const V = new THREE.Vector3();
const O = { x: 0, y: 0, z: 0 };
const WHITE = new THREE.Color(0xfff6ea);
const OLD = new THREE.Color(1, 0.56, 0.22);

/** the picture a real lamp throws: a hot middle, a ring, a soft skirt with the marks of its reflector */
function cookie() {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const im = g.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (x + 0.5) / s - 0.5;
      const dy = (y + 0.5) / s - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const a = Math.atan2(dy, dx);
      const hot = Math.exp(-r * r * 20) * 0.5 + Math.exp(-r * r * 7) * 0.36;
      const ring = 0.05 * Math.exp(-(((r - 0.4 - 0.012 * Math.sin(a * 5)) / 0.05) ** 2));
      const skirt = 0.13 * Math.max(0, 1 - r / 0.99) ** 1.1 * (1 + 0.1 * Math.sin(a * 9 + r * 7) * r + 0.06 * Math.sin(a * 23));
      const v = Math.min(1, hot + ring + skirt);
      const i = (y * s + x) * 4;
      im.data[i] = 255 * Math.min(1, v * (1 + 0.05 * r)) ** (1 / 2.2);
      im.data[i + 1] = 255 * Math.min(1, v) ** (1 / 2.2);
      im.data[i + 2] = 255 * Math.min(1, v * (1 - 0.1 * r)) ** (1 / 2.2);
      im.data[i + 3] = 255;
    }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Lamp {
  constructor(scene, tier) {
    const l = (this.light = new THREE.SpotLight(0xfff6ea, 0, 60, 0.92, 0.4, 2));
    l.map = cookie();
    l.castShadow = true;
    l.shadow.mapSize.set(tier.shadow, tier.shadow);
    l.shadow.camera.near = 0.12;
    l.shadow.camera.far = 46;
    l.shadow.bias = -0.0012;
    l.shadow.normalBias = 0.02;
    l.shadow.radius = 2.2;
    scene.add(l, l.target);
    this.fill = new THREE.HemisphereLight(0xffffff, 0x888888, 0); // for the Mason and the things: the stone works this out for itself
    scene.add(this.fill);
    this.power = 1100;
    this.on = true;
    this.level = 1;
    this.fed = 1; // what its battery gives (battery.js)
    this.warm = 0; // ... and how yellow that is
    this.dir = new THREE.Vector3(0, 0, -1);
    this.pos = new THREE.Vector3();
    this.hit = new THREE.Vector3();
    this.bounce = new THREE.Color();
    this.tone = new THREE.Color(0.43, 0.43, 0.44);
    this.set = false;
    this.hand = null; // in a headset: the hand that holds it { p, q }
  }

  /** the lamp follows the hand, the hand follows the eye (a little late) */
  update(dt, cam, cave, sway = 0, time = 0, beast = null) {
    const quat = (this.hand || cam).q || cam.quaternion;
    if (this.hand) this.held(cam, cave);
    else this.carried(dt, cam, cave, sway, time);
    const want = this.on ? this.level * this.fed : 0;
    this.now = (this.now ?? want) + (want - (this.now ?? want)) * (1 - Math.exp(-dt * 22));
    if (this.now < 0.003) this.now = 0;
    const L = this.light;
    L.color.copy(WHITE).lerp(OLD, this.warm);
    this.shine(L, quat, cave, beast, dt);
  }

  /** in a hand of its own: it shines where that points, as long as the hand is not inside the rock */
  held(cam, cave) {
    const { p, q } = this.hand;
    this.dir.set(0, 0.02, -1).applyQuaternion(q).normalize();
    this.pos.copy(p).addScaledVector(V.set(0, 1, 0).applyQuaternion(q), 0.068).addScaledVector(this.dir, 0.06);
    V.subVectors(this.pos, cam.position);
    const l = V.length() || 1;
    V.divideScalar(l);
    const d = cave.ray(cam.position.x, cam.position.y, cam.position.z, V.x, V.y, V.z, l, 0.05);
    if (d < l) this.pos.copy(cam.position).addScaledVector(V, Math.max(0, d));
    this.set = true;
  }

  carried(dt, cam, cave, sway, time) {
    V.set(0.235, -0.2, -0.43).applyQuaternion(cam.quaternion);
    let k = 1;
    const l = V.length();
    const free = cave.ray(cam.position.x, cam.position.y, cam.position.z, V.x / l, V.y / l, V.z / l, l + 0.12, 0.04);
    if (free < l + 0.1) k = Math.max(0.1, (free - 0.1) / l);
    this.pos.copy(cam.position).addScaledVector(V, k);
    V.set(0.02 + Math.sin(time * 1.7) * 0.006 * (1 + sway * 3), 0.035 + Math.sin(time * 2.3 + 1) * 0.006 * (1 + sway * 3), -1).applyQuaternion(cam.quaternion);
    if (this.set) this.dir.lerp(V, 1 - Math.exp(-dt * 15)).normalize();
    else this.dir.copy(V).normalize();
    this.set = true;
    // nose to the rock: the hand comes back
    const ahead = cave.ray(this.pos.x, this.pos.y, this.pos.z, this.dir.x, this.dir.y, this.dir.z, 1.3, 0.02);
    this.back = (this.back ?? 0) + (Math.max(0, 1.2 - Math.min(1.2, ahead)) - (this.back ?? 0)) * (1 - Math.exp(-dt * 12));
    if (this.back > 0.01) this.pos.lerp(V.copy(cam.position).addScaledVector(this.dir, -0.22), Math.min(1, this.back * 0.95));
  }

  shine(L, quat, cave, beast, dt) {
    L.position.copy(this.pos);
    L.target.position.copy(this.pos).add(this.dir);
    L.target.updateMatrixWorld();
    L.intensity = this.power * this.now;
    L.shadow.autoUpdate = this.now > 0; // (never taken out of the picture: with one light less every material would have to be made anew, and the picture would stand still)
    shared.uLampPos.value.copy(this.pos);
    shared.uLampDir.value.copy(this.dir);
    shared.uLampCol.value.copy(L.color).multiplyScalar(L.intensity);
    // where the beam lands, it lights the cave a second time
    let t = 0;
    let n = 0;
    this.hit.set(0, 0, 0);
    let e = 0;
    let first = 40;
    for (const [a, b] of [[0, 0], [0.2, 0.05], [-0.2, 0.05], [0, 0.22], [0, -0.22]]) {
      V.set(a, b, -1).applyQuaternion(quat).normalize();
      let d = Math.min(cave.ray(this.pos.x, this.pos.y, this.pos.z, V.x, V.y, V.z, 40, 0.02), 40);
      if (beast) {
        // (the Mason in the beam counts as something near, too)
        const x = beast.x - this.pos.x;
        const y = beast.y - this.pos.y;
        const z = beast.z - this.pos.z;
        const m = x * V.x + y * V.y + z * V.z;
        if (m > 0 && x * x + y * y + z * z - m * m < 2.6) d = Math.min(d, Math.max(0.8, m - 1));
      }
      t += d;
      first = Math.min(first, d);
      n++;
      this.hit.addScaledVector(V, Math.max(d - 0.5, d * 0.6));
      e += a || b ? 0.12 : 0.52;
    }
    t /= n;
    this.hit.multiplyScalar(1 / n).add(this.pos);
    for (const [a, b] of [[0.1, 0.08], [-0.1, 0.08], [0.1, -0.08], [-0.1, -0.08]]) {
      V.set(a, b, -1).applyQuaternion(quat).normalize();
      first = Math.min(first, cave.ray(this.pos.x, this.pos.y, this.pos.z, V.x, V.y, V.z, 40, 0.02));
    }
    this.reach = t * 0.48 + first * 0.52; // (the eye minds the brightest thing most)
    const flux = (L.intensity * 0.42 * e) / Math.PI; // what leaves the lit patch, whatever its size
    this.bounce.copy(L.color).multiply(this.tone).multiplyScalar(flux * 0.42);
    shared.uBounceP.value.lerp(this.hit, 1 - Math.exp(-dt * 12));
    shared.uBounceC.value.copy(this.bounce);
  }

  /** light from all sides at a place, for what is not stone */
  ambient(at, baked, gain = 1) {
    const d = shared.uBounceP.value.distanceToSquared(at);
    const b = shared.uBounceC.value;
    const k = (gain * 0.5 * Math.PI) / (d + 2.2);
    this.fill.color.setRGB(b.r * k + baked[0] * 3, b.g * k + baked[1] * 3, b.b * k + baked[2] * 3);
    this.fill.groundColor.copy(this.fill.color).multiplyScalar(0.6);
    this.fill.intensity = 1;
  }
}

/** a few small lights shared out among whatever burns nearest */
export class Embers {
  constructor(scene, n = 3) {
    this.lights = Array.from({ length: n }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 24, 2);
      scene.add(l);
      return l;
    });
    this.list = []; // { p: Vector3, c: Color, i: candela }
  }

  update(cam, glowP, glowC) {
    const near = this.list.filter((e) => e.i > 0.01).sort((a, b) => a.p.distanceToSquared(cam) / a.i - b.p.distanceToSquared(cam) / b.i);
    this.lights.forEach((l, k) => {
      const e = near[k];
      l.intensity = e ? e.i : 0;
      if (e) {
        l.position.copy(e.p);
        l.color.copy(e.c);
      }
    });
    for (let k = 0; k < 4; k++) {
      const e = near[k];
      if (e) {
        glowP[k].copy(e.p);
        glowC[k].set(e.c.r, e.c.g, e.c.b).multiplyScalar(e.i);
      } else glowC[k].set(0, 0, 0);
    }
  }
}

/** flares: they fall, bounce, burn for a while; the Mason hates them */
export class Flares {
  constructor(scene, embers) {
    this.embers = embers;
    this.list = [];
    const g = new THREE.CylinderGeometry(0.017, 0.017, 0.24, 10);
    const m = new THREE.MeshStandardMaterial({ color: 0x9c1710, roughness: 0.6 });
    const tip = new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 9, 4) });
    this.make = () => {
      const o = new THREE.Group();
      const a = new THREE.Mesh(g, m);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), tip);
      b.position.y = 0.13;
      o.add(a, b);
      o.userData.tip = b;
      scene.add(o);
      return o;
    };
    this.pool = [];
    // sparks and smoke
    const N = 90;
    this.N = N;
    this.sp = new Float32Array(N * 3);
    this.sv = new Float32Array(N * 3);
    this.sl = new Float32Array(N);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ color: new THREE.Color(14, 5, 1.6), size: 0.016, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.sparks.material.onBeforeCompile = (m) => {
      m.fragmentShader = m.fragmentShader.replace('#include <opaque_fragment>', 'float sd = length(gl_PointCoord - .5) * 2.; diffuseColor.a *= exp(-sd * sd * 5.) * step(sd, 1.);\n#include <opaque_fragment>');
    };
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
  }

  throw(from, vel) {
    const o = this.pool.pop() || this.make();
    o.visible = true;
    const f = { o, p: from.clone(), v: vel.clone(), t: 0, life: 26, spin: 9, ember: { p: from.clone(), c: new THREE.Color(1, 0.24, 0.1), i: 0 }, rest: false };
    this.list.push(f);
    this.embers.list.push(f.ember);
    if (this.list.length > 3) this.list[0].t = Math.max(this.list[0].t, this.list[0].life - 1);
    return f;
  }

  update(dt, cave, time, onHit) {
    for (const f of [...this.list]) {
      f.t += dt;
      if (f.t > f.life) {
        this.list.splice(this.list.indexOf(f), 1);
        this.embers.list.splice(this.embers.list.indexOf(f.ember), 1);
        f.o.visible = false;
        this.pool.push(f.o);
        continue;
      }
      if (!f.rest) {
        f.v.y -= 9.8 * dt;
        f.p.addScaledVector(f.v, dt);
        const d = cave.normal(f.p.x, f.p.y, f.p.z, O);
        if (d < 0.05) {
          f.p.x += O.x * (0.05 - d);
          f.p.y += O.y * (0.05 - d);
          f.p.z += O.z * (0.05 - d);
          const vn = f.v.x * O.x + f.v.y * O.y + f.v.z * O.z;
          if (vn < 0) {
            if (vn < -1.2) onHit?.(f, -vn);
            f.v.x -= O.x * vn * 1.35;
            f.v.y -= O.y * vn * 1.35;
            f.v.z -= O.z * vn * 1.35;
            f.v.multiplyScalar(0.62);
            f.spin *= 0.6;
          }
          if (f.v.length() < 0.4 && O.y > 0.5) f.rest = true;
        }
        const w = cave.water.find((q) => f.p.y < q.y && f.p.y > q.y - 4 && Math.hypot(f.p.x - q.c[0], f.p.z - q.c[1]) < q.r);
        if (w) f.v.multiplyScalar(Math.exp(-dt * 4));
        f.o.rotation.x += f.spin * dt;
        f.o.rotation.z += f.spin * 0.7 * dt;
      }
      f.o.position.copy(f.p);
      const fl = 0.82 + 0.18 * Math.sin(time * 31 + f.life) * Math.sin(time * 17.3) + (Math.random() - 0.5) * 0.12;
      f.ember.i = 34 * fl * Math.min(1, f.t * 5) * Math.min(1, (f.life - f.t) / 3);
      f.o.updateMatrixWorld();
      f.ember.p.set(0, 0.17, 0).applyMatrix4(f.o.matrixWorld);
      f.ember.p.y += 0.05;
    }
    const { sp, sv, sl, N } = this;
    const live = this.list.length;
    for (let i = 0; i < N; i++) {
      sl[i] -= dt;
      if (sl[i] <= 0) {
        if (!live || Math.random() > dt * 9) {
          sp[i * 3 + 1] = -1e4;
          continue;
        }
        const f = this.list[(Math.random() * live) | 0];
        sl[i] = 0.25 + Math.random() * 0.5;
        sp.set([f.ember.p.x, f.ember.p.y - 0.05, f.ember.p.z], i * 3);
        sv.set([(Math.random() - 0.5) * 2.6, Math.random() * 2.6, (Math.random() - 0.5) * 2.6], i * 3);
      }
      sv[i * 3 + 1] -= 7 * dt;
      for (let a = 0; a < 3; a++) sp[i * 3 + a] += sv[i * 3 + a] * dt;
    }
    this.sparks.visible = live > 0;
    this.sparks.geometry.attributes.position.needsUpdate = true;
  }
}
