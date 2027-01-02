/**
 * PITCH - vr/headset.js: you, in the cave. Your head is your head and your hands are your hands: the launcher in one, the torch in the other.
 *   launcher trigger  throw the hook where the launcher points, let go; held, it throws further        torch trigger  lamp on, off
 *   either grip       hold on to rock: then the hand stays and you move       torch grip on your own rope: haul yourself up it
 *   either grip       at a battery: take it; let go, and it is in your pocket (or in the torch, or in the suit, if you let go of it there)     at your chest: a new one for the suit
 *   left stick        walk (where you look); pressed: run                     right stick    turn; up, down: along the rope
 *   A  jump, up the rope     B  crouch, let out rope     X  flare     Y  menu
 * The view is never moved but by you, by your feet, by the rope and by falling.
 */
import * as THREE from 'three';
import { P } from '../player.js';
import { Panel, Note, Wrist, Eye } from './panel.js';

const V = new THREE.Vector3();
const W = new THREE.Vector3();
const M = new THREE.Matrix4();
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const UP = new THREE.Vector3(0, 1, 0);
const STAND = P.tall - P.eye;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// what goes when a headset cannot keep up, the least missed first: how much coarser the rim of the view is, what the stone shader does (look.js, uRich),
// how far full detail reaches, how far the lamp does, dust, how many points the picture has (a side)
const EASE = [[0.7, 2, 1, 1, true, 1], [1, 2, 0.85, 1, true, 0.93], [1, 1, 0.7, 1, true, 0.87], [1, 1, 0.5, 0.9, true, 0.8], [1, 0, 0.35, 0.8, false, 0.7]];

/** a hand: where it is in the room you stand in, where that is in the cave, what its buttons say */
class Hand {
  constructor(side) {
    this.side = side;
    this.live = false;
    this.lp = new THREE.Vector3(side === 'left' ? -0.2 : 0.2, 1.15, -0.3);
    this.lq = new THREE.Quaternion();
    this.p = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.at = null; // the place on the rock it holds
    this.has = null; // the battery in it: { kind, from, t }
    this.near = -1; // ... and the one it could have
    this.rope = false;
    this.was = [];
    this.b = [];
    this.x = this.y = 0;
    this.v = new THREE.Vector3();
  }

  hit(i) {
    return this.b[i] > 0.55 && !(this.was[i] > 0.55);
  }

  down(i) {
    return this.b[i] > 0.4;
  }

  pulse(k, ms) {
    try {
      this.src?.gamepad?.hapticActuators?.[0]?.pulse?.(clamp(k, 0, 1), ms)?.catch?.(() => {});
    } catch {
      // a controller without a motor
    }
  }
}

export class Headset {
  /** o: { get, set } the store; the game is told through its own methods */
  constructor(game, kit, store) {
    this.g = game;
    this.kit = kit;
    this.s = game.stage;
    this.store = store;
    const r = (this.r = this.s.renderer);
    this.xr = r.xr;
    this.xr.enabled = true;
    this.xr.setReferenceSpaceType('local-floor');
    this.rig = new THREE.Group();
    this.rig.name = 'rig';
    this.eyes = new THREE.PerspectiveCamera(90, 1, 0.05, 140); // (its place and its two pictures come from the headset)
    this.rig.add(this.eyes);
    this.s.scene.add(this.rig);
    this.left = new Hand('left');
    this.right = new Hand('right');
    this.hands = [this.left, this.right];
    for (let i = 0; i < 2; i++) {
      const c = this.xr.getController(i);
      const g = this.xr.getControllerGrip(i);
      this.rig.add(c, g);
      c.addEventListener('connected', (e) => {
        const h = e.data?.handedness === 'left' ? this.left : this.right;
        Object.assign(h, { live: true, src: e.data, ray: c, grip: g });
        c.userData.h = h;
      });
      c.addEventListener('disconnected', () => {
        const h = c.userData.h;
        if (!h) return;
        h.live = false;
        h.at = null;
        h.rope = false;
        if (this.on && game.state === 'play') game.pause();
      });
    }
    this.head = new THREE.Vector3(0, STAND, 0);
    this.hq = new THREE.Quaternion();
    this.yaw = 0;
    this.feet = 0;
    this.seat = 0;
    this.low = false;
    this.run = false;
    this.fling = [];
    this.black = { now: 0, to: 0 };
    this.white = { now: 0, to: 0 };
    this.narrow = 0;
    this.beat = 0;
    this.set = { turn: store.get('vr.turn', 45), narrow: store.get('vr.narrow', 0.6), hook: store.get('vr.hook', 'left'), bright: store.get('vr.bright', 1), look: store.get('vr.look', 0) };
    this.s.post.bright = this.set.bright;
    this.panel = new Panel(this.s.scene, this.kit);
    this.note = new Note(this.s.scene);
    this.eye = new Eye(this.s.scene);
    this.lies = -1; // a battery within reach
    this.wrist = new Wrist();
    this.mark = this.aimMark();
    this.s.scene.add(this.mark);
  }

  get on() {
    return this.xr.isPresenting;
  }

  /** the hand that throws the hook, and the one with the light */
  get thrower() {
    return this.set.hook === 'left' ? this.left : this.right;
  }

  get torch() {
    return this.set.hook === 'left' ? this.right : this.left;
  }

  /** to be called straight from a click: browsers want it so. given: a session that is already there, with a loading sign in it (first.js) */
  async enter(given) {
    if (this.on || this.asking) return;
    this.asking = true;
    const first = this.set.look === 2 ? EASE.length - 1 : this.set.look === 1 ? 0 : (this.step ?? this.store.get('vr.pace', /Quest 2/.test(navigator.userAgent) ? 2 : 0));
    this.made = EASE[first][5]; // (how large the picture is made can only be said beforehand)
    this.xr.setFramebufferScaleFactor?.((this.s.tier.full ? 1.15 : 1) * this.made);
    try {
      const s = given?.take() || (await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] }));
      try {
        await this.xr.setSession(s);
      } catch {
        this.xr.setReferenceSpaceType('local'); // (no floor known: your height is measured from where your head is)
        await this.xr.setSession(s);
      }
      this.session = s;
      this.ease(first);
      s.addEventListener('visibilitychange', () => s.visibilityState !== 'visible' && this.g.pause());
      s.addEventListener('end', () => this.left_());
      if (s.supportedFrameRates?.includes?.(72)) s.updateTargetFrameRate(this.s.tier.full ? Math.max(...s.supportedFrameRates.filter((f) => f <= 90)) : 72).catch(() => {});
      this.fresh = true;
      this.s.eyes = this.eyes;
      this.s.rooms.soft = true; // (from now on nothing may take longer than a picture)
      this.g.entered();
    } finally {
      this.asking = false;
    }
  }

  left_() {
    this.session = null;
    this.s.eyes = null;
    this.s.rooms.soft = false;
    this.panel.close();
    this.note.o.visible = this.mark.visible = this.eye.o.visible = this.eye.h.m.visible = false;
    this.drop();
    this.black.now = this.black.to = this.white.now = this.white.to = 0;
    for (const h of this.hands) h.at = null;
    this.g.came_out();
  }

  exit() {
    return this.session?.end();
  }

  // ---- every frame: first what the body does, then (place) where that puts the eyes

  /** the headset's and the hands' places in the room; your own steps move the body, if the rock lets them */
  track(frame, dt) {
    const pose = frame?.getViewerPose(this.xr.getReferenceSpace());
    const p = this.g.player;
    if (pose) {
      const t = pose.transform.matrix;
      M.fromArray(t);
      const x = this.head.x;
      const z = this.head.z;
      this.head.setFromMatrixPosition(M);
      this.hq.setFromRotationMatrix(M);
      this.views = pose.views;
      // (and later a part of it can be used only, if the headset knows how)
      if (this.sharp < 1 || this.less) for (const v of pose.views) v.requestViewportScale?.((this.less = this.sharp));
      if (this.fresh) this.start();
      else {
        V.set(this.head.x - x, 0, this.head.z - z);
        if (V.length() < 0.6) {
          V.applyAxisAngle(UP, this.yaw);
          p.x += V.x;
          p.z += V.z;
          if (V.lengthSq() > 1e-9) {
            const keep = [p.vx, p.vy, p.vz, p.ground];
            p.collide(0);
            [p.vx, p.vy, p.vz, p.ground] = keep;
          }
        }
      }
    }
    for (const h of this.hands) {
      if (!h.live) continue;
      const g = h.grip.visible ? h.grip : h.ray;
      if (g.visible) {
        W.copy(h.lp);
        h.lp.setFromMatrixPosition(g.matrix);
        h.lq.setFromRotationMatrix(h.ray.visible ? h.ray.matrix : g.matrix);
        h.v.lerp(W.subVectors(h.lp, W).divideScalar(Math.max(dt, 0.004)), 0.5);
      }
      const pad = h.src?.gamepad;
      h.was = h.b;
      h.b = pad ? [...pad.buttons].map((b) => (b.value > 0 ? b.value : b.pressed ? 1 : 0)) : [];
      const a = pad?.axes || [];
      h.x = a.length > 2 ? a[2] : a[0] || 0;
      h.y = a.length > 2 ? a[3] : a[1] || 0;
    }
    this.world();
  }

  /** the first look: how tall you are (or that you sit), and that you face the way down */
  start() {
    this.fresh = false;
    this.measure();
    this.face(this.g.player.yaw);
  }

  measure() {
    const y = this.head.y;
    this.seat = y > 1.3 && y < 2.1 ? 0 : STAND - y; // (sitting, or no floor known: as if you stood)
  }

  /** look along this way, wherever your chair points */
  face(yaw) {
    E.setFromQuaternion(this.hq);
    this.yaw = yaw - E.y;
    this.feet = this.g.player.y;
    for (const h of this.hands) h.at = null;
    this.low = false;
    this.place(0);
  }

  world() {
    for (const h of this.hands) {
      h.p.copy(h.lp).applyMatrix4(this.rig.matrixWorld);
      h.q.setFromRotationMatrix(this.rig.matrixWorld).multiply(h.lq);
    }
  }

  /** where the eyes are, now that the body has moved */
  place(dt) {
    const p = this.g.player;
    const d = p.y - this.feet;
    this.feet = dt > 0 && p.ground && Math.abs(d) < 0.55 ? this.feet + d * (1 - Math.exp(-dt * 13)) : p.y; // (steps are climbed softly)
    const own = this.head.y + this.seat;
    const h = Math.max(0.25, Math.min(own, p.h - P.eye));
    this.tall = own;
    this.rig.quaternion.setFromAxisAngle(UP, this.yaw);
    V.copy(this.head).applyQuaternion(this.rig.quaternion);
    p.eyeY = this.feet + h;
    this.rig.position.set(p.x - V.x, p.eyeY - this.head.y, p.z - V.z);
    this.rig.updateMatrixWorld(true);
    const c = this.s.camera;
    c.position.set(p.x, p.eyeY, p.z);
    c.quaternion.copy(this.rig.quaternion).multiply(this.hq);
    c.updateMatrixWorld();
    E.setFromQuaternion(c.quaternion);
    p.yaw = E.y;
    p.pitch = clamp(E.x, -1.52, 1.52);
    this.world();
    // what each eye sees, for the rooms
    if (this.views) {
      const f = this.views.map((v) => [v.projectionMatrix instanceof THREE.Matrix4 ? v.projectionMatrix : new THREE.Matrix4().fromArray(v.projectionMatrix), new THREE.Matrix4().fromArray(v.transform.matrix).premultiply(this.rig.matrixWorld)]);
      this.kit.frusta(f, this.s.rooms.frusta);
      this.s.post.pixels.value = 2 / (this.views[0].projectionMatrix[5] * (this.xr.getBaseLayer?.()?.framebufferHeight || this.xr.getBaseLayer?.()?.textureHeight || 1700) / (this.less || 1));
    }
  }

  /** the wishes of this frame, as input.js has them, and what only hands can wish */
  wishes(dt) {
    const g = this.g;
    const p = g.player;
    const L = this.left;
    const R = this.right;
    const T = this.thrower;
    const B = this.torch;
    const dead = (v) => (Math.abs(v) < 0.17 ? 0 : (v - Math.sign(v) * 0.17) / 0.83);
    const o = { look: [0, 0], fx: -dead(L.y), fz: dead(L.x), tall: clamp(this.tall + P.eye, P.low, 1.95) };
    if (L.hit(3)) this.run = !this.run;
    if (Math.hypot(L.x, L.y) < 0.3) this.run = false;
    o.run = this.run;
    this.turn(dt, p);
    o.up = Math.max(R.down(4) ? 0.85 : 0, p.rope ? dead(-R.y) : 0);
    o.down = Math.max(R.down(5) ? 0.85 : 0, p.rope ? dead(R.y) : 0);
    o.jump = R.hit(4);
    if (R.hit(5) && !(p.rope && !p.ground)) this.low = !this.low;
    if (p.rope && !p.ground) this.low = false;
    if (this.low) o.tall = P.low;
    o.crouch = false;
    o.pause = L.hit(5) || R.hit(6) || L.hit(6);
    o.flare = L.hit(4);
    o.lamp = B.hit(0);
    // (held: the battery)
    this.long = B.down(0) ? (this.long || 0) + dt : 0;
    o.cell = this.long > 0.55 && this.long - dt <= 0.55;
    o.hook = T.hit(0);
    o.pull = T.live && T.b[0] > 0.3;
    // the launcher points for itself
    V.set(0, 0, -1).applyQuaternion(T.q);
    W.set(0, 0.074, -0.17).applyQuaternion(T.q).add(T.p);
    p.hand = T.live ? this.free(W, { dx: V.x, dy: V.y, dz: V.z }) : null;
    this.things(dt, p, o);
    this.climb(dt, p, o);
    return o;
  }

  /** what lies there, and what you have in your hands */
  things(dt, p, o) {
    const g = this.g;
    const S = g.sound;
    this.lies = g.spares.hot = -1;
    for (const h of this.hands) {
      const was = h.near;
      h.near = -1;
      if (h.has) {
        h.has.t += dt;
        if (h.live && h.down(1) && p.health > 0) continue;
        // let go: into the torch, into the suit, or into your pocket
        const { kind } = h.has;
        h.has = null;
        const there = kind === 'suit' ? this.chest(h.p) : h !== this.torch && h.p.distanceTo(this.torch.p) < 0.2;
        g.got(kind);
        if (there) g.cellOf(kind).swap();
        h.pulse(0.35, 30);
        continue;
      }
      if (!h.live || p.health <= 0 || h.at || h.rope) continue;
      const i = g.spares.by(h.p, V.set(0, 0, -1).applyQuaternion(h.q));
      if (i >= 0) {
        h.near = this.lies = g.spares.hot = i;
        if (was !== i) h.pulse(0.18, 18);
        if (!h.hit(1)) continue;
        const kind = g.spares.what[i];
        if (!g.cellOf(kind).room) {
          h.pulse(0.1, 15);
          continue;
        }
        const [x, y, z] = g.spares.where(i);
        h.has = { kind: g.spares.take(i), from: new THREE.Vector3(x, y + 0.02, z), t: 0 };
        h.near = this.lies = -1;
        h.pulse(0.65, 55);
        S.play('battery', { at: h.p, gain: -2, rate: kind === 'suit' ? 0.8 : 1 });
        S.play('pebbles', { at: h.has.from, gain: -17 });
      } else if (h.hit(1) && g.suit.could && this.chest(h.p)) {
        o.suit = h.busy = true;
        h.pulse(0.6, 60);
      }
    }
  }

  /** a hand on your chest? */
  chest(at) {
    const c = this.s.camera;
    E.setFromQuaternion(c.quaternion);
    V.set(0, -0.36, -0.1).applyAxisAngle(UP, E.y).add(c.position);
    return V.distanceTo(at) < 0.23;
  }

  /** nothing in your hands any more */
  drop() {
    for (const h of this.hands) h.has = null;
    this.lies = -1;
  }

  /** a point held out in front may be inside the rock: then the last place before it */
  free(at, o = {}) {
    const c = this.s.camera.position;
    V.subVectors(at, c);
    const l = V.length() || 1;
    V.divideScalar(l);
    const d = this.g.cave.ray(c.x, c.y, c.z, V.x, V.y, V.z, l, 0.03);
    const k = Math.min(l, d);
    return Object.assign(o, { x: c.x + V.x * k, y: c.y + V.y * k, z: c.z + V.z * k });
  }

  turn(dt, p) {
    const x = this.right.x;
    const snap = this.set.turn;
    if (Math.abs(x) < 0.3 || (p.rope && Math.abs(this.right.y) > Math.abs(x))) {
      if (Math.abs(x) < 0.3) this.turned = false;
      this.turning = 0;
      return;
    }
    if (snap > 0) {
      if (Math.abs(x) > 0.65 && !this.turned) {
        this.turned = true;
        this.yaw -= (Math.sign(x) * snap * Math.PI) / 180;
      }
    } else this.yaw -= x * dt * 2.1;
    this.turning = snap > 0 ? 0 : Math.abs(x);
  }

  climb(dt, p, o) {
    const S = this.g.sound;
    for (const h of this.hands) {
      if (!h.down(1)) h.busy = false;
      const g = h.down(1) && !h.has && !h.busy;
      if (g && h.hit(1) && h.live && p.health > 0) {
        const d = this.g.cave.dist(h.p.x, h.p.y, h.p.z);
        if (h === this.torch && p.rope && this.onRope(h.p, p)) {
          h.rope = true;
          h.pulse(0.5, 40);
          S.play('strap', { at: h.p, gain: -12, rate: 1.5 });
        } else if (d < 0.17 && p.wind > 0.5) {
          h.at = h.p.clone();
          this.lead = h;
          h.pulse(0.45, 35);
          S.play(Math.random() < 0.5 ? 'pebbles' : 'cloth', { gain: -14, at: h.p });
        } else h.pulse(0.1, 15);
      }
      if (!g || !h.live || p.health <= 0) {
        h.rope = false;
        h.at = null;
      }
      if (h.at && p.wind <= 0.06) {
        h.at = null;
        h.pulse(0.8, 160);
      }
      if (h.rope && (!p.rope || !this.onRope(h.p, p, 0.34))) h.rope = false;
    }
    if (!this.lead?.at) this.lead = this.hands.find((h) => h.at) || null;
    if (this.lead && dt > 0) {
      // the hand stays where it is, so the rest of you goes the other way
      V.subVectors(this.lead.at, this.lead.p).divideScalar(dt).clampLength(0, 6);
      o.hang = { x: V.x, y: V.y, z: V.z };
      this.fling.push(V.clone());
      if (this.fling.length > 6) this.fling.shift();
    } else if (this.fling.length) {
      // let go in the swing: what you had, you keep
      V.set(0, 0, 0);
      for (const f of this.fling) V.add(f);
      V.divideScalar(this.fling.length).clampLength(0, 4.2);
      p.vx = V.x;
      p.vy = V.y;
      p.vz = V.z;
      this.fling.length = 0;
    }
    // hand over hand up your own rope
    const h = this.torch;
    if (h.rope && p.rope) {
      const a = p.rope.pts.at(-1);
      W.copy(h.p).sub(V.set(p.x, p.y, p.z));
      if (h.last) {
        V.set(a.x - p.x, a.y - p.y - P.hand, a.z - p.z).normalize();
        const pull = -(W.x - h.last.x) * V.x - (W.y - h.last.y) * V.y - (W.z - h.last.z) * V.z;
        if (pull > 0) {
          const fix = p.fixed();
          const all = fix + Math.hypot(a.x - p.x, a.y - p.y - P.hand, a.z - p.z);
          p.rope.len = Math.max(fix + 0.9, Math.min(p.rope.len, all + 0.05) - Math.min(pull, 0.2) * 1.25);
          this.pulled = (this.pulled || 0) + pull;
          if (this.pulled > 0.16) {
            this.pulled = 0;
            h.pulse(0.25, 20);
          }
        }
      }
      h.last = (h.last || new THREE.Vector3()).copy(W);
    } else h.last = null;
  }

  /** is this hand at the rope, between the launcher and the first bend? */
  onRope(at, p, r = 0.2) {
    const m = this.g.hands.muzzle;
    const a = p.rope.pts.at(-1);
    V.set(a.x - m.x, a.y - m.y, a.z - m.z);
    const l = V.length();
    V.divideScalar(l || 1);
    W.copy(at).sub(m);
    const t = clamp(W.dot(V), 0.02, l);
    return W.addScaledVector(V, -t).length() < r;
  }

  /** the launcher's mark: a ring on the rock where the hook would bite */
  aimMark() {
    const q = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uK: { value: 0 }, uNeed: { value: 0 }, uIn: { value: 1 }, uOn: { value: 1 } },
      vertexShader: 'varying vec2 p; void main(){ p = (uv * 2. - 1.) * 2.1; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      // a ring: thin and weak where the hook would not get to. Round it, while you pull, how hard; and a mark: so hard it has to be
      fragmentShader: `varying vec2 p; uniform float uK, uNeed, uIn, uOn;
      void main(){ float r = length(p), e = fwidth(r), a = fract(atan(p.x, p.y) / 6.28319 + 1.), w = mix(.07, .14, uIn), ring = smoothstep(w + e, w, abs(r - .86)) * mix(.45, .85, uIn) * uOn;
        float on = step(.001, uK), pull = smoothstep(.09 + e, .09, abs(r - 1.55)) * on, full = pull * step(a, uK), d = abs(a - uNeed); d = min(d, 1. - d) * r * 6.28; float tick = smoothstep(.09 + e, .09, d) * step(1.25, r) * step(r, 1.95) * on * step(.01, uNeed);
        float k = max(max(ring, pull * .25), max(full, tick)), dark = max(smoothstep(.34, .05, abs(r - .86)) * mix(.3, .6, uIn) * uOn, smoothstep(.36, .05, abs(r - 1.55)) * on * .6) * (1. - k), a2 = k + dark; // (a shadow under it: it has to be seen on light rock too)
        if (a2 < .01) discard; gl_FragColor = vec4(mix(vec3(.90, .84, .73), vec3(.85, .36, .05), tick) * k / a2, a2);
        #include <colorspace_fragment>
      }`,
    });
    q.userData.eye = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), q);
    m.renderOrder = 20;
    m.visible = false;
    return m;
  }

  // ---- what you feel, see over your eyes, and read

  feel(e) {
    const T = this.thrower;
    const both = (k, ms) => (this.left.pulse(k, ms), this.right.pulse(k, ms));
    if (e.t === 'throw') T.pulse(0.45 + 0.55 * e.k, 45 + 75 * e.k);
    else if (e.t === 'draw') T.pulse(0.15, 15);
    else if (e.t === 'full') T.pulse(0.6, 45);
    else if (e.t === 'suit') both(0.3 + 0.6 * e.k, 60 + 160 * e.k);
    else if (e.t === 'bite') T.pulse(0.9, 70);
    else if (e.t === 'letgo') T.pulse(0.25, 20);
    else if (e.t === 'catch') T.pulse(Math.min(1, 0.3 + e.v / 14), 90);
    else if (e.t === 'scrape') T.pulse(0.2, 25);
    else if (e.t === 'slip') both(0.7, 130);
    else if (e.t === 'land') both(Math.min(0.9, e.v / 12), 60);
    else if (e.t === 'hurt') both(1, 200);
    else if (e.t === 'shake') both(Math.min(1, 0.08 + e.k * e.k), 50);
  }

  veil(on, white, quick) {
    this.fast = on && quick;
    (white ? this.white : this.black).to = on ? 1 : 0;
    if (!on) this.black.to = this.white.to = 0;
  }

  frame(dt) {
    const g = this.g;
    const p = g.player;
    const v = this.s.post.v;
    for (const k of [this.black, this.white]) k.now += clamp(k.to - k.now, -dt * 1.4, dt * (this.fast ? 8 : 3.2));
    v.uBlack.value = this.black.now;
    v.uWhite.value = this.white.now;
    const w = this.g.cave.water.find((q) => p.eyeY < q.y && p.eyeY > q.y - 6 && Math.hypot(p.x - q.c[0], p.z - q.c[1]) < q.r && this.s.here === q.room);
    v.uWet.value = w ? 1 : 0;
    // the narrow view: while something else than your own arms and steps carries you
    const sp = this.lead ? 0 : Math.hypot(p.vx, p.vy, p.vz);
    const want = g.state === 'play' ? this.set.narrow * clamp((sp - 1.2) / 6, this.turning * 0.6 || 0, 1) : 0;
    this.narrow += (want - this.narrow) * (1 - Math.exp(-dt * (want > this.narrow ? 9 : 4)));
    v.uNarrow.value = this.narrow;
    const play = g.state === 'play';
    // the ring on the rock
    const free = play && !p.rope && !p.hook && this.thrower.live && !this.thrower.at;
    const k = p.power ?? 0;
    let a = free ? g.aimed : null;
    const u = this.mark.material.uniforms;
    u.uOn.value = a ? 1 : 0;
    if (!a && free && k > 0 && p.hand) a = { x: p.hand.x + p.hand.dx * 7, y: p.hand.y + p.hand.dy * 7, z: p.hand.z + p.hand.dz * 7, need: 0 }; // (nothing there to bite: you still see how hard you pull)
    this.mark.visible = !!a;
    if (k > 0 && (this.pullT = (this.pullT || 0) - dt) <= 0) {
      this.pullT = 0.05;
      this.thrower.pulse(0.05 + 0.3 * k * k, 30);
    }
    if (a) {
      u.uK.value = k;
      u.uNeed.value = a.need;
      u.uIn.value = a.need <= k + 1e-3 ? 1 : 0;
      this.mark.position.set(a.x, a.y, a.z);
      const c = this.s.camera.position;
      const d = this.mark.position.distanceTo(c);
      this.mark.scale.setScalar((0.0092 + 0.006 * (this.wide = (this.wide || 0) + ((k > 0 ? 1 : 0) - (this.wide || 0)) * (1 - Math.exp(-dt * 14)))) * d + 0.006);
      this.mark.position.addScaledVector(V.subVectors(c, this.mark.position).normalize(), 0.03);
      this.mark.quaternion.copy(this.s.camera.quaternion);
    }
    // its heart, when it is near
    const m = g.mason;
    if (play && m.inPlay && m.distance < 16) {
      this.beat -= dt;
      if (this.beat < 0) {
        const k = 1 - m.distance / 16;
        this.beat = 1.05 - 0.55 * k;
        this.left.pulse(0.1 + 0.4 * k, 60);
        this.right.pulse(0.1 + 0.4 * k, 60);
      }
    }
    this.wrist.show(p, g.cave.spawn[1] - p.y, g.flares, dt, g.cell);
    this.note.frame(dt, this.s.camera);
    this.eye.frame(dt, this.s.camera);
    this.panel.frame(dt, this.hands, this.set.hook === 'left' ? this.right : this.left);
  }

  /** keep up with the headset: less far, less fine, before a frame is late */
  pace(ms) {
    if (!this.on) return;
    const rate = this.session.frameRate || 72;
    this.late = (this.late || 0) * 0.985 + (ms > 1400 / rate ? 1 : 0) * 0.015;
    this.pt = (this.pt || 0) + ms;
    this.frames = (this.frames || 0) + 1;
    this.spent = (this.spent || 0) + ms;
    if (this.spent > 2500) {
      this.fps = Math.round((1000 * this.frames) / this.spent);
      this.frames = this.spent = 0;
    }
    if (this.pt < 2500 || this.set.look) return;
    const k = this.step || 0;
    if (this.late > 0.22 && k < EASE.length - 1) {
      this.ease(Math.min(EASE.length - 1, k + (this.late > 0.5 ? 2 : 1))); // (far too slow: two at once)
      this.store.set('vr.pace', this.step); // (the next time it starts there)
    } else if (this.late < 0.015 && k > 0 && this.pt > 25000 && !this.tired) {
      this.tired = true; // (once: no see-saw)
      this.ease(k - 1);
      this.store.set('vr.pace', this.step);
    }
  }

  /** k steps of picture given up for speed */
  ease(k) {
    this.step = k;
    this.pt = 0;
    this.late = 0.05;
    const [fov, rich, near, far, dust, sharp] = EASE[k];
    this.sharp = Math.min(1, sharp / (this.made || 1));
    const t = this.s.tier;
    this.xr.setFoveation?.(t.full ? fov * 0.5 : fov);
    this.s.rooms.rich = rich;
    this.s.rooms.near = t.near * near;
    this.s.tier = { ...t, far0: t.far0 || t.far, far: (t.far0 || t.far) * far };
    this.s.dust.o.visible = dust;
  }

  settings() {
    const { set, store } = this;
    const row = (name, key, values, after) => ({ name, values, get: () => set[key], set: (v) => (store.set(`vr.${key}`, (set[key] = v)), after?.(v)) });
    return [
      row('Turning', 'turn', [[45, 'Steps'], [30, 'Small steps'], [0, 'Smooth']]),
      row('Narrow view', 'narrow', [[0, 'Off'], [0.6, 'A little'], [1, 'Much']]),
      row('Launcher', 'hook', [['left', 'Left hand'], ['right', 'Right hand']], () => this.g.hands.arrange?.(set.hook)),
      row(this.fps ? `Picture (${this.fps} a second)` : 'Picture', 'look', [[0, 'By itself'], [1, 'Best'], [2, 'Fastest']], (v) => this.ease(v === 2 ? EASE.length - 1 : 0)),
      row('Brightness', 'bright', [[0.75, 'Dark'], [1, 'As meant'], [1.5, 'Bright'], [2.2, 'Brighter']], (v) => (this.s.post.bright = v)),
      { name: 'Your height', values: [[1, 'Measure again']], get: () => 0, set: () => this.measure() },
    ];
  }
}


