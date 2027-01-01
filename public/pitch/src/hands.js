/** PITCH - hands.js: your own two hands: the lamp in the right one, the hook's launcher in the left. The Lantern's gloves; the lamp is made here. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { shared, NOISE, AMBIENT } from './rock.js';

const E = new THREE.Euler(0, 0, 0, 'YXZ');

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
    this.gun = { left: find('Launcher_L_Rig'), right: find('Launcher_R_Rig') };
    this.muzzles = { left: find('Muzzle_L'), right: find('Muzzle_R') };
    if (!own) this.gun.right?.removeFromParent();
    this.mouth = this.muzzles.left;
    this.torch = torch();
    this.right.add(this.torch);
    this.o.add(this.left, this.right);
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
    this.kick *= Math.exp(-dt * 9);
    if (p.hook && !this.shot) this.kick = 1;
    this.shot = !!p.hook;
    [head.left, head.right].forEach((h, i) => {
      const a = this[h.side];
      a.visible = h.live;
      a.position.copy(h.at || h.p);
      a.quaternion.copy(h.q);
      if (h.side === this.side) a.translateZ(this.kick * 0.045);
      const act = this.mix[i].act;
      const t = h.side === this.side ? Math.max(this.kick, h.b[0] || 0) : 0;
      const open = h.at ? 0.8 : 0;
      act.Trigger?.setEffectiveWeight(t * (1 - open));
      act.Open?.setEffectiveWeight(open);
      act.Grip?.setEffectiveWeight(Math.max(0.001, (1 - t) * (1 - open)));
      this.mix[i].update(dt);
    });
    this.torch.userData.glass.visible = this.torch.userData.rim.visible = lamp;
    this.mouth.updateWorldMatrix(true, false);
    this.mouth.getWorldPosition(this.muzzle);
  }

  /** cam: where you look; eye: the camera that sees them; p: the player; on: whether there is someone to see them */
  update(dt, cam, p, on, lamp, eye = cam) {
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
    this.kick *= Math.exp(-dt * 9);
    if (p.hook && !this.shot) this.kick = 1;
    this.shot = !!p.hook;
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
    const [L, R] = this.mix;
    L.act.Trigger?.setEffectiveWeight(this.kick);
    L.act.Open?.setEffectiveWeight(t);
    L.act.Grip?.setEffectiveWeight(Math.max(0.001, 1 - this.kick - t));
    L.update(dt);
    R.update(dt);
    if (this.torch) this.torch.userData.glass.visible = this.torch.userData.rim.visible = lamp;
    this.mouth?.updateWorldMatrix(true, false);
    this.mouth?.getWorldPosition(this.muzzle);
  }
}
