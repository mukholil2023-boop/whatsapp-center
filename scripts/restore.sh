#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Penggunaan: ./scripts/restore.sh <nama-file-bundle.enc>"
  exit 1
fi

FILE="$1"
npx tsx -e "import { restoreEncryptedBundle } from './backend/services/backup.service.js'; restoreEncryptedBundle(process.argv[1]).then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(0); });" "$FILE"
