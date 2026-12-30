'use strict';
// Basit JSON kalıcı depolama (ayarlar, indirme geçmişi, dönüştürme geçmişi).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class JsonStore {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), `${name}.json`);
    this.defaults = defaults;
    this.data = this._load();
    this._timer = null;
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(this.defaults)) return Array.isArray(parsed) ? parsed : [];
      return { ...this.defaults, ...parsed };
    } catch {
      return Array.isArray(this.defaults) ? [] : { ...this.defaults };
    }
  }

  save(immediate = false) {
    clearTimeout(this._timer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
        fs.renameSync(tmp, this.file);
      } catch (err) {
        console.error('Store write failed:', this.file, err);
      }
    };
    if (immediate) write();
    else this._timer = setTimeout(write, 400);
  }
}

function defaultSettings() {
  const downloads = app.getPath('downloads');
  return {
    language: 'tr',
    theme: 'dark',
    outputDir: path.join(downloads, 'Control Downloader'),
    convertDir: '',
    convPreset: 'mp4',
    convHeight: '',
    convBitrate: '192',
    maxConcurrent: 3,
    fragments: 4,
    speedLimit: '',
    mode: 'video',
    videoFormat: 'mp4',
    videoQuality: '1080',
    audioFormat: 'mp3',
    audioBitrate: '320',
    subtitles: false,
    subtitleLangs: 'tr,en',
    embedThumbnail: true,
    embedMetadata: true,
    playlistSubfolder: true,
    cookiesBrowser: '',
    proxy: '',
    notifications: true,
    clipboardWatch: false,
    autoUpdate: true,
    vault: null
  };
}

module.exports = { JsonStore, defaultSettings };
