#!/usr/bin/env node
/**
 * PITCH - pack.mjs: the demo as something a shop takes. The website stays as it is; everything is made beside it, in dist-pitch/ (not in git).
 *   node tools/pitch/pack.mjs steam [--linux]   dist-pitch/Pitch-win32-x64/Pitch.exe and a zip of it (--linux: the same for Linux, which is how it is tried out here)
 *   node tools/pitch/pack.mjs meta              dist-pitch/meta/web/ (the folder for the web host) and dist-pitch/meta/twa/ (what Meta's packaging tool wants to know)
 * What only the owner can know (names, numbers, the address) stands in app/app.json. What is left empty there is named at the end. See docs/pitch/STORES.md.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { generate } from '../abyssal-tether-3d/release/gen-precache.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '../..');
const APP = path.join(HERE, 'app');
const OUT = path.join(ROOT, 'dist-pitch');
const GAME = path.join(ROOT, 'public/pitch');
const OLD = path.join(ROOT, 'public/abyssal-tether-3d');
// what Pitch uses of The Lantern, besides the code (that is found by following the imports)
const LENT = ['vendor/three/LICENSE', 'vendor/three/three.module.min.js', 'vendor/three/three.core.min.js', 'vendor/three/addons/libs/basis/basis_transcoder.js', 'vendor/three/addons/libs/basis/basis_transcoder.wasm', 'assets/models/mason_rig.glb', 'assets/models/player_arms.glb', 'assets/audio/sfx/pack.bin'];

const files = (dir, at = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), at) : [path.relative(at, path.join(dir, e.name)).replaceAll('\\', '/')]));
const size = (dir) => files(dir).reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) / 1048576;
const put = (to, text) => (fs.mkdirSync(path.dirname(to), { recursive: true }), fs.writeFileSync(to, text));
const copy = (from, to) => (fs.mkdirSync(path.dirname(to), { recursive: true }), fs.copyFileSync(from, to));
/** the other game's folder lies beside this one on the website; in an app it is a folder within */
const near = (text) => text.replace(/((?:\.\.\/)*)\.\.\/abyssal-tether-3d\//g, (_, up) => `${up || './'}lib/`);

/** the files a module asks for, and those that they ask for */
function follow(file, seen) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"\n]+)['"]|new URL\(\s*['"]([^'"\n]+\.js)['"]\s*,\s*import\.meta\.url/g)) {
    const n = m[1] || m[2];
    const to = n.startsWith('three/addons/') ? path.join(OLD, 'vendor/three/addons', n.slice(13)) : n.startsWith('.') ? path.resolve(path.dirname(file), n) : null;
    if (to && fs.existsSync(to)) follow(to, seen);
  }
  return seen;
}

/** the whole game in one folder that needs nothing from outside */
export function gather(to, kind, cfg) {
  fs.rmSync(to, { recursive: true, force: true });
  const rooms = new Set(files(path.join(GAME, 'data/vr')));
  for (const f of files(GAME)) {
    if (/\.(py|md|map)$/.test(f)) continue;
    if (kind === 'steam' && f.startsWith('data/vr/')) continue; // (made for a headset)
    if (kind === 'meta' && f.startsWith('data/') && !f.startsWith('data/vr/') && rooms.has(f.slice(5))) continue; // (made for a screen)
    if (kind === 'meta' && /^assets\/tex\/.*_[cn]2\.ktx2$/.test(f)) continue; // (the big pictures, which a headset by itself does not take)
    if (/\.(js|html|css)$/.test(f)) put(path.join(to, f), near(fs.readFileSync(path.join(GAME, f), 'utf8')));
    else copy(path.join(GAME, f), path.join(to, f));
  }
  const code = follow(path.join(GAME, 'src/vr/load-worker.js'), follow(path.join(GAME, 'src/vr/headset.js'), follow(path.join(GAME, 'src/main.js'), new Set())));
  const lent = new Set([...code].filter((f) => f.startsWith(OLD)).map((f) => path.relative(OLD, f).replaceAll('\\', '/')));
  for (const f of LENT) if (fs.existsSync(path.join(OLD, f))) lent.add(f);
  const voice = /const VOICE = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(GAME, 'src/sound.js'), 'utf8'))[1];
  for (const m of voice.matchAll(/'([^']+)'/g)) lent.add(`assets/audio/sfx/${m[1]}.mp3`);
  for (const f of lent) copy(path.join(OLD, f), path.join(to, 'lib', f));
  // what it is, and where the full game can be wished for
  const s = path.join(to, 'src/store.js');
  let t = fs.readFileSync(s, 'utf8').replace("export const APP = '';", `export const APP = '${kind}';`);
  if (!t.includes(`APP = '${kind}'`)) throw new Error('store.js: where is APP?');
  const shop = cfg[kind].shop;
  if (shop) t = t.replace(new RegExp(`${kind}: '[^']*'`), `${kind}: ${JSON.stringify(shop)}`);
  fs.writeFileSync(s, t);
  copy(path.join(APP, 'CREDITS.txt'), path.join(to, 'CREDITS.txt'));
  const left = files(to).filter((f) => /\.(js|html|css)$/.test(f) && !f.startsWith('lib/vendor') && /\.\.\/abyssal-tether-3d\//.test(fs.readFileSync(path.join(to, f), 'utf8')));
  if (left.length) throw new Error(`still looks outside: ${left.join(', ')}`);
  return to;
}

async function steam(cfg, linux) {
  if (!fs.existsSync(path.join(APP, 'node_modules/@electron/packager'))) execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: APP, stdio: 'inherit' });
  const src = path.join(OUT, 'steam-src');
  gather(path.join(src, 'game'), 'steam', cfg);
  for (const f of ['main.cjs', 'preload.cjs']) copy(path.join(APP, f), path.join(src, f));
  put(path.join(src, 'package.json'), JSON.stringify({ name: 'pitch', productName: 'Pitch', version: cfg.version, description: 'Pitch: a descent into the dark', author: cfg.studio || 'Pitch', main: 'main.cjs', private: true }, null, 2));
  const need = createRequire(path.join(APP, 'package.json'));
  const { packager } = await import(path.join(path.dirname(need.resolve('@electron/packager')), path.basename(need.resolve('@electron/packager'))));
  const { electron } = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).pitch;
  const [dir] = await packager({
    dir: src,
    out: OUT,
    name: 'Pitch',
    executableName: 'Pitch',
    platform: linux ? 'linux' : 'win32',
    arch: 'x64',
    electronVersion: electron,
    appVersion: cfg.version,
    appCopyright: cfg.studio ? `(c) ${cfg.studio}` : undefined,
    icon: path.join(APP, 'icon/icon.ico'),
    win32metadata: { CompanyName: cfg.studio || 'Pitch', FileDescription: 'Pitch', ProductName: 'Pitch' },
    overwrite: true,
    prune: false,
    asar: false,
    quiet: true,
  });
  // (of the browser's own words only English is needed: 40 MB less)
  const words = path.join(dir, 'locales');
  if (fs.existsSync(words)) for (const f of fs.readdirSync(words)) if (!/^en-US/.test(f)) fs.rmSync(path.join(words, f));
  fs.rmSync(src, { recursive: true, force: true });
  console.log(`${path.relative(ROOT, dir)}: ${size(dir).toFixed(0)} MB (the game ${size(path.join(dir, 'resources/app/game')).toFixed(0)} MB)`);
  if (linux) return;
  // for Steam's upload tool
  const { appId = '', depotId = '' } = cfg.steam;
  const up = path.join(OUT, 'steam-upload');
  put(path.join(up, 'app_build.vdf'), `"AppBuild"\n{\n  "AppID" "${appId || 'DEMO_APP_ID'}"\n  "Desc" "Pitch demo ${cfg.version}"\n  "ContentRoot" "..\\Pitch-win32-x64"\n  "BuildOutput" "log"\n  "Depots"\n  {\n    "${depotId || 'DEMO_DEPOT_ID'}"\n    {\n      "FileMapping" { "LocalPath" "*" "DepotPath" "." "Recursive" "1" }\n    }\n  }\n}\n`);
  const zip = path.join(OUT, `Pitch-demo-${cfg.version}-windows.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1][:-4], "zip", sys.argv[2], sys.argv[3])', zip, OUT, path.basename(dir)]);
  console.log(`${path.relative(ROOT, zip)}: ${(fs.statSync(zip).size / 1048576).toFixed(0)} MB`);
  if (!cfg.steam.appId) console.log('still empty in app/app.json: steam.appId, steam.depotId (they come with the page on Steam)');
  if (!cfg.steam.shop) console.log('still empty in app/app.json: steam.shop (the last card has no wishlist button without it)');
}

async function meta(cfg) {
  const web = path.join(OUT, 'meta/web');
  const at = `/${cfg.meta.path}/`.replace(/\/+/g, '/');
  const to = path.join(web, at);
  fs.rmSync(path.join(OUT, 'meta'), { recursive: true, force: true });
  gather(to, 'meta', cfg);
  for (const f of fs.readdirSync(path.join(APP, 'icon'))) if (f.endsWith('.png')) copy(path.join(APP, 'icon', f), path.join(to, 'icons', f));
  const any = { id: './', name: cfg.name, short_name: cfg.name, description: 'A short descent into a cave with a lamp, a rope, and something blind that does not miss a light.', lang: 'en', start_url: './index.html', scope: './', display: 'standalone', orientation: 'landscape', background_color: '#000000', theme_color: '#000000', categories: ['games'] };
  put(path.join(to, 'manifest.webmanifest'), JSON.stringify({ ...any, icons: [[192, 'any'], [512, 'any'], [1024, 'any'], [512, 'maskable']].map(([n, purpose]) => ({ src: `icons/icon-${purpose === 'maskable' ? 'maskable-' : ''}${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose })) }, null, 2));
  // the sign in the headset comes before everything else; the worker keeps the game for when there is no internet
  const page = path.join(to, 'index.html');
  const was = fs.readFileSync(page, 'utf8');
  const now = was
    .replace('<link rel="stylesheet"', '<link rel="manifest" href="manifest.webmanifest" />\n    <link rel="stylesheet"')
    .replace('<script type="module" src="src/main.js">', '<script type="module" src="src/vr/first.js"></script>\n    <script type="module" src="src/main.js">')
    .replace('</body>', "  <script>addEventListener('load', () => setTimeout(() => navigator.serviceWorker?.register('sw.js').catch((e) => console.warn('[pitch] offline', e.message)), 8000));</script>\n  </body>");
  if (!/first\.js/.test(now) || !/webmanifest/.test(now) || !/sw\.js/.test(now)) throw new Error('index.html is not what it was');
  fs.writeFileSync(page, now);
  const tpl = path.join(OUT, 'meta/sw.template.js');
  const old = fs.readFileSync(path.join(HERE, '../abyssal-tether-3d/release/sw.template.js'), 'utf8');
  put(tpl, old.replaceAll('The Lantern', cfg.name).replace('`at3d${SCOPE.pathname}:`', '`pitch${SCOPE.pathname}:`').replaceAll('the descent', 'the cave'));
  const r = await generate({ root: to, template: tpl, out: path.join(to, 'sw.js'), version: `${cfg.version}+{hash}`, maxCoreMb: 130 });
  fs.rmSync(tpl);
  const host = cfg.meta.host || 'YOUR-DOMAIN';
  const id = cfg.meta.packageId || 'com.YOUR-STUDIO.pitch';
  const print = cfg.meta.fingerprint || 'SHA256-OF-YOUR-KEY';
  // (the address this stands at has to be the root of the domain, wherever the game itself lies)
  put(path.join(web, '.well-known/assetlinks.json'), JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: id, sha256_cert_fingerprints: [print] } }], null, 2));
  put(path.join(web, '.nojekyll'), '');
  put(path.join(web, '_headers'), `${at}sw.js\n  Cache-Control: no-cache\n${at}index.html\n  Cache-Control: no-cache\n${at}manifest.webmanifest\n  Content-Type: application/manifest+json\n`);
  const twa = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/abyssal-tether-3d/pwa/twa-manifest.template.json'), 'utf8'));
  const url = `https://${host}${at}`;
  Object.assign(twa, {
    packageId: id, applicationId: cfg.meta.appId || 'META-APP-ID', host, name: cfg.name, launcherName: cfg.name, startUrl: `${at}index.html`, appVersion: cfg.version,
    iconUrl: `${url}icons/icon-512.png`, maskableIconUrl: `${url}icons/icon-maskable-512.png`, webManifestUrl: `${url}manifest.webmanifest`, fullScopeUrl: url, enableNotifications: false,
    signingKey: { path: './pitch.keystore', alias: 'pitch' }, features: { horizonPlatformSDK: { enabled: true } }, fingerprints: [{ name: 'release', value: print }],
  });
  for (const k of ['themeColor', 'themeColorDark', 'navigationColor', 'navigationColorDark', 'backgroundColor']) twa[k] = '#000000';
  put(path.join(OUT, 'meta/twa/twa-manifest.json'), JSON.stringify(twa, null, 2));
  console.log(`dist-pitch/meta/web: ${size(web).toFixed(0)} MB, ${r.report.coreFiles} files (${r.report.coreMB} MB) kept for when there is no internet, version ${r.version}`);
  const open = Object.entries(cfg.meta).filter(([, v]) => !v).map(([k]) => `meta.${k}`);
  if (open.length) console.log(`still empty in app/app.json: ${open.join(', ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
  const what = process.argv[2];
  if (what === 'steam') await steam(cfg, process.argv.includes('--linux'));
  else if (what === 'meta') await meta(cfg);
  else {
    console.log('node tools/pitch/pack.mjs steam [--linux] | meta');
    process.exit(2);
  }
}
