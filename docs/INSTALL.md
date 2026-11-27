# Panduan Instalasi — SAKHANET WHATSAPP CENTER

## 1. Prasyarat Server Lokal

- Node.js 20+ (direkomendasikan Node.js 22 LTS)
- npm 10+
- PM2 (`npm install -g pm2`) untuk production daemon tanpa Docker, atau Docker + Docker Compose.

## 2. Instalasi Manual / PM2

```bash
# 1. Salin konfigurasi environment
cp .env.example .env

# 2. Sesuaikan variabel keamanan di .env:
# - SESSION_SECRET (min 32 karakter acak)
# - CREDENTIAL_ENCRYPTION_KEY (min 32 karakter acak)
# - CORS_ORIGINS (domain reverse proxy HTTPS Anda)
# - ALLOW_PRIVATE_WEBHOOKS=true (jika SakhaNet Billing di LAN lokal)

# 3. Install dependensi dan siapkan database
npm install
npm run db:generate
npm run db:push
npm run db:seed

# 4. Build frontend produksi
npm run build

# 5. Jalankan dengan PM2
pm2 start ecosystem.config.cjs
pm2 save
```

## 3. Instalasi dengan Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

Data database (`database/`), sesi WhatsApp (`storage/sessions`), log (`storage/logs`), dan backup (`storage/backups`) dimount ke volume persisten.

## 4. Rekomendasi Keamanan Produksi (Reverse Proxy & HTTPS)

Jangan pernah mengekspos port `3000` langsung ke internet publik tanpa reverse proxy TLS (Nginx/Caddy) dan firewall.

Contoh konfigurasi Nginx dengan WebSocket proxy:

```nginx
server {
    listen 443 ssl http2;
    server_name wa.sakhanet.id;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
