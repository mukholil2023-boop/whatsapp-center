# Dokumentasi REST API & Webhook — SAKHANET WHATSAPP CENTER

Prefix seluruh endpoint: `/api/v1`

## Autentikasi

Sertakan salah satu header berikut pada setiap request (kecuali `/api/v1/health`):

- `X-API-Key: skn_live_...`
- `Authorization: Bearer skn_live_...`

## Endpoint Utama

### 1. Health Check
`GET /api/v1/health` (Publik)

### 2. Manajemen Sesi WhatsApp (Khusus Admin Dashboard)
- `GET /api/v1/session` — Status sesi saat ini
- `GET /api/v1/session/qr` — Ambil QR Code aktif
- `POST /api/v1/session/connect` — Mulai autentikasi Baileys
- `POST /api/v1/session/disconnect` — Putuskan koneksi sementara
- `POST /api/v1/session/logout` — Logout perangkat WhatsApp
- `DELETE /api/v1/session` — Body `{ "confirm": true }` untuk menghapus kredensial lokal

### 3. Mengirim Pesan
`POST /api/v1/messages`

```json
{
  "to": "6281274057800",
  "message": "Tagihan internet SakhaNet Anda sudah tersedia.",
  "type": "billing",
  "customer_id": "SKN001",
  "idempotency_key": "invoice-SKN001-2026-11"
}
```

Respons (`202 Accepted`):

```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "message_id": "SKN-WA-00001",
    "to": "6281274057800",
    "status": "queued",
    "deduplicated": false
  }
}
```

> Catatan: Status `queued` berarti pesan masuk ke antrean pengiriman lokal, bukan bukti pesan sudah diterima oleh ponsel tujuan. Status akan berubah menjadi `sent`, dan hanya berubah menjadi `delivered` / `read` apabila server WhatsApp mengirimkan receipt aktual.

### 4. Riwayat & Pembatalan Pesan
- `GET /api/v1/messages?page=1&limit=25&status=SENT&search=SKN001`
- `GET /api/v1/messages/:id`
- `POST /api/v1/messages/:id/cancel`

### 5. Antrean Pesan & Statistik
- `GET /api/v1/queue?status=PENDING`
- `POST /api/v1/queue/:id/retry`
- `POST /api/v1/queue/:id/cancel`
- `GET /api/v1/statistics`

### 6. Template Pesan
- `GET /api/v1/templates`
- `POST /api/v1/templates`
- `PUT /api/v1/templates/:id`
- `DELETE /api/v1/templates/:id`

### 7. Event Otomatisasi Billing
`POST /api/v1/automation/events`

Event yang didukung: `invoice.created`, `invoice.reminder`, `invoice.overdue`, `payment.success`, `customer.isolated`, `customer.reactivated`, `customer.registered`.

## Verifikasi Signature Webhook (HMAC-SHA256)

Setiap webhook dikirim dengan header:
- `X-SakhaNet-Event`
- `X-SakhaNet-Delivery-Id`
- `X-SakhaNet-Timestamp` (epoch detik — tolak jika selisih > 300 detik)
- `X-SakhaNet-Signature` (`sha256=<hex>`)

Verifikasi di Node.js:

```js
const crypto = require('crypto');

function verifySakhaNetWebhook(rawBody, timestamp, signatureHeader, secret) {
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) {
    return false; // Replay protection
  }
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
}
```
