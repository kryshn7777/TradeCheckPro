/**
 * PITCH - ending.mjs: the end of the demo, played on the real page from the last ledge to the last card; only the pictures are left out.   node tools/pitch/ending.mjs [vr]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(HERE, '../abyssal-tether-3d/');
const { launch, newPage, until } = await import(`${LIB}release/lib/browser.mjs`);
const { createStaticServer } = await import(`${LIB}release/lib/server.mjs`);
const VR = process.argv[2] === 'vr';
const srv = await createStaticServer({ root: path.join(HERE, '../../public'), prefix: '/', prodHeaders: false }).start();
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 });
if (VR) await ctx.addInitScript(fs.readFileSync(`${LIB}tests/input/pw/mockxr.js`, 'utf8').replace('framebufferWidth = 1600', 'framebufferWidth = 320').replace('framebufferHeight = 800', 'framebufferHeight = 160'));
const page = await newPage(ctx, { viewport: { width: 320, height: 180 } });
const said = [];
page.on('console', (m) => m.type() === 'error' && said.push(m.text().slice(0, 300)));
let bad = 0;
const ok = (name, v, more = '') => {
  if (!v) bad++;
  console.log(`${v ? 'ok  ' : 'FAIL'} ${name}${more !== '' ? `  (${typeof more === 'string' ? more : JSON.stringify(more)})` : ''}`);
};
const t0 = Date.now();
await page.goto(`${srv.base}pitch/index.html?${VR ? 'vr&q=vr' : 'q=low'}`, { waitUntil: 'domcontentloaded' });
await until(() => page.evaluate(() => !!window.PITCH?.ready), { timeout: 100000, label: 'the page' });
if (VR) {
  await page.click('.btns .main');
  await until(() => page.evaluate(() => window.PITCH.game.head.on), { timeout: 20000, label: 'the session' });
}
const r = await page.evaluate(async () => {
  const { game: g } = window.PITCH;
  await g.masonReady;
  const F = g.finale;
  const p = g.player;
  const X = window.__xr;
  const on = !!g.head?.on;
  if (on) X.connect();
  let want = 0;
  let done = null;
  const f = g.frame.bind(g);
  g.stage.post.render = () => {};
  const out = { order: [], most: 0, torch: 0, turned: 0, sounds: new Set(), left: 0 };
  const play = g.sound.play.bind(g.sound);
  g.sound.play = (n, o) => (out.sounds.add(`${F.at}:${n}`), play(n, o));
  let was = null;
  let yaw = null;
  const step = (xr) => {
    f(1 / 60, xr);
    if (F.at !== was) out.order.push((was = F.at));
    if (F.at === 'river') out.torch = Math.max(out.torch, F.torch);
    // nothing but you turns your head
    if (yaw !== null && ['dying', 'comes', 'river', 'hall'].includes(F.at) && F.at === out.same) out.turned = Math.max(out.turned, Math.abs(p.yaw - yaw));
    yaw = p.yaw;
    out.same = F.at;
  };
  // (in a headset the pictures come from the session, and each is given the same time)
  window.PITCH.hold = true;
  g.frame = (dt, xr) => {
    step(xr);
    if (--want <= 0) {
      window.PITCH.hold = true;
      done?.();
    }
  };
  const run = async (n) => {
    if (on) return new Promise((q) => ((want = n), (done = q), (window.PITCH.hold = false)));
    for (let i = 0; i < n; i++) step(false);
    await new Promise((q) => setTimeout(q, 0));
  };
  const last = g.cave.last;
  g.reset(last);
  g.play();
  const quit = g.pause.bind(g);
  g.pause = () => {}; // (a page nobody has clicked on loses the mouse at once)
  await run(10);
  while (!g.stage.rooms.has(last)) await run(3);
  const q = g.cave.goal;
  // under the last ledge nothing happens yet
  p.place(q[0] - 7.4, q[1] - 2.6, q[2] + 2.2, 0);
  await run(20);
  out.early = F.at;
  p.place(q[0] - 5.3, q[1] + 0.5, q[2] + 1.5, Math.atan2(-8.6, 3.3));
  let n = 0;
  while (F.at !== 'comes' && n++ < 900) await run(2);
  out.at = [p.x, p.y, p.z];
  await run(190);
  const m = g.mason;
  out.seen = { parade: !!m.parade, far: Math.hypot(m.x - p.x, m.y - p.eyeY, m.z - p.z) };
  n = 0;
  while (F.at !== 'hall' && n++ < 1500) await run(2);
  out.hall = { x: p.x, y: p.y, z: p.z, here: g.stage.here, crowd: !!g.crowd?.ready };
  n = 0;
  while (F.at === 'hall' && n++ < 2500) {
    await run(2);
    if (g.crowd.body.visible) {
      const e = g.stage.camera.matrixWorld.elements;
      const d = [m.x - p.x, m.y - p.eyeY, m.z - p.z];
      const l = Math.hypot(...d);
      out.face = { far: l, front: -(d[0] * e[8] + d[1] * e[9] + d[2] * e[10]) / l };
    }
  }
  n = 0;
  while (g.state === 'play' && n++ < 400) await run(2);
  await new Promise((w) => setTimeout(w, 300));
  out.state = g.state;
  out.title = on ? g.head.panel.cfg?.title : document.querySelector('.card h1, .card h2')?.textContent;
  out.text = on ? g.head.panel.cfg?.text : document.querySelector('.card')?.textContent;
  out.buttons = on ? g.head.panel.cfg?.buttons.map((b) => b[0]) : [...document.querySelectorAll('.card button')].map((b) => b.textContent);
  // and once more from the top
  g.reset(0);
  g.play();
  await run(6);
  out.again = { at: F.at, lamp: g.stage.lamp.now, room: g.stage.here, black: g.head?.black?.to ?? 0, state: g.state, day: g.day.e.i };
  g.pause = quit;
  out.sounds = [...out.sounds];
  return out;
});
ok('below the last ledge nothing happens yet', r.early === null, String(r.early));
ok('one thing after the other', r.order.filter(Boolean).join(' ') === 'dying comes falls river over hall black' || r.order.filter(Boolean).join(' ') === 'dying comes falls river over hall', r.order.join(' '));
ok('it comes near and looks at you', r.seen.parade && r.seen.far > 1.2 && r.seen.far < 6, r.seen);
ok('on the river the torch comes back for a moment', r.torch > 0.4, r.torch);
ok('nothing ever turns your head', r.turned < 0.02, r.turned);
ok('you wake up in the hall, and the others are there', r.hall.crowd && r.hall.here > 10, r.hall);
ok('in the last light one of them stands before you', r.face && r.face.far > 1.8 && r.face.far < 4.5 && r.face.front > 0.8, r.face);
ok('it can be heard', ['comes:mason_scream2', 'falls:splash', 'river:splash', 'river:mason_roar2', 'over:body_fall', 'hall:squish', 'hall:mason_scream2', 'black:monster_breath'].every((s) => r.sounds.includes(s)), r.sounds.filter((s) => /mason|monster|squish/.test(s)).join(' '));
ok('the last card', r.state === 'end' && r.title === 'Pitch' && /further down/.test(r.text) && r.buttons.length >= 2, [r.title, ...r.buttons]);
ok('and down again', r.again.at === null && r.again.state === 'play' && r.again.lamp > 0.5 && r.again.room === 0 && r.again.day > 8 && !r.again.black, r.again);
ok('no faults on the page', !said.length && !page.errors?.length, [...said, ...(page.errors || [])].slice(0, 3).join(' | '));
console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s${bad ? `, ${bad} failed` : ''}`);
await browser.close();
await srv.stop?.();
process.exit(bad ? 1 : 0);
