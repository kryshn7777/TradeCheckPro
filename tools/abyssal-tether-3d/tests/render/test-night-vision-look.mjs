// What the night vision goggles do to the picture: real light (gain, the infrared lamp), and the health panel (render/nightVisionLook.js, nvHud.js, nightVisionView.js).
import fs from 'node:fs';
import { register } from 'node:module';
import { srcUrl } from '../../verify/root.mjs';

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

let ok = 0;
const fail = [];
const t = (name, c) => (c ? ok++ : fail.push(name));

// a canvas that only remembers what was written on it
const texts = [];
const g2d = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'fillText' ? (s) => texts.push(String(s)) : () => {}), set: (o, k, v) => ((o[k] = v), true) });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => g2d }) };

const THREE = await import('three');
const { NV_LOOK, nvGain } = await import(srcUrl('render/nightVisionLook.js'));
const { NvHud, NV_HUD } = await import(srcUrl('render/nvHud.js'));
const { NightVisionView } = await import(srcUrl('render/nightVisionView.js'));

// ---- light
t('off is off: the exposure is untouched', nvGain(0, 0) === 1 && nvGain(0, 1) === 1);
t('on is brighter, and in the dark brighter still', nvGain(1, 0) >= 1.5 && nvGain(1, 1) > nvGain(1, 0) + 0.5);
t('it ramps with the tubes and never runs away', nvGain(0.5, 1) > 1 && nvGain(0.5, 1) < nvGain(1, 1) && nvGain(9, 9) === nvGain(1, 1) && nvGain(1, 1) < 4);
const at = (d, ndv) => (NV_LOOK.ir * (NV_LOOK.irEdge + (1 - NV_LOOK.irEdge) * ndv)) / (1 + NV_LOOK.irFall * d * d);
t('the infrared lamp alone lights a wall 10 m away in a place without any lamp', at(10, 1) > 1.5);
t('it falls off with distance and keeps shape (facing > grazing)', at(30, 1) < at(3, 1) * 0.4 && at(5, 0) < at(5, 1) * 0.5 && at(5, 0) > 0);
const mats = fs.readFileSync(new URL(srcUrl('render/materials.js')), 'utf8');
t('the lit surfaces add it after the baked light and the ambient', /irradiance = atLmE;[\s\S]{0,260}if \( uNvIR\.x > 0\.0 \) irradiance \+=/.test(mats));
const comfort = fs.readFileSync(new URL(srcUrl('ui/comfort.js')), 'utf8');
t('the brightness setting multiplies onto the goggles, not over them', /baseExposure \* mul \* nv/.test(comfort));
const view = fs.readFileSync(new URL(srcUrl('render/nightVisionView.js')), 'utf8');
const tint = /vec3 tint = vec3\( ([\d.]+), ([\d.]+), ([\d.]+) \)/.exec(view);
t('the tint is pale: at least 85 % of the light of a grey picture passes', tint && 0.2126 * tint[1] + 0.7152 * tint[2] + 0.0722 * tint[3] > 0.83 && +tint[2] === 1);

// ---- the panel
const cam = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
const v = new NightVisionView(cam);
t('three children of the camera, there before the first toggle (compiled with the scene)', cam.children.length === 3 && cam.children.every((c) => c.visible));
const nv = { k: 1, level: 1, charge: 0.79, low: false };
const health = { hp: 1, low: false, heartbeatRate: 72, dead: false };
v.update(0.1, null, { health });
t('goggles off: nothing is drawn', cam.children.every((c) => !c.visible) && v.info.drawCalls === 0);
texts.length = 0;
v.update(0.1, nv, { aspect: 16 / 9, health });
t('on: tint, glow and panel', cam.children.every((c) => c.visible) && v.info.drawCalls === 3);
t('the panel says the health in words and numbers', texts.includes('HEALTH') && texts.includes('100%') && texts.includes('72 BPM') && texts.includes('79%'));
texts.length = 0;
Object.assign(health, { hp: 0.24, low: true, heartbeatRate: 118 });
v.update(0.1, nv, { aspect: 16 / 9, health });
t('low health is a word, not only a colour', texts.includes('HEALTH LOW') && texts.includes('24%') && texts.includes('118 BPM'));
health.hp = 0.002;
v.update(0.1, nv, { health });
t('alive is never shown as 0 %', v.hud.state.hp === 1);
health.dead = true;
texts.length = 0;
v.update(0.1, nv, { health });
t('dead is', v.hud.state.hp === 0 && texts.includes('NO PULSE'));
Object.assign(health, { hp: 0.8, low: false, dead: false });
v.update(0.1, nv, { health, reduced: true });
const n0 = v.hud.redraws;
for (let i = 0; i < 100; i++) v.update(1 / 90, nv, { health, reduced: true });
t('nothing changed, nothing is redrawn', v.hud.redraws === n0);
const fx = { ecgCanvas: { width: 256, height: 128 }, ecgFrame: 0 };
for (let i = 0; i < 90; i++) {
  fx.ecgFrame++;
  v.update(1 / 90, nv, { health, fx });
}
t('with the living trace: at most 15 redraws a second', v.hud.redraws - n0 <= NV_HUD.hz + 1 && v.hud.redraws - n0 >= 8);

// ---- where it is
const hud = v.hud;
const spot = (aspect) => {
  hud._place(false, aspect);
  const half = Math.tan((35 * Math.PI) / 180);
  const w = hud.mesh.scale.x;
  const h = (w * NV_HUD.h) / NV_HUD.w;
  return { inW: w / 2 <= half * aspect, inH: hud.mesh.position.y + h / 2 <= half * 0.92, top: hud.mesh.position.y - h / 2 > 0 };
};
t('it fits a wide screen, a square one and an upright phone', [16 / 9, 1, 0.46].every((a) => spot(a).inW && spot(a).inH));
t('at the top of the picture, under the line of the short messages', [16 / 9, 1, 0.46].every((a) => spot(a).top));
hud._place(true, 1);
const deg = (Math.atan2(hud.mesh.position.y, -hud.mesh.position.z) * 180) / Math.PI;
t('in a headset it is a real object before the eyes: over 1 m away, 12 to 24 degrees up, facing them', hud.mesh.position.z <= -1 && deg > 12 && deg < 24 && Math.abs(hud.mesh.rotation.x - (deg * Math.PI) / 180) < 1e-6);
t('over the health vignette, under the death fade', NV_HUD.order > 880 && NV_HUD.order < 900);
v.dispose();
t('disposed: the camera is clean', cam.children.length === 0);

for (const f of fail) console.log('FAIL', f);
console.log(`night vision look: ${ok} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
