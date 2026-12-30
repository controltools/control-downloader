'use strict';
// Kurulum dosyalarını derler ve GitHub sürümü olarak yayımlar (etiket: package.json'daki sürüm).
// Kurulu programlar yeni sürümü birkaç saat içinde görür ve kendini günceller.
//
//   npm version patch     (1.1.0 -> 1.1.1; büyük değişiklikte "minor")
//   npm run release
//
// GitHub girişi gerekir: bir kez "gh auth login".
const { execFileSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { version } = require('../package.json');

const SLUG = 'controltools/control-downloader';
const DIST = path.join(__dirname, '..', 'dist');
const tag = `v${version}`;
const read = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const show = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
const stop = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (read('git', ['status', '--porcelain'])) stop('Kaydedilmemiş değişiklikler var. Önce commit et.');
let draft = false; // yarıda kalmış bir yükleme varsa bu çalıştırma onu tamamlar
try {
  draft = JSON.parse(read('gh', ['release', 'view', tag, '--repo', SLUG, '--json', 'isDraft'])).isDraft;
  if (!draft) stop(`${tag} zaten yayımlanmış. Önce sürümü artır: npm version patch`);
} catch {
  /* bu etiketle sürüm yok */
}
try {
  read('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]);
} catch {
  show('git', ['tag', '-a', tag, '-m', `Control Downloader ${version}`]);
}
if (read('git', ['rev-parse', `${tag}^{commit}`]) !== read('git', ['rev-parse', 'HEAD'])) stop(`${tag} etiketi bu commit'i göstermiyor.`);
show('git', ['push', 'origin', 'HEAD', `refs/tags/${tag}`]);

const build = spawnSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--win', '--publish', 'never'], { stdio: 'inherit' });
if (build.status !== 0) stop('Derleme başarısız oldu; yayımlanmadı.');

const setup = `Control-Downloader-Kurulum-${version}.exe`;
const portable = `Control-Downloader-${version}-tasinabilir.exe`;
const hash = (name, algo, enc) => crypto.createHash(algo).update(fs.readFileSync(path.join(DIST, name))).digest(enc);
const info = fs.readFileSync(path.join(DIST, 'latest.yml'), 'utf8');
if (!info.includes(`version: ${version}\n`) || !info.includes(hash(setup, 'sha512', 'base64'))) {
  stop('dist/latest.yml bu kurulum dosyasına ait değil; yayımlanmadı.');
}
if (!fs.existsSync(path.join(DIST, 'win-unpacked', 'resources', 'app-update.yml'))) stop('Pakette güncelleme adresi yok; yayımlanmadı.');
fs.writeFileSync(path.join(DIST, 'SHA256.txt'), [setup, portable].map((f) => `${hash(f, 'sha256', 'hex')}  ${f}\n`).join(''));

// Dosyalar kimsenin görmediği bir taslağa sırayla yüklenir; hepsi tamamsa yayımlanır.
// latest.yml en sonda: kurulu programlar onu okur.
if (!draft) show('gh', ['release', 'create', tag, '--repo', SLUG, '--draft', '--verify-tag', '--title', `Control Downloader ${version}`, '--notes', '']);
for (const f of [setup, `${setup}.blockmap`, portable, 'SHA256.txt', 'latest.yml']) {
  console.log(`Yükleniyor: ${f}`);
  show('gh', ['release', 'upload', tag, path.join(DIST, f), '--repo', SLUG, '--clobber']);
}
show('gh', ['release', 'edit', tag, '--repo', SLUG, '--draft=false', '--latest']);
console.log(`${tag} yayımlandı: https://github.com/${SLUG}/releases/tag/${tag}`);
