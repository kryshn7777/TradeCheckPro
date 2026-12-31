#!/usr/bin/env node
/* THE LANTERN: sets every recording of the sound pack as loud as the synthesised sound it replaces (src/audio/samplePack.js SAMPLES).
 *   node tools/abyssal-tether-3d/sfx/match.mjs [--write] [--only a,b]
 * Each name is played twice through the real AudioManager3D into an OfflineAudioContext in headless Chromium: once synthesised, once recorded. Compared is
 * the loudest 50 ms of each, weighted roughly as the ear does. --write puts the difference into the table (its second column). Exit 1: a name that never
 * played, NaN, clipping. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.resolve(HERE, '../../../public/abyssal-tether-3d');
const { loadPlaywright, CHROMIUM_ARGS } = createRequire(import.meta.url)('../e2e/playwright.cjs');
const argv = process.argv.slice(2);
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>match</title>');
  const f = path.join(GAME, u.slice(5));
  if (!u.startsWith('/game/') || !f.startsWith(GAME) || !fs.existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await loadPlaywright().chromium.launch({ args: CHROMIUM_ARGS });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const rows = await page.evaluate(async (only) => {
  const I = (f) => import('/game/src/' + f);
  const cfg = await I('sim/config3d.js');
  const { Level3D } = await I('sim/level3d.js');
  const { AudioManager3D } = await I('audio/audio3d.js');
  const { SAMPLES } = await I('audio/samplePack.js');
  const reg = [(await I('audio/weaponSfx.js')).registerWeaponSfx, (await I('audio/looseSfx.js')).registerLooseSfx, (await I('audio/tetherSfx.js')).registerTetherSfx, (await I('audio/oozeSfx.js')).registerOozeSfx, (await I('audio/masonAttackSfx.js')).registerMasonAttackSfx];
  for (const [k, f] of Object.entries(await I('audio/knockerSfx.js'))) if (/^register/.test(k)) reg.push(f);
  const level = new Level3D(undefined, 'normal');
  const sr = 48000;
  const P = { x: 0.6, y: 1.2, z: -1.6, hand: 'right', speed: 9, strength: 0.8, intensity: 0.8, impact: 12, distance: 2, tone: 0, gong: false };
  const beat = (b) => (a) => a._onDeathBeat({ beat: b });
  const L = {
    step: (a, g) => a._mov.footstep(0.8, g), land: (a) => a._sfxLand(0.7, true), wall: (a) => a._sfxWall({ impact: 12 }), jump: (a) => a._sfxJump(), grit: (a) => a._sfxGrit(0.7),
    fire: (a) => a._sfxFire({ hand: 'right', target: true, dur: 0.2, x: 3, y: 5, z: -4 }), catch: (a) => a._sfxCatch({ hand: 'right' }, 0.6, 0), holster: (a) => a._sfxHolster(true),
    lamp: (a) => a._sfxLampCatch(P), hurt: (a) => a._sfxHurt(0.6), drip: (a) => a._sfxDrip(), iron: (a) => a._amb._iron(), creak: (a) => a._sfxCreak(), chain: (a) => a._amb._chain(),
    crumble: (a) => a._sfxBreak(P, 2), break: (a) => a._sfxBreak(P, 1), gate: (a) => a._sfxGateDrop(1, 2, -3), debris: (a) => a._sfxDebris({ x: 1, y: 1, z: -2 }), ratchet: (a) => a._sfxRatchet(P), bell: (a) => a._onBellRing(P),
    dthud: beat('drop'), dgasp: beat('flutter'), dsigh: beat('lidsShut'), dbreath: beat('breath'), dbite: beat('bite'), dchew: beat('chew'), dswallow: beat('swallow'), dsplat: beat('splat'),
    c2Creak: (a) => a._onC2Creak(P), c2Crash: (a) => a._onC2Crash(P), c2Knock: (a) => a._onC2Knock(P), c2Grind: (a) => a._onC2Grind(P), c2Shutter: (a) => a._onC2Shutter(P),
    c2Gong: (a) => a._onTollEmit({ ...P, kind: 'gong', source: 'gong', big: true, ring: true }), c2Chime: (a) => a._onTollEmit({ ...P, kind: 'chime', source: 'chime' }),
    hookClick: (a) => a._onHookClick(P), uWhip: (a) => a._onUsherWhip(P), roachSquish: (a) => a._onRoachSquish({ ...P, n: 1 }),
  };
  const b1 = (fc, hp) => { const k = Math.tan((Math.PI * fc) / sr); return hp ? [1 / (1 + k), -1 / (1 + k), (k - 1) / (k + 1)] : [k / (1 + k), k / (1 + k), (k - 1) / (k + 1)]; };
  const run = (x, [p, q, r]) => { let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const y = p * x[i] + q * a - r * b; a = x[i]; b = y; x[i] = y; } return x; };
  const loud = (buf) => {
    let best = 0, peak = 0, nan = 0;
    const chans = [0, 1].map((c) => { const s = buf.getChannelData(c).slice(Math.floor(sr * 0.58)); for (const v of s) { if (v !== v) nan++; else if (Math.abs(v) > peak) peak = Math.abs(v); } return run(run(s, b1(250, true)), b1(9000, false)); });
    const w = 2400, n = chans[0].length;
    for (let i = 0; i + w < n; i += 480) { let e = 0; for (const s of chans) for (let j = i; j < i + w; j++) e += s[j] * s[j]; if (e > best) best = e; }
    return { db: 10 * Math.log10(best / (2 * w) + 1e-12), peak, nan };
  };
  let pack = null;
  const render = async (name, sampled) => {
    const ctx = new OfflineAudioContext(2, sr * 4.6, sr);
    const audio = new AudioManager3D(new cfg.EventBus(), Object.assign({}, cfg.SETTINGS_DEFAULTS, { volume: 1 }));
    for (const f of reg) f(audio);
    audio._attachContext(ctx);
    if (!pack) { audio._pack.state = 'loading'; await audio._pack.open(await (await fetch('/game/assets/audio/sfx/pack.bin')).arrayBuffer()); pack = audio._pack.buffers; }
    audio._pack.buffers = sampled ? pack : {};
    audio._pack.state = 'ready';
    const el = new Float64Array(16); el[0] = el[5] = el[10] = el[15] = 1; el[13] = 1.6;
    const g = { state: 'playing', sectionIndex: 0, diff: { lethalImpact: 17 }, level, settings: audio.settings, renderer: { camera: { matrixWorld: { elements: el } } },
      input: { handPose: (h, o) => Object.assign(o, { x: h === 'left' ? -0.3 : 0.3, y: 1.2, z: -0.4 }) }, player: { x: 0, y: 1, z: 0, rx: 0, ry: 1, rz: 0, vx: 0, vy: 0, vz: 0, grounded: true, alive: true, tension: 0, groundSolid: { kind: 'stone' } } };
    let err = '', began = false;
    const b0 = audio._begin;
    audio._begin = function (n, ...r) { const v = b0.call(this, n, ...r); if (n === name && v) began = true; return v; };
    ctx.suspend(0.1).then(() => { audio._pauseFlag = false; audio._state = 'playing'; audio._mixBuses(ctx.currentTime, 'playing'); audio.kMuffle.force(audio._nyq, ctx.currentTime, 0.01); audio._ly = 1.6; ctx.resume(); });
    ctx.suspend(0.6).then(() => {
      try {
        if (L[name]) L[name](audio, g);
        else { const o = audio._sfx.opts(); o.x = P.x; o.y = P.y; o.z = P.z; o.hand = 'right'; o.dist = 2; audio._sfx.play(name, 0.7, o); }
      } catch (e) { err = e.message; }
      ctx.resume();
    });
    const r = loud(await ctx.startRendering());
    return { ...r, err, began };
  };
  const out = [];
  for (const name of Object.keys(SAMPLES)) {
    if (only && !only.includes(name)) continue;
    const a = await render(name, false);
    const b = await render(name, true);
    out.push({ name, slot: SAMPLES[name][0], now: SAMPLES[name][1], synth: a.db, rec: b.db, peak: b.peak, nan: a.nan + b.nan, err: a.err || b.err, began: a.began && b.began });
  }
  return out;
}, only);
await browser.close();
server.close();
let bad = 0;
const file = path.join(GAME, 'src/audio/samplePack.js');
let src = fs.readFileSync(file, 'utf8');
for (const r of rows) {
  const off = r.err || !r.began || r.nan || r.peak > 0.995;
  if (off) bad++;
  const to = Math.round(Math.min(8, Math.max(-24, r.now + r.synth - r.rec)) * 2) / 2;
  console.log(`${r.name.padEnd(22)}${r.slot.padEnd(16)}synth ${r.synth.toFixed(1).padStart(6)}  recorded ${r.rec.toFixed(1).padStart(6)}  ${String(r.now).padStart(5)} -> ${String(to).padStart(5)} dB${off ? '  !! ' + (r.err || (r.began ? 'clips / NaN' : 'never played')) : ''}`);
  if (argv.includes('--write') && !off) {
    const re = new RegExp(`^(  '?${r.name.replace('.', '\\.')}'?: \\['[a-z_]+', )-?[0-9.]+`, 'm');
    src = src.replace(re, `$1${to}`);
  }
}
if (argv.includes('--write')) fs.writeFileSync(file, src);
console.log(bad ? `${bad} BAD of ${rows.length}` : `${rows.length} matched`);
process.exit(bad ? 1 : 0);
