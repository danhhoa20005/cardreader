@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title SERVER WEB TONG CMIS 24/7 — KHOI CHAY NHANH 1 CHAM
cd /d "%~dp0"
set "SERVER_DIR=%~dp0"
if "%SERVER_DIR:~-1%"=="\" set "SERVER_DIR=%SERVER_DIR:~0,-1%"

:: Doc cong PORT tu .env (mac dinh 5008)
set "PORT=5008"
if exist "%SERVER_DIR%\.env" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%SERVER_DIR%\.env") do (
    set "_K=%%A"
    set "_K=!_K: =!"
    if /i "!_K!"=="PORT" (
      set "_V=%%B"
      for /f "tokens=1 delims=#" %%C in ("!_V!") do set "_V=%%C"
      set "_V=!_V: =!"
      set "_V=!_V:"=!"
      set "_V=!_V:'=!"
      if not "!_V!"=="" set "PORT=!_V!"
    )
  )
)

:: Cho phep ep chay lai trinh cai dat day du qua server.bat --install
if /i "%~1"=="--install" goto :RUN_FULL_INSTALLER

:: 1. Neu Server dang chay ngam 24/7 san tren cong %PORT% -> mo ngay Web Quan Tri (<1 giay, khong ngat ket noi TV Box)
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if ($r.ok) { exit 0 } } catch {}; exit 1"
if !errorlevel! equ 0 (
  echo [OK] Server Web Tong CMIS dang hoat dong 24/7 tai http://localhost:%PORT%
  start "" "http://localhost:%PORT%"
  exit /b 0
)

:: 2. Neu may da cai dat dich vu ngam (co cmis-ensure-running.ps1) nhung dang tam dung -> bat lai ngay va mo trinh duyet
if exist "%SERVER_DIR%\bin\cmis-ensure-running.ps1" (
  echo [*] Dang khoi dong Server Web Tong CMIS ngam 24/7 tai cong %PORT%...
  net start MongoDB >nul 2>&1
  powershell -NoProfile -ExecutionPolicy Bypass -Command "& '%SERVER_DIR%\bin\cmis-ensure-running.ps1'; for($i=0;$i -lt 24;$i++){ try { $r=Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if($r.ok){ Start-Process 'http://localhost:%PORT%'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"
  if !errorlevel! equ 0 (
    echo [OK] Da khoi dong Server va mo giao dien http://localhost:%PORT%
    exit /b 0
  )
)

:: 3. May moi giai nen lan dau (chua co Node.js / MongoDB / Dich vu 24/7) -> tu dong chay bo cai tron goi A-Z
:RUN_FULL_INSTALLER
echo [*] Lan chay dau tien tren may nay -> Dang tu dong cai dat ^& khoi chay Server 24/7 tron goi...
call "%SERVER_DIR%\CAI_DAT_SERVER_24x7_WINDOWS.bat" %*
exit /b %errorlevel%
