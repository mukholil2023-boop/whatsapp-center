@echo off
title SAKHANET WHATSAPP CENTER
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% equ 0 goto :node_ok
if exist "C:\Program Files\nodejs\node.exe" set "PATH=%PATH%;C:\Program Files\nodejs"
where node >nul 2>nul
if %errorlevel% equ 0 goto :node_ok

echo.
echo [ERROR] Node.js belum terpasang di PC ini!
echo Silakan download dan install Node.js LTS dari:
echo https://nodejs.org
echo Setelah selesai install, jalankan ulang file ini.
echo.
pause
exit /b 1

:node_ok
for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js terdeteksi: %NODE_VER%

if exist ".env" goto :env_ok
echo [1/3] Membuat file konfigurasi .env ...
copy /y ".env.example" ".env" >nul

:env_ok
if exist "node_modules\tsx" goto :deps_ok
echo [2/3] Menginstall paket aplikasi (pertama kali saja, tunggu beberapa menit)...
call npm install --no-audit --no-fund --legacy-peer-deps
if %errorlevel% neq 0 goto :install_fail

:deps_ok
echo [3/3] Menyalakan server SAKHANET WHATSAPP CENTER...
echo Tunggu sebentar, browser akan terbuka otomatis ke http://localhost:3000 setelah server siap.
echo (Jangan tutup jendela CMD ini selama gateway berjalan)
echo.
start "" /min powershell -NoProfile -Command "for ($i=0; $i -lt 45; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/v1/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process 'http://localhost:3000'; exit } } catch {} Start-Sleep -Seconds 1 }"
call npm run dev
echo.
echo [INFO] Server berhenti.
pause
exit /b 0

:install_fail
echo.
echo [ERROR] Gagal menjalankan npm install. Pastikan koneksi internet aktif lalu coba lagi.
echo.
pause
exit /b 1
