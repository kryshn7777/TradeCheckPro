/** PITCH - blobs.mjs: how the cave's files are written (public/pitch/data/*.bin.gz); src/rooms.js, src/vr/load.js and node-cave.mjs read them. */
import zlib from 'node:zlib';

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
