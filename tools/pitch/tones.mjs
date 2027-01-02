/**
 * PITCH - tones.mjs: the colours of every scanned stone, asked of its picture (public/pitch/assets/tex/*_c.ktx2), once, and written down: node tools/pitch/tones.mjs  ->  public/pitch/src/tones.js
 * Of each: as a whole; and in its cracks, mostly, and on its edges. The whole cliffs (rocks.py, the first row) are no longer among the
 * pictures of the game: no wall is papered with them; only their colours are left, and stay as they were asked then.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(HERE, '../abyssal-tether-3d/release/lib/');
const { launch, newPage, until } = await import(`${LIB}browser.mjs`);
const { createStaticServer } = await import(`${LIB}server.mjs`);
const srv = await createStaticServer({ root: path.join(HERE, '../../public'), prefix: '/', prodHeaders: false }).start();
const browser = await launch();
const page = await newPage(await browser.newContext({ viewport: { width: 320, height: 160 } }), { viewport: { width: 320, height: 160 } });
await page.goto(`${srv.base}pitch/index.html?q=low&mason=off`, { waitUntil: 'domcontentloaded' });
await until(() => page.evaluate(() => !!window.PITCH?.ready), { timeout: 120000, label: 'the page' });
const { TONES } = await import('../../public/pitch/src/tones.js');
const tones = await page.evaluate(() => {
  const { THREE, game } = window.PITCH;
  const { renderer, stone } = game.stage;
  const n = 32;
  const t = new THREE.WebGLRenderTarget(n, n * 8, { depthBuffer: false });
  const m = new THREE.ShaderMaterial({
    uniforms: { t: { value: null } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `precision highp sampler2DArray; uniform sampler2DArray t; void main(){ gl_FragColor = vec4(sqrt(textureLod(t, vec3(gl_FragCoord.xy / ${n}., floor(gl_FragCoord.y / ${n}.)), 3.).rgb), 1.); }`,
    toneMapped: false,
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  q.frustumCulled = false;
  const px = new Uint8Array(n * n * 32);
  return [[stone.u.tDC.value, 7]].map(([v, many]) => {
    m.uniforms.t.value = v;
    renderer.setRenderTarget(t);
    renderer.render(q, new THREE.Camera());
    renderer.readRenderTargetPixels(t, 0, 0, n, n * 8, px);
    return Array.from({ length: many }, (_, l) => {
      const all = Array.from({ length: n * n }, (_, i) => [0, 1, 2].map((k) => (px[(l * n * n + i) * 4 + k] / 255) ** 2)).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
      const mean = (a, b) => ((part) => [0, 1, 2].map((k) => part.reduce((s, x) => s + x[k], 0) / part.length))(all.slice(a * n * n, b * n * n));
      // (not as white as paper)
      return { all: mean(0, 1), ramp: [mean(0.03, 0.12), mean(0.38, 0.62), mean(0.86, 0.97)].map((x) => x.map((y) => y * 0.95 * ((x[0] + x[1] + x[2]) / 3 + 0.01) ** 0.3)) };
    });
  });
});
tones.unshift(TONES[0]);
await browser.close();
await srv.stop?.();
const say = (x) => JSON.stringify(x, (k, v) => (typeof v === 'number' ? +v.toFixed(4) : v)).replaceAll('"', '').replaceAll(',', ', ').replaceAll(':', ': ');
fs.writeFileSync(
  path.join(HERE, '../../public/pitch/src/tones.js'),
  `/** PITCH - tones.js: written by tools/pitch/tones.mjs: the colours of every scanned stone (four whole cliffs; CLOSE: rock.js), as a whole, and in its cracks, mostly, on its edges */\nexport const TONES = [\n${tones.map((l) => `  [\n${l.map((x) => `    ${say(x)},\n`).join('')}  ],\n`).join('')}];\n`,
);
console.log(tones.map((l) => l.length).join(' + '), 'stones');
process.exit(0);
