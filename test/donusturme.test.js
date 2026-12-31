'use strict';
const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ffmpeg, info, tmpDir, store, until } = require('./yardimci');
const { ConvertManager } = require('../src/main/converter');

const src = tmpDir('kaynak');
const odd = path.join(src, 'tek.mkv');
const even = path.join(src, 'cift.mkv');
let conv;
const item = (id) => conv.list().find((x) => x.id === id);
const ended = (id) => until(() => ['done', 'error', 'canceled'].includes(item(id).status) && item(id), 'dönüştürme bitmedi', 60000);

async function convert(file, opts) {
  const [{ id }] = conv.addFiles([file]);
  conv.start([id], opts);
  const it = await ended(id);
  assert.equal(it.status, 'done', it.error);
  return info(it.output).size;
}

before(() => {
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=641x361:d=1', '-c:v', 'ffv1', odd);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=640x360:d=3', '-c:v', 'ffv1', even);
});
beforeEach(() => {
  conv = new ConvertManager({ settings: store({ convertDir: tmpDir('cikti') }), history: store([]) });
});

for (const preset of ['mp4', 'hevc-mp4', 'mkv', 'hevc-mkv', 'mov', 'flv', '3gp', 'iphone', 'android-phone']) {
  test(`tek sayılı boyuttaki video ${preset} olarak dönüşür`, async () => {
    assert.equal(await convert(odd, { preset }), '640x360');
  });
}

test('çözünürlük seçilse de tek sayılı yükseklik sorun çıkarmaz', async () => {
  assert.equal(await convert(odd, { preset: 'mp4', height: '480' }), '640x360');
});

test('çift boyutlu videonun boyutu değişmez, seçilen yüksekliğe küçülür', async () => {
  assert.equal(await convert(even, { preset: 'mp4' }), '640x360');
  assert.equal(await convert(even, { preset: 'mp4', height: '240' }), '426x240');
});

test('eklenir eklenmez başlatılan dosyalarda aynı anda en çok 2 dönüştürme çalışır', async () => {
  let most = 0;
  conv.on('update', () => (most = Math.max(most, conv.list().filter((x) => x.status === 'converting').length)));
  const ids = conv.addFiles(Array(6).fill(even)).map((x) => x.id);
  conv.start(ids, { preset: 'mkv' });
  for (const id of ids) assert.equal((await ended(id)).status, 'done');
  assert.equal(most, 2);
});

test('süresi okunmadan kaydedilmiş dosya da dönüşür', async () => {
  conv = new ConvertManager({
    settings: store({ convertDir: tmpDir('cikti') }),
    history: store([{ id: 'eski', input: even, name: 'cift.mkv', status: 'ready', progress: 0, createdAt: 1 }])
  });
  conv.start(['eski'], { preset: 'mkv' });
  assert.equal((await ended('eski')).status, 'done');
});
