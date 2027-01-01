/**
 * What the ears get, measured: node tools/pitch/ears.mjs [OUT.raw]
 * Renders the cave's sound (src/sound.js, src/ears.js) without loudspeakers and checks that a sound that circles you goes from ear to ear, that what is behind you is duller,
 * that a wall on the right answers on the right as late as it is far, that open space does not answer, and that a sound behind rock comes out of the opening.
 * OUT.raw: the circling sound, 16 bit stereo, 48 kHz.
 */
import fs from 'node:fs';
import { launch, newPage } from '../abyssal-tether-3d/release/lib/browser.mjs';
import { createStaticServer } from '../abyssal-tether-3d/release/lib/server.mjs';

const srv = await createStaticServer({ root: new URL('../../public', import.meta.url).pathname, prefix: '/', prodHeaders: false }).start();
const b = await launch();
const page = await newPage(await b.newContext(), {});
await page.route('**/ears.html', (r) => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
await page.goto(`${srv.base}pitch/ears.html`);
const out = await page.evaluate(async () => {
  const SR = 48000;
  const { Sound } = await import('./src/sound.js');
  const { round, WAYS } = await import('./src/ears.js');
  const noWall = { ray: () => Infinity, blocked: () => false };
  const click = (c) => {
    const n = c.createBuffer(1, 480, SR);
    n.getChannelData(0).forEach((_, i, d) => (d[i] = (Math.random() * 2 - 1) * (1 - i / 480)));
    return n;
  };
  const hiss = (c, s) => {
    const n = c.createBuffer(1, s * SR, SR);
    n.getChannelData(0).forEach((_, i, d) => (d[i] = (Math.random() * 2 - 1) * 0.3));
    return n;
  };
  const render = async (len, { much = 1, cave = noWall, few = false, room = 'choke', dry = false }, go) => {
    const off = new OfflineAudioContext(2, SR * len, SR);
    window.AudioContext = function () {
      return off;
    };
    const resume = off.resume.bind(off);
    off.resume = () => {};
    const S = new Sound(cave);
    Object.assign(S, { much, few, lp: [0, 0, 0] });
    S.load = () => {};
    S.start();
    S.buf = { click: [click(off)], hiss: [hiss(off, len)] };
    S.room(room);
    const eye = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } };
    S.listen(eye);
    for (let i = 0; i < 30; i++) S.walls.update();
    if (dry) for (const w of S.wet) w.v.disconnect();
    for (let t = 0.02; t < len; t += 0.02) off.suspend(t).then(() => (S.update(0.02), resume()));
    go(S);
    const o = await off.startRendering();
    return [o.getChannelData(0), o.getChannelData(1)];
  };
  const level = (d, a, z) => {
    let e = 0;
    for (let i = (a * SR) | 0; i < z * SR; i++) e += d[i] ** 2;
    return 10 * Math.log10(e / ((z - a) * SR) + 1e-12);
  };
  const bright = (d, a, z) => {
    // how much of it is high: the difference between neighbours against the whole
    let h = 0;
    let e = 0;
    for (let i = (a * SR) | 0; i < z * SR; i++) (h += (d[i] - d[i - 1]) ** 2), (e += d[i] ** 2);
    return 10 * Math.log10(h / e);
  };
  const R = {};
  // round you once in four seconds, beginning on the right and going to the back
  const circle = (S) => S.play('hiss', { path: S.circle(4, 1, 0), secs: 4, gain: 0, wet: 0 });
  const [full, off] = await Promise.all([render(4.1, { dry: true }, circle), render(4.1, { much: 0, dry: true }, circle)]);
  const sides = (o) => [0.1, 1, 2, 3].map((t) => +(level(o[1], t - 0.08, t + 0.08) - level(o[0], t - 0.08, t + 0.08)).toFixed(1));
  R.sides = sides(full);
  R.sides0 = sides(off);
  R.dull = +(bright(full[0], 2.9, 3.1) - bright(full[0], 0.9, 1.1)).toFixed(1);
  // one wall, 12 m to the right: 70 ms
  const wall = { ray: (x, y, z, dx) => (dx > 0.9 ? 12 / dx : Infinity), blocked: () => false };
  const T0 = 1.2; // (the walls have been felt for by then)
  const clap = (S) => S.play('click', { at: { x: 0, y: 0, z: -1 }, gain: 6, wet: 2, delay: T0 - 1 / 343 });
  const [w, none] = await Promise.all([render(2, { cave: wall, dry: true }, clap), render(2, { dry: true }, clap)]);
  R.echo = [0, 1].map((e) => +level(w[e], T0 + 0.065, T0 + 0.09).toFixed(1));
  R.open = [0, 1].map((e) => +level(none[e], T0 + 0.065, T0 + 0.09).toFixed(1));
  // (from the clap itself to its echo, as they arrive)
  const heard = (from) => {
    for (let i = (from * SR) | 0; i < 2 * SR; i++) if (Math.abs(w[1][i]) > 0.02) return i / SR;
    return 0;
  };
  const clapAt = heard(T0 - 0.02);
  R.late = +((heard(clapAt + 0.04) - clapAt) * 1000).toFixed(1);
  // rock ahead with a hole on the left: what sounds behind it comes from the left
  const blocked = (ax, ay, az, bx, by, bz) => {
    if (az > -5 === bz > -5) return false;
    const k = (-5 - az) / (bz - az);
    const x = ax + (bx - ax) * k;
    return !(x < -5 && x > -9);
  };
  const ways = WAYS.map((v) => (v[2] < -0.1 ? (v[0] < -0.4 ? 20 : 5 / -v[2]) : 20));
  const q = round({ blocked }, [0, 0, 0], ways, 1, 0, -12);
  R.corner = [+q.x.toFixed(1), +q.z.toFixed(1), +q.d.toFixed(1), q.cut | 0];
  // all of it at once must not clip
  const loud = await render(2, { room: 'throat' }, (S) => {
    for (let i = 0; i < 20; i++) S.play(i % 2 ? 'hiss' : 'click', { at: { x: Math.cos(i) * 2, y: 0, z: Math.sin(i) * 2 }, gain: -6, delay: i * 0.05 });
  });
  R.peak = +Math.max(...loud.map((d) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0))).toFixed(2);
  // something near on the left, in the room that echoes most: it must still be on the left. And its roar right before you
  const box = { ray: (x, y, z, ...d) => Math.min(...[7, 5, 9].map((w, i) => w / Math.max(1e-6, Math.abs(d[i])))), blocked: () => false };
  const [deep, roar] = await Promise.all([
    render(2, { room: 'throat', cave: box }, (S) => S.play('hiss', { at: { x: -6, y: 0, z: -2 }, ref: 4.5 })),
    render(2, { room: 'throat', cave: box }, (S) => [0, 1, 2].forEach(() => S.play('hiss', { at: { x: 0.5, y: 0, z: -2 }, ref: 9, gain: 18, wet: 1.8 }))),
  ]);
  R.deep = +(level(deep[0], 1, 2) - level(deep[1], 1, 2)).toFixed(1);
  R.roar = +Math.max(...roar.map((d) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0))).toFixed(2);
  const pcm = new Int16Array(full[0].length * 2);
  full[0].forEach((v, i) => ((pcm[i * 2] = Math.max(-1, Math.min(1, v)) * 32767), (pcm[i * 2 + 1] = Math.max(-1, Math.min(1, full[1][i])) * 32767)));
  let s = '';
  const u = new Uint8Array(pcm.buffer);
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return { R, pcm: btoa(s) };
});
await b.close();
await srv.close?.();
const { R } = out;
if (process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(out.pcm, 'base64'));
let bad = 0;
const ok = (name, good, what) => (console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${what}`), good || bad++);
ok('a sound that circles you goes from ear to ear (right, behind, left, ahead; dB)', R.sides[0] > 15 && R.sides[2] < -15 && Math.abs(R.sides[1]) < 6 && Math.abs(R.sides[3]) < 6, `${R.sides.join(', ')} (with the setting at nought: ${R.sides0.join(', ')})`);
ok('what is ahead is brighter than what is behind (dB)', R.dull > 2, R.dull);
ok('a wall on the right answers on the right (dB left, right)', R.echo[1] - R.echo[0] > 8, R.echo.join(', '));
ok('as late as it is far (70 ms)', R.late > 62 && R.late < 80, `${R.late} ms`);
ok('open space does not answer (dB)', Math.max(...R.open) < R.echo[1] - 25, R.open.join(', '));
ok('round the corner: it comes out of the hole on the left (x, z, metres, Hz)', R.corner[0] < -3 && R.corner[2] > 12 && R.corner[3] > 1500, R.corner.join(', '));
ok('where it echoes most, it still has its side (dB)', R.deep > 7, R.deep);
ok('nothing clips, however loud', R.peak < 1 && R.roar < 1, `${R.peak}, ${R.roar}`);
process.exit(bad ? 1 : 0);
