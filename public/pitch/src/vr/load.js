/**
 * PITCH - vr/load.js: a headset's room, unpacked: five megabytes that take longer than many pictures. So it is done beside the game (load-worker.js), not in between two
 * pictures; what comes back are the finished lists for the graphics card.
 */
import { unpack } from '../cave.js';
import { MeshoptDecoder } from '../../../abyssal-tether-3d/vendor/three/addons/libs/meshopt_decoder.module.js';

/** { head, pos, nor, lit, mix, to, toN, toL, toM, ix, more: { name: bytes } } */
export async function read(url) {
  const f = await unpack(url);
  await MeshoptDecoder.ready;
  const { head } = f;
  const n = head.verts;
  let raw = f.at('v', Uint8Array);
  let ix;
  if (head.packed) {
    const v = new Uint8Array(n * 20);
    MeshoptDecoder.decodeVertexBuffer(v, n, 20, raw);
    raw = v;
    ix = new Uint32Array(head.index);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, f.at('i', Uint8Array));
  } else {
    raw = raw.slice();
    ix = new Uint32Array(f.at('i', Uint32Array));
  }
  const w = new Uint32Array(raw.buffer, raw.byteOffset, n * 5);
  const pos = new Uint32Array(n * 2);
  const [nor, lit, mix] = [0, 1, 2].map(() => new Uint32Array(n));
  for (let v = 0; v < n; v++) {
    const a = v * 5;
    pos[v * 2] = w[a];
    pos[v * 2 + 1] = w[a + 1];
    nor[v] = w[a + 2];
    lit[v] = w[a + 3];
    mix[v] = w[a + 4];
  }
  // what every corner becomes on the next level of detail (tools/pitch/light.mjs): that one's place, and there its level; its direction, its light, what it is made of
  const w4 = new Uint8Array(n * 4);
  MeshoptDecoder.decodeVertexBuffer(w4, n, 4, f.at('m', Uint8Array));
  const into = new Uint32Array(w4.buffer);
  const to = new Uint32Array(n * 2);
  const [toN, toL, toM] = [0, 1, 2].map(() => new Uint32Array(n));
  for (let v = 0; v < n; v++) {
    const a = into[v] >>> 2;
    to[v * 2] = pos[a * 2];
    to[v * 2 + 1] = (pos[a * 2 + 1] & 0xff00ffff) | ((into[v] & 3) << 16);
    toN[v] = nor[a];
    toL[v] = lit[a];
    toM[v] = mix[a];
  }
  // (what else is in it, small things: the glow-worms' places)
  const more = {};
  for (const k in head.at) if (!['v', 'i', 'm'].includes(k)) more[k] = f.at(k, Uint8Array).slice();
  return { head, pos, nor, lit, mix, to, toN, toL, toM, ix, more };
}

let worker;
let asked = 0;
const wait = new Map();

/** the same, without holding anything up. Where there is no second thread to be had, here */
export async function readAside(url) {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./load-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const [yes, no] = wait.get(data.id) || [];
        wait.delete(data.id);
        if (data.error) no?.(new Error(data.error));
        else yes?.(data.room);
      };
      worker.onerror = () => {
        worker = null;
        for (const [, no] of wait.values()) no(new Error('no second thread'));
        wait.clear();
      };
    } catch {
      worker = null;
    }
  }
  if (!worker) return read(url);
  const id = ++asked;
  try {
    return await new Promise((yes, no) => {
      wait.set(id, [yes, no]);
      worker.postMessage({ id, url: new URL(url, document.baseURI).href });
    });
  } catch (e) {
    console.warn('[pitch] unpacked here:', e.message);
    return read(url);
  }
}
