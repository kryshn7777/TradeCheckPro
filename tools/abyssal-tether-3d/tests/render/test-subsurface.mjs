// Node tests of the subsurface scattering (src/render/subsurface.js, docs/abyssal-tether-3d/plans/SUBSURFACE.md): the soft edge never makes light, red
// goes farthest, thin parts are found from the geometry, the shader is patched the way the light loop needs it, and what is off costs nothing.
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
const THREE = await import('three');
const S = await import(new URL('src/render/subsurface.js', PUB).href);
const M = await import(new URL('src/render/materials.js', PUB).href);
const read = (p) => fs.readFileSync(new URL('src/render/' + p, PUB), 'utf8');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};

// ---- the soft edge ------------------------------------------------------------------------------------------------------------
{
  // light over a lit sphere: what leaves is never more than what came in (integral of the wrap over the sphere vs the plain cosine)
  const total = (k) => {
    let s = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) s += S.wrapOf(-1 + (2 * (i + 0.5)) / n, k) * (2 / n);
    return s * 2 * Math.PI;
  };
  const plain = total(0);
  ok(Math.abs(plain - Math.PI) < 0.01, 'k = 0 is the plain cosine');
  for (const k of [0.2, 0.5, 1]) ok(total(k) <= plain * 1.001 && total(k) > plain * 0.97, `k ${k}: the light only moves round, none is made (${(total(k) / plain).toFixed(3)})`);
  ok(S.wrapOf(-0.2, 1) > 0 && S.wrapOf(-0.2, 0.1) === 0, 'a thin part is lit past the edge, a thick one is not');
  ok(S.wrapOf(1, 1) < 1, 'and gives a little away in the middle');
  for (const [n, f] of Object.entries(S.STUFF)) {
    ok(f.d[0] > f.d[1] && f.d[1] > f.d[2], `${n}: red goes farthest, blue least`);
    ok(f.tint.every((t) => t <= 1) && f.tint[0] >= f.tint[1] && f.tint[1] >= f.tint[2], `${n}: what comes through is warm, never brighter than what went in`);
  }
  const finger = S.throughOf(0.008, S.STUFF.skin.d[0]);
  const arm = S.throughOf(0.05, S.STUFF.skin.d[0]);
  ok(finger > 0.3 && arm < 0.04, `red through a finger ${finger.toFixed(2)}, through an arm ${arm.toFixed(3)}`);
  ok(S.throughOf(0.008, S.STUFF.skin.d[2]) < 0.02, 'no blue gets through a finger');
}

// ---- where a body is thin -----------------------------------------------------------------------------------------------------
{
  const mean = (a) => a.array.reduce((x, y) => x + y, 0) / a.count;
  const mid = (g, a, t) => {
    let s = 0;
    let n = 0;
    for (let i = 0; i < a.count; i++)
      if (Math.abs(g.attributes.position.getY(i)) < t) {
        s += a.getX(i);
        n++;
      }
    return s / n;
  };
  const finger = new THREE.CylinderGeometry(0.008, 0.008, 0.06, 16, 8, true);
  const thigh = new THREE.CylinderGeometry(0.09, 0.09, 0.4, 16, 8, true);
  const f = mid(finger, S.bakeThin(finger), 0.02);
  const t = mid(thigh, S.bakeThin(thigh), 0.1);
  ok(f > 0.6 / 0.008 && f < 1.2 / 0.008, `a finger of 8 mm reads ${(1000 / f).toFixed(1)} mm`);
  ok(t > 0.6 / 0.09 && t < 1.2 / 0.09, `a thigh of 90 mm reads ${(1000 / t).toFixed(0)} mm`);
  const mm = new THREE.CylinderGeometry(8, 8, 60, 16, 8, true); // the same finger in millimetres
  ok(Math.abs(mid(mm, S.bakeThin(mm, 0.001), 20) / f - 1) < 0.02, 'the unit of the positions does not matter');
  const hollow = new THREE.SphereGeometry(0.02, 16, 12);
  for (let i = 0; i < hollow.attributes.normal.count * 3; i++) hollow.attributes.normal.array[i] *= -1;
  ok(mean(S.bakeThin(hollow)) < 1e-6, 'the inside of a hollow is not thin');
  ok(mean(S.bakeThin(new THREE.PlaneGeometry(1, 1, 4, 4))) < 1e-6, 'nor is a flat wall');
  ok(S.bakeThin(finger) === finger.attributes.aThin && finger.attributes.aThin.count === finger.attributes.position.count, 'baked once, one float per vertex');
  // a uv seam (the first and last column are the same place) must not show
  let seam = 0;
  const P = finger.attributes.position;
  const at = new Map();
  for (let i = 0; i < P.count; i++) {
    const k = [P.getX(i), P.getY(i), P.getZ(i)].map((v) => v.toFixed(6)).join();
    if (at.has(k)) seam = Math.max(seam, Math.abs(at.get(k) - finger.attributes.aThin.getX(i)) / f);
    at.set(k, finger.attributes.aThin.getX(i));
  }
  ok(seam < 0.35, `no step across a uv seam (${seam.toFixed(3)})`);
}

// ---- the shader ---------------------------------------------------------------------------------------------------------------
{
  const loop = THREE.ShaderChunk.lights_fragment_begin;
  ok(loop.includes('#ifdef AT_SSS') && loop.indexOf('atSsC = directLight.color') < loop.indexOf('atLsVis = atLanternShadow') && loop.indexOf('atSubsurface( atSsC') > loop.indexOf('atLsVis = atLanternShadow'), 'the light is kept before the shadow and used after it');
  ok(loop.split('atSubsurface( atSsC').length === 2, 'once per point light');
  ok(!/^\t\tvec3 atSs|^\t\tfloat atSs/m.test(loop), 'nothing is declared in the loop body: three unrolls it into one scope');
  const mat = new THREE.MeshStandardMaterial();
  let ran = 0;
  mat.onBeforeCompile = () => ran++;
  mat.customProgramCacheKey = () => 'base';
  ok(S.attachSubsurface(mat, { stuff: S.STUFF.flesh, mask: 'foo' }) === true && S.attachSubsurface(mat) === false, 'attached once');
  const sh = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });
  const a = sh();
  mat.onBeforeCompile(a);
  ok(ran === 1 && mat.customProgramCacheKey().startsWith('base|sss:'), "the material's own patch still runs");
  ok(a.fragmentShader.startsWith('#define AT_SSS') && a.fragmentShader.includes('void atSubsurface(') && a.fragmentShader.includes('atSsM = foo'), 'patched');
  ok(a.uniforms.uSssK === S.SSS.uSssK, 'the switch is one shared uniform');
  ok(a.vertexShader.includes('attribute float aThin') && a.fragmentShader.indexOf('atSsAdd *') > a.fragmentShader.indexOf('#include <lights_fragment_end>'), 'thinness in, light out after the loop');
  const other = new THREE.MeshStandardMaterial();
  S.attachSubsurface(other, { stuff: S.STUFF.wax, thin: '60.0' });
  const b = sh();
  other.onBeforeCompile(b);
  ok(!b.vertexShader.includes('attribute float aThin') && b.fragmentShader.includes('atSsThin = 60.0'), 'a prop of known size needs no attribute');
  ok(other.customProgramCacheKey() !== mat.customProgramCacheKey(), 'different stuff, different program');
  // together with the lantern shadow and the relief, in the order the game attaches them
  ok(M.attachLanternShadow(mat) === true, 'the lantern shadow chains on top');
  const c = sh();
  mat.onBeforeCompile(c);
  ok(/#define AT_LSHADOW/.test(c.fragmentShader) && /#define AT_SSS/.test(c.fragmentShader), 'both defines are there');
  ok(!/sampler|texture/i.test(a.fragmentShader.replace(THREE.ShaderLib.standard.fragmentShader, '').match(/void atSubsurface[\s\S]*?\n}/)[0]), 'no texture unit used');
}

// ---- the switch ---------------------------------------------------------------------------------------------------------------
{
  S.driveSubsurface('low');
  ok(S.SSS.uSssK.value.x === 0, 'off on the low tier');
  S.driveSubsurface('quest');
  ok(S.SSS.uSssK.value.x === 1, 'on on the headset');
  S.driveSubsurface('high', 0);
  ok(S.SSS.uSssK.value.x === 0, '?sss=0 turns it off');
}

// ---- who has it ---------------------------------------------------------------------------------------------------------------
for (const [f, s] of [
  ['mason/masonMaterial.js', 'STUFF.flesh'],
  ['usherView.js', 'STUFF.flesh'],
  ['dresserView.js', 'STUFF.wax'],
  ['holdfastView.js', 'STUFF.skin'],
  ['handsView.js', "mask: 'gwSkin'"],
  ['remainsView.js', 'STUFF.bone'],
  ['sceneDetail.js', 'STUFF.wax'],
])
  ok(read(f).includes('attachSubsurface(') && read(f).includes(s), `${f} lets the light in`);
ok(read('skitterlingModel.js').includes('uSssK.x > 0.0'), 'the skitterlings have it in their own shader');

console.log(`subsurface: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
