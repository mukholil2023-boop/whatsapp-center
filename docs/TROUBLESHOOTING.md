# Panduan Troubleshooting — SAKHANET WHATSAPP CENTER

## 1. QR Code Tidak Muncul atau Status Terus `RECONNECTING`
- Pastikan server lokal memiliki akses keluar (outbound) ke server WebSocket WhatsApp (`web.whatsapp.com:443`).
- Jika sesi lokal rusak (`badSession` / `401 loggedOut`), buka menu **Koneksi WhatsApp**, klik **Hapus Sesi Lokal**, lalu klik **Hubungkan / Generate QR** untuk pairing ulang.
- Catatan versi Baileys: aplikasi ini diuji dengan `@whiskeysockets/baileys@^7.0.0-rc14` bersama `fetchLatestBaileysVersion()`. Jika protokol WhatsApp Web mengalami perubahan upstream, jalankan `npm update @whiskeysockets/baileys` lalu restart layanan.

## 2. Pesan Bertahan di Status `QUEUED`
- Periksa apakah status koneksi WhatsApp benar-benar `CONNECTED`. Worker antrean sengaja menahan job di `PENDING` saat sesi belum terhubung agar tidak membuang jatah retry.
- Cek nilai `send_delay_ms` di menu **Pengaturan** (default `2500` ms per pesan).

## 3. Webhook Gagal Terkirim (`SSRF Blocked`)
- Secara default, URL lokal (`localhost`, `127.0.0.1`, `192.168.x.x`, `10.x.x.x`) diblokir.
- Jika server SakhaNet Billing berjalan di jaringan LAN lokal yang sama, aktifkan `ALLOW_PRIVATE_WEBHOOKS=true` di file `.env` dan restart gateway.

## 4. Memulihkan Database atau Sesi Setelah Migrasi Server
- Salin file `.enc` dari `storage/backups/` beserta `.env` (khususnya `CREDENTIAL_ENCRYPTION_KEY`) ke server baru.
- Jalankan `scripts/restore.sh` atau gunakan fitur Restore pada menu **Pengaturan**.
