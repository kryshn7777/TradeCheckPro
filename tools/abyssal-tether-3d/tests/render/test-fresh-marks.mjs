#!/usr/bin/env node
/* DECALS.md: the marks the run leaves on the stone (src/freshMarks.js) in the real level: on a face, never floating, a fixed number of them.
 *   node tools/abyssal-tether-3d/tests/render/test-fresh-marks.mjs */
import assert from 'node:assert/strict';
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
globalThis.self = globalThis;
const THREE = await import('three');
import { srcUrl } from '../../verify/root.mjs';
const { Level3D } = await import(srcUrl('sim/level3d.js'));
const { LEVEL_DATA_3D } = await import(srcUrl('data/level-data-3d.js'));
const { EventBus } = await import(srcUrl('sim/config3d.js'));
const { FreshMarks, MAX, MARK } = await import(srcUrl('freshMarks.js'));

const level = new Level3D(LEVEL_DATA_3D, 'normal');
const bus = new EventBus();
const game = { bus, level, renderer: { scene: new THREE.Scene(), materials: { get: () => new THREE.MeshBasicMaterial() } } };
const fm = new FreshMarks(game);
assert.equal(fm.mesh, null, 'nothing is made before something happens');
const cp = level.sections[0].checkpoint;
bus.emit('grenade:blast', { x: cp.x, y: cp.y + 0.3, z: cp.z });
assert.equal(fm.count, 2, 'a crater and the cracks round it');
const P = fm.mesh.geometry.attributes.position.array;
const on = (i) => {
  // the middle of quad i lies on stone, 1-3 cm in front of it
  const c = [0, 0, 0];
  for (const k of [0, 2]) for (let a = 0; a < 3; a++) c[a] += P[(i * 6 + k) * 3 + a] / 2;
  const N = fm.mesh.geometry.attributes.normal.array;
  const n = [0, 1, 2].map((a) => N[i * 18 + a]);
  const h = level.raycast(c[0] + n[0] * 0.3, c[1] + n[1] * 0.3, c[2] + n[2] * 0.3, -n[0], -n[1], -n[2], 1, {});
  return h ? h.t - 0.3 : 9;
};
assert.ok(on(0) > 0.005 && on(0) < 0.04, `the crater lies on the stone (${on(0)})`);
bus.emit('grenade:blast', { x: cp.x, y: cp.y + 400, z: cp.z });
assert.equal(fm.count, 2, 'a blast in the open air leaves nothing');
for (let i = 0; i < 3 * MAX; i++) fm.stamp('claws', cp.x + (i % 7) * 0.2, cp.y, cp.z, 0, 1, 0, 1, 0);
assert.equal(fm.count, MAX, 'never more than the fixed number');
assert.equal(fm.mesh.geometry.drawRange.count, MAX * 6);
assert.equal(game.renderer.scene.children.length, 1, 'one mesh, one draw call');
bus.emit('game:start', {});
assert.equal(fm.mesh.visible, false, 'a new run is clean');
for (const k of Object.values(MARK)) assert.ok(k >= 0 && k < 16);
console.log('fresh marks: ok');
