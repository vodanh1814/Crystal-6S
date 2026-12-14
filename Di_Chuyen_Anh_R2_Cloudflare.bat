@echo off
chcp 65001 >nul
title Crystal 5S Audit - Di Chuyển 100%% Ảnh R2 Sang Tài Khoản Cloudflare Mới
cd /d "%~dp0"
node scripts\migrate_r2_photos.mjs
pause
