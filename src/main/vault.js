'use strict';
// Gizli klasör: şifreyle korunan, uygulama içinden erişilen özel bir klasör.
// Not: Dosyalar diske şifrelenmeden yazılır; koruma uygulama düzeyindedir (klasör gizlenir).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const { WORK_PREFIX, uniquePath, moveFile, ensureDir } = require('./utils');

class Vault {
  constructor(settings) {
    this.settings = settings;
    this.unlocked = false;
  }

  dir() {
    const d = path.join(app.getPath('userData'), 'vault');
    if (!fs.existsSync(d)) {
      fs.mkdirSync(d, { recursive: true });
      if (process.platform === 'win32') {
        try {
          spawn('attrib', ['+h', d], { windowsHide: true });
        } catch {
          /* yoksay */
        }
      }
    }
    return d;
  }

  status() {
    return { hasPassword: !!this.settings.data.vault, unlocked: this.unlocked };
  }

  _hash(pw, salt) {
    return crypto.scryptSync(String(pw), salt, 64).toString('hex');
  }

  _verify(pw) {
    const v = this.settings.data.vault;
    if (!v) return false;
    const h = Buffer.from(this._hash(pw, Buffer.from(v.salt, 'hex')), 'hex');
    const ref = Buffer.from(v.hash, 'hex');
    return h.length === ref.length && crypto.timingSafeEqual(h, ref);
  }

  setPassword(newPw, oldPw) {
    if (!newPw || String(newPw).length < 4) throw new Error('PW_SHORT');
    if (this.settings.data.vault && !this._verify(oldPw)) throw new Error('PW_WRONG');
    const salt = crypto.randomBytes(16);
    this.settings.data.vault = { salt: salt.toString('hex'), hash: this._hash(newPw, salt) };
    this.settings.save(true);
    this.unlocked = true;
    return this.status();
  }

  unlock(pw) {
    if (!this._verify(pw)) throw new Error('PW_WRONG');
    this.unlocked = true;
    return this.status();
  }

  lock() {
    this.unlocked = false;
    return this.status();
  }

  // Şifre unutulduysa: tüm gizli dosyalar silinir ve şifre kaldırılır.
  reset() {
    const d = this.dir();
    for (const f of fs.readdirSync(d)) {
      try {
        fs.rmSync(path.join(d, f), { recursive: true, force: true });
      } catch {
        /* yoksay */
      }
    }
    this.settings.data.vault = null;
    this.settings.save(true);
    this.unlocked = false;
    return this.status();
  }

  _guard() {
    if (!this.unlocked) throw new Error('LOCKED');
  }

  _resolve(rel) {
    const base = this.dir();
    const full = path.resolve(base, rel);
    if (!full.startsWith(path.resolve(base) + path.sep)) throw new Error('BAD_PATH');
    return full;
  }

  list() {
    this._guard();
    const base = this.dir();
    const out = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (!ent.name.startsWith(WORK_PREFIX)) walk(full);
        } else if (!/\.(part|ytdl|download)$|\.part-Frag/i.test(ent.name)) {
          const st = fs.statSync(full);
          out.push({ rel: path.relative(base, full), name: ent.name, size: st.size, mtime: st.mtimeMs });
        }
      }
    };
    walk(base);
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  importFiles(files) {
    this._guard();
    const moved = [];
    for (const f of files) {
      if (!f || !fs.existsSync(f)) continue;
      const dest = uniquePath(path.join(this.dir(), path.basename(f)));
      moveFile(f, dest);
      moved.push(dest);
    }
    return moved;
  }

  // Kilitli olsa bile indirme listesinden "Gizliye taşı" kullanılabilir.
  importFromDownload(file) {
    if (!file || !fs.existsSync(file)) throw new Error('NOT_FOUND');
    const dest = uniquePath(path.join(this.dir(), path.basename(file)));
    moveFile(file, dest);
    return dest;
  }

  exportFile(rel, destDir) {
    this._guard();
    const src = this._resolve(rel);
    ensureDir(destDir);
    const dest = uniquePath(path.join(destDir, path.basename(src)));
    moveFile(src, dest);
    return dest;
  }

  remove(rel) {
    this._guard();
    fs.rmSync(this._resolve(rel), { force: true });
  }

  open(rel) {
    this._guard();
    return shell.openPath(this._resolve(rel));
  }
}

module.exports = { Vault };
