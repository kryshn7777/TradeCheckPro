#!/usr/bin/env node
/* THE LANTERN — the light of the haze itself (render/airLight.js, render/airFormat.js, bake/bake_air.mjs): the volumes match the levels, light stays in the
 * rooms it is in, the nine colours describe it, the shader and its JS twin agree, and nothing changes while no volume is loaded.
 *   node tools/abyssal-tether-3d/tests/render/test-air-light.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { bakeAir, levelOf, loadAir, packAir, AIR } from '../../bake/bake_air.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../../public/abyssal-tether-3d');
const VENDOR = path.join(ROOT, 'vendor/three/three.module.min.js');
registerHooks({ resolve: (s, c, n) => (s === 'three' && fs.existsSync(VENDOR) ? { url: 'file://' + VENDOR, shortCircuit: true } : n(s, c)) });
const { AirLight, AIR_DIRS, AIR_GLSL, AIR_SH, AIR_TUNE, airAt, airTone, foldAir, installAirUniforms, lookThrough } = await import(path.join(ROOT, 'src/render/airLight.js'));
const { readAirHead, sampleAir } = await import(path.join(ROOT, 'src/render/airFormat.js'));
const { levelGiHash } = await import(path.join(ROOT, 'src/render/giFormat.js'));

let n = 0;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const vols = {};
for (const ch of [1, 2]) {
  const file = path.join(ROOT, `assets/lighting/air_ch${ch}.bin`);
  const level = levelOf(ch);
  const v = (vols[ch] = loadAir(file));
  v.level = level;
  ok(v.head.hash === levelGiHash(level), `chapter ${ch}: the volume belongs to this level (else re-run bake/bake_air.mjs)`);
  ok(fs.statSync(file).size < 400_000, `chapter ${ch}: under 400 kB`);
  ok(v.head.ref.length === level.sections.length && v.head.ref.every((r) => r > 0), `chapter ${ch}: a usual brightness per section`);
  ok(v.data.length === v.head.rawLength, 'complete');
}

{
  // the bake is deterministic and is what is on disk
  const { head, raw } = bakeAir(vols[2].level);
  ok(Buffer.compare(packAir(head, raw), fs.readFileSync(path.join(ROOT, 'assets/lighting/air_ch2.bin'))) === 0, 'the file on disk is this bake');
  ok(readAirHead(new Uint8Array(20)) === null && readAirHead(null) === null, 'rubbish is refused');
}

{
  // light lives near its sources and is gone in the depth
  const s = [0, 0, 0, 0];
  for (const ch of [1, 2]) {
    const v = vols[ch];
    let near = 0;
    let far = 0;
    let c = 0;
    for (const l of v.level.lights) {
      const q = lum(sampleAir(v, l.x, l.y, l.z || 0, s));
      if (!s[3]) continue;
      const i = v.level.sectionIndexAt(l.y);
      near += q / v.head.ref[i];
      c++;
    }
    near /= c;
    let m = 0;
    for (let i = 0; i < 60000; i++) {
      const p = [0, 1, 2].map((a) => v.head.min[a] + v.head.size[a] * ((i * [0.754877, 0.569840, 0.362437][a]) % 1));
      const d = Math.min(...v.level.lights.map((l) => Math.hypot(l.x - p[0], l.y - p[1], (l.z || 0) - p[2]) / (l.range || 12)));
      if (d < 2.4) continue;
      const q = lum(sampleAir(v, ...p, s));
      if (s[3] < 0.5) continue;
      far += q / v.head.ref[v.level.sectionIndexAt(p[1])];
      m++;
    }
    far /= Math.max(1, m);
    ok(near > 1.5, `chapter ${ch}: the air at a lamp is brighter than usual (${near.toFixed(2)}x)`);
    // (Chapter II is never quite dark: the sleepers' lamps line its walls)
    ok(m > 20 && far < (ch === 2 ? 0.95 : 0.75) && near > far * (ch === 2 ? 1.8 : 3), `chapter ${ch}: far from every lamp it is dark (${far.toFixed(2)}x, ${m} points)`);
  }
  // warm by a flame, cold in a light shaft
  const shaft = vols[1].level.decor.find((d) => d.type === 'shaft-light' && d.y > -40);
  const cold = [...sampleAir(vols[1], shaft.x, shaft.y, shaft.z, s)];
  ok(cold[2] > cold[0], 'a light shaft is cold');
  const lamp = vols[2].level.lights[3];
  const warm = [...sampleAir(vols[2], lamp.x, lamp.y + 1.5, lamp.z, s)];
  ok(warm[0] > warm[2] * 2, 'a lamp is warm');
}

{
  // nine colours are enough: a bright warm side, a dark cold side
  const rgb = new Float32Array(AIR_DIRS.length);
  for (let i = 0; i < AIR_DIRS.length / 3; i++) {
    const k = Math.max(0, AIR_DIRS[i * 3]);
    rgb.set([0.3 + 2 * k, 0.3 + k, 0.3 + 0.3 * k], i * 3);
  }
  const sh = foldAir(rgb, new Float32Array(27));
  const a = airAt(sh, 1, 0, 0, []);
  const b = airAt(sh, -1, 0, 0, []);
  ok(a[0] > 1.5 && a[0] > a[2] * 2, `toward the light: bright and warm (${a.map((v) => v.toFixed(2))})`);
  ok(b[0] < 0.6 && b.every((v) => v >= 0.08), `away from it: dark, never negative (${b.map((v) => v.toFixed(2))})`);
  const flat = foldAir(new Float32Array(AIR_DIRS.length).fill(1), new Float32Array(27));
  for (const d of [[1, 0, 0], [0, -1, 0], [0.577, 0.577, 0.577]]) ok(Math.abs(airAt(flat, ...d, [])[1] - 1) < 0.03, 'an even haze stays 1.0 in every direction');
}

{
  // the tone: the place moves the haze a little, the directions a lot; never a bright even sheet
  const N = AIR_DIRS.length / 3;
  const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
  const even = airTone(new Float32Array(N * 3).fill(9), 0.1, new Float32Array(N * 3));
  ok(mean(even) <= AIR_TUNE.placeHi + 1e-4 && AIR_TUNE.placeHi <= 1.3, 'standing in a lamp does not turn the haze into a sheet of light');
  const pit = airTone(new Float32Array(N * 3), 0.1, new Float32Array(N * 3));
  ok(Math.abs(mean(pit) - AIR_TUNE.placeLo) < 1e-3, 'no light at all: dark haze, not none');
}

{
  // looking through the real level: sections differ by direction, stone stops the eye
  const L = new AirLight();
  let spread = 0;
  let count = 0;
  const o = [0, 0, 0];
  for (const cp of vols[1].level.sections) {
    const p = { x: (cp.shaft.minX + cp.shaft.maxX) / 2, y: (cp.yTop + cp.yBottom) / 2, z: 0 };
    L.vol = vols[1];
    L.chapter = 1;
    L._fresh = true;
    const i = vols[1].level.sectionIndexAt(p.y);
    L.update(0.1, p, { ia: i, ib: i, w: 0 }, 60, 1, 0);
    const v = [];
    for (let k = 0; k < AIR_DIRS.length / 3; k++) v.push(lum(airAt(AIR_SH, AIR_DIRS[k * 3], AIR_DIRS[k * 3 + 1], AIR_DIRS[k * 3 + 2], o)));
    spread += Math.max(...v) / Math.min(...v);
    count++;
    ok(v.every((q) => q > 0.05 && q < 3.5), `section ${i + 1}: inside its limits`);
  }
  ok(spread / count > 1.8, `the haze has a bright and a dark side (${(spread / count).toFixed(1)}x on average)`);
  // the goggles / the opening film: one even haze
  L._fresh = true;
  L.update(0.1, { x: 0, y: 0, z: 0 }, { ia: 0, ib: 0, w: 0 }, 60, 1, 1);
  ok(Math.abs(AIR_SH[0] - 1) < 0.02 && Math.abs(AIR_SH[3]) < 0.02, 'flat = 1: the old even haze');
  // Chapter II: the lamps go out from the top, the haze with them
  L.chapter = 2;
  L.vol = vols[2];
  L.snuffY = -100;
  ok(L.lampsLeftAt(-50) < 0.15 && L.lampsLeftAt(-150) > 0.95, 'the Evening takes the light out of the haze above it');
  const lit = lookThrough(vols[2], 0, -60, 0, 1, 0, 0, 20, null, [])[0];
  const out = lookThrough(vols[2], 0, -60, 0, 1, 0, 0, 20, L._dim, [])[0];
  ok(out < lit * 0.2, 'and out of what the eye sees');
  // no volume: off, and a hemisphere light is left alone
  L.vol = null;
  L.update(0.1, { x: 0, y: 0, z: 0 }, { ia: 0, ib: 0, w: 0 }, 60, 1, 0);
  ok(AIR_SH.every((v) => v === 0), 'nothing loaded: all zeros, the shader keeps the old haze');
  const hemi = { color: { r: 1, g: 1, b: 1, setRGB() { throw new Error('touched'); } } };
  L.tint(hemi);
  ok(true, 'and the ambient light is not touched');
}

{
  // the shader: one shared array everywhere, and the same formula as the JS twin
  const THREE = await import(VENDOR);
  installAirUniforms(THREE);
  installAirUniforms(THREE);
  ok(THREE.UniformsLib.fog.atAirSH.value === AIR_SH, 'materials built from the fog uniforms share the array');
  ok(THREE.ShaderLib.standard.uniforms.atAirSH.value === AIR_SH && THREE.ShaderLib.basic.uniforms.atAirSH.value === AIR_SH, 'built-in materials too');
  ok(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).atAirSH.value === AIR_SH, 'and a clone keeps the SAME array (one write reaches all of them)');
  for (const t of ['atAirSH[ 1 ] * d.y', 'atAirSH[ 2 ] * d.z', 'atAirSH[ 3 ] * d.x', '( d.x * d.y )', '( d.y * d.z )', '( 3.0 * d.z * d.z - 1.0 )', '( d.x * d.z )', '( d.x * d.x - d.y * d.y )']) ok(AIR_GLSL.includes(t), 'shader term ' + t);
}
void AIR;
console.log(`test-air-light: ${n} checks passed`);
