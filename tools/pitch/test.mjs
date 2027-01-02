/** PITCH - the checks: node tools/pitch/test.mjs (about ten seconds, no browser) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { P, Player, wakes } from '../../public/pitch/src/player.js';
import { BOLT, CaveMason, CaveNav, HABITS, SIZE } from '../../public/pitch/src/mason-sim.js';
import { descend } from './bot.mjs';
import { loadCave, loadNav, readKit, readPack, readShapes } from './node-cave.mjs';
import { gait } from '../../public/pitch/src/crawl.js';
import { shape, round, WAYS, REACH } from '../../public/pitch/src/ears.js';
import { Parcels, Runoff } from '../../public/pitch/src/water-sim.js';
import { GRADE, TONE } from '../../public/pitch/src/grade.js';
import { Sound } from '../../public/pitch/src/sound.js';
import { Shake } from '../../public/pitch/src/shake.js';
import { Fear, GESTURES, rotate } from '../../public/pitch/src/mason-fear.js';
import { Appendages } from '../../public/abyssal-tether-3d/src/render/mason/masonAppendages.js';
import { blockScales, computeFrames } from '../../public/abyssal-tether-3d/src/render/mason/masonPose.js';
import { CaveLegs, LONG, pace } from '../../public/pitch/src/mason-legs.js';
import { MeshoptDecoder } from '../../public/abyssal-tether-3d/vendor/three/addons/libs/meshopt_decoder.module.js';

// (the page finds three by its import map; node has to be told)
registerHooks({ resolve: (name, ctx, next) => (name === 'three' ? { url: new URL('../../public/abyssal-tether-3d/vendor/three/three.module.min.js', import.meta.url).href, shortCircuit: true } : next(name, ctx)) });
const THREE = await import('three');
const { RUN, SHORE, Crowd, End } = await import('../../public/pitch/src/end.js');
const { open } = await import('../../public/pitch/src/load.js');

const c = loadCave();
const bare = loadCave(true); // (its walls alone, without the scanned rocks before them)

const WIDE = Number(/export const WIDE = ([\d.]+)/.exec(fs.readFileSync(new URL('../../public/pitch/src/lots.js', import.meta.url), 'utf8'))[1]);
const net = loadNav();
const nav = CaveNav.from(c, net);
const none = { fx: 0, fz: 0 };
const diff = { key: 'normal', creature: { enabled: true, speed: 0.92, aggression: 1, staminaDrain: 1, staminaRegen: 1, killRadius: 2.2 } };
let failed = 0;
await MeshoptDecoder.ready;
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
const random = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

test('ten rooms, and two for the end, each below the one before, each with its mesh', () => {
  assert.equal(c.rooms.length, 12);
  let all = 0;
  for (const [i, r] of c.rooms.entries()) {
    if (i) assert.ok(r.guide[0][1] < c.rooms[i - 1].guide[0][1], r.id);
    const m = readPack(`rooms/${r.id}`);
    const T = m.head.chunks.reduce((a, k) => a + k[1], 0) / 3;
    all += T;
    assert.ok(T > 20000 && T < 400000, `${r.id}: ${T} triangles`);
  }
  return `${(all / 1e6).toFixed(2)} million triangles, without the rocks`;
});

test('start and exit are in the open', () => {
  const p = new Player(c);
  const W = wakes(c);
  for (const [k, r] of c.rooms.slice(0, c.last + 1).entries()) {
    p.place(...W[k]);
    assert.equal(c.roomAt(p.x, p.y + 1, p.z), k, `${r.id}: wakes in another room`);
    for (let i = 0; i < 90; i++) p.update(1 / 60, none);
    assert.ok(c.dist(p.x, p.y + 0.9, p.z) > 0.25 && p.ground && p.health === 100, `${r.id}: a bad place to wake`);
  }
  assert.ok(c.dist(c.goal[0], c.goal[1] + 1, c.goal[2]) > 0.3);
  assert.ok(c.spawn[1] - c.goal[1] > 240);
});

test('the download stays small', () => {
  const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? size(`${d}/${e.name}`) : fs.statSync(`${d}/${e.name}`).size), 0);
  const mb = size(new URL('../../public/pitch', import.meta.url).pathname) / 2 ** 20; // (a screen and a headset load the same cave)
  assert.ok(mb < 130, `${mb.toFixed(1)} MB`);
  // what one waits for: the pictures, the first two rooms, the shape of it all (the large pictures come later, and only on a strong computer; the other rooms on the way)
  const of = (f) => fs.statSync(new URL(`../../public/pitch/${f}`, import.meta.url)).size / 2 ** 20;
  const tex = fs.readdirSync(new URL('../../public/pitch/assets/tex', import.meta.url)).filter((f) => !/2\.ktx2$/.test(f));
  const first = [...tex.map((f) => `assets/tex/${f}`), ...['field', 'nav', 'kit', 'rooms/mouth', 'rooms/choke', 'kit/mouth', 'kit/choke'].map((f) => `data/${f}.bin.gz`)].reduce((a, f) => a + of(f), 0);
  assert.ok(first < 58, `${first.toFixed(1)} MB before one can start`);
  return `${mb.toFixed(1)} MB in all, ${first.toFixed(1)} MB before one can start`;
});

/** some corners of the skin, [ground, walls and roof]: how far they are from the walls as the field knows them, 95 % of them no further than this */
const way = Array.from({ length: net.way.length / 3 }, (_, i) => net.way.slice(i * 3, i * 3 + 3));
const away = ({ min, max }, bytes, ix, chunks, every) => {
  const p = new Uint16Array(bytes.buffer);
  const up = new Int8Array(bytes.buffer);
  const l = [[], []];
  for (const q of chunks)
    for (let i = q[0]; i < q[0] + q[1]; i += every) {
      const v = ix[i];
      if (bytes[v * 20 + 6]) continue;
      const at = [0, 1, 2].map((a) => min[a] + (p[v * 10 + a] / 65535) * (max[a] - min[a]));
      const ground = up[v * 20 + 9] > 100;
      if (ground && c.dist(...at) < -0.12) continue; // (a rock lies on it)
      if (ground && !way.some((w) => Math.hypot(w[0] - at[0], w[2] - at[2]) < 1.2 && Math.abs(w[1] - at[1]) < 2)) continue; // (the ground is where one walks; elsewhere it is a ledge behind the rocks)
      l[ground ? 0 : 1].push(Math.abs(bare.dist(...at)));
    }
  return l.map((o) => o.sort((a, b) => a - b)[Math.floor(o.length * 0.95)] ?? 0);
};

test('the rooms: light, whole, and the same rock one bumps into', () => {
  const most = [0, 0, 0];
  const off = [-9, -9];
  for (const r of c.rooms) {
    const m = readPack(`rooms/${r.id}`);
    const { verts: n, index, chunks } = m.head;
    const v = new Uint8Array(n * 20);
    const ix = new Uint32Array(index);
    MeshoptDecoder.decodeVertexBuffer(v, n, 20, m.at('v', Uint8Array));
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ix.buffer), index, 4, m.at('i', Uint8Array));
    for (let i = 0; i < index; i++) if (ix[i] >= n) assert.fail(`${r.id}: a corner that is not there`);
    const T = [1, 8, 10].map((k) => chunks.reduce((a, q) => a + q[k], 0) / 3);
    T.forEach((t, k) => (most[k] = Math.max(most[k], t)));
    assert.ok(T[0] > 3e4 && T[0] < 2.9e5 && T[1] < T[0] * 0.8 && T[2] < T[1] * 0.8, `${r.id}: ${T}`);
    for (const q of chunks) for (const [a, b] of [[0, 1], [7, 8], [9, 10]]) assert.ok(q[1] > 0 && q[a] + q[b] <= index, `${r.id}: a cell outside its list`);
    away(m.head, v, ix, chunks.filter((q) => !q[6]), 30).forEach((d, k) => (off[k] = Math.max(off[k], d)));
  }
  const cm = off.map((d) => (d * 100).toFixed(1));
  assert.ok(off[0] < 0.2 && off[1] < 0.56, `the ground ${cm[0]} cm, the walls ${cm[1]} cm from where one bumps into them`); // (the walls step back, sink.py: before them stand the rocks)
  const t = readPack('rooms/things');
  const l = t.at('i', Uint32Array);
  for (const [k, [a, b, n]] of Object.entries(t.head.parts)) for (let i = a; i < a + b; i++) if (l[i] >= n) assert.fail(`${k}: a corner that is not there`);
  return `at most ${most.map((x) => `${(x / 1e3).toFixed(0)}k`).join(' / ')} triangles near / further / far; the ground ${cm[0]} cm and the walls behind the rocks ${cm[1]} cm off`;
});

test('the scanned rocks: all there, whole, solid, out of the way, and from everywhere it is known which of them one can see', () => {
  const shapes = readShapes();
  assert.equal(shapes.length, 31);
  for (const s of shapes) {
    assert.ok(s.lods.every((l, k) => l.length && (!k || l.length < s.lods[k - 1].length * 0.6)), `${s.name}: ${s.lods.map((l) => l.length / 3)}`);
    for (const l of s.lods) for (const v of l) for (const x of s.p(v)) assert.ok(Math.abs(x) <= 0.62, s.name);
  }
  let all = 0;
  const out = [];
  const way = net.way;
  for (const [no, r] of c.rooms.entries()) {
    const k = readKit(r.id);
    all += k.rocks.length;
    assert.ok(k.rocks.length > 1000 && k.rocks.length < 7000, `${r.id}: ${k.rocks.length} rocks`);
    assert.ok(k.cells > 100 && k.left === 0, `${r.id}: nobody knows what is seen from where (${k.cells} cells, ${k.left} bytes too many)`);
    const skin = (i) => (c.rooms[i] ? readPack(`rooms/${c.rooms[i].id}`).head.chunks.length : 0);
    const have = [no - 1, no, no + 1].flatMap((i) => (c.rooms[i] ? [readKit(c.rooms[i].id).rocks.length, skin(i)] : [0, 0]));
    assert.ok(k.parts.every((p, i) => p === have[i]), `${r.id}: made for other rocks: ${k.parts} and there are ${have}`);
    k.rocks.forEach((q, i) => {
      const s = shapes[q.shape];
      const l = s.lods[2];
      for (let j = (i * 7) % 5; j < l.length; j += 23) {
        const p = q.out(s.p(l[j]));
        const d = c.dist(...p);
        out.push(d);
      }
    });
  }
  out.sort((a, b) => a - b);
  const hang = out[Math.floor(out.length * 0.98)];
  assert.ok(hang < 0.16, `some of a rock stands ${hang.toFixed(2)} m before what one can touch`);
  let close = 9;
  for (let i = 0; i < way.length; i += 3) close = Math.min(close, c.dist(way[i], way[i + 1], way[i + 2]));
  assert.ok(close > 0.55, `a rock in the way: ${close.toFixed(2)} m`);
  return `${all} rocks out of ${shapes.length} scans; 98 % of them no more than ${(hang * 100).toFixed(0)} cm before what one touches; on the way never less than ${close.toFixed(2)} m from any`;
});

test('the main menu of The Lantern leads here, and back', () => {
  const read = (f) => fs.readFileSync(new URL(`../../public/${f}`, import.meta.url), 'utf8');
  const there = read('abyssal-tether-3d/src/ui/ui3d.js');
  assert.match(there, /data-action="cave"/);
  for (const [text, from] of [[there, 'abyssal-tether-3d'], [read('pitch/src/main.js'), 'pitch']]) {
    const to = text.match(/location\.assign\(new URL\('([^']+)'/)[1];
    assert.ok(fs.existsSync(new URL(`../../public/${from}/${to}`, import.meta.url)), to);
  }
});

test('the way down can be played from top to bottom, without dying and without getting stuck', () => {
  const r = descend(c, net.way);
  assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
  assert.equal(r.deaths + r.stuck.length, 0, JSON.stringify(r));
  assert.equal(Object.keys(r.rooms).length, 10);
  return `${r.t.toFixed(0)} s for a robot, ${r.hooks} hooks`;
});

test('whatever you do, you are never inside the rock', () => {
  const R = random(7);
  let worst = 9;
  for (const r of c.rooms)
    for (let n = 0; n < 4; n++) {
      const g = r.guide[Math.floor(R() * r.guide.length)];
      const p = new Player(c);
      p.place(g[0], g[1] + 0.4, g[2]);
      const i = { ...none };
      for (let f = 0; f < 900; f++) {
        if (f % 25 === 0) Object.assign(i, { fx: R() * 2 - 0.6, fz: R() * 2 - 1, run: R() > 0.5, jump: R() > 0.7, up: R() > 0.6, down: R() > 0.7, grip: R() > 0.6, crouch: R() > 0.8 });
        if (f % 40 === 0) {
          p.yaw = R() * 6.28;
          p.pitch = R() * 2.6 - 1.2;
          p.fire();
        }
        p.update(1 / 60, i);
        p.health = 100;
        assert.ok(Number.isFinite(p.x + p.y + p.z + p.vx), `${r.id}: broken numbers`);
        worst = Math.min(worst, c.dist(p.x, p.y + p.h * 0.5, p.z));
      }
    }
  assert.ok(worst > 0.05, `${worst.toFixed(2)} m from the rock at worst`);
  return `never nearer than ${worst.toFixed(2)} m`;
});

test('a step down does not hurt, a long fall does', () => {
  const fall = (h) => {
    const flat = Object.create(c, { dist: { value: (x, y) => y }, normal: { value: (x, y, z, o) => ((o.x = o.z = 0), (o.y = 1), y) }, ray: { value: (x, y, z, dx, dy) => (dy < 0 ? y / -dy : Infinity) }, water: { value: [] } });
    const p = new Player(flat);
    p.y = h;
    for (let i = 0; i < 400; i++) p.update(1 / 60, none);
    return p.health;
  };
  assert.equal(fall(3.5), 100);
  assert.ok(fall(8) < 100 && fall(8) > 10, `8 m: ${fall(8)}`);
  assert.equal(fall(20), 0);
  return `8 m leaves ${fall(8).toFixed(0)}`;
});

test('pressed for a moment the launcher throws near, held it throws far; what it does not reach comes back; both are heard', () => {
  const go = (d, held) => {
    // a floor, and a wall d metres off
    const hall = Object.create(c, { dist: { value: (x, y) => y }, normal: { value: (x, y, z, o) => ((o.x = o.z = 0), (o.y = 1), y) }, ray: { value: (x, y, z, dx, dy, dz, far = 99) => (dy < -0.5 ? y / -dy : d < far ? d : Infinity) }, water: { value: [] } });
    const p = new Player(hall);
    p.y = 0.3;
    const heard = [];
    p.trigger(true, true, 0);
    for (let t = 0; t < held; t += 1 / 60) {
      p.trigger(false, true, 1 / 60);
      p.update(1 / 60, none);
      heard.push(...p.events.map((e) => e.t));
    }
    p.trigger(false, false, 1 / 60);
    p.update(1 / 60, none);
    const e = p.events.find((q) => q.t === 'throw');
    return { hit: !!p.hook?.hit, k: e?.k, heard, v: p.hook?.v };
  };
  const tap = go(10, 0.05);
  const far = go(25, 0.05);
  const half = go(25, 0.5);
  const full = go(25, 1.4);
  assert(tap.hit && tap.k === 0, 'a tap reaches 10 m');
  assert(!far.hit && !half.hit && full.hit && full.k === 1, 'for 25 m it has to be held to the end');
  assert(half.k > 0.2 && half.k < 0.6 && full.v > tap.v * 1.5, 'the harder, the faster');
  assert(!go(P.reach + 3, 1.4).hit, 'no further than the rope');
  assert(full.heard.includes('draw') && full.heard.filter((t) => t === 'full').length === 1, 'you hear it being pulled, and when it is full');
  return `${P.near} m, held ${(P.tap + P.draw).toFixed(1)} s: ${P.reach} m`;
});

test('the Mason can reach every room', () => {
  assert.equal(nav.regions, 1);
  const per = c.rooms.map(() => 0);
  for (let i = 0; i < nav.count; i++) per[c.roomAt(nav.px[i], nav.py[i], nav.pz[i])]++;
  assert.ok(Math.min(...per.slice(0, c.last + 1)) > 40, per.join(' '));
  return `${nav.count} places`;
});

test('the end: the river carries you through open water, and you wake up on dry stone, among others', () => {
  const river = c.rooms.find((r) => r.id === 'river');
  const hall = c.rooms.find((r) => r.id === 'hall');
  assert.ok(river.index === c.last + 1 && hall.index === c.last + 2);
  let least = 9;
  for (let i = 0; i + 1 < RUN.length; i++)
    for (let k = 0; k <= 1; k += 0.05) {
      const [x, z] = [0, 1].map((a) => RUN[i][a] + (RUN[i + 1][a] - RUN[i][a]) * k);
      const y = river.water.y;
      least = Math.min(least, c.dist(x, y + 0.42, z));
      assert.equal(c.roomAt(x, y + 0.42, z), river.index);
      assert.ok(c.ray(x, y + 0.1, z, 0, -1, 0, 9, 0) > 0.7, `${x.toFixed(1)}, ${z.toFixed(1)}: no water to swim in`);
      assert.ok(Math.hypot(x - river.water.c[0], z - river.water.c[1]) < river.water.r);
    }
  assert.ok(least > 0.9, `${least.toFixed(2)} m from the rock`);
  const p = new Player(c);
  p.place(SHORE[0], SHORE[1] + 0.6, SHORE[2], 0);
  for (let i = 0; i < 120; i++) p.update(1 / 60, none);
  assert.ok(p.ground && p.health === 100 && p.y > hall.water.y + 0.1 && c.roomAt(p.x, p.y + 1, p.z) === hall.index, 'nowhere to stand');
  const file = readPack('crowd');
  const C = new Crowd(new THREE.Scene(), c, file, new THREE.MeshBasicMaterial());
  assert.ok(C.heads.length >= 12 && C.all.length >= 40, `${C.heads.length} and ${C.all.length}`);
  assert.ok(file.head.verts < 260000 && C.body.geometry.index.count / 3 < 150000);
  const near = C.all.map((h) => Math.hypot(h.at[0] - p.x, h.at[1] - p.y - 1.6, h.at[2] - p.z));
  assert.ok(Math.min(...near) > 4.5, `one is ${Math.min(...near).toFixed(1)} m from you`);
  C.begin(p);
  // one after the other, all of them, and in the end all at once
  let n = 0;
  for (let t = 0; t < C.long; t += 1 / 60) n += C.open(1 / 60, t).length;
  assert.equal(n, C.all.length);
  assert.ok(C.when[0] > 4 && C.long < 22 && C.k.array.every((v) => v > 0.9), `${C.long} s`);
  const u = End.card({ t: 754, deaths: 1 }, true);
  assert.ok(/Meta/.test(u.shop) && /12 min 34 s/.test(u.text) && /died once/.test(u.text));
  return `${C.all.length} pairs of eyes, the nearest ${Math.min(...near).toFixed(0)} m away, ${C.long.toFixed(0)} s until the light`;
});

for (const id of Object.keys(HABITS))
  test(`the Mason hunts in ${id}: finds you, strikes, leaves you alone, keeps to the rock`, () => {
    const r = c.rooms.find((q) => q.id === id);
    const g = r.guide[Math.floor(r.guide.length / 2)];
    const m = new CaveMason(c, nav, diff, { emit() {}, on() {} }, { seed: 3 });
    const p = new Player(c);
    p.place(g[0], g[1] + 0.4, g[2]);
    const b = { x: p.x, y: p.y + 1.1, z: p.z, vx: 0, vy: 0, vz: 0, alive: true };
    let first = 0;
    let second = 0;
    let inside = 0;
    let float = 0;
    let n = 0;
    for (let i = 1; i < 60 * 90 && !second; i++) {
      m.update(1 / 60, b, i / 60);
      if (m.caughtPlayer) {
        if (first) second = i / 60;
        else first = i / 60;
        m.bit();
      }
      if (!m.inPlay) continue;
      n++;
      const d = c.dist(m.x, m.y, m.z);
      if (d < 0) inside++;
      if (d > 3) float++;
    }
    assert.ok(first > 3 && first < 45, `first strike at ${first}`);
    assert.ok(!second || second - first > 12, `struck again after ${(second - first).toFixed(1)} s`);
    assert.equal(inside, 0, 'its head went into the rock');
    assert.ok(float / n < 0.06, `${((float / n) * 100).toFixed(1)} % of the time in the air`);
    return `strikes at ${first.toFixed(0)} s${second ? ` and ${second.toFixed(0)} s` : ''}`;
  });

test('the Mason never goes out like a light: what you see of it runs off, three times as fast, until you see nothing of it', () => {
  const W = net.way;
  const last = W.length / 3 - 2;
  let gone = 0;
  let runs = 0;
  let quick = 0;
  let sunk = 0;
  let parts = 0;
  let passes = 0;
  for (const seed of [1, 2]) {
    const m = new CaveMason(c, nav, diff, { emit: (t) => t === 'creature:bolt' && runs++, on() {} }, { seed });
    const sees = (p) => m.seenBy(p, 45);
    // somebody who walks down from the pitch, and stops now and then to look about
    let s = Array.from({ length: last }, (_, i) => i).find((i) => W[i * 3 + 1] < -70);
    const p = { x: W[s * 3], y: W[s * 3 + 1] + 0.4, z: W[s * 3 + 2], vx: 0, vy: 0, vz: 0, alive: true };
    m.reset(p);
    let rest = 0;
    let was = null;
    for (let i = 1, dt = 1 / 30; i < 30 * 420; i++) {
      const q = [W[s * 3 + 3] - p.x, W[s * 3 + 4] + 0.4 - p.y, W[s * 3 + 5] - p.z];
      const l = Math.hypot(...q);
      if (rest > 0) [p.vx, p.vy, p.vz] = [0, 0, (rest -= dt) * 0];
      else if (l < 0.1) s < last - 1 && Math.sin(++s * 12.9) > 0.93 && (rest = 14);
      else {
        [p.vx, p.vy, p.vz] = q.map((v) => (v / l) * 2.2);
        for (const k of ['x', 'y', 'z']) p[k] += p[`v${k}`] * Math.min(dt, l / 2.2);
      }
      const room = c.rooms[c.roomAt(p.x, p.y, p.z)].id;
      if (i % 25 === 0 && !m.inPlay && !m.parade && passes < seed * 2 && /pitch|glow/.test(room) && m.passNear(p, { x: p.vx / 2.2 || 1, y: 0, z: p.vz / 2.2 }, 5)) passes++, (rest = 12), (was = null);
      m.update(dt, p, i * dt);
      if (m.caughtPlayer) m.bit();
      const see = m.body.visible ? sees(p) : 0;
      // (when it strikes it is as quick as a snake: that is a leap, not a trick)
      if (was && (was.see > 0 || see > 0) && (m.body.visible ? was.on && m.state !== 'ATTACK' && Math.hypot(m.x - was.x, m.y - was.y, m.z - was.z) > 1.5 : was.see > 0)) gone++;
      if (m.parade) {
        quick = Math.max(quick, m.speed);
        for (let k = 3; k < m.body.spine.length; k += 3, parts++) if (c.dist(m.body.spine[k], m.body.spine[k + 1], m.body.spine[k + 2]) < -0.15) sunk++;
      }
      was = { x: m.x, y: m.y, z: m.z, see, on: m.body.visible };
    }
  }
  assert.ok(passes === 4 && runs >= 8, `${passes} passes, ${runs} runs`);
  assert.equal(gone, 0, `${gone} times it was there and then it was not`);
  assert.ok(quick > 12 && quick < 20, `${quick} m/s`);
  assert.ok(sunk / parts < 0.02, `${((sunk / parts) * 100).toFixed(1)} % of its body in the rock`);
  return `${runs} times off at ${quick.toFixed(0)} m/s, ${((sunk / parts) * 100).toFixed(1)} % of its body in the rock`;
});

test('a level of detail turns into the next without a seam: its corners where they go, it is the coarser rock, triangle for triangle', () => {
  let moved = 0;
  let all = 0;
  let wide = 0;
  for (const r of c.rooms) {
    const { head, at } = readPack(`rooms/${r.id}`);
    const m = new Uint8Array(head.verts * 4);
    MeshoptDecoder.decodeVertexBuffer(m, head.verts, 4, at('m', Uint8Array));
    const ix = new Uint32Array(head.index);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, at('i', Uint8Array));
    const V = new Uint8Array(head.verts * 20);
    MeshoptDecoder.decodeVertexBuffer(V, head.verts, 20, at('v', Uint8Array));
    const P = new Uint16Array(V.buffer);
    const to = new Uint32Array(m.buffer);
    const lo = head.min;
    const q = [0, 1, 2].map((a) => (head.max[a] - lo[a]) / 65535);
    wide = Math.max(wide, head.wide);
    const name = (a, b, d) => (a < b && a < d ? `${a},${b},${d}` : b < d ? `${b},${d},${a}` : `${d},${a},${b}`); // (turned, never turned over)
    for (const [n, g] of head.chunks.entries()) {
      if (g[6]) continue;
      const level = [[g[0], g[1]], [g[7], g[8]], [g[9], g[10]]];
      // (the headset asks how far the cell is, not how far its corners are: none may lie outside)
      for (let i = g[0]; i < g[0] + g[1]; i += 11) for (let a = 0; a < 3; a++) assert.ok(Math.abs(lo[a] + P[ix[i] * 10 + a] * q[a] - g[2 + a]) <= g[11 + a] + 0.006, `${r.id}: a corner outside its cell`);
      for (let k = 0; k < 2; k++) {
        const next = new Set();
        for (let i = level[k + 1][0]; i < level[k + 1][0] + level[k + 1][1]; i += 3) next.add(name(ix[i], ix[i + 1], ix[i + 2]));
        const whole = new Set();
        for (let i = level[k][0]; i < level[k][0] + level[k][1]; i += 3) {
          const t = [0, 1, 2].map((e) => to[ix[i + e]]);
          assert.ok(t.every((e) => (e & 3) === k), `${r.id}: a corner of another level`);
          const [a, b, d] = t.map((e) => e >>> 2);
          all += 3;
          for (let e = 0; e < 3; e++) moved += P[ix[i + e] * 10] !== P[(t[e] >>> 2) * 10];
          if (a === b || b === d || d === a) continue;
          whole.add(name(a, b, d));
          if (!next.has(name(a, b, d))) assert.fail(`${r.id}, cell ${n}: a triangle of level ${k} becomes none of level ${k + 1}`);
        }
        assert.equal(whole.size, next.size, `${r.id}, cell ${n}: not all of level ${k + 1} is there`);
      }
    }
  }
  assert.ok(wide <= WIDE, `a cell of ${wide} m`);
  return `${Math.round((moved / all) * 100)} % of the corners move, the widest cell ${wide.toFixed(1)} m`;
});

test('no rock hangs in the air, and none is a mere scrap: every boulder and every loose stone has its faces at every distance', () => {
  let n = 0;
  let least = 1e9;
  const stones = [0, 0, 0];
  const doubt = [];
  for (const [z, r] of c.rooms.entries()) {
    // (as the headset has it: with the loose stones, which are made when the room is loaded)
    const { head, ix, pos } = open(readPack(`rooms/${r.id}`), MeshoptDecoder);
    const P = new Uint16Array(pos.buffer);
    const q = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
    // (corners in the same place are one)
    const same = new Map();
    const one = Int32Array.from({ length: head.verts }, (_, i) => {
      const e = (P[i * 4] * 65536 + P[i * 4 + 1]) * 65536 + P[i * 4 + 2];
      if (!same.has(e)) same.set(e, i);
      return same.get(e);
    });
    for (const k of [0, 1, 2]) {
      const up = one.slice();
      const root = (x) => {
        while (up[x] !== x) x = up[x] = up[up[x]];
        return x;
      };
      const mine = head.chunks.filter((g) => !g[6]).map((g) => [[g[0], g[1]], [g[7], g[8]], [g[9], g[10]]][k]);
      for (const [s, l] of mine) for (let i = s; i < s + l; i += 3) (up[root(ix[i])] = root(ix[i + 1])), (up[root(ix[i + 1])] = root(ix[i + 2]));
      const piece = new Map();
      for (const [s, l] of mine)
        for (let i = s; i < s + l; i++) {
          const v = ix[i];
          const p = piece.get(root(v)) || { n: 0, kind: (P[v * 4 + 3] & 255) >> 6, loose: P[v * 4 + 3] & 63, d: 1e9, size: 0, lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9] };
          p.n += 1 / 3;
          const x = [0, 1, 2].map((a) => head.min[a] + P[v * 4 + a] * q[a]);
          p.d = Math.min(p.d, c.dist(...x));
          x.forEach((e, a) => ((p.lo[a] = Math.min(p.lo[a], e)), (p.hi[a] = Math.max(p.hi[a], e))));
          p.size = Math.max(...p.hi.map((e, a) => e - p.lo[a]));
          piece.set(root(v), p);
        }
      for (const p of piece.values()) {
        const t = Math.round(p.n);
        if (p.loose) {
          // (laid on the very mesh, on boulders too, and of those the field knows nothing)
          stones[k]++;
          assert.ok(t >= 16 && p.size < 0.75, `${r.id}, level ${k}: a loose stone of ${t} triangles, ${p.size.toFixed(2)} m`);
          continue;
        }
        n++;
        if (p.kind === 0 && p.size < 1 && p.d > 0.05) doubt.push({ z, k, p }); // (the tip of a rock that stands in the next room?)
        if ((p.kind === 1 || p.kind === 2) && p.d > -0.2) least = Math.min(least, t); // (not what is buried)
        if (p.kind && p.size > 0.5) assert.ok(p.d < [0.16, 0.16, 0.2][k], `${r.id}, level ${k}: a piece of ${p.size.toFixed(2)} m hangs ${p.d.toFixed(2)} m from any rock`);
      }
    }
  }
  for (const { z, k, p } of doubt) {
    let d = 1e9;
    for (const o of [z - 1, z + 1].filter((o) => c.rooms[o])) {
      const { head, at } = readPack(`rooms/${c.rooms[o].id}`);
      const V = new Uint8Array(head.verts * 20);
      MeshoptDecoder.decodeVertexBuffer(V, head.verts, 20, at('v', Uint8Array));
      const P = new Uint16Array(V.buffer);
      const q = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
      for (let i = 0; i < head.verts; i++) d = Math.min(d, Math.hypot(...[0, 1, 2].map((a) => Math.max(0, p.lo[a] - (head.min[a] + P[i * 10 + a] * q[a]), head.min[a] + P[i * 10 + a] * q[a] - p.hi[a]))));
    }
    assert.ok(Math.min(d, p.d) < 0.14, `${c.rooms[z].id}, level ${k}: a bit of ${p.size.toFixed(2)} m hangs ${Math.min(d, p.d).toFixed(2)} m from any rock (${p.lo.map((v) => v.toFixed(1))})`);
  }
  assert.ok(least > 9, `a boulder of ${least.toFixed(0)} triangles`);
  assert.ok(stones[0] > 20000 && stones[1] > 20000 && stones[2] > 200, `${stones} loose stones`);
  return `${n} pieces, none with fewer than ${least.toFixed(0)} triangles; ${stones.join(' / ')} loose stones`;
});

test('the waterfall: what comes down arrives, nothing is lost, it stays within its bed and its time', () => {
  const b = readPack('fall');
  const { lip, n, cell, x0, z0 } = b.head;
  for (const most of [2400, 760]) {
    const run = new Runoff(n, cell, x0, z0, b.at('ground', Float32Array), b.at('water', Float32Array));
    const fall = new Parcels(most, lip, (x, y, z) => c.dist(x, y, z), run);
    fall.fill();
    const before = run.h.reduce((a, v) => a + v, 0) * cell * cell + run.out;
    const fell = fall.struck;
    const t = performance.now();
    for (let i = 0; i < 400; i++) fall.step(1 / 40), run.step(1 / 40);
    const ms = (performance.now() - t) / 400;
    assert.ok(ms < 3, `${ms} ms a step`);
    const after = run.h.reduce((a, v) => a + v, 0) * cell * cell + run.out;
    assert.ok(run.h.every((h) => h >= 0 && h < 1.2), 'a depth that cannot be');
    assert.ok(fall.struck > fell, 'nothing arrives');
    assert.ok(after - before > 0.02 && after - before < 0.4, `${most}: ten seconds brought ${(after - before).toFixed(3)} m3`); // (14 litres a second)
    for (let i = 0; i < most; i++) assert.ok([0, 1, 2].every((k) => Number.isFinite(fall.p[i * 4 + k])), 'a parcel that is nowhere');
    const wet = run.h.filter((h) => h > 0.004).length * cell * cell;
    assert.ok(wet > 6 && wet < 45, `${wet} m2 under water`);
  }
});

test('the view trembles, comes to rest exactly where it was, and not at all if one does not want it', () => {
  const see = (much) => {
    const s = new Shake(much);
    s.add(1, 0.9);
    s.dip(1);
    s.tilt(2);
    let most = 0;
    let o;
    for (let i = 0; i < 240; i++) {
      o = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
      s.update(1 / 60);
      s.lay(o);
      most = Math.max(most, ...Object.values(o.position).map(Math.abs), ...Object.values(o.rotation).map(Math.abs));
    }
    return [most, Math.max(...Object.values(o.position).map(Math.abs), ...Object.values(o.rotation).map(Math.abs))];
  };
  const [most, rest] = see(1);
  assert.ok(most > 0.02 && most < 0.15 && rest < 1e-4, `${most} ${rest}`);
  assert.deepEqual(see(0), [0, 0]);
});

test('a sound has a side, and finds its way round a corner', () => {
  const [R, F] = [[1, 0, 0], [0, 0, -1]];
  const right = shape(3, 0, 0, R, F, 1);
  const back = shape(0, 0, 3, R, F, 1);
  const front = shape(0, 0, -3, R, F, 1);
  assert.ok(right.r > 1.2 && right.l < 0.35 && back.cut < 6000 && front.cut === 20000 && Math.abs(front.l - front.r) < 1e-9);
  const off = shape(3, 0, 3, R, F, 0);
  assert.ok(off.l === 1 && off.r === 1 && off.cut === 20000);
  // in the cave itself: something in the next room, heard from each place where one wakes
  let corner = 0;
  let stone = 0;
  const W = wakes(c);
  for (let k = 0; k < 9; k++) {
    const ear = [W[k][0], W[k][1] + 1.6, W[k][2]];
    const ways = WAYS.map((w) => Math.min(REACH, c.ray(...ear, ...w, REACH)));
    for (const g of c.rooms[k].guide.slice(0, 8)) {
      const d = Math.hypot(g[0] - ear[0], g[1] + 1 - ear[1], g[2] - ear[2]);
      const q = round(c, ear, ways, g[0], g[1] + 1, g[2]);
      assert.ok(q.d >= d - 1e-6 && Number.isFinite(q.x + q.y + q.z) && q.cut > 200);
      if (q.stone) stone++;
      else if (!q.open) corner++;
    }
  }
  assert.ok(corner > 3, `${corner} round a corner, ${stone} through the rock`);
  return `${corner} round a corner, ${stone} through the rock`;
});

test('the Mason is heard when it crawls, and only then', () => {
  const sum = (v) => ((g) => g.slow + g.fast + g.body)(gait(v));
  assert.equal(sum(0), 0);
  assert.ok(gait(1).slow > 0.5 && gait(1).fast === 0 && gait(5).fast > 0.9 && gait(5).slow === 0, 'the wrong legs');
  for (let v = 0; v < 12; v += 0.1) {
    assert.ok(sum(v + 0.1) >= sum(v) - 0.12, `quieter at ${v.toFixed(1)} m/s than slower`);
    for (const r of Object.values(gait(v).rate)) assert.ok(r >= 0.7 && r <= 1.3, `plays at ${r}`);
  }
  for (const f of ['slow', 'fast', 'body', 'throat0', 'throat1', 'throat2', 'throat3']) assert.equal(fs.readFileSync(new URL(`../../public/pitch/assets/sfx/crawl_${f}.ogg`, import.meta.url)).subarray(0, 4).toString(), 'OggS', f);
});

test('it crosses the wall before you, seen, then is gone', () => {
  const seen = [];
  for (const [id, k] of [['pitch', 3], ['glow', 2]]) {
    const g = c.rooms.find((q) => q.id === id).guide[k];
    const m = new CaveMason(c, nav, diff, { emit() {}, on() {} }, { seed: 5 });
    const b = { x: g[0], y: g[1] + 1, z: g[2], vx: 0, vy: 0, vz: 0, alive: true };
    m.update(1 / 60, b, 0);
    let ok = false;
    for (let a = 0; a < 24 && !ok; a++) ok = m.passNear(b, { x: Math.sin(a), y: 0, z: Math.cos(a) }, 5);
    assert.ok(ok, `${id}: no way found`);
    let s = 0;
    let i = 0;
    for (; i < 60 * 30 && m.parade; i++) {
      m.update(1 / 60, b, i / 60);
      if (!m.parade) break;
      if (!m._losBlocked()) s++;
      const d = c.dist(m.x, m.y, m.z);
      assert.ok(d > 0.3, `${id}: into the rock (${d.toFixed(2)} at ${[m.x, m.y, m.z].map((v) => v.toFixed(1))}, ${i})`);
    }
    assert.ok(!m.parade, `${id}: it never arrives`);
    assert.ok(s > 60, `${id}: seen for ${s} frames`);
    seen.push(`${(s / 60).toFixed(0)} s`);
  }
  return `seen for ${seen.join(' and ')}`;
});

/** the Mason's own bones, as the model has them, without the model: enough to move its hands */
const rig = () => {
  const b = fs.readFileSync(new URL('../../public/abyssal-tether-3d/assets/models/mason_rig.glb', import.meta.url));
  const g = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)));
  const meta = Object.values(g.extras).find((e) => e?.arms) || g.extras;
  const one = (e) => ({ matrixWorld: { elements: e || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } });
  const bones = {};
  for (const n of g.nodes) bones[n.name] = { ...one(), quaternion: { x: 0, y: 0, z: 0, w: 1 }, position: { x: n.translation?.[0] || 0, y: n.translation?.[1] || 0, z: n.translation?.[2] || 0 } };
  for (const n of ['palp_R_0', 'palp_R_1', 'palp_L_0', 'palp_L_1']) bones[n] = { ...one(), quaternion: { x: 0, y: 0, z: 0, w: 1 }, position: { x: 0, y: 0, z: 0 } };
  const v = { app: new Appendages(bones, meta), meta, mandibles: { open: 0.3, aim: [0, 0] }, graph: { snapshot: {} }, bones, neck: bones.neck, root: { visible: true }, mixer: { timeScale: 1 }, eyes: { glow: 1, ride() {}, update() {}, boost() {}, haloMaterial: { opacity: 1 } } };
  return v;
};
/** it hangs at the origin and looks at you, `far` metres before it */
const dread = (seed, far = 9) => {
  const v = rig();
  const F = new Fear(v, { blocked: () => false, dist: () => 5, normal: () => 5 }, random(seed));
  const m = { inPlay: true, body: { visible: true, head: { x: 0, y: 0, z: 0 } }, attackPhase: 'stalk', state: 'PURSUING', speed: 0.5, x: 0, y: 0, z: 0 };
  const frames = new Float32Array(240);
  for (let i = 0; i < 20; i++) frames.set([0, 0, i * 1.2, 0, 0, -1, 0, 1, 0, 1, 0, 0], i * 12);
  const all = [];
  const step = (lit, roll = 0) => {
    F.update(1 / 60, m, { x: 0, y: 0, z: -far, roll }, { on: lit, pos: { x: 0, y: 0, z: -far }, dir: { x: 0, y: 0, z: 1 } }, true);
    v.app.update(1 / 60, frames, { gape: 0, tusk: [0, 0], target: [0, 0, -far / 0.7], t: 0, dist: far, snap: {} });
    all.push(...F.events.splice(0).map((e) => e.t));
  };
  return { F, v, m, step, all };
};
const hands = (v) => JSON.stringify([...v.app.fingers.map((f) => f.a.quaternion), ...v.app.arms.map((a) => a.b.quaternion), v.app.tusks.map((q) => q.quaternion)]);

test('its legs carry it: every claw in the rock, not one slides, none is stretched, one of a pair always holds on', () => {
  const notes = [];
  for (const [speed, id] of [[1.5, 'pitch'], [5, 'glow'], [5, 'camp'], [BOLT, 'pitch']]) {
    const room = c.rooms.find((q) => q.id === id);
    const g = room.guide[Math.floor(room.guide.length / 2)];
    const b = { x: g[0], y: g[1] + 1, z: g[2], vx: 0, vy: 0, vz: 0, alive: true };
    const m = new CaveMason(c, nav, diff, null, { rand: random(5) });
    m.reset({ ...b });
    m.update(1 / 60, b, 0);
    for (let a = 0; a < 24 && !m.parade; a++) m.passNear(b, { x: Math.sin(a), y: 0, z: Math.cos(a) }, speed);
    const { bones, meta } = rig();
    const legs = new CaveLegs(bones, meta, SIZE);
    const F = new Float32Array(240);
    const S = new Float32Array(20);
    const was = new Map();
    const n = { all: 0, on: 0, air: 0, off: 0, slid: 0, pair: 0, pairs: 0, steps: 0, t: 0 };
    for (let i = 0; i < 900 && m.parade && m.parade.i < m.parade.line.length; i++) {
      m.update(1 / 60, b, i / 60);
      computeFrames(m.body, 20, F, 1 / 60, i === 0);
      legs.haul(1 / 60, F, 20, SIZE);
      blockScales(m.body, m.body.spine, SIZE / meta.P0, 0.08, S);
      legs.cycle = m.gait;
      legs.v = m.walk;
      legs.update(1 / 60, F, S, m.body.limbs, m.level, false, false, m.speed, null);
      if (i < 30) continue;
      n.t += 1 / 60;
      for (const [k, L] of legs.legs.entries()) {
        n.all++;
        const on = L.step < 0 && !L.air;
        if (L.air) n.air++;
        const tip = L.lower.at(-1).matrixWorld.elements;
        assert.ok(tip.every(Number.isFinite), 'a leg is nowhere');
        if (on) {
          n.on++;
          if (Math.abs(c.dist(L.fx, L.fy, L.fz)) > 0.2) n.off++;
          // (where the claw really is: what the bones cannot do, L.gap, and what it has moved since the last picture)
          const at = [tip[12], tip[13], tip[14]];
          const q = was.get(L);
          if (L.gap > 0.03 || (q && Math.hypot(at[0] - q[0], at[1] - q[1], at[2] - q[2]) > 0.25)) n.slid++;
          was.set(L, at);
        } else {
          if (was.get(L)) n.steps++;
          was.set(L, null);
        }
        if (L.side > 0) continue;
        const M = legs.pair[k];
        n.pairs++;
        if (L.step >= 0 && M.step >= 0 && !L.air && !M.air) n.pair++;
      }
    }
    const note = `${speed} m/s: ${Math.round((n.on / n.all) * 100)} % stand, ${(n.steps / 36 / n.t).toFixed(1)} steps/s`;
    assert.ok(n.t > 0.6, `${id}: it does not walk`);
    assert.ok(n.air / n.all < 0.22, `${note}: ${((n.air / n.all) * 100).toFixed(0)} % find nothing to hold`);
    assert.ok(n.off / n.on < 0.02, `${note}: ${((n.off / n.on) * 100).toFixed(1)} % stand beside the rock`);
    assert.ok(n.slid / n.on < 0.01, `${note}: ${((n.slid / n.on) * 100).toFixed(1)} % slide`);
    assert.ok(speed > 6 || n.pair / n.pairs < 0.25, `${note}: both of a pair in the air ${((n.pair / n.pairs) * 100).toFixed(0)} % of the time`);
    notes.push(note);
  }
  return notes.join('; ');
});

test('it goes in pulls, as its front legs haul, and is no slower for it', () => {
  for (const v of [1, 3, 6, 12]) {
    const m = { walk: v, gait: 0, heave: CaveMason.prototype.heave };
    let way = 0;
    let [lo, hi] = [9, 0];
    const T = 400;
    for (let t = 0; t < T; t += 1 / 60) {
      const h = m.heave();
      [lo, hi] = [Math.min(lo, h), Math.max(hi, h)];
      way += (v * h) / 60;
      m.gait += (v * h) / 60 / pace(v).round;
    }
    assert.ok(Math.abs(way / T / v - 1) < 0.02, `${v} m/s has become ${(way / T).toFixed(2)}`);
    assert.ok(v > 11 || hi - lo > 0.2, `${v} m/s: no pull in it`);
    assert.ok(pace(v).round < 2 * LONG && pace(v).half < 0.4, 'steps longer than its legs');
  }
});

test('its mandibles stand half closed, their points on you, and open wide only to strike', () => {
  const yaw = (v, i) => {
    const d = rotate([...'xyzw'].map((k) => v.app.tusks[i].quaternion[k]), [0, 0, -1]);
    return ((i ? 1 : -1) * Math.atan2(d[0], -d[2]) * 180) / Math.PI; // + : inwards
  };
  const { v, step } = dread(6, 7);
  const all = [];
  for (let i = 0; i < 1200; i++) {
    step(i % 400 > 200);
    if (i > 60) all.push(yaw(v, 0), yaw(v, 1));
  }
  const [lo, hi] = [Math.min(...all), Math.max(...all)];
  const mean = all.reduce((a, b) => a + b) / all.length;
  assert.ok(lo > -4 && mean > 10 && mean < 22, `they turn from ${lo.toFixed(0)} to ${hi.toFixed(0)} degrees inwards (31: shut)`);
  v.graph.snapshot.phase = 'windup';
  v.mandibles.open = 1;
  for (let i = 0; i < 60; i++) step(false);
  assert.ok(yaw(v, 0) < -5, `${yaw(v, 0).toFixed(0)}: it does not open them to strike`);
  return `${mean.toFixed(0)} degrees inwards, ${lo.toFixed(0)} to ${hi.toFixed(0)}`;
});

test('in the light the Mason stops, all of it, and then only its eyes move', () => {
  const { F, v, step, all } = dread(3);
  for (let i = 0; i < 200; i++) step(false);
  for (let i = 0; i < 8; i++) step(true);
  assert.ok(F.frozen > 0 && all.includes('freeze'));
  const was = hands(v);
  const eye = v.app.eyes[0].yaw;
  while (F.frozen > 0.1) step(true);
  assert.equal(hands(v), was);
  assert.ok(all.includes('eyes'));
  assert.notEqual(v.app.eyes[0].yaw, eye);
  for (let i = 0; i < 60; i++) step(true);
  assert.notEqual(hands(v), was);
});

test('a torch switched on and off does not hold it: it stops once, then not for a while', () => {
  const { F, step } = dread(5);
  let n = 0;
  for (let i = 0; i < 60 * 60; i++) {
    step(i % 180 < 90);
    if (F.holds) n++;
  }
  assert.ok(n > 60 && n < 60 * 60 * 0.2, `${n}`);
  return `${Math.round(n / 36)} % of the time`;
});

test('it stays as long as you look, some seconds at most, and comes when you look away', () => {
  const { F, step } = dread(9);
  let n = 0;
  for (let i = 0; i < 60 * 9; i++) {
    step(true);
    if (F.holds) n++;
  }
  assert.ok(n > 180 && n < 60 * 8.5 && !F.holds, `${n}`);
  const b = dread(9);
  for (let i = 0; i < 150; i++) b.step(true);
  assert.ok(b.F.holds);
  for (let i = 0; i < 25; i++) b.step(false);
  assert.ok(!b.F.holds);
  return `${(n / 60).toFixed(1)} s`;
});

test('held on it, your torch fails now and then, for less than a second, and always comes back', () => {
  const { F, step, all } = dread(11);
  let dark = 0;
  let worst = 0;
  for (let i = 0; i < 60 * 90; i++) {
    step(true);
    dark = F.lamp < 0.2 ? dark + 1 : 0;
    worst = Math.max(worst, dark);
  }
  const n = all.filter((t) => t === 'dark').length;
  assert.ok(n >= 2 && n <= 6, `${n}`);
  assert.ok(worst > 15 && worst < 60, `${worst}`);
  assert.equal(all.filter((t) => t === 'light').length, n);
});

test('its hands do everything they know, and no arm tears or piles up', () => {
  const seen = new Set();
  let long = 0;
  for (const far of [6, 18]) {
    const { F, v, step } = dread(7, far);
    for (let i = 0; i < 60 * 240; i++) {
      step(i % 2400 < 1900);
      if (F.g.name) seen.add(F.g.name);
      for (const a of F.arms) {
        const p = a.a.hand.position;
        long = Math.max(long, Math.hypot(p.x, p.y, p.z) / a.len);
      }
    }
    for (const a of v.app.arms) for (const q of [a.b.quaternion, a.hand.quaternion]) assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-3);
    // left alone it goes back to what it does by itself
    F.g.name = '';
    F.next = 99;
    F.cramp.t = -99;
    for (let i = 0; i < 400; i++) step(false);
    for (const a of F.arms) assert.ok(a.w < 0.01);
  }
  assert.deepEqual([...seen].sort(), Object.keys(GESTURES).sort());
  assert.ok(long > 1.3 && long < 2.1, `${long}`);
  return `an arm up to ${long.toFixed(2)} times its length`;
});

test('its head leans as yours does, like a mirror, half a second late', () => {
  const { F, step } = dread(2);
  F.cool = F.dark.cool = F.next = 999;
  for (let i = 0; i < 90; i++) step(true);
  for (let i = 0; i < 20; i++) step(true, 0.35);
  const soon = F.roll.x;
  for (let i = 0; i < 70; i++) step(true, 0.35);
  assert.ok(Math.abs(soon) < 4 && F.roll.x < -18, `${soon} ${F.roll.x}`);
  assert.deepEqual(rotate([0, 0, Math.SQRT1_2, Math.SQRT1_2], [1, 0, 0]).map((x) => Math.round(x) + 0), [0, 1, 0]);
});

test('the colours are those of a camera: black is black, the dark is cool and pale, light is white, blood stays blood, and nothing bright gets darker than what is darker', () => {
  const { dark, middle, light, own: O, curve } = TONE;
  const mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, x) => ((t) => t * t * (3 - 2 * t))(Math.min(1, Math.max(0, (x - a) / (b - a))));
  // (the shader's own sums, in javascript)
  const grade = (c) => {
    const l = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
    const hi = Math.max(...c);
    const own = ss(0.62, 0.95, (hi - Math.min(...c)) / (hi + 0.004));
    const a = ss(middle.from, middle.to, l);
    const b = ss(light.from, light.to, l);
    const k = curve.slice(1).reduce((q, [v, x, y]) => q + v * ss(x, y, mix(l, hi, own)), curve[0]);
    return c.map((v, i) => {
      const g = mix(l, v, mix(mix(dark.colour, middle.colour, a), light.colour, b)) * mix(mix(dark.tint[i], middle.tint[i], a), light.tint[i], b);
      return k * mix(g, v * (1 - O.dense * own * (1 - ss(0.5, 0.95, hi))), own * O.keep);
    });
  };
  assert.ok(GRADE.includes('vec3 grade(vec3 c)') && !/NaN|undefined/.test(GRADE));
  assert.deepEqual(grade([0, 0, 0]), [0, 0, 0]);
  const seen = (x) => grade([x, x, x]).map((v) => (v / x) ** (1 / 2.2));
  const [dr, , db] = seen(0.004);
  assert.ok(db > dr && db < dr * 1.12, `the dark: ${seen(0.004)}`);
  const [mr, , mb] = seen(0.17);
  assert.ok(mr > mb && mb > mr * 0.92, `the middle: ${seen(0.17)}`);
  const [lr, lg, lb] = seen(0.8);
  assert.ok(Math.max(lr, lg, lb) / Math.min(lr, lg, lb) < 1.025, `the light: ${seen(0.8)}`);
  // brown stone loses more of its colour in the dark than in the light
  const colour = (c) => 1 - Math.min(...c) / Math.max(...c);
  const brown = (x) => grade([x, x * 0.72, x * 0.5]);
  assert.ok(colour(brown(0.01)) < colour(brown(0.25)) * 0.75);
  let was = 0;
  for (let x = 0.0005; x < 1; x += 0.0005) {
    const y = grade([x, x, x])[1];
    assert.ok(y > was, `at ${x}`);
    was = y;
  }
  const red = grade([0.3, 0.02, 0.015]);
  assert.ok(red[0] > 0.25 && red[0] < 0.3 && red[1] < 0.035, `${red}`);
  const eye = grade([1, 0.05, 0.02]);
  assert.ok(eye[0] > 0.85, `${eye}`);
});

test('a sound that is still on its way is not played, and breaks nothing', () => {
  const s = new Sound({});
  s.ctx = {}; // (anything it did with it would throw)
  s.buf = { on_its_way: [] };
  assert.equal(s.play('on_its_way', { at: { x: 0, y: 0, z: 0 } }), null);
  assert.equal(s.play('not_there'), null);
});

// a loudspeaker that is not there: every part of it takes what it is given, and its clock goes as fast as it is told to
function fakeSound() {
  const made = [];
  class Ctx {
    constructor() {
      Object.assign(this, { state: 'running', currentTime: 0, sampleRate: 48000, asked: 0, closed: false });
      made.push(this);
      const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
      const part = () =>
        new Proxy({ reduction: 0 }, {
          get: (o, k) => (k === 'then' ? undefined : (o[k] ??= /^(connect)$/.test(k) ? (to) => to : /^(disconnect|start|stop|setPosition|setOrientation|setPeriodicWave|addEventListener)$/.test(k) ? () => {} : param())),
        });
      this.destination = part();
      this.listener = part();
      for (const k of ['Gain', 'DynamicsCompressor', 'WaveShaper', 'ChannelMerger', 'ChannelSplitter', 'BiquadFilter', 'Delay', 'Convolver', 'Panner', 'StereoPanner', 'BufferSource', 'Oscillator', 'ConstantSource']) this[`create${k}`] = part;
      this.createBuffer = (n, len, rate) => ({ length: len, sampleRate: rate, duration: len / rate, getChannelData: () => new Float32Array(len), copyToChannel() {} });
    }
    resume() {
      this.asked++;
      return Promise.resolve();
    }
    suspend() {
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      return Promise.resolve();
    }
  }
  globalThis.window ??= globalThis;
  window.AudioContext = Ctx;
  globalThis.DelayNode = function (c) {
    return c.createGain(); // (any part takes anything)
  };
  const s = new Sound({ ray: () => 9, blocked: () => false });
  s.load = () => Promise.resolve();
  s.few = true;
  s.start();
  // (secs on the wall, and how fast the sound's own clock goes meanwhile)
  let wall = 1000;
  s.go = (secs, speed = 1) => {
    for (let t = 0; t < secs * 20; t++) {
      wall += 50;
      if (s.ctx.state === 'running') s.ctx.currentTime += 0.05 * speed;
      s.watch(wall);
    }
  };
  return { s, made };
}

test('the sound never stays away: taken, stuck or broken, it comes back; too much for the device, it does with less', () => {
  const warn = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.at(-1));
  try {
    // all is well: nothing is touched
    let { s, made } = fakeSound();
    s.go(40);
    assert.ok(made.length === 1 && s.spare === 0, `${made.length} ${s.spare}`);
    // the device takes it away: it is asked for again, and once given back goes on
    s.ctx.state = 'suspended';
    s.go(2.2);
    assert.ok(s.ctx.asked >= 1 && made.length === 1, 'not asked for again');
    s.ctx.state = 'running';
    s.go(10);
    assert.equal(made.length, 1);
    // it is not given back: a new one is made, and the old one put away
    s.ctx.state = 'interrupted';
    s.go(8);
    assert.ok(made.length === 2 && made[0].closed && s.ctx === made[1], 'not made anew');
    // a number that is none gets into the echo
    ({ s, made } = fakeSound());
    s.lim.reduction = NaN;
    s.go(1.5);
    assert.equal(made.length, 2);
    assert.ok(s.ctx === made[1] && Number.isFinite(s.lim.reduction));
    // it says it runs, and stands
    ({ s, made } = fakeSound());
    s.go(3.2, 0);
    assert.equal(made.length, 2);
    // and where there is none to be had it does not try over and over
    s.go(3.2, 0);
    assert.equal(made.length, 2);
    // one that is late too often does with less, and with no less than that
    ({ s, made } = fakeSound());
    const most = s.most[0];
    s.go(30, 0.9);
    assert.ok(s.spare === 2 && s.most[0] < most && s.most[1] === 0 && made.length === 1);
    // the headset is off: silence is meant
    ({ s, made } = fakeSound());
    s.rest();
    s.go(30);
    assert.ok(made.length === 1 && s.ctx.asked === 0, 'woken while it should rest');
  } finally {
    console.warn = warn;
  }
  return `${said.length} times made anew`;
});

test('sounds that never said they were over do not fill up the ears', () => {
  const { s } = fakeSound();
  s.buf = { drip: [{ duration: 1 }] };
  for (let i = 0; i < 60; i++) s.play('drip', { at: { x: i % 5, y: 0, z: -3 } });
  const full = s.live;
  assert.ok(full > 0 && full <= s.most[0] + 4, `${full} at once`); // (what is loud finds room)
  s.ctx.currentTime += 4;
  s.update(0.02);
  assert.equal(s.live, 0);
  assert.ok(s.play('drip', { at: { x: 1, y: 0, z: -3 } }), 'no room for a new one');
  return `${full} at once`;
});

test('the Mason is a tenth smaller, and as fast as ever', () => {
  const m = new CaveMason(c, nav, diff, { emit() {}, on() {} }, { seed: 1 });
  assert.ok(Math.abs(SIZE / 0.72 - 0.9) < 1e-9 && m.body.size === SIZE);
  assert.ok(Math.abs(m.bodyLength - 14.9) < 0.1, `${m.bodyLength} m`);
  assert.equal(BOLT, 15.5);
  // (it still asks for as much dark rock as before, so it goes where it always went)
  assert.ok(Math.abs(m.berth - 17.56) < 0.1, `${m.berth} m`);
  return `${m.bodyLength.toFixed(1)} m long`;
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
