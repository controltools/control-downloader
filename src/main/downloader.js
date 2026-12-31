'use strict';
// İndirme kuyruğu: yt-dlp süreçlerini başlatır, ilerlemeyi ayrıştırır, duraklat/devam/iptal yönetir.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const bins = require('./binaries');
const { WORK_PREFIX, uid, killTree, lineReader, num, parseTime, safeName, ensureDir, uniquePath, moveFile } = require('./utils');

const isWin = process.platform === 'win32';

const VIDEO_FORMATS = ['mp4', 'mkv', 'webm', 'mov', 'avi'];
const AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'];
const ACTIVE = new Set(['fetching', 'queued', 'downloading', 'processing']);
const RUNNING = new Set(['downloading', 'processing']);

const PROGRESS_TPL =
  'download:DLP|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|' +
  '%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s';
const PP_TPL = 'postprocess:DLPP|%(progress.postprocessor)s|%(progress.status)s';

function pickThumb(e) {
  if (!e) return null;
  const ie = String(e.ie_key || e.extractor_key || '').toLowerCase();
  if (ie.startsWith('youtube') && e.id && /^[\w-]{11}$/.test(e.id)) {
    return `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`;
  }
  if (e.thumbnail) return e.thumbnail;
  const list = Array.isArray(e.thumbnails) ? e.thumbnails.filter((t) => t && t.url) : [];
  if (!list.length) return null;
  // Liste görünümü için orta boy bir küçük resim seç.
  const mid = list.find((t) => t.width && t.width >= 300 && t.width <= 720);
  return (mid || list[list.length - 1]).url;
}

function normalizeInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    // YouTube kanal kök adresi -> "Videolar" sekmesi (aksi halde sekme listesi döner).
    try {
      const u = new URL(raw);
      if (/(^|\.)youtube\.com$/i.test(u.hostname)) {
        const p = u.pathname.replace(/\/+$/, '');
        if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)$/i.test(p)) {
          u.pathname = `${p}/videos`;
          return { target: u.toString(), search: false };
        }
      }
    } catch {
      /* geçersiz URL: yt-dlp'ye bırak */
    }
    return { target: raw, search: false };
  }
  if (/^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(raw) && !/\s/.test(raw)) {
    return { target: `https://${raw}`, search: false };
  }
  return { target: `ytsearch25:${raw}`, search: true, query: raw };
}

class DownloadManager extends EventEmitter {
  constructor({ settings, history, vaultDir }) {
    super();
    this.settings = settings; // JsonStore
    this.history = history; // JsonStore (array)
    this.vaultDir = vaultDir;
    this.procs = new Map();
    this.ready = false;
    this.items = (history.data || []).map((it) => {
      if (ACTIVE.has(it.status) || it.status === 'processing') {
        return { ...it, status: it.status === 'fetching' ? 'error' : 'paused', speed: null, eta: null };
      }
      return it;
    });
    this.items = this.items.filter((it) => !(it.private && it.status === 'done'));
    this.items.forEach((it) => it.workDir || this._adoptLegacy(it));
    this._persist();
  }

  get s() {
    return this.settings.data;
  }

  setReady(v) {
    this.ready = v;
    if (v) this._pump();
  }

  list() {
    return this.items.map((it) => this._public(it));
  }

  _public(it) {
    const out = {};
    for (const [k, v] of Object.entries(it)) if (!k.startsWith('_')) out[k] = v;
    return out;
  }

  _find(id) {
    return this.items.find((it) => it.id === id);
  }

  _persist(immediate = false) {
    // Gizli tamamlanan indirmeler geçmişe yazılmaz.
    const keep = this.items.filter((it) => !(it.private && it.status === 'done'));
    let doneCount = 0;
    const trimmed = keep.filter((it) => it.status !== 'done' || ++doneCount <= 1500);
    this.history.data = trimmed.map((it) => this._public(it));
    this.history.save(immediate);
  }

  _emit(item, force = false) {
    const now = Date.now();
    if (!force && item._lastEmit && now - item._lastEmit < 250) {
      if (!item._pendingEmit) {
        item._pendingEmit = setTimeout(() => {
          item._pendingEmit = null;
          item._lastEmit = Date.now();
          this.emit('update', this._public(item));
        }, 260);
      }
      return;
    }
    clearTimeout(item._pendingEmit);
    item._pendingEmit = null;
    item._lastEmit = now;
    this.emit('update', this._public(item));
  }

  _netArgs() {
    const a = [];
    if (this.s.proxy) a.push('--proxy', this.s.proxy);
    if (this.s.cookiesBrowser) a.push('--cookies-from-browser', this.s.cookiesBrowser);
    return a;
  }

  // ---------------------------------------------------------------- analiz
  analyze(input) {
    const norm = normalizeInput(input);
    if (!norm) return Promise.reject(new Error('EMPTY'));
    const args = [
      ...bins.jsRuntimeArgs(),
      '--encoding', 'utf-8',
      '--ffmpeg-location', bins.binDir(),
      '-J', '--flat-playlist', '--no-warnings',
      ...this._netArgs(),
      '--', norm.target
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(bins.ytdlpPath(), args, { env: bins.childEnv(), windowsHide: true, detached: !isWin });
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      const timer = setTimeout(() => {
        killTree(child);
        reject(new Error('Zaman aşımı (90 sn). Bağlantınızı kontrol edin.'));
      }, 90000);
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 || !out.trim()) {
          const msg = (err.match(/ERROR:\s*(.+)/g) || []).pop();
          return reject(new Error(msg ? msg.replace(/^ERROR:\s*/, '') : err.trim().split('\n').pop() || `yt-dlp çıkış kodu ${code}`));
        }
        let info;
        try {
          info = JSON.parse(out);
        } catch {
          return reject(new Error('yt-dlp çıktısı okunamadı'));
        }
        resolve(this._summarize(info, norm));
      });
    });
  }

  _summarize(info, norm) {
    if (info._type === 'playlist' || Array.isArray(info.entries)) {
      const entries = (info.entries || [])
        .filter(Boolean)
        .map((e) => {
          let url = e.webpage_url || (typeof e.url === 'string' && /^https?:/i.test(e.url) ? e.url : null);
          if (!url && e.id && String(e.ie_key || '').toLowerCase().startsWith('youtube')) {
            url = `https://www.youtube.com/watch?v=${e.id}`;
          }
          return {
            url,
            title: e.title || e.id || url,
            duration: num(e.duration),
            thumbnail: pickThumb(e),
            uploader: e.uploader || e.channel || null,
            isList: e._type === 'playlist' || /Tab$|Playlist$/i.test(String(e.ie_key || ''))
          };
        })
        .filter((e) => e.url);
      return {
        type: norm.search ? 'search' : 'playlist',
        title: norm.search ? norm.query : info.title || info.id || 'Playlist',
        uploader: info.uploader || info.channel || null,
        url: info.webpage_url || norm.target,
        extractor: info.extractor_key || info.ie_key || null,
        entries
      };
    }
    const heights = [...new Set((info.formats || []).map((f) => f.height).filter((h) => h && h > 0))].sort((a, b) => b - a);
    return {
      type: 'video',
      url: info.webpage_url || info.original_url || norm.target,
      title: info.title || info.id,
      thumbnail: pickThumb(info),
      duration: num(info.duration),
      uploader: info.uploader || info.channel || null,
      extractor: info.extractor_key || null,
      heights,
      isLive: !!info.is_live
    };
  }

  // ---------------------------------------------------------------- ekleme
  add(entries, opts) {
    const created = [];
    const baseDir = opts.private ? this.vaultDir : this.s.outputDir;
    const sub = opts.playlistTitle && this.s.playlistSubfolder ? safeName(opts.playlistTitle) : '';
    for (const e of entries) {
      if (!e || !e.url) continue;
      const id = uid();
      const item = {
        id,
        url: e.url,
        title: e.title || e.url,
        thumbnail: e.thumbnail || null,
        duration: e.duration || null,
        extractor: e.extractor || null,
        mode: opts.mode === 'audio' ? 'audio' : 'video',
        format: opts.format,
        quality: opts.quality,
        bitrate: opts.bitrate,
        subtitles: !!opts.subtitles && opts.mode !== 'audio',
        cut: opts.cut && (opts.cut.start || opts.cut.end) ? { start: opts.cut.start || '', end: opts.cut.end || '' } : null,
        private: !!opts.private,
        playlistTitle: opts.playlistTitle || null,
        outDir: sub ? path.join(baseDir, sub) : baseDir,
        workDir: path.join(baseDir, WORK_PREFIX + id),
        status: 'queued',
        progress: 0,
        phase: 0,
        speed: null,
        eta: null,
        downloaded: null,
        total: null,
        filePath: null,
        fileSize: null,
        error: null,
        createdAt: Date.now(),
        finishedAt: null
      };
      this.items.unshift(item);
      created.push(item);
      this._emit(item, true);
    }
    this._persist();
    this._pump();
    return created.map((it) => this._public(it));
  }

  // ---------------------------------------------------------------- kontrol
  pause(id) {
    const it = this._find(id);
    if (!it) return;
    if (this.procs.has(id)) {
      it._stopReason = 'pause';
      killTree(this.procs.get(id));
    } else if (it.status === 'queued') {
      it.status = 'paused';
      this._emit(it, true);
      this._persist();
    }
  }

  resume(id) {
    const it = this._find(id);
    if (!it || !['paused', 'error', 'canceled'].includes(it.status)) return;
    it.status = 'queued';
    it.error = null;
    it.speed = null;
    it.eta = null;
    this._emit(it, true);
    this._persist();
    this._pump();
  }

  retry(id) {
    const it = this._find(id);
    if (!it) return;
    if (it.status === 'done') {
      it.filePath = null;
      it.fileSize = null;
      it.progress = 0;
      it.finishedAt = null;
      it.status = 'paused';
    }
    this.resume(id);
  }

  cancel(id) {
    const it = this._find(id);
    if (!it) return;
    if (this.procs.has(id)) {
      it._stopReason = 'cancel';
      killTree(this.procs.get(id));
    } else if (['queued', 'paused', 'error'].includes(it.status)) {
      it.status = 'canceled';
      this._cleanup(it);
      this._emit(it, true);
      this._persist();
    }
  }

  remove(id, deleteFile = false) {
    const it = this._find(id);
    if (!it) return;
    if (this.procs.has(id)) {
      it._stopReason = 'remove';
      killTree(this.procs.get(id));
    } else {
      this._cleanup(it);
    }
    if (deleteFile && it.filePath) {
      try {
        fs.unlinkSync(it.filePath);
      } catch {
        /* zaten silinmiş olabilir */
      }
    }
    this.items = this.items.filter((x) => x.id !== id);
    this.emit('removed', id);
    this._persist();
  }

  pauseAll() {
    for (const it of this.items) if (ACTIVE.has(it.status) && it.status !== 'fetching') this.pause(it.id);
  }

  resumeAll() {
    for (const it of this.items) if (it.status === 'paused') this.resume(it.id);
  }

  clearFinished() {
    const ids = new Set(this.items.filter((it) => ['done', 'canceled'].includes(it.status)).map((it) => it.id));
    if (!ids.size) return 0;
    this.items = this.items.filter((it) => !ids.has(it.id));
    this.emit('removedMany', [...ids]);
    this._persist();
    return ids.size;
  }

  // "İndiriliyor" listesini toplu temizler: verilen durumdaki öğeleri durdurur, listeden
  // kaldırır ve yarım kalan dosyalarını siler. Tamamlanan indirmelere dokunmaz.
  clearActive(statuses) {
    const all = ['queued', 'downloading', 'processing', 'paused', 'error', 'canceled'];
    const wanted = new Set((Array.isArray(statuses) && statuses.length ? statuses : all).filter((s) => all.includes(s)));
    const targets = this.items.filter((it) => wanted.has(it.status));
    if (!targets.length) return 0;
    const ids = new Set(targets.map((it) => it.id));
    for (const it of targets) {
      const child = this.procs.get(it.id);
      if (child) {
        it._stopReason = 'remove';
        killTree(child);
      } else {
        this._cleanup(it);
      }
    }
    this.items = this.items.filter((it) => !ids.has(it.id));
    this.emit('removedMany', [...ids]);
    this._persist();
    return ids.size;
  }

  // Dosya başka bir yere taşındığında (ör. gizli klasör) kaydı güncelle/kaldır.
  forget(id) {
    this.items = this.items.filter((x) => x.id !== id);
    this.emit('removed', id);
    this._persist();
  }

  shutdown() {
    for (const [id, child] of this.procs) {
      const it = this._find(id);
      if (it) {
        it._stopReason = 'pause';
        it.status = 'paused';
      }
      killTree(child);
    }
    this._persist(true);
  }

  activeCount() {
    return this.items.filter((it) => ACTIVE.has(it.status)).length;
  }

  overallProgress() {
    const running = this.items.filter((it) => RUNNING.has(it.status) || it.status === 'queued');
    if (!running.length) return -1;
    return running.reduce((a, it) => a + (it.progress || 0), 0) / running.length / 100;
  }

  // ---------------------------------------------------------------- çalıştırma
  _pump() {
    if (!this.ready) return;
    const max = Math.max(1, Math.min(10, Number(this.s.maxConcurrent) || 3));
    // Kuyruktakileri eklenme sırasına göre (eskiden yeniye) başlat.
    const queued = this.items.filter((it) => it.status === 'queued').reverse();
    for (const it of queued) {
      if (this.procs.size >= max) break;
      this._start(it);
    }
  }

  _buildArgs(it) {
    const s = this.s;
    const args = [
      ...bins.jsRuntimeArgs(),
      '--encoding', 'utf-8',
      '--ffmpeg-location', bins.binDir(),
      '--newline', '--no-playlist', '--no-mtime', '--progress',
      '--progress-template', PROGRESS_TPL,
      '--progress-template', PP_TPL,
      '--print', 'before_dl:DLMETA|%(.{id,title,thumbnail,duration,extractor_key})j',
      '--print', 'after_move:DLFILE|%(filepath)s',
      '-P', it.workDir,
      '-o', '%(title).150B.%(ext)s',
      '-N', String(Math.max(1, Math.min(16, Number(s.fragments) || 4))),
      '--retries', '10',
      '--fragment-retries', '10',
      ...this._netArgs()
    ];
    if (s.speedLimit && /^\d+(\.\d+)?[KMG]?$/i.test(String(s.speedLimit).trim())) {
      args.push('-r', String(s.speedLimit).trim());
    }

    const embedThumbOk = { mp4: 1, mkv: 1, mov: 1, mp3: 1, m4a: 1, flac: 1, opus: 1, ogg: 1 };
    if (it.mode === 'audio') {
      const fmt = AUDIO_FORMATS.includes(it.format) ? it.format : 'mp3';
      const lossless = fmt === 'wav' || fmt === 'flac';
      args.push('-f', 'ba/b', '-x', '--audio-format', fmt === 'ogg' ? 'vorbis' : fmt);
      args.push('--audio-quality', lossless ? '0' : `${Number(it.bitrate) || 320}K`);
    } else {
      const fmt = VIDEO_FORMATS.includes(it.format) ? it.format : 'mp4';
      const sort = [];
      if (it.quality && it.quality !== 'best') sort.push(`res:${Number(it.quality)}`);
      if (fmt === 'mp4' || fmt === 'mov') sort.push('vcodec:h264', 'acodec:aac');
      if (fmt === 'webm') sort.push('ext:webm:webm');
      args.push('-f', 'bv*+ba/b');
      if (sort.length) args.push('-S', sort.join(','));
      if (fmt === 'mp4') args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');
      else if (fmt === 'mov') args.push('--merge-output-format', 'mov', '--remux-video', 'mov');
      else if (fmt === 'mkv') args.push('--merge-output-format', 'mkv', '--remux-video', 'mkv');
      else if (fmt === 'webm') args.push('--merge-output-format', 'webm/mkv', '--recode-video', 'webm');
      else if (fmt === 'avi') args.push('--merge-output-format', 'mkv', '--recode-video', 'avi');

      if (it.subtitles) {
        const langs = String(s.subtitleLangs || 'tr,en')
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => `${l}.*`)
          .join(',');
        args.push('--write-subs', '--write-auto-subs', '--sub-langs', langs || 'en.*');
        if (fmt === 'avi') args.push('--convert-subs', 'srt');
        else args.push('--embed-subs');
      }
    }

    let cutting = false;
    if (it.cut) {
      const a = parseTime(it.cut.start);
      const b = parseTime(it.cut.end);
      if (a !== null || b !== null) {
        cutting = true;
        args.push('--download-sections', `*${a ?? 0}-${b ?? 'inf'}`, '--force-keyframes-at-cuts');
      }
    }

    // Kesilmiş dosyalarda tam videoya ait bölüm/kapak akışları süreyi yanlış gösterir; atla.
    if (s.embedMetadata) args.push('--embed-metadata', ...(cutting ? ['--no-embed-chapters'] : []));
    if (s.embedThumbnail && embedThumbOk[it.format] && !cutting) args.push('--embed-thumbnail');

    args.push('--', it.url);
    return args;
  }

  _start(it) {
    try {
      ensureDir(it.workDir);
    } catch (err) {
      it.status = 'error';
      it.error = `Klasör oluşturulamadı: ${err.message}`;
      this._emit(it, true);
      return;
    }
    it.status = 'downloading';
    it.phase = 0;
    it.speed = null;
    it.eta = null;
    it.error = null;
    it.ppName = null;
    it.filePath = null;
    it._stopReason = null;

    const child = spawn(bins.ytdlpPath(), this._buildArgs(it), {
      env: bins.childEnv(),
      windowsHide: true,
      detached: !isWin
    });
    this.procs.set(it.id, child);
    this._emit(it, true);

    const errors = [];
    const warnings = [];
    let sawFinished = false;
    let closed = false;
    let outFile = null;

    const onLine = (line) => {
      if (line.startsWith('DLP|')) {
        const [, status, dl, total, est, speed, eta] = line.split('|');
        if (status === 'downloading') {
          if (sawFinished) {
            it.phase += 1;
            sawFinished = false;
          }
          it.status = 'downloading';
          const t = num(total) || num(est);
          const d = num(dl);
          it.downloaded = d;
          it.total = t;
          if (t && d !== null) it.progress = Math.min(100, (d / t) * 100);
          it.speed = num(speed);
          it.eta = num(eta);
          this._emit(it);
        } else if (status === 'finished') {
          sawFinished = true;
          it.progress = 100;
          it.speed = null;
          it.eta = null;
          this._emit(it, true);
        }
      } else if (line.startsWith('DLPP|')) {
        const [, pp, st] = line.split('|');
        if (st === 'started' && pp && pp !== 'MoveFiles') {
          it.status = 'processing';
          it.ppName = pp;
          it.speed = null;
          it.eta = null;
          this._emit(it, true);
        }
      } else if (line.startsWith('DLMETA|')) {
        try {
          const m = JSON.parse(line.slice(7));
          if (m.title) it.title = m.title;
          if (m.thumbnail && !it.thumbnail) it.thumbnail = m.thumbnail;
          if (m.duration) it.duration = m.duration;
          if (m.extractor_key) it.extractor = m.extractor_key;
          this._emit(it, true);
        } catch {
          /* yoksay */
        }
      } else if (line.startsWith('DLFILE|')) {
        outFile = line.slice(7).trim();
      } else if (/^ERROR:/i.test(line)) {
        errors.push(line.replace(/^ERROR:\s*/i, '').trim());
      } else if (/^WARNING:/i.test(line)) {
        warnings.push(line.replace(/^WARNING:\s*/i, '').trim());
      }
    };
    lineReader(child.stdout, onLine);
    lineReader(child.stderr, onLine);

    const finish = (code, spawnErr) => {
      if (closed) return;
      closed = true;
      this.procs.delete(it.id);
      const reason = it._stopReason;
      it._stopReason = null;
      it.speed = null;
      it.eta = null;
      if (reason === 'remove') {
        this._cleanup(it);
        this._pump();
        return;
      }
      let failure = spawnErr && spawnErr.message;
      if (!reason && outFile && fs.existsSync(outFile)) {
        try {
          it.filePath = this._deliver(it, outFile);
        } catch (err) {
          // İnen dosya geçici klasörde kalır; "Tekrar dene" yeniden indirmeden taşır.
          failure = `Dosya hedef klasöre taşınamadı: ${err.message}`;
        }
      }
      if (reason === 'pause') {
        it.status = 'paused';
      } else if (reason === 'cancel') {
        it.status = 'canceled';
        it.progress = 0;
        this._cleanup(it);
      } else if (it.filePath) {
        it.status = 'done';
        it.progress = 100;
        it.finishedAt = Date.now();
        try {
          it.fileSize = fs.statSync(it.filePath).size;
        } catch {
          it.fileSize = null;
        }
        it.warning = errors.length ? errors[errors.length - 1] : null;
        this.emit('finished', this._public(it));
      } else {
        it.status = 'error';
        it.error = failure || errors[errors.length - 1] || warnings[warnings.length - 1] || `yt-dlp çıkış kodu ${code}`;
      }
      this._emit(it, true);
      this._persist();
      if (it.status === 'done' && it.private) {
        // Gizli indirmeler listede kalmaz; yalnızca Gizli klasörde görünür.
        setTimeout(() => this.forget(it.id), 1500);
      }
      this._pump();
    };
    child.on('error', (e) => finish(-1, e));
    child.on('close', (code) => finish(code));
  }

  // Biten dosyayı geçici klasöründen hedefe taşır ve yeni yolunu döndürür. Aynı adlı bir dosya
  // varsa üzerine yazmaz, "ad (1).mp4" olur; altyazı gibi yan dosyalar da videonun adını alır.
  _deliver(it, file) {
    ensureDir(it.outDir);
    const ext = path.extname(file);
    const stem = path.basename(file, ext);
    const dest = uniquePath(path.join(it.outDir, stem + ext));
    moveFile(file, dest);
    try {
      const newStem = path.basename(dest, ext);
      for (const f of fs.readdirSync(it.workDir)) {
        if (!f.startsWith(`${stem}.`) || PARTIAL_RE.test(f.slice(stem.length))) continue;
        moveFile(path.join(it.workDir, f), uniquePath(path.join(it.outDir, newStem + f.slice(stem.length))));
      }
      this._cleanup(it);
    } catch {
      /* video yerinde; yan dosya geçici klasörde kaldı */
    }
    return dest;
  }

  // İndirmenin geçici klasörünü siler. Hedef klasördeki dosyalara hiç dokunmaz.
  _cleanup(it) {
    try {
      fs.rmSync(it.workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* kilitli olabilir */
    }
  }

  // 1.1.0 ve öncesi yarım dosyaları doğrudan hedef klasörde tutuyordu. Kaldığı yerden
  // sürebilmesi için onları indirmenin geçici klasörüne taşır.
  _adoptLegacy(it) {
    it.workDir = path.join(it.outDir, WORK_PREFIX + it.id);
    if (!it.expectedPath || !['paused', 'error'].includes(it.status)) return;
    const dir = path.dirname(it.expectedPath);
    const stem = path.basename(it.expectedPath, path.extname(it.expectedPath));
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.startsWith(stem) || !PARTIAL_RE.test(f.slice(stem.length))) continue;
        ensureDir(it.workDir);
        moveFile(path.join(dir, f), path.join(it.workDir, f));
      }
    } catch {
      /* klasör yok ya da kilitli: baştan iner */
    }
  }
}

// yt-dlp'nin yarım dosyalarının başlıktan sonraki kısmı: .mp4.part, .f251.webm.part-Frag3, .webm.ytdl, .f137.mp4
const PARTIAL_RE = /^(\.[\w-]+)*\.(part(-Frag\d+)?|ytdl)$|^\.f\d{2,}(-\w+)?\.\w+$/i;

module.exports = { DownloadManager, VIDEO_FORMATS, AUDIO_FORMATS };
