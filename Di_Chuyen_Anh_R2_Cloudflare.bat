@echo off
chcp 65001 >nul
title Crystal 5S Audit - R2 Photo Migration (Cloudflare)
cd /d "%~dp0"
node scripts\migrate_r2_photos.mjs %*
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" (
  echo [LOI] Qua trinh ket thuc voi ma loi %EXIT_CODE%. Hay xem chi tiet loi phia tren.
)
pause
exit /b %EXIT_CODE%
