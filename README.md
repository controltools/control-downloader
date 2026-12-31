# Control Downloader

YouTube, TikTok, Instagram, Facebook, X, Vimeo, SoundCloud, Twitch ve 1000+ siteden **video, ses ve playlist indiren**, ayrıca dosyaları **dönüştüren** bir Windows masaüstü uygulaması (Electron). Motor olarak [yt-dlp](https://github.com/yt-dlp/yt-dlp) ve FFmpeg kullanır.

> Yalnızca indirme hakkına sahip olduğun içerikleri indir: kendi videoların, serbest lisanslı ya da izin alınmış içerikler. Sitelerin kullanım koşulları geçerlidir. DRM korumalı servisler (Netflix, Spotify, Apple Music vb.) desteklenmez.

![Control Downloader penceresi](resimler/ekran.png)

## Kurulum

[Sürümler sayfasından](https://github.com/controltools/control-downloader/releases) birini indir:

- `Control-Downloader-Kurulum-x.y.z.exe`: kurulum sihirbazı, masaüstüne kısayol ekler
- `Control-Downloader-x.y.z-tasinabilir.exe`: kurulumsuz, tek dosya

Program imzasız olduğu için Windows ilk açılışta uyarabilir: **Ek bilgi → Yine de çalıştır**.
İlk açılışta indirme motoru (yt-dlp) kendi resmî sayfasından iner (~25 MB). Siteler değiştikçe **Ayarlar → İndirme motoru → Güncelle** ile yenilenir.

### Güncellemeler

Kurulu sürüm açılışta ve 6 saatte bir bu sayfada yeni sürüm var mı diye bakar, varsa arka planda indirir. Hazır olunca sol altta bir düğme çıkar; basınca program kapanıp yeni sürümle açılır. Basmazsan programı kapattığında kurulur. İndirme ya da dönüştürme sürerken kurulmaz. Ayarların, geçmişin ve gizli klasörün yerinde kalır.

- Kapatmak için: **Ayarlar → Genel → Kendini güncelle**
- Hemen bakmak için: **Ayarlar → Hakkında → Denetle**
- Taşınabilir sürüm kendini değiştiremez; yeni sürüm çıkınca haber verir ve indirme sayfasını açar.
- 1.0.0'da bu özellik yoktu: 1.1.0'ı bir kez elle kurman gerekir.

## Özellikler

| Bölüm | Neler var |
|---|---|
| **İndirici** | Link yapıştır (veya Ctrl+V) → indirme başlar. Video: MP4, MKV, WEBM, MOV, AVI; 8K, 4K, 2K, 1080p, 720p, 480p, 360p, 240p. Ses: MP3, M4A, AAC, WAV, FLAC, OGG, OPUS; 64–320 kbps. Playlist, kanal ve arama sonuçlarından seçerek toplu indirme. Kesme (başlangıç/bitiş), altyazı gömme, kapak resmi + başlık/sanatçı bilgisi gömme. Duraklat / sürdür (kaldığı yerden) / iptal / tekrar dene, aynı anda birden fazla indirme, paralel parça ile hızlandırma, hız sınırı. |
| **Dönüştürücü** | Bilgisayardaki dosyaları sürükle-bırak: MP4 (H.264), MP4/MKV (HEVC), MKV, MOV, WEBM, AVI, WMV, FLV, 3GP, GIF; iPhone, iPad, Android ön ayarları; MP3, M4A, AAC, WAV, FLAC, OGG, OPUS, AIFF. Çözünürlük düşürme, ses kalitesi, kesme. |
| **Tarayıcı** | Dahili tarayıcıda siteleri gez, video sayfasında "Bu videoyu indir"e bas. Oturumlar hatırlanır. |
| **Gizli Klasör** | Şifreyle korunan klasör: "Gizli" seçeneğiyle doğrudan buraya indir veya indirilenlerden taşı. (Koruma uygulama içindir, dosyalar şifrelenmez.) |
| **Ayarlar** | Türkçe/English, koyu/açık/sistem teması, bildirimler, pano takibi, indirme klasörü, tarayıcı çerezleri (yaş kısıtlamalı/üyelere özel videolar), proxy, yt-dlp güncelleme. |

## Çalıştırma (geliştirme)

```powershell
npm install
npm start
```

İlk açılışta yt-dlp resmi GitHub sürümünden otomatik indirilir (~25 MB) ve FFmpeg kullanıcı klasörüne kopyalanır. Siteler değiştikçe **Ayarlar → İndirme motoru → Güncelle** ile yt-dlp güncellenir.

Ayrı bir test profiliyle açmak için:

```powershell
$env:CD_USER_DATA = "$PWD\test-data"; npm start
```

### Testler

```powershell
npm test
```

Node.js 22 gerekir. İndirme testleri gerçek yt-dlp'yi yerel bir sunucuyla dener; kurulu programınkini ya da PATH'tekini bulur, başka yerdeyse `YTDLP_PATH` ile gösterilir. Bulamazsa bu testler atlanır.

## Kurulum dosyası oluşturma

```powershell
npm run dist
```

`dist/` klasöründe kurulum sihirbazı ve kurulumsuz sürüm oluşur. Yeni sürüm yayımlamak için: `npm version minor`, sonra `npm run release`.

İkonu değiştirmek için `scripts/make-icon.js` içindeki SVG'yi düzenleyip `npm run icon` çalıştır.

## Dosya yapısı

```
src/main/main.js        pencere, IPC, bildirimler, dahili tarayıcı oturumu
src/main/downloader.js  indirme kuyruğu (yt-dlp), ilerleme ayrıştırma, duraklat/sürdür
src/main/converter.js   FFmpeg dönüştürücü ve ön ayarlar
src/main/vault.js       şifreyle açılan gizli klasör
src/main/binaries.js    yt-dlp indirme/güncelleme, ffmpeg yolları
src/main/updater.js     uygulamanın kendini güncellemesi
src/main/store.js       ayarlar ve geçmiş (JSON)
src/renderer/           arayüz (HTML/CSS/JS, TR + EN)
test/                   indirme ve dönüştürme testleri
```

İndirmeler bitene kadar hedef klasördeki `.cd-…` adlı geçici klasörlerde durur. Aynı adlı bir dosya varsa üzerine yazılmaz, yenisi `ad (1).mp4` olur.

Veriler `%APPDATA%\Control Downloader` altında tutulur (ayarlar, geçmiş, `bin/`, `vault/`).

## Lisans

Kodun lisansı [MIT](LICENSE). Birlikte gelen FFmpeg ve öbür parçaların lisansları: [UCUNCU-TARAF.md](UCUNCU-TARAF.md).
