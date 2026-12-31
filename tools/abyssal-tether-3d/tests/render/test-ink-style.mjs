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
  ok(/if \( uInkVR\.x > 0\.0 \)/.test(THREE.ShaderChunk.tonemapping_fragment) && /else\s*#endif\s*gl_FragColor\.rgb = toneMapping\( gl_FragColor\.rgb \);/.test(THREE.ShaderChunk.tonemapping_fragment), 'off = the plain tone mapping');
  const u = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms);
  ok(u.uInkVR.value === S.INK_VR && THREE.ShaderLib.physical.uniforms.uInkVR.value === S.INK_VR, 'every material reads the one shared array');
  ok(/#ifdef TONE_MAPPING\s*if \( uInkVR\.x > 0\.0 \)/.test(read('render/materials.js')), 'the box edges are inked only where the uniform exists (not in the mirror)');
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

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
