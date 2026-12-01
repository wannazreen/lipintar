# LIPintar v3 · Carian Pintar AI

Pembantu permohonan latihan industri untuk pelajar IPT. Aplikasi tempatan ini menggunakan antara muka HTML sedia ada, API Express dan SQLite.

## Jalankan secara tempatan

Gunakan Node.js 24 atau lebih baharu. Dalam folder `lipintar-v3`, jalankan arahan berikut di PowerShell.

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Buka [LIPintar di localhost](http://127.0.0.1:5500). `.env.example` menyediakan mod **MOCK** dengan data simulasi berlabel, tanpa kunci API. Hentikan pelayan dengan `Ctrl+C`. Lihat [SETUP-V3.md](SETUP-V3.md) untuk pembekal langsung dan ujian.

Untuk demo pada Wi-Fi yang sama, jalankan `ipconfig` untuk mendapatkan alamat IPv4 penyesuai Wi-Fi. Jalankan `npm run demo:lan -- <IPv4-Wi-Fi>` dan kongsi pautan `/index.html` yang dipaparkan. Akaun demo sementara dan data simulasi digunakan. Gunakan pengehosan HTTPS untuk akses dari rangkaian lain.

Untuk mod langsung, satu kunci DeepSeek menyokong carian, pengambilan halaman dan penjanaan. Tavily dan n8n adalah pilihan.

## Aliran pelajar

1. Daftar, log masuk dan simpan profil. Muat naik resume PDF, DOCX atau TXT sehingga 5 MB, atau tampal teks. PDF imbasan tanpa teks memerlukan input manual.
2. Masukkan syarikat, jawatan sasaran dan lokasi jika ada. Tekan **Jana dengan AI** untuk mencari sumber.
3. Semak pautan, petikan dan anggaran padanan resume. Sahkan penggunaan konteks dan tekan **Jana dengan AI** sekali lagi. Jika carian gagal atau bukti tidak mencukupi, pilih permohonan umum.
4. Semak dan edit draf satu halaman dalam BM atau English, analisis ATS dan resume versi ATS. Salin, cetak ke PDF, atau eksport resume ATS sebagai DOCX atau TXT. Urus status di papan pemuka dan buat draf susulan bagi permohonan dihantar.

Keperluan sumber syarikat rasmi memerlukan padanan domain majikan yang dikonfigurasi serta bukti jawatan dan lokasi jika diberikan. Sumber lain dilabel **Anggaran industri**. Petikan tidak membuktikan kekosongan masih dibuka. Padanan kata kunci dan semakan ATS ialah anggaran.

## Data

- SQLite menyimpan akaun, sesi, rekod permohonan, surat terjana, ringkasan ATS dan cache penyelidikan awam. Akaun dan permohonan lama memerlukan eksport asal untuk migrasi.
- Profil, fail yang dimuat naik, teks resume penuh, versi ATS dan pengubahsuaian draf kekal dalam pelayar. Surat yang disimpan di SQLite boleh mengandungi petikan pengalaman yang dipilih daripada resume.
- Dalam mod langsung, DeepSeek Search atau Tavily menerima sasaran carian awam sahaja. DeepSeek Fetch menerima URL awam daripada hasil carian. Model bahasa DeepSeek menerima petikan yang diperlukan bagi analisis resume dan penjanaan. Lihat makluman dalam borang sebelum menjana.
- Papan pemuka memaparkan susulan selepas tujuh hari. Pilihan SMTP menghantar peringatan ke alamat akaun pelajar semasa pelayan berjalan. Pelajar menghantar sendiri draf e-mel kepada majikan.
- Automasi n8n pilihan menghantar jenis acara dan ID rawak kepada webhook yang disahkan. Aliran Gmail menghantar pemberitahuan kepada alamat operator yang ditetapkan dalam n8n.
