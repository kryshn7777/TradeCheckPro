/**
 * PITCH - headset.mjs: the cave played in a headset that is not there (a stand-in for WebXR, the one The Lantern is tested with). Real page, real buttons, real hands;
 * only the pictures are left out, so that it is quick. node tools/pitch/headset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(HERE, '../abyssal-tether-3d/');
const { launch, newPage, until } = await import(`${LIB}release/lib/browser.mjs`);
const { createStaticServer } = await import(`${LIB}release/lib/server.mjs`);
const srv = await createStaticServer({ root: path.join(HERE, '../../public'), prefix: '/', prodHeaders: false }).start();
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 160 }, deviceScaleFactor: 1 });
await ctx.addInitScript(fs.readFileSync(`${LIB}tests/input/pw/mockxr.js`, 'utf8').replace('framebufferWidth = 1600', 'framebufferWidth = 320').replace('framebufferHeight = 800', 'framebufferHeight = 160').replaceAll(/width: 800|height: 800|x: 800/g, (m) => m.replace('800', '160')));
const page = await newPage(ctx, { viewport: { width: 320, height: 160 } });
const said = [];
page.on('console', (m) => m.type() === 'error' && said.push(m.text().slice(0, 300)));
let bad = 0;
const ok = (name, v, more = '') => {
  if (!v) bad++;
  console.log(`${v ? 'ok  ' : 'FAIL'} ${name}${more !== '' ? `  (${typeof more === 'string' ? more : JSON.stringify(more)})` : ''}`);
};
const t0 = Date.now();

await page.goto(`${srv.base}pitch/index.html?vr&q=vr&mason=off`, { waitUntil: 'domcontentloaded' });
await until(() => page.evaluate(() => !!window.PITCH?.ready), { timeout: 120000, label: 'the page' });
ok('the page offers the headset first', (await page.textContent('.btns .main')) === 'Enter VR');
await page.click('.btns .main');
await until(() => page.evaluate(() => window.PITCH.game.head.on), { timeout: 20000, label: 'the session' });

await page.evaluate(() => {
  const { game: g, THREE } = window.PITCH;
  const X = window.__xr;
  X.connect();
  const f = g.frame.bind(g);
  const pictures = g.stage.post.render.bind(g.stage.post);
  window.PITCH.hold = true;
  g.stage.post.render = (...a) => window.DRAW && pictures(...a);
  let want = 0;
  let done = null;
  window.took = [];
  g.frame = (dt, s) => {
    const t = performance.now();
    f(1 / 72, s);
    if (!window.DRAW) window.took.push(performance.now() - t);
    if (--want <= 0) {
      window.PITCH.hold = true;
      done?.();
    }
  };
  /** so many frames of a 72nd of a second */
  window.run = (n) => new Promise((r) => ((want = n), (done = r), (window.PITCH.hold = false)));
  window.q = (yaw, pitch) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).toArray();
  /** a hand at a place in the cave, pointing at another */
  window.hand = (side, at, to) => {
    const inv = g.head.rig.matrixWorld.clone().invert();
    const p = new THREE.Vector3(...at).applyMatrix4(inv);
    const d = new THREE.Vector3(...to).sub(new THREE.Vector3(...at)).transformDirection(inv);
    X.pose(side, p.toArray(), window.q(Math.atan2(-d.x, -d.z), Math.asin(Math.max(-1, Math.min(1, d.y)))));
  };
  window.press = async (side, b, n = 3) => {
    X.press(side, b, 1);
    await window.run(n);
    X.press(side, b, 0);
    await window.run(3);
  };
  window.you = () => {
    const p = g.player;
    return { x: p.x, y: p.y, z: p.z, h: p.h, eye: p.eyeY, yaw: p.yaw, rope: !!p.rope, hold: p.hold, ground: p.ground, state: g.state, health: p.health };
  };
});
const js = (f, a) => page.evaluate(f, a);

// ---- the sheet before you: point and press
let r = await js(async () => {
  await window.run(4);
  const { game: g } = window.PITCH;
  const was = { state: g.state, sheet: g.head.panel.o.visible, title: g.head.panel.cfg?.title };
  const P = g.head.panel;
  const at = (i) => {
    const s = P.spots[i];
    const k = P.s.m.geometry.parameters;
    return P.s.m.localToWorld(new window.PITCH.THREE.Vector3(((s.x + s.w / 2) / P.s.c.width - 0.5) * k.width, (0.5 - (s.y + s.h / 2) / P.s.c.height) * k.height, 0)).toArray();
  };
  window.spot = at;
  window.hand('right', g.head.right.p.toArray(), at(0));
  await window.run(3);
  const hot = P.hot;
  await window.press('right', 0);
  return { ...was, hot, now: g.state, gone: !P.o.visible };
});
ok('title sheet, laser, "Go down"', r.state === 'title' && r.sheet && r.title === 'Pitch' && r.hot === 0 && r.now === 'play' && r.gone, r);

// ---- your head is where you are
r = await js(async () => {
  const X = window.__xr;
  await window.run(40);
  const a = window.you();
  X.head.p = [0.12, 1.6, 0.08];
  await window.run(3);
  const b = window.you();
  X.head.p = [0.12, 1.0, 0.08];
  await window.run(20);
  const c = window.you();
  const cam = window.PITCH.stage.camera.position.toArray();
  X.head.p = [0, 1.6, 0];
  await window.run(20);
  return { a, b, c, cam };
});
ok('a step to the side moves the body', Math.abs(Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) - 0.144) < 0.04, Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z).toFixed(3));
ok('ducking makes you low', r.c.h < 1.2 && Math.abs(r.c.eye - r.c.y - 1.0) < 0.05 && Math.abs(r.cam[1] - r.c.eye) < 1e-3, [r.c.h.toFixed(2), (r.c.eye - r.c.y).toFixed(2)]);

r = await js(async () => {
  const X = window.__xr;
  const a = window.you();
  X.stick('right', 1, 0);
  await window.run(4);
  X.stick('right', 0, 0);
  await window.run(2);
  const b = window.you();
  X.stick('left', 0, -1);
  await window.run(36);
  X.stick('left', 0, 0);
  await window.run(6);
  return { a, b, c: window.you() };
});
ok('the right stick turns in steps', Math.abs(Math.abs(Math.atan2(Math.sin(r.b.yaw - r.a.yaw), Math.cos(r.b.yaw - r.a.yaw))) - Math.PI / 4) < 0.02);
ok('the left stick walks', Math.hypot(r.c.x - r.b.x, r.c.z - r.b.z) > 0.5, Math.hypot(r.c.x - r.b.x, r.c.z - r.b.z).toFixed(2));

// ---- the hook flies where the launcher points, not where you look
r = await js(async () => {
  const { game: g } = window.PITCH;
  const c = g.cave;
  const p = g.player;
  const X = window.__xr;
  const h = [p.x - 0.2, p.eyeY - 0.3, p.z];
  // some rock above and to the side
  let to = null;
  for (let a = 0; a < 32 && !to; a++) {
    const d = [Math.cos(a * 0.9) * 0.5, 0.85, Math.sin(a * 0.9) * 0.5];
    const l = Math.hypot(...d);
    const t = c.ray(h[0], h[1], h[2], d[0] / l, d[1] / l, d[2] / l, 24, 0.02);
    if (t < 22 && t > 3) to = d.map((v, i) => h[i] + (v / l) * t);
  }
  window.hand('left', h, to);
  await window.run(4);
  const mark = g.head.mark.visible;
  await window.press('left', 0);
  await window.run(50);
  const a = window.you();
  const bite = p.rope && [p.rope.pts[0].x, p.rope.pts[0].y, p.rope.pts[0].z];
  const len = p.rope?.len;
  X.press('right', 4, 1);
  await window.run(60);
  X.press('right', 4, 0);
  const b = window.you();
  const up = p.rope?.len;
  X.press('right', 5, 1);
  await window.run(30);
  X.press('right', 5, 0);
  const down = p.rope?.len;
  // haul on the rope with the other hand
  const m = g.hands.muzzle.toArray();
  const k = m.map((v, i) => v + (bite[i] - v) * (0.35 / Math.hypot(bite[0] - m[0], bite[1] - m[1], bite[2] - m[2])));
  window.hand('right', k, bite);
  await window.run(2);
  X.press('right', 1, 1);
  await window.run(2);
  const on = g.head.right.rope;
  const before = p.rope.len;
  const s = X.sources.right.gripSpace.p.slice();
  for (let i = 0; i < 15; i++) {
    X.pose('right', [s[0], s[1] - 0.02 * (i + 1), s[2]], window.q(0, 0));
    await window.run(1);
  }
  const after = p.rope.len;
  X.press('right', 1, 0);
  await window.run(1);
  const pulses = X.pulses.length;
  await window.press('left', 0);
  return { to, mark, a, bite, len, up, down, rise: b.y - a.y, on, before, after, free: !p.rope, pulses };
});
ok('a ring marks where the hook would bite', r.mark);
ok('the hook bites where the launcher points', r.bite && Math.hypot(...r.bite.map((v, i) => v - r.to[i])) < 1.2, r.bite && Math.hypot(...r.bite.map((v, i) => v - r.to[i])).toFixed(2));
ok('A pulls you up the rope, B lets it out', r.up < r.len - 1 && r.rise > 0.8 && r.down > r.up + 0.8, [r.len, r.up, r.down].map((v) => +v?.toFixed(2)));
ok('a hand on the rope hauls you up', r.on && r.after < r.before - 0.2, [r.before, r.after].map((v) => +v?.toFixed(2)));
ok('the trigger lets go; the controllers could be felt', r.free && r.pulses > 2, r.pulses);

// ---- hands on the rock
r = await js(async () => {
  const { game: g } = window.PITCH;
  const c = g.cave;
  const p = g.player;
  const X = window.__xr;
  await window.run(150);
  g.reset(1);
  await window.run(30);
  // the nearest wall one can reach
  let best = null;
  for (let a = 0; a < 64; a++) {
    const dx = Math.cos((a / 32) * Math.PI);
    const dz = Math.sin((a / 32) * Math.PI);
    const t = c.ray(p.x, p.eyeY - 0.15, p.z, dx, 0, dz, 12, 0.02);
    if (t < 12 && (!best || t < best.t)) best = { t, dx, dz };
  }
  if (best.t > 0.6) {
    p.x += best.dx * (best.t - 0.5);
    p.z += best.dz * (best.t - 0.5);
    p.collide(0);
    await window.run(3);
  }
  const o = [p.x, p.eyeY - 0.15, p.z];
  const t = c.ray(...o, best.dx, 0, best.dz, 2, 0.02);
  const at = [o[0] + best.dx * (t - 0.03), o[1], o[2] + best.dz * (t - 0.03)];
  window.hand('right', at, [at[0] + best.dx, at[1], at[2] + best.dz]);
  await window.run(2);
  const a = window.you();
  X.press('right', 1, 1);
  await window.run(2);
  const held = !!g.head.right.at;
  const s = X.sources.right.gripSpace.p.slice();
  for (let i = 0; i < 30; i++) {
    X.pose('right', [s[0], s[1] - 0.014 * (i + 1), s[2]], X.sources.right.gripSpace.q);
    await window.run(1);
  }
  const b = window.you();
  await window.run(40);
  const still = window.you();
  const gap = g.head.right.at ? g.head.right.p.distanceTo(g.head.right.at) : 9;
  const wind = p.wind;
  X.press('right', 1, 0);
  await window.run(60);
  return { reach: t, held, a, b, still, gap, wind, c: window.you() };
});
ok('a squeezed hand holds on to the rock', r.held && r.b.hold, `${r.reach.toFixed(2)} m away`);
ok('pull the hand down 42 cm: your eyes go up 42 cm', Math.abs(r.b.eye - r.a.eye - 0.42) < 0.06, [r.b.eye - r.a.eye, r.b.y - r.a.y, r.a.h, r.b.h].map((v) => v.toFixed(3)));
ok('you hang there, and the grip tires', Math.abs(r.still.y - r.b.y) < 0.03 && r.gap < 0.03 && r.wind < 8.9, [(r.still.y - r.b.y).toFixed(3), r.gap.toFixed(3), r.wind.toFixed(1)]);
ok('let go: you come down again', r.c.y < r.b.y - 0.2 && !r.c.hold);

// ---- the rest of the buttons
r = await js(async () => {
  const { game: g, stage: s } = window.PITCH;
  const n = g.flares;
  await window.press('left', 4);
  const lit = s.flares.list.length;
  const lamp = s.lamp.on;
  await window.press('right', 0);
  const off = s.lamp.on;
  await window.press('right', 0);
  await window.press('left', 5);
  const a = { state: g.state, sheet: g.head.panel.o.visible };
  window.hand('right', g.head.right.p.toArray(), window.spot(0));
  await window.run(3);
  await window.press('right', 0);
  return { used: n - g.flares, lit, lamp, off, a, b: g.state };
});
ok('X throws a flare', r.used === 1 && r.lit === 1);
ok('the torch trigger is its switch', r.lamp && !r.off);
ok('Y opens the menu, "Go on" closes it', r.a.state === 'pause' && r.a.sheet && r.b === 'play', r);

// ---- a fall that kills, and waking up
r = await js(async () => {
  const { game: g } = window.PITCH;
  const b = [];
  g.player.damage(500, 'fall');
  await window.run(2);
  const was = g.state;
  const t = performance.now();
  while (performance.now() - t < 6000) {
    await window.run(1);
    b.push(g.head.black.now);
    if (g.state === 'play' && g.head.black.now === 0) break;
  }
  return { was, dark: Math.max(...b), end: b.at(-1), you: window.you() };
});
ok('you die in the dark and wake where you last stood', r.was === 'dead' && r.dark > 0.98 && r.end === 0 && r.you.health === 100 && r.you.state === 'play', [r.dark, r.end]);

// ---- a cell that changes its level of detail: for a moment both are there, each with the grains the other leaves out; then only the new one
r = await js(async () => {
  const { rooms } = window.PITCH.stage;
  const wait = (ms) => new Promise((f) => setTimeout(f, ms));
  await wait(500);
  await window.run(3);
  await wait(500);
  await window.run(3);
  const all = [...rooms.live.values()].flatMap((v) => v.lots || []);
  const look = () => all.reduce((o, m) => ((o.sure += m.eye.n), (o.come += m.change[0].eye.n), (o.go += m.change[1].eye.n), (o.fade = Math.max(o.fade, m.change[0].visible ? m.change[0].material.uniforms.uFade.value : 0)), o), { sure: 0, come: 0, go: 0, fade: 0 });
  const was = look();
  const near = rooms.near;
  rooms.near = 0.01;
  await window.run(1);
  const start = look();
  await wait(60);
  await window.run(1);
  const mid = look();
  for (let i = 0; i < 12; i++) await wait(50), await window.run(1);
  const end = look();
  rooms.near = near;
  for (let i = 0; i < 12; i++) await wait(50), await window.run(1);
  return { was, start, mid, end, back: look() };
});
ok('levels of detail change grain by grain', r.was.come === 0 && r.start.come > 0 && r.start.come === r.start.go && r.start.sure + r.start.come === r.was.sure && r.mid.fade > 0 && r.mid.fade <= 1 && r.end.come + r.end.go === 0 && r.end.sure === r.was.sure && r.back.sure === r.was.sure, r);

// ---- a headset that cannot keep up gives up picture a step at a time, and the player has the last word
r = await js(() => {
  const { head } = window.PITCH.game;
  const u = window.PITCH.stage.rooms.look.base.uRich;
  const at = [];
  for (let k = 0; k < 5; k++) head.ease(k), at.push([u.value, +window.PITCH.stage.rooms.near.toFixed(2), +window.PITCH.stage.tier.far.toFixed(1)]);
  const row = head.settings().find((q) => q.name.startsWith('Picture'));
  row.set(1);
  const best = [u.value, head.step];
  row.set(0);
  return { at, best, step: head.step };
});
ok('the picture gives way in steps, and "Best" brings it back', r.at.every((q, i) => !i || q.every((v, j) => v <= r.at[i - 1][j])) && r.at[4][0] === 0 && r.best[0] === 2 && r.step === 0, r.at);

// ---- one picture for both eyes, drawn in earnest; the headset comes off
r = await js(async () => {
  window.DRAW = true;
  const { stage: s } = window.PITCH;
  await window.run(2);
  const i = { ...s.renderer.info.render };
  window.DRAW = false;
  await window.__xr.session.end();
  window.PITCH.hold = false;
  await new Promise((f) => setTimeout(f, 200));
  return { i, state: window.PITCH.game.state, card: document.querySelector('.menu.on h1')?.textContent, back: document.querySelector('.btns .main')?.textContent };
});
ok('both eyes are drawn within a headset\'s means', r.i.triangles > 2e4 && r.i.triangles < 9e5 && r.i.calls < 120, `${r.i.triangles} triangles, ${r.i.calls} calls`);
ok('headset off: the game waits, with a way back in', r.state === 'pause' && r.card === 'Pause' && r.back === 'Back into VR', r);
r = await js(() => window.took.sort((a, b) => a - b));
console.log(`     one frame's thinking, without the picture: ${r[r.length >> 1].toFixed(2)} ms, 99 % under ${r[Math.floor(r.length * 0.99)].toFixed(1)} ms (${r.length} frames, on this computer)`);
ok('no errors on the way', !page.errors.length && !said.length, [...page.errors, ...said].slice(0, 3));

console.log(`${bad ? `${bad} FAILED` : 'all well'}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
await browser.close();
process.exit(bad ? 1 : 0);
