#!/usr/bin/env node
/* AREAS.md: the player's soft shadow (render/bodyShadow.js): the light it falls away from, and the quad it is drawn on.
 *   node tools/abyssal-tether-3d/tests/render/test-body-shadow.mjs */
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
const THREE = await import('three');
import { srcUrl } from '../../verify/root.mjs';
const { BodyShadow, lightOf } = await import(srcUrl('render/bodyShadow.js'));

// ---- the light
const yes = () => true;
const lamp = (x, y, z, intensity = 2, range = 30) => ({ x, y, z, intensity, range });
let l = lightOf({ lights: [] }, 0, 0, 0, yes);
assert.ok(l.y > 0.999 && l.k === 0, 'no lamp: straight down the shaft, no edge');
l = lightOf({ lights: [lamp(6, 6, 0)] }, 0, 0, 0, yes);
assert.ok(l.x > 0.3 && l.y > 0.4 && Math.abs(l.z) < 1e-9 && l.k > 0.3, `one lamp rules (${JSON.stringify(l)})`);
assert.ok(Math.abs(Math.hypot(l.x, l.y, l.z) - 1) < 1e-9, 'a direction');
const flat = lightOf({ lights: [lamp(9, 0.6, 0, 9)] }, 0, 0, 0, yes);
assert.ok(flat.y >= 0.41 && flat.x > 0.8, 'a low lamp: long, never endless');
assert.equal(lightOf({ lights: [lamp(6, 6, 0)] }, 0, 0, 0, () => false).k, 0, 'a lamp behind a wall throws nothing');
assert.equal(lightOf({ lights: [lamp(6, -6, 0)] }, 0, 0, 0, yes).k, 0, 'a lamp below throws nothing on the floor');
const two = lightOf({ lights: [lamp(6, 6, 0), lamp(-6, 6, 0)] }, 0, 0, 0, yes);
assert.ok(Math.abs(two.x) < 1e-9 && two.k < l.k, 'two lamps: between them, softer');

// ---- the quad
const slab = { minX: -3, maxX: 3, minY: -1, maxY: 0, minZ: -3, maxZ: 3 };
let floor = 0;
const level = {
  lights: [],
  raycast(x, y, z, dx, dy, dz, reach, out) {
    if (dy > -0.5 || Math.abs(x) > 3 || Math.abs(z) > 3 || y - floor > reach) return null;
    return Object.assign(out, { t: y - floor, solid: { ...slab, minY: floor - 1, maxY: floor }, x, y: floor, z });
  },
};
const bones = {};
const at = { Pelvis: [0, 0.95, 0], Spine2: [0, 1.25, 0], Neck: [0, 1.5, 0] };
for (const [s, x] of [['L', -0.12], ['R', 0.12]]) Object.assign(at, { [`Thigh_${s}`]: [x, 0.9, 0], [`Shin_${s}`]: [x, 0.5, 0.03], [`Foot_${s}`]: [x, 0.09, 0], [`UpperArm_${s}`]: [x * 1.6, 1.42, 0], [`Forearm_${s}`]: [x * 2.2, 1.15, 0] });
const place = (dy) => {
  for (const [n, p] of Object.entries(at)) bones[n] = { matrixWorld: new THREE.Matrix4().makeTranslation(p[0], p[1] + dy, p[2]) };
};
place(0);
const scene = new THREE.Scene();
const bs = new BodyShadow(scene);
const game = { bodyView: { bones }, level, player: { alive: true }, state: 'playing', input: null };
const r3d = { lighting: { tier: 'quest' } };
for (let i = 0; i < 60; i++) bs.update(1 / 60, game, r3d);
assert.ok(bs.active && bs.uniforms.uK.value > 0.35, 'it lies under a standing player');
const b = bs.uniforms.uBox.value;
assert.ok(b.x < -0.3 && b.z > 0.3 && b.x >= -3 && b.z <= 3 && b.z - b.x < 3, `a small quad around the body (${b.toArray().map((v) => v.toFixed(2))})`);
for (let i = 0; i < 10; i++) assert.ok([...bs.uniforms.uA.value[i].toArray(), ...bs.uniforms.uB.value[i].toArray()].every(Number.isFinite), `capsule ${i}`);
const near = bs.uniforms.uK.value;
place(2.5);
bs.update(1 / 60, game, r3d);
assert.ok(bs.active && bs.uniforms.uK.value < near * 0.9, 'fainter from a jump');
place(8);
bs.update(1 / 60, game, r3d);
assert.ok(!bs.active, 'gone in the air');
place(0);
bs.update(1 / 60, game, { lighting: { tier: 'low' } });
assert.ok(!bs.active, 'the low tier keeps the round blob');
game.player.alive = false;
bs.update(1 / 60, game, r3d);
assert.ok(!bs.active, 'none for the dead');
floor = 0;
bs.dispose();
assert.equal(scene.children.length, 0);
console.log('body shadow: all checks passed');
