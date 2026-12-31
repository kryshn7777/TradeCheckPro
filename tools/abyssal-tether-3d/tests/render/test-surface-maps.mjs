// Node tests of the surface work of Chapter I: procedural noise (surfaceNoise.js), the relief / roughness layers (reliefMaps.js) and the
// mirror in wet floors (planarReflection.js). Pure maths and shader text; no GPU.
import { register } from 'node:module';
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'three') return { url: '${new URL('../../../../public/abyssal-tether-3d/vendor/three/three.module.min.js', import.meta.url).href}', shortCircuit: true };
  return next(s, c);
}`),
);
const THREE = await import('three');
const SRC = '../../../../public/abyssal-tether-3d/src/render/';
const N = await import(SRC + 'surfaceNoise.js');
const R = await import(SRC + 'reliefMaps.js');
const P = await import(SRC + 'planarReflection.js');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---- 1. the noise fields: deterministic, in range, tileable, not flat -------------------------------------------------
{
  const a = N.fbmField(64, 7, 4);
  const b = N.fbmField(64, 7, 4);
  ok(a.length === 4096 && a.every((v, i) => v === b[i]), 'fbmField: the same seed gives the same picture');
  ok(N.fbmField(64, 8, 4).some((v, i) => Math.abs(v - a[i]) > 0.05), 'and another seed another one');
  let lo = 9;
  let hi = -9;
  let seam = 0;
  let step = 0;
  for (const v of a) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  for (let y = 0; y < 64; y++) {
    seam += Math.abs(a[y * 64] - a[y * 64 + 63]);
    step += Math.abs(a[y * 64 + 31] - a[y * 64 + 30]);
  }
  ok(Number.isFinite(lo) && hi - lo > 0.3, `it has contrast (${lo.toFixed(2)}..${hi.toFixed(2)})`);
  ok(seam < step * 2.5 + 0.5, 'it tiles: the step over the edge is like any other');
  const pack = N.buildNoisePack(64);
  ok(pack.length === 64 * 64 * 4, 'the noise pack is one RGBA tile');
  let sg = 0;
  for (let i = 0; i < pack.length; i += 4) sg += pack[i + 1];
  ok(Math.abs(sg / 4096 - 127.5) < 14, 'its slope channel is centred: no surface leans');
}

// ---- 2. Chapter I only, every tier, and off at zero -------------------------------------------------------------------
{
  for (const t of ['low', 'quest', 'high']) {
    N.driveNoise(t, 1, 3, 1, false);
    ok(N.NOISE.uNzK.value.x > 0, `noise on in Chapter I (${t})`);
  }
  N.driveNoise('quest', 2, 3, 1, false);
  const k = N.NOISE.uNzK.value;
  ok(k.x === 0 && k.w === 0, 'and off in Chapter II');
  N.driveNoise('quest', 1, 3, 0, false);
  ok(k.x === 0, '?noise=0 turns it off');
}

// ---- 3. the relief layers ---------------------------------------------------------------------------------------------
{
  ok(R.REL_NAMES.length === R.REL_TABLE.length, 'every layer has its row in the table');
  for (const [name, id] of Object.entries(R.REL)) {
    const t = R.REL_TABLE[id];
    ok(t.tile > 0.03 && t.tile < 1 && t.rough > 0.05 && t.rough <= 1 && t.metal >= 0 && t.metal <= 1, `${name}: size, roughness and metal are physical`);
    const S = 32;
    const px = R.buildReliefLayer(id, S);
    const px2 = R.buildReliefLayer(id, S);
    let gx = 0;
    let gy = 0;
    let v = 0;
    for (let i = 0; i < S * S * 4; i += 4) {
      gx += px[i] - 127.5;
      gy += px[i + 1] - 127.5;
      v += Math.abs(px[i] - 127.5) + Math.abs(px[i + 1] - 127.5);
    }
    ok(px.length >= S * S * 4 && px.every((q, i) => q === px2[i]), `${name}: painted the same every time`);
    ok(Math.abs(gx) / (S * S) < 10 && Math.abs(gy) / (S * S) < 10 && v / (S * S) > 1, `${name}: it has a relief, and it does not lean`);
  }
  while (!R.reliefReady()) R.paintNextRelief();
  R.driveRelief('quest', 1, 1);
  ok(R.RELIEF.uRelK.value.x > 0, 'relief on in Chapter I');
  R.driveRelief('quest', 2, 1);
  ok(R.RELIEF.uRelK.value.x === 0, 'off in Chapter II');
  const mat = new THREE.MeshStandardMaterial();
  ok(R.attachRelief(mat, { layer: R.REL.LEATHER, metalLayer: R.REL.BRASS }) === true, 'attachRelief takes a standard material');
  ok(R.attachRelief(mat, { layer: R.REL.IRON }) === false, 'and only once');
  ok(R.attachRelief(new THREE.MeshBasicMaterial(), {}) === false, 'and nothing else');
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mat.onBeforeCompile(sh, null);
  ok(/uRelief/.test(sh.fragmentShader) && sh.uniforms.uRelief && sh.uniforms.uRelK && sh.uniforms.uRelL && sh.uniforms.uRelL2, 'its shader has the maps and their uniforms');
  const other = new THREE.MeshStandardMaterial();
  R.attachRelief(other, { layer: R.REL.LEATHER });
  ok(mat.customProgramCacheKey() !== other.customProgramCacheKey(), 'one-layer and two-layer materials do not share a program');
}

// ---- 4. the mirror: geometry ------------------------------------------------------------------------------------------
{
  const src = new THREE.PerspectiveCamera(70, 1.5, 0.1, 200);
  src.position.set(3, 5, -2);
  src.lookAt(1, 2, 6);
  src.updateMatrixWorld(true);
  const out = new THREE.PerspectiveCamera(80, 1, 0.1, 200);
  P.mirrorCamera(out, src, 2);
  ok(near(out.position.x, 3) && near(out.position.y, -1) && near(out.position.z, -2), 'the eye is mirrored in the floor (y = 2)');
  ok(near(out.matrixWorld.determinant(), 1, 1e-5), 'by a proper rotation: no winding flips');
  out.updateProjectionMatrix();
  out.matrixWorldInverse.copy(out.matrixWorld).invert();
  const q = (x, y, z) => new THREE.Vector4(x, y, z, 1).applyMatrix4(out.matrixWorldInverse).applyMatrix4(out.projectionMatrix);
  const before = q(1, 4, 5);
  P.obliqueNear(out, 2);
  const above = q(1, 4, 5);
  const below = q(1, 1.2, 5);
  ok(above.z > -above.w && below.z < -below.w, 'the near plane is the floor: what is above it draws, what is under it does not');
  ok(near(before.x / before.w, above.x / above.w, 1e-6) && near(before.y / before.w, above.y / above.w, 1e-6), 'and only depth bends');
}

// ---- 5. the mirror: cost and the glow sprites -------------------------------------------------------------------------
{
  ok(P.PLANAR_TIERS.low === null, 'no mirror on the low tier');
  ok(P.PLANAR_TIERS.quest.lite === true && P.PLANAR_TIERS.quest.size <= 512 && P.PLANAR_TIERS.quest.every >= 2, 'Quest: a small picture, every 2nd frame, without the trifles');
  ok(!P.PLANAR_TIERS.high.lite, 'the desktop mirror leaves nothing out');
  for (const n of ['weapons', 'pickupProps', 'remains-blood', 'decorpack_stone_0', 'chainLinks_lod2']) ok(P.SKIP_LITE.test(n), `${n} is left out on Quest`);
  for (const n of ['heroes', 'lightGlows', 'solids_masonry', 'Mason_LOD1_2', 'fxGodRays']) ok(!P.SKIP_LITE.test(n), `${n} stays in`);
  const k = P.pointScale(540, Math.tan(0.61), 384, Math.tan(0.95));
  ok(near(k, (384 / 540) * (Math.tan(0.61) / Math.tan(0.95)), 1e-9) && k < 0.5, 'a glow is as wide in the mirror as on screen (it was a flat disc three times too wide)');
  ok(P.pointScale(0, 1, 384, 1) === 1 && P.pointScale(100, 2, 4000, 1) === 1, 'never blown up, never NaN');
}

// ---- 6. the mirror: the render pass leaves everything as it found it ---------------------------------------------------
{
  const scene = new THREE.Scene();
  const glow = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 2 }));
  glow.name = 'lightGlows';
  const pick = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  pick.name = 'pickupProps';
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  wall.name = 'solids_masonry';
  scene.add(glow, pick, wall);
  const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 100);
  cam.position.y = 1.7;
  cam.updateMatrixWorld(true);
  const seen = [];
  const renderer = {
    info: { render: { calls: 0, triangles: 0 } },
    xr: { isPresenting: false, enabled: true },
    autoClear: false,
    domElement: { height: 540 },
    outputColorSpace: THREE.SRGBColorSpace,
    toneMappingExposure: 1,
    getRenderTarget: () => null,
    setRenderTarget() {},
    render: () => seen.push({ size: glow.material.size, pick: pick.visible, wall: wall.visible, mason: mason.log.at(-1) }),
  };
  const mason = { log: [], mirrorLod: (on) => mason.log.push(on) };
  const r3d = { renderer, scene, camera: cam, rig: null, lighting: { tier: 'quest' }, governor: null, level: { raycast: () => ({ y: 0 }) }, _game: { chapter: 1, creatureView: mason }, heroes: null };
  const m = new P.PlanarReflection(r3d, 1);
  const u = () => ({ value: new THREE.Vector4(1, 1, 1, 1) });
  const look = { uParallaxK: u(), uParallaxS: u(), uDetailK: u(), uBevelK: u(), uEnvK: u(), uFilmK: u() };
  const ls = { uLSK: u(), uLPK: u() };
  const frame = (busy) => {
    m.update(0.2, r3d._game, cam.position, 0.6);
    return m.render(look, ls, busy);
  };
  let drew = 0;
  for (let i = 0; i < 12; i++) drew += frame(false) ? 1 : 0;
  ok(drew >= 5 && drew <= 7, `every second frame (${drew} of 12)`);
  ok(seen.length > 0 && seen.every((s) => !s.pick && s.wall && s.mason === true && s.size < 1), 'in the pass: trifles hidden, the far Mason, glows at their true size');
  ok(pick.visible && glow.material.size === 2 && mason.log.at(-1) === false && look.uEnvK.value.x === 1 && renderer.xr.enabled === true && renderer.autoClear === false, 'after it: everything back');
  let gap = 0;
  let most = 0;
  for (let i = 0; i < 24; i++) {
    gap = frame(true) ? 0 : gap + 1;
    most = Math.max(most, gap);
  }
  ok(most === 3, `when the shadow map is redrawn too it waits, but never more than three frames (${most})`);
  r3d._game.chapter = 2;
  for (let i = 0; i < 6; i++) m.update(0.2, r3d._game, cam.position, 0.6);
  ok(m.want === null, 'no mirror in Chapter II');
}

console.log(fail ? `FAILED: ${pass} passed, ${fail} failed` : `ok: ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
