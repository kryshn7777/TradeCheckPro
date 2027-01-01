/**
 * PITCH - melt.mjs: how one level of detail turns into the next without anybody seeing it. Every corner that the coarser level does without learns where the coarser
 * surface runs beside it, which way that looks and how bright it is; the headset (vr/look.js) leads it there as you step back, and only then does the coarser level take over.
 * light.mjs calls this at its end; by itself it does it again for rooms that are finished: node tools/pitch/melt.mjs [room ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder as D, MeshoptEncoder as E } from 'meshoptimizer';

export const MELT = [0.16, 0.5]; // metres a corner may go, on its way to the second level and to the third
const near = [0, 0, 0, 0, 0, 0]; // (the point, and what of each corner is in it)

/** the nearest point of a triangle (Ericson, Real-Time Collision Detection 5.1.5) */
function closest(px, py, pz, P, a, b, c) {
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const abx = P[b * 3] - ax, aby = P[b * 3 + 1] - ay, abz = P[b * 3 + 2] - az;
  const acx = P[c * 3] - ax, acy = P[c * 3 + 1] - ay, acz = P[c * 3 + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let v = 0;
  let w = 0;
  if (d1 > 0 || d2 > 0) {
    const ab = abx * abx + aby * aby + abz * abz;
    const ac = acx * acx + acy * acy + acz * acz;
    const bc = abx * acx + aby * acy + abz * acz;
    const d3 = d1 - ab, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - ac;
    const vc = d1 * d4 - d3 * d2;
    const vb = d5 * d2 - d1 * d6;
    const va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + d5 - d6);
      v = 1 - w;
    } else {
      const s = 1 / (va + vb + vc);
      v = vb * s;
      w = vc * s;
    }
  }
  near[0] = ax + abx * v + acx * w;
  near[1] = ay + aby * v + acy * w;
  near[2] = az + abz * v + acz * w;
  near[3] = 1 - v - w;
  near[4] = v;
  near[5] = w;
  return (near[0] - px) ** 2 + (near[1] - py) ** 2 + (near[2] - pz) ** 2;
}

/**
 * head: min, max, chunks; V: twenty bytes a corner; ix: triangles. Gives back twelve bytes a corner: the way to go (signed, of MELT), at which change of level it
 * goes (0: never), what is added to its direction (signed, halves), and to its light (signed)
 */
export function melt(head, V, ix) {
  const n = V.length / 20;
  const dv = new DataView(V.buffer, V.byteOffset, V.byteLength);
  const P = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) for (let a = 0; a < 3; a++) P[v * 3 + a] = head.min[a] + (dv.getUint16(v * 20 + a * 2, true) / 65535) * (head.max[a] - head.min[a]);
  const what = (v) => V[v * 20 + 6]; // rock, dripstone, which loose stone
  const out = new Uint8Array(n * 12);
  const o8 = new Int8Array(out.buffer);
  const top = new Uint8Array(n); // the coarsest level a corner is part of
  for (const c of head.chunks) [[c[0], c[1]], [c[7], c[8]], [c[9], c[10]]].forEach(([s, l], k) => {
    for (let i = s; i < s + l; i++) top[ix[i]] = Math.max(top[ix[i]], k);
  });
  const stat = [[0, 0, 0], [0, 0, 0]];
  const done = new Uint8Array(n);
  for (const c of head.chunks) {
    const levels = [[c[0], c[1]], [c[7], c[8]], [c[9], c[10]]];
    for (let k = 0; k < 2; k++) {
      const [s, l] = levels[k + 1];
      if (!l || s === levels[k][0]) continue;
      // the coarser level's triangles, in boxes
      const box = k ? 0.9 : 0.35;
      const grid = new Map();
      const kinds = new Set();
      const N = new Float32Array(l);
      for (let i = s; i < s + l; i += 3) {
        const [a, b, d] = [ix[i], ix[i + 1], ix[i + 2]];
        kinds.add(what(a));
        const e = [0, 1, 2].map((q) => P[b * 3 + q] - P[a * 3 + q]);
        const f = [0, 1, 2].map((q) => P[d * 3 + q] - P[a * 3 + q]);
        const x = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
        const len = Math.hypot(...x) || 1;
        N.set(x.map((q) => q / len), i - s);
        const lo = [0, 1, 2].map((q) => Math.floor(Math.min(P[a * 3 + q], P[b * 3 + q], P[d * 3 + q]) / box));
        const hi = [0, 1, 2].map((q) => Math.floor(Math.max(P[a * 3 + q], P[b * 3 + q], P[d * 3 + q]) / box));
        for (let u = lo[0]; u <= hi[0]; u++) for (let v = lo[1]; v <= hi[1]; v++) for (let w = lo[2]; w <= hi[2]; w++) {
          const key = (u + 2048) * 2 ** 24 + (v + 2048) * 4096 + w + 2048;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(i);
        }
      }
      const turn = (k ? 0.16 : 0.05) ** 2; // (what a face that looks elsewhere is further off for that)
      for (let i = levels[k][0]; i < levels[k][0] + levels[k][1]; i++) {
        const v = ix[i];
        if (done[v] || top[v] !== k) continue;
        done[v] = 1;
        const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
        const nn = [0, 1, 2].map((a) => dv.getInt8(v * 20 + 8 + a) / 127);
        const [gx, gy, gz] = [x, y, z].map((q) => Math.floor(q / box));
        const own = kinds.has(what(v));
        let best = Infinity;
        let hit = -1;
        let at = null;
        for (let r = 0; r < 4 && best > ((r - 1) * box) ** 2; r++)
          for (let u = gx - r; u <= gx + r; u++) for (let p = gy - r; p <= gy + r; p++) for (let w = gz - r; w <= gz + r; w++) {
            if (Math.max(Math.abs(u - gx), Math.abs(p - gy), Math.abs(w - gz)) !== r) continue;
            for (const t of grid.get((u + 2048) * 2 ** 24 + (p + 2048) * 4096 + w + 2048) || []) {
              if (own && what(ix[t]) !== what(v)) continue;
              const q = t - s;
              const d = closest(x, y, z, P, ix[t], ix[t + 1], ix[t + 2]) + turn * (1 - (N[q] * nn[0] + N[q + 1] * nn[1] + N[q + 2] * nn[2]));
              if (d < best) (best = d), (hit = t), (at = near.slice());
            }
          }
        if (hit < 0) continue;
        const go = [at[0] - x, at[1] - y, at[2] - z];
        const far = Math.hypot(...go);
        const st = stat[k];
        st[0]++;
        st[1] += far;
        st[2] += far > MELT[k] ? 1 : 0;
        const o = v * 12;
        const cut = Math.min(1, MELT[k] / Math.max(far, 1e-6)); // (never further than that: what is left of it is for the grains)
        for (let a = 0; a < 3; a++) o8[o + a] = Math.round(((go[a] * cut) / MELT[k]) * 63) * 2; // (in few steps: it packs better)
        o8[o + 3] = k + 1;
        const tn = [0, 1, 2].map((a) => [0, 1, 2].reduce((q, e) => q + at[3 + e] * dv.getInt8(ix[hit + e] * 20 + 8 + a), 0) / 127);
        const tl = Math.hypot(...tn) || 1;
        for (let a = 0; a < 3; a++) o8[o + 4 + a] = Math.round((tn[a] / tl - nn[a]) * 7.9) * 8;
        for (let a = 0; a < 4; a++) o8[o + 8 + a] = Math.round((([0, 1, 2].reduce((q, e) => q + at[3 + e] * V[ix[hit + e] * 20 + 12 + a], 0) - V[v * 20 + 12 + a]) / 255) * 25) * 5;
      }
    }
  }
  return { m: out, say: stat.map(([a, b, c], k) => `${a} corners melt into level ${k + 1}, ${((b / Math.max(a, 1)) * 100).toFixed(1)} cm each${c ? `, ${c} of them too far` : ''}`).join('; ') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await Promise.all([D.ready, E.ready]);
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/data/vr');
  const asked = process.argv.slice(2);
  for (const id of asked.length ? asked : fs.readdirSync(dir).map((f) => f.split('.')[0]).filter((f) => f !== 'things')) {
    const file = path.join(dir, `${id}.bin.gz`);
    const b = zlib.gunzipSync(fs.readFileSync(file));
    const h = b.readUInt32LE(0);
    const head = JSON.parse(b.subarray(4, 4 + h));
    const at = (k) => Uint8Array.from(b.subarray(4 + h + head.at[k][0], 4 + h + head.at[k][0] + head.at[k][1]));
    const V = new Uint8Array(head.verts * 20);
    D.decodeVertexBuffer(V, head.verts, 20, at('v'));
    const ix = new Uint32Array(head.index);
    D.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, at('i'));
    const t = Date.now();
    const { m, say } = melt(head, V, ix);
    const blobs = { v: at('v'), i: at('i'), m: E.encodeVertexBufferLevel(m, head.verts, 12, 3, 0) };
    if (head.at.w) blobs.w = at('w');
    const z = pack({ ...head, melt: MELT }, blobs);
    fs.writeFileSync(file, z);
    console.log(id.padEnd(10), say, `${((Date.now() - t) / 1000).toFixed(1)} s, ${(blobs.m.length / 1e6).toFixed(2)} MB more, ${(z.length / 1e6).toFixed(2)} MB in all`);
  }
}

/** a room's file: how long the heading is, the heading, then one piece after the other */
export function pack(head, blobs) {
  head.at = {};
  const o = [];
  let off = 0;
  for (const k in blobs) {
    const b = Buffer.from(blobs[k].buffer, blobs[k].byteOffset, blobs[k].byteLength);
    head.at[k] = [off, b.length];
    const pad = -off - b.length & 3;
    o.push(b, Buffer.alloc(pad));
    off += b.length + pad;
  }
  let h = Buffer.from(JSON.stringify(head));
  h = Buffer.concat([h, Buffer.alloc(-h.length & 3, 32)]);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(h.length);
  return zlib.gzipSync(Buffer.concat([n, h, ...o]), { level: 9 });
}
