#!/usr/bin/env node
/* MASON_BODY.md "The spine": what the eye would call wrong about the body, measured over hunts on the whole pose (sim, the layers of the view, the last
 * settling), without a renderer. ("The body curves oddly, the head goes inside its body and twists and turns, compresses and expands.")
 *   node tools/abyssal-tether-3d/tests/creature/spine.mjs [seconds per hunt = 20] */
import { srcUrl, positional } from '../../verify/root.mjs';
const im = (p) => import(srcUrl(p));
const { Level3D } = await im('sim/level3d.js');
const { LEVEL_DATA_3D } = await im('data/level-data-3d.js');
const { DIFFICULTY, EventBus } = await im('sim/config3d.js');
const { Creature3D, SEG } = await im('sim/creature3d.js');
const { BODY, settle, settleFrames, walk } = await im('sim/bodySolver.js');
const { computeFrames, sectionHeadScale } = await im('render/mason/masonPose.js');
const { BodyMotion, MOTION_MASON } = await im('render/mason/masonMotion.js');
const { MasonDread } = await im('render/mason/masonDread.js');
const { SnakePose } = await im('render/mason/snakePose.js');
const { AttackPhase } = await im('render/mason/attackPhase.js');
const { HeadFit } = await im('render/mason/masonFit.js');

let bad = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) bad++;
};
const T = +(positional(process.argv.slice(2))[0] || 20);
const DEG = 180 / Math.PI;
const DT = 1 / 60;
const L = new Level3D(LEVEL_DATA_3D, 'normal');
const q = (a, f) => {
  const b = Float64Array.from(a).sort();
  return b[Math.min(b.length - 1, Math.floor(b.length * f))];
};
const angle = (F, i, j, k) => {
  const a = [];
  const b = [];
  for (let c = 0; c < 3; c++) {
    a[c] = F[i * 12 + c] - F[j * 12 + c];
    b[c] = F[j * 12 + c] - F[k * 12 + c];
  }
  return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1)))) * DEG;
};

// 1. The solver alone: links of the asked length along any line.
{
  const P = new Float32Array(SEG * 3);
  const st = new Float32Array(SEG * 3);
  const rest = new Float32Array(SEG).fill(1.4);
  for (let i = 0; i < SEG; i++) P.set([Math.sin(i * 1.1) * 3, -i * 0.7, Math.cos(i * 0.9) * 2], i * 3);
  walk(P, 3, SEG, rest);
  let w = 0;
  for (let i = 1; i < SEG; i++) w = Math.max(w, Math.abs(Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]) - rest[i]));
  ok(w < 0.02 && P.every(isFinite) && st.length === P.length, `walk(): every link its length along a crooked line (worst ${(w * 1000).toFixed(1)} mm off)`);
}

// 2. Hunts.
const simLink = [];
const link = [];
const bend = [];
const roll = [];
const speed = [];
let inside = 0;
let frames = 0;
for (const sec of [3, 4, 5, 6]) {
  const c = new Creature3D(L, DIFFICULTY.nightmare, new EventBus(), { seed: 1 });
  const cp = L.sections[sec].checkpoint;
  const p = { x: cp.x, y: cp.y, z: cp.z, vx: 0, vy: 0, vz: 0, alive: true, grounded: true, hp: 100, maxHp: 100 };
  c.reset(p);
  c.setSection(sec, L.sections[sec], p);
  const ph = new AttackPhase();
  c.bus.on('creature:phase', (e) => ph.onPhaseEvent(e));
  const F = new Float32Array(SEG * 12);
  const last = new Float32Array(SEG * 3);
  const mo = new BodyMotion(SEG, MOTION_MASON);
  const dr = new MasonDread(SEG);
  const sn = new SnakePose();
  const fit = new HeadFit();
  let have = false;
  let cyc = 0;
  let v0 = 0;
  const o = [0, 0, 0];
  for (let i = 0; i < T * 60; i++) {
    const t = i / 60;
    p.x = cp.x + Math.sin(t * 0.7) * 5;
    p.z = cp.z + Math.cos(t * 0.5) * 5;
    p.y = cp.y - ((0.4 * t) % 24);
    p.vx = Math.cos(t * 0.7) * 3.5;
    p.vz = -Math.sin(t * 0.5) * 2.5;
    p.vy = -0.4;
    c.update(DT, p, t);
    if (c.caughtPlayer) {
      c.reset(p);
      c.setSection(sec, L.sections[sec], p);
      have = false;
      continue;
    }
    const B = c.body;
    if (!c.inPlay || !B.visible) {
      have = false;
      continue;
    }
    // as render/masonRigView.js does it
    ph.update(c, { x: p.x, y: p.y + 0.6, z: p.z, head: true }, DT);
    sn.update(DT, ph, false);
    dr.update(DT, ph, { mode: c.pattern ? c.pattern.mode : '', grab: null, reduced: false, hx: sn.headOk ? sn.headX : c.x, hy: sn.headOk ? sn.headY : c.y, hz: sn.headOk ? sn.headZ : c.z });
    const d = Math.hypot(B.head.x - o[0], B.head.y - o[1], B.head.z - o[2]);
    const jump = !have || d > 9;
    o[0] = B.head.x;
    o[1] = B.head.y;
    o[2] = B.head.z;
    if (jump) {
      mo.reset();
      fit.reset();
      v0 = 0;
    } else v0 += (d / DT - v0) * (1 - Math.exp(-DT * 6));
    computeFrames(B, SEG, F, DT, jump);
    for (let k = 4; k < SEG; k++) simLink.push(Math.hypot(F[k * 12] - F[k * 12 - 12], F[k * 12 + 1] - F[k * 12 - 11], F[k * 12 + 2] - F[k * 12 - 10]) / B.rest[k]);
    cyc += (v0 * DT) / 3;
    mo.update(DT, F, B.spine, 1, v0, cyc, 0.3, 0.3, ph.phase === 'rise' ? 0.5 : ph.phase === 'strike' ? -0.5 : 0, 0);
    dr.apply(DT, F, SEG, 1);
    if (sn.active) sn.apply(F, null, SEG, 1);
    else sn.headOk = false;
    fit.update(DT, L, F[0], F[1], F[2], F[6], F[7], F[8], F[9], F[10], F[11], sectionHeadScale(c));
    for (const [j, k] of [[0, 1], [1, 0.6], [2, 0.3], [3, 0.12]]) for (let e = 0; e < 3; e++) F[j * 12 + e] += F[j * 12 + 6 + e] * fit.lift * k;
    settle(F, SEG, B.rest);
    settleFrames(F, SEG);
    // what is seen
    frames++;
    let mb = 0;
    let mr = 0;
    for (let k = 1; k < SEG; k++) {
      link.push(Math.hypot(F[k * 12] - F[k * 12 - 12], F[k * 12 + 1] - F[k * 12 - 11], F[k * 12 + 2] - F[k * 12 - 10]) / B.rest[k]);
      if (k > 1) {
        mb = Math.max(mb, angle(F, k - 2, k - 1, k));
        // roll from block to block: the up of one carried over to the next
        const f = F.subarray(k * 12 + 3, k * 12 + 6);
        const u = [F.subarray(k * 12 + 6, k * 12 + 9), F.subarray(k * 12 - 6, k * 12 - 3)].map((w) => {
          const s = w[0] * f[0] + w[1] * f[1] + w[2] * f[2];
          const r = [w[0] - f[0] * s, w[1] - f[1] * s, w[2] - f[2] * s];
          const l = Math.hypot(...r) || 1;
          return r.map((x) => x / l);
        });
        mr = Math.max(mr, Math.acos(Math.max(-1, Math.min(1, u[0][0] * u[1][0] + u[0][1] * u[1][1] + u[0][2] * u[1][2]))) * DEG);
      }
      if (!jump) speed.push(Math.hypot(F[k * 12] - last[k * 3], F[k * 12 + 1] - last[k * 3 + 1], F[k * 12 + 2] - last[k * 3 + 2]) / DT);
    }
    bend.push(mb);
    roll.push(mr);
    // the bulk of the head against the body behind the neck
    const h = [0, 1, 2].map((e) => F[e] + F[3 + e] * 1.2);
    let gap = 99;
    for (let k = 3; k < SEG; k++) gap = Math.min(gap, Math.hypot(h[0] - F[k * 12], h[1] - F[k * 12 + 1], h[2] - F[k * 12 + 2]) - (1.5 + 0.95 * B.scale[k]));
    if (gap < 0) inside++;
    for (let k = 0; k < SEG; k++) for (let e = 0; e < 3; e++) last[k * 3 + e] = F[k * 12 + e];
    have = true;
  }
}
const f1 = (x) => x.toFixed(1);
const pc = (x) => (x * 100).toFixed(1) + ' %';
ok(frames > T * 60 * 1.5, `${frames} frames of it in play over four hunts of ${T} s`);
ok(q(simLink, 0.001) > 0.97 && q(simLink, 0.999) < 1.03, `simulation: the body neither compresses nor stretches (links ${pc(q(simLink, 0.001))} to ${pc(q(simLink, 0.999))} of their length; it was 2 % to 358 %)`);
ok(q(link, 0.001) > 1 / BODY.give / 1.02 && q(link, 0.999) < BODY.give * 1.02, `as shown: ${pc(q(link, 0.001))} to ${pc(q(link, 0.999))}`);
ok(q(bend, 0.5) < 24 && q(bend, 0.95) < 45, `it curves, no folds: the sharpest bend in the body is ${f1(q(bend, 0.5))} deg half of the time, under ${f1(q(bend, 0.95))} deg in 95 % (it was 87, 180)`);
ok(q(roll, 0.99) < 32, `it does not wring itself: at most ${f1(q(roll, 0.99))} deg of roll from block to block (it was 180)`);
ok(inside / frames < 0.01, `the head is never inside the body (${pc(inside / frames)} of the frames; it was 7.4 %)`);
ok(q(speed, 0.99) < 24, `nothing snaps: 99 % of all block movements under ${f1(q(speed, 0.99))} m/s`);
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
