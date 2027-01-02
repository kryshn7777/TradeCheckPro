/**
 * PITCH - app/main.cjs: the game as a program for a PC (Steam). Nothing but a window: the game is the very one on the website, read from the folder beside this file by its own
 * address (pitch://game/), with no server and no internet. Saved games and settings lie in the user's own folder, as a browser keeps them.
 */
const { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, 'game');
const HOME = 'pitch://game/index.html';
const arg = (k) => process.argv.includes(`--${k}`);

protocol.registerSchemesAsPrivileged([{ scheme: 'pitch', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
app.setName('Pitch');
app.commandLine.appendSwitch('force_high_performance_gpu'); // (a laptop has two: the strong one)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');
if (arg('safe')) app.commandLine.appendSwitch('use-angle', 'd3d11on12'); // (a start option for a graphics card that shows nothing)

let win = null;
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => win && (win.isMinimized() && win.restore(), win.focus()));

const keep = path.join(app.getPath('userData'), 'window.json');
const wide = () => {
  try {
    return JSON.parse(fs.readFileSync(keep, 'utf8')).full !== false;
  } catch {
    return true;
  }
};

function open() {
  win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 640,
    minHeight: 360,
    fullscreen: !arg('window') && wide(),
    backgroundColor: '#000000',
    title: 'Pitch',
    show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, devTools: !app.isPackaged },
  });
  win.once('ready-to-show', () => win.show());
  win.on('page-title-updated', (e) => e.preventDefault());
  const note = () => fs.writeFile(keep, JSON.stringify({ full: win.isFullScreen() }), () => {});
  win.on('enter-full-screen', note);
  win.on('leave-full-screen', note);
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown' || i.isAutoRepeat) return;
    if (i.key === 'F11' || (i.key === 'Enter' && i.alt)) {
      win.setFullScreen(!win.isFullScreen());
      e.preventDefault();
    }
  });
  // the one place the game may lead to is the shop, and that opens in Steam or the browser, never in this window
  win.webContents.setWindowOpenHandler(({ url }) => {
    const shop = /^https:\/\/store\.steampowered\.com\/app\/(\d+)/.exec(url);
    if (shop) shell.openExternal(`steam://store/${shop[1]}`).catch(() => shell.openExternal(url));
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => url.startsWith('pitch://game/') || e.preventDefault());
  win.webContents.on('render-process-gone', (_, d) => d.reason !== 'clean-exit' && win.loadURL(HOME));
  win.loadURL(HOME);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('pitch', async (q) => {
    const u = new URL(q.url);
    const f = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (u.host !== 'game' || !f.startsWith(ROOT + path.sep)) return new Response(null, { status: 403 });
    try {
      const r = await net.fetch(pathToFileURL(f).href);
      const kind = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' }[path.extname(f)] || 'application/octet-stream';
      return new Response(r.body, { headers: { 'content-type': kind, 'cache-control': 'no-store' } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  // the mouse, and the whole screen: nothing else is ever asked for, nothing else is given
  const may = new Set(['pointerLock', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_, what, done) => done(may.has(what)));
  session.defaultSession.setPermissionCheckHandler((_, what) => may.has(what));
  ipcMain.on('quit', () => app.quit());
  open();
});
app.on('window-all-closed', () => app.quit());
