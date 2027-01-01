/** PITCH - vr/kit.js: what stage.js is given when a headset will look: other materials, other rooms, no pictures in between. */
import { shared } from '../rock.js';
import { HeadRooms } from './lots.js';
import { looks, prepare, toEye } from './look.js';
import { Direct, around, frusta } from './direct.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Things, Drips, glowWorms } from '../dressing.js';
import { unpack } from '../cave.js';

prepare();

export const kit = {
  Direct,
  frusta,
  toEye,

  async load(stage, step) {
    const { cave, scene, tier, renderer } = stage;
    const look = looks(stage.stone, cave, tier, renderer);
    stage.post.pixels = look.base.uPix;
    stage.rooms = new HeadRooms(scene, cave, 'data/', look, (room, head, file, group) => {
      const e = stage.dress(room, head, file, group);
      toEye(group);
      return e;
    });
    stage.rooms.near = tier.near;
    stage.rooms.most = tier.most;
    stage.rooms.show = tier.show;
    stage.rooms.stay();
    // everything heavy before the headset goes on: nothing may stall while someone wears it
    const few = tier.full ? null : await unpack('data/vr/things.bin.gz');
    await Promise.all(Object.values(Things.name).map((n) => {
      const got = stage.things.l.loadAsync(`${stage.things.base}${n}/${n}.gltf`).then((g) => (ready(renderer, g.scene), n === 'fern_02' ? g.scene : lighter(n, g, few))).catch((e) => (console.warn('[pitch]', n, e.message), null));
      stage.things.files.set(n, got);
      return got;
    }));
    step?.(0.68);
    // one of everything a room can have, never seen: what a room brings with it is known to the graphics card before (main.js, dress)
    const stay = new THREE.Group();
    stay.name = 'stay';
    scene.add(stay);
    stay.add(glowWorms(new Float32Array(5)), new Drips([cave.spawn], cave).o);
    await stage.things.place(Object.keys(Things.name).map((k) => [k, ...cave.spawn, 0, 1]), stay, { list: [] });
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
    if (tier.fine) setTimeout(() => stage.stone.finer().catch((e) => console.warn('[pitch] fine stone', e.message)), 1200);
  },
};

/** a thing with fewer triangles (tools/pitch/light.mjs) and one piece for every material it has */
function lighter(name, g, few) {
  g.scene.updateMatrixWorld(true);
  const by = new Map();
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    const q = o.geometry.clone();
    const at = g.parser.associations.get(o);
    const p = few?.head.parts[`${name}.${at.meshes}.${at.primitives ?? 0}`];
    if (p && p[2] === q.attributes.position.count) q.setIndex(new THREE.BufferAttribute(new Uint32Array(few.at('i', Uint32Array).slice(p[0], p[0] + p[1])), 1));
    else if (q.index) q.setIndex(new THREE.BufferAttribute(Uint32Array.from(q.index.array), 1));
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'tangent'].includes(k)) q.deleteAttribute(k);
    q.applyMatrix4(o.matrixWorld);
    by.set(o.material, [...(by.get(o.material) || []), q]);
  });
  const out = new THREE.Group();
  for (const [m, l] of by) {
    const q = l.length > 1 ? mergeGeometries(l) : l[0];
    if (q) out.add(new THREE.Mesh(q, m));
  }
  return out;
}

/** a thing's pictures, onto the graphics card */
function ready(renderer, g) {
  g.traverse((o) => {
    for (const m of [o.material].flat()) for (const k in m || {}) if (m[k]?.isTexture) renderer.initTexture(m[k]);
  });
}

