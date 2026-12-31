'use strict';
// Testlerin ortak kurulumu. Yalnızca "electron" taklit edilir; yt-dlp ve FFmpeg gerçektir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');
const { execFileSync } = require('child_process');

const isWin = process.platform === 'win32';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-test-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => path.join(root, 'veri') }, shell: {} };
  return load.call(this, request, ...rest);
};

// Yerel test sunucusuna vekil sunucu üzerinden gidilmesin.
for (const k of ['http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY']) delete process.env[k];
process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1';

const bins = require('../src/main/binaries');

/** yt-dlp: YTDLP_PATH, PATH ya da kurulu programın klasörü. Yoksa null. */
function findYtdlp() {
  const name = isWin ? 'yt-dlp.exe' : 'yt-dlp';
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const list = [process.env.YTDLP_PATH, ...dirs.map((d) => path.join(d, name))];
  if (process.env.APPDATA) list.push(path.join(process.env.APPDATA, 'Control Downloader', 'bin', name));
  return list.find((p) => p && fs.existsSync(p)) || null;
}

const ytdlp = findYtdlp();
fs.mkdirSync(bins.binDir(), { recursive: true });
for (const [src, dest] of [
  [require('ffmpeg-static'), bins.ffmpegPath()],
  [require('ffprobe-static').path, bins.ffprobePath()],
  [ytdlp, bins.ytdlpPath()]
]) {
  if (!src) continue;
  fs.copyFileSync(src, dest);
  if (!isWin) fs.chmodSync(dest, 0o755);
}

function ffmpeg(...args) {
  execFileSync(bins.ffmpegPath(), ['-v', 'error', '-y', ...args]);
}

/** Dosyanın süresi (tam saniye) ve boyutları. */
function info(file) {
  const out = execFileSync(bins.ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration:stream=width,height', '-of', 'json', file]);
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.width);
  return { sec: Math.round(Number(j.format.duration)), size: v ? `${v.width}x${v.height}` : null };
}

function tmpDir(name) {
  return fs.mkdtempSync(path.join(root, `${name}-`));
}

/** Diske yazmayan JsonStore. */
function store(data) {
  return { data, save() {} };
}

/** dir klasörünü Range desteğiyle sunar; "/yavas/" altındakiler ~100 KB/sn akar. */
function serve(dir) {
  const server = http.createServer((req, res) => {
    const slow = req.url.startsWith('/yavas/');
    const file = path.join(dir, decodeURIComponent(slow ? req.url.slice(6) : req.url));
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    const size = fs.statSync(file).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Number(m[2]) : size - 1;
    res.writeHead(m ? 206 : 200, {
      'Content-Type': { '.html': 'text/html; charset=utf-8', '.vtt': 'text/vtt' }[path.extname(file)] || 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    });
    if (req.method === 'HEAD') return res.end();
    const body = fs.createReadStream(file, { start, end, highWaterMark: slow ? 10 * 1024 : 64 * 1024 });
    if (!slow) return body.pipe(res);
    body.on('data', (chunk) => {
      res.write(chunk);
      body.pause();
      setTimeout(() => body.resume(), 100);
    });
    body.on('end', () => res.end());
    res.on('close', () => body.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); })
    }));
  });
}

/** Koşul sağlanana kadar bekler. */
async function until(cond, what, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Zaman aşımı: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

module.exports = { ytdlp, ffmpeg, info, tmpDir, store, serve, until };
