// Node tests of the light the stylized look draws itself (INK_STYLE.md "Pools of light, the lantern's circle, one colour per area"): the pools beside the ways
// (data/waylights.js, bake/plan_waylights.mjs), the lantern's circle (render/drawnLight.js), the dye of the cloth (render/setPieces.js), and that the baked
// light, the realistic look and level 2 know nothing of it.
import fs from 'node:fs';
import { register } from 'node:module';
const PUB = new URL('../../../../public/abyssal-tether-3d/', import.meta.url);
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'three') return { url: '${new URL('vendor/three/three.module.min.js', PUB).href}', shortCircuit: true };
  if (s.startsWith('three/addons/')) return { url: '${new URL('vendor/three/addons/', PUB).href}' + s.slice(13), shortCircuit: true };
  return next(s, c);
}`),
);
globalThis.self = globalThis;
const src = (f) => import(new URL('src/' + f, PUB).href);
const S = await src('render/inkShade.js');
const { InkStyle } = await src('render/inkStyle.js');
const { DrawnLight, LANTERN_CIRCLE, POOL_LIGHT, poolRank } = await src('render/drawnLight.js');
const { accentOf } = await src('render/setPieces.js');
const { INK_PALETTES } = await src('data/areas.js');
const { WAY_PIECES_CH1, WAY_POOLS_CH1 } = await src('data/waylights.js');
const { LEVEL_DATA_3D } = await src('data/level-data-3d.js');
const { LEVEL_DATA_CH2 } = await src('data/chapter2-data.js');
const { Level3D } = await src('sim/level3d.js');
const { SET_KINDS } = await src('sim/setPieceKinds.js');
const { setPieceBoxes } = await src('sim/setPiecePlan.js');
const { levelGiHash } = await src('render/giFormat.js');
const { levelLightmapHash } = await src('render/lightmapFormat.js').then((m) => ({ levelLightmapHash: Object.values(m).find((f) => typeof f === 'function' && /hash/i.test(f.name)) }));
const { source } = await import('../../bake/plan_waylights.mjs');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};
const lum = (o) => S.INK_LIT[o + 4] + S.INK_LIT[o + 5] + S.INK_LIT[o + 6];

// ---- the plan
{
  ok(source() === fs.readFileSync(new URL('src/data/waylights.js', PUB), 'utf8'), 'data/waylights.js is what plan_waylights.mjs writes');
  const L = new Level3D(LEVEL_DATA_3D, 'normal');
  const bare = new Level3D(Object.assign({}, LEVEL_DATA_3D, { wayPieces: null, wayPools: null }), 'normal');
  ok(levelGiHash(L) === levelGiHash(bare) && levelLightmapHash(L) === levelLightmapHash(bare), 'the baked light does not know them: no new bake');
  const solid = setPieceBoxes(WAY_PIECES_CH1, 'solid').length;
  ok(solid > 0 && L._setBoxes === bare._setBoxes + solid, 'but a candle stands in your way like any other');
  ok(WAY_PIECES_CH1.every((p) => SET_KINDS[p[0]]), 'set pieces that exist');
  ok(WAY_POOLS_CH1.every((p) => p.length === 6 && p[3] >= 2 && p[3] <= 9.5 && POOL_LIGHT[p[4]]), 'every pool has a middle, a size and a kind');
  const area = (y) => L.sectionIndexAt(y);
  for (let s = 0; s < L.sections.length; s++) {
    ok(WAY_POOLS_CH1.some((p) => area(p[1]) === s), `area ${s + 1} has pools of light`);
    ok(WAY_PIECES_CH1.concat(LEVEL_DATA_3D.setPieces).some((p) => p[0] === 'banner' && area(p[2] - SET_KINDS.banner.lift - 0.5) === s), `area ${s + 1} has cloth in its colour`);
    const c = L.sections[s].checkpoint;
    if (c) ok(WAY_POOLS_CH1.some((p) => Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z) < 9), `area ${s + 1}: light where you arrive`);
  }
  ok(!LEVEL_DATA_CH2.wayPools && !LEVEL_DATA_CH2.wayPieces, 'level 2 is as it was');
}

// ---- which pools are drawn, and how strong
{
  const D = new DrawnLight(WAY_POOLS_CH1);
  const at = { x: 0, y: -1, z: 0 };
  for (let i = 0; i < 40; i++) D.update(1 / 30, i / 30, at, at, 1, 1);
  ok(D.stats.near === S.INK_POOLS, `the ${S.INK_POOLS} nearest pools`);
  ok(Math.abs(1 / Math.sqrt(S.INK_LIT[3]) - LANTERN_CIRCLE.radius) < 0.05 && S.INK_LIT[0] === 0 && S.INK_LIT[1] === -1, 'the lantern first: its circle round you');
  const full = lum(0);
  ok(Math.abs(S.INK_VR[17]) < 0.01, 'a burning lantern takes nothing of the coloured dark');
  let d0 = 0;
  let sorted = true;
  for (let j = 1; j <= S.INK_POOLS; j++) {
    const o = j * 8;
    const d = poolRank(WAY_POOLS_CH1.find((p) => Math.abs(p[0] - S.INK_LIT[o]) + Math.abs(p[1] - S.INK_LIT[o + 1]) + Math.abs(p[2] - S.INK_LIT[o + 2]) < 0.01), at, null);
    if (d < d0) sorted = false;
    d0 = d;
  }
  ok(sorted, 'nearest first (a headset reads only the first ones)');
  const q = [0, 0, 20, 4, 0, 1];
  const o = { x: 0, y: 0, z: 0 };
  ok(poolRank(q, o, { x: 0, y: 0, z: 1 }) === 20 && poolRank(q, o, { x: 0, y: 0, z: -1 }) > 45 && poolRank([0, 0, 20, 4, 0, 0], o, null) === 30, 'what lies ahead and beside a way comes first');
  ok(poolRank([0, 0, 3, 4, 0, 1], o, { x: 0, y: 0, z: -1 }) === 3, 'the one you stand in stays, wherever you look');
  D.update(1 / 60, 2, at, at, 0, 1);
  ok(lum(0) > 0.7 * full, 'it does not go out from one frame to the next');
  for (let i = 0; i < 80; i++) D.update(1 / 30, 2, at, at, 0, 1);
  ok(lum(0) < 0.02 * full && 1 / Math.sqrt(S.INK_LIT[3]) < 0.4 * LANTERN_CIRCLE.radius, 'empty or covered: the circle closes');
  ok(Math.abs(S.INK_VR[17] - LANTERN_CIRCLE.dark) < 0.01 && LANTERN_CIRCLE.dark < 0.7, '... and the dark comes nearer, but a part of its colour stays (never blind)');
  D.update(1 / 30, 2, at, at, 1, 0);
  ok(S.INK_LIT.every((v) => v === 0) && S.INK_VR[17] === 0 && D.stats.near === 0, 'switched off (goggles, realistic look, level 2): nothing');

  // walking past a crowd of pools: no pool appears or goes at once
  let was = new Map();
  let jump = 0;
  for (let i = 0; i <= 600; i++) {
    const e = { x: -12 + i * 0.03, y: -34, z: 2 };
    D.update(1 / 60, 5, e, e, 1, 1); // (the time stands still: no flicker in the comparison)
    const now = new Map();
    for (let j = 1; j <= S.INK_POOLS; j++) if (lum(j * 8) > 0) now.set([0, 1, 2].map((k) => S.INK_LIT[j * 8 + k].toFixed(2)).join(), lum(j * 8));
    if (i) for (const k of new Set([...was.keys(), ...now.keys()])) jump = Math.max(jump, Math.abs((now.get(k) || 0) - (was.get(k) || 0)));
    was = now;
  }
  ok(jump < 0.12, `pools fade in and out (largest step ${jump.toFixed(3)})`);
  const none = new DrawnLight([]);
  none.update(1 / 60, 0, at, null, 1, 1);
  ok(S.INK_LIT.every((v) => v === 0), 'no pools and no lantern: no light');
}

// ---- where it is read
{
  ok(/vec3 atPools\( vec3 P, vec3 n \)/.test(S.INK_GLSL) && /i < AT_LITS/.test(S.INK_GLSL) && /1\.0 - uInkVR\[ 4 \]\.y/.test(S.INK_GLSL), 'the drawn light and the dark that goes with the lantern are in the press');
  const T = { ShaderChunk: { tonemapping_pars_fragment: '', tonemapping_fragment: '' }, ShaderLib: { standard: { uniforms: {} }, physical: { uniforms: {} } } };
  S.installInk(T);
  ok(T.ShaderLib.standard.uniforms.uInkLit.value === S.INK_LIT && new RegExp(`#define AT_LITS ${S.INK_POOLS_VR + 1}\\b`).test(T.ShaderChunk.tonemapping_pars_fragment), 'a headset reads the lantern and the nearest few');
  const ink = new InkStyle({ xr: { isPresenting: false } });
  ink.update({ artStyle: 'ink' }, 'high', false, { chapter: 1, ia: 0, ib: 1, w: 0 });
  ok(ink.drawn, 'level 1 in the stylized look draws light');
  ink.update({ artStyle: 'ink' }, 'high', false, { chapter: 2, ia: 0, ib: 1, w: 0 });
  ok(!ink.drawn, 'level 2 does not');
  ink.update({ artStyle: 'real' }, 'high', false, { chapter: 1, ia: 0, ib: 1, w: 0 });
  ok(!ink.drawn, 'the realistic look does not');
}

// ---- one colour that belongs to one area alone
{
  const pal = INK_PALETTES[1];
  const hue = (c) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
    const v = Math.max(r, g, b);
    const d = v - Math.min(r, g, b);
    return [((v === r ? (g - b) / d : v === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360, d / v];
  };
  const far = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  pal.forEach((p, i) => {
    const [h, s] = hue(p.accent);
    ok(s > 0.7, `area ${i + 1}: a strong colour`);
    ok(far(h, hue(p.light[0])[0]) > 25 && far(h, hue(p.mid[0])[0]) > 25, `area ${i + 1}: not a colour its stone has already`);
    if (i) ok(far(h, hue(pal[i - 1].accent)[0]) > 40, `area ${i + 1}: not the one of the area before`);
    ok(accentOf(1, i).length === 3, `area ${i + 1}: a dye`);
  });
  ok(accentOf(2, 0) === null, 'level 2: the cloth as it was woven');
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
