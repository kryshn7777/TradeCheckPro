#!/usr/bin/env node
/* MASON_BLOOD.md: what runs from the Mason's mouth (sim/masonOoze.js).   node tools/abyssal-tether-3d/tests/creature/ooze.mjs */
import assert from 'node:assert/strict';
import { srcUrl } from '../../verify/root.mjs';
const { MasonOoze, OOZE } = await import(srcUrl('sim/masonOoze.js'));
const { Level3D } = await import(srcUrl('sim/level3d.js'));
const { LEVEL_DATA_3D } = await import(srcUrl('data/level-data-3d.js'));

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log('ok   ' + name);
};
const level = new Level3D(LEVEL_DATA_3D, 'normal');
const cp = level.sections[3].checkpoint;
const mk = (h, o = {}) => {
  const log = [];
  const O = new MasonOoze({ emit: (t, p) => log.push([t, { ...p }]) });
  const mouth = new Float32Array(OOZE.strands * 3);
  const c = { on: true, mouth, out: [0, 0, 1], open: 0.2, deep: 0.5, mode: '', level, player: { x: cp.x, y: cp.y, z: cp.z, alive: true }, ...o };
  const at = (x, y, z) => {
    for (let i = 0; i < OOZE.strands; i++) mouth.set([x + (i - 5) * 0.2, y, z], i * 3);
  };
  at(cp.x + 1.5, cp.y + h, cp.z + 1);
  return { O, c, log, at };
};
const run = (w, s, each) => {
  for (let i = 0; i < s * 72; i++) {
    if (each) each(i / 72);
    w.O.update(1 / 72, w.c);
  }
};
const whole = (O) => O.pos.every((v) => isFinite(v)) && O.drops.every((d) => isFinite(d.x + d.y + d.z)) && O.stains.every((s) => isFinite(s.x + s.size));

test('it never stops: strands hang and drip, drops land as stains on the stone', () => {
  const w = mk(3);
  run(w, 20);
  assert.ok(w.O.stats.drops > 20 && w.O.stats.drops < 200, `${w.O.stats.drops} drops in 20 s`);
  const on = w.O.stains.filter((s) => s.on);
  assert.ok(w.O.stats.stains > 0 && w.O.pool.stats.poured > 0.005, 'the most of it runs together in a pool');
  assert.ok(on.length > 0 && on.every((s) => Math.abs(Math.hypot(s.nx, s.ny, s.nz) - 1) < 1e-6));
  for (const s of on) assert.ok(level.raycast(s.x + s.nx * 0.2, s.y + s.ny * 0.2, s.z + s.nz * 0.2, -s.nx, -s.ny, -s.nz, 0.3, {}), 'a stain in the air');
  assert.ok(whole(w.O));
});

test('the strands stay as long as they are, whatever the head does', () => {
  const w = mk(3);
  run(w, 8, (t) => w.at(cp.x + Math.sin(t * 9) * 1.2, cp.y + 3 + Math.sin(t * 7), cp.z + Math.cos(t * 8)));
  const N = OOZE.nodes;
  for (let i = 0; i < OOZE.strands; i++) {
    let l = 0;
    for (let k = 0; k < N - 1; k++) {
      const o = (i * N + k) * 3;
      l += Math.hypot(w.O.pos[o + 3] - w.O.pos[o], w.O.pos[o + 4] - w.O.pos[o + 1], w.O.pos[o + 5] - w.O.pos[o + 2]);
    }
    assert.ok(l < w.O.len[i] * 1.35 + 0.25, `strand ${i}: ${l.toFixed(2)} m of ${w.O.len[i].toFixed(2)}`);
  }
  assert.ok(whole(w.O));
});

test('a strike throws it ahead, a wound more; it goes where the mouth points', () => {
  for (const mode of ['strike', 'hurt']) {
    const w = mk(3, { mode, out: [1, 0, 0] });
    run(w, 0.4);
    assert.ok(w.O.stats.drops > 10, mode);
    const d = w.O.drops.filter((q) => q.on);
    assert.ok(d.reduce((a, q) => a + q.vx, 0) / d.length > 2);
  }
});

test('over you, silent: first beside you, then nearer, then on you', () => {
  const w = mk(9.5, { mode: 'above' });
  run(w, 13);
  const at = w.log.filter((e) => e[0] === 'mason:drip');
  assert.ok(at.length > 6 && at.every((e) => e[1].above));
  const mean = (a) => a.reduce((s, e) => s + Math.hypot(e[1].x - cp.x, e[1].z - cp.z), 0) / a.length;
  const k = Math.floor(at.length / 3);
  assert.ok(mean(at.slice(0, k)) > mean(at.slice(-k)) + 0.3, `${mean(at.slice(0, k)).toFixed(2)} m, then ${mean(at.slice(-k)).toFixed(2)} m`);
  const you = w.log.findIndex((e) => e[0] === 'mason:drip:you');
  assert.ok(w.O.stats.onYou > 0 && you > 2, 'it never reaches you, or at once');
});

test('gone from the mouth the strands go; what has fallen stays a while', () => {
  const w = mk(3);
  run(w, 10);
  w.c.on = false;
  run(w, 2);
  assert.ok(!w.O.shown && w.O.stains.some((s) => s.on));
  run(w, OOZE.stainT + 1);
  assert.ok(!w.O.stains.some((s) => s.on));
  w.O.reset();
  assert.ok(!w.O.drops.some((d) => d.on));
});

test('the same run twice is the same', () => {
  const a = mk(6, { mode: 'above' });
  const b = mk(6, { mode: 'above' });
  run(a, 6);
  run(b, 6);
  assert.deepEqual([...a.O.pos], [...b.O.pos]);
  assert.equal(a.O.stats.drops, b.O.stats.drops);
});

// The floor: sim/bloodPool.js.
const { BloodPool, POOL } = await import(srcUrl('sim/bloodPool.js'));
const litres = (P) => P.patches.reduce((a, p) => a + (p.on ? p.D.reduce((x, y) => x + y, 0) : 0), 0) * POOL.cell ** 2 * 1000;
const wetCells = (p) => p.D.reduce((a, d) => a + (d > 0 ? 1 : 0), 0);

test('no strand goes through the floor: it lies on it and pours into the pool there', () => {
  const w = mk(1);
  let under = 0;
  run(w, 10, () => {
    for (let i = 0; i < OOZE.strands; i++) for (let k = 1; k < OOZE.nodes; k++) if (w.O.pos[(i * OOZE.nodes + k) * 3 + 1] < w.O.floor[i] - 0.005) under++;
  });
  assert.equal(under, 0);
  assert.ok(w.O.floor.some((y) => y > cp.y - 3) && litres(w.O.pool) > 3, `${litres(w.O.pool).toFixed(1)} l`);
});

test('an open mouth pours in streams', () => {
  const a = mk(3, { open: 0.1 });
  const b = mk(3, { open: 0.8 });
  run(a, 5);
  run(b, 5);
  assert.ok(b.O.stats.drops > a.O.stats.drops * 4, `${a.O.stats.drops}, ${b.O.stats.drops} drops`);
  assert.ok(b.O.drops.some((d) => d.run) && litres(b.O.pool) > litres(a.O.pool));
});

// a made-up floor: 6 x 6 m at 0, a wall at x > 1, an edge at z < -1 over a floor 2 m below
const stage = {
  raycast(x, y, z, dx, dy, dz, max, out) {
    const top = x > 1 ? 50 : z < -1 ? -2 : 0;
    if (dy > -0.5) return null;
    const t = y <= top ? 0 : y - top;
    if (t > max) return null;
    Object.assign(out, { t, x, y: y - t, z, solid: null });
    return out;
  },
};
const flow = (P, s) => {
  for (let i = 0; i < s * 60; i++) P.step(1 / 60, stage);
};

test('a pool: nothing is lost or made as it spreads, it becomes a film and stops', () => {
  const P = new BloodPool();
  P.pour(stage, -1, 0, 1, 0.006);
  const was = litres(P);
  assert.ok(Math.abs(was - 6) < 0.01);
  const a = wetCells(P.patches[0]);
  flow(P, 6);
  const b = wetCells(P.patches[0]);
  const dried = 6 * POOL.dry * b * POOL.cell ** 2 * 1000;
  assert.ok(b > a * 6, `${a} -> ${b} cells`);
  assert.ok(litres(P) <= was + 1e-3 && litres(P) > was - dried - 0.05, `${was.toFixed(2)} -> ${litres(P).toFixed(2)} l (${dried.toFixed(2)} dried)`);
  assert.ok(P.patches[0].D.every((d) => d >= 0 && d < 0.05));
  flow(P, 6);
  const c = wetCells(P.patches[0]);
  assert.ok(c < b * 1.25, `it does not stop: ${b} -> ${c}`);
});

test('a wall holds it; at an edge it drips to the floor below', () => {
  const P = new BloodPool();
  const spills = [];
  P.onSpill = (x, y, z, nx, nz) => spills.push([x, y, z, nx, nz]);
  for (let i = 0; i < 60; i++) {
    P.pour(stage, 0.8, 0, -0.8, 0.00025);
    flow(P, 0.1);
  }
  const p = P.patches[0];
  let wall = 0;
  let edge = 0;
  for (let j = 0; j < POOL.n; j++) {
    for (let i = 0; i < POOL.n; i++) {
      if (!(p.D[j * POOL.n + i] > 0)) continue;
      if (p.ox + (i + 0.5) * POOL.cell > 1) wall++;
      if (p.oz + (j + 0.5) * POOL.cell < -1.02) edge++;
    }
  }
  assert.equal(wall, 0, 'blood in the wall');
  assert.equal(edge, 0, 'blood in the air');
  assert.ok(spills.length > 5 && spills.every((s) => s[4] === -1 && s[2] < -0.95), `${spills.length} drops over the edge`);
});

test('it dries, and its mark goes too; the patch is free again', () => {
  const P = new BloodPool();
  P.pour(stage, -1, 0, 1, 0.001);
  flow(P, 3);
  assert.ok(P.depthAt(-1, 0, 1) > 0);
  for (let i = 0; i < 10 * (POOL.stain + 260) && P.patches[0].on; i++) P.step(0.1, stage);
  assert.ok(!P.patches[0].on && P.depthAt(-1, 0, 1) === 0);
});

test('it is cheap', () => {
  const w = mk(3, { open: 0.8 });
  run(w, 6);
  const t = performance.now();
  run(w, 10);
  const ms = (performance.now() - t) / 720;
  assert.ok(ms < 0.6, `${ms.toFixed(3)} ms a frame`);
  console.log(`     ${ms.toFixed(3)} ms a frame, ${litres(w.O.pool).toFixed(0)} l on the floor`);
});
console.log(`ooze: ${n} tests passed`);
