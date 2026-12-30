# Üçüncü taraf bildirimi

Control Downloader'ın kendi kodu [MIT lisansı](LICENSE) ile dağıtılır. Kurulum dosyasıyla gelen ya da programın
ilk açılışta indirdiği aşağıdaki parçalar kendi lisanslarıyla dağıtılır; ayrı programlar olarak çalıştırılırlar.

| Parça | Ne için | Lisans | Kaynak kodu |
|---|---|---|---|
| FFmpeg 6.1.1 (gyan.dev "essentials" derlemesi) | Birleştirme ve dönüştürme, kurulum dosyasının içinde | GPL-3.0 | https://github.com/FFmpeg/FFmpeg/commit/e38092ef93 · https://www.gyan.dev/ffmpeg/builds/ |
| FFprobe 4.0.2 | Dosya bilgisi okuma, kurulum dosyasının içinde | GPL-3.0 | https://github.com/FFmpeg/FFmpeg/tree/n4.0.2 |
| ffmpeg-static 5.3.0 | FFmpeg'i getiren npm paketi | GPL-3.0-or-later | https://github.com/eugeneware/ffmpeg-static |
| ffprobe-static 3.1.0 | FFprobe'u getiren npm paketi | MIT | https://github.com/joshwnj/ffprobe-static |
| yt-dlp | İndirme motoru; ilk açılışta resmî sürüm sayfasından iner, kurulum dosyasında yoktur | Unlicense (hazır exe: GPL-3.0-or-later) | https://github.com/yt-dlp/yt-dlp |
| electron-updater 6 | Uygulamanın kendini güncellemesi | MIT | https://github.com/electron-userland/electron-builder |
| Electron 45 (Chromium, Node.js) | Uygulama penceresi | MIT ve diğerleri | https://github.com/electron/electron |

GPL-3.0 metni kurulu programda `resources\app.asar.unpacked\node_modules\ffmpeg-static\ffmpeg.exe.LICENSE` dosyasında,
Electron ve Chromium lisansları program klasöründeki `LICENSE.electron.txt` ve `LICENSES.chromium.html` dosyalarındadır.

`resimler/ekran.png` içinde görünen "Big Buck Bunny" kapağı: © Blender Foundation, https://peach.blender.org, CC BY 3.0.
