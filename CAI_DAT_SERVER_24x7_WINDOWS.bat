@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title CAI DAT SERVER WEB TONG CMIS CHAY NGAM 24/24 (WINDOWS)
cd /d "%~dp0"
set "SERVER_DIR=%~dp0"
if "%SERVER_DIR:~-1%"=="\" set "SERVER_DIR=%SERVER_DIR:~0,-1%"
set "PORT=9090"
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

:: ============================================================================
:: 1. TU DONG XIN QUYEN ADMINISTRATOR (DE MO TUONG LUA LAN, CHONG NGU & CHAY KHI BAT NGUON)
:: ============================================================================
net session >nul 2>&1
if %errorlevel% neq 0 (
  if not "%~1"=="--no-elevate" (
    echo [*] Dang yeu cau quyen Quan tri vien ^(Administrator^) de cau hinh Server chay 24/24...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Start-Process -FilePath '%~f0' -WorkingDirectory '%SERVER_DIR%' -Verb RunAs -ErrorAction Stop } catch { Start-Process -FilePath '%~f0' -ArgumentList '--no-elevate' -WorkingDirectory '%SERVER_DIR%' }"
    exit /b 0
  )
)

echo ============================================================================
echo   CAI DAT TU DONG SERVER WEB TONG CMIS ^(CHAY NGAM XUYEN SUOT 24/24^)
echo ============================================================================
echo   Thu muc Server : %SERVER_DIR%
echo   Cong ket noi   : http://localhost:%PORT%  ^|  http://cmis.local:%PORT%
echo ============================================================================
echo.

:: ============================================================================
:: 2. TU DONG KIEM TRA HOAC TAI NODE.JS 20 LTS (KHONG CAN CAI TAY)
:: ============================================================================
set "NODE_EXE="
if exist "%SERVER_DIR%\bin\node\node.exe" set "NODE_EXE=%SERVER_DIR%\bin\node\node.exe"
if "%NODE_EXE%"=="" (
  for /f "delims=" %%N in ('where node 2^>nul') do (
    if "!NODE_EXE!"=="" set "NODE_EXE=%%N"
  )
)
if "%NODE_EXE%"=="" if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"

if "%NODE_EXE%"=="" (
  echo [1/6] May tinh chua co Node.js — Dang tu dong tai va cai dat Node.js 20 LTS...
  where winget >nul 2>&1
  if !errorlevel! equ 0 (
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent >nul 2>&1
    if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
  )
)

if "%NODE_EXE%"=="" (
  echo       Dang tai ban Node.js 20 LTS Portable chinh thuc tu nodejs.org...
  if not exist "%SERVER_DIR%\bin" mkdir "%SERVER_DIR%\bin"
if exist "%SERVER_DIR%\.cloudflared\config.yml" (
  if not exist "%USERPROFILE%\.cloudflared" mkdir "%USERPROFILE%\.cloudflared"
  xcopy /Y /Q "%SERVER_DIR%\.cloudflared\*" "%USERPROFILE%\.cloudflared\" >nul 2>&1
)
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $arch=if([Environment]::Is64BitOperatingSystem){'x64'}else{'x86'}; $ver='v20.19.0'; $zip=\"%SERVER_DIR%\bin\node-$ver-win-$arch.zip\"; $url=\"https://nodejs.org/dist/$ver/node-$ver-win-$arch.zip\"; Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing; Expand-Archive -Path $zip -DestinationPath '%SERVER_DIR%\bin' -Force; if(Test-Path '%SERVER_DIR%\bin\node'){Remove-Item '%SERVER_DIR%\bin\node' -Recurse -Force}; Rename-Item -Path \"%SERVER_DIR%\bin\node-$ver-win-$arch\" -NewName 'node'; Remove-Item $zip -Force"
  if exist "%SERVER_DIR%\bin\node\node.exe" set "NODE_EXE=%SERVER_DIR%\bin\node\node.exe"
)

if "%NODE_EXE%"=="" (
  echo [LOI] Khong the tai Node.js ^(kiem tra mang Internet^). Hay tai tai https://nodejs.org roi chay lai file nay!
  pause
  exit /b 1
)
echo [1/6] OK Node.js: "%NODE_EXE%"

:: ============================================================================
:: 3. CAU HINH NGUON DIEN MAY CHU 24/24 (KHONG SLEEP, GAP LAPTOP VAN CHAY, GIU CARD LAN)
:: ============================================================================
echo [2/6] Dang toi uu che do Nguon dien 24/24 ^(Chong Sleep, Hibernate ^& Gap man hinh Laptop^)...
powercfg /change standby-timeout-ac 0 >nul 2>&1
powercfg /change hibernate-timeout-ac 0 >nul 2>&1
powercfg /change disk-timeout-ac 0 >nul 2>&1
powercfg /change monitor-timeout-ac 15 >nul 2>&1
:: Gap nap man hinh Laptop khi cam sac = Khong tat may (0 = Do Nothing)
powercfg -setacvalueindex SCHEME_CURRENT 4f971e89-eebd-4455-a8de-9e59040e7347 5ca83367-6e45-459f-a27b-476b1d01c936 0 >nul 2>&1
:: Tat che do tiet kiem dien USB & PCIe / Card mang
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 >nul 2>&1
powercfg -setactive SCHEME_CURRENT >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Disable-NetAdapterPowerManagement -NoRestart -ErrorAction SilentlyContinue } catch {}" >nul 2>&1

:: ============================================================================
:: 4. MO TUONG LUA WINDOWS DEFENDER FIREWALL CHO MANG LAN (TCP 9090, UDP 53541, UDP 5353)
:: ============================================================================
echo [3/6] Dang mo cong Tuong lua LAN ^(TCP %PORT%, UDP 53541 tu tim TV Box, UDP 5353 cmis.local^)...
netsh advfirewall firewall delete rule name="CMIS Central Server HTTP WS" >nul 2>&1
netsh advfirewall firewall delete rule name="CMIS Central Server UDP Discovery" >nul 2>&1
netsh advfirewall firewall add rule name="CMIS Central Server HTTP WS" dir=in action=allow protocol=TCP localport=%PORT% profile=any >nul 2>&1
netsh advfirewall firewall add rule name="CMIS Central Server UDP Discovery" dir=in action=allow protocol=UDP localport=53541,5353 profile=any >nul 2>&1

:: ============================================================================
:: 5. DANG KY DICH VU CHAY NGAM 24/24 & TU BAT KHI CO DIEN (KE CA CHUA GO MAT KHAU WINDOWS)
:: ============================================================================
echo [4/6] Dang cai dat Dich vu chay ngam 24/24 ^(tu bat ngay khi mat dien co lai^)...
if not exist "%SERVER_DIR%\bin" mkdir "%SERVER_DIR%\bin"
if exist "%SERVER_DIR%\.cloudflared\config.yml" (
  if not exist "%USERPROFILE%\.cloudflared" mkdir "%USERPROFILE%\.cloudflared"
  xcopy /Y /Q "%SERVER_DIR%\.cloudflared\*" "%USERPROFILE%\.cloudflared\" >nul 2>&1
)

set "VBS_RUNNER=%SERVER_DIR%\bin\cmis-background-runner.vbs"
(
  echo Set WshShell = CreateObject^("WScript.Shell"^)
  echo WshShell.CurrentDirectory = "%SERVER_DIR%"
  echo WshShell.Run """%NODE_EXE%"" ""%SERVER_DIR%\cardreader-central-server.js""", 0, False
) > "%VBS_RUNNER%"

:: Cai vao Startup cua User hien tai
"%NODE_EXE%" "%SERVER_DIR%\cardreader-central-server.js" --install-autostart >nul 2>&1

:: Cai Task Scheduler cap He thong (ONSTART khi vua bat nguon + ONLOGON khi dang nhap)
schtasks /Delete /TN "CMIS_Central_Server_24x7_Boot" /F >nul 2>&1
schtasks /Delete /TN "CMIS_Central_Server_24x7_Logon" /F >nul 2>&1
schtasks /Create /TN "CMIS_Central_Server_24x7_Boot" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "wscript.exe \"%VBS_RUNNER%\"" /F >nul 2>&1
schtasks /Create /TN "CMIS_Central_Server_24x7_Logon" /SC ONLOGON /RL HIGHEST /TR "wscript.exe \"%VBS_RUNNER%\"" /F >nul 2>&1

:: Tao bieu tuong mo nhanh ngoai Desktop
if exist "%USERPROFILE%\Desktop" (
  (
    echo [InternetShortcut]
    echo URL=http://localhost:%PORT%
  ) > "%USERPROFILE%\Desktop\Mo Web Tong CMIS 24-7.url"
)

:: ============================================================================
:: 6. KHOI DONG NGAM NGAY LAP TUC & XAC MINH SERVER SONG 100%
:: ============================================================================
echo [5/6] Dang khoi chay Dich vu Server CMIS ngam 24/24...
:: Neu chua chay tren cong 9090 thi bat ngay qua wscript ngam (dong cua so nay Server van song 24/24)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$alive=$false; try { $r=Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if($r.ok){$alive=$true} } catch {}; if(-not $alive){ Start-Process -FilePath 'wscript.exe' -ArgumentList '\"%VBS_RUNNER%\"' -WindowStyle Hidden }"

echo [6/6] Dang kiem tra ket noi va tu dong mo giao dien Quan tri Web...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ok=$false; for($i=0;$i -lt 25;$i++){ try { $r=Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if($r.ok){ $ok=$true; Write-Host ('      -> THANH CONG! CMIS Server v' + $r.version + ' dang chay 24/24 tai cong :' + $r.port) -ForegroundColor Green; break } } catch {}; Start-Sleep -Milliseconds 500 }; if($ok){ Start-Process 'http://localhost:%PORT%' } else { Write-Host '      [CANH BAO] Chua nhan phan hoi cong %PORT%, hay kiem tra phan mem chiem cong.' -ForegroundColor Yellow }"

echo.
echo ============================================================================
echo   HOAN TAT 100%%! MAY TINH NAY DA TRO THANH SERVER TRUNG TAM CHAY 24/24!
echo ============================================================================
echo   - Trang quan tri tren may nay : http://localhost:%PORT%
echo   - Truy cap trong mang LAN     : http://cmis.local:%PORT%  ^(hoac http://webtong.local:%PORT%^)
echo   - Tai khoan dang nhap lan dau : admin  /  admin123
echo   - Chay ngam vinh vien         : BAN CO THE DONG CUA SO NAY ^(Server van chay 24/24!^)
echo   - Gap nap Laptop / Mat dien   : Giu nguyen ket noi, co dien bat may tu chay lai!
echo   - Dieu khien tu nha ^(4G/WiFi^): Vao muc "Ten mien cmis.io.vn ^& Cai dat" dan Token Tunnel.
echo ============================================================================
pause
