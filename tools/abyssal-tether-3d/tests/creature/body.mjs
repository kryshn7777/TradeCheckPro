#!/usr/bin/env node
/* MASON_BODY.md: the gaze, the tilting head, the sections, the legs.   node tools/abyssal-tether-3d/tests/creature/body.mjs */
import assert from 'node:assert/strict';
import { srcUrl } from '../../verify/root.mjs';
const { MasonDread, DREAD } = await import(srcUrl('render/mason/masonDread.js'));
const { MasonLegs, GAIT_MASON } = await import(srcUrl('render/mason/masonLegs.js'));

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log('ok   ' + name);
};
const N = 20;
const DT = 1 / 72;
/** A straight body on a floor (y up), its head at the origin looking down -z. */
const frames = (y = 2.4, x = 0) => {
  const F = new Float32Array(N * 12);
  for (let i = 0; i < N; i++) F.set([x, y, i * 1.4, 0, 0, -1, 0, 1, 0, 1, 0, 0], i * 12);
  return F;
};
const ph = (phase, t01 = 0.5, aim = [4, 1.6, -9]) => ({ phase, t01, aimX: aim[0], aimY: aim[1], aimZ: aim[2] });
const drive = (D, phase, s, o = {}, each) => {
  const k = Math.round(s / DT);
  let F = null;
  for (let i = 0; i < k; i++) {
    const p = typeof phase === 'function' ? phase(i * DT) : ph(phase, i / k, o.aim);
    D.update(DT, p, { mode: '', grab: null, reduced: false, hx: 0, hy: 2.4, hz: 0, ...o });
    F = frames();
    D.apply(DT, F, N, 1);
    if (each) each(i * DT, F);
  }
  return F;
};

test('the gaze: it holds still, then jumps after you', () => {
  const D = new MasonDread(N);
  let holds = 0;
  let jumps = 0;
  let last = null;
  drive(D, (t) => ph('stare', 0.2, [4 + t * 1.5, 1.6, -9]), 4, {}, (t) => {
    if (t < 1) return;
    if (last !== null) {
      if (D.lookX === last) holds++;
      else jumps++;
    }
    last = D.lookX;
  });
  assert.ok(D.on && jumps >= 4 && holds > jumps * 6, `${jumps} jumps, ${holds} frames still`);
  assert.ok(Math.abs(D.lookX - 10) < 1, 'it lost you: ' + D.lookX);
});

test('the head tips over in cracks while it stares, and is upright again on the lock', () => {
  const D = new MasonDread(N);
  let cracks = 0;
  D.onCrack = () => cracks++;
  drive(D, 'stare', 1.6);
  assert.ok(Math.abs(D.tilt) > 0.45 && Math.abs(D.tilt) < 0.75, 'tilt ' + D.tilt);
  assert.ok(cracks >= 3 && cracks <= 6, cracks + ' cracks');
  drive(D, 'lock', 0.25);
  assert.ok(Math.abs(D.tilt) < 0.08, 'tilt on the lock ' + D.tilt);
});

test('every section turns to you, the near ones first', () => {
  const D = new MasonDread(N);
  const when = new Array(N).fill(0);
  drive(D, 'stare', 2, { aim: [9, 1.6, 8] }, (t, F) => {
    for (let i = 1; i < N; i++) if (!when[i] && F[i * 12 + 6] > 0.06) when[i] = t || DT;
  });
  assert.ok(when.slice(1).every((t) => t > 0), 'some never turn: ' + when.map((t) => t.toFixed(2)));
  assert.ok(when[16] > when[3] + 0.25, `3 at ${when[3].toFixed(2)} s, 16 at ${when[16].toFixed(2)} s`);
});

test('the swellings run from the tail to the head, faster as the blow comes near', () => {
  const D = new MasonDread(N);
  const at = {};
  drive(D, 'stare', 3, {}, (t) => {
    for (const i of [2, 17]) if (at[i] === undefined && D.mood.tap[i]) at[i] = t;
  });
  assert.ok(at[17] < at[2] - 0.3, JSON.stringify(at));
  const early = new MasonDread(N);
  drive(early, () => ph('stare', 0), 3);
  const late = new MasonDread(N);
  drive(late, () => ph('stare', 1), 3);
  assert.ok(late.mood.tap[8] > early.mood.tap[8] + 2, `${early.mood.tap[8]} then ${late.mood.tap[8]}`);
});

test('the blow goes through it like a whip; a wound curls the legs beside it, not those far off', () => {
  const D = new MasonDread(N);
  drive(D, 'lock', 0.4);
  const peak = new Array(N).fill(0);
  const when = new Array(N).fill(0);
  drive(D, 'strike', 0.6, {}, (t, F) => {
    for (let i = 1; i < N; i++) {
      const d = Math.abs(F[i * 12]) + Math.abs(F[i * 12 + 1] - 2.4);
      peak[i] = Math.max(peak[i], d);
      if (!when[i] && D.humpV[i] > 1.2) when[i] = t || DT;
    }
  });
  assert.ok(peak.slice(3).every((p) => p > 0.08 && p < 1.4), peak.map((p) => p.toFixed(2)).join(' '));
  assert.ok(when[4] > 0 && when[16] > when[4] + 0.1, `4 at ${when[4]}, 16 at ${when[16]}`);
  const W = new MasonDread(N);
  W.hurt(1.1, 4);
  drive(W, 'idle', 0.3);
  assert.ok(W.mood.flinch[4] > 0.3 && W.mood.flinch[18] < 0.2, `${W.mood.flinch[4]} ${W.mood.flinch[18]}`);
});

test('at rest it is the sim body exactly; nothing it does is not finite', () => {
  const D = new MasonDread(N);
  const F = drive(D, 'idle', 1);
  const G = frames();
  for (let i = 0; i < F.length; i++) assert.ok(Math.abs(F[i] - G[i]) < 1e-3, `${i}: ${F[i]} ${G[i]}`);
  let k = 0;
  const names = ['rise', 'stare', 'lock', 'strike', 'recoil', 'feint', 'crouch', 'leap', 'panic', 'heave', 'still', 'bite', 'rage', 'dash', 'stalk'];
  for (const p of names) {
    const Q = drive(D, p, 0.5 + (k++ % 3) * 0.3, { mode: k % 4 ? '' : 'above' });
    assert.ok(Q.every(Number.isFinite), p);
    for (let i = 0; i < N; i++) assert.ok(Math.abs(Math.hypot(Q[i * 12 + 6], Q[i * 12 + 7], Q[i * 12 + 8]) - 1) < 1e-3);
  }
});

// ---- the legs ------------------------------------------------------------------------------------------------------------------
const chain = { hip: [1.0588, 0.1547, -0.0046], knee: [2.279, 2.8826, -0.2604], ankle: [4.5695, 1.2969, -0.1883], toe: [4.3896, -2.5111, -0.1026], tip: [4.2963, -3.6842, -0.0768] };
const mk = (solids) => {
  const bones = {};
  const legs = [];
  for (let p = 1; p <= 18; p++) {
    for (const side of [-1, 1]) {
      const name = (side < 0 ? 'L' : 'R') + p;
      const b = [0, 1, 2].map((k) => name + '_' + k);
      for (const k of b) bones[k] = { matrixWorld: { elements: new Float32Array(16) } };
      legs.push({ name, side, point: p, kind: 'follow', simLimb: -1, bones: b });
    }
  }
  const L = new MasonLegs(bones, { chain, legs }, GAIT_MASON, 1);
  L.hug = 2;
  const level = { querySolids: (a, b, c, d, e, f, out) => { out.length = 0; for (const s of solids) if (s.minX < d && s.maxX > a && s.minY < e && s.maxY > b && s.minZ < f && s.maxZ > c) out.push(s); return out; } };
  return { L, level, bones, S: new Float32Array(N).fill(1.15) };
};
const box = (a, b, c, d, e, f) => ({ minX: a, minY: b, minZ: c, maxX: d, maxY: e, maxZ: f });
const FLOOR = box(-60, -4, -60, 60, 0, 60);
/** The claw's tip as the bones draw it: the wrist bone carries (tip - toe). */
const tip = (w, name) => {
  const e = w.bones[name + '_2'].matrixWorld.elements;
  const s = name[0] === 'L' ? -1 : 1; // (a left leg is the template as it is: x < 0 is its side; the right one mirrors it)
  void s;
  return [e[12], e[13], e[14]];
};

test('on the stone: every claw stands on it, points at it, and does not move while the body turns over it', () => {
  const w = mk([FLOOR]);
  const D = new MasonDread(N);
  const was = new Map();
  for (let i = 0; i < 72 * 3; i++) {
    D.update(DT, ph('stalk', 0.4), { mode: '', grab: null });
    const F = frames();
    D.apply(DT, F, N, 1);
    w.L.update(DT, F, w.S, null, w.level, false, false, 0, D.mood);
    for (const l of w.L.legs) {
      if (l.step >= 0 || l.free) {
        was.delete(l.name);
        continue;
      }
      assert.ok(Math.abs(l.fy) < 0.12, `${l.name} at ${l.fy}`);
      const p = was.get(l.name);
      if (p) assert.ok(Math.hypot(l.fx - p[0], l.fz - p[1]) < 1e-6, l.name + ' slides');
      was.set(l.name, [l.fx, l.fz]);
    }
  }
  assert.equal(w.L.stats.air, 0);
  for (const l of w.L.legs) assert.ok(l.wy < -0.85, `${l.name} claw ${l.wy.toFixed(2)}`);
  assert.ok(tip(w, 'L5').every(Number.isFinite));
});

test('where the floor ends the feet find other stone, or paw the air', () => {
  // a ledge under the left half only, a wall beside the right half of the front
  const w = mk([box(-60, -4, -60, 0.6, 0, 60), box(5, -10, -10, 9, 12, 9)]);
  const mood = new MasonDread(N).mood;
  for (let i = 0; i < 72 * 2; i++) w.L.update(DT, frames(), w.S, null, w.level, false, false, 0, mood);
  const right = w.L.legs.filter((l) => l.side > 0 && !l.free);
  const onWall = right.filter((l) => !l.air && l.nx < -0.9);
  const air = right.filter((l) => l.air);
  const onLedge = right.filter((l) => !l.air && l.ny > 0.9);
  assert.ok(onWall.length + onLedge.length >= 5, `${onWall.length} on the wall, ${onLedge.length} on the ledge, ${air.length} in the air`);
  for (const l of w.L.legs) assert.ok(Number.isFinite(l.fx + l.fy + l.fz + l.wx));
});

test('it braces: the feet dig in wider, one after another; the forelegs come up open towards you and shut on the blow', () => {
  const w = mk([FLOOR]);
  const D = new MasonDread(N);
  const run = (phase, s, each) => {
    const k = Math.round(s / DT);
    for (let i = 0; i < k; i++) {
      D.update(DT, ph(phase, i / k, [0.5, 1.6, -7]), { mode: '', grab: null, hx: 0, hy: 2.4, hz: 0 });
      const F = frames();
      D.apply(DT, F, N, 1);
      w.L.update(DT, F, w.S, null, w.level, false, false, 0, D.mood);
      if (each) each(i * DT);
    }
  };
  run('idle', 0.5);
  const wide = (l) => Math.abs(l.fx);
  const before = w.L.legs.filter((l) => l.point > 5).map(wide);
  let most = 0;
  run('rise', 0.9, () => (most = Math.max(most, w.L.stats.stepping - w.L.stats.free)));
  run('stare', 1.6);
  const after = w.L.legs.filter((l) => l.point > 5).map(wide);
  const wider = after.filter((v, i) => v > before[i] + 0.5).length;
  assert.ok(wider >= 20, `${wider} of ${after.length} stand wider`);
  assert.ok(most > 1 && most < 24, most + ' feet in the air at once');
  const fore = w.L.legs.filter((l) => l.point <= 3);
  assert.ok(fore.every((l) => l.free && l.fy > 1.2), fore.map((l) => l.fy.toFixed(1)).join(' '));
  assert.ok(fore.every((l) => l.wz < -0.2), 'the claws do not point at you');
  const d0 = Math.min(...fore.map((l) => Math.hypot(l.fx - 0.5, l.fy - 1.6, l.fz + 7)));
  let d1 = 99;
  run('lock', 0.3);
  run('strike', 0.25, () => (d1 = Math.min(d1, ...fore.map((l) => Math.hypot(l.fx - 0.5, l.fy - 1.6, l.fz + 7)))));
  assert.ok(d1 < 0.8 && d1 < d0 - 1.5, `${d0.toFixed(1)} m, on the blow ${d1.toFixed(1)} m`);
  run('recoil', 0.5);
  run('idle', 2);
  assert.ok(fore.every((l) => !l.free && Math.abs(l.fy) < 0.12), 'the forelegs do not come down again');
});

test('a wound: the legs beside it curl up, then stand again; on a rope they scrabble', () => {
  const w = mk([FLOOR]);
  const D = new MasonDread(N);
  const run = (phase, s, each) => {
    for (let i = 0; i < s / DT; i++) {
      D.update(DT, ph(phase, 0.5), { mode: '', grab: null });
      const F = frames();
      D.apply(DT, F, N, 1);
      w.L.update(DT, F, w.S, null, w.level, false, false, 0, D.mood);
      if (each) each();
    }
  };
  run('idle', 0.5);
  D.hurt(1.2, 8);
  let up = 0;
  run('idle', 0.5, () => (up = Math.max(up, w.L.stats.free)));
  assert.ok(up >= 4 && up < 30, up + ' legs up');
  run('idle', 2);
  assert.equal(w.L.stats.free, 0);
  const steps = w.L.legs.reduce((a, l) => a + l.n, 0);
  run('panic', 2);
  assert.ok(w.L.legs.reduce((a, l) => a + l.n, 0) > steps + 60);
});

test('over you: one long leg comes down at you, slowly; what it throws is held in the claws', () => {
  const w = mk([box(-60, 6, -60, 60, 12, 60)]); // a ceiling
  const D = new MasonDread(N);
  const F0 = () => {
    const F = new Float32Array(N * 12);
    for (let i = 0; i < N; i++) F.set([0, 3.6, i * 1.4, 0, 0, -1, 0, -1, 0, -1, 0, 0], i * 12);
    return F;
  };
  const low = [];
  for (let i = 0; i < 72 * 7; i++) {
    D.update(DT, ph('idle', 0, [0.6, -6, 1]), { mode: 'above', grab: null, hx: 0, hy: 3.6, hz: 0 });
    const F = F0();
    D.apply(DT, F, N, 1);
    w.L.update(DT, F, w.S, null, w.level, false, false, 0, D.mood);
    if (i % 72 === 71) low.push(Math.min(...w.L.legs.map((l) => l.fy)));
  }
  assert.ok(low[6] < low[1] - 0.8 && low[6] < -2, low.map((v) => v.toFixed(1)).join(' '));
  assert.ok(w.L.stats.free <= 2);
  const g = mk([FLOOR]);
  const E = new MasonDread(N);
  const at = { x: 2.6, y: 3, z: -2 };
  for (let i = 0; i < 72 * 1.4; i++) {
    E.update(DT, ph('heave', 0.5), { mode: '', grab: at });
    const F = frames();
    E.apply(DT, F, N, 1);
    g.L.update(DT, F, g.S, null, g.level, false, false, 0, E.mood);
  }
  const near = g.L.legs.filter((l) => l.free && Math.hypot(l.fx - at.x, l.fy - at.y, l.fz - at.z) < 0.8).length;
  assert.ok(near >= 2, near + ' claws on it');
});
void DREAD;
console.log(`body: ${n} tests passed`);
