@echo off
rem S Hub - Socin cho Windows. Bam dup file nay de chay.
cd /d "%~dp0"
where node >nul 2>nul || (echo Chua cai Node.js. Cai bang: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
if not exist config.json copy config.example.json config.json >nul
rem Mo giao dien kem ma giao dien (uiauth.js) de quan ly duoc cong MCP
start "" /b powershell -NoProfile -Command "Start-Sleep 3; Start-Process (node uiauth.js url 4777)"
node server.js
pause
