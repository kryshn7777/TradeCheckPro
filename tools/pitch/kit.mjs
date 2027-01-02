/**
 * PITCH - kit.mjs: the scanned rocks as the game loads them (public/pitch/data/kit.bin.gz; src/kit.js).   KTX2_TOOLS=<dir with ktx2-encoder + sharp> WORK=... node tools/pitch/kit.mjs [shapes] [1k] [2k]
 * Three levels of detail a shape (meshopt), and for every corner the place on the next level, and on its picture, that it slides to as you step back (src/lots.js says why). The pictures: one array of
 * layers, colour and closeness in the first, the direction of every grain and its roughness in the second.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MeshoptSimplifier as S } from 'meshoptimizer';
import { pack } from './blobs.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch');
const WORK = process.env.WORK;
const LAYERS = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'm1', 'm2', 'sm', 'f1', 'f2', 'c1', 'c2', 'ms']; // (cover.py has the same)
const SHARE = [1, 0.27, 0.075]; // of the triangles
const what = process.argv.slice(2);

/** npz to plain arrays */
function shapes() {
  const py = `import numpy as np,json,sys,base64
o=[]
for i,l in enumerate(${JSON.stringify(LAYERS)}):
    z=np.load('${WORK}/kit/'+l+'.npz',allow_pickle=True)
    for n in z['names']:
        n=str(n); b=lambda k,t: base64.b64encode(z[n+'/'+k].astype(t).tobytes()).decode()
        o.append(dict(name=n,layer=i,p=b('p','<f4'),uv=b('uv','<f4'),f=b('f','<u4'),w=b('w','<u4'),mean=[float(v) for v in z[n+'/mean']]))
print(json.dumps(o))`;
  const un = (s, T) => new T(Uint8Array.from(Buffer.from(s, 'base64')).buffer);
  return JSON.parse(execFileSync('python3', ['-c', py], { maxBuffer: 1 << 28 })).map((s) => ({ ...s, p: un(s.p, Float32Array), uv: un(s.uv, Float32Array), f: un(s.f, Uint32Array), w: un(s.w, Uint32Array) }));
}

/** the nearest place on a triangle: [distance squared, u, v, w] */
function near(P, a, b, c, x, y, z) {
  const [ax, ay, az] = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]];
  const e = [P[b * 3] - ax, P[b * 3 + 1] - ay, P[b * 3 + 2] - az];
  const f = [P[c * 3] - ax, P[c * 3 + 1] - ay, P[c * 3 + 2] - az];
  const q = [x - ax, y - ay, z - az];
  const dot = (i, j) => i[0] * j[0] + i[1] * j[1] + i[2] * j[2];
  const [ee, ef, ff, qe, qf] = [dot(e, e), dot(e, f), dot(f, f), dot(q, e), dot(q, f)];
  const det = ee * ff - ef * ef || 1e-20;
  let v = (ff * qe - ef * qf) / det;
  let w = (ee * qf - ef * qe) / det;
  if (v < 0 || w < 0 || v + w > 1) {
    // onto the nearest of its sides
    const on = (t) => Math.max(0, Math.min(1, t));
    const s = [[on(qe / (ee || 1e-20)), 0], [0, on(qf / (ff || 1e-20))]];
    const t = on((qf - qe + ee - ef) / (ee - 2 * ef + ff || 1e-20));
    s.push([1 - t, t]);
    let best = 1e30;
    for (const [i, j] of s) {
      const g = (e[0] * i + f[0] * j - q[0]) ** 2 + (e[1] * i + f[1] * j - q[1]) ** 2 + (e[2] * i + f[2] * j - q[2]) ** 2;
      if (g < best) (best = g), (v = i), (w = j);
    }
  }
  const g = (e[0] * v + f[0] * w - q[0]) ** 2 + (e[1] * v + f[1] * w - q[1]) ** 2 + (e[2] * v + f[2] * w - q[2]) ** 2;
  return [g, 1 - v - w, v, w];
}

/** the camera could not see everywhere: on some faces one point of the photograph has to cover a hand's breadth. Of every corner, how much so: 0 not at all, 1 so much that noise does it better (corner.js, scan) */
function drawn(s, N) {
  const T = s.f.length / 3;
  const bad = new Float64Array(T);
  const mean = [];
  const two = [];
  for (let i = 0; i < T; i++) {
    const [a, b, c] = [0, 1, 2].map((k) => s.f[i * 3 + k]);
    const e = [0, 1, 2].map((k) => s.p[b * 3 + k] - s.p[a * 3 + k]);
    const f = [0, 1, 2].map((k) => s.p[c * 3 + k] - s.p[a * 3 + k]);
    const x = Math.hypot(...e) + 1e-9;
    const bx = (e[0] * f[0] + e[1] * f[1] + e[2] * f[2]) / x;
    const by = Math.hypot(...f.map((v, k) => v - (e[k] / x) * bx)) + 1e-9;
    const [p, q] = [0, 1].map((k) => (s.uv[b * 2 + k] - s.uv[a * 2 + k]) / x);
    const [r, t] = [0, 1].map((k) => (s.uv[c * 2 + k] - s.uv[a * 2 + k] - [p, q][k] * bx) / by);
    // (how long a metre of rock is on the picture, the long way and the short)
    const [m, d] = [(p * p + q * q + r * r + t * t) / 2, Math.abs(p * t - q * r)];
    const w = Math.sqrt(Math.max(0, m * m - d * d));
    two.push([Math.sqrt(m + w), Math.sqrt(Math.max(0, m - w)), (x * by) / 2]);
    mean.push(Math.sqrt(d));
  }
  mean.sort((a, b) => a - b);
  const usual = mean[T >> 1];
  two.forEach(([l, k], i) => (bad[i] = Math.max(l / (k + 1e-9), usual / (k + 1e-9)) / 3));
  const o = new Float64Array(N);
  const n = new Float64Array(N);
  for (let i = 0; i < T * 3; i++) (o[s.f[i]] += Math.min(3, bad[(i / 3) | 0]) * two[(i / 3) | 0][2]), (n[s.f[i]] += two[(i / 3) | 0][2]);
  return o.map((v, i) => Math.max(0, Math.min(1, (v / (n[i] || 1) - 0.55) / 0.55)));
}

async function build() {
  await S.ready;
  const head = { shapes: [] };
  const V = []; // 20 bytes a corner: place (3 x 16 bit, 1 = .62), layer; on the picture (2 x 16); where it goes (3 x 16), how far the photograph is drawn out there; and there on the picture (2 x 16)
  const I = [];
  let n = 0;
  for (const s of shapes()) {
    const N = s.p.length / 3;
    // the pieces the picture is cut into
    const up = Int32Array.from({ length: N }, (_, i) => i);
    const root = (x) => {
      while (up[x] !== x) x = up[x] = up[up[x]];
      return x;
    };
    for (let i = 0; i < s.f.length; i += 3) (up[root(s.f[i])] = root(s.f[i + 1])), (up[root(s.f[i + 1])] = root(s.f[i + 2]));
    const pull = drawn(s, N);
    const lods = [s.f];
    const errs = [0];
    for (const k of SHARE.slice(1)) {
      const want = Math.max(36, Math.round((s.f.length / 3) * k)) * 3;
      const [f, e] = S.simplifyWithAttributes(lods.at(-1), s.p, 3, s.uv, 2, [0.25, 0.25], null, want, 0.5, []);
      lods.push(f);
      errs.push(e);
    }
    const one = { name: s.name, layer: s.layer, mean: s.mean, r: 0, lod: [] };
    for (let i = 0; i < N; i++) one.r = Math.max(one.r, Math.hypot(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]));
    let most = 0;
    lods.forEach((f, k) => {
      const next = lods[k + 1];
      const used = new Map();
      const a = n;
      const at = I.length;
      const spot = new Map(); // (corners in one place go to one place)
      for (const v of f) {
        if (!used.has(v)) {
          used.set(v, n++);
          const q = [s.p[v * 3], s.p[v * 3 + 1], s.p[v * 3 + 2]];
          const uv = [s.uv[v * 2], s.uv[v * 2 + 1]];
          let to = q;
          let tu = uv;
          if (next) {
            if (!spot.has(s.w[v])) {
              let b = [1e30];
              let t = 0;
              for (let i = 0; i < next.length; i += 3) {
                const g = near(s.p, next[i], next[i + 1], next[i + 2], ...q);
                if (g[0] < b[0]) (b = g), (t = i);
              }
              spot.set(s.w[v], [0, 1, 2].map((j) => b[1] * s.p[next[t] * 3 + j] + b[2] * s.p[next[t + 1] * 3 + j] + b[3] * s.p[next[t + 2] * 3 + j]));
              most = Math.max(most, Math.sqrt(b[0]));
            }
            to = spot.get(s.w[v]);
            let b = [1e30];
            let t = -1;
            const mine = root(v);
            for (let i = 0; i < next.length; i += 3) {
              if (root(next[i]) !== mine) continue;
              const g = near(s.p, next[i], next[i + 1], next[i + 2], ...to);
              if (g[0] < b[0]) (b = g), (t = i);
            }
            if (t >= 0) tu = [0, 1].map((j) => b[1] * s.uv[next[t] * 2 + j] + b[2] * s.uv[next[t + 1] * 2 + j] + b[3] * s.uv[next[t + 2] * 2 + j]);
          }
          const s16 = (x) => Math.round(Math.max(-1, Math.min(1, x / 0.62)) * 32767);
          const u16 = (x) => Math.round(Math.max(0, Math.min(1, x)) * 65535);
          V.push(s16(q[0]), s16(q[1]), s16(q[2]), s.layer, u16(uv[0]), u16(uv[1]), s16(to[0]), s16(to[1]), s16(to[2]), Math.round(pull[v] * 32767), u16(tu[0]), u16(tu[1]));
        }
        I.push(used.get(v));
      }
      one.lod.push([at, f.length, n - a]);
    });
    head.shapes.push(one);
    console.log(s.name.padEnd(28), one.lod.map((l) => l[1] / 3).join(' / '), 'triangles, off by', errs.map((e) => e.toFixed(3)).join(' '), 'furthest step', most.toFixed(3));
  }
  head.corners = n;
  const z = pack(head, { v: Uint16Array.from(V, (x) => x & 65535), i: Uint32Array.from(I) });
  fs.writeFileSync(path.join(OUT, 'data/kit.bin.gz'), z);
  console.log(n, 'corners,', I.length / 3, 'triangles,', (z.length / 1e6).toFixed(2), 'MB');
}

async function pictures(N, mark) {
  const nm = path.join(path.resolve(process.env.KTX2_TOOLS), 'node_modules');
  const { encodeToKTX2 } = await import(pathToFileURL(path.join(nm, 'ktx2-encoder', 'dist', 'node', 'index.js')).href);
  const sharp = createRequire(path.join(nm, 'x.js'))('sharp');
  const only = what.filter((w) => LAYERS.includes(w));
  for (const l of only.length ? only : LAYERS)
    for (const k of mark ? ['c'] : ['c', 'n']) {
      // (alpha is a number of its own, no cover: each channel by itself)
      const src = await sharp(`${WORK}/kit/${l}_${k}.png`).raw().toBuffer({ resolveWithObject: true });
      const W = src.info.width;
      const f = W / N;
      const data = new Uint8Array(N * N * 4);
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const t = [0, 0, 0, 0];
          for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) for (let c = 0; c < 4; c++) t[c] += src.data[((y * f + j) * W + x * f + i) * 4 + c];
          if (k === 'n') {
            const v = [0, 1, 2].map((c) => t[c] / (f * f) - 128);
            const m = 127 / (Math.hypot(...v) || 1);
            data.set([...v.map((q) => Math.round(q * m + 128)), t[3] / (f * f)], (y * N + x) * 4);
          } else data.set(t.map((q) => q / (f * f)), (y * N + x) * 4);
        }
      const bytes = await encodeToKTX2(new Uint8Array(4), {
        generateMipmap: true, imageDecoder: async () => ({ data, width: N, height: N }), isKTX2File: true, isYFlip: false, isPerceptual: k === 'c', isSetKTX2SRGBTransferFunc: false, enableDebug: false,
        ...(mark ? { isUASTC: false, qualityLevel: 220, compressionLevel: 2 } : { isUASTC: true, needSupercompression: true, uastcLDRQualityLevel: 2, enableRDO: true, rdoQualityLevel: k === 'c' ? 2 : 1.6 }), // (the large ones are packed harder: a third of the size)
      });
      fs.writeFileSync(path.join(OUT, `assets/tex/kit_${l}_${k}${mark}.ktx2`), bytes);
      console.log(l, k, N, (bytes.length / 1e6).toFixed(2), 'MB');
    }
}

if (!what.length || what.includes('shapes')) await build();
if (!what.length || what.includes('1k')) await pictures(1024, '');
if (!what.length || what.includes('2k')) await pictures(2048, '2');
