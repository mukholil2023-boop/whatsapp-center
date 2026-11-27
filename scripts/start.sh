#!/usr/bin/env bash
set -euo pipefail

echo "Menyiapkan database SakhaNet WhatsApp Center..."
npm run db:generate
npm run db:push
npm run db:seed

echo "Membangun frontend..."
npm run build

echo "Menjalankan SAKHANET WHATSAPP CENTER pada port ${PORT:-3000}..."
NODE_ENV=production npm start
