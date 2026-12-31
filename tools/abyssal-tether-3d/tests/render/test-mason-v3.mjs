// Node test of the re-sculpted Mason (rig design 'v3', build_mason_sculpt.py): the parts that used to float in front of the face (tusks, teeth,
// eyes, sting) are bones and skin of the one rig, the view drives them (mason/masonAppendages.js) without piling up on held poses, popping or
// passing through each other, and the physically based shaders patch every anchor they name.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';
import { readGLB } from './glbRead.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '../../../../public/abyssal-tether-3d');
const imp = (p) => import(pathToFileURL(path.join(APP, p)).href);
const VENDOR = pathToFileURL(path.join(APP, 'vendor/three/')).href;
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'three') return { url: '${VENDOR}/three.module.min.js', shortCircuit: true };
  if (s.startsWith('three/addons/')) return { url: '${VENDOR}/addons/' + s.slice(13), shortCircuit: true };
  return next(s, c);
}`),
);
globalThis.self = globalThis; // GLTFLoader reads a few browser globals
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
await MeshoptDecoder.ready;
const { MasonRigView } = await imp('src/render/masonRigView.js');
const { APPENDAGES, spring } = await imp('src/render/mason/masonAppendages.js');

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log('  ok', name);
};
const D = 180 / Math.PI;
const g = await readGLB(path.join(APP, 'assets/models/mason_rig.glb'));
const loader = new GLTFLoader();
loader.pluginCallbacks.unshift(() => ({ name: 'noTex', loadTexture: () => Promise.resolve(new THREE.Texture()) }));
loader.setMeshoptDecoder(MeshoptDecoder);
const gltf = await new Promise((res, rej) => loader.parse(g.buf.buffer.slice(g.buf.byteOffset, g.buf.byteOffset + g.buf.byteLength), '', res, rej));
const meta = g.js.extras.mason;

ok('the rig says what it is: tusks, jaw, sting and nimbus are bones; seven eyes, two of them big', () => {
  assert.equal(meta.design, 'v3');
  assert.deepEqual(meta.tusks.bones, ['tusk_R', 'tusk_L']);
  assert.equal(meta.sting.length, 3);
  assert.equal(meta.jaw.length, 2);
  assert.equal(meta.pits.length, 7);
  assert.equal(meta.pits.filter((p) => p.r > 0.2).length, 2);
});

ok('the skin has baked maps for all of it: albedo, normal, ORM on both atlases', () => {
  const mats = g.js.materials.filter((m) => !/Emissive/.test(m.name));
  assert.ok(mats.length >= 2);
  for (const m of mats) {
    const p = m.pbrMetallicRoughness || {};
    assert.ok(p.baseColorTexture && p.metallicRoughnessTexture && m.normalTexture && m.occlusionTexture, m.name + ' is fully mapped');
  }
});

const view = new MasonRigView(new THREE.Scene(), gltf);
ok('the view takes the v3 path: no separate tusk, tooth, eyeball or stinger meshes', () => {
  assert.ok(view.v3 && view.app);
  assert.equal(view.stinger, null);
  assert.equal(view.mandibles.meshes.length, 0);
  assert.equal(view.maw.group.visible, false);
  assert.equal(view.eyes.mesh.isMesh, undefined);
});

ok('every shader anchor is found (a renamed three.js chunk would silently drop the wet film, the throat light or the eyes)', () => {
  const lib = THREE.ShaderLib.standard;
  for (const mat of view.materials) {
    const sh = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
    mat.onBeforeCompile(sh, null);
    const eye = /Emissive/i.test(mat.name);
    assert.ok(sh.vertexShader.includes('vMasonMask = _mask;'), mat.name + ' mask');
    assert.ok(sh.fragmentShader.includes('uNear.x'), mat.name + ' near dissolve');
    assert.ok(sh.fragmentShader.includes('uFogCap )'), mat.name + ' fog cap');
    if (eye) assert.ok(sh.fragmentShader.includes('eSlit') && sh.vertexShader.includes('vEyeUv ='), 'the iris');
    else {
      assert.ok(sh.fragmentShader.includes('uAmb * mAo'), 'ambient');
      assert.ok(sh.fragmentShader.includes('vMasonMask.r * uWet'), 'wet film');
      assert.ok(sh.fragmentShader.includes('uThroat * mPulse;'), 'throat');
      assert.ok(sh.vertexShader.includes('vRest = position * uRest.w'), 'rest position');
      assert.equal(mat.metalness, 1);
    }
  }
  const r = view.uniforms.uRest.value;
  assert.ok(r.w > 0 && Number.isFinite(r.x + r.y + r.z));
});

// a still body, straight, 9 m ahead of the camera: 20 frames (pos, fwd, up, right)
function frames(yaw = 0) {
  const F = new Float32Array(240);
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  for (let i = 0; i < 20; i++) F.set([s * i * 1.5, 0, c * i * 1.5, -s, 0, -c, 0, 1, 0, c, 0, -s], i * 12);
  return F;
}
const base = () => ({ gape: 0, tusk: [0, 0], aim: null, target: null, snap: {}, snake: null, t: 0, jitter: 0, reduced: false });
const ang = (q) => 2 * Math.acos(Math.min(1, Math.abs(q.w))) * D;
const run = (o, secs, F = frames()) => {
  for (let i = 0; i < secs * 72; i++) {
    o.t += 1 / 72;
    view.app.update(1 / 72, F, o);
  }
};

ok('a held pose does not pile up: ten seconds on the same clip frame leaves every bone where it was', () => {
  view.app.reset();
  const o = base();
  run(o, 2);
  const names = ['arm_0_0', 'arm_2_1', 'pit_0', 'pit_3'];
  const before = names.map((k) => view.bones[k].quaternion.clone());
  run(o, 10);
  names.forEach((k, i) => assert.ok(before[i].angleTo(view.bones[k].quaternion) * D < 0.5, k));
});

ok('the jaw follows the gape both ways, snaps shut faster than it opens, and the teeth stop it', () => {
  view.app.reset();
  const o = base();
  o.gape = 1;
  run(o, 1.2);
  const j = view.app.jawS;
  assert.ok(j[0].x > APPENDAGES.jawOpen * 0.9 && j[1].x > j[0].x, 'open, the right half hangs lower ' + j[0].x + ' ' + j[1].x);
  o.gape = 0;
  let low = 9;
  for (let i = 0; i < 20; i++) {
    run(o, 1 / 72);
    low = Math.min(low, j[0].x, j[1].x);
  }
  assert.ok(j[0].x < 6, 'shut within 0.28 s: ' + j[0].x);
  assert.ok(low >= APPENDAGES.jawShut - 1e-6, 'never through the upper teeth: ' + low);
});

ok('the big eyes turn to whoever is looked at, inside what a socket allows', () => {
  view.app.reset();
  const o = base();
  o.target = [0.6, 1.2, -9];
  run(o, 1.5);
  const e = view.app.eyes.find((x) => x.big);
  const a = e.yaw * D;
  o.target = [30, 1.2, -9];
  run(o, 1.5);
  assert.ok(e.yaw * D > a && e.yaw * D <= APPENDAGES.eyeYaw + 1e-6, 'clamped ' + e.yaw * D);
  for (const x of view.app.eyes) assert.ok(Number.isFinite(x.yaw + x.pitch));
});

ok('the head turns, the arms arrive late and settle; the sting arches with the coil and whips down with the lunge', () => {
  view.app.reset();
  const o = base();
  let peak = 0;
  for (let i = 0; i < 36; i++) {
    o.t += 1 / 72;
    view.app.update(1 / 72, frames((i / 36) * 0.9), o);
    peak = Math.max(peak, Math.abs(view.app.arms[0].yaw.x));
  }
  assert.ok(peak > 2, 'arms lag ' + peak);
  run(o, 3, frames(0.9));
  assert.ok(Math.abs(view.app.arms[0].yaw.x) < 0.3, 'and settle');
  const rest = view.app.st[2][1].x;
  o.snake = { coil: 1, stretch: 0 };
  run(o, 1.5, frames(0.9));
  const up = view.app.st[2][1].x;
  assert.ok(up > rest + 8, 'arched ' + rest + ' -> ' + up);
  o.snake = { coil: 0, stretch: 1 };
  run(o, 0.3, frames(0.9));
  assert.ok(view.app.st[2][1].x < up - 10, 'whipped');
});

ok('no frame pops at a bad frame rate (30 fps, then one 0.1 s hitch), reduced effects move less, nothing is ever NaN', () => {
  const measure = (reduced) => {
    view.app.reset();
    const o = base();
    o.reduced = reduced;
    let sum = 0;
    let worst = 0;
    const last = view.bones.arm_0_0.quaternion.clone();
    for (let i = 0; i < 90; i++) {
      const dt = i === 45 ? 0.1 : 1 / 30;
      o.t += dt;
      o.gape = 0.5 + 0.5 * Math.sin(i * 0.2);
      view.app.update(dt, frames(Math.sin(i * 0.12) * 0.8), o);
      const q = view.bones.arm_0_0.quaternion;
      const d = last.angleTo(q) * D;
      worst = Math.max(worst, d);
      sum += Math.abs(view.app.arms[0].yaw.x);
      last.copy(q);
      for (const k in view.bones) assert.ok(Number.isFinite(ang(view.bones[k].quaternion)), k);
    }
    return { sum, worst };
  };
  const full = measure(false);
  const calm = measure(true);
  assert.ok(full.worst < 14, 'largest step ' + full.worst);
  assert.ok(calm.sum < full.sum * 0.75, calm.sum + ' < ' + full.sum);
  const s = { x: 0, v: 0 };
  for (let i = 0; i < 100; i++) spring(s, 1, 40, 0.3, 0.1);
  assert.ok(Math.abs(s.x - 1) < 0.01, 'the spring is stable at 10 fps');
});

view.dispose();
console.log(n + ' tests passed');
