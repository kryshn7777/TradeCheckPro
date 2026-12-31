// Node tests of the stylized look (src/render/inkShade.js + inkStyle.js, docs/abyssal-tether-3d/plans/INK_STYLE.md): the switch and that it is reversible, the
// light in steps, the headset's version in the shader chunks, the order of one frame, and that a failing pass gives the realistic picture back.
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
const THREE = await import('three');
const S = await import(new URL('src/render/inkShade.js', PUB).href);
const P = await import(new URL('src/render/inkStyle.js', PUB).href);
const M = await import(new URL('src/render/materials.js', PUB).href);
const { SETTINGS_DEFAULTS, UX_LIMITS, sanitizeUxSettings } = await import(new URL('src/sim/config3d.js', PUB).href);
const read = (f) => fs.readFileSync(new URL('src/' + f, PUB), 'utf8');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};

// the switch
{
  ok(SETTINGS_DEFAULTS.artStyle === 'ink' && UX_LIMITS.artStyles.join() === S.STYLES.join(), 'the setting offers exactly the two styles');
  const s = (v) => sanitizeUxSettings({ ...SETTINGS_DEFAULTS, artStyle: v }).artStyle;
  ok(s('real') === 'real' && s('ink') === 'ink' && s('x') === 'ink' && s(3) === 'ink', 'junk in a save falls back to the default');
  ok(S.resolveStyle({ artStyle: 'real' }, '') === 'real' && S.resolveStyle({ artStyle: 'ink' }, '') === 'ink' && S.resolveStyle(null, '') === 'ink', 'the setting decides');
  ok(S.resolveStyle({ artStyle: 'ink' }, '?a=1&style=real') === 'real' && S.resolveStyle({ artStyle: 'real' }, '?style=ink') === 'ink' && S.resolveStyle({ artStyle: 'real' }, '?style=what') === 'real', '?style= wins over it');
  ok(/key: 'artStyle', tab: 'display'[^\n]*\['ink', 'Stylized'\], \['real', 'Realistic'\]/.test(read('ui/ui3d.js')), 'a row on the Display page, in a headset too');
  ok(/code === 'KeyO'\) \{\s*im\._emit\('input:style'\)/.test(read('input/desktopInput.js')) && /bus\.on\('input:style'/.test(read('game.js')), 'O toggles it');
}

// the light in steps
{
  let last = -1;
  let mono = true;
  const jumps = [];
  for (let i = 0; i <= 400; i++) {
    const v = S.pressLight(i / 400);
    if (v < last - 1e-9) mono = false;
    if (i && i < 230) jumps.push(v - last);
    last = v;
  }
  ok(mono, 'a brighter surface never comes out darker');
  jumps.sort((a, b) => b - a);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const part = sum(jumps.slice(0, Math.round(jumps.length * 0.25))) / sum(jumps);
  ok(part > 0.7, `the light changes in steps: a quarter of the way holds ${(part * 100).toFixed(0)} % of the change`);
  ok(S.pressLight(0) === 0 && S.pressLight(1) > 0.97, 'black stays black, a flame stays a flame');
  ok(S.pressLight(0.62) <= S.INK.top + 1e-9, 'a lit wall stays under `top`');
  const t = (l) => Math.abs(S.pressLight(l, 0.5) - S.pressLight(l, -0.5));
  let dark = 0;
  let mid = 0;
  for (let i = 1; i < 20; i++) {
    dark = Math.max(dark, t(i / 100));
    mid = Math.max(mid, t(0.5 + i / 100));
  }
  ok(dark > 0.1 && mid < 1e-6, 'strokes in the shadows only');
}

// the headset's version
{
  M.installRadialFog();
  S.installInk(THREE); // (a second call changes nothing)
  const pars = THREE.ShaderChunk.tonemapping_pars_fragment;
  ok(pars.split('uniform vec4 uInkVR').length === 2 && /#ifdef STANDARD\s*uniform vec4 uInkVR/.test(pars), 'installed once, for standard materials only');
const tone = THREE.ShaderChunk.tonemapping_fragment;
  ok(/if \( uInkVR\[ 0 \]\.x > 0\.0 \) \{/.test(tone) && /\} else gl_FragColor\.rgb = toneMapping\( gl_FragColor\.rgb \);\s*\}\s*#else\s*gl_FragColor\.rgb = toneMapping\( gl_FragColor\.rgb \);\s*#endif/.test(tone), 'off = the plain tone mapping');
  ok((tone.match(/\{/g) || []).length === (tone.match(/\}/g) || []).length && (tone.match(/#if/g) || []).length === (tone.match(/#endif/g) || []).length, 'the step is whole in every variant');
  // the Mason (and its blood) draws itself: no print, no hatching, no lines over its face; on the flat page its alpha says so
  ok(/#ifdef AT_DREAD\s*if \( uInkVR\[ 0 \]\.x \+ uInkVR\[ 0 \]\.w > 0\.0 \)/.test(tone) && /uInkVR\[ 0 \]\.w > 0\.0 \? 0\.0 : gl_FragColor\.a/.test(tone) && !/AT_DREAD[\s\S]*?atPress/.test(tone.slice(0, tone.indexOf('#endif'))), 'AT_DREAD: its own drawing, marked in the alpha');
  ok(/AT_DREAD/.test(read('render/mason/masonMaterial.js')) && /AT_DREAD/.test(read('render/oozeView.js')) && /bloodBlend\(\)/.test(read('render/oozeView.js')) && /blendSrcAlpha: THREE\.ZeroFactor/.test(read('render/bloodPoolView.js')), 'the Mason, its blood, its pools carry the mark');
  const u = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
  ok(u.uInkVR.value === S.INK_VR && THREE.ShaderLib.physical.uniforms.uInkVR.value === S.INK_VR, 'every material reads the one shared array');
  ok(/#ifdef TONE_MAPPING\s*if \( uInkVR\[ 0 \]\.x > 0\.0 \)/.test(read('render/materials.js')), 'the box edges are inked only where the uniform exists (not in the mirror)');
}

// what stands behind the openings: over the fog, in three rings; the shapes in front of it darker than all of them
{
  const lib = THREE.ShaderLib.basic;
  const shader = () => ({ uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader });
  const sky = new THREE.MeshBasicMaterial();
  S.patchVoid(sky);
  const a = shader();
  sky.onBeforeCompile(a);
  ok(a.uniforms.uInkVR.value === S.INK_VR && a.fragmentShader.split('atR = atRing(').length === 4 && a.fragmentShader.indexOf('#include <fog_fragment>') < a.fragmentShader.lastIndexOf('atRing('), 'three rings of arches, drawn after the fog');
  ok(/vAtDir = position/.test(a.vertexShader) && /uInkVR\[ 3 \]\.a > 0\.0/.test(a.fragmentShader), 'only where the place has a haze of its own');
  const far = new THREE.MeshBasicMaterial();
  let ran = 0;
  far.onBeforeCompile = () => ran++;
  far.customProgramCacheKey = () => 'k';
  S.patchFar(far);
  const b = shader();
  far.onBeforeCompile(b);
  ok(ran === 1 && far.customProgramCacheKey() === 'k-far' && /\}\s*\}\s*$/.test(b.fragmentShader) && /\? 0\.0 : gl_FragColor\.a/.test(b.fragmentShader), 'the great shapes keep their own patch and draw themselves');
}

// one frame on a recording renderer
{
  const log = [];
  let boom = false;
  const r = {
    autoClear: true,
    toneMappingExposure: 1,
    xr: { isPresenting: false },
    target: null,
    setRenderTarget(t) {
      this.target = t;
    },
    getDrawingBufferSize: (v) => v.set(1280, 720),
    render(o) {
      if (boom) throw new Error('boom');
      log.push([o.name || (o.material && o.material.name) || '?', this.target ? this.target.texture.name || 'paint' : 'canvas', this.toneMappingExposure, over.visible]);
    },
  };
  const scene = new THREE.Scene();
  scene.name = 'scene';
  scene.fog = new THREE.Fog(0, 5, 50);
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 400);
  const over = new THREE.Mesh();
  over.name = 'fade';
  over.renderOrder = 990;
  cam.add(over);
  scene.add(cam);
  scene.updateMatrixWorld(true);
  const ink = new P.InkStyle(r);
  const set = { artStyle: 'ink' };
  ink.update(set, 'high', false);
  ok(ink.active && S.INK_VR[0] === 0, 'flat screen: the full-screen version, the materials stay out of it');
  ink.render(scene, cam);
  ok(log.map((l) => l[0] + '>' + l[1]).join(' ') === 'scene>ink.scene ink.paint>paint ink.press>canvas fade>canvas', 'scene, paint, press, then the overlays: ' + log.map((l) => l[0] + '>' + l[1]).join(' '));
  ok(log[0][2] === S.INK.exposure && log[3][2] === 1 && r.toneMappingExposure === 1, 'only the world gets the drawing\'s exposure');
  ok(log[0][3] === false && over.visible === true && r.autoClear === true && r.target === null, 'everything is handed back as it was');
  // the ray of a pixel: the middle of the picture looks along the camera, one metre deep
  const q = new THREE.Vector4(0, 0, 1, 1).applyMatrix4(ink.u.ray.value);
  ok(Math.abs(q.x) < 1e-6 && Math.abs(q.y) < 1e-6 && Math.abs(q.z + 1) < 1e-6, 'strokes are laid out in the world');
  boom = true;
  let threw = false;
  try {
    ink.render(scene, cam);
  } catch {
    threw = true;
  }
  ok(threw && r.toneMappingExposure === 1 && over.visible && r.target === null, 'a failing pass leaves nothing behind');
  boom = false;
  ok(/this\.ink\.gain = 0;/.test(read('render/renderer3d.js')), 'and the realistic frame takes over');
  set.artStyle = 'real';
  ink.update(set, 'high', false);
  ok(!ink.active && !ink._built && S.INK_VR[0] === 0, 'realistic: no pass, its memory freed');
  set.artStyle = 'ink';
  r.xr.isPresenting = true;
  ink.update(set, 'quest', false);
  ok(!ink.active && S.INK_VR[0] === 1 && S.INK_VR[1] === 1, 'headset: inside the materials');
  ink.update(set, 'quest', true);
  ok(S.INK_VR[1] === 0, 'a struggling headset drops the strokes');
  set.artStyle = 'real';
  ink.update(set, 'quest', false);
  ok(S.INK_VR[0] === 0, 'realistic in a headset: the materials draw as before');
  ink.dispose();
}

// what the drawing cannot show is not paid for (docs INK_STYLE.md, "What it costs")
{
  const PL = await import(new URL('src/render/planarReflection.js', PUB).href);
  const r3d = { lighting: { tier: 'high' }, governor: { level: 0 }, ink: { on: false } };
  const m = new PL.PlanarReflection(r3d, 1);
  ok(m._tier() === PL.PLANAR_TIERS.high, 'realistic: the wet floor has its mirror');
  r3d.ink.on = true;
  ok(m._tier() === null, 'drawn: no second look at the whole place for a floor that is laid flat');
  const r3 = read('render/renderer3d.js');
  const cut = /if \(this\.ink\.on\) \{([\s\S]*?)\n {4}\}/.exec(r3.slice(r3.indexOf('LOOK.uPudK.value.x = ')));
  ok(cut && /uParallaxS\.value\.x = 0/.test(cut[1]) && /uDetailK\.value\.x = LOOK\.uDetailK\.value\.w = 0/.test(cut[1]) && /uBevelK\.value\.x = 0/.test(cut[1]) && /uNzK\.value\.w = 0/.test(cut[1]), 'nothing finer than the brush');
  ok(!/uEnvK|uFilmK|uParallaxK/.test(cut[1]), 'what does show stays: reflections on metal, the grade, the depth of the joints');
  ok(/this\.sky\.renderOrder = 10;/.test(r3) && !/m\.sky = new THREE\.MeshBasicMaterial\(\{[^}]*depthTest: false/.test(read('render/materials.js')), 'the sky is drawn last, where it shows');
  const lib = read('render/materials.js');
  ok(/s === sets\.macro \? 1 : this\.maxAniso/.test(lib) && /atPw > 0\.0 \? texture2D\( uMacroMap/.test(lib), 'the clouds of noise are read plainly, and not for puddles in a dry place');
  const paint = read('render/inkStyle.js');
  ok((paint.match(/= (?:i < BRUSH - 1 \? )?dab\(/g) || []).length === 4 && /if \( low < 0\.6 \) rim = /.test(paint), 'three reads a wedge (neighbours share one); the edge of the Mason only where the brush touched it');
}

// the drawn masonry and the colours of the places
{
  const A = await import(new URL('src/data/areas.js', PUB).href);
  const R = await import(new URL('src/render/areaStone.js', PUB).href);
  const one = { data: { chapter: 1 }, sections: Array.from({ length: 8 }, (_, i) => ({ yBottom: -10 * i })) };
  ok(A.JOINTS[1].length === A.AREAS[1].length && A.INK_PALETTES[1].length === A.AREAS[1].length, 'every area of level 1 has joints and colours');
  ok(A.JOINTS[1].every((j) => j.f && [j.f, j.w, j.u].every((v) => !v || (Math.abs(v[0]) >= 0.5 && v[1] >= 0.2 && v[2] > 0 && v[2] <= 1 && v[3] >= 0 && v[3] < 0.6))), 'every floor has slabs, of a size a hand would draw');
  R.setAreas(one);
  const f = R.AREA.uArFj.value;
  ok(f[0].x === A.JOINTS[1][0].f[0] && f[2].x < 0 && R.AREA.uArWj.value[0].z === 0, 'the table reaches the stone');
  R.setAreas({ data: { chapter: 2 }, sections: one.sections });
  ok(f.every((v) => v.z === 0), 'level 2 keeps its scans as they are');
  R.setAreas(one);
  const drawn = R.areaPatch('solid').finish('#include <map_fragment>');
  ok(/#ifdef AT_PEN_STONE/.test(drawn) && !/AT_PEN_STONE/.test(R.areaPatch('dress').finish('#include <map_fragment>')), 'walls and floors, not carved stone');
  ok(/#if defined\( TONE_MAPPING \) && defined\( STANDARD \)\s*#define AT_PEN_STONE/.test(R.areaPatch('solid').decl), 'not in the mirror and the probes');
  ok(new RegExp(`gl_FragColor\\.a = 1\\.0 - ${S.INK.pen.toFixed(3).replace('.', '\\.')} \\* atPenStone`).test(THREE.ShaderChunk.tonemapping_fragment) && S.INK.pen < 0.7 && /\( 1\.0 - qa \) \/ \$\{INK\.pen/.test(read('render/inkStyle.js')), 'the joints go around the paint, in the alpha (never as deep as the mark of the Mason)');
  const out = new Float32Array(24);
  const pal = A.INK_PALETTES[1];
  const lum = (i) => out[i] * 0.2126 + out[i + 1] * 0.7152 + out[i + 2] * 0.0722;
  for (const p of pal) {
    S.setPalette(p, p, 0, 1, out);
    if (Math.abs(lum(4) - 1) > 1e-5 || Math.abs(lum(8) - 1) > 1e-5 || Math.max(...out.slice(4, 7)) > 5) ok(false, 'a palette moves hue, not lightness');
    // the two hues are far apart: a room is never one colour
    const hue = (i) => Math.atan2(Math.sqrt(3) * (out[i + 1] - out[i + 2]), 2 * out[i] - out[i + 1] - out[i + 2]);
    let d = Math.abs(hue(4) - hue(8));
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d < 1.7) ok(false, 'shadow and light are different colours ' + p.shade[0] + ' ' + p.light[0] + ' ' + d.toFixed(2));
  }
  S.setPalette(pal[0], pal[1], 0.5, 1, out);
  const mid = out[7];
  S.setPalette(pal[0], pal[1], 0.5, 0, out);
  ok(mid > 0.5 && out[7] === 0 && out[11] === 0 && out[15] === 0 && out[16] === 0, 'none of it through the night vision goggles');
  S.setPalette(null, null, 0, 1, out);
  ok(out[7] === 0 && out[15] === 0 && out[23] === 0, 'a place without a palette is left alone');

  // never grey, never a hole (INK_STYLE.md, "Not grey, not black")
  const sat = (i) => 1 - Math.min(out[i], out[i + 1], out[i + 2]) / Math.max(out[i], out[i + 1], out[i + 2]);
  const hueOf = (i) => (Math.atan2(Math.sqrt(3) * (out[i + 1] - out[i + 2]), 2 * out[i] - out[i + 1] - out[i + 2]) * 180) / Math.PI;
  let palest = 1;
  let grass = 0;
  for (let a = 0; a < pal.length; a++) {
    for (let w = 0; w <= 1; w += 0.05) {
      S.setPalette(pal[a], pal[Math.min(a + 1, pal.length - 1)], w, 1, out);
      palest = Math.min(palest, sat(20));
      if (a >= 3 && hueOf(20) > 80 && hueOf(20) < 150) grass++;
      if (Math.abs(lum(20) - 1) > 1e-5) ok(false, 'the middle colour moves hue, not lightness');
    }
  }
  ok(palest > 0.45, 'the colour between light and shadow is a colour everywhere, borders of two areas too (teal + rust in equal parts was grey): ' + palest.toFixed(2));
  ok(grass === 0, 'and from teal to rust it goes through violet, not through a meadow');
  const press = S.INK_GLSL;
  ok(/uInkVR\[ 5 \]\.a \* mine/.test(press) && /float mine = smoothstep\( 0\.75, 1\.50, d \)/.test(press), 'your own hands keep their colours');
  ok(S.INK.deep > 0.08 && S.INK.deep < 0.2 && S.INK.deepFar[2] < 0.5, 'near you the dark is a dark colour, far away it stays dark');
  ok(S.INK.calm[2] > S.INK.keep && S.INK.calm[2] < 1, 'far stone is calmer, but still in steps');
}

// things to take or to use have a gold edge
{
  const u = { a: S.INK.mark, pen: 1 - S.INK.pen };
  ok(u.a < u.pen - 0.05 && 1 - u.a < 0.72 && u.a >= 0.3, 'its number in the alpha is neither the Mason nor a joint nor the edge of the Mason');
  const m = S.markMaterial(new THREE.MeshStandardMaterial());
  ok(m.defines.AT_MARK === '' && m.defines.STANDARD === '', 'a marked material stays the material it was');
  for (const f of ['pickupsView', 'knockerView', 'weaponView', 'droppedProps', 'jetpackView', 'climbView']) if (!/markMaterial\(/.test(read(`render/${f}.js`))) ok(false, f + ' is not marked');
  const pk = read('render/pickupsView.js');
  ok(/blendSrcAlpha: THREE\.ZeroFactor,\s*blendDstAlpha: THREE\.OneFactor/.test(pk), 'the glow round the loot leaves that number alone');
  const ov = read('render/objectivesView.js');
  ok(/!this\._objectives\.fixtureDone\(fs\.fi\)\) mark\.array\.fill\(-1, from, n\)/.test(ov) && /iLm < - 0\.5 \? - 2\.0 : - 1\.0/.test(read('render/materials.js')), 'bells, weights and gates are gold until they are done');
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
