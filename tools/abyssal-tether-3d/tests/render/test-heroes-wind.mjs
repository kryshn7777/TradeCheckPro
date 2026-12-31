// Node tests of the sculpted statues and windows (heroPlan.js, heroView.js, heroes.glb), the one-draw packs (windowPack.js) and the wind
// you can see (windGusts.js), in the game's own modules with the vendored three.js.
import fs from 'node:fs';
import { register } from 'node:module';
const PUB = new URL('../../../../public/abyssal-tether-3d/', import.meta.url);
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'three') return { url: '${new URL('vendor/three/three.module.min.js', PUB).href}', shortCircuit: true };
  if (s.startsWith('three/addons/')) return { url: '${new URL('vendor/three/addons/', PUB).href}' + s.slice(13), shortCircuit: true };
  return next(s, c);
}`),
);
globalThis.self = globalThis;
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
await MeshoptDecoder.ready;
const SRC = new URL('src/render/', PUB).href;
const H = await import(SRC + 'heroPlan.js');
const V = await import(SRC + 'heroView.js');
const W = await import(SRC + 'windowPack.js');
const G = await import(SRC + 'windGusts.js');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};

// ---- 1. a window fits its bay -----------------------------------------------------------------------------------------
{
  const w = H.HERO_WINDOW;
  const same = H.fitWindow(w.width, w.below + w.spring + w.rise);
  ok(Math.abs(same.s - 1) < 1e-6 && Math.abs(same.k - 1) < 1e-6, 'a bay of its own size: unscaled, unstretched');
  for (const [bw, bh] of [[2, 5], [3, 7], [4, 14], [2.4, 3.6], [5, 12]]) {
    const f = H.fitWindow(bw, bh);
    if (!f) continue;
    const high = f.s * (w.below + w.rise + f.k * w.spring);
    ok(f.s * w.width <= bw + 1e-6 && high <= bh + 1e-6 && f.k >= 0.4 && f.k <= 1.76, `${bw} x ${bh} m: inside the bay, jambs stretched by ${f.k.toFixed(2)}`);
  }
  ok(H.fitWindow(6, 2) === null, 'a bay it would be torn by gets none');
  ok(H.heroGlow(0) === 0 && H.heroGlow(1) === 31 && H.heroGlow(-1) === 63 && H.heroGlow(0.001) === 1, 'the glow packs into 0..31, + 32 when warm');
  ok(H.heroesOn({ data: {} }) && !H.heroesOn({ data: { chapter: 2 } }), 'Chapter I only');
}

// ---- 2. the levels of detail ------------------------------------------------------------------------------------------
{
  const cost = [9000, 3000, 700];
  const items = Array.from({ length: 24 }, (_, i) => ({ x: 0, y: 0, z: 4 + i * 5, r: 1.5, h: 3, lod: -1 }));
  const order = [];
  for (const [tier, T] of Object.entries(V.HERO_TIERS)) {
    for (const it of items) it.lod = -1;
    const sum = V.chooseLods(items, { x: 0, y: 0, z: 0 }, 0, 0, T, (it, l) => cost[l], order);
    const real = items.reduce((a, it) => a + (it.next >= 0 ? cost[it.next] : 0), 0);
    ok(sum === real && sum <= Math.max(T.tris, order.length * 700), `${tier}: ${sum} triangles, within its budget`);
    let up = true;
    for (let i = 1; i < items.length; i++) if (items[i].next >= 0 && items[i - 1].next >= 0 && items[i].next < items[i - 1].next) up = false;
    ok(up, `${tier}: never a finer one behind a coarser one`);
  }
  const T = V.HERO_TIERS.high;
  V.chooseLods(items, { x: 0, y: 0, z: 0 }, 0, -1, T, (it, l) => cost[l], order);
  ok(items.at(-1).next === -1, 'what is behind the head is not drawn');
  const one = [{ x: 0, y: 0, z: 3 * T.near * 1.05 + 0.9, r: 1.5, h: 3, lod: 0 }];
  V.chooseLods(one, { x: 0, y: 0, z: 0 }, 0, 0, T, (it, l) => cost[l], order);
  const kept = one[0].next;
  one[0].lod = 1;
  V.chooseLods(one, { x: 0, y: 0, z: 0 }, 0, 0, T, (it, l) => cost[l], order);
  ok(kept === 0 && one[0].next === 1, 'a level is kept a little past its switch: no flicker');
}

// ---- 3. heroes.glb and the view ---------------------------------------------------------------------------------------
{
  const buf = fs.readFileSync(new URL('assets/models/heroes.glb', PUB));
  ok(buf.length < 1.2e6, `heroes.glb is small (${(buf.length / 1e6).toFixed(2)} MB)`);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const scene = new THREE.Scene();
  const v = new V.HeroView(scene);
  v.setModels(gltf.scene, new THREE.Texture(), new THREE.Texture());
  for (const kind of H.HERO_KINDS) {
    const t = v.lods[kind].map((l) => l.tris);
    ok(t.length === 3 && t[0] > t[1] * 1.8 && t[1] > t[2] * 1.8 && t[2] >= 60, `${kind}: three levels (${t.join(' / ')} triangles)`);
  }
  const w = v.lods.window[0].box;
  ok(Math.abs(w.max.x - w.min.x - H.HERO_WINDOW.width) < 0.12 && Math.abs(w.max.y - H.HERO_WINDOW.spring - H.HERO_WINDOW.rise) < 0.12, 'the window model is as large as heroPlan.js says');
  const M = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z).toArray();
  const list = [];
  for (let i = 0; i < 12; i++) list.push({ kind: H.HERO_KINDS[i % 3], m: M(0, 0, -4 - i * 6), tint: [1, 1, 1], k: 1.2, glow: i % 2 ? 0.6 : -0.4 });
  const cam = new THREE.PerspectiveCamera(70, 1, 0.1, 200);
  cam.updateMatrixWorld(true);
  v.update(list, cam, 'quest', 90);
  ok(v.mesh.visible && v.stats.items === 12 && v.stats.shown > 6 && v.stats.tris <= V.HERO_TIERS.quest.tris + 12 * 700, `quest: ${v.stats.shown} of 12 drawn, ${v.stats.tris} triangles, one draw`);
  const geo = () => v.items.map((it, i) => (it.lod >= 0 ? v.mesh.getGeometryIdAt(i) : -1));
  const was = geo();
  v.mirrorLod(true, true);
  ok(v.items.every((it, i) => it.lod < 0 || v.mesh.getGeometryIdAt(i) === v.lods[it.kind][2].id), 'in the Quest mirror every one is its far model');
  v.mirrorLod(false, true);
  ok(geo().join() === was.join(), 'and the eye gets its own back');
  v.mirrorLod(true, false);
  ok(geo().join() === was.join(), 'the desktop mirror shows what the eye sees');
  list.push({ kind: 'saint', m: M(2, 0, -5), tint: [1, 1, 1] });
  v.update(list, cam, 'quest', 90);
  ok(v.stats.items === 13, 'the list may grow while the level is dressed');
  v.update([], cam, 'quest', 90);
  ok(!v.mesh.visible, 'no list, nothing drawn');
  v.dispose();
  ok(scene.children.length === 0, 'and it leaves the scene clean');
}

// ---- 4. many models, one draw -----------------------------------------------------------------------------------------
{
  const pack = new W.WindowPack(new THREE.MeshBasicMaterial(), 'pack');
  const box = new THREE.BoxGeometry(1, 1, 1);
  const ball = new THREE.SphereGeometry(0.5, 8, 6);
  for (let i = 0; i < 10; i++) pack.add(i % 2 ? box : ball, new THREE.Matrix4().makeTranslation(i * 10, 0, 0), i * 10, 0, 0);
  const mesh = pack.build();
  ok(mesh.isMesh && pack.stats.items === 10 && !mesh.visible, 'ten things in one mesh, nothing drawn yet');
  ok(pack.focus(0, 0, 0, 25) === 3 && mesh.visible, 'only those in range');
  const want = ball.index.count * 2 + box.index.count;
  ok(mesh.geometry.drawRange.count === want, 'and exactly their triangles');
  let out = false;
  const p = mesh.geometry.attributes.position;
  for (let i = 0; i < want; i++) if (p.getX(mesh.geometry.index.getX(i)) > 21) out = true;
  ok(!out, 'the index window holds the near ones');
  const v0 = mesh.geometry.index.version;
  pack.focus(0.5, 0, 0, 25);
  ok(mesh.geometry.index.version === v0, 'standing still uploads nothing');
  ok(pack.focus(45, 0, 0, 1000, 4) === 4, 'a cap keeps the nearest');
  ok(pack.focus(0, 500, 0, 25) === 0 && !mesh.visible, 'out of range: no draw at all');
}

// ---- 5. the wind you can see ------------------------------------------------------------------------------------------
{
  const scene = new THREE.Scene();
  const w = new G.WindGusts(scene, {}, null);
  const head = new THREE.Vector3(0, 1.7, 0);
  const U = w.uniforms;
  for (let i = 0; i < 60; i++) w.update(1 / 72, head, 1, false, null);
  const calm = U.uWVel.value.clone();
  ok(w.points.visible && w.stats.drawn === Math.floor(G.GRAINS * G.FRACTION[1]) && scene.children.length === 1, `quest: ${w.stats.drawn} grains, one draw`);
  ok(calm.length() > 0.3 && calm.length() <= 16.001, `there is always a draught (${calm.length().toFixed(1)} m/s)`);
  ok(U.uWOff.value.every((o) => Math.abs(o.x) <= 2 * G.HALF && Math.abs(o.y) <= 2 * G.HALF && Math.abs(o.z) <= 2 * G.HALF), 'its travel stays wrapped to the cube');
  for (let i = 0; i < 90; i++) w.update(1 / 72, head, 1, false, { k: 1, rise: 0, dx: 0, dz: 1 });
  const V1 = U.uWVel.value;
  ok(w.stats.push === 1 && V1.z > 5 && Math.abs(V1.x) < Math.abs(V1.z) * 0.5, 'a squall: full push, and the grains fly its way');
  for (let i = 0; i < 90; i++) {
    head.y -= 14 / 72;
    w.update(1 / 72, head, 1, false, null);
  }
  ok(U.uWVel.value.y > 6 && w.stats.dense > 0.5, 'falling: it streams up past you, and thickens');
  ok(U.uWVel.value.length() <= 16.001, 'never faster than the comfort limit');
  head.set(300, 0, 0);
  w.update(1 / 72, head, 1, false, null);
  ok(U.uWVel.value.length() < 16.001 && w._vel.length() < 1e-6, 'a jump cut is not a speed');
  w.update(1 / 72, head, 1, true, null);
  ok(!w.points.visible && w.stats.drawn === 0, 'reduced effects: none');
  w.update(1 / 72, head, 2, false, null);
  ok(w.stats.drawn === G.GRAINS, 'desktop: all of them');
  w.dispose();
  ok(scene.children.length === 0, 'and it leaves the scene clean');
}

console.log(fail ? `FAILED: ${pass} passed, ${fail} failed` : `ok: ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
