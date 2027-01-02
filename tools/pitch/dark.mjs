/** PITCH - the checks of light and dark: the torch's batteries, where the spare ones lie, and what the Mason does about a light. node tools/pitch/dark.mjs (no browser) */
import assert from 'node:assert/strict';
import { Battery, LIFE, POCKET, SWAP, gives } from '../../public/pitch/src/battery.js';
import { Suit, SUIT } from '../../public/pitch/src/suit.js';
import { CaveNav } from '../../public/pitch/src/mason-sim.js';
import { Mason, MIND } from '../../public/pitch/src/mason-mind.js';
import { loadCave, loadNav } from './node-cave.mjs';
import { SPOTS, CAMPS, NOTE, few, suits } from '../../public/pitch/src/places.js';

const c = loadCave();
const net = loadNav();
const nav = CaveNav.from(c, net);
const diff = { key: 'normal', creature: { enabled: true, speed: 0.92, aggression: 1, staminaDrain: 1, staminaRegen: 1, killRadius: 2.2 } };
let failed = 0;
const test = (name, fn) => {
  const t = performance.now();
  try {
    const note = fn();
    console.log(`ok    ${name}${note ? ` (${note})` : ''} ${(performance.now() - t).toFixed(0)} ms`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 3).join('\n      ')}`);
  }
};

test('a battery lasts some minutes, says when it runs low, and goes out', () => {
  const b = new Battery(() => 0.5);
  let t = 0;
  let was = 1;
  const at = {};
  while (b.cell > 0 && t < 999) {
    b.update(1 / 60, true);
    t += 1 / 60;
    const g = gives(b.cell);
    assert.ok(g <= was + 1e-9, 'it gets brighter by itself');
    was = g;
    for (const e of b.events.splice(0)) at[e] = (at[e] || 0) + 1;
  }
  assert.ok(Math.abs(t - LIFE) < 1, `${t} s`);
  assert.deepEqual(at, { low: 1, last: 1, empty: 1 });
  assert.equal(b.power, 0);
  return `${(t / 60).toFixed(1)} min`;
});

test('switched off it costs nothing; near its end it flickers and goes yellow', () => {
  let s = 11;
  const b = new Battery(() => (s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 600; i++) b.update(0.1, false);
  assert.equal(b.cell, 1);
  assert.equal(b.warm, 0);
  b.cell = 0.1;
  let dark = 0;
  for (let i = 0; i < 60 * 8; i++) {
    b.update(1 / 60, true);
    if (b.dip > 0) dark++;
  }
  assert.ok(dark > 5 && dark < 240, `${dark}`);
  assert.ok(b.warm > 0.6);
});

test('a new one: a moment without light, then all of it; the old one is kept if there is something in it', () => {
  const b = new Battery();
  assert.equal(b.swap(), false, 'a full one is not changed');
  b.cell = 0.4;
  assert.ok(b.swap() && !b.swap());
  let t = 0;
  while (b.changing > 0) {
    assert.equal(b.power, 0);
    b.update(1 / 60, true);
    t += 1 / 60;
  }
  assert.ok(Math.abs(t - SWAP) < 0.05);
  assert.deepEqual(b.events, ['open', 'in', 'done']);
  assert.ok(b.cell === 1 && b.spares.length === 1 && b.spares[0] === 0.4);
  b.cell = 0.01;
  b.swap();
  for (let i = 0; i < 200; i++) b.update(1 / 60, false);
  assert.ok(b.cell === 0.4 && !b.spares.length, 'an empty one is thrown away');
});

test('you carry a few, and are never left without any light for good', () => {
  const b = new Battery();
  let n = 0;
  while (b.take()) n++;
  assert.equal(b.spares.length, POCKET);
  assert.equal(n, POCKET - 1);
  b.spares = [0.2, 1, 1];
  assert.ok(b.take() && b.spares.length === POCKET, 'a full one for one that is nearly empty');
  b.spares = [];
  b.cell = 0;
  for (let i = 0; i < 60 * 9; i++) b.update(1 / 60, false);
  assert.ok(b.power > 0.05, 'left alone it has a last little bit');
  b.cell = 0;
  b.wake();
  assert.ok(b.cell > 0.8);
});

test('the suit holds your warmth in; low, some of it gets out; empty, all of it, and a new one hides you again', () => {
  const s = new Suit(() => 0.5);
  for (let i = 0; i < 60 * 1200; i++) s.update(1 / 60);
  assert.ok(Math.abs(s.cell - SUIT.floor) < 0.01 && s.heat === 0 && !s.events.length, 'it runs low before you know what it is');
  s.fail();
  assert.deepEqual(s.events.splice(0), ['empty']);
  let t = 0;
  while (s.heat < 1 && t < 20) {
    s.update(1 / 60);
    t += 1 / 60;
  }
  assert.ok(Math.abs(t - SUIT.out) < 0.1, `all of you is to be felt after ${t.toFixed(1)} s`);
  for (let i = 0; i < 60 * 30; i++) s.update(1 / 60);
  assert.equal(s.cell, 0, 'it comes back by itself');
  assert.ok(s.swap());
  t = 0;
  while (s.heat > 0 && t < 20) {
    s.update(1 / 60);
    t += 1 / 60;
  }
  assert.ok(t < SWAP + SUIT.hide + 0.2 && s.cell > 0.95 && !s.spares.length, `${t}`);
  // and this one has an end
  t = 0;
  let low = 0;
  while (s.cell > 0) {
    s.update(1 / 60);
    t += 1 / 60;
    if (s.cell < SUIT.low) low = Math.max(low, s.cell > 0.001 ? s.heat : 0);
    else assert.equal(s.heat, 0);
  }
  assert.ok(Math.abs(t - SUIT.life) < 4 && low > 0.35 && low < 0.5, `${t} s, ${low}`);
  s.fail();
  s.wake();
  assert.ok(s.cell > 0.8 && s.heat === 0, 'you wake up in the warm');
  return `${(SUIT.life / 60).toFixed(0)} min`;
});

test('the batteries others left: on dry flat stone, in sight of the way, never far to the next', () => {
  const N = {};
  const W = net.way;
  const at = [];
  for (const [x, y, z] of SPOTS) {
    const name = `${x}, ${y}, ${z}`;
    const d = c.ray(x, y + 0.6, z, 0, -1, 0, 3, 0);
    assert.ok(Math.abs(d - 0.6) < 0.04, `${name}: ${(d - 0.6).toFixed(2)} m over the ground`);
    c.normal(x, y + 0.05, z, N);
    assert.ok(N.y > 0.85, `${name}: on a slope`);
    assert.ok(!c.water.some((q) => y < q.y + 0.1 && Math.hypot(x - q.c[0], z - q.c[1]) < q.r), `${name}: in the water`);
    let best = [99];
    for (let i = 0; i < W.length / 3; i++) {
      const l = Math.hypot(W[i * 3] - x, W[i * 3 + 1] - y, W[i * 3 + 2] - z);
      if (l < best[0] && !c.blocked(W[i * 3], W[i * 3 + 1] + 1.5, W[i * 3 + 2], x, y + 0.2, z)) best = [l, i];
    }
    assert.ok(best[0] < 7, `${name}: ${best[0].toFixed(1)} m from the way`);
    at.push(c.rooms[c.roomAt(x, y + 1, z)].id);
  }
  for (const r of c.rooms.slice(1, c.last + 1)) assert.ok(at.includes(r.id), `none in ${r.id}`);
  // by chance, but never so that somebody is stuck: from each to the next less than a battery's time, slowly, even if every one lies as far off as it can
  const s = (k) => {
    let best = [99, 0];
    for (let i = 0; i < W.length / 3; i++) {
      const l = Math.hypot(W[i * 3] - SPOTS[k][0], W[i * 3 + 1] - SPOTS[k][1], W[i * 3 + 2] - SPOTS[k][2]);
      if (l < best[0]) best = [l, i];
    }
    return best[1];
  };
  const long = [0];
  for (let i = 1; i < W.length / 3; i++) long.push(long[i - 1] + Math.hypot(W[i * 3] - W[i * 3 - 3], W[i * 3 + 1] - W[i * 3 - 2], W[i * 3 + 2] - W[i * 3 - 1]));
  let worst = 0;
  const seen = new Set();
  for (let n = 0; n < 300; n++) {
    const now = few();
    assert.equal(now.length, SPOTS.length / 3);
    now.forEach((k) => seen.add(k));
    const way = [0, ...now.map((k) => long[s(k)]), long.at(-1)];
    for (let i = 1; i < way.length; i++) worst = Math.max(worst, way[i] - way[i - 1]);
    const rooms = now.map((k) => c.rooms.findIndex((r) => r.id === at[k]));
    for (let i = 1; i < rooms.length; i++) assert.ok(rooms[i] - rooms[i - 1] <= 2, `none between ${at[now[i - 1]]} and ${at[now[i]]}`);
  }
  assert.equal(seen.size, SPOTS.length, 'some place never has one');
  // ... and the suit's: one beside each from the grotto on, never in the same place as a torch's; after the first time it fails always another before this one is empty
  let gap = 0;
  const on = long[s(SPOTS.findIndex((q, i) => at[i] === 'crystal'))];
  for (let n = 0; n < 300; n++) {
    const now = few();
    const mine = suits(now);
    assert.equal(mine.length, 6);
    assert.ok(mine.every((k) => !now.includes(k) && now.some((q) => Math.floor(q / 3) === Math.floor(k / 3))));
    const way = [on, ...mine.map((k) => long[s(k)]).filter((l) => l > on), long.at(-1)];
    for (let i = 1; i < way.length; i++) gap = Math.max(gap, way[i] - way[i - 1]);
  }
  assert.ok(gap < SUIT.life * 0.6, `${gap.toFixed(0)} m without one for the suit`);
  const all = ((SPOTS.length / 3 + 2) * LIFE) / 60;
  assert.ok(all > 30 && all < 55);
  assert.ok(worst < LIFE * 0.75, `${worst.toFixed(0)} m without one`);
  return `${SPOTS.length / 3} of ${SPOTS.length} places, never more than ${worst.toFixed(0)} m apart, with the two you have light for ${all.toFixed(0)} min`;
});

test('the camps: on the ground, out of the water, in sight of the way, and not in it', () => {
  const W = net.way;
  let n = 0;
  for (const [id, { at: [x, y, z], things }] of Object.entries(CAMPS)) {
    const room = c.rooms.find((r) => r.id === id);
    assert.ok(room && c.roomAt(x, y + 1, z) === room.index, id);
    const seen = [];
    for (let i = 0; i < W.length / 3; i++) if (Math.hypot(W[i * 3] - x, W[i * 3 + 1] - y, W[i * 3 + 2] - z) < 12 && !c.blocked(W[i * 3], W[i * 3 + 1] + 1.5, W[i * 3 + 2], x, y + 0.35, z)) seen.push(i);
    assert.ok(seen.length > 2, `${id}: not seen from the way`);
    for (const [k, dx, dz] of things) {
      const d = c.ray(x + dx, y + 1, z + dz, 0, -1, 0, 3, 0) - 1;
      assert.ok(Math.abs(d) < 0.3, `${id}: the ground under the ${k} is ${d.toFixed(2)} m lower`);
      assert.ok(c.dist(x + dx, y - d + 0.45, z + dz) > 0.25, `${id}: the ${k} is in the rock`);
      assert.ok(!room.water || Math.hypot(x + dx - room.water.c[0], z + dz - room.water.c[1]) > room.water.r || y - d > room.water.y + 0.05, `${id}: the ${k} is in the water`);
      n++;
    }
  }
  assert.ok(CAMPS[NOTE.room].things[NOTE.on][0] === 'stool');
  return `${Object.keys(CAMPS).length}, ${n} things`;
});

// ---- the Mason

const HUNTS = ['crawl', 'crystal', 'throat', 'sump'];
const SEED = { sump: 3 }; // (by chance it takes more than a minute to come by there with the other)
const QUIET = new Set(['creature:step', 'creature:state', 'creature:phase', 'creature:retreat']);
/** somebody at a place of a room. lamp(m, t): is the torch on; walk(t): how fast he goes */
const play = (id, { seed = 3, secs = 60, lamp, each = () => {}, at, fps = 30 } = {}) => {
  const g = (c.rooms.find((q) => q.id === id) || c.rooms[0]).guide;
  const p = at || g[Math.floor(g.length / 2)];
  const b = { x: p[0], y: p[1] + 1.5, z: p[2], vx: 0, vy: 0, vz: 0, alive: true };
  const all = [];
  let t = 0;
  const m = new Mason(c, nav, diff, { emit: (e, o) => !QUIET.has(e) && all.push({ t, e: e.slice(9), hit: o.hit, d: m?.distance }), on() {} }, { seed });
  const R = { m, b, all, of: (e) => all.filter((q) => q.e === e), near: 99, hunted: 0, seen: 0, gone: 0 };
  let was = null;
  for (let i = 0; i < secs * fps; i++) {
    t = i / fps;
    m.setSight(true, lamp(m, t), false);
    m.setGaze(1, 0, 0);
    m.update(1 / fps, b, t);
    if (m.caughtPlayer) m.bit();
    if (m.about) R.near = Math.min(R.near, m.distance);
    if (m.inPlay) R.hunted++;
    const see = m.body.visible ? m.seenBy(b, 45) : 0;
    if (see) R.seen++;
    if (was && (was.see || see) && (m.body.visible ? was.on && m.state !== 'ATTACK' && Math.hypot(m.x - was.x, m.y - was.y, m.z - was.z) > 1.5 : was.see > 0)) R.gone++;
    if (m.body.visible && c.dist(m.x, m.y, m.z) < 0) R.inside = (R.inside || 0) + 1;
    was = { x: m.x, y: m.y, z: m.z, see, on: m.body.visible };
    if (each(m, t, b) === false) break;
  }
  return R;
};

for (const id of HUNTS)
  test(`${id}, torch off: it goes its way and does not notice you`, () => {
    let seen = 0;
    let near = 99;
    let passed = 0;
    for (const seed of [3, 8]) {
      const R = play(id, { seed, secs: 75, lamp: () => false });
      assert.equal(R.hunted, 0, 'it hunts in the dark');
      assert.equal(R.of('turn').length + R.of('attack').length + R.of('strike').length, 0);
      assert.equal(R.gone, 0, 'it was there and then it was not');
      assert.ok(!R.inside, 'its head went into the rock');
      assert.ok(R.near > 2, `it ran into you: ${R.near.toFixed(1)} m`);
      seen += R.seen / 30;
      near = Math.min(near, R.near);
      passed++;
    }
    assert.ok(seen > 6 && near < 24, `seen for ${seen.toFixed(0)} s, ${near.toFixed(0)} m at the nearest`);
    return `in view for ${(seen / passed).toFixed(0)} of 75 s, ${near.toFixed(0)} m at the nearest`;
  });

for (const id of HUNTS)
  test(`${id}, torch on: near you it stops, its head comes round to you, and it comes`, () => {
    let facing = 0;
    let where = 0;
    let turn = null;
    const R = play(id, {
      seed: SEED[id] || 5, secs: 110, lamp: () => true,
      each: (m, t, b) => {
        if (m.mark) {
          turn ||= t;
          const d = m.distance || 1;
          facing = ((b.x - m.x) * m.hx + (b.y - m.y) * m.hy + (b.z - m.z) * m.hz) / d;
          where = d;
          if (t - turn > 0.8) assert.ok(m.speed < 0.3, `it goes on walking: ${m.speed.toFixed(1)} m/s`);
        }
        return !m.caughtPlayer && !m._withdraw;
      },
    });
    const at = (e) => R.of(e)[0]?.t;
    assert.ok(turn && where <= MIND.near + 1, `it turned ${where.toFixed(0)} m away`);
    assert.ok(facing > 0.9, `it looks past you: ${facing.toFixed(2)}`);
    assert.equal(R.of('joint').length >= 3, true);
    assert.ok(Math.abs(at('hunt') - at('turn') - MIND.first) < 0.2, 'the first time it takes its time');
    const s = R.of('strike')[0]?.t;
    assert.ok(s - at('hunt') > 1.2 && s - at('hunt') < 14, `strikes ${(s - at('hunt')).toFixed(1)} s later`);
    return `${where.toFixed(0)} m away; strikes ${(s - at('turn')).toFixed(1)} s after it has stopped`;
  });

test('the light goes out while its head turns: it looks a moment longer, and goes on', () => {
  for (const id of HUNTS) {
    let out = false;
    const R = play(id, { seed: SEED[id] || 5, secs: 75, lamp: (m) => !(out ||= !!m.mark && m.mark.t > 1) });
    assert.ok(out, `${id}: it never turned`);
    assert.equal(R.hunted, 0, `${id}: it hunts all the same`);
    assert.equal(R.of('lose').length, 1);
    assert.equal(R.gone, 0);
  }
});

test('the light goes out while it hunts: it strikes at nothing, searches, and goes on', () => {
  const notes = [];
  for (const id of HUNTS) {
    let out = 0;
    let t0 = 0;
    const R = play(id, {
      seed: SEED[id] || 5, secs: 75,
      lamp: (m, t) => {
        if (!out && m.inPlay && m.distance < 10) out = t;
        return !out;
      },
      each: (m, t) => {
        if (out && !t0 && m.parade?.then === 'pass') t0 = t;
        return !(t0 && t > t0 + 12);
      },
    });
    assert.ok(out, `${id}: it never hunted`);
    assert.equal(R.of('strike').filter((q) => q.hit).length, 0, `${id}: it struck you in the dark`);
    assert.equal(R.of('sniff').length >= 1, true, `${id}: it does not search`);
    assert.ok(t0 && t0 - out < 12, `${id}: it does not go away`);
    assert.equal(R.gone, 0, `${id}: it was there and then it was not`);
    notes.push((t0 - out).toFixed(0));
  }
  return `gone on after ${notes.join(', ')} s`;
});

test('on and off does not save you: each time it goes on where it was', () => {
  const R = play('throat', { seed: 5, secs: 60, lamp: (m, t) => t % 1.2 < 0.8, each: (m) => !m.inPlay });
  assert.ok(R.of('hunt').length, 'it never comes');
});

test('too late is too late: once it has drawn back it strikes at where it saw you. If you have gone on, at nothing', () => {
  for (const go of [false, true]) {
    let out = false;
    const R = play('throat', {
      seed: 5, secs: 60,
      lamp: (m) => !(out ||= m.attack.phase === 'windup' && m.attack.windup - m.attack.t < 0.3),
      each: (m, t, b) => {
        if (out && go) b.z += 9 / 30;
        return !m.caughtPlayer && !(out && m.parade);
      },
    });
    assert.ok(out);
    assert.equal(R.of('strike').some((q) => q.hit), !go, go ? 'you had gone on' : 'you stood still');
  }
});

test('a flare is brighter than you: it turns to that, looks at it, and goes on', () => {
  let at = null;
  let near = 99;
  const R = play('throat', {
    seed: 3, secs: 60, lamp: () => false,
    each: (m, t, b) => {
      if (!at && m.calm && m.distance < 18 && t > 7) {
        at = { x: m.x + (b.x - m.x) * 0.3, y: m.y + (b.y - m.y) * 0.3, z: m.z + (b.z - m.z) * 0.3 };
        assert.ok(m.distract(at.x, at.y, at.z, { duration: 9, strength: 1 }));
      }
      if (at) near = Math.min(near, Math.hypot(m.x - at.x, m.y - at.y, m.z - at.z));
    },
  });
  assert.ok(at && near < 6, `${near.toFixed(1)} m from it`);
  assert.equal(R.hunted, 0);
  assert.ok(R.of('sniff').length);
});

test('the suit is out, and no light: it feels you from further away than it would see a torch, turns, and comes', () => {
  const notes = [];
  for (const id of HUNTS) {
    let where = 0;
    const R = play(id, {
      seed: SEED[id] || 5, secs: 110, lamp: (m) => ((m.light = false), (m.heat = 1), true),
      each: (m) => {
        if (m.mark) where ||= m.distance;
        return !m.caughtPlayer && !m._withdraw;
      },
    });
    assert.ok(R.of('turn').length && R.of('hunt').length, `${id}: it does not feel you`);
    notes.push(where.toFixed(0));
  }
  assert.ok(Math.max(...notes) > MIND.near, notes.join(', '));
  return `${notes.join(', ')} m away`;
});

test('the suit runs low: its head begins to turn, it looks, and goes on; a torch now, and it comes', () => {
  for (const torch of [false, true]) {
    let turned = 0;
    const R = play('throat', {
      seed: 5, secs: 60,
      lamp: (m, t) => {
        if (m.mark) turned ||= t;
        m.light = torch && turned > 0 && t > turned + 1.2;
        m.heat = 0.3;
        return m.light;
      },
      each: (m) => !m.inPlay,
    });
    assert.ok(turned, 'it minds nothing');
    assert.equal(R.of('hunt').length, +torch, torch ? 'it does not mind the torch' : 'it hunts a little warmth');
    if (!torch) assert.ok(R.of('lose').length >= 1);
  }
});

test('the eye on your screen says what it knows: shut, half when it turns, wide open when it comes, and it takes a while to forget', () => {
  const seen = { calm: 0, turn: [1, 0], hunt: 0, after: 1 };
  let hunted = 0;
  let out = 0;
  play('throat', {
    seed: 5, secs: 75, lamp: (m, t) => !(out ||= m.inPlay && m.wary > 0.99 && t),
    each: (m, t) => {
      assert.ok(m.wary >= 0 && m.wary <= 1);
      if (m.calm && !m.sure && !hunted) seen.calm = Math.max(seen.calm, m.wary);
      if (m.mark?.t > 0.4) seen.turn = [Math.min(seen.turn[0], m.wary), Math.max(seen.turn[1], m.wary)];
      if (m.inPlay) ((hunted ||= t), (seen.hunt = Math.max(seen.hunt, m.wary)));
      if (out && t > out + 1 && m.parade) seen.after = Math.min(seen.after, m.wary);
    },
  });
  assert.ok(seen.calm < 0.45 && seen.turn[0] > 0.45 && seen.turn[1] > 0.9 && seen.hunt === 1 && seen.after === 0, JSON.stringify(seen));
  const R = play('crystal', { secs: 60, lamp: () => false, each: (m) => assert.equal(m.wary, 0) });
  assert.ok(R.near < 30);
});

test('where it does not live it does not come, torch or no torch', () => {
  for (const id of ['mouth', 'choke', 'dripstone', 'camp']) {
    const R = play(id, { secs: 40, lamp: () => true });
    assert.equal(R.hunted + R.seen, 0, id);
  }
});

test('the two times it crosses the rock before you: with a light, and near, it turns as well', () => {
  const g = c.rooms.find((q) => q.id === 'pitch').guide[3];
  for (const lit of [true, false]) {
    let went = false;
    const R = play('pitch', {
      at: g, seed: 5, secs: 50, lamp: () => lit,
      each: (m, t, b) => {
        for (let a = 0; a < 24 && !went && t > 0.1; a++) went = m.passNear(b, { x: Math.sin(a), y: 0, z: Math.cos(a) }, 5);
        m.beam = true; // (you look at it)
        return !m.caughtPlayer;
      },
    });
    assert.ok(went);
    assert.equal(R.of('hunt').length > 0, lit, lit ? 'it does not mind your light' : 'it hunts in the dark');
  }
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
