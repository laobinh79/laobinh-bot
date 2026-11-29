@echo off
chcp 65001 >nul
REM Chạy AI Kỳ Binh trên laptop của thầy (cần Node 22: https://nodejs.org)
REM Lần đầu sẽ tải KataGo và mạng nơ-ron (~200MB).
cd /d "%~dp0"
set SERVER_URL=https://laobinh-go.laobinh79.workers.dev
if "%BOT_SECRET%"=="" set /p BOT_SECRET=Nhập BOT_SECRET: 
node bot.js
pause
