'use strict';
// Yerel dosya dönüştürücü (ffmpeg). Video/ses formatları, cihaz ön ayarları, kesme ve çözünürlük.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const bins = require('./binaries');
const { uid, killTree, lineReader, parseTime, uniquePath, ensureDir } = require('./utils');

const isWin = process.platform === 'win32';
const X264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p'];
const X265 = ['-c:v', 'libx265', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p'];
const AAC = (br = 192) => ['-c:a', 'aac', '-b:a', `${br}k`];

const PRESETS = {
  // ---- video
  mp4: { ext: 'mp4', args: [...X264, ...AAC(), '-movflags', '+faststart'] },
  'hevc-mp4': { ext: 'mp4', args: [...X265, '-tag:v', 'hvc1', ...AAC(), '-movflags', '+faststart'] },
  mkv: { ext: 'mkv', args: [...X264, ...AAC()] },
  'hevc-mkv': { ext: 'mkv', args: [...X265, ...AAC()] },
  mov: { ext: 'mov', args: [...X264, ...AAC(), '-movflags', '+faststart'] },
  webm: {
    ext: 'webm',
    args: ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '128k']
  },
  avi: { ext: 'avi', args: ['-c:v', 'mpeg4', '-q:v', '3', '-c:a', 'libmp3lame', '-b:a', '192k'] },
  wmv: { ext: 'wmv', args: ['-c:v', 'wmv2', '-b:v', '4M', '-c:a', 'wmav2', '-b:a', '192k'] },
  flv: { ext: 'flv', args: [...X264, '-c:a', 'aac', '-b:a', '128k', '-ar', '44100'] },
  '3gp': { ext: '3gp', args: ['-c:v', 'libx264', '-profile:v', 'baseline', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2'], maxHeight: 480 },
  gif: { ext: 'gif', gif: true },
  // ---- cihaz ön ayarları
  iphone: { ext: 'mp4', args: ['-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', ...AAC(), '-movflags', '+faststart'], maxHeight: 1080 },
  ipad: { ext: 'mp4', args: ['-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', ...AAC(), '-movflags', '+faststart'], maxHeight: 1440 },
  'android-phone': { ext: 'mp4', args: ['-c:v', 'libx264', '-profile:v', 'main', '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p', ...AAC(160), '-movflags', '+faststart'], maxHeight: 720 },
  'android-tablet': { ext: 'mp4', args: ['-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', ...AAC(), '-movflags', '+faststart'], maxHeight: 1080 },
  // ---- ses
  mp3: { ext: 'mp3', audio: true, codec: ['-c:a', 'libmp3lame'], bitrate: true },
  m4a: { ext: 'm4a', audio: true, codec: ['-c:a', 'aac'], bitrate: true },
  aac: { ext: 'aac', audio: true, codec: ['-c:a', 'aac'], bitrate: true },
  wav: { ext: 'wav', audio: true, codec: ['-c:a', 'pcm_s16le'] },
  flac: { ext: 'flac', audio: true, codec: ['-c:a', 'flac'] },
  ogg: { ext: 'ogg', audio: true, codec: ['-c:a', 'libvorbis'], bitrate: true },
  opus: { ext: 'opus', audio: true, codec: ['-c:a', 'libopus'], bitrate: true },
  aiff: { ext: 'aiff', audio: true, codec: ['-c:a', 'pcm_s16be'] },
  mka: { ext: 'mka', audio: true, codec: ['-c:a', 'flac'] }
};

function probe(file) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,height', '-of', 'json', file];
    const child = spawn(bins.ffprobePath(), args, { windowsHide: true });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve({ duration: null, hasVideo: false, hasAudio: false }));
    child.on('close', () => {
      try {
        const j = JSON.parse(out);
        const streams = j.streams || [];
        const v = streams.find((s) => s.codec_type === 'video');
        resolve({
          duration: Number(j.format && j.format.duration) || null,
          hasVideo: !!v,
          hasAudio: streams.some((s) => s.codec_type === 'audio'),
          height: v ? v.height : null
        });
      } catch {
        resolve({ duration: null, hasVideo: false, hasAudio: false });
      }
    });
  });
}

class ConvertManager extends EventEmitter {
  constructor({ settings, history }) {
    super();
    this.settings = settings;
    this.history = history;
    this.procs = new Map();
    this.items = (history.data || []).map((it) =>
      ['converting', 'queued'].includes(it.status) ? { ...it, status: 'ready', progress: 0 } : it
    );
  }

  list() {
    return this.items.map((it) => this._public(it));
  }

  _public(it) {
    const out = {};
    for (const [k, v] of Object.entries(it)) if (!k.startsWith('_')) out[k] = v;
    return out;
  }

  _persist(immediate = false) {
    this.history.data = this.items.slice(0, 500).map((it) => this._public(it));
    this.history.save(immediate);
  }

  _emit(it, force = false) {
    const now = Date.now();
    if (!force && it._lastEmit && now - it._lastEmit < 250) return;
    it._lastEmit = now;
    this.emit('update', this._public(it));
  }

  addFiles(files) {
    const created = [];
    for (const f of files) {
      if (!f || !fs.existsSync(f)) continue;
      let size = null;
      try {
        size = fs.statSync(f).size;
      } catch {
        /* yoksay */
      }
      const it = {
        id: uid(),
        input: f,
        name: path.basename(f),
        size,
        status: 'ready',
        progress: 0,
        output: null,
        error: null,
        preset: null,
        createdAt: Date.now()
      };
      this.items.unshift(it);
      created.push(it);
      this._emit(it, true);
      this._probe(it);
    }
    this._persist();
    return created.map((it) => this._public(it));
  }

  _probe(it) {
    if (it._probing) return;
    it._probing = true;
    probe(it.input).then((p) => {
      it._probing = false;
      it.duration = p.duration;
      it.hasVideo = p.hasVideo;
      it.height = p.height;
      this._emit(it, true);
      this._pump();
    });
  }

  start(ids, opts) {
    for (const id of ids) {
      const it = this.items.find((x) => x.id === id);
      if (!it || ['converting', 'queued'].includes(it.status)) continue;
      it.status = 'queued';
      it.progress = 0;
      it.error = null;
      it.opts = { ...opts };
      it.preset = opts.preset;
      this._emit(it, true);
    }
    this._persist();
    this._pump();
  }

  cancel(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    if (this.procs.has(id)) {
      it._canceled = true;
      killTree(this.procs.get(id));
    } else if (it.status === 'queued') {
      it.status = 'ready';
      this._emit(it, true);
    }
  }

  remove(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    if (this.procs.has(id)) {
      it._canceled = true;
      it._removed = true;
      killTree(this.procs.get(id));
    }
    this.items = this.items.filter((x) => x.id !== id);
    this.emit('removed', id);
    this._persist();
  }

  clearFinished() {
    const ids = this.items.filter((it) => ['done', 'error', 'canceled'].includes(it.status)).map((it) => it.id);
    this.items = this.items.filter((it) => !ids.includes(it.id));
    ids.forEach((id) => this.emit('removed', id));
    this._persist();
  }

  shutdown() {
    for (const [id, child] of this.procs) {
      const it = this.items.find((x) => x.id === id);
      if (it) it._canceled = true;
      killTree(child);
    }
    this._persist(true);
  }

  _pump() {
    const max = 2;
    const queued = this.items.filter((it) => it.status === 'queued').reverse();
    for (const it of queued) {
      if (this.procs.size >= max) break;
      // Dosya bilgisi okunmadan başlatılmaz: _run beklemeden süreci açar, sınır doğru sayılır.
      if (it.duration === undefined) this._probe(it);
      else this._run(it);
    }
  }

  _outputPath(it, preset) {
    const outDir = this.settings.data.convertDir || path.dirname(it.input);
    ensureDir(outDir);
    const base = path.basename(it.input, path.extname(it.input));
    let target = path.join(outDir, `${base}.${preset.ext}`);
    if (path.resolve(target).toLowerCase() === path.resolve(it.input).toLowerCase()) {
      target = path.join(outDir, `${base} (converted).${preset.ext}`);
    }
    return uniquePath(target);
  }

  _run(it) {
    const opts = it.opts || {};
    const preset = PRESETS[opts.preset] || PRESETS.mp4;
    it.status = 'converting';
    it.progress = 0;
    this._emit(it, true);

    let output;
    try {
      output = this._outputPath(it, preset);
    } catch (err) {
      it.status = 'error';
      it.error = err.message;
      this._emit(it, true);
      this._persist();
      return this._pump();
    }

    const start = parseTime(opts.cutStart);
    const end = parseTime(opts.cutEnd);
    const args = ['-hide_banner', '-nostdin', '-y'];
    if (start !== null) args.push('-ss', String(start));
    if (end !== null) args.push('-to', String(end));
    args.push('-i', it.input);

    let total = it.duration || null;
    if (total) {
      const s0 = start || 0;
      const e0 = end !== null ? Math.min(end, total) : total;
      total = Math.max(0.1, e0 - s0);
    }

    const height = Number(opts.height) || preset.maxHeight || 0;
    // H.264/HEVC (yuv420p) tek sayılı genişlik ve yüksekliği kabul etmez: bir piksel kırpılır.
    const h26x = !!preset.args && preset.args.some((a) => a === 'libx264' || a === 'libx265');
    const resize = height
      ? `scale=-2:'trunc(min(${height},ih)/2)*2'`
      : h26x ? 'crop=trunc(iw/2)*2:trunc(ih/2)*2' : null;

    if (preset.audio) {
      args.push('-vn', '-map', '0:a:0?', ...preset.codec);
      if (preset.bitrate) args.push('-b:a', `${Number(opts.bitrate) || 192}k`);
      if (preset.ext === 'mp3') args.push('-id3v2_version', '3');
    } else if (preset.gif) {
      const h = Number(opts.height) || 360;
      args.push(
        '-vf',
        `fps=12,scale=-2:'min(${h},ih)':flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer`,
        '-loop', '0', '-an'
      );
    } else {
      args.push('-map', '0:v:0?', '-map', '0:a:0?', ...preset.args);
      if (resize) args.push('-vf', resize);
    }
    args.push('-progress', 'pipe:1', '-nostats', output);

    const child = spawn(bins.ffmpegPath(), args, { windowsHide: true, detached: !isWin });
    this.procs.set(it.id, child);
    it.output = output;
    const errTail = [];
    let closed = false;

    lineReader(child.stdout, (line) => {
      const [k, v] = line.split('=');
      if ((k === 'out_time_us' || k === 'out_time_ms') && total) {
        const sec = Number(v) / 1e6;
        if (Number.isFinite(sec) && sec >= 0) {
          it.progress = Math.min(99.5, (sec / total) * 100);
          this._emit(it);
        }
      } else if (k === 'speed') {
        it.speed = v;
      }
    });
    lineReader(child.stderr, (line) => {
      errTail.push(line);
      if (errTail.length > 20) errTail.shift();
    });

    const finish = (code, spawnErr) => {
      if (closed) return;
      closed = true;
      this.procs.delete(it.id);
      if (it._removed) {
        this._safeUnlink(output);
        return this._pump();
      }
      if (it._canceled) {
        it._canceled = false;
        it.status = 'canceled';
        it.progress = 0;
        it.output = null;
        setTimeout(() => this._safeUnlink(output), 500);
      } else if (code === 0 && fs.existsSync(output)) {
        it.status = 'done';
        it.progress = 100;
        try {
          it.outSize = fs.statSync(output).size;
        } catch {
          it.outSize = null;
        }
        this.emit('finished', this._public(it));
      } else {
        it.status = 'error';
        const meaningful = errTail.filter((l) => !/^\s*(frame|size|Stream|Metadata|Duration|Input|Output|encoder|handler_name|vendor_id|major_brand|minor_version|compatible_brands|creation_time|title|artist|comment|date|description|Side data|Press)/i.test(l));
        it.error = spawnErr ? spawnErr.message : (meaningful.slice(-2).join(' · ') || `ffmpeg çıkış kodu ${code}`);
        it.output = null;
        this._safeUnlink(output);
      }
      this._emit(it, true);
      this._persist();
      this._pump();
    };
    child.on('error', (e) => finish(-1, e));
    child.on('close', (code) => finish(code));
  }

  _safeUnlink(p) {
    try {
      if (p && fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      /* yoksay */
    }
  }
}

module.exports = { ConvertManager, PRESETS };
