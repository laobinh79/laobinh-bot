@echo off
REM Chay AI Ky Binh tren laptop cua thay (can Node 22: https://nodejs.org)
REM Lan dau se tai KataGo va mang no-ron (~200MB).
cd /d "%~dp0"
set SERVER_URL=https://laobinh-go.laobinh79.workers.dev
if "%BOT_SECRET%"=="" set /p BOT_SECRET=Nhap BOT_SECRET: 
node bot.js
pause
