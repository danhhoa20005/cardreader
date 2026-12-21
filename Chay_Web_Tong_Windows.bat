@echo off
chcp 65001 >nul
title Web Tong Quan Tri TV Box Tu Xa (chamcongBox - Cong 9090)
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo ======================================================================
  echo  [CHUA CAI NODE.JS] May tinh nay chua cai Node.js.
  echo  Hay tai ban LTS mien phi tai: https://nodejs.org
  echo  hoac mo PowerShell chay: winget install OpenJS.NodeJS.LTS
  echo ======================================================================
  pause
  exit /b 1
)

echo Dang khoi dong Web Tong Quan Tri TV Box (cardreader + paluzz) tai http://localhost:9090 ...
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1500; Start-Process 'http://localhost:9090'" >nul 2>nul
node "%~dp0cardreader-central-server.js"
pause
