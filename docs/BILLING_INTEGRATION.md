# Panduan Integrasi SakhaNet Billing & PPPoE Management

## Prinsip Pemisahan Tanggung Jawab

- **SakhaNet Billing** tetap memegang seluruh logika tagihan, invoice, pembayaran, dan manajemen router PPPoE/Mikrotik.
- **SAKHANET WHATSAPP CENTER** hanya bertugas mengirim notifikasi WhatsApp dan melaporkan status pengiriman kembali melalui Webhook.

## Contoh Pemanggilan dari SakhaNet Billing (Event Invoice Baru)

```bash
curl -X POST https://wa.sakhanet.id/api/v1/automation/events \
  -H "Content-Type: application/json" \
  -H "X-API-Key: skn_live_YOUR_KEY" \
  -d '{
    "event_type": "invoice.created",
    "event_id": "INV-2026-11-0001",
    "customer_id": "SKN001",
    "customer_name": "Budi Santoso",
    "phone": "081274057800",
    "package_name": "Home Fiber 30 Mbps",
    "amount": 225000,
    "due_date": "20 November 2026"
  }'
```

## Event Otomatisasi yang Didukung

1. `invoice.created` — Tagihan bulanan terbit
2. `invoice.reminder` — Pengingat sebelum jatuh tempo
3. `invoice.overdue` — Tagihan melewati jatuh tempo
4. `payment.success` — Konfirmasi pembayaran lunas
5. `customer.isolated` — Pemberitahuan isolir PPPoE
6. `customer.reactivated` — Pemberitahuan internet aktif kembali
7. `customer.registered` — Sambutan pelanggan baru

## Jalur Migrasi ke Meta WhatsApp Cloud API Resmi

Jika volume pengiriman bertumbuh atau membutuhkan centang verifikasi resmi Meta:
1. Buat implementasi kelas baru yang memenuhi interface `WhatsAppTransport` di `backend/services/whatsapp.service.ts`.
2. Ganti pemanggilan `sock.sendMessage` dengan `fetch('https://graph.facebook.com/v21.0/{PHONE_NUMBER_ID}/messages', ...)`.
3. Seluruh endpoint `/api/v1`, antrean, template, dan integrasi SakhaNet Billing tidak perlu diubah.
