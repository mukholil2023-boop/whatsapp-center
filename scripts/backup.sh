#!/usr/bin/env bash
set -euo pipefail

npx tsx -e "import { createFullBackup } from './backend/services/backup.service.js'; createFullBackup().then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(0); });"
