# Skema Database — SAKHANET WHATSAPP CENTER

Skema dikelola melalui Prisma ORM (`database/schema.prisma`) menggunakan UUID sebagai primary key, timestamp `created_at` dan `updated_at`, indeks pada nomor/ID pelanggan/status, serta soft delete (`deleted_at`).

## Daftar Tabel

1. `users` — Akun administrator dan operator (`ADMIN`, `OPERATOR`, `VIEWER`) dengan hash password `scrypt`.
2. `api_keys` — API Key klien eksternal (disimpan dalam bentuk hash SHA-256 + prefix).
3. `whatsapp_sessions` — Status sesi WhatsApp Baileys (`DISCONNECTED`, `WAITING FOR QR`, `CONNECTING`, `CONNECTED`, `RECONNECTING`, `LOGGED OUT`, `ERROR`).
4. `customers` — Kontak pelanggan SakhaNet (`customer_code`, `phone`, `package_name`, `monthly_fee`, `service_state`, `wa_consent`).
5. `message_templates` — Template pesan dinamis dan template bawaan SakhaNet.
6. `messages` — Log pengiriman pesan (`QUEUED`, `PROCESSING`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `CANCELLED`) dengan `idempotency_key`.
7. `message_queue` — Antrean eksekusi worker dengan `priority`, `attempts`, `max_retries`, `next_attempt_at`, dan status `DEAD_LETTER`.
8. `webhook_endpoints` — Target URL webhook SakhaNet Billing beserta `secret_encrypted` (AES-256-GCM).
9. `webhook_logs` — Riwayat pengiriman webhook, HTTP code, latensi, dan error.
10. `automation_rules` — Pemetaan 7 event billing ke template, jam pengiriman, dan retry.
11. `system_settings` — Pengaturan gateway, throttling, dan integrasi billing.
12. `audit_logs` — Jejak audit tindakan admin, pemanggilan API, dan event billing.

## Migrasi dari SQLite ke PostgreSQL

1. Ubah `datasource db` di `database/schema.prisma`:
   ```prisma
   datasource db {
     provider = "postgresql"
     url      = env("DATABASE_URL")
   }
   ```
2. Set `DATABASE_URL="postgresql://user:password@localhost:5432/sakhanet_wa"` di `.env`.
3. Jalankan:
   ```bash
   npm run db:generate
   npm run db:push
   npm run db:seed
   ```
