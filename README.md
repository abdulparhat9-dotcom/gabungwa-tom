# GabungWa — starter website

Starter website responsif bergaya dashboard pada referensi. Berisi autentikasi, dashboard, kontak WhatsApp (pencatatan saja), referral, withdraw simulasi, dan panel admin.

## Menjalankan di komputer
1. Install Node.js 20 atau lebih baru.
2. Ekstrak ZIP dan buka folder `gabungwa`.
3. Salin `.env.example` menjadi `.env`.
4. Ubah `SESSION_SECRET`, `ADMIN_USERNAME`, dan `ADMIN_PASSWORD`.
5. Jalankan:
   ```bash
   npm install
   npm start
   ```
6. Buka `http://localhost:3000`.

## Menjalankan di Android
Cara termudah adalah deploy ke hosting Node.js dari browser HP. Alternatif untuk uji lokal: install Termux dari sumber resminya, install Node.js, pindahkan folder proyek, lalu jalankan `npm install` dan `npm start`. Akses `http://127.0.0.1:3000`.

## Deploy ke server
- Gunakan hosting yang mendukung Node.js (VPS atau platform aplikasi Node).
- Upload folder proyek melalui Git atau dashboard hosting.
- Set environment variables dari `.env.example` di panel hosting. Jangan upload `.env` ke repositori publik.
- Jalankan `npm install` lalu `npm start`; arahkan domain ke aplikasi dan aktifkan HTTPS.
- Gunakan persistent disk untuk folder `data/` karena SQLite menyimpan database dan sesi di sana.
- Untuk trafik besar / beberapa instance server, pindahkan database ke PostgreSQL dan session store ke Redis/PostgreSQL. SQLite cocok untuk starter satu instance, bukan arsitektur multi-instance.
- Aktifkan backup database, monitoring, dan batas resource sesuai paket server.

## Akun admin
Akun admin dibuat otomatis saat server pertama kali berjalan berdasarkan `ADMIN_USERNAME` dan `ADMIN_PASSWORD`. Ubah password default sebelum deploy. Jika akun admin sudah pernah dibuat, mengubah env tidak otomatis mengganti password di database.

## Catatan penting
- Saldo dan withdraw pada starter ini adalah sistem pencatatan internal/demo. Tidak ada pencairan uang sungguhan. Sebelum transaksi nyata, integrasikan payment gateway berizin, verifikasi identitas/otorisasi yang sesuai, rekonsiliasi, dan prosedur anti-penipuan.
- Halaman WhatsApp saat ini menyimpan daftar kontak saja; tidak melakukan login WhatsApp Web, blast, atau pengiriman pesan. Untuk integrasi produksi gunakan WhatsApp Business Platform resmi dan persetujuan penerima.
- Tambahkan kebijakan privasi, syarat layanan, mekanisme penghapusan data, verifikasi email/nomor, pemulihan password, audit log admin, dan pengujian keamanan sebelum digunakan publik.
