// Node tests of the lens (src/render/depthOfField.js, docs/abyssal-tether-3d/plans/DEPTH_OF_FIELD.md): the blur formula, when it is on and how far
// it opens, what stays sharp, the order of one frame on a recording renderer, and the setting.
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
const D = await import(new URL('src/render/depthOfField.js', PUB).href);
const { LOOK } = await import(new URL('src/render/materials.js', PUB).href);
const { SETTINGS_DEFAULTS, UX_LIMITS, sanitizeUxSettings } = await import(new URL('src/sim/config3d.js', PUB).href);
const src = fs.readFileSync(new URL('src/render/depthOfField.js', PUB), 'utf8');

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  if (c) pass++;
  else {
    fail++;
    console.log('FAIL: ' + m);
  }
};
const T = D.DOF_TUNE;

// ---- 1. the blur of a distance ----------------------------------------------------------------------------------------
for (const mode of ['low', 'strong']) {
  const P = D.DOF[mode];
  for (const f of [0.4, 1, 3, 8, 20, 60]) {
    ok(D.cocOf(f, f, P) === 0, `${mode}: what is in focus (${f} m) is perfectly sharp`);
    let mono = true;
    let last = 0;
    for (let d = f; d < 400; d *= 1.1) {
      const c = D.cocOf(d, f, P);
      mono = mono && c >= last - 1e-12 && c <= P.far;
      last = c;
    }
    ok(mono, `${mode}: behind ${f} m the blur only grows, never past its limit`);
    let near = true;
    for (let d = f; d > 0.15; d /= 1.1) {
      const c = D.cocOf(d, f, P);
      near = near && c <= 0 && c >= -P.near - 1e-12;
    }
    ok(near, `${mode}: in front of ${f} m the blur is negative and bounded`);
  }
  ok(-D.cocOf(0.45, 8, P) <= P.hand + 1e-12 && P.hand < P.near * 0.5, `${mode}: the hands and the wrist screen keep their detail while you look far`);
  ok(D.cocOf(20, 2, P) > D.cocOf(20, 6, P) && D.cocOf(20, 6, P) > 0, `${mode}: the closer the subject, the softer the background`);
}
{
  const px = (c) => c * 1080;
  ok(px(D.cocOf(30, 3, D.DOF.strong)) > 12, 'strong: a wall far behind a thing 3 m away spreads over 12+ px at 1080p');
  ok(D.DOF.strong.far > 3 * D.DOF.low.far && D.DOF.strong.k > 3 * D.DOF.low.k, 'strong is clearly more than low');
  ok(px(D.cocOf(30, 3, D.DOF.low)) < 5.5 && px(D.DOF.low.near) < 3 && px(D.DOF.low.hand) < 1, 'low is a hint: 5 px at most at 1080p, what you hold stays crisp');
  ok(px(Math.max(D.DOF.strong.far, D.DOF.strong.near)) < 24, 'and bounded: a disc stays under 24 px radius at 1080p');
}

// ---- 2. when the lens is on -------------------------------------------------------------------------------------------
{
  const out = {};
  const lens = (o) => D.dofLens({ mode: 'strong', tier: 'high', xr: false, reduced: false, film: false, speed: 0, lite: false, ...o }, out);
  ok(lens({}) && out.taps === 48 && out.k === D.DOF.strong.k, 'on a desktop, 48 taps');
  ok(!lens({ xr: true }) && out.k === 0 && out.taps === 0, 'never in a headset');
  ok(!lens({ tier: 'low' }), 'never on the low tier (phones)');
  ok(!lens({ reduced: true }), 'never with Reduced effects');
  ok(!lens({ mode: 'off' }), "off means off");
  ok(lens({ mode: 'nonsense' }) && out.k === D.DOF.low.k, 'an unknown mode is the default: low');
  ok(lens({ mode: 'low' }) && out.k === D.DOF.low.k && out.taps === 24, 'low: a small disc, half the taps');
  ok(lens({ tier: 'quest' }) && out.taps === 24 && lens({ lite: true }) && out.taps === 24, 'half the taps on the lighter tier and when frames are missed');
  lens({ film: true });
  ok(out.k > D.DOF.strong.k * 1.2 && out.far <= D.DOF.strong.far * 1.2 + 1e-9, 'the opening film opens the aperture, still bounded');
  const wide = out.k;
  lens({ film: true, subject: 4 });
  const near = out.k;
  lens({ film: true, subject: 9 });
  ok(near < wide * 0.7 && out.k === wide && Math.abs(D.cocOf(3.2, 4, { ...D.DOF.strong, k: near })) * 1080 < 4, 'on a close subject it closes again: the front bars of a cradle 4 m away hold');
  lens({ speed: 25 });
  ok(Math.abs(out.k - D.DOF.strong.k * T.fast) < 1e-9, 'at speed it closes a little: rings stay readable in a swing');
  let mono = true;
  let last = 1;
  for (let v = 0; v <= 30; v++) {
    lens({ speed: v });
    mono = mono && out.k <= last + 1e-12;
    last = out.k;
  }
  ok(mono, 'smoothly');
}

// ---- 3. the setting ---------------------------------------------------------------------------------------------------
{
  ok(SETTINGS_DEFAULTS.depthOfField === 'low' && UX_LIMITS.depthOfFields.join() === D.DOF_MODES.join(), "the setting: 'low' (default) | 'strong' | 'off', the same words as the renderer's");
  const s = (v) => sanitizeUxSettings({ ...SETTINGS_DEFAULTS, depthOfField: v }).depthOfField;
  ok(s('nope') === 'low' && s(undefined) === 'low' && s('off') === 'off' && s('strong') === 'strong', 'sanitized: junk -> low; a choice survives');
  ok(s('high') === 'low' && s('soft') === 'low', "a save of the first version (its default 'high', or 'soft') lands on low");
  const ui = fs.readFileSync(new URL('src/ui/ui3d.js', PUB), 'utf8');
  ok(/key: 'depthOfField', tab: 'display',[^\n]*desktop: true/.test(ui), 'a row on the desktop Display page, none in the headset (it does nothing there)');
}

// ---- 4. what stays sharp ----------------------------------------------------------------------------------------------
{
  const o = new THREE.Object3D();
  ok(!D.isOverlay(o), 'a thing of the world goes through the lens');
  o.renderOrder = 900;
  ok(D.isOverlay(o), 'a screen overlay (fade, caption, title, health) does not');
  o.renderOrder = 60;
  o.userData.sharp = true;
  ok(D.isOverlay(o), 'nor does what is marked sharp');
  ok(/TargetHighlight_[\s\S]{0,80}userData\.sharp = true/.test(fs.readFileSync(new URL('src/render/levelView.js', PUB), 'utf8')), 'the target marks are marked sharp');
}

// ---- 5. one frame -----------------------------------------------------------------------------------------------------
{
  const log = [];
  let target = null;
  let boom = '';
  let ext = true;
  const r = {
    autoClear: true,
    xr: { isPresenting: false },
    extensions: { has: () => ext },
    getDrawingBufferSize: (v) => v.set(1280, 720),
    setRenderTarget: (t) => (target = t),
    render(what, cam) {
      const vis = [];
      if (what.isScene) what.traverseVisible((o) => o.name && vis.push(o.name));
      log.push({ what: what.isScene ? 'scene' : what.material && what.material.name.startsWith('dof.') ? what.material.name : what.name, target, clear: r.autoClear, vis, cam });
      if (boom && log[log.length - 1].what === boom) throw new Error('boom');
    },
  };
  const scene = new THREE.Scene();
  const rig = new THREE.Group();
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 400);
  scene.add(rig);
  rig.add(cam);
  const add = (p, name, ro, vis = true) => {
    const m = new THREE.Mesh();
    m.name = name;
    m.renderOrder = ro;
    m.visible = vis;
    p.add(m);
    return m;
  };
  add(scene, 'wall', 0);
  add(cam, 'hand', 0);
  add(cam, 'death', 920);
  add(cam, 'fade', 900);
  add(cam, 'caption', 931, false);
  add(scene, 'title', 930);
  add(scene, 'mark', 60).userData.sharp = true;
  scene.updateMatrixWorld(true);

  const dof = new D.DepthOfField(r);
  const game = { settings: { ...SETTINGS_DEFAULTS }, state: 'playing', player: { vx: 0, vy: 0, vz: 0 } };
  dof.update(1 / 60, game, 'high', false);
  ok(dof.active, 'the lens is on');
  dof.render(scene, cam);
  ok(log.map((l) => l.what).join() === 'scene,dof.focus,dof.pre,dof.bokeh,dof.out,mark,fade,death,title', 'scene, focus, prefilter, bokeh, composite, then the overlays from the lowest to the highest: ' + log.map((l) => l.what).join());
  const s0 = log[0];
  ok(s0.vis.sort().join() === 'hand,wall', 'the overlays are not in the picture the lens blurs: ' + s0.vis.join());
  ok(s0.target === dof.rtScene && s0.target.samples === 4 && s0.target.depthTexture, 'antialiased as on the canvas, with its depth');
  ok(s0.target.isXRRenderTarget === true && s0.target.texture.colorSpace === THREE.SRGBColorSpace && s0.target.texture.internalFormat === 'RGBA8', "the canvas' own programs and colours (nothing recompiles)");
  ok(s0.target.width === 1280 && s0.target.height === 720 && dof.rtPre.width === 640 && dof.rtBokeh.height === 360, 'the blur works at half size');
  ok(log[4].target === null && log.slice(5).every((l) => l.target === null && l.clear === false && l.cam === cam), 'the composite and the overlays go to the canvas, and the overlays do not clear it');
  ok(r.autoClear === true && scene.children.concat(cam.children).filter((o) => o.isMesh && !o.visible).map((o) => o.name).join() === 'caption', 'everything is put back: visibility, autoClear');
  ok(log[1].target !== null && dof.u.pull.value.x === 1, 'the first frame focuses at once');

  // the focus pull, and a cut
  const first = log[1].target;
  log.length = 0;
  dof.update(1 / 60, game, 'high', false);
  dof.render(scene, cam);
  ok(dof.u.pull.value.x > 0.05 && dof.u.pull.value.x < 0.2, 'then it eases (a focus pull): ' + dof.u.pull.value.x.toFixed(3));
  ok(log[1].target !== first && dof.u.prev.value === first.texture, "from the last frame's focus");
  rig.position.set(0, -40, 0);
  scene.updateMatrixWorld(true);
  dof.render(scene, cam);
  ok(dof.u.pull.value.x === 1, 'a warp or a new shot is a cut: no pull');
  rig.rotation.y = 2.5;
  scene.updateMatrixWorld(true);
  dof.render(scene, cam);
  ok(dof.u.pull.value.x === 1, 'so is a view that turns around in one frame');
  dof.render(scene, cam);
  ok(dof.u.pull.value.x < 1, 'and the next frame eases again');
  ok(dof.mats.out.uniforms.uFilm === LOOK.uFilmK, 'the film grain put back is the same grain');

  // no garbage: the same objects frame after frame
  const keep = [dof.rtScene, dof.mats.out, dof._over, dof.u.lens.value];
  for (let i = 0; i < 5; i++) {
    dof.update(1 / 60, game, 'high', false);
    dof.render(scene, cam);
  }
  ok(keep[0] === dof.rtScene && keep[1] === dof.mats.out && keep[2] === dof._over && keep[3] === dof.u.lens.value && dof._over.length === 0, 'nothing is made per frame, and no object is held on to');

  // a fault in the middle of a frame leaves the game as it was (renderer3d.js then draws straight to the canvas)
  boom = 'scene';
  let threw = false;
  try {
    dof.render(scene, cam);
  } catch {
    threw = true;
  }
  ok(threw && target === null && cam.children.find((o) => o.name === 'fade').visible, 'a fault in the scene pass: the overlays are visible again, the canvas is the target');
  boom = 'dof.out';
  try {
    dof.render(scene, cam);
  } catch {
    /* expected */
  }
  ok(r.autoClear === true && target === null, 'a fault in the lens: the renderer is as it was');
  boom = '';

  // into a headset
  r.xr.isPresenting = true;
  dof.update(1 / 60, game, 'high', false);
  ok(!dof.active && !dof._built && dof.stats.width === 0, 'entering VR switches it off and gives its memory back');
  r.xr.isPresenting = false;
  dof.update(1 / 60, game, 'high', false);
  dof.render(scene, cam);
  ok(dof.active && dof.stats.width === 1280, 'and leaving VR brings it back');
  game.settings.depthOfField = 'off';
  dof.update(1 / 60, game, 'high', false);
  ok(!dof.active, 'the setting works live');
  dof.dispose();
  ext = false;
  const old = new D.DepthOfField(r);
  old.update(1 / 60, { settings: {} }, 'high', false);
  ok(!old.active, 'a GPU without half-float targets: no lens, no error');
}

// ---- 5b. the film names its subjects ----------------------------------------------------------------------------------
{
  const O = await import(new URL('src/sim/openingCinematic.js', PUB).href);
  const s = O.newOpeningSnapshot();
  const at = (id, u) => {
    const sh = O.SHOTS.find((x) => x.id === id);
    O.sampleOpening(sh.t0 + (sh.t1 - sh.t0) * u, {}, s);
    return s.cam.focus;
  };
  ok(at('measure', 0.5) > 2.5 && at('measure', 0.5) < 6, 'THE MEASURE: on the cradle, not on the floor behind its bars: ' + s.cam.focus.toFixed(2));
  const d = Math.hypot(s.cam.x - s.cradle.x, s.cam.z - s.cradle.z);
  ok(s.cam.focus > d * 0.8 && s.cam.focus < d * 1.5, 'the distance is the real one');
  ok(at('knock', 0.9) > 0.3 && at('knock', 0.9) < 1.2, 'THE KNOCK: on the lantern: ' + s.cam.focus.toFixed(2));
  ok(at('window', 0.5) > 2 && at('window', 0.5) < 6, 'THE WINDOW: on the lantern in front, not on what the camera looks past it at');
  ok(at('door', 0.5) === 0 && at('waking', 0.5) === 0, 'where the shot looks at a wall, or through your own eyes: autofocus');
  ok(at('well', 0.1) === 0 && at('well', 0.7) > 0 && s.mason.on, 'BEFORE THE LAMP: once it is there, the lens is on the Mason: ' + s.cam.focus.toFixed(2));
  const G = { opening: { s }, settings: { ...SETTINGS_DEFAULTS }, state: 'intro' };
  const dof = new D.DepthOfField({ xr: {}, extensions: { has: () => true } });
  dof.update(1 / 60, G, 'high', false);
  ok(dof._in.subject === s.cam.focus && dof._in.film, 'and the lens takes it from there');
}

// ---- 6. the shader and the formula agree ------------------------------------------------------------------------------
{
  ok(src.includes('abs( d ) - ${DOF_TUNE.dead}') && src.includes('m * ${DOF_TUNE.front}') && src.includes('smoothstep( ${DOF_TUNE.handAt}, ${DOF_TUNE.handTo}, 1.0 / v )'), 'the GPU uses the same numbers as cocOf');
  const n = 0.05;
  const f = 400;
  let worst = 0;
  for (const d of [0.2, 1, 7, 60, 300]) {
    const z = (f / (f - n)) * (1 - n / d); // the depth buffer's value of a view distance
    worst = Math.max(worst, Math.abs((f - z * (f - n)) / (n * f) - 1 / d));
  }
  ok(worst < 1e-9, 'dioptre(): one over the distance, straight from the depth buffer');
  const sh = 0.9;
  let back = 0;
  for (let c = 0; c <= 1; c += 0.05) {
    const l = c / (1 - sh * c);
    back = Math.max(back, Math.abs(l / (1 + sh * l) - c));
  }
  ok(back < 1e-9, 'light and display colour convert back and forth without a change');
  const r3 = fs.readFileSync(new URL('src/render/renderer3d.js', PUB), 'utf8');
  ok(/this\.dof\.gain = 0[\s\S]{0,300}r\.render\(this\.scene, this\.camera\)/.test(r3), 'a failing lens is switched off and the frame is drawn without it');
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
