#!/usr/bin/env node
/* LOOSE_OBJECTS.md: things with a weight (sim/loose3d.js), the Mason that throws them (sim/masonThrow.js), where they lie (data/loose-objects.js).
 *   node tools/abyssal-tether-3d/tests/physics/loose.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
const SRC = new URL('../../../../public/abyssal-tether-3d/src/', import.meta.url);
const { Loose3D, LOOSE } = await import(new URL('sim/loose3d.js', SRC));
const { LOOSE_KINDS } = await import(new URL('sim/looseKinds.js', SRC));
const { MasonThrow, THROW } = await import(new URL('sim/masonThrow.js', SRC));
const { Tethers3D } = await import(new URL('sim/tethers3d.js', SRC));
const { Level3D } = await import(new URL('sim/level3d.js', SRC));
const { LEVEL_DATA_3D } = await import(new URL('data/level-data-3d.js', SRC));
const { LEVEL_DATA_CH2 } = await import(new URL('data/chapter2-data.js', SRC));

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log('ok   ' + name);
};
const box = (minX, minY, minZ, maxX, maxY, maxZ) => ({ minX, minY, minZ, maxX, maxY, maxZ, active: true, kind: 'stone' });
const FLOOR = [box(-12, -1, -12, 0, 0, 12), box(0, -1, -12, 12, 0, 12), box(12, -1, -12, 13, 9, 12)];
const world = (solids) => ({
  solids,
  querySolids(a, b, c, d, e, f, o) {
    o.length = 0;
    for (const s of solids) if (s.minX < d && s.maxX > a && s.minY < e && s.maxY > b && s.minZ < f && s.maxZ > c) o.push(s);
    return o;
  },
  segmentBlocked: () => false,
  surfaceTarget: () => null,
});
const you = (o = {}) => ({ x: 0, y: 0.4, z: 11, vx: 0, vy: 0, vz: 0, alive: true, creature: null, ...o });
const busOf = () => {
  const log = [];
  return { log, emit: (t, p) => log.push([t, { ...p }]), on() {} };
};
const make = (rows, solids = FLOOR) => {
  const bus = busOf();
  const L = new Loose3D(bus);
  L.load(world(solids), rows);
  return { L, bus };
};
const run = (L, s, ctx = you(), each) => {
  for (let i = 0; i < Math.round(s * 72); i++) {
    if (each) each(1 / 72, i);
    L.step(1 / 72, ctx);
  }
};
const lowest = (b) => {
  let y = Infinity;
  for (let i = 0; i < b.hull.length; i += 3) y = Math.min(y, b.y + b.R[3] * b.hull[i] + b.R[4] * b.hull[i + 1] + b.R[5] * b.hull[i + 2]);
  return y;
};

test('every kind falls, comes to rest on the floor and sleeps', () => {
  for (const k of Object.keys(LOOSE_KINDS)) {
    const { L, bus } = make([[k, -3, 2.5, 0, 0.7, 0.5]]);
    const b = L.list[0];
    b.wake();
    run(L, 14);
    assert.ok(b.asleep, `${k} never rests`);
    assert.ok(Math.abs(lowest(b)) < 0.035, `${k} lies ${lowest(b).toFixed(3)} m above the floor`);
    assert.ok(bus.log.some((e) => e[0] === 'loose:hit' && e[1].speed > 4), `${k} makes no sound`);
  }
});

test('what lies still costs nothing; a floor that gives way wakes it', () => {
  const s = [box(-3, -1, -3, 3, 0, 3)];
  const { L } = make([['crate', 0, 0.27, 0, 0, 0]], s);
  L.list[0].wake();
  run(L, 2, you({ z: 8 }));
  assert.ok(L.list[0].asleep);
  const rev = L.list[0].rev;
  run(L, 1, you({ z: 8 }));
  assert.equal(L.list[0].rev, rev);
  assert.equal(L.stats.awake, 0);
  s[0].active = false;
  run(L, 1, you({ z: 8 }));
  assert.ok(L.list[0].y < -2, 'it hangs in the air');
});

test('a stack stands; a drum on its side rolls, a crate does not', () => {
  const { L } = make([['crate', -3, 0.27, 0, 0, 0], ['long', -3, 0.77, 0, 0.1, 0], ['keg', -3, 1.28, 0, 0, 0]]);
  L.list.forEach((b) => b.wake());
  run(L, 5);
  assert.ok(L.list.every((b) => b.asleep));
  assert.ok(L.list[2].y > 1.2 && Math.hypot(L.list[2].x + 3, L.list[2].z) < 0.1);
  const roll = (k, pitch) => {
    const { L: M } = make([[k, -8, pitch ? 0.385 : 0.28, 0, 0, pitch]]);
    const b = M.list[0];
    b.wake();
    b.vz = 0;
    b.vx = 0;
    M.knock(0, b.x, b.y, b.z, 0, 0, b.k.kg * 3);
    run(M, 3);
    return Math.abs(b.z);
  };
  // (laid over about x its axis points along z: it rolls along x)
  const { L: B } = make([['barrel', -8, 0.385, 0, 0, 1.57]]);
  const b = B.list[0];
  b.wake();
  b.vx = 3;
  run(B, 2);
  assert.ok(b.x > -5.4, `the barrel stops after ${(b.x + 8).toFixed(2)} m`);
  assert.ok(roll('crate', 0) < 1.4);
});

test('nothing goes through a wall or the floor, however fast', () => {
  for (const [vx, vy] of [[27, 0], [18, -20], [26, 6]]) for (const k of ['keg', 'crate', 'bigblock', 'bucket']) {
    const { L } = make([[k, 6, 2, 0, 0.3, 0]]);
    L.throwBody(0, vx, vy, 0, 'you');
    run(L, 4);
    const b = L.list[0];
    assert.ok(b.x < 12.05 && b.y > 0.1, `${k} at ${vx}, ${vy}: ends at ${b.x.toFixed(2)}, ${b.y.toFixed(2)}`);
  }
});

test('you walk it aside; it does not hold you up or throw you', () => {
  const { L } = make([['barrel', -4, 0.44, 0, 0, 0]]);
  const p = you({ x: -6, z: 0.05, vx: 2.6 });
  run(L, 2, p, (dt) => (p.x += 2.6 * dt));
  const b = L.list[0];
  assert.ok(Math.hypot(b.x - p.x, b.z - p.z) > 0.55, 'you stand in it');
  assert.ok(Math.hypot(b.x + 4, b.z) < 9 && b.y < 1);
});

test('a blast throws them away from it, light ones farther; a round tips a stool', () => {
  const { L } = make([['case', -4, 0.18, 0, 0, 0], ['bigblock', -6, 0.24, 0, 0, 0], ['stool', 6, 0.23, 0, 0, 0]]);
  assert.equal(L.blast(-5, 0.1, 0, 7, 15), 2);
  run(L, 3);
  assert.ok(L.list[0].x > -2.8 && L.list[1].x < -6.1);
  assert.ok(L.list[0].x + 4 > -(L.list[1].x + 6));
  const h = {};
  const id = L.raycast(0, 0.35, 0, 1, 0, 0, 40, h);
  assert.equal(id, 2);
  assert.ok(Math.abs(h.x - (6 - 0.21)) < 0.03 && h.nx === -1);
  L.knock(id, h.x, h.y, h.z, 34, 8, 0);
  run(L, 2);
  assert.ok(L.list[2].x > 6.8);
});

test('a tether hauls a crate to a wall ring; two crates to each other', () => {
  const { L, bus } = make([['crate', -6, 0.27, 0, 0, 0], ['barrel', 2, 0.44, 3, 0, 0], ['drum', 6, 0.44, 3, 0, 0]]);
  const T = new Tethers3D(bus);
  T.level = L.level;
  T.loose = L;
  const tie = (ray, ray2) => {
    T.wait = 0;
    assert.equal(T.press(ray), '');
    T.aim(ray2);
    assert.ok(T.release());
  };
  T.level.surfaceTarget = (ox, oy, oz, dx) => (dx > 0.9 ? { t: 12 - ox, x: 12, y: oy, z: oz, nx: -1, ny: 0, nz: 0 } : null);
  tie({ ox: -6, oy: 3, oz: 0, dx: 0, dy: -1, dz: 0 }, { ox: 0, oy: 1, oz: 0, dx: 1, dy: 0, dz: 0 });
  const p = you({ x: 0, z: -9 });
  run(L, 3.4, p, (dt) => T.update(dt, true));
  assert.ok(L.list[0].x > 8, `the crate came to ${L.list[0].x.toFixed(2)}`);
  T.cut();
  tie({ ox: 2, oy: 4, oz: 3, dx: 0, dy: -1, dz: 0 }, { ox: 6, oy: 4, oz: 3, dx: 0, dy: -1, dz: 0 });
  run(L, 2.5, p, (dt) => T.update(dt, true));
  assert.ok(Math.hypot(L.list[1].x - L.list[2].x, L.list[1].z - L.list[2].z) < 1.9, 'they did not come together');
});

const mason = (x, y, z, o = {}) => {
  const spine = new Float32Array(36 * 3);
  for (let i = 0; i < 36; i++) spine.set([x - i * 0.9, y, z], i * 3);
  return { active: true, inPlay: true, lethal: true, bound: false, x, y, z, deep: 0.5, _scale: 1, body: { spine, scale: new Float32Array(36).fill(1), visible: true }, attack: {}, pattern: {}, ...o };
};

test('flung hard into the Mason it hurts it; merely lying there it is only pushed aside', () => {
  const { L, bus } = make([['barrel', 2, 0.6, 0, 0, 0], ['crate', -5, 0.27, 0.4, 0, 0]]);
  const c = mason(-4, 0.8, 0);
  L.throwBody(0, -13, 2, 0, 'you');
  run(L, 1.2, you({ creature: c }));
  const hits = bus.log.filter((e) => e[0] === 'loose:mason');
  assert.equal(hits.length, 1);
  assert.ok(hits[0][1].speed > 8 && hits[0][1].kind === 'barrel');
  assert.ok(Math.hypot(L.list[1].x + 5, L.list[1].z - 0.4) > 0.3, 'the crate stands in the Mason');
});

test('the Mason lifts what is near, warns, and throws it where you are; step aside and it misses', () => {
  const go = (step, diff = 'normal') => {
    const { L, bus } = make([['crate', -7, 0.27, 1.5, 0, 0], ['bucket', -8, 0.3, 0, 0, 0]]);
    const M = new MasonThrow(bus);
    const c = mason(-8, 1.6, 0);
    const p = you({ x: 6, z: 0, grounded: true, creature: c });
    let seen = false;
    run(L, THROW.first + 5, p, (dt) => {
      M.update(dt, { creature: c, loose: L, level: L.level, player: p, diff });
      if (c.throwing) seen = true;
      if (step && M.stats.throws) p.z += 4 * dt;
    });
    return { bus, M, c, seen };
  };
  const a = go(false);
  assert.deepEqual([a.M.stats.lifts, a.M.stats.throws], [1, 1]);
  assert.ok(a.seen && a.c.throwing === null);
  const kinds = a.bus.log.filter((e) => /^mason:/.test(e[0])).map((e) => [e[0], e[1].kind]);
  assert.deepEqual(kinds, [['mason:lift', 'crate'], ['mason:throw', 'crate']], 'not the bucket: too light');
  assert.equal(a.bus.log.filter((e) => e[0] === 'loose:player').length, 1);
  assert.ok(THROW.lift + THROW.aim >= 1.2, 'time to see it coming');
  const b = go(true);
  assert.equal(b.M.stats.throws, 1);
  assert.equal(b.bus.log.filter((e) => e[0] === 'loose:player').length, 0);
});

test('it throws nothing while bound, wounded, scripted or beside you, and lets go when it is bound', () => {
  for (const o of [{ bound: true }, { frightened: 3 }, { scriptedNow: true }, { lethal: false }, { inPlay: false }]) {
    const { L, bus } = make([['crate', -7, 0.27, 1.5, 0, 0]]);
    const M = new MasonThrow(bus);
    const c = mason(-8, 1.6, 0, o);
    const p = you({ x: 6, z: 0 });
    run(L, 12, p, (dt) => M.update(dt, { creature: c, loose: L, level: L.level, player: p, diff: 'abyss' }));
    assert.equal(M.stats.lifts, 0, JSON.stringify(o));
  }
  const { L, bus } = make([['crate', -7, 0.27, 1.5, 0, 0]]);
  const M = new MasonThrow(bus);
  const c = mason(-8, 1.6, 0);
  const p = you({ x: 6, z: 0 });
  run(L, 12, p, (dt) => {
    M.update(dt, { creature: c, loose: L, level: L.level, player: p, diff: 'normal' });
    if (M.phase) c.bound = true;
  });
  assert.deepEqual([M.stats.lifts, M.stats.throws, M.stats.drops], [1, 0, 1]);
  assert.ok(!L.list[0].gripped && L.list[0].asleep, 'it fell');
});

test('the levels: what lies there stands on its floor, clear of stone, and stays where it is put', () => {
  for (const [name, data] of [['chapter 1', LEVEL_DATA_3D], ['chapter 2', LEVEL_DATA_CH2]]) {
    const level = new Level3D(data, 'normal');
    assert.ok(level.loose.length > 150 && level.loose.length < 420, `${name}: ${level.loose.length}`);
    const L = new Loose3D(null);
    L.load(level, level.loose);
    for (const b of L.list) assert.ok(!level.pointInSolid(b.x, b.y, b.z), `${name}: ${b.kind} at ${b.x}, ${b.y}, ${b.z} is in stone`);
    let worst = 0;
    const seen = new Set();
    for (const a of L.list) {
      if (seen.has(a.id)) continue;
      const near = L.list.filter((b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) < 20 && !seen.has(b.id));
      near.forEach((b) => (seen.add(b.id), b.wake()));
      run(L, 1.5, { x: a.x, y: a.y, z: a.z, vx: 0, vy: 0, vz: 0, alive: false, creature: null });
      for (const b of near) {
        const d = Math.hypot(b.x - b.home[1], b.y - b.home[2], b.z - b.home[3]);
        worst = Math.max(worst, d);
        assert.ok(d < 0.7, `${name}: ${b.kind} at ${b.home.slice(1, 4)} moves ${d.toFixed(2)} m by itself`);
      }
    }
    console.log(`     ${name}: ${level.loose.length} things, the least steady settles ${worst.toFixed(2)} m`);
  }
});

test('the models are there, two levels of detail each, small', async () => {
  const buf = fs.readFileSync(new URL('../assets/models/loose.bin', SRC));
  const h = JSON.parse(buf.subarray(8, 8 + buf.readUInt32LE(4)).toString());
  for (const k of Object.keys(LOOSE_KINDS)) assert.ok(h.kinds[k] && h.kinds[k].length === 2 && h.kinds[k][0][3] / 3 <= 640, k);
  assert.ok(buf.length < 400000);
  assert.ok(LOOSE.range <= 40);
});

console.log(`loose: ${n} tests passed`);
