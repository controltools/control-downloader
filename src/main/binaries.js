'use strict';
// yt-dlp / ffmpeg / ffprobe ikili dosyalarını yönetir.
// - ffmpeg & ffprobe: npm paketleriyle gelir, ilk açılışta kullanıcı klasörüne kopyalanır
//   (yt-dlp ikisini aynı klasörde bulmak ister).
// - yt-dlp: ilk açılışta resmi GitHub sürümünden indirilir, "Güncelle" ile kendini günceller.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const { app } = require('electron');

const isWin = process.platform === 'win32';
const exe = (name) => (isWin ? `${name}.exe` : name);

function unpacked(p) {
  return p ? p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`) : p;
}

function binDir() {
  return path.join(app.getPath('userData'), 'bin');
}
const ytdlpPath = () => path.join(binDir(), exe('yt-dlp'));
const ffmpegPath = () => path.join(binDir(), exe('ffmpeg'));
const ffprobePath = () => path.join(binDir(), exe('ffprobe'));

function ytdlpAsset() {
  if (isWin) return 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  return process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
}

// yt-dlp'nin YouTube için ihtiyaç duyduğu JS çalıştırıcısı olarak Electron'un kendisini
// (ELECTRON_RUN_AS_NODE=1 ile Node modunda) kullanıyoruz. Ek indirme gerekmez.
function jsRuntimeArgs() {
  return ['--no-js-runtimes', '--js-runtimes', `node:${process.execPath}`];
}

function childEnv() {
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1'
  };
}

function copyIfNeeded(src, dest) {
  if (!src || !fs.existsSync(src)) throw new Error(`Bulunamadı: ${src}`);
  const srcSize = fs.statSync(src).size;
  if (fs.existsSync(dest) && fs.statSync(dest).size === srcSize) return;
  fs.copyFileSync(src, dest);
  if (!isWin) fs.chmodSync(dest, 0o755);
}

function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('Çok fazla yönlendirme'));
    const req = https.get(url, { headers: { 'User-Agent': 'ControlDownloader' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(download(next, dest, onProgress, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const total = Number(res.headers['content-length']) || 0;
      let got = 0;
      const tmp = `${dest}.download`;
      const out = fs.createWriteStream(tmp);
      res.on('data', (chunk) => {
        got += chunk.length;
        if (total && onProgress) onProgress(got / total);
      });
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          try {
            fs.renameSync(tmp, dest);
            if (!isWin) fs.chmodSync(dest, 0o755);
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('Zaman aşımı')));
  });
}

async function ensureBinaries(onStatus = () => {}) {
  fs.mkdirSync(binDir(), { recursive: true });

  onStatus({ step: 'ffmpeg', progress: 0 });
  copyIfNeeded(unpacked(require('ffmpeg-static')), ffmpegPath());
  copyIfNeeded(unpacked(require('ffprobe-static').path), ffprobePath());
  onStatus({ step: 'ffmpeg', progress: 1 });

  if (!fs.existsSync(ytdlpPath())) {
    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpAsset()}`;
    onStatus({ step: 'yt-dlp', progress: 0 });
    await download(url, ytdlpPath(), (p) => onStatus({ step: 'yt-dlp', progress: p }));
    onStatus({ step: 'yt-dlp', progress: 1 });
  }
}

function run(file, args, timeout = 120000) {
  return new Promise((resolve) => {
    execFile(file, args, { env: childEnv(), timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

async function ytdlpVersion() {
  if (!fs.existsSync(ytdlpPath())) return null;
  const r = await run(ytdlpPath(), ['--version'], 30000);
  return r.error ? null : r.stdout.trim();
}

async function updateYtdlp() {
  const r = await run(ytdlpPath(), ['-U'], 180000);
  const text = `${r.stdout}\n${r.stderr}`.trim();
  return { ok: !r.error, output: text, version: await ytdlpVersion() };
}

module.exports = {
  binDir,
  ytdlpPath,
  ffmpegPath,
  ffprobePath,
  ensureBinaries,
  ytdlpVersion,
  updateYtdlp,
  jsRuntimeArgs,
  childEnv,
  run
};
