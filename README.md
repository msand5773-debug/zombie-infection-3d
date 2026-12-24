# Zombie Infection 3D — Build 1.0

Game multiplayer browser 3D berbasis Three.js + Node.js + Socket.IO.

## Fitur prototipe
- Room privat dengan kode dan link undangan.
- Maksimal 20 pemain per room.
- Lobby dan host yang dapat memulai ronde.
- Ronde 5 menit.
- Zombie awal dipilih acak (sekitar 20% pemain).
- Zombie menggigit survivor dari jarak dekat untuk menginfeksi.
- Survivor menembak zombie dengan pistol, amunisi, dan reload.
- Map kota sederhana dengan beberapa gedung terbuka.
- Kontrol keyboard/mouse dan kontrol sentuh dasar.

## Jalankan di komputer
1. Instal Node.js 18 atau lebih baru.
2. Ekstrak ZIP.
3. Buka terminal pada folder proyek.
4. Jalankan `npm install`.
5. Jalankan `npm start`.
6. Buka `http://localhost:3000`.

Untuk tes dari perangkat lain di jaringan Wi-Fi yang sama, gunakan alamat IP lokal komputer host, misalnya `http://192.168.1.10:3000`.

## Hosting publik agar teman dapat bergabung lewat internet
Deploy folder proyek ini ke layanan hosting Node.js yang mendukung WebSocket (misalnya Render, Railway, atau VPS).
- Build command: `npm install`
- Start command: `npm start`
- Port: gunakan environment variable `PORT` (sudah didukung).
Setelah deploy, bagikan URL publik. Pemilik membuat room dan menyalin link undangan yang memuat kode room.

## Catatan penting sebelum rilis publik
Ini adalah build prototipe yang dapat dijalankan, bukan game produksi final. Untuk rilis publik perlu penguatan server-authoritative movement/collision, validasi line-of-sight tembakan, rate limiting, reconnect, persistensi statistik, optimasi model/tekstur, serta pengujian beban 20 pemain. Model karakter dan bangunan pada build ini dibuat dari bentuk 3D sederhana; aset 3D realistis dapat ditambahkan pada tahap berikutnya.

`MIN_PLAYERS` di `server.js` diset 2 agar pengujian awal mudah. Ubah ke 10 bila ingin memaksa minimal 10 pemain sebelum ronde dimulai.
