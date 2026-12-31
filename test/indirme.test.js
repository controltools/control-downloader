'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ytdlp, ffmpeg, info, tmpDir, store, serve, until } = require('./yardimci');
const { DownloadManager } = require('../src/main/downloader');
const { Vault } = require('../src/main/vault');

const opts = { skip: ytdlp ? false : 'yt-dlp bulunamadı (YTDLP_PATH ile gösterilebilir)' };
const ENDED = ['done', 'error', 'canceled', 'paused'];
let site;
let out;
let vaultDir;
let dl;

function manager(history = [], extra = {}) {
  const m = new DownloadManager({
    settings: store({ outputDir: out, maxConcurrent: 3, fragments: 1, playlistSubfolder: true, ...extra }),
    history: store(history),
    vaultDir
  });
  m.setReady(true);
  return m;
}
const item = (id) => dl.list().find((x) => x.id === id);
const start = (url, o = {}) => dl.add([{ url: site.url + url }], { mode: 'video', format: 'mp4', quality: 'best', ...o })[0].id;
const ended = (id) => until(() => item(id) && ENDED.includes(item(id).status) && item(id), 'indirme bitmedi');
const get = (url, o) => ended(start(url, o));
const downloading = (id) => until(() => item(id).downloaded > 0, 'indirme başlamadı');
const files = (dir = out) => fs.readdirSync(dir).sort();

before(async () => {
  const dir = tmpDir('site');
  for (const d of ['a', 'b']) fs.mkdirSync(path.join(dir, d));
  const clip = (src, sec, file) => ffmpeg('-f', 'lavfi', '-i', `${src}:d=${sec}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, file));
  clip('testsrc=s=320x240', 20, 'a/klip.mp4');
  clip('color=red:s=640x480', 8, 'b/klip.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:d=4', '-c:v', 'libx264', '-crf', '5', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'buyuk.mp4'));
  fs.writeFileSync(path.join(dir, 'film.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nMerhaba\n');
  fs.writeFileSync(path.join(dir, 'film.html'), '<title>Film</title><video src="b/klip.mp4"><track kind="subtitles" srclang="tr" src="film.vtt"></video>');
  site = await serve(dir);
});
after(() => site.close());
beforeEach(() => {
  out = tmpDir('indirilenler');
  vaultDir = tmpDir('gizli');
  dl = manager();
});

test('aynı başlıklı farklı video da iner', opts, async () => {
  const a = await get('/a/klip.mp4');
  const b = await get('/b/klip.mp4');
  assert.deepEqual([a.status, b.status], ['done', 'done']);
  assert.deepEqual(info(a.filePath), { sec: 20, size: '320x240' });
  assert.deepEqual(info(b.filePath), { sec: 8, size: '640x480' });
  assert.deepEqual(files(), ['klip (1).mp4', 'klip.mp4']);
});

test('aynı başlıklı iki video aynı anda inerken karışmaz', opts, async () => {
  const ids = [start('/a/klip.mp4'), start('/b/klip.mp4')];
  const [a, b] = await Promise.all(ids.map(ended));
  assert.equal(info(a.filePath).size, '320x240');
  assert.equal(info(b.filePath).size, '640x480');
});

test('tamamı inmiş videonun kesiti ayrıca iner', opts, async () => {
  await get('/a/klip.mp4');
  const cut = await get('/a/klip.mp4', { cut: { start: '5', end: '10' } });
  assert.equal(cut.status, 'done', cut.error);
  assert.equal(info(cut.filePath).sec, 5);
});

test('"Tekrar indir" videoyu yeniden indirir, eldeki dosyaya dokunmaz', opts, async () => {
  const { id, filePath } = await get('/a/klip.mp4');
  fs.writeFileSync(filePath, 'kullanıcının değiştirdiği dosya');
  dl.retry(id);
  const again = await ended(id);
  assert.equal(info(again.filePath).sec, 20);
  assert.equal(fs.readFileSync(filePath, 'utf8'), 'kullanıcının değiştirdiği dosya');
});

test('iptal, yarım dosyaları siler ama kullanıcının aynı adlı dosyalarına dokunmaz', opts, async () => {
  for (const f of ['buyuk.jpg', 'buyuk.tr.srt']) fs.writeFileSync(path.join(out, f), 'benim');
  const id = start('/yavas/buyuk.mp4');
  await downloading(id);
  assert.ok(files().length > 2, 'yarım dosya diskte olmalı');
  dl.cancel(id);
  assert.equal((await ended(id)).status, 'canceled');
  await until(() => files().length <= 2, 'yarım dosyalar silinmedi');
  assert.deepEqual(files(), ['buyuk.jpg', 'buyuk.tr.srt']);
});

for (const [name, act] of [
  ['listeden kaldırma', (id) => dl.remove(id)],
  ['toplu temizleme', () => dl.clearActive()]
]) {
  test(`${name} da yarım dosyaları siler, kullanıcının dosyalarını bırakır`, opts, async () => {
    fs.writeFileSync(path.join(out, 'buyuk.jpg'), 'benim');
    const id = start('/yavas/buyuk.mp4');
    await downloading(id);
    act(id);
    await until(() => files().length === 1, 'yarım dosyalar silinmedi');
    assert.deepEqual(files(), ['buyuk.jpg']);
  });
}

test('duraklatılan indirme kaldığı yerden sürer', opts, async () => {
  const id = start('/yavas/buyuk.mp4');
  await until(() => item(id).downloaded > 100000, 'indirme ilerlemedi');
  dl.pause(id);
  assert.equal((await ended(id)).status, 'paused');
  dl.resume(id);
  const first = await until(() => item(id).status === 'downloading' && item(id).downloaded, 'sürmedi');
  assert.ok(first > 100000, `baştan başladı: ${first}`);
  dl.cancel(id);
  await ended(id);
});

test('eski sürümden kalan yarım indirme kaldığı yerden sürer', opts, async () => {
  // 1.1.0 yarım dosyayı doğrudan indirme klasöründe tutuyordu ve kayıtta workDir yoktu.
  const src = await get('/buyuk.mp4');
  const whole = fs.readFileSync(src.filePath);
  fs.rmSync(src.filePath);
  fs.writeFileSync(path.join(out, 'buyuk.mp4.part'), whole.subarray(0, 300000));
  fs.writeFileSync(path.join(out, 'buyuk.jpg'), 'benim');
  dl = manager([{
    id: 'eski', url: `${site.url}/yavas/buyuk.mp4`, title: 'buyuk', mode: 'video', format: 'mp4', quality: 'best',
    outDir: out, expectedPath: path.join(out, 'buyuk.mp4'), status: 'paused', progress: 10, createdAt: 1
  }]);
  dl.resume('eski');
  const first = await until(() => item('eski').downloaded, 'sürmedi');
  assert.ok(first >= 300000, `baştan başladı: ${first}`);
  dl.cancel('eski');
  await ended('eski');
  await until(() => files().length === 1, 'yarım dosyalar silinmedi');
  assert.deepEqual(files(), ['buyuk.jpg']);
});

test('playlist öğesi kendi alt klasörüne iner', opts, async () => {
  const it = await get('/a/klip.mp4', { playlistTitle: 'Listem' });
  assert.equal(it.filePath, path.join(out, 'Listem', 'klip.mp4'));
  assert.deepEqual(files(), ['Listem']);
});

test('altyazı dosyası, yeniden adlandırılan videonun adını alır', opts, async () => {
  fs.writeFileSync(path.join(out, 'Film.mp4'), 'benim');
  const it = await get('/film.html', { subtitles: true });
  assert.equal(it.status, 'done', it.error);
  assert.deepEqual(files(), ['Film (1).mp4', 'Film (1).tr.vtt', 'Film.mp4']);
});

test('hedefe taşınamayan indirme kaybolmaz; tekrar denenince yerine konur', opts, async () => {
  const id = start('/yavas/a/klip.mp4', { playlistTitle: 'Listem' });
  await until(() => ['downloading', 'processing'].includes(item(id).status), 'başlamadı');
  const target = path.join(out, 'Listem');
  fs.rmSync(target, { recursive: true, force: true });
  fs.writeFileSync(target, 'klasör değil');
  assert.equal((await ended(id)).status, 'error');
  fs.rmSync(target);
  dl.retry(id);
  assert.equal((await ended(id)).status, 'done');
  assert.deepEqual(files(target), ['klip.mp4']);
});

test('gizli klasör listesi, sürmekte olan indirmenin geçici dosyalarını göstermez', opts, async () => {
  const vault = new Vault(store({ vault: null }));
  vault.dir = () => vaultDir;
  vault.unlocked = true;
  fs.writeFileSync(path.join(vaultDir, 'gizli.mp4'), 'x');
  const id = start('/yavas/buyuk.mp4', { private: true });
  await downloading(id);
  const [work] = files(vaultDir).filter((f) => f !== 'gizli.mp4' && fs.statSync(path.join(vaultDir, f)).isDirectory());
  assert.ok(work, 'geçici klasör yok');
  fs.writeFileSync(path.join(vaultDir, work, 'buyuk.f137.mp4'), 'ara dosya');
  assert.deepEqual(vault.list().map((f) => f.name), ['gizli.mp4']);
  dl.cancel(id);
  await ended(id);
});
