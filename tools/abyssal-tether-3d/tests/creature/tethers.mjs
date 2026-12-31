// TETHERS.md (Node): ropes between things, with the REAL Level3D, Creature3D and Tethers3D, 60 Hz.
//   the gun: press = the first end, release = the second; three at once; 3 s between shots; a button cuts them all; a rope that finds nothing
//   the Mason: held 3..10 s, the faster it was the shorter; never more than 10 s in one go; torn loose costs you the 3 s
//   by depth: near the top it panics and runs, in the middle it heaves, far down it goes still, gnaws, and goes through it
//   hauled into the wall it is hurt; the body stays whole (no NaN, no block thrown across the shaft)
import { srcUrl } from '../../verify/root.mjs';
const { Level3D } = await import(srcUrl('sim/level3d.js'));
const { LEVEL_DATA_3D } = await import(srcUrl('data/level-data-3d.js'));
const { DIFFICULTY, EventBus } = await import(srcUrl('sim/config3d.js'));
const { Creature3D } = await import(srcUrl('sim/creature3d.js'));
const { Tethers3D, TETHER, holdFor } = await import(srcUrl('sim/tethers3d.js'));
const { voiceStep, voiceLevel, MASON_CLIPS, MasonVoice } = await import(srcUrl('audio/masonVoice.js'));

let fails = 0;
const ok = (c, msg) => {
  console.log((c ? 'PASS ' : 'FAIL ') + msg);
  if (!c) fails++;
};
const DT = 1 / 60;
const EV = ['tether:fire', 'tether:tie', 'tether:break', 'tether:slam', 'tether:snare', 'tether:refuse', 'tether:miss', 'tether:cut', 'creature:bound', 'creature:loose', 'creature:hurt', 'creature:rope', 'creature:slam'];
function mk(sec, seed, key = 'normal') {
  const L = new Level3D(LEVEL_DATA_3D, key);
  const bus = new EventBus();
  const w = { L, bus, t: 0, ev: [] };
  for (const e of EV) bus.on(e, (p) => w.ev.push({ t: w.t, type: e, p: { ...p } }));
  w.c = new Creature3D(L, DIFFICULTY[key], bus, { seed });
  w.T = new Tethers3D(bus);
  w.T.level = L;
  w.T.creature = w.c;
  const cp = L.sections[sec].checkpoint;
  w.p = { x: cp.x, y: cp.y, z: cp.z, vx: 0, vy: 0, vz: 0, alive: true, grounded: true, radius: 0.38 };
  w.c.reset(w.p);
  w.c.setSection(sec, L.sections[sec], w.p);
  w.step = (reel) => {
    w.t += DT;
    w.c.update(DT, w.p, w.t);
    w.c.caughtPlayer = false;
    w.T.update(DT, reel ? 1 : 0);
  };
  w.eye = () => ({ ox: w.p.x, oy: w.p.y + 0.7, oz: w.p.z });
  w.at = (x, y, z) => {
    const e = w.eye();
    const d = Math.hypot(x - e.ox, y - e.oy, z - e.oz);
    return { ...e, dx: (x - e.ox) / d, dy: (y - e.oy) / d, dz: (z - e.oz) / d };
  };
  w.wall = (i) => ({ ...w.eye(), dx: Math.cos(i * 1.7) * 0.8, dy: 0.6, dz: Math.sin(i * 1.7) * 0.8 });
  return w;
}

// ---- how long ----
{
  const v = [0, 1, 2, 4, 6, 8, 10, 13, 20].map(holdFor);
  ok(v[0] === 10 && v[v.length - 1] === 3 && v.every((h) => h >= 3 && h <= 10), `held 10 s at rest down to 3 s at a run: ${v.map((h) => h.toFixed(1)).join(' ')}`);
  ok(v.every((h, i) => !i || h <= v[i - 1]), 'the faster it is, the shorter it is held');
}
// ---- the gun ----
{
  const w = mk(5, 1);
  w.c.active = false; // the stone alone
  let tied = 0;
  for (let i = 0, n = 0; i < 60 * 14 && n < 3; i++) {
    if (!w.T.aiming && w.T.refusal() === '' && w.T.press(w.wall(i)) === '') {
      for (let k = 0; k < 12; k++) w.step();
      if (w.T.release(w.wall(i + 2))) tied++;
      n = w.T.count;
      const before = w.T.stats.tied;
      w.T.press(w.wall(i + 5)); // at once: refused
      if (w.T.aiming) {
        w.T.drop();
        tied = -99;
      }
      if (w.T.stats.tied !== before) tied = -99;
    }
    w.step();
  }
  const fires = w.ev.filter((e) => e.type === 'tether:tie');
  let gap = 1e9;
  for (let i = 1; i < fires.length; i++) gap = Math.min(gap, fires[i].t - fires[i - 1].t);
  ok(w.T.count === 3 && fires.length === 3 && tied === 3, `three ropes hang (${w.T.count})`);
  ok(gap >= TETHER.cooldown - 0.02, `never faster than one in ${TETHER.cooldown} s (closest ${gap.toFixed(2)} s)`);
  for (let i = 0; i < 60 * 4; i++) w.step();
  const why = w.T.refusal();
  ok(why !== '', `a fourth is refused (${why})`);
  w.T.cut();
  ok(w.T.count === 0 && w.ev.some((e) => e.type === 'tether:cut'), 'one button takes them all down');
}
// ---- the Mason, at three depths ----
const seen = {};
for (const [sec, seed, key, deep] of [
  [5, 1, 'normal', 0.05],
  [5, 3, 'normal', 0.4],
  [6, 2, 'normal', 0.9],
]) {
  const w = mk(sec, seed, key);
  let worst = 0;
  let bad = false;
  let boundT = 0;
  let longest = 0;
  const prev = new Float32Array(w.c.body.spine.length);
  let atTear = null;
  for (let i = 0; i < 60 * 75; i++) {
    w.c.deep = deep;
    if (w.c.inPlay && i > 600 && w.c.distance < 24 && !w.T.aiming && w.T.count < 1 && w.T.refusal() === '') {
      const sp = w.c.body.spine;
      const n = w.ev.length;
      if (w.T.press(w.at(sp[0], sp[1], sp[2])) === '') w.T.release(w.wall(i));
      // (something stood between the gun and it: that rope is of no use here)
      if (w.T.count && !w.ev.slice(n).some((e) => e.type === 'tether:tie' && e.p.mason)) w.T.cut();
    }
    const was = w.c.bound;
    w.step();
    const sp = w.c.body.spine;
    for (let j = 0; j < sp.length; j++) if (sp[j] !== sp[j]) bad = true;
    if (w.c.bound) {
      boundT += DT;
      longest = Math.max(longest, boundT);
      if (was && !w.c._midBlow()) for (let j = 0; j < sp.length; j += 3) worst = Math.max(worst, Math.hypot(sp[j] - prev[j], sp[j + 1] - prev[j + 1], sp[j + 2] - prev[j + 2]) / DT);
    } else boundT = 0;
    if (was && !w.c.bound && !atTear) atTear = { state: w.c.state, mode: w.c.pattern.mode, wait: w.T.wait };
    prev.set(sp);
  }
  const beats = [...new Set(w.ev.filter((e) => e.type === 'creature:rope').map((e) => e.p.beat))];
  const holds = w.ev.filter((e) => e.type === 'tether:tie' && e.p.mason).map((e) => e.p.hold);
  seen[deep] = beats;
  ok(holds.length > 0, `depth ${deep}: tied ${holds.length} times`);
  ok(holds.every((h) => h >= TETHER.holdMin - 0.01 && h <= TETHER.holdMax + 0.01), `depth ${deep}: each rope holds 3..10 s (${holds.map((h) => h.toFixed(1)).join(' ')})`);
  ok(longest <= TETHER.holdMax + TETHER.holdMin + 0.2, `depth ${deep}: held at most ${longest.toFixed(1)} s in one go`);
  ok(!bad && worst < 90, `depth ${deep}: the body stays whole (fastest block ${worst.toFixed(0)} m/s)`);
  if (atTear) ok(atTear.wait > 2.5, `depth ${deep}: torn loose, the gun needs its 3 s (${atTear.wait.toFixed(1)}), it ${atTear.mode || atTear.state}`);
}
ok(seen[0.05].join() === 'panic', `near the top it panics (${seen[0.05]})`);
ok(seen[0.4].join() === 'heave', `in the middle it fights (${seen[0.4]})`);
ok(seen[0.9].includes('still') && seen[0.9].includes('bite') && seen[0.9].includes('rage'), `far down it goes still, gnaws, then rages (${seen[0.9]})`);
// ---- hauled in ----
{
  let slams = 0;
  let hurt = 0;
  for (const seed of [1, 2, 3, 4]) {
    const w = mk(5, seed);
    for (let i = 0; i < 60 * 60; i++) {
      if (w.c.inPlay && i > 600 && w.c.distance < 24 && !w.T.aiming && w.T.count < 1 && w.T.refusal() === '') {
        const sp = w.c.body.spine;
        if (w.T.press(w.at(sp[0], sp[1], sp[2])) === '') w.T.release(w.wall(i));
      }
      w.step(true);
    }
    slams += w.T.stats.slams;
    hurt += w.ev.filter((e) => e.type === 'creature:hurt').length;
  }
  ok(slams > 0 && hurt > 0, `hauled into the wall it is hurt (${slams} slams, ${hurt} wounds)`);
}
// ---- its voice ----
{
  ok(voiceStep(0) === 0 && voiceStep(0.4) === 1 && voiceStep(1) === 2, 'three voices, by depth');
  ok(voiceLevel(1) > voiceLevel(0.5) && voiceLevel(0.5) > voiceLevel(0), `louder the deeper (${[0, 0.5, 1].map((d) => voiceLevel(d).toFixed(2)).join(' ')})`);
  const fs = await import('node:fs');
  const files = Object.values(MASON_CLIPS).flat();
  const missing = files.filter((f) => !fs.existsSync(new URL('../assets/audio/sfx/' + f + '.mp3', srcUrl('game.js'))));
  ok(!missing.length, `every clip is there (${files.length}${missing.length ? ', missing ' + missing : ''})`);
  ok(new MasonVoice({}).roar(0, 0, 0, 1, false, 5) === false, 'no clip yet: the caller makes the old sound');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
