/**
 * PITCH - vr/grain.js: what no picture can do: noise in all three directions, for the stone of the headset (look.js). It lies in the rock itself, so nothing can draw it out or make it
 * come round again on a wall. Two small cubes, made when the game starts.
 */
const N = 64;

/** random numbers on a lattice, sixty-four a side */
export function lattice() {
  const d = new Uint8Array(N * N * N);
  let s = 12345;
  for (let i = 0; i < d.length; i++) d[i] = (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  return d;
}

/**
 * the grain of stone in all three directions: height, and which way it rises. Sixty-four points a side, and it begins again at the far side without a seam. One look gives the
 * bump and the colour of a place; and as it is cut by the rock at a slant, one never sees the same cut twice.
 */
export function grain() {
  const h = new Float32Array(N * N * N);
  const d = lattice();
  const add = (cells, k, turn, f) => {
    const step = N / cells;
    const at = (x, y, z) => d[((z % cells) + turn) * 4096 + ((y % cells) + turn) * 64 + (x % cells) + turn] / 255;
    for (let z = 0, o = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++, o++) {
          const [i, j, l] = [Math.floor(x / step), Math.floor(y / step), Math.floor(z / step)];
          let [u, v, w] = [x / step - i, y / step - j, z / step - l];
          (u *= u * (3 - 2 * u)), (v *= v * (3 - 2 * v)), (w *= w * (3 - 2 * w));
          const a = (at(i, j, l) * (1 - u) + at(i + 1, j, l) * u) * (1 - v) + (at(i, j + 1, l) * (1 - u) + at(i + 1, j + 1, l) * u) * v;
          const b = (at(i, j, l + 1) * (1 - u) + at(i + 1, j, l + 1) * u) * (1 - v) + (at(i, j + 1, l + 1) * (1 - u) + at(i + 1, j + 1, l + 1) * u) * v;
          h[o] += k * f(a * (1 - w) + b * w);
        }
  };
  add(4, 0.34, 3, (x) => x);
  add(8, 0.3, 11, (x) => 1 - Math.abs(2 * x - 1) ** 0.8); // (cracks and edges)
  add(16, 0.24, 21, (x) => x);
  add(16, 0.2, 40, (x) => Math.min(1, x / 0.42)); // (pits)
  add(32, 0.16, 27, (x) => x);
  return packed(h, 420);
}

/**
 * broken stone in all three directions: lumps that lie side by side, each broken off at its own slant. However the rock is cut through, the cut shows facets and edges. The first
 * number is not a height but how far it is to the nearest crack: that lies so smoothly between the points that a crack can be drawn much finer than they stand apart
 */
export function chips() {
  const C = 5; // (lumps a side)
  const k = N / C;
  let s = 777;
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const seed = new Float32Array(C * C * C * 7); // (where its middle is, how high it stands, its slant)
  for (let z = 0, i = 0; z < C; z++)
    for (let y = 0; y < C; y++)
      for (let x = 0; x < C; x++, i += 7) {
        const g = [r() - 0.5, r() - 0.5, r() - 0.5];
        const l = Math.hypot(...g) || 1;
        seed.set([(x + 0.1 + 0.8 * r()) * k, (y + 0.1 + 0.8 * r()) * k, (z + 0.1 + 0.8 * r()) * k, r() * 0.5, ...g.map((v) => ((v / l) * (0.5 + r())) / k)], i);
      }
  const h = new Float32Array(N * N * N);
  const far = new Float32Array(N * N * N);
  for (let z = 0, o = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++, o++) {
        const [cx, cy, cz] = [Math.floor(x / k), Math.floor(y / k), Math.floor(z / k)];
        let [a, b, v] = [1e9, 1e9, 0];
        for (let n = 0; n < 27; n++) {
          const [i, j, l] = [cx - 1 + (n % 3), cy - 1 + (((n / 3) | 0) % 3), cz - 1 + ((n / 9) | 0)];
          const q = (((l + C) % C) * C * C + ((j + C) % C) * C + ((i + C) % C)) * 7;
          const dx = x - seed[q] - Math.floor(i / C) * N;
          const dy = y - seed[q + 1] - Math.floor(j / C) * N;
          const dz = z - seed[q + 2] - Math.floor(l / C) * N;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < a) (b = a), (a = d), (v = seed[q + 3] + dx * seed[q + 4] + dy * seed[q + 5] + dz * seed[q + 6]);
          else if (d < b) b = d;
        }
        far[o] = Math.min(1, (Math.sqrt(b) - Math.sqrt(a)) / (0.9 * k));
        h[o] = v - 0.3 * Math.max(0, 1 - (Math.sqrt(b) - Math.sqrt(a)) / 2.2);
      }
  return packed(h, 620, far);
}

/** height (or what is to stand in its place) and slope, a byte each */
function packed(h, steep, first) {
  let lo = 1e9;
  let hi = -1e9;
  for (const v of h) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  const o = new Uint8Array(N * N * N * 4);
  const at = (x, y, z) => h[((z + N) % N) * 4096 + ((y + N) % N) * 64 + ((x + N) % N)];
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let z = 0, i = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++, i += 4) {
        o[i] = byte((first ? first[i / 4] : (at(x, y, z) - lo) / (hi - lo)) * 255);
        o[i + 1] = byte(128 + (at(x + 1, y, z) - at(x - 1, y, z)) * steep);
        o[i + 2] = byte(128 + (at(x, y + 1, z) - at(x, y - 1, z)) * steep);
        o[i + 3] = byte(128 + (at(x, y, z + 1) - at(x, y, z - 1)) * steep);
      }
  return o;
}
