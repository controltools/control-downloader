'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Her indirme, bitene kadar hedef klasörün içindeki kendi geçici klasöründe durur: ".cd-<id>"
const WORK_PREFIX = '.cd-';

function uid() {
  return crypto.randomBytes(8).toString('hex');
}

// Süreci ve alt süreçlerini (yt-dlp -> ffmpeg) sonlandırır.
function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      child.kill();
    }
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// Aynı isimde dosya varsa "ad (1).ext" şeklinde yeni bir yol üretir.
function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const dir = path.dirname(p);
  const ext = path.extname(p);
  const base = path.basename(p, ext);
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return p;
}

// Klasörü yoksa oluşturur. Var olan bir sürücü kökünde (ör. D:\) mkdir EPERM verdiği için
// önce varlığı kontrol edilir.
function ensureDir(p) {
  try {
    if (fs.statSync(p).isDirectory()) return;
  } catch {
    /* yok: oluştur */
  }
  fs.mkdirSync(p, { recursive: true });
}

function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

function safeName(name) {
  return String(name || 'playlist')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 120) || 'playlist';
}

// Satır satır akış okuyucu.
function lineReader(stream, onLine) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.search(/\r?\n|\r/)) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + (buf[idx] === '\r' && buf[idx + 1] === '\n' ? 2 : 1));
      if (line.trim()) onLine(line);
    }
  });
  stream.on('end', () => {
    if (buf.trim()) onLine(buf);
  });
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// "1:23", "01:02:03", "83", "83.5" -> saniye
function parseTime(str) {
  if (str === null || str === undefined) return null;
  const s = String(str).trim();
  if (!s) return null;
  const parts = s.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p) || p < 0)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

module.exports = { WORK_PREFIX, uid, killTree, uniquePath, ensureDir, moveFile, safeName, lineReader, num, parseTime, fmtTime };
