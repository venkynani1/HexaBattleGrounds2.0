@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --omit=dev
if not exist dist\server\index.js (
  call npm install
  call npm run build
)
node dist\server\index.js
pause
