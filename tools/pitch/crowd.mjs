#!/usr/bin/env node
/**
 * PITCH - crowd.mjs: the others, in the hall at the end (public/pitch/data/crowd.bin.gz, src/end.js).   node tools/pitch/crowd.mjs     (after bake.py, needs meshoptimizer)
 * For each of a few places the real Mason crawls along the real rock in the real game for some seconds; as it stands then, its skin is taken down, with every claw where it found its hold,
 * and made lighter. So a whole pack costs one draw call and no thought. Its eyes are kept apart: they open one after the other, long before there is a light to see the rest by.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier as S } from 'meshoptimizer';
import { launch, newPage, until } from '../abyssal-tether-3d/release/lib/browser.mjs';
import { createStaticServer } from '../abyssal-tether-3d/release/lib/server.mjs';
import { pack } from './blobs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EACH = 9000; // triangles of one
await S.ready;
const srv = await createStaticServer({ root: path.join(HERE, '../../public'), prefix: '/', prodHeaders: false }).start();
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 200 } });
const page = await newPage(ctx, { viewport: { width: 320, height: 200 } });
await page.goto(`${srv.base}pitch/index.html?q=low&fixed`, { waitUntil: 'domcontentloaded' });
await until(() => page.evaluate(() => !!window.PITCH?.ready), { timeout: 90000, label: 'ready' });
const got = await page.evaluate(async () => {
  const { game: G, THREE } = window.PITCH;
  window.PITCH.hold = true;
  const { SHORE } = await import('./src/end.js');
  await G.masonReady;
  const cave = G.cave;
  const v = G.view;
  const me = { x: SHORE[0], y: SHORE[1] + 1.5, z: SHORE[2], vx: 0, vy: 0, vz: 0, alive: true };
  const RIDE = 1.0;
  const N = {};
  const onRock = (q, k = 6) => {
    for (let i = 0; i < k; i++) {
      const d = cave.normal(...q, N, 0.3);
      const m = Math.max(-0.5, Math.min(0.5, RIDE - d));
      q[0] += N.x * m;
      q[1] += N.y * m;
      q[2] += N.z * m;
    }
    return q;
  };
  // where they hang: seen from the shore at these angles (0: where you look), this high (1 = 45 degrees up)
  const ASK = [[0.05, 0.1], [-0.42, 0.28], [0.5, 0.2], [-0.95, 0.12], [0.95, 0.35], [-0.2, 0.62], [0.28, 0.85], [1.5, 0.16], [-1.55, 0.3], [-0.65, 0.75]];
  // and close by, in the water, at so many metres: you will have stood among them all the time
  const CLOSE = [[0.36, 6.8], [-0.44, 7.6], [-1.15, 6.4], [1.2, 7.4], [2.5, 6.6], [-2.4, 7]];
  const WATER = cave.rooms.find((r) => r.id === 'hall').water.y;
  const look = Math.atan2(90 - SHORE[0], -48 - SHORE[2]);
  const bodies = [];
  const M = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const B = new THREE.Matrix4();
  const P = new THREE.Matrix4();
  const lines = [];
  for (const [turn, l] of CLOSE) {
    const a = look + turn;
    const line = [];
    let q = null;
    for (let i = 0; i < 46; i++) {
      const r = l + i * 0.35;
      const w = a + (0.5 * Math.sin(turn * 9) + (turn > 0 ? 0.5 : -0.5) * Math.abs(turn / 2)) * Math.min(1, i / 20) * (Math.abs(turn) > 1 ? 1.6 : 1);
      const [x, z] = [me.x + Math.sin(w) * r, me.z + Math.cos(w) * r];
      const bed = me.y - cave.ray(x, me.y, z, 0, -1, 0, 9, 0);
      q = [x, Math.max(bed + 0.95, WATER + 0.75 - 0.05 * i), z];
      if (cave.dist(...q) < 0.9) onRock(q, 8); // (where the wall is, up along the wall)
      const b = line.at(-1);
      if (b && Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) > 1.2) break;
      line.push(q);
    }
    if (line.length > 8) lines.push([line.reverse(), l]);
  }
  const ends = lines.map(([l]) => l.at(-1));
  for (const [turn, up] of ASK) {
    const a = look + turn;
    const l = Math.hypot(1, up);
    const d = [Math.sin(a) / l, up / l, Math.cos(a) / l];
    const far = cave.ray(me.x, me.y, me.z, ...d, 60, 0.3);
    if (!(far < 40)) continue;
    const end = onRock([me.x + d[0] * (far - 1), me.y + d[1] * (far - 1), me.z + d[2] * (far - 1)], 14);
    if (end[1] < SHORE[1] - 0.6 || ends.some((b) => Math.hypot(b[0] - end[0], b[1] - end[1], b[2] - end[2]) < 3.2)) continue;
    ends.push(end);
    // the way it came: back from there along the rock, sideways and up
    cave.normal(...end, N, 0.3);
    const side = turn > 0 ? 1 : -1;
    let dir = [side * Math.cos(a) * 0.8, 0.6, -side * Math.sin(a) * 0.8];
    const line = [end.slice()];
    for (let i = 0; i < 70; i++) {
      const q = line.at(-1);
      cave.normal(...q, N, 0.3);
      const k = dir[0] * N.x + dir[1] * N.y + dir[2] * N.z;
      dir = [dir[0] - N.x * k, dir[1] - N.y * k, dir[2] - N.z * k];
      const s = Math.hypot(...dir) || 1;
      dir = dir.map((x) => x / s);
      line.push(onRock([q[0] + dir[0] * 0.35, q[1] + dir[1] * 0.35, q[2] + dir[2] * 0.35], 3));
    }
    lines.push([line.reverse(), far]);
  }
  for (const [line, far] of lines) {
    const m = G.mason;
    m.act(line, 6);
    m.setSight(true, false, false);
    v.opts.lodDistance = 1;
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(me.x, me.y, me.z);
    cam.updateMatrixWorld();
    for (let i = 0; i < 400 && !(m.parade.halt && i > 30 + (m.stood ||= i)); i++) {
      m.update(1 / 60, me, i / 60);
      v.update(m, 1 / 60, cam);
    }
    m.stood = 0;
    v.root.updateMatrixWorld(true);
    const pos = [];
    const nor = [];
    const col = [];
    const ix = [];
    v.root.traverse((o) => {
      if (!o.isSkinnedMesh || !o.visible || /Emissive/.test(o.material.name)) return;
      const g = o.geometry;
      const base = pos.length / 3;
      const bone = /Crown/.test(o.material.name);
      o.skeleton.update();
      const { skinIndex: si, skinWeight: sw, normal: no, _mask: k, position: p } = g.attributes;
      for (let i = 0; i < p.count; i++) {
        M.fromBufferAttribute(p, i);
        o.applyBoneTransform(i, M);
        M.applyMatrix4(o.matrixWorld);
        pos.push(M.x, M.y, M.z);
        nrm.set(0, 0, 0);
        for (let j = 0; j < 4; j++) {
          const w = sw.getComponent(i, j);
          if (!w) continue;
          const b = si.getComponent(i, j);
          B.fromArray(o.skeleton.boneMatrices, b * 16).multiply(P.copy(o.bindMatrix));
          const e = B.elements;
          const [x, y, z] = [no.getX(i), no.getY(i), no.getZ(i)];
          nrm.x += w * (e[0] * x + e[4] * y + e[8] * z);
          nrm.y += w * (e[1] * x + e[5] * y + e[9] * z);
          nrm.z += w * (e[2] * x + e[6] * y + e[10] * z);
        }
        nrm.transformDirection(P.multiplyMatrices(o.matrixWorld, o.bindMatrixInverse));
        nor.push(nrm.x, nrm.y, nrm.z);
        const meat = k ? k.getX(i) : 0;
        const hard = k ? k.getY(i) : +bone;
        const s = Math.max(0, 1 - meat - hard);
        const dirt = 0.55 + 0.45 * Math.sin(M.x * 5.1 + M.y * 3.7) * Math.sin(M.z * 4.3 + M.y * 2.9);
        col.push(...[[0.055, 0.008, 0.007], [0.15, 0.135, 0.1], [0.06, 0.046, 0.036]].reduce((t, c, q) => t.map((x, h) => x + c[h] * [meat, hard, s][q]), [0, 0, 0]).map((x) => x * dirt));
      }
      for (const i of g.index.array) ix.push(base + i);
    });
    const E = v.bones.crown.matrixWorld;
    const eyes = v.app.eyes.filter((e) => e.big).slice(0, 2).map((e) => new THREE.Vector3(...e.c).applyMatrix4(e.b.parent?.matrixWorld || E));
    bodies.push({ pos, nor, col, ix, eyes: eyes.map((e) => e.toArray()), head: [E.elements[12], E.elements[13], E.elements[14]], far });
  }
  return bodies;
});
await browser.close();
await srv.stop?.();
const all = { p: [], n: [], c: [], i: [] };
const heads = [];
for (const b of got) {
  const V = Float32Array.from(b.pos);
  const A = new Float32Array((V.length / 3) * 6);
  for (let i = 0; i < V.length / 3; i++) for (let k = 0; k < 3; k++) [A[i * 6 + k], A[i * 6 + 3 + k]] = [b.nor[i * 3 + k], b.col[i * 3 + k]];
  const [few] = S.simplifyWithAttributes(Uint32Array.from(b.ix), V, 3, A, 6, [0.25, 0.25, 0.25, 1, 1, 1], null, EACH * 3, 0.2, ['Prune']);
  const at = new Map();
  const base = all.p.length / 3;
  for (const i of few) {
    if (!at.has(i)) {
      at.set(i, base + at.size);
      all.p.push(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]);
      all.n.push(b.nor[i * 3], b.nor[i * 3 + 1], b.nor[i * 3 + 2]);
      all.c.push(b.col[i * 3], b.col[i * 3 + 1], b.col[i * 3 + 2]);
    }
    all.i.push(at.get(i));
  }
  heads.push({ at: b.head.map((v) => +v.toFixed(3)), eyes: b.eyes.map((e) => e.map((v) => +v.toFixed(3))) });
  console.log(`${b.far.toFixed(1)} m away: ${b.ix.length / 3} -> ${few.length / 3} triangles, eyes ${Math.hypot(...b.eyes[0].map((v, k) => v - b.eyes[1][k])).toFixed(2)} m apart`);
}
const n = all.p.length / 3;
const lo = [0, 1, 2].map((k) => all.p.reduce((a, v, i) => (i % 3 === k && v < a ? v : a), 1e9));
const hi = [0, 1, 2].map((k) => all.p.reduce((a, v, i) => (i % 3 === k && v > a ? v : a), -1e9));
const mid = lo.map((v, k) => (v + hi[k]) / 2);
const span = Math.max(...lo.map((v, k) => (hi[k] - v) / 2)) * 1.0001;
const p = new Int16Array(n * 4);
const q = new Int8Array(n * 4);
const c = new Uint8Array(n * 4).fill(255);
for (let i = 0; i < n; i++)
  for (let k = 0; k < 3; k++) {
    p[i * 4 + k] = Math.round(((all.p[i * 3 + k] - mid[k]) / span) * 32767);
    q[i * 4 + k] = Math.round(all.n[i * 3 + k] * 127);
    c[i * 4 + k] = Math.round(Math.min(1, all.c[i * 3 + k] * 4) * 255); // (x4: the material takes it back)
  }
const z = pack({ verts: n, mid, span, heads }, { p, n: q, c, i: Uint32Array.from(all.i) });
fs.writeFileSync(path.join(HERE, '../../public/pitch/data/crowd.bin.gz'), z);
console.log(`${heads.length} of them, ${all.i.length / 3} triangles, ${n} corners, ${(z.length / 1e6).toFixed(2)} MB`);
