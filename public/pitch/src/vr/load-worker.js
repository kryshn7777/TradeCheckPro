/** PITCH - vr/load-worker.js: the second thread that unpacks rooms (load.js) */
import { read } from './load.js';

onmessage = async ({ data: { id, url } }) => {
  try {
    const room = await read(url);
    postMessage({ id, room }, [...[room.pos, room.nor, room.lit, room.mix, room.to, room.toN, room.toL, room.toM, room.ix].map((a) => a.buffer), ...Object.values(room.more).map((a) => a.buffer)]);
  } catch (e) {
    postMessage({ id, error: String(e?.message || e) });
  }
};
