/**
 * PITCH - cave.js: the cave as the game knows it. One number per point of space, the distance to the rock, answers every question of touch and sight:
 * where feet stand, what the hook bites, what the Mason crawls on, whether it can see you. The rooms' looks (mesh + baked light) come and go; this stays.
 */
/** a file, unpacked */
export async function bytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  let buf = await r.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return buf;
}

/** one of bake.py's files: a head (JSON) and typed arrays */
export async function unpack(url) {
  const buf = await bytes(url);
  const n = new Uint32Array(buf, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const at = (k, T) => new T(buf, 4 + n + head.at[k][0], head.at[k][1] / T.BYTES_PER_ELEMENT);
  return { head, at };
}

const LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = (i << 24) >> 24;
  LUT[i] = Math.sign(v) * (v / 127) ** 2 * 8;
}

export class Cave {
  constructor(head, data) {
    this.h = head.h;
    this.inv = 1 / head.h;
    this.d = new Uint8Array(data.buffer, data.byteOffset, data.length);
    this.rooms = head.rooms.map((r, i) => ({
      ...r,
      index: i,
      hi: [0, 1, 2].map((a) => r.lo[a] + (r.n[a] - 1) * head.h),
      sx: r.n[1] * r.n[2],
      sy: r.n[2],
    }));
    /** the last room there is a way to; those after it one only falls into (end.js) */
    this.last = this.rooms.findLastIndex((r) => !r.after);
    this.spawn = head.spawn;
    this.goal = head.goal;
    this.top = this.rooms[0].y[0];
    this.bottom = this.rooms[this.last].y[1];
    this.water = this.rooms.filter((r) => r.water).map((r) => ({ ...r.water, room: r.index }));
  }

  static async load(base) {
    const f = await unpack(`${base}field.bin.gz`);
    return new Cave(f.head, f.at('d', Int8Array));
  }

  /** metres to the rock: > 0 in the air, < 0 inside; -1 where there is no cave at all */
  dist(x, y, z) {
    let best = 1e9;
    for (const r of this.rooms) {
      const lo = r.lo;
      const hi = r.hi;
      if (y < lo[1] || y > hi[1] || x < lo[0] || x > hi[0] || z < lo[2] || z > hi[2]) continue;
      const fx = (x - lo[0]) * this.inv;
      const fy = (y - lo[1]) * this.inv;
      const fz = (z - lo[2]) * this.inv;
      const i = Math.min(fx | 0, r.n[0] - 2);
      const j = Math.min(fy | 0, r.n[1] - 2);
      const k = Math.min(fz | 0, r.n[2] - 2);
      const u = fx - i;
      const v = fy - j;
      const w = fz - k;
      const d = this.d;
      const o = r.at + i * r.sx + j * r.sy + k;
      const p = o + r.sx;
      const a = LUT[d[o]] * (1 - w) + LUT[d[o + 1]] * w;
      const b = LUT[d[o + r.sy]] * (1 - w) + LUT[d[o + r.sy + 1]] * w;
      const c = LUT[d[p]] * (1 - w) + LUT[d[p + 1]] * w;
      const e = LUT[d[p + r.sy]] * (1 - w) + LUT[d[p + r.sy + 1]] * w;
      const m = (a * (1 - v) + b * v) * (1 - u) + (c * (1 - v) + e * v) * u;
      if (m < best) best = m;
    }
    return best > 1e8 ? -1 : best;
  }

  /** away from the rock (unit), into o.x o.y o.z; returns the distance there */
  normal(x, y, z, o, e = 0.22) {
    const a = this.dist(x + e, y, z) - this.dist(x - e, y, z);
    const b = this.dist(x, y + e, z) - this.dist(x, y - e, z);
    const c = this.dist(x, y, z + e) - this.dist(x, y, z - e);
    const l = Math.hypot(a, b, c) || 1;
    o.x = a / l;
    o.y = b / l;
    o.z = c / l;
    return this.dist(x, y, z);
  }

  /** along a ray (unit direction) to where a ball of `r` would touch rock: metres, or Infinity */
  ray(ox, oy, oz, dx, dy, dz, max, r = 0.02) {
    let t = 0;
    for (let i = 0; i < 160; i++) {
      const d = this.dist(ox + dx * t, oy + dy * t, oz + dz * t) - r;
      if (d < 0.02) return t;
      t += Math.max(d * 0.86, 0.05);
      if (t > max) return Infinity;
    }
    return t;
  }

  /** is there rock between two points? */
  blocked(ax, ay, az, bx, by, bz, r = 0) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-4) return false;
    return this.ray(ax, ay, az, dx / l, dy / l, dz / l, l - 0.06, r) < l - 0.06;
  }

  /** the room a point is in (the one whose hollow it is deepest in) */
  roomAt(x, y, z) {
    let best = 1e9;
    let o = 0;
    for (const r of this.rooms) {
      if (y > r.y[0] + 14 || y < r.y[1] - 14) continue;
      for (const c of r.carve) {
        const bx = c[3] - c[0];
        const by = c[4] - c[1];
        const bz = c[5] - c[2];
        const bb = bx * bx + by * by + bz * bz;
        const t = bb > 0 ? Math.min(1, Math.max(0, ((x - c[0]) * bx + (y - c[1]) * by + (z - c[2]) * bz) / bb)) : 0;
        const d = Math.hypot(x - c[0] - bx * t, y - c[1] - by * t, z - c[2] - bz * t) - (c[6] + (c[7] - c[6]) * t);
        if (d < best) {
          best = d;
          o = r.index;
        }
      }
    }
    return o;
  }
}
