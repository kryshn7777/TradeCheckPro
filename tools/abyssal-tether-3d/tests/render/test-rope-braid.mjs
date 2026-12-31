// Node tests of the rope's braid (src/render/ropeView.js): the weave closes round the rope, how much of it glows (a rope, not a light tube), what never
// glows, the average the far look uses, and that the shader and its JS reference agree on their constants.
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
globalThis.self = globalThis;
const R = await import(new URL('src/render/ropeView.js', PUB).href);
const src = fs.readFileSync(new URL('src/render/ropeView.js', PUB), 'utf8');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};
const { BRAID: B, ROPE_GLOW: G, braidAt } = R;

// ---- the weave closes round the rope: no seam where th wraps from 1 to 0 -------------------------------------------------------
{
  let worst = 0;
  let same = true;
  for (let i = 0; i < 400; i++) {
    const z = 0.2 + i * 0.00137;
    const a = braidAt(1e-6, z);
    const b = braidAt(1 + 1e-6, z);
    worst = Math.max(worst, Math.abs(a.h - b.h), Math.abs(a.glow - b.glow));
    same = same && a.ia === b.ia && a.ib === b.ib && a.top === b.top;
  }
  ok(worst < 1e-3 && same, `the braid has no seam (worst step ${worst.toFixed(5)})`);
}

// ---- strands take turns on top, and every strand is somewhere -----------------------------------------------------------------
{
  let nA = 0;
  let n = 0;
  const seen = new Set();
  for (let i = 0; i < 120; i++)
    for (let j = 0; j < 200; j++) {
      const q = braidAt((i + 0.5) / 120, 0.2 + j * 0.0011);
      n++;
      if (q.top === 'a') nA++;
      seen.add(q.top + (q.top === 'a' ? q.ia : q.ib));
      if (!(q.h >= -0.11 && q.h <= 1.0001)) ok(false, 'strand height out of range ' + q.h);
    }
  ok(Math.abs(nA / n - 0.5) < 0.03, `each set is on top half the time (${(nA / n).toFixed(3)})`);
  ok(seen.size === 2 * B.n, `all ${2 * B.n} strands show (${seen.size})`);
}

// ---- how much of it glows ------------------------------------------------------------------------------------------------------
{
  let sum = 0;
  let bright = 0;
  let dark = 0;
  let n = 0;
  for (let i = 0; i < 180; i++)
    for (let j = 0; j < 500; j++) {
      const q = braidAt((i + 0.5) / 180, 0.12 + j * 0.0007);
      if (q.mark) continue;
      sum += q.glow;
      if (q.glow > 0.5) bright++;
      if (q.glow < 0.05) dark++;
      n++;
    }
  const mean = sum / n;
  ok(bright / n < 0.2 && bright / n > 0.05, `only the tracer strands are bright: ${((bright / n) * 100).toFixed(1)} % of the rope`);
  ok(dark / n > 0.5, `more than half of it is plain rope: ${((dark / n) * 100).toFixed(1)} %`);
  ok(Math.abs(mean - B.far) < 0.03, `the far look keeps the same light: mean ${mean.toFixed(3)}, BRAID.far ${B.far}`);
  ok(B.far * Math.max(...Object.values(G)) < 0.6, 'even at its brightest the line as a whole is no neon tube');
  ok(G.rest < G.taut && G.taut < G.bite, 'the tracers tell the tension: rest < taut < bite');
}

// ---- hardware never glows ------------------------------------------------------------------------------------------------------
{
  let g = 0;
  for (let i = 0; i < 60; i++) {
    g += braidAt(i / 60, 0.05).glow; // the crimp
    g += braidAt(i / 60, 0.5).glow + braidAt(i / 60, 1.5).glow; // the whippings
  }
  ok(g === 0 && braidAt(0.3, 0.05).crimp && braidAt(0.3, 0.5).mark && !braidAt(0.3, 0.8).mark, 'the steel crimp and the whipping bands are dark');
}

// ---- the shader is there and shares the numbers -------------------------------------------------------------------------------
for (const [s, m] of [
  ['totalEmissiveRadiance *= ropeGlow;', 'the glow is the weave, not the whole tube'],
  ["customProgramCacheKey = () => 'at3dRopeBraid'", 'its own program'],
  ['${f1(BRAID.far)}', 'the far average comes from BRAID'],
  ['smoothstep( 0.3, 0.85, cells )', 'the weave fades out before it can shimmer'],
  ["setAttribute('aTan'", 'the relief knows the direction of the rope'],
])
  ok(src.includes(s), m);
ok(!/texture2D|new THREE\.(Data|Canvas)?Texture/.test(src), 'no texture: the braid costs no sampler');

console.log(`rope braid: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
