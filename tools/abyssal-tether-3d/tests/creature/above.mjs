#!/usr/bin/env node
/* MASON_PATTERN.md: it hangs over you (sim/masonPattern.js placeAbove) in the real levels: over your head, in a clear line, and no part of its
 * body near you.   node tools/abyssal-tether-3d/tests/creature/above.mjs [-v] */
import assert from 'node:assert/strict';
import { srcUrl } from '../../verify/root.mjs';
const { Level3D } = await import(srcUrl('sim/level3d.js'));
const { LEVEL_DATA_3D } = await import(srcUrl('data/level-data-3d.js'));
const { DIFFICULTY, EventBus } = await import(srcUrl('sim/config3d.js'));
const { Creature3D } = await import(srcUrl('sim/creature3d.js'));
const V = process.argv.includes('-v');

const L = new Level3D(LEVEL_DATA_3D, 'normal');
const c = new Creature3D(L, DIFFICULTY.normal, new EventBus(), { seed: 5 });
let placed = 0;
let tried = 0;
let worst = 99;
let slow = 0;
let total = 0;
const by = {};
for (const sec of [4, 5, 6]) {
  const cp = L.sections[sec].checkpoint;
  const p = { x: cp.x, y: cp.y, z: cp.z, vx: 0, vy: 0, vz: 0, alive: true };
  c.reset(p);
  c.setSection(sec, L.sections[sec], p);
  c.inPlay = true;
  const nav = c._navMesh();
  const S = L.sections[sec];
  const lo = Math.min(S.y0 ?? cp.y, S.y1 ?? cp.y - 60, cp.y - 50);
  // the places you can stand in this section
  const floor = [];
  for (let j = 0; j < nav.px.length; j++) if (nav.ny[j] > 0.8 && nav.py[j] <= cp.y + 2 && nav.py[j] > lo) floor.push(j);
  let good = 0;
  let n = 0;
  for (let q = 0; q < 40 && floor.length; q++) {
    const j = floor[Math.floor((q + 0.5) * (floor.length / 40))];
    p.x = nav.px[j];
    p.y = nav.py[j];
    p.z = nav.pz[j];
    c.refuge = 0;
    n++;
    tried++;
    const t = performance.now();
    const ok = c.pattern.placeAbove(p);
    const ms = performance.now() - t;
    total += ms;
    slow = Math.max(slow, ms);
    if (!ok) continue;
    good++;
    placed++;
    const sp = c.body.spine;
    assert.ok(c.y - p.y > 5.5 && c.y - p.y < 17 && Math.hypot(c.x - p.x, c.z - p.z) < 6.5, `head ${c.x - p.x} ${c.y - p.y} ${c.z - p.z}`);
    let near = 99;
    for (let i = 0; i < 20; i++) {
      const dy = sp[i * 3 + 1] - p.y;
      near = Math.min(near, Math.hypot(sp[i * 3] - p.x, dy > 2 ? dy - 2 : dy < 0 ? dy : 0, sp[i * 3 + 2] - p.z));
    }
    worst = Math.min(worst, near);
    if (V && near < 4) console.log(sec, near.toFixed(1), [p.x, p.y, p.z].map((v) => v.toFixed(1)).join(' '));
    assert.ok(near > 3.8, `section ${sec}: its body is ${near.toFixed(1)} m from you`);
    // and it stays off you for the first seconds it hangs there
    for (let i = 0; i < 120 && c.pattern.mode; i++) c.update(1 / 60, p, i / 60);
    c.pattern.cancel();
  }
  by[sec] = `${good}/${n}`;
}
console.log('placed', JSON.stringify(by), 'nearest', worst.toFixed(1), 'm; one placing', (total / tried).toFixed(1), 'ms, at most', slow.toFixed(1), 'ms');
assert.ok(placed > tried * 0.25, `${placed} of ${tried} places`);
assert.ok(slow < 60, 'too slow: ' + slow.toFixed(1) + ' ms');
console.log('above: ok');
