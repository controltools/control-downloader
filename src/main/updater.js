'use strict';
// Uygulamanın kendini güncellemesi (GitHub Releases, electron-updater).
// - Kurulu sürüm: yeni sürümü arka planda indirir; düğmeye basınca ya da uygulama kapanınca kurulur.
//   İndirilen dosyanın SHA-512 özeti latest.yml ile karşılaştırılır.
// - Taşınabilir sürüm kendi dosyasını değiştiremez: yalnızca yeni sürüm olduğunu haber verir.
const { EventEmitter } = require('events');
const { app } = require('electron');

const PAGE = 'https://github.com/controltools/control-downloader/releases/latest';
const FIRST_CHECK = 15 * 1000;
const EVERY = 6 * 60 * 60 * 1000;

class AppUpdater extends EventEmitter {
  /** isAuto: kendiliğinden bakılsın mı; isBusy: indirme ya da dönüştürme sürüyor mu */
  constructor({ isAuto, isBusy }) {
    super();
    this.isAuto = isAuto;
    this.isBusy = isBusy;
    this.portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
    this.state = { status: 'idle', version: null, percent: 0, portable: this.portable, page: PAGE };
    this.engine = null;
  }

  _set(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('status', this.state);
  }

  start() {
    if (!app.isPackaged || process.platform !== 'win32') return this._set({ status: 'off' });
    try {
      this.engine = require('electron-updater').autoUpdater;
    } catch {
      return this._set({ status: 'off' });
    }
    const u = this.engine;
    u.logger = null;
    u.autoDownload = !this.portable;
    u.autoInstallOnAppQuit = !this.portable;
    // Deneme: CD_UPDATE_TEST=<port> yalnızca bu bilgisayardaki bir sunucuya bakar.
    const port = Number(process.env.CD_UPDATE_TEST);
    if (port > 0 && port < 65536) u.setFeedURL({ provider: 'generic', url: `http://127.0.0.1:${port}/` });

    u.on('update-not-available', () => this._set({ status: 'latest', version: null }));
    u.on('update-available', (i) => this._set({ status: this.portable ? 'available' : 'downloading', version: i.version, percent: 0 }));
    u.on('download-progress', (p) => {
      const percent = Math.round(p.percent || 0);
      if (percent !== this.state.percent) this._set({ percent });
    });
    u.on('update-downloaded', (i) => this._set({ status: 'ready', version: i.version, percent: 100 }));
    // Hata sessizce ayarlarda görünür; sonraki denetimde yeniden denenir.
    u.on('error', () => this._set({ status: 'error' }));

    setTimeout(() => this.isAuto() && this.check(), FIRST_CHECK).unref();
    setInterval(() => this.isAuto() && this.check(), EVERY).unref();
  }

  async check() {
    if (!this.engine) return this.state;
    if (['checking', 'downloading', 'ready'].includes(this.state.status)) return this.state;
    this._set({ status: 'checking' });
    try {
      const r = await this.engine.checkForUpdates();
      r?.downloadPromise?.catch(() => {}); // 'error' olayı zaten durumu yazar
    } catch {
      this._set({ status: 'error' });
    }
    return this.state;
  }

  /** İndirme ya da dönüştürme sürerken kurmaz. */
  install() {
    if (!this.engine || this.state.status !== 'ready') return 'NOT_READY';
    if (this.isBusy()) return 'BUSY';
    setImmediate(() => this.engine.quitAndInstall(true, true));
    return 'OK';
  }
}

module.exports = { AppUpdater };
