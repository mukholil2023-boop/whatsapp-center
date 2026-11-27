# SAKHANET WHATSAPP CENTER

Self-hosted WhatsApp Gateway & Notification Automation Platform untuk **SakhaNet Billing & PPPoE Management**.

## Ringkasan Arsitektur

- **Backend Gateway (`backend/`, `server.ts`)**: Node.js 22+, Express.js, WebSocket (`ws`), dan `@whiskeysockets/baileys` (WhatsApp Web multi-device).
- **Database (`database/`)**: Prisma ORM dengan SQLite secara default (mudah dimigrasikan ke PostgreSQL).
- **Frontend Dashboard (`src/`)**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, dan real-time WebSocket updates.
- **Message Queue Engine**: Antrean persisten di database dengan pemulihan otomatis saat restart, rate-limit delay, retry backoff, dead-letter queue, dan idempotency key.

> **Catatan Penting Kepatuhan & Risiko**:
> Gateway ini menggunakan `@whiskeysockets/baileys` (integrasi WhatsApp Web tidak resmi) dan **bukan** WhatsApp Business API resmi Meta. Gunakan nomor operasional khusus SakhaNet, wajibkan persetujuan opt-in pelanggan, serta hindari pengiriman massal agresif. Dokumentasi jalur migrasi ke Meta Cloud API resmi tersedia di menu **Koneksi WhatsApp** dan `docs/BILLING_INTEGRATION.md`.

## Menjalankan Secara Lokal

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

Akses dashboard melalui `http://localhost:3000`.

## Menjalankan Pengujian Otomatis

```bash
npm test
```

## Dokumentasi Lengkap

- `docs/INSTALL.md` — Panduan instalasi lokal, PM2, dan Docker Compose
- `docs/API_DOCUMENTATION.md` — Referensi lengkap REST API `/api/v1` dan Webhook HMAC
- `docs/DATABASE_SCHEMA.md` — Struktur 12 tabel database & migrasi ke PostgreSQL
- `docs/BILLING_INTEGRATION.md` — Integrasi dengan SakhaNet Billing & migrasi Meta Cloud API
- `docs/TROUBLESHOOTING.md` — Penanganan kendala Baileys, QR Code, dan antrean
