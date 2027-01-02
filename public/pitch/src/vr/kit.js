/** PITCH - vr/kit.js: what stage.js is given when a headset will look: other materials, other rooms, no pictures in between. */
import { shared } from '../rock.js';
import { Rooms, frusta } from '../lots.js';
import { looks, prepare, toEye } from './look.js';
import { Direct, around } from './direct.js';
import * as THREE from 'three';
import { Drips, glowWorms } from '../dressing.js';
import { loadKit } from '../kit.js';

prepare();

export const kit = {
  Direct,
  frusta,
  toEye,

  async load(stage, step) {
    const { cave, scene, tier, renderer } = stage;
    const look = looks(stage.stone, cave, tier);
    stage.post.pixels = look.base.uPix;
    stage.rooms = new Rooms(scene, cave, 'data/', look, (room, head, file, group) => {
      const e = stage.dress(room, head, file, group);
      toEye(group);
      return e;
    });
    stage.rooms.kit = await loadKit(renderer, '../abyssal-tether-3d/vendor/three/');
    step?.(0.6);
    if (tier.fine) setTimeout(() => stage.rooms.kit.finer().catch((e) => console.warn('[pitch] fine stone', e.message)), 1200); // (the small ones are good to start with)
    stage.rooms.near = tier.near;
    stage.rooms.most = tier.most;
    if (tier.dark) stage.rooms.dark = tier.dark;
    stage.rooms.show = tier.show;
    stage.rooms.stay();
    // everything heavy before the headset goes on: nothing may stall while someone wears it
    await stage.things.ready(renderer);
    step?.(0.68);
    // one of everything a room can have, never seen: what a room brings with it is known to the graphics card before (main.js, dress)
    const stay = new THREE.Group();
    stay.name = 'stay';
    scene.add(stay);
    stay.add(glowWorms(new Float32Array(5)), new Drips([cave.spawn], cave).o);
    await stage.things.oneOfEach(cave.spawn, stay);
    stay.visible = false;
    toEye(scene);
    for (const w of cave.water) {
      await stage.rooms.load(w.room);
      const hide = [stage.dust.o, stage.sky, stage.post.glow, stage.post.veil];
      const high = Math.min(14, cave.ray(w.c[0], w.y + 0.5, w.c[1], 0, 1, 0, 14, 0) + 0.5);
      shared.uTime.value = 1;
      stage.post.pour(cave, w, around(renderer, scene, stage.rooms, hide, w), high);
      stage.rooms.drop(w.room);
      step?.(0.68 + 0.3 * ((cave.water.indexOf(w) + 1) / cave.water.length));
    }
  },
};
