/** PITCH - stage.js: everything you see, put together: the rooms near you, the lamp, the air, the lens. */
import * as THREE from 'three';
import { Cave, unpack } from './cave.js';
import { Rooms, frusta } from './lots.js';
import { loadKit } from './kit.js';
import { loadStone, looks, shared } from './rock.js';
import { Lamp, Embers, Flares } from './lamp.js';
import { Post } from './post.js';
import { sky, Dust, Drips, glowWorms, Things } from './dressing.js';
import { Fall } from './fall.js';
import { CAMPS, NOTE } from './places.js';
import { sheet } from './note.js';

const NIGHT = [0.0058, 0.0068, 0.0082]; // what an eye makes of nothing
const AT = new THREE.Vector3();
export const OLD = '../abyssal-tether-3d/';

export const TIERS = {
  low: { name: 'low', px: 0.75e6, msaa: 0, shadow: 768, ao: 0, air: 0, water: 14, dust: 160, far: 34, near: 5 },
  medium: { name: 'medium', px: 1.3e6, msaa: 2, shadow: 1024, ao: 8, air: 12, water: 22, dust: 320, far: 48, near: 9, mirror: 0.5, grain: true, fine: true },
  high: { name: 'high', px: 2.4e6, msaa: 4, shadow: 2048, ao: 12, air: 20, water: 34, dust: 520, far: 70, near: 14, mirror: 0.6, grain: true, fine: true, glass: true, full: true },
  // for a headset (src/vr/): one pass, two eyes
  vr: { name: 'vr', vr: true, shadow: 1024, mist: 5, dust: 130, far: 34, near: 5.2, most: 340e3, dark: [13, 16, 1] },
  vrpc: { name: 'vrpc', vr: true, shadow: 2048, mist: 10, dust: 260, far: 60, near: 14, most: 2e6, fine: true, full: true },
};

export class Stage {
  /** kit: what a headset draws with instead (src/vr/kit.js) */
  constructor(canvas, tierName, kit) {
    this.tier = TIERS[tierName];
    this.kit = kit;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !!kit, powerPreference: 'high-performance', stencil: false }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = kit ? THREE.CustomToneMapping : THREE.NoToneMapping;
    r.outputColorSpace = kit ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    r.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0, 0, 0);
    this.camera = new THREE.PerspectiveCamera(74, 1, 0.05, 140);
    this.camera.rotation.order = 'YXZ';
    this.lamp = new Lamp(this.scene, this.tier);
    this.embers = new Embers(this.scene, 3);
    this.flares = new Flares(this.scene, this.embers);
    this.post = kit ? new kit.Direct(r, this.tier, this.scene, this.lamp.light) : new Post(r, this.tier, shared);
    this.dust = new Dust(this.scene, this.tier.dust);
    if (!kit) {
      this.post.unseen.push(this.dust.o);
      // (is any of the pool to be seen from here? asked now and then)
      this.post.sight = (w, p) => {
        if ((this.looked = (this.looked || 0) + 1) % 9 !== 1 && this.seen !== undefined) return this.seen;
        const at = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6], [0.9, 0.3], [-0.9, -0.3], [0.3, -0.9], [-0.3, 0.9]];
        return (this.seen = at.some(([x, z]) => !this.cave.blocked(p.x, p.y, p.z, w.c[0] + x * w.r, w.y + 0.25, w.c[1] + z * w.r)));
      };
    }
    this.scene.add((this.sky = sky()));
    this.things = new Things('assets/prop/', this.tier.full ? null : 'data/rooms/things.bin.gz');
    this.exposure = 1;
    this.amb = [0, 0, 0];
    this.time = 0;
    this.drips = new Map();
  }

  async load(step) {
    this.cave = await Cave.load('data/');
    this.fall = new Fall(await unpack('data/fall.bin.gz'), this.cave, !!this.kit, this.kit ? !this.tier.full : this.tier.name === 'low', this.dust.u);
    this.fall.fill();
    this.scene.add(this.fall.o);
    step?.(0.15);
    this.stone = await loadStone(this.renderer, 'assets/tex/', `${OLD}vendor/three/`, (k) => step?.(0.15 + k * 0.25));
    if (this.kit) return this.kit.load(this, step);
    const look = looks(this.stone, this.cave, this.tier);
    this.rooms = new Rooms(this.scene, this.cave, 'data/', look, (room, head, file, group) => this.dress(room, head, file, group));
    this.rooms.kit = await loadKit(this.renderer, `${OLD}vendor/three/`);
    step?.(0.6);
    if (this.tier.fine) setTimeout(() => this.rooms.kit.finer().catch((e) => console.warn('[pitch] fine stone', e.message)), 1200); // (the small ones are good to start with)
    this.rooms.near = this.tier.near;
    this.rooms.stay();
    this.see = []; // (what the camera sees, for lots.js)
    setTimeout(() => this.ready().catch((e) => console.warn('[pitch] things', e.message)), 2500);
  }

  /** what lies further down, made ready while you look about at the top: a picture at a time, then the programs. Nothing stalls when you come to the camp */
  async ready() {
    await this.things.ready(this.renderer, () => new Promise((r) => setTimeout(r, 80)));
    const stay = new THREE.Group();
    stay.visible = false;
    this.scene.add(stay);
    await this.things.oneOfEach(this.cave.spawn, stay);
    await this.renderer.compileAsync(stay, this.camera, this.scene);
    this.warm = true;
  }

  dress(room, head, file, group) {
    if (head.worms) group.add(glowWorms(file.at('w', Float32Array)));
    if (head.drips.length) {
      const d = new Drips(head.drips, this.cave);
      group.add(d.o);
      this.drips.set(room.index, d);
    }
    const camp = CAMPS[room.id] ? Things.camp(CAMPS[room.id], this.cave) : [];
    if (head.things.length + camp.length) this.things.place([...head.things, ...camp], group, this.embers);
    if (NOTE.room === room.id) group.add(sheet(camp[NOTE.on], this.renderer));
    for (const o of group.children) if (!o.geometry?.boundingSphere) o.userData.keep = true;
    return { dispose: () => (this.drips.delete(room.index), group.userData.off?.()) };
  }

  resize(w, h, scale = 1) {
    const k = Math.min(window.devicePixelRatio || 1, Math.sqrt((this.tier.px || 1.3e6) / (w * h))) * scale;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(w * k), Math.round(h * k), false);
    this.post.size(Math.round(w * k), Math.round(h * k));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dust.u.uPx.value = this.camera.projectionMatrix.elements[5] * 0.5 * h * k;
  }

  /** what a place in the cave is like: how bright it is by itself, how much hangs in the air */
  mood(dt) {
    const p = this.camera.position;
    const i = (this.here = this.cave.roomAt(p.x, p.y, p.z));
    const id = this.cave.rooms[i].id;
    const M = { mouth: [0.05, 0.055, 0.06], choke: [0.0016, 0.0018, 0.002], glow: [0.0006, 0.005, 0.008], sump: [0.0004, 0.0008, 0.0012], river: [0.0022, 0.0032, 0.0042], hall: [0.0007, 0.0011, 0.0015] }[id] || [0.0003, 0.0003, 0.0003];
    const fog = { mouth: 0.6, choke: 0.3, dripstone: 0.2, pitch: 0.45, glow: 0.25, crawl: 0.3, crystal: 0.1, camp: 0.28, throat: 0.4, sump: 0.3, river: 0.5, hall: 0.34 }[id];
    const ex = { mouth: 0.95, choke: 1, crystal: 1.05, camp: 0.84, dripstone: 1.1, sump: 1.75, throat: 1.45, river: 1.7, hall: 1.7 }[id] || 1.25;
    const k = 1 - Math.exp(-dt * 1.4);
    // without a light the eye gets used to the dark, slowly, and sees a little: shapes, no more. It forgets that at once
    const dark = this.lamp.now < 0.06 && i > 0 ? 1 : 0;
    this.night = (this.night ?? 0) + (dark - (this.night ?? 0)) * (1 - Math.exp(-dt * (dark ? 0.55 : 7)));
    for (let a = 0; a < 3; a++) this.amb[a] += (M[a] + NIGHT[a] * this.night - this.amb[a]) * (this.night > 0.02 ? 1 - Math.exp(-dt * 6) : k);
    // the eye closes a little before what is near and bright
    const near = this.lamp.now > 0.1 ? Math.min(1.25, Math.max(0.1, ((this.lamp.reach ?? 6) / 6.5) ** 1.3)) : 1;
    this.exposure += (ex * near * (1 + 0.7 * this.night) - this.exposure) * (1 - Math.exp(-dt * (this.cam ? 1.9 : 3.2))); // (a camera takes its time)
    this.fog = (this.fog ?? fog) + (fog - (this.fog ?? fog)) * k;
    const P = this.post;
    P.u.uAmb.value.setRGB(...this.amb);
    this.dust.u.uAmb.value.setRGB(...this.amb);
    P.lens.uniforms.uExp.value = this.exposure;
    if (P.air) {
      const A = P.air.uniforms;
      A.uMist.value = this.fog;
      A.uSunOn.value = i <= 1 ? 9 : 0;
      A.uSun.value.set(0.34, 0.9, 0.28).normalize();
      const F = this.fall.u.uFoot.value;
      A.uFall.value.set(F.x, F.y + 5, F.z, i === 3 ? 2 : 0);
    }
    const w = this.cave.water.find((q) => q.room === i) || this.cave.water.find((q) => Math.abs(q.room - i) <= 1);
    // (lower than the water is not yet in the water: the crawl runs on below the lake)
    const dry = w && p.y < w.y && (i !== w.room || Math.hypot(p.x - w.c[0], p.z - w.c[1]) > w.r);
    P.pool = w && p.y < w.y + 22 && !dry ? w : null;
  }

  frame(dt, mason) {
    this.time += dt;
    shared.uTime.value = this.time;
    const c = this.camera; // (in a headset: where the head is; the two eyes are the headset's business)
    c.updateMatrixWorld();
    this.renderer.info.reset();
    this.mood(dt);
    this.rooms.keep(this.here);
    if (!this.kit) this.rooms.frusta = this.post.pool && this.tier.mirror ? [] : frusta([[c.projectionMatrix, c.matrixWorld]], this.see); // (what a pool shows is seen from below it: then all there is)
    this.rooms.cull(c.position, this.cave.rooms[this.here]?.id === 'hall' ? Math.max(58, this.tier.far) : this.tier.far); // (the last hall is wide, and for a moment one sees all of it)
    const near = mason?.body.visible && mason.distance < 40;
    this.lamp.update(dt, this.aim || c, this.cave, 0, this.time, near ? mason.body.head : null);
    this.lamp.ambient(near ? AT.set(mason.x, mason.y, mason.z) : c.position, this.amb, near ? 0.22 : 1); // (the light on its face comes back from the rock behind it, weakly)
    this.embers.update(c.position, this.post.u.uGlowP.value, this.post.u.uGlowC.value);
    this.dust.u.uCam.value.copy(c.position);
    this.fall.update(dt, c.position, this.you, Math.abs(this.here - 3) <= 1);
    this.sky.visible = this.here <= 1;
    this.post.render(this.scene, this.eyes || c, this.lamp.light, this.here);
  }
}
