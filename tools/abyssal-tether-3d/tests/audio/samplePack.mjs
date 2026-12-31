// Node tests of the recorded sounds (src/audio/samplePack.js, docs/abyssal-tether-3d/plans/SFX_SOURCES.md): the pack file, the table, and one voice on a
// recording context: the recording is heard, the synthesis is led away, a far sound comes late, a stolen voice fades, no pack = the old sound.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const PUB = new URL('../../../../public/abyssal-tether-3d/', import.meta.url);
const S = await import(new URL('src/audio/samplePack.js', PUB).href);
const picks = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../sfx/picks.json', import.meta.url)), 'utf8'));
const doc = fs.readFileSync(fileURLToPath(new URL('../../../../docs/abyssal-tether-3d/plans/SFX_SOURCES.md', import.meta.url)), 'utf8');
const src = ['audio3d', 'ambience3d', 'movement3d', 'lampholdSfx', 'roachSfx', 'sfxBank', 'weaponSfx', 'looseSfx', 'tetherSfx', 'knockerSfx', 'oozeSfx', 'masonAttackSfx'].map((f) => fs.readFileSync(new URL(`src/audio/${f}.js`, PUB), 'utf8')).join('\n');
let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};

const raw = fs.readFileSync(new URL('assets/audio/sfx/pack.bin', PUB));
const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const p = S.readPack(ab);
{
  let secs = 0;
  let good = true;
  let end = 0;
  for (const s of Object.keys(p.slots))
    for (const [at, len, d] of p.slots[s]) {
      secs += d;
      end = Math.max(end, p.base + at + len);
      if (raw.toString('latin1', p.base + at, p.base + at + 4) !== 'OggS' || !(d > 0.03 && d < 5)) good = false;
    }
  ok(good && end === raw.length, 'every take is an Ogg clip of a sane length and the file ends with the last one');
  ok(raw.length < 1.6e6, `the pack stays small: ${(raw.length / 1024).toFixed(0)} KB`);
  ok(secs < 130, `decoded it stays under 24 MB: ${secs.toFixed(0)} s`);
  ok(Object.keys(p.slots).sort().join() === Object.keys(picks.slots).sort().join() && Object.keys(p.slots).every((s) => p.slots[s].length === picks.slots[s].length), 'the pack is the one picks.json describes');
  ok(/CC0/.test(picks.licence) && Object.keys(picks.sources).every((i) => doc.includes(`/s/${i}/`) && doc.includes(picks.sources[i].by)), 'every recording and who made it is in the doc');
  let threw = false;
  try {
    S.readPack(new ArrayBuffer(64));
  } catch {
    threw = true;
  }
  ok(threw, 'something else is not taken for a pack');
}
{
  const names = Object.keys(S.SAMPLES);
  const bad = names.filter((n) => {
    const [slot, db, under, rate] = S.SAMPLES[n];
    return !p.slots[slot] || !(db >= -24 && db <= 8) || !(under >= 0 && under <= 0.6) || !(rate >= 0.65 && rate <= 1.4);
  });
  ok(!bad.length, 'every row: a slot that exists, sane level, share and speed ' + bad.join());
  const lost = names.filter((n) => !src.includes(`'${n}'`));
  ok(!lost.length, 'every name is a sound the game makes ' + lost.join());
  const idle = Object.keys(p.slots).filter((s) => !names.some((n) => S.SAMPLES[n][0] === s));
  ok(idle.length < 12, `few takes lie idle: ${idle.join()}`);
}
{
  const node = (kind) => ({ kind, to: [], gain: { value: 1 }, playbackRate: { value: 1 }, connect(n) { this.to.push(n); }, start(t) { this.at = t; }, stop() {} });
  const ctx = { createGain: () => node('gain'), createBufferSource: () => node('src'), decodeAudioData: async (b) => ({ duration: b.byteLength / 1000 }) };
  const pack = new S.SamplePack({ ctx });
  const voice = () => ({ main: node('main'), out: null, nodes: [], sources: [], t0: 10, at: 0, end: 10.2, sample: null, sampleS: 0 });
  const v0 = voice();
  v0.out = v0.main;
  ok(!pack.take('step.stone', v0) && v0.out === v0.main && !v0.nodes.length, 'no pack yet: the voice is as it was');
  await pack.open(ab);
  ok(pack.state === 'ready' && Object.keys(pack.buffers).length === Object.keys(p.slots).length, 'the pack opens');
  const v = voice();
  ok(pack.take('step.stone', v) && v.out !== v.main && v.out.to.length === 0, 'the synthesised step leads nowhere');
  const g = v.nodes[1];
  ok(v.nodes[0].to[0] === g && g.to[0] === v.main && Math.abs(20 * Math.log10(g.gain.value) - S.SAMPLES['step.stone'][1]) < 1e-9, 'the recorded one goes to the voice, at the level of the table');
  v.at = 10.4;
  pack.start(v);
  ok(v.sources[0].at === 10.4 && v.end >= 10.4 + v.sampleS && v.sample === null, 'a far one comes late and is not cut off');
  const w = voice();
  pack.take('land.stone', w);
  ok(w.out.to[0] === w.main && Math.abs(w.out.gain.value - S.SAMPLES['land.stone'][2]) < 1e-9, 'where the table says so the old sound stays under it');
  const seen = new Set();
  const rates = new Set();
  for (let i = 0; i < 12; i++) {
    const x = voice();
    pack.take('step.stone', x);
    seen.add(x.nodes[0].buffer);
    rates.add(x.nodes[0].playbackRate.value);
  }
  ok(seen.size === p.slots.step_stone.length && rates.size >= 6, 'steps do not repeat: all takes, changing speeds');
  ok(!pack.take('no.such', voice()), 'an unknown name is left alone');
  const a = fs.readFileSync(new URL('src/audio/audio3d.js', PUB), 'utf8');
  ok(/v\.main\.gain\.setTargetAtTime\(0, now, fade\)/.test(a) && /if \(v\.sample\) this\._pack\.start\(v\);/.test(a) && /this\._pack\.take\(name, v\);/.test(a), 'the manager: takes it in _begin, starts it in _commit, fades what is heard');
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
