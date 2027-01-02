/** PITCH - main.js: boot, the loop, and what a descent is: rooms, the thing in them, death, the way out. */
import * as THREE from 'three';
import { Stage, OLD, TIERS } from './stage.js';
import { shared } from './rock.js';
import { APP } from './store.js';
import { Player, P, wakes } from './player.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { Sound } from './sound.js';
import { Crawl } from './crawl.js';
import { RopeView } from './rope.js';
import { unpack } from './cave.js';
import { CaveNav } from './mason-sim.js';
import { Mason } from './mason-mind.js';
import { Glow, loadMason } from './mason-view.js';
import { Fear } from './mason-fear.js';
import { Hands } from './hands.js';
import { Blood } from './blood.js';
import { Debris } from './debris.js';
import { Shake } from './shake.js';
import { BodyCam, WIDE, BEND } from './bodycam.js';
import { Battery, gives, SWAP } from './battery.js';
import { Suit, HeatView } from './suit.js';
import { Smoke } from './smoke.js';
import { Grab } from './grab.js';
import { End, Crowd } from './end.js';
import { Spares } from './spares.js';
import { reads, says } from './note.js';

const q = new URLSearchParams(location.search);
const store = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(`pitch.${k}`)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(`pitch.${k}`, JSON.stringify(v));
    } catch {
      // no storage: the choice holds for this visit
    }
  },
};
const coarse = matchMedia('(pointer: coarse)').matches;
// a headset (its own browser, or ?vr on a PC with one): everything is made for two eyes from the start
const worn = /OculusBrowser|PicoBrowser|Wolvic/i.test(navigator.userAgent);
const vr = !!navigator.xr && q.get('vr') !== '0' && (q.has('vr') || worn || APP === 'meta');
const phone = worn || APP === 'meta' || /Android|Mobile/i.test(navigator.userAgent);
const wanted = vr ? (TIERS[q.get('q')]?.vr ? q.get('q') : phone ? 'vr' : 'vrpc') : null;
const flat = (k) => TIERS[k] && !TIERS[k].vr;
const tier = wanted || (flat(q.get('q')) ? q.get('q') : flat(store.get('q')) ? store.get('q') : coarse ? 'low' : 'high');
if (vr && q.has('lod')) TIERS[tier].show = true; // (which level of detail one sees: green near, blue further, red far)
const [{ kit }, { Headset }] = vr ? await Promise.all([import('./vr/kit.js'), import('./vr/headset.js')]) : [{}, {}];

const ui = new UI(document.getElementById('ui'));
ui.setKind(coarse ? 'touch' : 'keys');
const canvas = document.getElementById('view');
const V = new THREE.Vector3();
const DIR = {};

class Game {
  constructor() {
    this.stage = new Stage(canvas, tier, kit);
    this.input = new Input(canvas, ui);
    this.input.sens = store.get('sens', 1);
    this.state = 'load';
    this.fov = 74;
    this.scale = 1;
    this.slow = 0;
    this.told = new Set(store.get('told', []));
    this.bus = { on() {}, emit: (t, o) => this.heard(t, o) };
    this.time = 0;
    this.shake = new Shake(store.get('shake', matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1));
    this.cam = vr ? null : new BodyCam(!!store.get('cam', 1)); // (in a headset the view belongs to your neck)
    this.todo = [];
    this.cell = new Battery(); // the torch's
    this.suit = new Suit();
    this.heat = new HeatView();
    this.grab = new Grab(this);
    this.finale = new End(this);
  }

  async boot() {
    const s = this.stage;
    const bar = (k) => (ui.loading(k), window.FIRST?.step(k)); // (an app in the headset: the sign one sees there, vr/first.js)
    bar(0.02);
    await s.load((k) => bar(k * 0.7));
    this.cave = s.cave;
    this.sound = new Sound(this.cave);
    this.sound.volume = store.get('vol', 0.9);
    this.sound.much = store.get('round', 1);
    this.sound.few = !!vr && tier === 'vr';
    const nav = await unpack('data/nav.bin.gz');
    this.nav = CaveNav.from(this.cave, { p: nav.at('p', Float32Array), n: nav.at('n', Float32Array) });
    this.player = new Player(this.cave);
    this.rope = new RopeView(s.scene);
    if (vr) this.head = new Headset(this, kit, store);
    this.glow = new Glow();
    this.blood = new Blood(s.scene, this.cave, (x, y, z, r) => this.dripped(x, y, z, r), () => this.dripped());
    s.embers.list.push(this.glow.e);
    if (this.cam) this.film(this.cam.on);
    const few = vr ? tier === 'vr' : tier === 'low';
    this.debris = new Debris(s.scene, this.cave, few ? { stones: 48, grit: 360, puffs: 44 } : { stones: 120, grit: 900, puffs: 130 }, s.dust.u, (o, v, w) => this.knocked(o, v, w));
    this.wake = wakes(this.cave);
    this.spares = new Spares(s.scene, s.embers);
    this.smoke = new Smoke(s.scene, few ? 30 : 90, s.dust.u, s.embers);
    this.exit();
    const fit = () => this.head?.on || s.resize(innerWidth, innerHeight, this.scale);
    fit();
    addEventListener('resize', fit);
    this.reset(0);
    await s.rooms.keep(0);
    bar(0.9);
    this.masonReady = loadMason(s.scene, s.renderer, OLD, tier)
      .then((v) => {
        this.view = v;
        this.fear = new Fear(v, this.cave);
        // (where its claws really strike, mason-legs.js)
        v.legs.onLand = (x, y, z, side, w) => this.heard('creature:step', { x, y, z, intensity: w, distance: Math.hypot(x - s.camera.position.x, y - s.camera.position.y, z - s.camera.position.z), claw: true });
      })
      .catch((e) => console.warn('[pitch] mason', e));
    this.hands = new Hands(s.scene);
    s.post.unseen?.push(this.hands.o, this.smoke.o);
    if (tier !== 'low') this.handsReady = this.masonReady.then(() => this.hands.load(s.renderer, OLD, vr)).then(() => this.hands.carry(this.spares)).catch((e) => console.warn('[pitch] hands', e));
    if (vr) await this.dress();
    this.look();
    s.frame(0.016);
    s.frame(3);
    this.title();
    window.PITCH.ready = true;
    // (you came here from inside another page in the headset: no need to take it off and press a button)
    if (vr && (await window.FIRST?.ready)) return void this.head.enter(window.FIRST).catch(() => this.title());
    if (vr) navigator.xr.addEventListener?.('sessiongranted', () => this.head.enter().catch(() => {}));
    else if (APP !== 'steam' && navigator.xr?.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then((ok) => ok && ((this.canVR = true), this.state === 'title' && this.title()), () => {});
  }

  /** before the headset goes on: everything that moves is here and every material has been drawn once */
  async dress() {
    const s = this.stage;
    await this.handsReady;
    ui.loading(0.95);
    window.FIRST?.step(0.95);
    this.hands.plate = this.head.wrist.o;
    this.head.wrist.suit = this.suit;
    this.hands.arrange(this.head.set.hook);
    kit.toEye(s.scene);
    const back = [];
    const now = (o, k, v) => o[k] !== v && (back.push([o, k, o[k]]), (o[k] = v));
    s.scene.traverse((o) => {
      now(o, 'visible', true);
      if (o.isMesh || o.isPoints || o.isLine) now(o, 'frustumCulled', false);
      if (o.isInstancedMesh && !o.count) now(o, 'count', 1);
    });
    await s.renderer.compileAsync(s.scene, s.camera);
    // and really drawn, a few points wide: a graphics card gets its pictures and the last of its programs ready only when something is drawn with them
    const r = s.renderer;
    const was = r.getViewport(new THREE.Vector4());
    r.setViewport(0, 0, 8, 8);
    r.render(s.scene, s.camera);
    r.setViewport(was);
    for (const [o, k, v] of back.reverse()) o[k] = v;
  }

  // ---- the headset goes on, comes off

  entered() {
    ui.also = {
      card: (c) => this.head.panel.card(c, this.stage.camera),
      play: () => this.head.panel.close(),
      say: (n, d) => this.head.note.say(n, d),
      tell: (h) => this.head.note.tell(h),
      veil: (on, white) => this.head.veil(on, white),
      eye: (k, on, sees) => this.head.eye.tell(k, on, sees),
      heat: (c, on, k) => (this.head.wrist.see(c, on), this.head.eye.see(c, on, k)),
    };
    ui.kind = 'vr';
    this.sound.start();
    // (the sheet is put before you as soon as it is known where you look)
    this.greet = true;
  }

  came_out() {
    ui.also = null;
    ui.kind = null;
    ui.setKind(coarse ? 'touch' : 'keys');
    this.stage.resize(innerWidth, innerHeight, 1);
    if (['play', 'dead', 'pause'].includes(this.state)) {
      if (this.state === 'dead') {
        this.reset(this.check);
        this.mason.onRespawn(this.body());
      }
      this.state = 'play'; // (the way back in is a button on the page, not on the sheet)
      this.pause();
    } else if (this.state === 'title') this.title();
  }

  /** a crack of daylight at the end */
  exit() {
    const g = this.cave.goal;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 3.4),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: 'varying vec2 u; void main(){ u = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        uniforms: { uK: { value: 1 } },
        fragmentShader: 'varying vec2 u; uniform float uK; void main(){ float r = length(u * vec2(1.25, .8)); float a = exp(-r * r * 3.4) * uK; gl_FragColor = vec4(vec3(3.4, 4.4, 5.2) * a, a); }',
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(g[0] + 3.4, g[1] + 1.9, g[2] - 1.8);
    m.lookAt(g[0] - 4, g[1] + 0.6, g[2] + 2);
    this.stage.scene.add(m);
    const e = { p: new THREE.Vector3(g[0] + 2.2, g[1] + 1.8, g[2] - 1.2), c: new THREE.Color(0.75, 0.92, 1), i: 9 };
    this.stage.embers.list.push(e);
    this.day = { m, e };
  }

  newMason() {
    const diff = { key: 'normal', creature: { enabled: q.get('mason') !== 'off', speed: 0.92, aggression: 1, staminaDrain: 1, staminaRegen: 1, killRadius: 2.2 } };
    this.mason = new Mason(this.cave, this.nav, diff, this.bus, {});
  }

  reset(room) {
    if (this.finale.at) {
      this.finale.off();
      ui.veil(false);
      this.sound?.sink(0);
    }
    const w = this.wake[room];
    const next = this.cave.rooms[room].guide.find((g) => Math.hypot(g[0] - w[0], g[2] - w[2]) > 2) || this.cave.rooms[room + 1]?.guide[0] || this.cave.goal;
    if (!this.mason || room === 0) this.newMason();
    if (room === 0) this.blood?.clear();
    this.player.health = 100;
    this.player.hurt = 0;
    this.player.place(w[0], w[1], w[2], Math.atan2(-(next[0] - w[0]), -(next[2] - w[2])));
    this.player.pitch = room === 0 ? -0.25 : -0.1;
    this.check = room;
    this.at = -1;
    this.inCrystal = 0;
    if (room === 0) {
      this.run = { t: 0, deaths: 0, hits: 0, flares: 5, passed: {} };
      this.flares = 5;
      this.cell.fresh();
      this.suit.fresh();
      this.spares.fresh();
    } else {
      this.flares = Math.max(3, this.flares);
      this.cell.wake();
      this.suit.wake();
    }
    this.grab.off();
    this.head?.drop();
    this.stage.lamp.on = true;
    this.note = null;
    this.immune = 0;
    this.fear?.reset();
    this.stage.camera.position.set(this.player.x, this.player.eyeY, this.player.z);
    this.stage.lamp.set = false;
    if (this.head?.on) this.head.face(this.player.yaw);
  }

  title() {
    this.state = 'title';
    ui.veil(false);
    const text = 'A hole in the forest, 260 metres deep. A team went down and did not come back. Something lives on the walls. It is blind, but it does not miss a light, or the warmth of a body. Your suit keeps the warmth in, as long as its battery lasts.';
    if (vr && !this.head.on)
      return ui.card({
        title: 'Pitch',
        text,
        buttons: [['Enter VR', () => this.wear(), true], ['Play on this screen', () => location.assign(`${location.pathname}?vr=0`)], ...this.out()],
      });
    ui.card({
      title: 'Pitch',
      text,
      buttons: [['Go down', () => this.play(), true], ...(this.canVR ? [['Play in VR', () => location.assign(`${location.pathname}?vr`)]] : []), ...(this.deepest() > 0 ? [[`From ${this.cave.rooms[this.deepest()].name}`, () => (this.reset(this.deepest()), this.play())]] : []), ...this.out()],
      settings: this.settings(),
      keys: true,
    });
  }

  wear() {
    this.head.enter().catch((e) => ui.card({ title: 'Pitch', text: `The headset did not answer: ${e.message}`, buttons: [['Try again', () => this.wear(), true], ['Play on this screen', () => location.assign(`${location.pathname}?vr=0`)]] }));
  }

  /** back to The Lantern, whose main menu leads here */
  leave() {
    if (APP) {
      // (an app: this is the main menu)
      this.state = 'title';
      this.reset(0);
      return this.title();
    }
    this.head?.exit();
    location.assign(new URL('../abyssal-tether-3d/index.html', location.href).href);
  }

  /** the last button of the first sheet: the way out */
  out() {
    if (!APP) return [['Main menu', () => this.leave()]];
    if (this.head?.on) return [['Quit', () => this.head.exit()]];
    return window.app ? [['Quit', () => window.app.quit()]] : [];
  }

  deepest() {
    return Math.min(this.cave.last, store.get('room', 0));
  }

  settings() {
    const sound = { name: 'Sound', min: 0, max: 1, get: () => this.sound.volume, set: (v) => (store.set('vol', (this.sound.volume = v)), this.sound.out && (this.sound.out.gain.value = v)) };
    const round = { name: '8D sound (headphones)', min: 0, max: 1, get: () => this.sound.much, set: (v) => store.set('round', (this.sound.much = v)) };
    if (vr) return [...this.head.settings(), sound, round];
    return [
      { name: 'Picture', values: [['low', 'Fast'], ['medium', 'Good'], ['high', 'Best']], get: () => tier, set: (v) => (store.set('q', v), v !== tier && location.assign(`${location.pathname}?q=${v}`)) },
      sound,
      round,
      { name: 'Body camera', values: [[1, 'On'], [0, 'Off']], get: () => +this.cam.on, set: (v) => (store.set('cam', v), this.film(!!v)) },
      { name: 'Camera shake', min: 0, max: 1, get: () => this.shake.much, set: (v) => store.set('shake', (this.shake.much = v)) },
      { name: 'Look speed', min: 0.3, max: 2.5, get: () => this.input.sens, set: (v) => store.set('sens', (this.input.sens = v)) },
    ];
  }

  /** filmed by a camera on your chest, or seen with your own eyes (bodycam.js) */
  film(on) {
    const s = this.stage;
    this.cam.on = s.cam = on;
    s.aim = this.cam.aim;
    s.post.lens.uniforms.uCam.value.set(+on, on ? BEND : 0, 1, on && tier !== 'low' ? 0.5 : 0);
    this.fov = on ? WIDE.on : WIDE.off;
    ui.film(on);
  }

  play() {
    this.sound.start();
    this.state = 'play';
    this.input.active = true;
    this.input.once.clear();
    if (!this.head?.on) this.input.lock();
    if (!this.run.t && this.check === 0) this.note = { text: 'A team went down. You were sent to bring them back.', t: 6.5 };
    ui.play();
  }

  pause() {
    if (this.state !== 'play') return;
    this.state = 'pause';
    this.player.power = null;
    this.input.active = false;
    this.input.free();
    if (!this.head?.on) this.sound.rest();
    if (vr && !this.head.on) return ui.card({ title: 'Pause', buttons: [['Back into VR', () => this.wear(), true], ['Main menu', () => this.leave()]] });
    ui.card({ title: 'Pause', buttons: [['Go on', () => this.play(), true], ['Back to the last ledge', () => (this.reset(this.check), this.mason.onRespawn(this.body()), this.play())], ['Start again', () => (this.reset(0), this.play())], ['Main menu', () => this.leave()]], settings: this.settings(), keys: true });
  }

  die(why) {
    if (this.state !== 'play') return;
    this.state = 'dead';
    this.run.deaths++;
    this.sound.play(why === 'mason' ? 'bite' : 'body_fall', { gain: -2 });
    setTimeout(() => ui.veil(true), this.head?.on ? 120 : why === 'mason' ? 350 : 700);
    setTimeout(() => {
      if (this.state !== 'dead') return; // (the headset came off in between)
      this.reset(this.check);
      this.mason.onRespawn(this.body());
      this.state = 'play';
      ui.veil(false);
    }, 2300);
  }

  // ---- how it ends (end.js)

  /** the last stretch begins: no more hints, no numbers, and nobody hunts you any more */
  ending() {
    ui.tell('');
    ui.alone(true);
    this.note = this.player.power = null;
    this.grab.off();
    this.head?.drop();
    this.mason.gone();
    this.stage.lamp.on = true;
    this.cell.changing = 0;
    this.meet();
  }

  /** the others, made ready while there is time */
  meet() {
    this.met ||= unpack('data/crowd.bin.gz')
      .then(async (f) => {
        const s = this.stage;
        const m = new THREE.MeshStandardMaterial({ vertexColors: true, color: new THREE.Color(0.25, 0.25, 0.25), roughness: 0.42, metalness: 0 });
        this.crowd = new Crowd(s.scene, this.cave, f, m);
        if (kit) kit.toEye(this.crowd.o);
        this.crowd.o.visible = true;
        await s.renderer.compileAsync(this.crowd.o, s.camera, s.scene);
        if (this.finale.at !== 'hall') this.crowd.hide();
      })
      .catch((e) => console.warn('[pitch] the others', e));
    return this.met;
  }

  dark(on, quick) {
    ui.veil(on, false, quick);
  }

  end() {
    this.state = 'end';
    this.input.active = false;
    this.input.free();
    store.set('room', 0);
    this.sound.rest();
    this.sound.sink(0);
    const c = End.card(this.run, !!this.head?.on);
    const again = () => {
      ui.alone(false);
      this.reset(0);
      this.play();
    };
    ui.card({
      title: c.title,
      text: c.text,
      last: true,
      buttons: [...(c.url ? [[`Wishlist on ${c.shop}`, () => this.shop(c.url), true]] : []), ['Go down again', again, !c.url], ['Main menu', () => this.leave()]],
    });
  }

  shop(url) {
    if (!this.head?.on) return void window.open(url, '_blank', 'noopener');
    this.head.exit();
    location.assign(url);
  }

  /** the Mason's side of things: what it does, and how that sounds */
  heard(t, o) {
    const S = this.sound;
    if (!S || !o) return;
    const deep = this.mason ? this.mason.deep : 0;
    const v = deep < 0.45 ? 0 : deep < 0.75 ? 1 : 2;
    const at = { x: o.x, y: o.y, z: o.z };
    const follow = this.mason; // (its voice stays with it, however it runs while it sounds)
    if (t === 'creature:step') {
      if (!o.claw && this.view?.root.visible) return; // (its mind counts other steps than its legs take)
      if (o.claw && o.distance < 12 && Math.random() < 0.25 * o.intensity) this.debris.chips(o.x, o.y, o.z, 2, 0.012, 1.2);
      if (this.time - (this.lastStep || 0) < 0.07 || o.distance > 45) return;
      this.lastStep = this.time;
      // (one foot put down hard now and then, over what crawl.js plays all the time)
      S.play('pick_stone', { at, gain: (this.crawl?.loop ? -23 : -15) + 9 * o.intensity, rate: 0.72 + Math.random() * 0.2, ref: 3 });
      if (Math.random() < 0.12) S.play('pebbles', { at, gain: -20, ref: 3 });
      if (o.distance < 16 && Math.random() < 0.2) this.debris.trickle(o.x, o.y, o.z, 14, 0.6); // (what it walks on over your head comes down on you)
    } else if (t === 'creature:call' || t === 'creature:stare') S.play(`mason_roar${v}`, { follow, gain: -3 + 6 * (o.intensity ?? 0.6), ref: 9, wet: 1.6 });
    const how = this.nearness(at);
    if (t === 'creature:turn') {
      // it stops. Nothing crawls any more. Then a neck
      if (this.fear) [this.fear.hush, this.fear.cool] = [1, 14];
      S.play('mason_throat', { follow, gain: 2, rate: 0.68, ref: 5, wet: 1.4, delay: 0.25 });
      for (const d of [0.1, 0.75]) this.todo.push([this.time + d, () => S.heart(1)]);
      if (this.head?.on) this.head.feel({ t: 'shake', k: 0.35 });
    } else if (t === 'creature:joint') {
      S.play('bone_crack', { follow, gain: -5 + 7 * o.k, rate: 1.25 - 0.3 * o.k, ref: 5 });
      S.play('squish', { follow, gain: -12, rate: 0.7, ref: 4 });
    } else if (t === 'creature:hunt') {
      S.play(`mason_scream${v}`, { follow, gain: 2, rate: 0.96, ref: 8, wet: 1.4 });
      this.blood.spill(1.2);
      this.quake(how * 0.8, 0.9);
      if (this.fear) this.fear.cool = 12;
    } else if (t === 'creature:lose') S.play('hiss', { follow, gain: -5, rate: 0.55, ref: 5, wet: 1.3 });
    else if (t === 'creature:sniff') [0.15, 1.15, 2.05].forEach((delay, i) => S.play('monster_breath', { follow, gain: -2 - i * 2, rate: 1.1 - 0.12 * i, ref: 3.5, wet: 0.9, delay }));
    if (t === 'creature:call' || t === 'creature:stare') {
      this.blood.spill(1.6);
      this.quake(how * (0.75 + 0.35 * (o.intensity ?? 0.6)), 1.7);
    } else if (t === 'creature:burst' || t === 'creature:attack') {
      this.blood.spill(1);
      this.quake(how * 0.7, 0.9);
    } else if (t === 'creature:strike') {
      this.blood.throw(0.35);
      this.quake(how * (o.hit ? 1 : 0.8), 0.6);
      if (this.cave.dist(at.x, at.y, at.z) < 1.8) this.debris.dust(...this.debris.chips(at.x, at.y, at.z, 9, 0.06, 4), 0.9, 4);
    } else if (t === 'creature:land') {
      this.quake(how * 0.8, 0.5);
      if (this.cave.dist(at.x, at.y, at.z) < 2.5) this.debris.dust(...this.debris.chips(at.x, at.y, at.z, 6, 0.05, 2.5), 1, 5);
    }
    if (t === 'creature:burst') S.play('bone_crack', { follow, gain: 0, rate: 0.75, ref: 4 });
    else if (t === 'creature:attack') {
      S.play('bone_crack', { follow, gain: 3, rate: 0.7, ref: 4 });
      S.play(`mason_scream${v}`, { follow, gain: -2, ref: 6, delay: 0.05 });
    } else if (t === 'creature:strike') {
      // the claw goes past your ear: from its side, close by, out on the other
      const c = this.stage.camera.position;
      const [dx, dy, dz] = [c.x - at.x, c.y - at.y, c.z - at.z];
      const n = Math.hypot(dx, dz) || 1;
      const s = (this.swing = -(this.swing || 1)) * 0.45;
      S.play('whoosh_big', { path: (k) => ({ x: at.x + dx * k * 2 - (dz / n) * s, y: at.y + dy * k * 2, z: at.z + dz * k * 2 + (dx / n) * s }), secs: 0.55, gain: 0, rate: 0.9, ref: 3 });
      if (o.hit) this.struck(at);
    } else if (t === 'creature:land') S.play('body_fall', { at, gain: 0, rate: 0.7, ref: 5 });
    else if (t === 'creature:bolt') {
      // it is off, faster than anything that size should be: a hiss that goes with it, claws that rain grit
      S.play('hiss', { follow, gain: 1, rate: 0.8, ref: 5, wet: 1.4 });
      S.play('bone_crack', { follow, gain: -3, rate: 0.9, ref: 4 });
      for (let i = 0; i < 5; i++) this.todo.push([this.time + 0.12 + i * 0.2, () => (S.play('pebbles', { at: { x: follow.x, y: follow.y, z: follow.z }, gain: -9, ref: 4 }), this.debris.trickle(follow.x, follow.y, follow.z, 22, 0.8))]);
      this.quake(how * 0.35, 0.5);
    }
  }

  nearness(at) {
    const c = this.stage.camera.position;
    return Math.max(0, 1 - Math.hypot(at.x - c.x, at.y - c.y, at.z - c.z) / 36) ** 0.7;
  }

  /** the cave shakes, k: 0..1, and what sat loose in the roof comes down a moment later */
  quake(k, long) {
    if (k < 0.08) return;
    this.shake.add(k, long);
    const n = Math.round(k * k * (long > 1 ? 5 : 2.5));
    for (let i = 0; i < n; i++) this.todo.push([this.time + 0.15 + Math.random() * long, () => this.crumble(k * (0.3 + 0.7 * Math.random()), 1.8, 7)]);
  }

  /** a piece of the roof lets go near you */
  crumble(k, near, far) {
    // (a stone has the colour of the rock it came from)
    const tint = { camp: [0.27, 0.2, 0.13], glow: [0.24, 0.21, 0.17], crystal: [0.32, 0.29, 0.25], mouth: [0.25, 0.24, 0.2] }[this.cave.rooms[this.stage.here ?? 0].id] || [0.26, 0.23, 0.195];
    this.debris.tint = vr ? tint.map((v) => v * 0.5) : tint;
    const at = this.debris.shed(this.stage.camera.position, k, near, far);
    if (at) this.sound.play('pebbles', { at, gain: -14 + 9 * k, rate: 0.85 + Math.random() * 0.3, ref: 4, wet: 1.3 });
    return at;
  }

  /** a fallen stone strikes rock, or water */
  knocked(o, v, water) {
    const S = this.sound;
    if (water) {
      this.ring(o.x, o.z);
      S.play('splash', { at: o, gain: Math.min(-4, -26 + v + o.r * 110), rate: 1.7 - Math.min(0.9, o.r * 9), ref: 3 });
      return;
    }
    if (this.time - (this.knockT || 0) < 0.045 || o.r < 0.012) return;
    this.knockT = this.time;
    S.play('pick_stone', { at: o, gain: Math.min(-1, -30 + Math.min(14, v * 1.7) + o.r * 130), rate: 1.55 - Math.min(0.9, o.r * 9) + Math.random() * 0.15, ref: 3, wet: 1.2 });
  }

  /** a drop of its blood lands: near you, or on you (then it is right above) */
  dripped(x, y, z, r) {
    const S = this.sound;
    if (!S?.ctx || this.time - (this.dripT || 0) < 0.07) return;
    const c = this.stage.camera.position;
    if (x === undefined) {
      this.dripT = this.time + 0.5;
      S.play('drip', { gain: -5, rate: 0.5, wet: 0.3 });
      if (this.head?.on) this.head.feel({ t: 'hand' });
    } else if (r > 0.012 && Math.hypot(x - c.x, y - c.y, z - c.z) < 16) {
      this.dripT = this.time;
      S.play('drip', { at: { x, y, z }, gain: -9, rate: 0.55 + Math.random() * 0.12, ref: 2.5, wet: 1.2 });
    }
  }

  struck(at) {
    const p = this.player;
    if (this.immune > 0 || p.health <= 0 || this.state !== 'play') return;
    this.fed = true; // (it leaves at the end of its own turn, not in the middle of the blow)
    this.immune = 2.6;
    this.run.hits++;
    V.set(p.x - at.x, 0.5, p.z - at.z).normalize();
    const k = this.head?.on ? 0.5 : 1; // (half as hard where your own stomach comes along)
    p.vx += V.x * 5 * k;
    p.vy += 2.4 * k;
    p.vz += V.z * 5 * k;
    this.sound.play('punch', { gain: 2, rate: 0.75 });
    this.shake.add(1, 0.9);
    this.shake.dip(0.9);
    this.shake.tilt((Math.random() < 0.5 ? -1 : 1) * 2.6);
    p.damage(34, 'mason');
  }

  body() {
    const p = this.player;
    return (this.pb = Object.assign(this.pb || {}, { x: p.x, y: p.y + 1.1, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, alive: p.health > 0 && this.state === 'play' }));
  }

  update(dt) {
    this.dt = dt;
    const p = this.player;
    const i = this.head?.on ? this.head.wishes(dt) : this.input.read(dt);
    if (i.pause && (this.state === 'play' || !this.head)) return this.pause();
    if (this.state === 'play' && this.finale.at) return this.last(dt, i);
    if (this.state === 'play') {
      this.run.t += dt;
      p.look(i.look[0], i.look[1]);
      if (i.lamp) {
        this.stage.lamp.on = !this.stage.lamp.on;
        this.sound.play('gun_click', { gain: -16, rate: 1.4 });
      }
      this.feed(dt, i);
      if (!this.head?.on) this.grab.update(dt, i, p.dir(DIR));
      p.trigger(i.hook, i.pull, dt);
      if (i.flare && this.flares > 0) {
        this.flares--;
        p.dir(DIR);
        V.set(p.x + DIR.x * 0.4, p.eyeY - 0.15 + DIR.y * 0.4, p.z + DIR.z * 0.4);
        if (p.hand) {
          DIR.x = p.hand.dx;
          DIR.y = p.hand.dy;
          DIR.z = p.hand.dz;
          V.copy(p.hand);
        }
        this.stage.flares.throw(V, new THREE.Vector3(DIR.x * 9 + p.vx * 0.6, DIR.y * 9 + 1.6 + p.vy * 0.6, DIR.z * 9 + p.vz * 0.6));
        this.sound.play('whoosh', { at: this.sound.by(0.4, 0, 0.5), gain: -6 });
      }
    }
    p.update(dt, this.state === 'play' ? i : { fx: 0, fz: 0, tall: i.tall });
    if (p.y > 3.6) {
      p.y = 3.6; // the rim: not back up
      p.vy = Math.min(p.vy, 0);
    }
    this.sounds(dt, i);
    this.immune = Math.max(0, this.immune - dt);
    if (this.state !== 'play') return;

    // rooms
    const room = this.cave.roomAt(p.x, p.y + 1, p.z);
    if (room !== this.at) {
      this.at = room;
      if (!this.run.passed[room]) {
        this.run.passed[room] = true;
        ui.say(this.cave.rooms[room].name, Math.max(0, Math.round(this.cave.spawn[1] - this.cave.rooms[room].guide[0][1])));
      }
    }
    if (room > this.check && (p.ground || p.swim > 0.5) && p.health > 0) {
      const w = this.wake[room];
      if (Math.hypot(p.x - w[0], p.y - w[1], p.z - w[2]) < 9 || p.y < w[1]) {
        this.check = room;
        if (this.flares < 5) this.flares++;
        store.set('room', Math.max(room, store.get('room', 0)));
      }
    }
    if (room === this.cave.last) {
      this.meet();
      if (this.finale.asks(p)) return;
    }
    this.scenes(room);
    this.hints(room);
  }

  /** the last minutes: you look about, and walk where there is something to walk on */
  last(dt, i) {
    const F = this.finale;
    const p = this.player;
    p.look(i.look[0], i.look[1]);
    if (!F.holds) {
      if (p.rope) p.fire();
      p.update(dt, { fx: i.fx * 0.7, fz: i.fz * 0.7, tall: i.tall, crouch: i.crouch });
    }
    F.step(dt, i);
    this.sounds(dt, i);
  }

  /** the torch and its batteries */
  feed(dt, i) {
    const C = this.cell;
    const L = this.stage.lamp;
    const S = this.sound;
    if (i.cell && !C.swap()) S.play('gun_click', { gain: -20, rate: 1.9 });
    C.update(dt, L.on);
    const here = () => S.by(0.25, -0.35, 0.35);
    for (const e of C.events.splice(0)) {
      if (e === 'open') {
        S.play('strap', { at: here(), gain: -9, rate: 1.7 });
        S.play('gun_click', { at: here(), gain: -12, rate: 0.9, delay: 0.3 });
      } else if (e === 'in') {
        S.play('clip', { at: here(), gain: -7, rate: 0.85 });
        S.play('strap', { at: here(), gain: -12, rate: 2, delay: 0.3 });
      } else if (e === 'done') {
        L.on = true;
        S.play('gun_click', { at: here(), gain: -12, rate: 1.3 });
      } else if (e === 'empty') S.play('gun_click', { at: here(), gain: -18, rate: 2.2 });
      if (this.head?.on && (e === 'in' || e === 'done')) this.head.torch.pulse(0.5, 40);
    }
    this.warmth(dt, i);
  }

  /** the suit: it holds your warmth in, as long as there is something in its battery */
  warmth(dt, i) {
    const C = this.suit;
    const S = this.sound;
    const chest = { gain: -9 };
    if (i.suit && !C.swap()) S.play('gun_click', { gain: -20, rate: 1.9 });
    C.update(dt);
    for (const e of C.events.splice(0)) {
      if (e === 'open') S.play('strap', { ...chest, rate: 1.3 });
      else if (e === 'in') S.play('battery', { ...chest, gain: -4, rate: 0.8 });
      else if (e === 'done') S.tone([[330, 0.09], [440, 0.09], [660, 0.16]], 0.05);
      else if (e === 'low') S.tone([[880, 0.1], [0, 0.07], [880, 0.1]], 0.06);
      else if (e === 'empty') {
        S.tone([[620, 0.16], [465, 0.16], [310, 0.4]], 0.09);
        S.play('gasp', { gain: -7, rate: 0.95, delay: 0.75 });
      }
      if (this.head?.on && e !== 'last') this.head.feel({ t: 'suit', k: e === 'empty' ? 1 : 0.5 });
    }
    // it says so, oftener and oftener; and you hear yourself breathe in it
    if (C.changing > 0 || C.cell > 0.25) return void (this.beepT = this.breathT = 1.5);
    this.beepT -= dt;
    this.breathT -= dt;
    if (this.beepT <= 0) {
      this.beepT = C.cell > 0 ? 1.4 + 22 * C.cell : 1.1;
      S.tone(C.cell > 0 ? [[880, 0.07]] : [[880, 0.06], [0, 0.05], [880, 0.06]], C.cell > 0 ? 0.035 : 0.05);
    }
    if (this.breathT <= 0) {
      this.breathT = 3.1 + Math.random() * 0.8 - 1.2 * C.heat;
      S.play('sigh', { gain: -17 + 9 * C.heat, rate: 1.05 + 0.2 * C.heat + Math.random() * 0.06, wet: 0.15, lp: 2600 });
    }
  }

  /** whose batteries: the torch's or the suit's */
  cellOf(kind) {
    return kind === 'suit' ? this.suit : this.cell;
  }

  /** one has come into your pocket */
  got(kind) {
    const C = this.cellOf(kind);
    C.take();
    this.sound.play('cloth', { at: this.sound.by(-0.2, -0.6, 0.1), gain: -9, rate: 1.2 });
    const n = C.spares.length;
    this.note = { text: `${kind === 'suit' ? 'A battery for the suit' : 'A battery for the torch'}. You have ${n}.`, t: 2.6 };
  }

  /** is there light where you are, for something that looks for light? */
  get lit() {
    const C = this.cell;
    if (this.stage.lamp.on && !C.changing && gives(C.cell) > 0.04) return true;
    const p = this.player;
    return this.stage.flares.list.some((f) => f.life - f.t > 1.5 && Math.hypot(f.p.x - p.x, f.p.y - p.y - 1, f.p.z - p.z) < 2.6);
  }

  /** two times it crosses the rock before you. What it does then is up to you */
  scenes(room) {
    const id = this.cave.rooms[room].id;
    const p = this.player;
    const R = this.run;
    const m = this.mason;
    // the suit goes out for the first time where there is room to run, and something to put in
    if (id === 'crystal' && !this.suit.failed && p.ground && !this.grab.busy && (this.inCrystal = (this.inCrystal || 0) + this.dt * (m.inPlay ? 0 : 1)) > 9) {
      this.suit.fail();
      this.run.cold = this.time;
    }
    if (!this.view || m.inPlay || m.parade) return;
    if (id === 'choke' && !R.call && p.y < -29) {
      R.call = true;
      this.sound.play('mason_roar0', { at: { x: 2, y: -84, z: -42 }, gain: 4, ref: 12, wet: 2 });
    }
    // (asked once a second: it needs rock where you are looking, and dark places on both sides of it)
    this.sceneT = (this.sceneT || 0) - this.dt;
    if (this.sceneT > 0) return;
    const first = id === 'pitch' && !R.pass1 && p.y < -76;
    if (!first && !(id === 'glow' && !R.pass2 && p.y < -124)) return;
    const went = m.passSoon(this.body(), p.dir(DIR), first ? 5.4 : 4);
    if (went === null) return;
    this.sceneT = 0.8;
    R[first ? 'pass1' : 'pass2'] = went;
    if (went && first) this.sound.play('mason_wail0', { at: m, gain: -1, ref: 9, wet: 1.6 });
  }

  hints(room) {
    const p = this.player;
    const id = this.cave.rooms[room].id;
    const t = ui.kind === 'touch' ? 1 : ui.kind === 'vr' ? 2 : 0;
    const k = (...a) => `<kbd>${a[t]}</kbd>`;
    let h = '';
    const m = this.mason;
    const C = this.cell;
    const know = (n) => this.told.has(n);
    const learn = (n) => {
      if (!this.told.has(n)) {
        this.told.add(n);
        store.set('told', [...this.told]);
      }
    };
    if (p.rope && !p.ground && p.y < this.ropeY - 4) learn('rope');
    if (!p.rope) this.ropeY = p.y;
    if (p.hold && (this.held = (this.held || 0) + 0.016) > 1.5) learn('grip');
    // first what cannot wait
    const close = m.about && m.parade?.then !== 'off' && m.distance < 32;
    const H = this.suit;
    const suit = k('T', 'Suit', 'Grip');
    if (H.heat > 0.5 && !H.changing && !this.grab.busy) {
      const why = this.run.cold && this.time - this.run.cold < 30 ? 'The suit is out.' : 'Your suit is out.';
      if (H.could) return ui.tell(t === 2 ? `${why} It feels your warmth now. Lay a hand on your chest and squeeze the ${suit}: a new battery.` : `${why} It feels your warmth now. ${suit} puts in a new battery.`);
      if (!close) return ui.tell(`${why} It feels your warmth, and you have no battery. Look for a small green light that blinks.`);
    }
    if (close && !know('dark') && (this.warned ||= this.lit && (!!m.mark || m.inPlay || m.distance < 22))) {
      if (this.lit) this.hid = 0;
      else if ((this.hid = (this.hid || 0) + this.dt) > 7) learn('dark');
      return ui.tell(this.lit ? `It comes for your light. Put the torch out: ${k('F', 'Torch', 'Torch trigger')}.` : 'Keep still. Without a light it does not notice you.');
    }
    if (!close && this.warned) {
      this.warned = false;
      if (this.hid > 2) learn('dark');
    }
    const lies = this.head?.on ? this.head.lies : this.grab.busy ? -1 : this.grab.i;
    if (lies >= 0) {
      const what = this.spares.what[lies];
      return ui.tell(this.cellOf(what).room ? `${k('E', 'Hold', 'Grip')} Take the battery for the ${what}` : `A battery for the ${what}. Your pockets are full.`);
    }
    if (this.note && (this.note.t -= this.dt) > 0) return ui.tell(this.note.text);
    if (id === 'camp' && !m.inPlay && this.lit && reads({ x: p.x, y: p.eyeY, z: p.z }, p.dir(DIR), this.cave)) return ui.tell(says);
    const swap = k('R', 'Battery', 'Torch trigger');
    if (C.cell < 0.2 && !C.changing && !(m.inPlay && m.distance < 15)) {
      if (C.could && !(C.cell > 0.05 && know('cell'))) return ui.tell(t === 2 ? `The torch is going out. Hold the ${swap} for a new battery.` : `The torch is going out. ${swap} puts in a new battery.`);
      if (!C.could && C.cell < 0.12) return ui.tell(`No battery left. Look for a small light that blinks, and save what you have: ${k('F', 'Torch', 'Torch trigger')}.`);
    }
    if (C.changing > 0) learn('cell');
    if (H.cell < 0.25 && !H.changing && H.could && !(m.inPlay && m.distance < 15)) return ui.tell(t === 2 ? `The suit runs low, and lets some of your warmth out. Lay a hand on your chest and squeeze the ${suit}.` : `The suit runs low, and lets some of your warmth out. ${suit} puts in a new battery.`);
    if (!know('rope')) {
      if (p.rope) h = `Step off the edge. ${k('C', 'Down', 'B')} lets out rope, ${k('Space', 'Up', 'A')} pulls you up, ${k('Left click', 'Hook', 'Trigger')} lets go.`;
      else if (this.run.t > 1.5) h = `Aim ${t === 2 ? 'the launcher ' : ''}at rock and throw the hook: ${k('Left click', 'Hook', 'Trigger')}. Hold it, and it flies further. A long fall kills.`;
    } else if (!know('grip') && (id === 'choke' || id === 'dripstone' || this.run.t > 50) && !p.rope) {
      h = t === 2 ? `Put a hand on the rock and squeeze the ${k('', '', 'Grip')}: it holds, and you pull yourself along. Your grip tires.` : `Close to a wall, hold ${k('Right click', 'Hold')} to hang on to it and climb. Your grip tires.`;
      this.gt = (this.gt || 0) + 0.016;
      if (this.gt > 12) learn('grip');
    } else if (this.mason.inPlay && !know('flare')) {
      h = `It goes for the brightest light. Throw a flare to draw it away: ${k('G', 'Flare', 'X')}. It does not fit through the narrow holes.`;
      this.fl = (this.fl || 0) + 0.016;
      if (this.fl > 9 || this.flares < 3) learn('flare');
    }
    ui.tell(h);
  }

  sounds(dt, i) {
    const S = this.sound;
    const p = this.player;
    const here = this.cave.rooms[this.stage.here ?? 0].id;
    for (const e of p.events) {
      if (this.head?.on) this.head.feel(e);
      const deep = e.t === 'step' || e.t === 'land' ? this.stage.fall.depth(p.x, p.y, p.z) : 0;
      if (deep) this.stage.fall.tread(p.x, p.y, p.z);
      if (e.t === 'step') this.cam?.step(Math.hypot(p.vx, p.vz));
      if (e.t === 'step') (this.stepN = Math.min(6, (this.stepN || 0) + 1)), (this.stepT = 0);
      if (e.t === 'step') S.play(e.wet || deep > 0.012 || p.swim > 0.05 ? 'step_wet' : ['choke', 'mouth', 'crawl', 'camp'].includes(here) ? 'step_grit' : 'step_stone', { at: S.by((this.foot = -(this.foot || 1)) * 0.42, -1.3, 0.15), gain: -9 + e.v * 1.1, wet: 1.3 });
      else if (e.t === 'land') {
        S.play(e.v > 7 ? 'body_fall' : 'step_grit', { gain: Math.min(2, -16 + e.v * 1.4) });
        this.shake.dip(Math.min(1.7, e.v * 0.13));
        if (e.v > 5) this.shake.add(Math.min(0.85, (e.v - 3) / 13), 0.45);
        if (e.v > 5.5 && p.swim < 0.1) this.debris.dust(p.x, p.y + 0.1, p.z, Math.min(1, e.v / 11), 4);
      }
      else if (e.t === 'throw') {
        const from = S.by(0.35, -0.3, 0.3);
        p.dir(DIR);
        const [fx, fy, fz] = [DIR.x, DIR.y, DIR.z];
        const far = 5 + 13 * e.k;
        S.play('air_gun', { at: from, gain: -13 + 12 * e.k, rate: 1.3 - 0.45 * e.k, wet: 0.7 + 0.9 * e.k });
        if (e.k > 0.3) S.play('revolver', { at: from, gain: -24 + 17 * e.k, rate: 0.72, wet: 1.5, lp: 2400 + 2600 * e.k });
        S.play('whoosh', { path: (k) => ({ x: from.x + fx * k * far, y: from.y + fy * k * far, z: from.z + fz * k * far }), secs: 0.4, gain: -7 + 3 * e.k, rate: 0.95 + 0.25 * e.k, wet: 1.2 });
        S.play('chain_small', { at: from, gain: -17, rate: 1.3 });
        this.shake.add(0.16 + 0.34 * e.k, 0.22 + 0.16 * e.k);
        const h = p.hand;
        if (this.hands.o.visible) V.copy(this.hands.muzzle);
        else V.set(p.x + fx * 0.5 + fz * 0.2, p.eyeY - 0.2 + fy * 0.5, p.z + fz * 0.5 - fx * 0.2);
        this.smoke.fire(this.time, V, h ? { x: h.dx, y: h.dy, z: h.dz } : { x: fx, y: fy, z: fz }, e.k, { x: p.vx, y: p.vy, z: p.vz });
      } else if (e.t === 'draw') S.play('ratchet', { at: S.by(0.35, -0.3, 0.3), gain: -15, rate: 1.25 });
      else if (e.t === 'full') {
        S.play('gun_click', { at: S.by(0.35, -0.3, 0.3), gain: -10, rate: 0.9 });
      } else if (e.t === 'bite') {
        S.play('pick_stone', { at: e, gain: 0, ref: 5 });
        S.play('metal_hit', { at: e, gain: -8, rate: 1.4, ref: 5 });
        this.debris.dust(...this.debris.chips(e.x, e.y, e.z, 4, 0.02, 2.2), 0.4, 2);
      } else if (e.t === 'miss') S.play('chain_small', { at: S.by(0.3, -0.4, 1.5), gain: -6, wet: 1.3 });
      else if (e.t === 'letgo') S.play('clip', { at: S.by(0.35, -0.3, 0.3), gain: -8 });
      else if (e.t === 'catch') S.play('strap', { at: S.by(0.3, 0.1, 0.3), gain: Math.min(2, -12 + e.v) });
      else if (e.t === 'scrape') {
        S.play('pebbles', { at: e, gain: -14, ref: 4 });
        this.debris.trickle(e.x, e.y, e.z, 10, 0.3);
      }
      else if (e.t === 'hand') S.play(Math.random() < 0.4 ? 'pebbles' : 'cloth', { at: S.by((this.palm = -(this.palm || 1)) * 0.4, 0.25, 0.35), gain: -12 });
      else if (e.t === 'grip') S.play('cloth', { at: S.by((this.palm = -(this.palm || 1)) * 0.4, 0.25, 0.35), gain: -8, rate: 1.1 });
      else if (e.t === 'slip') S.play('pebbles', { gain: -4 });
      else if (e.t === 'jump') S.play('cloth', { gain: -14, rate: 1.1 });
      else if (e.t === 'water') {
        S.play('splash', { gain: Math.min(0, -14 + e.v * 1.4) });
        this.ring(p.x, p.z);
      } else if (e.t === 'hurt') S.play(e.n > 20 ? 'gasp' : 'punch', { gain: -5 });
      else if (e.t === 'dead') this.die(e.why);
    }
    if (p.health <= 0 && this.state === 'play') this.die('fall'); // (no death goes unnoticed, whatever the order things happened in)
    if (p.rope && !p.ground && (i.up || i.down)) {
      this.reelT = (this.reelT || 0) - dt;
      if (this.reelT <= 0) {
        this.reelT = i.up ? 0.42 : 0.75;
        S.play('strap', { at: S.by(0.3, 0, 0.3), gain: -19, rate: i.up ? 1.5 : 1.9 });
      }
    }
    if (p.swim > 0.2 && Math.hypot(p.vx, p.vz) > 0.7) {
      this.ringT = (this.ringT || 0) - dt;
      if (this.ringT <= 0) {
        this.ringT = 0.5;
        this.ring(p.x, p.z);
      }
    }
    // drawn: the gas in it rises, and at the end of it some gets out
    const pull = this.state === 'play' ? (p.power ?? 0) : 0;
    S.set('gas', 0.05 * pull ** 1.4, 620 + 2500 * pull);
    if (pull === 1 && this.hands.o.visible && (this.leakT = (this.leakT || 0) - dt) <= 0) {
      this.leakT = 0.09;
      p.dir(DIR);
      this.smoke.leak(this.time, this.hands.muzzle, p.hand ? { x: p.hand.dx, z: p.hand.dz } : DIR, { x: p.vx, y: p.vy, z: p.vz });
    }
    if (!S.ctx) return;
    // drops, stones that let go somewhere, the air
    const c = this.stage.camera.position;
    for (const d of this.stage.drips.values())
      for (const f of d.landed(this.time - dt, this.time, (this.fell ||= []))) {
        const w = this.cave.water.find((q) => f.y < q.y + 0.3 && f.y > q.y - 5 && Math.hypot(f.x - q.c[0], f.z - q.c[1]) < q.r);
        if (w) this.ring(f.x, f.z);
        if (Math.hypot(f.x - c.x, f.y - c.y, f.z - c.z) < 20) S.play('drip', { at: { x: f.x, y: w ? w.y : f.y, z: f.z }, gain: -9, rate: w ? 0.9 : 1.15, ref: 2.5, wet: 1.5 });
      }
    this.stoneT = (this.stoneT ?? 14) - dt;
    if (this.stoneT < 0) {
      this.stoneT = 16 + Math.random() * 30;
      if (!this.crumble(0.12 + 0.5 * Math.random() ** 2, 2.5, 11)) S.play('pebbles', { at: { x: c.x + (Math.random() - 0.5) * 30, y: c.y + 8 - Math.random() * 26, z: c.z + (Math.random() - 0.5) * 30 }, gain: -3, ref: 6, wet: 2 });
    }
    S.listen(this.stage.camera);
    S.room(here);
    S.set('air', here === 'pitch' || here === 'throat' ? 0.34 : 0.2);
    S.update(dt);
    const T = this.time;
    // (gusts: seldom strong, never quite gone)
    const gust = Math.max(0, Math.sin(T * 0.23) * Math.sin(T * 0.071 + 1.3)) ** 2;
    const open = { mouth: 1.5, throat: 1, pitch: 0.8, choke: 0.6, crawl: 0.75 }[here] ?? 0.35;
    S.set('wind', (0.02 + 0.075 * gust) * open, 380 + 190 * gust + 60 * Math.sin(T * 0.41));
    S.set('draught', (0.006 + 0.03 * Math.max(0, Math.sin(T * 0.19 + 2)) ** 3) * open, 640 + 240 * Math.sin(T * 0.13));
    const sp = Math.hypot(p.vx, p.vy, p.vz);
    S.set('rush', p.ground ? 0 : Math.min(0.42, Math.max(0, sp - 5) ** 1.5 * 0.0065), 500 + sp * 55);
    if (sp > 4) {
      // (what rushes past comes from where you go, and flutters from ear to ear)
      const w = T * 7;
      S.put('rush', c.x + (p.vx / sp) * 1.5 + S.right[0] * Math.sin(w) * 1.3, c.y + (p.vy / sp) * 1.5, c.z + (p.vz / sp) * 1.5 + S.right[2] * Math.sin(w) * 1.3);
    }
    // the waterfall: its stream beside you, its foot below
    const { lip, foot, u } = this.stage.fall;
    const f = u.uFoot.value;
    const wy = Math.max(foot, Math.min(lip.y, c.y));
    const wk = (lip.y - wy) / (lip.y - foot);
    const [wx, wz] = [lip.x + (f.x - lip.x) * wk, lip.z + (f.z - lip.z) * wk];
    const wd = Math.hypot(c.x - wx, c.y - wy, c.z - wz) + (here === 'pitch' ? 0 : 8);
    const fd = Math.hypot(c.x - f.x, c.y - foot, c.z - f.z) + (here === 'pitch' ? 0 : 8);
    if (wd < 90) {
      S.put('fall', wx, wy, wz);
      S.put('foot', f.x, foot, f.z);
    }
    S.set('fall', Math.min(0.2, 0.8 / (3 + wd * wd * 0.11)), 1500 + 1800 / (1 + wd * 0.2));
    S.set('foot', Math.min(0.55, 2.6 / (3 + fd * fd * 0.07)), 500 + 900 / (1 + fd * 0.1));
    if (this.finale.at) this.finale.water_(S, here);
    else this.about(dt, S);
    const m = this.mason;
    S.quiet = 1 - 0.6 * (this.fear?.hush || 0); // (it holds its breath; it never goes dead: that sounds like a fault)
    if (!this.finale.at) S.set('low', m.about ? Math.min(0.9, 7 / (2 + m.distance)) * (m.calm ? 0.7 : 1) : 0);
    (this.crawl ||= new Crawl(S)).update(dt, m, (m.inPlay || !!m.parade) && !(this.fear?.frozen > 0), this.fear?.holds);
  }

  /** what it does to you, apart from biting: mason-fear.js thinks it up, here it is heard and felt */
  afraid(dt, m, p) {
    const F = this.fear;
    if (!F) return;
    const c = this.stage.camera;
    const e = c.matrixWorld.elements;
    // (on a screen you have no neck: you lean the way you go)
    const roll = this.head?.on ? Math.asin(Math.max(-1, Math.min(1, e[1]))) : -(p.vx * e[0] + p.vz * e[2]) * 0.05;
    F.update(dt, m, { x: c.position.x, y: c.position.y, z: c.position.z, roll }, this.stage.lamp, this.state === 'play');
    const S = this.sound;
    for (const { t, k } of F.events.splice(0)) {
      const follow = F.face;
      const v = m.deep < 0.45 ? 0 : m.deep < 0.75 ? 1 : 2;
      const crack = (gain, rate, delay = 0, at) => S.play('bone_crack', { ...(at ? { at } : { follow }), gain, rate, delay, ref: 3.5 });
      if (t === 'freeze') this.todo.push([this.time + 0.3, () => S.heart(0.9 * k)], [this.time + 1.0, () => S.heart(0.9 * k)]);
      else if (t === 'eyes') S.play('squish', { follow, gain: -9, rate: 1.9, ref: 3.5 });
      else if (t === 'close' || t === 'open') S.play('squish', { follow, gain: -13, rate: t === 'open' ? 1.7 : 1.35, ref: 5 });
      else if (t === 'wake') {
        crack(-3, 0.85);
        S.play('mason_throat', { follow, gain: 0, rate: 0.8, ref: 4, wet: 1.3, delay: 0.12 });
      } else if (t === 'crack') crack(-13 + 8 * k, 1.05 + 0.2 * k);
      else if (t === 'knuckle') crack(-7 + 5 * k, 1.5 + 0.3 * k);
      else if (t === 'clack') {
        S.play('pick_stone', { follow, gain: -15 + 11 * k, rate: 1.75, ref: 3.5 });
        S.play('knock', { follow, gain: -16 + 9 * k, rate: 1.9, ref: 3.5 });
      } else if (t === 'rub') S.play('cloth', { follow, gain: -17, rate: 0.75, ref: 2.5 });
      else if (t === 'tear') {
        S.play('tape', { follow, gain: -9, rate: 0.5, ref: 3 });
        S.play('squish', { follow, gain: -3, rate: 0.55, ref: 3.5, delay: 0.5 });
        crack(-4, 0.7, 1.3);
      } else if (t === 'drop') {
        F.hush = 1;
        crack(-4, 0.6);
        S.play('cloth', { follow, gain: -5, rate: 0.6, ref: 3.5 });
      } else if (t === 'boo') {
        S.play('whoosh', { follow, gain: -3, rate: 0.8, ref: 4 });
        S.play(`mason_scream${v}`, { follow, gain: -7, rate: 1.18, ref: 5 });
        this.shake.add(0.35, 0.4);
      } else if (t === 'bluff') {
        S.play(`mason_scream${v}`, { follow, gain: 1, rate: 1.06, ref: 6 });
        S.play('whoosh_big', { follow, gain: -4, rate: 1.2, ref: 4 });
        this.blood.throw(0.5 * k);
        this.quake(0.75 * k, 0.5);
      } else if (t === 'cramp') {
        // it draws in: leather and sinew, one joint after the other
        S.play('metal_creak', { follow, gain: -15, rate: 0.42, ref: 4, lp: 1100 });
        for (let i = 0; i < 5; i++) crack(-15 + i, 0.75 + 0.08 * i, 0.15 + i * 0.22);
      } else if (t === 'burst') {
        const sp = m.body.spine;
        for (let i = 0; i < 7; i++) {
          const j = (18 - i * 3) * 3;
          crack(-9 + i, 0.8 + 0.5 * Math.random(), i * 0.045, j >= 0 ? { x: sp[j], y: sp[j + 1], z: sp[j + 2] } : null);
        }
        if (m.distance < 15) this.debris.trickle(m.x, m.y, m.z, 16, 0.7);
      } else if (t === 'dark') {
        S.play('gun_click', { at: S.by(0.35, -0.3, 0.3), gain: -19, rate: 1.9 });
        // and while you see nothing, somebody breathes out next to your ear
        const side = Math.random() < 0.5 ? -1 : 1;
        S.play('monster_breath', { path: (q) => S.by(side * (0.5 - 0.15 * q), 0.05, -0.3 + 0.3 * q), secs: 1.3, gain: -13, rate: 0.8, wet: 0.2, ref: 0.7, delay: 0.12 });
      } else if (t === 'light') S.play('gun_click', { at: S.by(0.35, -0.3, 0.3), gain: -21, rate: 1.5 });
      if (this.head?.on && (t === 'bluff' || t === 'boo' || t === 'burst')) this.head.feel({ t: 'shake', k: 0.8 * k });
    }
  }

  /** things that are not there: one step more than you took, somebody who asks for help */
  haunt(dt, S) {
    const p = this.player;
    const m = this.mason;
    const room = this.stage.here ?? 0;
    this.stepN = Math.max(0, (this.stepN || 0) - dt * 0.9);
    this.stepT = (this.stepT || 0) + dt;
    this.footT = (this.footT ?? 45) - dt;
    if (room > 0 && this.footT <= 0 && this.stepN > 2.5 && this.stepT > 0.55 && p.ground && Math.hypot(p.vx, p.vz) < 0.3) {
      // you stopped. It took one step too many
      this.footT = 55 + Math.random() * 60;
      const side = Math.random() < 0.5 ? -1 : 1;
      const back = -3 - Math.random() * 2;
      S.play('step_grit', { at: S.by(side * 0.7, -1.2, back), gain: -4, rate: 0.86, ref: 2.2, wet: 1.4 });
      if (Math.random() < 0.5) S.play('step_grit', { at: S.by(side * 0.3, -1.2, back + 0.7), gain: -9, rate: 0.8, ref: 2.2, wet: 1.4, delay: 0.62 });
    }
    this.lostT = (this.lostT ?? 60) - dt;
    if (room < 2 || this.lostT > 0 || !S.buf.lost0 || (m.inPlay && m.distance < 9) || this.fear?.on > 0) return;
    this.lostT = 75 + Math.random() * 70;
    const list = [0, 1, 2, 3, 4, 5].filter((i) => S.buf[`lost${i}`] && !(this.lostWas || []).includes(i) && (i !== 1 || this.stage.lamp.on));
    const i = list[Math.floor(Math.random() * list.length)];
    if (i === undefined) return void (this.lostWas = []);
    this.lostWas = [...(this.lostWas || []), i].slice(-4);
    if (i === 4) return void S.play('lost4', { at: S.by(0.35, 0.05, -1.3), gain: -8, ref: 1, wet: 0.5 });
    const c = this.stage.camera.position;
    const a = Math.random() * 6.28;
    S.play(`lost${i}`, { ...(m.inPlay && m.distance < 45 ? { follow: m } : { at: { x: c.x + Math.cos(a) * 11, y: c.y - 5, z: c.z + Math.sin(a) * 11 } }), gain: 2, ref: 5, wet: 1.9 });
  }

  /** what is heard without being done by you: a flare hissing, your heart, and now and then something that walks round you in the dark */
  about(dt, S) {
    if (this.state === 'play') this.haunt(dt, S);
    for (const f of this.stage.flares.list) {
      if ((f.hiss = (f.hiss ?? 0) - dt) > 0) continue;
      f.hiss = 0.5;
      S.play('flame', { follow: f.p, gain: -7, rate: 1.25, ref: 2.5 });
    }
    const m = this.mason;
    const near = this.state === 'play' && m.about ? Math.max(0, 1 - m.distance / (m.calm ? 22 : 18)) : 0;
    this.heartT = (this.heartT || 0) - dt;
    if (near > 0 && this.heartT <= 0) {
      this.heartT = 1.1 - 0.6 * near;
      S.heart(0.25 + 0.75 * near);
    }
    if (this.state !== 'play' || m.inPlay || m.parade) return void (this.ghostT = Math.max(this.ghostT ?? 25, 12));
    this.ghostT = (this.ghostT ?? 25) - dt;
    if (this.ghostT > 0) return;
    this.ghostT = 30 + Math.random() * 45;
    const from = Math.random() * 6.28;
    const turns = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.4);
    if (Math.random() < 0.35) return void S.play('monster_breath', { path: S.circle(5, turns, from, 0.6), secs: 4.5, gain: -17, rate: 0.72, wet: 1.6, ref: 3 });
    const go = S.circle(6 + Math.random() * 3, turns, from, -0.8);
    const n = 9 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      const k = i / n;
      this.todo.push([this.time + k * 3.4 + Math.random() * 0.12, () => S.play(i % 4 === 3 ? 'pebbles' : 'pick_stone', { at: go(k), gain: -19 + 5 * Math.sin(k * 3.14), rate: 1.3 + Math.random() * 0.3, ref: 3, wet: 1.6 })]);
    }
  }

  ring(x, z) {
    const r = this.stage.post.water.uniforms.uRing.value;
    this.ri = ((this.ri || 0) + 1) % r.length;
    r[this.ri].set(x, z, this.time);
  }

  look(dt = 0) {
    if (this.head?.on) return this.head.place(dt);
    const p = this.player;
    const c = this.stage.camera;
    c.position.set(p.x, p.eyeY, p.z);
    c.rotation.set(p.pitch, p.yaw, 0);
    const f = (this.cam?.on ? WIDE.on : WIDE.off) + Math.min(9, Math.max(0, Math.hypot(p.vx, p.vy, p.vz) - 8) * 0.8);
    this.fov += (f - this.fov) * 0.06;
    if (Math.abs(c.fov - this.fov) > 0.05) {
      c.fov = this.fov;
      c.updateProjectionMatrix();
    }
    this.cam?.lay(c, p, this.state === 'pause' ? 0 : dt, this.shake.much);
    this.shake.lay(c);
  }

  /** seen: the headset's frame, when one is worn */
  frame(dt, seen) {
    const s = this.stage;
    const p = this.player;
    const on = this.head?.on;
    this.time = s.time;
    if (on) this.head.track(seen, dt);
    if (this.state === 'play' || this.state === 'dead') this.update(dt);
    this.sound.watch();
    if (this.todo.length) this.todo = this.todo.filter(([t, f]) => t > this.time || (f(), false));
    this.shake.update(dt);
    if (on && this.shake.k > 0.06 && (this.buzz = (this.buzz || 0) - dt) < 0) {
      this.buzz = 0.045;
      this.head.feel({ t: 'shake', k: this.shake.k });
    }
    this.look(dt);
    if (on && this.greet) {
      this.greet = false;
      if (this.state === 'pause') {
        this.state = 'play';
        this.pause();
      }
      else if (this.state === 'title') this.title();
    }
    const m = this.mason;
    if (this.state === 'play' || this.state === 'dead') {
      const b = this.body();
      p.dir(DIR);
      m.setGaze(DIR.x, DIR.y, DIR.z);
      const end = !!this.finale.at;
      m.light = this.lit && !end;
      m.heat = end ? 0 : this.suit.heat;
      m.setSight(true, m.light || m.heat > 0.5, false);
      m.glare = s.lamp.on ? gives(this.cell.cell) : 1;
      m.beam = this.fear?.lit > 0.5;
      m.immune = this.immune > 0;
      this.afraid(dt, m, p);
      if (this.view && (this.finale.at ? m.parade : !this.fear?.holds)) m.update(dt, b, this.time); // (in your light it stops)
      m.caughtPlayer = false;
      if (this.fed) {
        this.fed = false;
        m.bit();
      }
      s.flares.update(dt, this.cave, this.time, (f, v) => {
        this.sound.play('box', { at: f.p, gain: Math.min(-6, -20 + v * 2), rate: 1.6 });
        if (!f.told) {
          f.told = true;
          m.distract(f.p.x, f.p.y, f.p.z, { duration: 9, strength: 1 });
        }
      });
    }
    this.view?.update(m, dt, s.camera);
    if (this.view) this.blood.update(dt, this.view, m, this.state === 'play' ? this.pb : null);
    this.glow.update(m);
    shared.uShy.value.set(m.x, m.y, m.z, m.body.visible ? 1 : 0);
    // near it, the lamp fails
    const near = m.about && this.state === 'play' && !this.finale.at ? Math.max(0, 1 - m.distance / (m.calm ? 19 : 11)) : 0;
    const F = this.finale;
    const fed = F.at ? F.torch : this.cell.power;
    s.lamp.fed = fed;
    s.lamp.warm = F.at ? (F.at === 'hall' ? 0 : 0.8) : this.cell.warm;
    this.spares.update(dt, s.camera.position, this.time);
    this.debris.update(dt, this.time, s.camera.position);
    this.smoke.update(this.time);
    this.felt(dt, m, p);
    s.you = this.state === 'play' ? p : null;
    s.lamp.level = Math.max(near, this.shake.k - 0.3) > 0 && Math.sin(this.time * 23) + Math.sin(this.time * 37.7) + Math.sin(this.time * 71) > 2.1 - Math.max(near, this.shake.k * 0.9) * 1.5 ? 0.35 : 1;
    if (this.fear && this.state === 'play') s.lamp.level *= this.fear.lamp;
    const L = s.post.lens.uniforms;
    L.uHurt.value = Math.min(1, p.hurt + Math.max(0, 0.5 - p.health / 90) * (0.75 + 0.25 * Math.sin(this.time * 5)));
    const shines = s.lamp.on && fed > 0.04;
    this.hands.change = Math.sin(Math.PI * Math.min(1, this.cell.changing / SWAP)) ** 0.6;
    if (on) {
      this.hands.hold(dt, this.head, p, this.state !== 'end', shines);
      s.lamp.hand = this.head.torch.live ? { p: this.head.torch.at || this.head.torch.p, q: this.head.torch.q } : null;
    } else {
      if (vr) {
        this.hands.o.visible = false; // (on the screen the headset's page only shows where you are)
        s.lamp.hand = null;
        kit.frusta([[s.camera.projectionMatrix, s.camera.matrixWorld]], s.rooms.frusta);
        s.post.pixels.value = 2 / (s.camera.projectionMatrix.elements[5] * s.renderer.domElement.height);
      } else this.hands.update(dt, s.aim || s.camera, p, this.state === 'play', shines, s.camera, this.grab);
    }
    this.rope.update(dt, p, s.camera, s.amb, this.hands.o.visible ? this.hands.muzzle : null);
    if (on) this.head.frame(dt);
    if (vr) s.post.torchGlow.value.set(s.lamp.pos.x, s.lamp.pos.y, s.lamp.pos.z, s.lamp.now > 0.1 && on ? 2.4 * Math.max(0.04, V.subVectors(s.camera.position, s.lamp.pos).normalize().dot(s.lamp.dir)) : 0);
    s.frame(dt, m);
    if (this.state === 'play' && !F.at) ui.frame(p, (this.aimT = (this.aimT || 0) + 1) % 3 ? this.aimed : (this.aimed = p.aim()), this.cave.spawn[1] - p.y, this.flares, this.cell, this.suit);
    if (this.cam?.on && this.state === 'play') ui.filmed(this.run.t, this.cam.mark(s.camera));
  }

  /** how you look to it, and how much it has noticed: on the screen, on your launcher's back, before your eyes */
  felt(dt, m, p) {
    const play = this.state === 'play' && !this.finale.at;
    const H = this.suit;
    // (and a moment longer, so that you see the cold come back)
    this.seenT = play && (H.heat > 0.02 || H.leaks > 0) ? 2.2 : Math.max(0, (this.seenT || 0) - dt);
    const on = play && this.seenT > 0;
    if (on) this.fresh = this.heat.draw(dt, { heat: H.heat, far: m.about ? m.distance : 16, v: Math.hypot(p.vx, p.vz), low: p.h < 1.4, up: p.hold || (!!p.rope && !p.ground) }) || this.fresh;
    // the eye: it is there as soon as you can hear it, and shut as long as it minds nobody
    const near = play && m.about && (m.wary > 0.01 || (m.distance < 24 && m.parade?.then !== 'off'));
    ui.eye(near || m.wary > 0.02 ? m.wary * +play : 0, play && near, m.inPlay && !m.parade);
    ui.heat(this.heat.c, on, H.heat);
  }

  /** keep it fluent: fewer pixels before fewer frames */
  pace(ms) {
    if (vr) return this.head.pace(ms);
    this.ms = (this.ms ?? 16) + (ms - (this.ms ?? 16)) * 0.04;
    this.paceT = (this.paceT || 0) + ms;
    if (this.paceT < 2200 || q.has('fixed')) return;
    this.paceT = 0;
    const s = this.ms > 24 ? Math.max(0.5, this.scale - 0.12) : this.ms < 17.5 && this.scale < 1 ? Math.min(1, this.scale + 0.06) : this.scale;
    if (s !== this.scale) {
      this.scale = s;
      this.stage.resize(innerWidth, innerHeight, s);
    }
  }
}

const game = new Game();
window.PITCH = { game, stage: game.stage, THREE, shared, P };
try {
  await game.boot();
  let last = performance.now();
  const loop = (t, seen) => {
    if (!vr) requestAnimationFrame(loop);
    if (window.PITCH.hold) return;
    const ms = Math.min(120, t - last);
    last = t;
    if ((document.hidden && !game.head?.on) || ms <= 0) return;
    game.frame(ms / 1000, seen);
    game.pace(ms);
  };
  if (vr) game.stage.renderer.setAnimationLoop(loop); // (the headset's own beat, when it is worn)
  else requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => document.hidden && !game.head?.on && game.pause());
} catch (e) {
  console.error(e);
  ui.card({ title: 'Pitch', text: `The cave could not be opened: ${e.message}. It needs a browser with WebGL 2.`, buttons: [['Try again', () => location.reload(), true]] });
}
