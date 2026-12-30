'use strict';
const path = require('path');
const fs = require('fs');
const {
  app, BrowserWindow, ipcMain, dialog, shell, clipboard, Notification, nativeTheme, Menu, session
} = require('electron');
const { JsonStore, defaultSettings } = require('./store');
const bins = require('./binaries');
const { DownloadManager } = require('./downloader');
const { ConvertManager } = require('./converter');
const { Vault } = require('./vault');
const { AppUpdater } = require('./updater');
const { uniquePath, ensureDir } = require('./utils');

const APP_NAME = 'Control Downloader';
const isMac = process.platform === 'darwin';
const ROOT = path.join(__dirname, '..', '..');
const ICON = path.join(ROOT, 'build', 'icon.png');

app.setName(APP_NAME);
// Geliştirme/test için ayrı veri klasörü: CD_USER_DATA=... npm start
if (process.env.CD_USER_DATA) app.setPath('userData', process.env.CD_USER_DATA);
if (process.platform === 'win32') app.setAppUserModelId('com.control.downloader');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let settings;
let dl;
let conv;
let vault;
let updater;
let binState = { status: 'pending', step: null, progress: 0, error: null, ytdlp: null };
let clipTimer = null;
let lastClip = '';

const T = {
  tr: { conv: 'Dönüştürme tamamlandı' },
  en: { conv: 'Conversion complete' }
};
const tr = (k) => (T[settings?.data.language] || T.tr)[k];

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// ------------------------------------------------------------------ tema
function resolvedTheme() {
  const t = settings.data.theme;
  if (t === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return t === 'light' ? 'light' : 'dark';
}

function overlayFor(theme) {
  return theme === 'light'
    ? { color: '#f6f7fb', symbolColor: '#1b1e2b', height: 46 }
    : { color: '#0d0f16', symbolColor: '#e7e9f3', height: 46 };
}

function applyTheme() {
  const theme = resolvedTheme();
  if (win && !isMac) {
    try {
      win.setTitleBarOverlay(overlayFor(theme));
    } catch {
      /* desteklenmiyor */
    }
  }
  if (win) win.setBackgroundColor(theme === 'light' ? '#f6f7fb' : '#0d0f16');
  send('theme', theme);
}

// ------------------------------------------------------------------ pencere
function createWindow() {
  const theme = resolvedTheme();
  win = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    title: APP_NAME,
    icon: ICON,
    show: false,
    backgroundColor: theme === 'light' ? '#f6f7fb' : '#0d0f16',
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 16 } } : { titleBarOverlay: overlayFor(theme) }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      spellcheck: false
    }
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    win = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
}

// Dahili tarayıcı (webview) güvenliği ve davranışı
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    if (params.src && !/^(https?:|about:blank)/i.test(params.src)) event.preventDefault();
  });
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) contents.loadURL(url);
      return { action: 'deny' };
    });
  } else if (contents.getType() === 'window') {
    contents.on('will-navigate', (event, url) => {
      if (!url.startsWith('file:')) event.preventDefault();
    });
  }
});

function setupBrowserSession() {
  const ses = session.fromPartition('persist:browser');
  const chromeVer = process.versions.chrome;
  const platformUA = process.platform === 'win32'
    ? 'Windows NT 10.0; Win64; x64'
    : isMac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  ses.setUserAgent(`Mozilla/5.0 (${platformUA}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`);
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'));
  ses.on('will-download', (_e, item) => {
    const dir = settings.data.outputDir;
    ensureDir(dir);
    item.setSavePath(uniquePath(path.join(dir, item.getFilename())));
    item.once('done', (_ev, state) => {
      if (state === 'completed') send('toast', { kind: 'ok', key: 'browserFileSaved', arg: item.getFilename() });
    });
  });
}

// ------------------------------------------------------------------ ikililer
async function prepareBinaries() {
  binState = { status: 'pending', step: null, progress: 0, error: null, ytdlp: null };
  send('bin:status', binState);
  try {
    await bins.ensureBinaries((s) => {
      binState = { ...binState, ...s };
      send('bin:status', binState);
    });
    binState = { ...binState, status: 'ready', step: null, progress: 1, ytdlp: await bins.ytdlpVersion() };
    dl.setReady(true);
  } catch (err) {
    binState = { ...binState, status: 'error', error: err.message };
  }
  send('bin:status', binState);
}

// ------------------------------------------------------------------ pano takibi
const URL_RE = /^https?:\/\/[^\s]+$/i;
function setupClipboardWatch() {
  clearInterval(clipTimer);
  if (!settings.data.clipboardWatch) return;
  lastClip = clipboard.readText().trim();
  clipTimer = setInterval(() => {
    const text = clipboard.readText().trim();
    if (text === lastClip) return;
    lastClip = text;
    if (URL_RE.test(text) && text.length < 2048) send('clipboard:url', text);
  }, 1200);
}

// ------------------------------------------------------------------ görev çubuğu ilerlemesi
let progressTimer = null;
function updateTaskbar() {
  if (progressTimer) return;
  progressTimer = setTimeout(() => {
    progressTimer = null;
    if (!win) return;
    const p = dl.overallProgress();
    win.setProgressBar(p < 0 ? -1 : Math.max(0.01, p));
  }, 500);
}

function notify(title, body, onClick) {
  if (!settings.data.notifications || !Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: false });
  n.on('click', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    onClick && onClick();
  });
  n.show();
}

// ------------------------------------------------------------------ IPC
function registerIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));

  h('app:init', () => ({
    settings: publicSettings(),
    downloads: dl.list(),
    conversions: conv.list(),
    bin: binState,
    update: updater.state,
    vault: vault.status(),
    theme: resolvedTheme(),
    platform: process.platform,
    version: app.getVersion(),
    versions: { electron: process.versions.electron, chrome: process.versions.chrome }
  }));

  h('settings:set', (patch) => {
    const allowed = Object.keys(defaultSettings()).filter((k) => k !== 'vault');
    for (const [k, v] of Object.entries(patch || {})) if (allowed.includes(k)) settings.data[k] = v;
    settings.save();
    if ('theme' in patch) applyTheme();
    if ('clipboardWatch' in patch) setupClipboardWatch();
    if ('maxConcurrent' in patch) dl._pump();
    return publicSettings();
  });

  h('bin:retry', () => prepareBinaries());
  h('bin:update', async () => {
    const r = await bins.updateYtdlp();
    binState = { ...binState, ytdlp: r.version };
    send('bin:status', binState);
    return r;
  });

  h('update:check', () => updater.check());
  h('update:install', () => updater.install());

  h('dl:analyze', (url) => dl.analyze(url));
  h('dl:add', (entries, opts) => dl.add(entries, opts));
  h('dl:pause', (id) => dl.pause(id));
  h('dl:resume', (id) => dl.resume(id));
  h('dl:retry', (id) => dl.retry(id));
  h('dl:cancel', (id) => dl.cancel(id));
  h('dl:remove', (id, deleteFile) => dl.remove(id, deleteFile));
  h('dl:pauseAll', () => dl.pauseAll());
  h('dl:resumeAll', () => dl.resumeAll());
  h('dl:clearFinished', () => dl.clearFinished());
  h('dl:clearActive', (statuses) => dl.clearActive(statuses));
  h('dl:toVault', (id) => {
    const it = dl.list().find((x) => x.id === id);
    if (!it || !it.filePath) throw new Error('NOT_FOUND');
    vault.importFromDownload(it.filePath);
    dl.forget(id);
    return true;
  });

  h('conv:add', (files) => conv.addFiles(files));
  h('conv:start', (ids, opts) => conv.start(ids, opts));
  h('conv:cancel', (id) => conv.cancel(id));
  h('conv:remove', (id) => conv.remove(id));
  h('conv:clearFinished', () => conv.clearFinished());
  h('conv:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media', extensions: ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', '3gp', '3g2', 'mpeg', 'mpg', 'ts', 'vob', 'f4v', 'rmvb', 'asf', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma', 'aiff', 'aif', 'ac3', 'amr', 'mka', 'ape', 'caf'] },
        { name: '*', extensions: ['*'] }
      ]
    });
    return r.canceled ? [] : conv.addFiles(r.filePaths);
  });

  h('vault:status', () => vault.status());
  h('vault:setPassword', (pw, old) => vault.setPassword(pw, old));
  h('vault:unlock', (pw) => vault.unlock(pw));
  h('vault:lock', () => vault.lock());
  h('vault:reset', () => vault.reset());
  h('vault:list', () => vault.list());
  h('vault:open', (rel) => vault.open(rel));
  h('vault:remove', (rel) => vault.remove(rel));
  h('vault:export', (rel) => vault.exportFile(rel, settings.data.outputDir));
  h('vault:import', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : vault.importFiles(r.filePaths);
  });
  h('vault:importPaths', (paths) => vault.importFiles(paths));

  h('shell:open', (p) => shell.openPath(p));
  h('shell:show', (p) => {
    if (p && fs.existsSync(p)) shell.showItemInFolder(p);
    else return 'NOT_FOUND';
  });
  h('shell:openDir', (p) => {
    ensureDir(p);
    return shell.openPath(p);
  });
  h('shell:external', (url) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  h('shell:exists', (p) => !!p && fs.existsSync(p));
  h('dialog:pickFolder', async (current) => {
    const r = await dialog.showOpenDialog(win, { defaultPath: current || undefined, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  h('clipboard:read', () => clipboard.readText());
}

function publicSettings() {
  const { vault: _v, ...rest } = settings.data;
  return rest;
}

// ------------------------------------------------------------------ başlangıç
app.whenReady().then(() => {
  if (!isMac) Menu.setApplicationMenu(null);
  settings = new JsonStore('settings', defaultSettings());
  vault = new Vault(settings);
  dl = new DownloadManager({
    settings,
    history: new JsonStore('downloads', []),
    vaultDir: vault.dir()
  });
  conv = new ConvertManager({ settings, history: new JsonStore('conversions', []) });

  dl.on('update', (it) => {
    send('dl:update', it);
    updateTaskbar();
  });
  dl.on('removed', (id) => {
    send('dl:removed', id);
    updateTaskbar();
  });
  dl.on('removedMany', (ids) => {
    send('dl:removedMany', ids);
    updateTaskbar();
  });
  // İndirme bitişlerinde masaüstü bildirimi gösterilmez (çok sayıda indirmede rahatsız ediyor).
  conv.on('update', (it) => send('conv:update', it));
  conv.on('removed', (id) => send('conv:removed', id));
  conv.on('finished', (it) => notify(tr('conv'), path.basename(it.output || it.name), () => send('nav', 'converter')));

  updater = new AppUpdater({
    isAuto: () => settings.data.autoUpdate,
    isBusy: () => dl.overallProgress() >= 0 || conv.list().some((it) => ['queued', 'converting'].includes(it.status))
  });
  updater.on('status', (s) => send('update:status', s));

  nativeTheme.on('updated', () => {
    if (settings.data.theme === 'system') applyTheme();
  });

  registerIpc();
  setupBrowserSession();
  createWindow();
  setupClipboardWatch();
  prepareBinaries();
  updater.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('before-quit', () => {
  clearInterval(clipTimer);
  dl && dl.shutdown();
  conv && conv.shutdown();
  settings && settings.save(true);
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
