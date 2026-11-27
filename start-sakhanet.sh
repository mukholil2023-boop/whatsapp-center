#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js belum terpasang. Install Node.js 20+ LTS dari https://nodejs.org"
  exit 1
fi

if [ ! -f ".env" ]; then
  echo "[1/3] Menyiapkan konfigurasi .env ..."
  cp .env.example .env
fi

if [ ! -d "node_modules" ]; then
  echo "[2/3] Menginstall dependensi (pertama kali saja)..."
  npm install --no-audit --no-fund --legacy-peer-deps
fi

echo "[3/3] Menjalankan SAKHANET WHATSAPP CENTER di http://localhost:3000 ..."
npm run dev
