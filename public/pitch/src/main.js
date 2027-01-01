/** PITCH - main.js: boot, the loop, and what a descent is: rooms, the thing in them, death, the way out. */
import * as THREE from 'three';
import { Stage, OLD, TIERS } from './stage.js';
import { shared } from './rock.js';
import { Player, P, wakes } from './player.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { Sound } from './sound.js';
import { RopeView } from './rope.js';
import { unpack } from './cave.js';
import { CaveMason, CaveNav } from './mason-sim.js';
import { Glow, loadMason } from './mason-view.js';
import { Hands } from './hands.js';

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
const tier = TIERS[q.get('q')] ? q.get('q') : TIERS[store.get('q')] ? store.get('q') : coarse ? 'low' : 'high';

const ui = new UI(document.getElementById('ui'));
ui.setKind(coarse ? 'touch' : 'keys');
const canvas = document.getElementById('view');
const V = new THREE.Vector3();
const DIR = {};

class Game {
  constructor() {
    this.stage = new Stage(canvas, tier);
    this.input = new Input(canvas, ui);
    this.input.sens = store.get('sens', 1);
    this.state = 'load';
    this.fov = 74;
    this.scale = 1;
    this.slow = 0;
    this.told = new Set(store.get('told', []));
    this.bus = { on() {}, emit: (t, o) => this.heard(t, o) };
    this.time = 0;
  }

  async boot() {
    const s = this.stage;
    ui.loading(0.02);
    await s.load((k) => ui.loading(k * 0.7));
    this.cave = s.cave;
    this.sound = new Sound(this.cave);
    this.sound.volume = store.get('vol', 0.9);
    const nav = await unpack('data/nav.bin.gz');
    this.nav = CaveNav.from(this.cave, { p: nav.at('p', Float32Array), n: nav.at('n', Float32Array) });
    this.player = new Player(this.cave);
    this.rope = new RopeView(s.scene);
    this.glow = new Glow();
    s.embers.list.push(this.glow.e);
    this.wake = wakes(this.cave);
    this.exit();
    const fit = () => s.resize(innerWidth, innerHeight, this.scale);
    fit();
    addEventListener('resize', fit);
    this.reset(0);
    await s.rooms.keep(0);
    ui.loading(0.9);
    this.masonReady = loadMason(s.scene, s.renderer, OLD, tier)
      .then((v) => (this.view = v))
      .catch((e) => console.warn('[pitch] mason', e));
    this.hands = new Hands(s.scene);
    if (tier !== 'low') this.handsReady = this.masonReady.then(() => this.hands.load(s.renderer, OLD)).catch((e) => console.warn('[pitch] hands', e));
    this.look();
    s.frame(0.016);
    s.frame(3);
    this.title();
    window.PITCH.ready = true;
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
        fragmentShader: 'varying vec2 u; void main(){ float r = length(u * vec2(1.25, .8)); float a = exp(-r * r * 3.4); gl_FragColor = vec4(vec3(3.4, 4.4, 5.2) * a, a); }',
        side: THREE.DoubleSide,
      }),
    );
    m.position.set(g[0] + 3.4, g[1] + 1.9, g[2] - 1.8);
    m.lookAt(g[0] - 4, g[1] + 0.6, g[2] + 2);
    this.stage.scene.add(m);
    this.stage.embers.list.push({ p: new THREE.Vector3(g[0] + 2.2, g[1] + 1.8, g[2] - 1.2), c: new THREE.Color(0.75, 0.92, 1), i: 9 });
  }

  newMason() {
    const diff = { key: 'normal', creature: { enabled: q.get('mason') !== 'off', speed: 0.92, aggression: 1, staminaDrain: 1, staminaRegen: 1, killRadius: 2.2 } };
    this.mason = new CaveMason(this.cave, this.nav, diff, this.bus, {});
  }

  reset(room) {
    const w = this.wake[room];
    const next = this.cave.rooms[room].guide.find((g) => Math.hypot(g[0] - w[0], g[2] - w[2]) > 2) || this.cave.rooms[room + 1]?.guide[0] || this.cave.goal;
    if (!this.mason || room === 0) this.newMason();
    this.player.health = 100;
    this.player.hurt = 0;
    this.player.place(w[0], w[1], w[2], Math.atan2(-(next[0] - w[0]), -(next[2] - w[2])));
    this.player.pitch = room === 0 ? -0.25 : -0.1;
    this.check = room;
    this.at = -1;
    if (room === 0) {
      this.run = { t: 0, deaths: 0, hits: 0, flares: 5, passed: {} };
      this.flares = 5;
    } else this.flares = Math.max(3, this.flares);
    this.immune = 0;
    this.stage.camera.position.set(this.player.x, this.player.eyeY, this.player.z);
    this.stage.lamp.set = false;
  }

  title() {
    this.state = 'title';
    ui.black.classList.remove('on', 'white');
    ui.card({
      title: 'Pitch',
      text: 'A hole in the forest, 260 metres deep. The only way out is at the bottom, and something lives on the walls.',
      buttons: [['Go down', () => this.play(), true], ...(this.deepest() > 0 ? [[`From ${this.cave.rooms[this.deepest()].name}`, () => (this.reset(this.deepest()), this.play())]] : []), ['Main menu', () => this.leave()]],
      settings: this.settings(),
      keys: true,
    });
  }

  /** back to The Lantern, whose main menu leads here */
  leave() {
    location.assign(new URL('../abyssal-tether-3d/index.html', location.href).href);
  }

  deepest() {
    return Math.min(this.cave.rooms.length - 1, store.get('room', 0));
  }

  settings() {
    return [
      { name: 'Picture', values: [['low', 'Fast'], ['medium', 'Good'], ['high', 'Best']], get: () => tier, set: (v) => (store.set('q', v), v !== tier && location.assign(`${location.pathname}?q=${v}`)) },
      { name: 'Sound', min: 0, max: 1, get: () => this.sound.volume, set: (v) => (store.set('vol', (this.sound.volume = v)), this.sound.out && (this.sound.out.gain.value = v)) },
      { name: 'Look speed', min: 0.3, max: 2.5, get: () => this.input.sens, set: (v) => store.set('sens', (this.input.sens = v)) },
    ];
  }

  play() {
    this.sound.start();
    this.state = 'play';
    this.input.active = true;
    this.input.once.clear();
    this.input.lock();
    ui.play();
  }

  pause() {
    if (this.state !== 'play') return;
    this.state = 'pause';
    this.input.active = false;
    this.input.free();
    this.sound.ctx?.suspend();
    ui.card({ title: 'Pause', buttons: [['Go on', () => this.play(), true], ['Back to the last ledge', () => (this.reset(this.check), this.mason.onRespawn(this.body()), this.play())], ['Start again', () => (this.reset(0), this.play())], ['Main menu', () => this.leave()]], settings: this.settings(), keys: true });
  }

  die(why) {
    if (this.state !== 'play') return;
    this.state = 'dead';
    this.run.deaths++;
    this.sound.play(why === 'mason' ? 'bite' : 'body_fall', { gain: -2 });
    setTimeout(() => ui.black.classList.add('on'), why === 'mason' ? 350 : 700);
    setTimeout(() => {
      this.reset(this.check);
      this.mason.onRespawn(this.body());
      this.state = 'play';
      ui.black.classList.remove('on');
    }, 2300);
  }

  end() {
    this.state = 'end';
    this.input.active = false;
    this.input.free();
    ui.black.classList.add('white', 'on');
    store.set('room', 0);
    const t = Math.round(this.run.t);
    setTimeout(() => {
      this.sound.ctx?.suspend();
      ui.card({
        title: 'Daylight',
        text: `You came out on the other side of the hill, ${Math.floor(t / 60)} min ${t % 60} s after you went in. ${this.run.deaths ? `The cave killed you ${this.run.deaths === 1 ? 'once' : `${this.run.deaths} times`}.` : 'The cave never had you.'}`,
        buttons: [['Go down again', () => (ui.black.classList.remove('on', 'white'), this.reset(0), this.play()), true], ['Main menu', () => this.leave()]],
      });
    }, 1500);
  }

  /** the Mason's side of things: what it does, and how that sounds */
  heard(t, o) {
    const S = this.sound;
    if (!S || !o) return;
    const deep = this.mason ? this.mason.deep : 0;
    const v = deep < 0.45 ? 0 : deep < 0.75 ? 1 : 2;
    const at = { x: o.x, y: o.y, z: o.z };
    if (t === 'creature:step') {
      if (this.time - (this.lastStep || 0) < 0.07 || o.distance > 45) return;
      this.lastStep = this.time;
      S.play('pick_stone', { at, gain: -15 + 9 * o.intensity, rate: 0.72 + Math.random() * 0.2, ref: 3 });
      if (Math.random() < 0.12) S.play('pebbles', { at, gain: -20, ref: 3 });
    } else if (t === 'creature:call' || t === 'creature:stare') S.play(`mason_roar${v}`, { at, gain: -3 + 6 * (o.intensity ?? 0.6), ref: 9, wet: 1.6 });
    else if (t === 'creature:burst') S.play('bone_crack', { at, gain: 0, rate: 0.75, ref: 4 });
    else if (t === 'creature:attack') {
      S.play('bone_crack', { at, gain: 3, rate: 0.7, ref: 4 });
      S.play(`mason_scream${v}`, { at, gain: -2, ref: 6, delay: 0.05 });
    } else if (t === 'creature:strike') {
      S.play('whoosh_big', { at, gain: -2, rate: 0.9, ref: 5 });
      if (o.hit) this.struck(at);
    } else if (t === 'creature:land') S.play('body_fall', { at, gain: 0, rate: 0.7, ref: 5 });
  }

  struck(at) {
    const p = this.player;
    if (this.immune > 0 || p.health <= 0 || this.state !== 'play') return;
    this.fed = true; // (it leaves at the end of its own turn, not in the middle of the blow)
    this.immune = 2.6;
    this.run.hits++;
    V.set(p.x - at.x, 0.5, p.z - at.z).normalize();
    p.vx += V.x * 5;
    p.vy += 2.4;
    p.vz += V.z * 5;
    this.sound.play('punch', { gain: 2, rate: 0.75 });
    p.damage(34, 'mason');
  }

  body() {
    const p = this.player;
    return (this.pb = Object.assign(this.pb || {}, { x: p.x, y: p.y + 1.1, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, alive: p.health > 0 && this.state === 'play' }));
  }

  update(dt) {
    this.dt = dt;
    const p = this.player;
    const i = this.input.read(dt);
    if (i.pause) return this.pause();
    if (this.state === 'play') {
      this.run.t += dt;
      p.look(i.look[0], i.look[1]);
      if (i.lamp) {
        this.stage.lamp.on = !this.stage.lamp.on;
        this.sound.play('gun_click', { gain: -16, rate: 1.4 });
      }
      if (i.hook) p.fire();
      if (i.flare && this.flares > 0) {
        this.flares--;
        p.dir(DIR);
        this.stage.flares.throw(V.set(p.x + DIR.x * 0.4, p.eyeY - 0.15 + DIR.y * 0.4, p.z + DIR.z * 0.4), new THREE.Vector3(DIR.x * 9 + p.vx * 0.6, DIR.y * 9 + 1.6 + p.vy * 0.6, DIR.z * 9 + p.vz * 0.6));
        this.sound.play('whoosh', { gain: -8 });
        this.sound.play('flame', { gain: -6, rate: 1.4 });
      }
    }
    p.update(dt, this.state === 'play' ? i : { fx: 0, fz: 0 });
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
    const g = this.cave.goal;
    if (Math.hypot(p.x - g[0], p.y - g[1], p.z - g[2]) < 2.6) return this.end();
    this.scenes(room);
    this.hints(room, i);
  }

  /** two times you see it before it sees you */
  scenes(room) {
    const id = this.cave.rooms[room].id;
    const p = this.player;
    const R = this.run;
    const m = this.mason;
    if (!this.view || m.inPlay || m.parade) return;
    if (id === 'choke' && !R.call && p.y < -29) {
      R.call = true;
      this.sound.play('mason_roar0', { at: { x: 2, y: -84, z: -42 }, gain: 4, ref: 12, wet: 2 });
    }
    // (asked once a second: it needs rock where you are looking, and dark places on both sides of it)
    this.sceneT = (this.sceneT || 0) - this.dt;
    if (this.sceneT > 0) return;
    this.sceneT = 0.8;
    if (id === 'pitch' && !R.pass1 && p.y < -76) {
      R.pass1 = m.passNear(this.body(), p.dir(DIR), 5.4);
      if (R.pass1) this.sound.play('mason_wail0', { at: m, gain: -1, ref: 9, wet: 1.6 });
    }
    if (id === 'glow' && !R.pass2 && p.y < -124) R.pass2 = m.passNear(this.body(), p.dir(DIR), 4);
  }

  hints(room) {
    const p = this.player;
    const id = this.cave.rooms[room].id;
    const t = ui.kind === 'touch';
    const k = (a, b) => `<kbd>${t ? b : a}</kbd>`;
    let h = '';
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
    if (!know('rope')) {
      if (p.rope) h = `Step off the edge. ${k('C', 'Down')} lets out rope, ${k('Space', 'Up')} pulls you up, ${k('Left click', 'Hook')} lets go.`;
      else if (this.run.t > 1.5) h = `Aim at rock and throw the hook: ${k('Left click', 'Hook')}. A long fall kills.`;
    } else if (!know('grip') && (id === 'choke' || id === 'dripstone' || this.run.t > 50) && !p.rope) {
      h = `Close to a wall, hold ${k('Right click', 'Hold')} to hang on to it and climb. Your grip tires.`;
      this.gt = (this.gt || 0) + 0.016;
      if (this.gt > 12) learn('grip');
    } else if (this.mason.inPlay && !know('flare')) {
      h = `It hunts what it sees and hears. Throw a flare to draw it away: ${k('G', 'Flare')}. It does not fit through the narrow holes.`;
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
      if (e.t === 'step') S.play(e.wet || p.swim > 0.05 ? 'step_wet' : ['choke', 'mouth', 'crawl', 'camp'].includes(here) ? 'step_grit' : 'step_stone', { gain: -13 + e.v * 1.1, wet: 0.8 });
      else if (e.t === 'land') S.play(e.v > 7 ? 'body_fall' : 'step_grit', { gain: Math.min(2, -16 + e.v * 1.4) });
      else if (e.t === 'throw') {
        S.play('whoosh', { gain: -9 });
        S.play('chain_small', { gain: -20, rate: 1.3 });
      } else if (e.t === 'bite') {
        S.play('pick_stone', { at: e, gain: 0, ref: 5 });
        S.play('metal_hit', { at: e, gain: -8, rate: 1.4, ref: 5 });
      } else if (e.t === 'miss') S.play('chain_small', { gain: -8 });
      else if (e.t === 'letgo') S.play('clip', { gain: -10 });
      else if (e.t === 'catch') S.play('strap', { gain: Math.min(0, -14 + e.v) });
      else if (e.t === 'scrape') S.play('pebbles', { at: e, gain: -14, ref: 4 });
      else if (e.t === 'hand') S.play(Math.random() < 0.4 ? 'pebbles' : 'cloth', { gain: -15 });
      else if (e.t === 'grip') S.play('cloth', { gain: -11, rate: 1.1 });
      else if (e.t === 'slip') S.play('pebbles', { gain: -4 });
      else if (e.t === 'jump') S.play('cloth', { gain: -14, rate: 1.1 });
      else if (e.t === 'water') {
        S.play('splash', { gain: Math.min(0, -14 + e.v * 1.4) });
        this.ring(p.x, p.z);
      } else if (e.t === 'hurt') S.play(e.n > 20 ? 'gasp' : 'punch', { gain: -5 });
      else if (e.t === 'dead') this.die(e.why);
    }
    if (p.rope && !p.ground && (i.up || i.down)) {
      this.reelT = (this.reelT || 0) - dt;
      if (this.reelT <= 0) {
        this.reelT = i.up ? 0.42 : 0.75;
        S.play('strap', { gain: -21, rate: i.up ? 1.5 : 1.9 });
      }
    }
    if (p.swim > 0.2 && Math.hypot(p.vx, p.vz) > 0.7) {
      this.ringT = (this.ringT || 0) - dt;
      if (this.ringT <= 0) {
        this.ringT = 0.5;
        this.ring(p.x, p.z);
      }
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
      S.play('pebbles', { at: { x: c.x + (Math.random() - 0.5) * 30, y: c.y + 8 - Math.random() * 26, z: c.z + (Math.random() - 0.5) * 30 }, gain: -3, ref: 6, wet: 2 });
    }
    S.listen(this.stage.camera);
    S.room(here);
    S.set('air', here === 'pitch' || here === 'throat' ? 0.34 : 0.2);
    S.set('wind', here === 'mouth' ? 0.022 + 0.014 * Math.sin(this.time * 0.6) : here === 'throat' ? 0.014 + 0.01 * Math.sin(this.time * 0.37) : 0, 380 + 130 * Math.sin(this.time * 0.41));
    const sp = Math.hypot(p.vx, p.vy, p.vz);
    S.set('rush', p.ground ? 0 : Math.min(0.42, Math.max(0, sp - 5) ** 1.5 * 0.0065), 500 + sp * 55);
    const wy = Math.max(-116, Math.min(-71, c.y));
    const wd = Math.hypot(c.x - 4.2, c.y - wy, c.z + 44.4) + (here === 'pitch' ? 0 : 8);
    S.set('fall', Math.min(0.3, 1.1 / (3 + wd * wd * 0.11)), 1200 + 1400 / (1 + wd * 0.2));
    const m = this.mason;
    S.set('low', m.inPlay ? Math.min(0.9, 7 / (2 + m.distance)) : 0);
  }

  ring(x, z) {
    const r = this.stage.post.water.uniforms.uRing.value;
    this.ri = ((this.ri || 0) + 1) % r.length;
    r[this.ri].set(x, z, this.time);
  }

  look() {
    const p = this.player;
    const c = this.stage.camera;
    c.position.set(p.x, p.eyeY, p.z);
    c.rotation.set(p.pitch, p.yaw, 0);
    const f = 74 + Math.min(9, Math.max(0, Math.hypot(p.vx, p.vy, p.vz) - 8) * 0.8);
    this.fov += (f - this.fov) * 0.06;
    if (Math.abs(c.fov - this.fov) > 0.05) {
      c.fov = this.fov;
      c.updateProjectionMatrix();
    }
  }

  frame(dt) {
    const s = this.stage;
    const p = this.player;
    this.time = s.time;
    if (this.state === 'play' || this.state === 'dead') this.update(dt);
    this.look();
    const m = this.mason;
    if (this.state === 'play' || this.state === 'dead') {
      const b = this.body();
      p.dir(DIR);
      m.setGaze(DIR.x, DIR.y, DIR.z);
      m.setSight(true, s.lamp.on, false);
      m.immune = this.immune > 0;
      if (this.view) m.update(dt, b, this.time);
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
    this.glow.update(m);
    shared.uShy.value.set(m.x, m.y, m.z, m.body.visible ? 1 : 0);
    // near it, the lamp fails
    const near = m.inPlay && this.state === 'play' ? Math.max(0, 1 - m.distance / 11) : 0;
    s.lamp.level = near > 0 && Math.sin(this.time * 23) + Math.sin(this.time * 37.7) + Math.sin(this.time * 71) > 2.1 - near * 1.5 ? 0.35 : 1;
    const L = s.post.lens.uniforms;
    L.uHurt.value = Math.min(1, p.hurt + Math.max(0, 0.5 - p.health / 90) * (0.75 + 0.25 * Math.sin(this.time * 5)));
    this.hands.update(dt, s.camera, p, this.state === 'play', s.lamp.on);
    this.rope.update(dt, p, s.camera, s.amb, this.hands.o.visible ? this.hands.muzzle : null);
    s.frame(dt, m);
    if (this.state === 'play') ui.frame(p, (this.aimT = (this.aimT || 0) + 1) % 3 ? this.aimed : (this.aimed = p.aim()), this.cave.spawn[1] - p.y, this.flares);
  }

  /** keep it fluent: fewer pixels before fewer frames */
  pace(ms) {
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
  const loop = (t) => {
    requestAnimationFrame(loop);
    if (window.PITCH.hold) return;
    const ms = Math.min(120, t - last);
    last = t;
    if (document.hidden || ms <= 0) return;
    game.frame(ms / 1000);
    game.pace(ms);
  };
  requestAnimationFrame(loop);
  document.addEventListener('visibilitychange', () => document.hidden && game.pause());
} catch (e) {
  console.error(e);
  ui.card({ title: 'Pitch', text: `The cave could not be opened: ${e.message}. It needs a browser with WebGL 2.`, buttons: [['Try again', () => location.reload(), true]] });
}
