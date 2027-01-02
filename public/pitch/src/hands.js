/** PITCH - hands.js: your own two hands: the lamp in the right one, the hook's launcher in the left. The Lantern's gloves; the lamp is made here. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { shared, NOISE, AMBIENT } from './rock.js';

const E = new THREE.Euler(0, 0, 0, 'YXZ');
const [A, B, C, D] = [0, 1, 2, 3].map(() => new THREE.Vector3());
const [Q, T] = [0, 1].map(() => new THREE.Quaternion());

/** held close to the eye: drawn in front of the rock, however near that is, and lit by what comes back off the rock and leaks from the lamp */
let NEAR = true; // (not in a headset: two eyes see how far away a hand is)
const front = (m, more) => {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO = position;').replace('#include <project_vertex>', `#include <project_vertex>\n${NEAR ? 'gl_Position.z = (gl_Position.z + gl_Position.w) * .12 - gl_Position.w;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vO; uniform vec3 uLampPos, uLampDir, uLampCol;\n${NOISE}\n${AMBIENT}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${more || ''}`)
      .replace('#include <lights_fragment_begin>', /* glsl */ `#include <lights_fragment_begin>
{
  vec3 hn = inverseTransformDirection(normal, viewMatrix), hv = inverseTransformDirection(normalize(vViewPosition), viewMatrix), hp = cameraPosition;
  vec3 hl = normalize(uBounceP - hp), rim = normalize(mat3(uView3) * vec3(.75, .25, -.45));
  vec3 e = (bounce(hp, hn) * 2.6 + bounce(hp, hl) * .55) + uLampCol * .0021 * (pow(max(dot(hn, rim), 0.), 1.5) + .05);
  reflectedLight.indirectDiffuse += material.diffuseColor * e;
  float gl = exp2(9. * (1. - roughnessFactor)); vec3 hh = normalize(hl + hv), h2 = normalize(rim + hv);
  reflectedLight.indirectSpecular += material.specularColor * (gl * .25 + .5) * (bounce(hp, hl) * 2.6 * pow(max(dot(hn, hh), 0.), gl * 4.) + uLampCol * .0021 * pow(max(dot(hn, h2), 0.), gl * 4.));
}`)
      .replace('uniform vec3 uLampPos,', 'uniform mat4 uView3; uniform vec3 uLampPos,');
    s.uniforms.uView3 = EYE;
  };
  m.customProgramCacheKey = () => `hands${more ? more.length : 0}`;
  return m;
};
const EYE = { value: new THREE.Matrix4() };

/** a soldier's torch with a bent neck: the barrel stands in the fist, the head looks forward */
function torch() {
  const g = new THREE.Group();
  const metal = front(new THREE.MeshStandardMaterial({ color: 0x14160f, metalness: 0.1, roughness: 0.55 }), /* glsl */ `
  float wear = n31(vO * 170.) * .6 + n31(vO * 380.) * .4, we = max(.07, fwidth(wear)), // (no finer than a picture shows at arm's length: else it is white dots)
    dirt = smoothstep(.45, .8, n31(vO * 85. + 4.) * .6 + n31(vO * 400.) * .4);
  float edge = smoothstep(.73 - we, .73 + we, wear) * smoothstep(.36, .5, n31(vO * 60.)) * .7; diffuseColor.rgb = mix(diffuseColor.rgb * (.7 + .5 * wear), vec3(.30, .29, .27), edge * .75); metalnessFactor = mix(metalnessFactor, .9, edge * .75);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075, .055, .035), dirt * .7); roughnessFactor = clamp(mix(.36 + .3 * wear, .95, dirt), .2, 1.);`);
  const turn = (p) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), 36);
  const rib = [];
  for (let y = -0.05; y < 0.03; y += 0.008) rib.push([0.0172, y], [0.0172, y + 0.0045], [0.0161, y + 0.0052], [0.0161, y + 0.0074]);
  const barrel = new THREE.Mesh(turn([[0, -0.085], [0.0165, -0.085], [0.0185, -0.082], [0.0185, -0.07], [0.017, -0.066], [0.017, -0.052], ...rib, [0.0172, 0.036], [0.0172, 0.052], [0.0195, 0.056], [0.0195, 0.066], [0.016, 0.078], [0.009, 0.086], [0, 0.088]]), metal);
  barrel.rotation.x = -0.26;
  barrel.position.set(0, -0.008, -0.002);
  const head = new THREE.Mesh(turn([[0, -0.026], [0.012, -0.024], [0.0185, -0.014], [0.0195, 0.002], [0.0195, 0.012], [0.026, 0.02], [0.027, 0.023], [0.027, 0.034], [0.0255, 0.036], [0.0235, 0.036], [0.022, 0.03]]).rotateX(-Math.PI / 2), metal);
  head.position.set(0, 0.068, -0.024);
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.0225, 32).rotateY(Math.PI).translate(0, 0, -0.031), front(new THREE.MeshBasicMaterial({ color: new THREE.Color(26, 24.5, 22) })));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0245, 0.0011, 8, 40).translate(0, 0, -0.0362), front(new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 8.4, 7.4) })));
  head.add(glass, rim);
  g.userData.rim = rim;
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.075, 0.0016), metal);
  clip.position.set(0.0185, 0.01, -0.004);
  clip.rotation.set(-0.26, Math.PI / 2, 0, 'XYZ');
  g.add(barrel, head, clip);
  g.userData.glass = glass;
  return g;
}

/** the left glove came without its fingers' weights: all of it hangs on one bone. It is the right one in a mirror: every corner takes those of the nearest corner over there */
function mend(left, right) {
  const [L, R] = [left, right].map((a) => {
    let m = null;
    a.traverse((o) => o.isSkinnedMesh && /^Arm_/.test(o.name) && !/LOD/.test(o.name) && (m ||= o));
    return m;
  });
  const g = L?.geometry;
  const r = R?.geometry;
  const only = L?.skeleton.bones.findIndex((b) => b.name.startsWith('neutral'));
  if (!g || !r || only < 0 || g.attributes.skinIndex.getX(0) !== only) return;
  const to = R.skeleton.bones.map((b) => Math.max(0, L.skeleton.bones.findIndex((q) => q.name === b.name.replace(/_R$/, '_L'))));
  const [p, q] = [g.attributes.position, r.attributes.position];
  const S = 0.008; // m: the cells they are looked up in
  const key = (x, y, z) => `${Math.floor(x / S)},${Math.floor(y / S)},${Math.floor(z / S)}`;
  const cells = new Map();
  for (let i = 0; i < q.count; i++) {
    const k = key(-q.getX(i), q.getY(i), q.getZ(i));
    if (cells.has(k)) cells.get(k).push(i);
    else cells.set(k, [i]);
  }
  const at = new Uint8Array(p.count * 4);
  const w = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    let best = [1, 0];
    for (let n = 1; n < 12 && best[0] > ((n - 1) * S) ** 2; n++)
      for (let a = -n; a <= n; a++)
        for (let b = -n; b <= n; b++)
          for (let c = -n; c <= n; c++) {
            if (n > 1 && Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) < n) continue;
            for (const j of cells.get(key(x + a * S, y + b * S, z + c * S)) || []) {
              const d = (q.getX(j) + x) ** 2 + (q.getY(j) - y) ** 2 + (q.getZ(j) - z) ** 2;
              if (d < best[0]) best = [d, j];
            }
          }
    for (let k = 0; k < 4; k++) {
      at[i * 4 + k] = to[r.attributes.skinIndex.getComponent(best[1], k)];
      w[i * 4 + k] = r.attributes.skinWeight.getComponent(best[1], k);
    }
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(at, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
  L.normalizeSkinWeights();
}

export class Hands {
  constructor(scene) {
    this.o = new THREE.Group();
    this.o.name = 'hands';
    scene.add(this.o);
    this.look = new THREE.Vector2();
    this.lag = new THREE.Vector2();
    this.kick = 0;
    this.walk = 0;
    this.grip = 0;
    this.show = 0;
    this.change = 0; // 0..1: the battery is being changed
    this.muzzle = new THREE.Vector3();
    this.draw = 0; // 0..1: how hard the launcher is pulled
    this.hard = 1; // ... and was, for the last throw
    this.thing = {}; // what it can hold: { torch, suit }, a battery of each kind
    this.held = [null, null]; // ... and holds: left, right
  }

  /** the batteries it can have in its hands (spares.js) */
  carry(spares) {
    if (!this.ready) return;
    for (const k of ['torch', 'suit'])
      this.thing[k] = [this.left, this.right].map((a, i) => {
        const o = spares.one(k, (m) => Object.assign(front(m), { envMapIntensity: 0 }));
        // flat against the palm, upright, the fingers round its edge; or, in the hand that has the torch, under that
        o.userData.palm = [i ? -0.009 : 0.009, -0.011, -0.012];
        o.userData.under = [i ? -0.014 : 0.014, -0.09, -0.022];
        o.position.fromArray(o.userData.palm);
        o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(A.set(0, k === 'suit' ? -1 : 1, 0), B.set(i ? -1 : 1, 0, 0), C.crossVectors(A, B)));
        a.add(o);
        return o;
      });
  }

  /** i: 0 left, 1 right; k: torch, suit, or nothing */
  have(i, k) {
    if (this.held[i] === k) return;
    this.held[i] = k;
    for (const n in this.thing) this.thing[n][i].visible = n === k;
  }

  /** own: they are somebody's real hands (a headset) */
  async load(renderer, old, own = false) {
    NEAR = !own;
    this.own = own;
    const k = new KTX2Loader().setTranscoderPath(`${old}vendor/three/addons/libs/basis/`).detectSupport(renderer);
    const g = await new GLTFLoader().setKTX2Loader(k).setMeshoptDecoder(MeshoptDecoder).loadAsync(`${old}assets/models/player_arms.glb`);
    k.dispose();
    const find = (n) => g.scene.getObjectByName(n);
    const done = new Set();
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = false;
      o.receiveShadow = false;
      if (done.has(o.material)) return;
      done.add(o.material);
      const m = front(o.material);
      m.envMapIntensity = 0;
      m.color?.setScalar(0.8);
      m.emissive?.setScalar(0);
    });
    this.left = find('Arm_L');
    this.right = find('Arm_R');
    mend(this.left, this.right);
    this.gun = { left: find('Launcher_L_Rig'), right: find('Launcher_R_Rig') };
    this.muzzles = { left: find('Muzzle_L'), right: find('Muzzle_R') };
    if (!own) this.gun.right?.removeFromParent();
    this.mouth = this.muzzles.left;
    this.torch = torch();
    this.right.add(this.torch);
    this.o.add(this.left, this.right);
    if (!own) {
      // the glove's sleeve ends below the elbow: here is the rest of it, for when you reach out
      this.more = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.05, 0.5, 20, 12, true).rotateX(Math.PI / 2).translate(0, 0, 0.25), front(new THREE.MeshStandardMaterial({ color: 0x23261f, roughness: 0.93 }), /* glsl */ `
  float w = sin(vO.z * 95. + n31(vO * 24.) * 7.) * .5 + .5; diffuseColor.rgb *= (.45 + .6 * w) * (.75 + .5 * n31(vO * vec3(420., 420., 90.)));`));
      const P = this.more.geometry.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const z = P.getZ(i);
        const r = 1 + 0.05 * Math.sin(z * 95 + Math.atan2(P.getY(i), P.getX(i)) * 2) * Math.min(1, z * 9);
        P.setXY(i, P.getX(i) * r, P.getY(i) * r);
      }
      this.more.geometry.computeVertexNormals();
      this.more.position.set(-0.033, -0.062, 0.3);
      this.more.rotation.set(0.12, 0, 0);
      this.more.visible = this.more.frustumCulled = false;
      this.left.add(this.more);
    }
    this.mix = [this.left, this.right].map((a, i) => {
      const m = new THREE.AnimationMixer(a);
      const s = i ? 'R' : 'L';
      const act = {};
      for (const n of ['Grip', 'Open', 'Trigger']) {
        const c = THREE.AnimationClip.findByName(g.animations, `${n}_${s}`);
        if (c) (act[n] = m.clipAction(c)).play().setEffectiveWeight(n === 'Grip' ? 1 : 0);
      }
      m.act = act;
      return m;
    });
    this.ready = true;
  }

  /** which hand throws the hook; the other has the torch */
  arrange(side) {
    if (!this.ready) return;
    this.side = side;
    const other = side === 'left' ? 'right' : 'left';
    this.gun[side].visible = true;
    this.gun[other].visible = false;
    this.mouth = this.muzzles[side];
    this[other].add(this.torch);
    if (this.plate) this[side].add(this.plate);
    this[side].traverse((o) => o.isMesh && o !== this.plate && (o.castShadow = true)); // (the launcher in the beam throws its shadow on the wall)
    this[other].traverse((o) => o.isMesh && (o.castShadow = false));
  }

  /** in a headset: where your hands are; one that holds on to rock stays there */
  hold(dt, head, p, on, lamp) {
    this.o.visible = !!this.ready && on;
    EYE.value.copy(head.s.camera.matrixWorld);
    if (!this.ready) return;
    this.o.position.set(0, 0, 0);
    this.o.quaternion.identity();
    this.recoil(dt, p);
    [head.left, head.right].forEach((h, i) => {
      const a = this[h.side];
      a.visible = h.live;
      a.position.copy(h.at || h.p);
      a.quaternion.copy(h.q);
      if (h.side === this.side) a.translateZ(this.kick * 0.045 + this.draw * 0.006);
      const act = this.mix[i].act;
      const t = h.side === this.side ? Math.max(this.kick, h.b[0] || 0) : 0;
      const open = h.at ? 0.8 : h.near >= 0 ? 0.9 : h.has ? (h.side === this.side ? 0.5 : 0.12) : 0;
      this.have(i, h.has?.kind || null);
      if (h.has && this.thing[h.has.kind]) {
        // (what was out of reach jumps into your hand)
        const o = this.thing[h.has.kind][i];
        a.updateMatrixWorld();
        o.position.copy(a.worldToLocal(A.copy(h.has.from))).lerp(B.fromArray(h.side === this.side ? o.userData.palm : o.userData.under), Math.min(1, h.has.t / 0.15));
      }
      act.Trigger?.setEffectiveWeight(t * (1 - open));
      act.Open?.setEffectiveWeight(open);
      act.Grip?.setEffectiveWeight(Math.max(0.001, (1 - t) * (1 - open)));
      this.mix[i].update(dt);
    });
    const held = this.side === 'left' ? head.left : head.right;
    this.gun[this.side].visible = !held.has; // (it hangs on its strap as long as you have something else in that hand)
    this.torch.userData.glass.visible = this.torch.userData.rim.visible = lamp;
    this.mouth.updateWorldMatrix(true, false);
    this.mouth.getWorldPosition(this.muzzle);
  }

  /** it kicks when it throws, as hard as it was pulled; and trembles before */
  recoil(dt, p) {
    this.kick *= Math.exp(-dt * 9);
    this.draw += ((p.power ?? 0) - this.draw) * (1 - Math.exp(-dt * 20));
    if (p.power !== null) this.hard = p.power;
    if (p.hook && !p.hook.back && !this.shot) this.kick = 0.45 + 0.75 * this.hard;
    this.shot = !!p.hook && !p.hook.back;
  }

  /** the left hand goes out to a thing: bare, its palm down, the arm pointing at it from your shoulder. grab: grab.js */
  out(grab) {
    this.have(0, grab.has ? grab.kind : null);
    this.gun.left.visible = !grab.bare;
    this.more.visible = grab.bare;
    if (!grab.busy) return;
    const a = this.left;
    a.position.y -= 0.4 * grab.down;
    if (!grab.bare) return;
    const k = grab.out;
    A.copy(grab.at).sub(this.o.position).applyQuaternion(Q.copy(this.o.quaternion).invert());
    B.set(-0.2, -0.28, 0.1); // your shoulder
    A.sub(B);
    const l = Math.min(A.length(), 0.86);
    A.normalize();
    T.setFromUnitVectors(C.set(0, 0, -1), A).multiply(Q.setFromAxisAngle(C.set(0, 0, 1), -1.45));
    // (the middle of the palm has to come to lie over the thing)
    C.copy(A).multiplyScalar(l).add(B).sub(D.set(0.045, 0, -0.05).applyQuaternion(T));
    a.position.lerpVectors(D.set(-0.2, -0.62, -0.22), C, k);
    a.quaternion.slerp(T, 0.35 + 0.65 * k);
  }

  /** cam: where you look; eye: the camera that sees them; p: the player; on: whether there is someone to see them */
  update(dt, cam, p, on, lamp, eye = cam, grab = null) {
    this.show += ((on ? 1 : 0) - this.show) * (1 - Math.exp(-dt * 6));
    this.o.visible = !!this.ready && this.show > 0.02;
    if (!this.o.visible) return;
    this.o.position.copy(cam.position);
    this.o.quaternion.copy(cam.quaternion);
    EYE.value.copy(eye.matrixWorld);
    // they come after the eye, and give a little with every step
    E.setFromQuaternion(cam.quaternion);
    const dy = Math.atan2(Math.sin(E.y - (this.py ?? E.y)), Math.cos(E.y - (this.py ?? E.y)));
    const dx = E.x - (this.px ?? E.x);
    this.py = E.y;
    this.px = E.x;
    this.lag.x = Math.max(-0.09, Math.min(0.09, this.lag.x + dy * 0.35)) * Math.exp(-dt * 9);
    this.lag.y = Math.max(-0.07, Math.min(0.07, this.lag.y + dx * 0.35)) * Math.exp(-dt * 9);
    const v = p.ground ? Math.hypot(p.vx, p.vz) : 0;
    this.walk += dt * (1.6 + v * 1.9);
    const b = Math.min(1, v / 3);
    this.recoil(dt, p);
    this.grip += ((p.hold ? 1 : 0) - this.grip) * (1 - Math.exp(-dt * 8));
    const fall = p.ground || p.rope || p.hold ? 0 : Math.max(-1, Math.min(1, p.vy / 12));
    const down = (1 - this.show) * 0.3 - fall * 0.05;
    const sway = Math.sin(this.walk * 2) * 0.007 * b;
    const step = Math.abs(Math.cos(this.walk * 2)) * 0.010 * b + Math.sin(this.walk * 0.7) * 0.0025;
    const t = this.grip;
    this.left.position.set(-0.235 + sway + this.lag.x + t * 0.07, -0.205 - step - down + this.lag.y + t * 0.13, -0.40 + this.kick * 0.07 - t * 0.12);
    this.left.rotation.set(0.10 + this.kick * 0.32 + this.lag.y * 1.5 + t * 0.55, -0.13 + this.lag.x * 1.5 - t * 0.3, 0.10 + t * 0.25);
    const c = this.change; // (it goes down to the other hand, turned on its side, and comes up again)
    this.right.position.set(0.225 + sway + this.lag.x - 0.07 * c, -0.215 - step * 0.8 - down + this.lag.y - 0.075 * c, -0.37 + 0.03 * c);
    this.right.rotation.set(0.03 + this.lag.y * 1.5 + 0.5 * c, 0.05 + this.lag.x * 1.5 + 0.35 * c, -0.08 + 0.55 * c);
    this.left.position.x += 0.1 * c;
    this.left.position.y += 0.03 * c;
    this.left.rotation.y -= 0.3 * c;
    // (pulled: the arm is drawn back against the spring, and trembles at the end of it)
    const d = this.draw;
    this.left.position.z += 0.035 * d;
    this.left.position.x += Math.sin(this.walk * 41) * 0.0011 * d * d;
    this.left.position.y += Math.sin(this.walk * 53 + 1) * 0.0011 * d * d - 0.006 * d;
    if (grab) this.out(grab);
    const [L, R] = this.mix;
    const pull = Math.min(1, Math.max(this.kick, d * 0.8)) * (1 - t);
    const open = Math.max(t, grab?.bare ? (grab.has ? 0.5 : 1) : 0);
    L.act.Trigger?.setEffectiveWeight(pull * (1 - open));
    L.act.Open?.setEffectiveWeight(open);
    L.act.Grip?.setEffectiveWeight(Math.max(0.001, (1 - pull) * (1 - open)));
    L.update(dt);
    R.update(dt);
    if (this.torch) this.torch.userData.glass.visible = this.torch.userData.rim.visible = lamp;
    this.mouth?.updateWorldMatrix(true, false);
    this.mouth?.getWorldPosition(this.muzzle);
  }
}
