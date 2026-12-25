@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title CAI DAT VA CHAY SERVER WEB TONG CMIS 24/24 (1 FILE TRON GOI)
cd /d "%~dp0"
set "SERVER_DIR=%~dp0"
if "%SERVER_DIR:~-1%"=="\" set "SERVER_DIR=%SERVER_DIR:~0,-1%"

set "PORT=5008"
set "PRIMARY_DOMAIN=cmis.io.vn"
if not exist "%SERVER_DIR%\.env" if exist "%SERVER_DIR%\.env.example" (
  copy /Y "%SERVER_DIR%\.env.example" "%SERVER_DIR%\.env" >nul 2>&1
)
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
    if /i "!_K!"=="PRIMARY_DOMAIN" (
      set "_D=%%B"
      for /f "tokens=1 delims=#" %%C in ("!_D!") do set "_D=%%C"
      set "_D=!_D: =!"
      set "_D=!_D:"=!"
      set "_D=!_D:'=!"
      if not "!_D!"=="" set "PRIMARY_DOMAIN=!_D!"
    )
  )
)

:: ============================================================================
:: 1. TU DONG XIN QUYEN ADMINISTRATOR (DE MO TUONG LUA LAN, CHONG NGU & CHAY KHI BAT NGUON)
:: ============================================================================
net session >nul 2>&1
if %errorlevel% neq 0 (
  if not "%~1"=="--no-elevate" (
    echo [*] Dang yeu cau quyen Quan tri vien ^(Administrator^) de cai dat Server chay 24/24...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Start-Process -FilePath '%~f0' -WorkingDirectory '%SERVER_DIR%' -Verb RunAs -ErrorAction Stop } catch { Start-Process -FilePath '%~f0' -ArgumentList '--no-elevate' -WorkingDirectory '%SERVER_DIR%' }"
    exit /b 0
  )
)

echo ============================================================================
echo   CAI DAT ^& KHOI CHAY TRON GOI SERVER WEB TONG CMIS ^(CHAY NGAM 24/24^)
echo ============================================================================
echo   - Thu muc Server : %SERVER_DIR%
echo   - Cong quan tri  : http://localhost:%PORT%  ^|  http://cmis.local:%PORT%
echo   - Ten mien       : https://%PRIMARY_DOMAIN%
echo ============================================================================
echo.

:: ============================================================================
:: 2. TU DONG KIEM TRA HOAC TAI NODE.JS 20 LTS (arm64 / x64 / x86 — KHONG CAN CAI TAY)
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
  echo [1/6] May tinh chua co Node.js -> Dang tu dong tai va cai dat Node.js 20 LTS...
  where winget >nul 2>&1
  if !errorlevel! equ 0 (
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent >nul 2>&1
    if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
  )
)

if "%NODE_EXE%"=="" (
  echo       Dang tai ban Node.js 20 LTS Portable chinh thuc tu nodejs.org...
  if not exist "%SERVER_DIR%\bin" mkdir "%SERVER_DIR%\bin"
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $pa=$env:PROCESSOR_ARCHITECTURE; $arch=if($pa -eq 'ARM64'){'arm64'}elseif([Environment]::Is64BitOperatingSystem){'x64'}else{'x86'}; $ver='v20.19.0'; $zip=\"%SERVER_DIR%\bin\node-$ver-win-$arch.zip\"; $url=\"https://nodejs.org/dist/$ver/node-$ver-win-$arch.zip\"; Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing; Expand-Archive -Path $zip -DestinationPath '%SERVER_DIR%\bin' -Force; if(Test-Path '%SERVER_DIR%\bin\node'){Remove-Item '%SERVER_DIR%\bin\node' -Recurse -Force}; Rename-Item -Path \"%SERVER_DIR%\bin\node-$ver-win-$arch\" -NewName 'node'; Remove-Item $zip -Force"
  if exist "%SERVER_DIR%\bin\node\node.exe" set "NODE_EXE=%SERVER_DIR%\bin\node\node.exe"
)

if "%NODE_EXE%"=="" (
  echo [LOI] Khong the tai Node.js ^(kiem tra mang Internet^). Hay tai tai https://nodejs.org roi chay lai file nay!
  pause
  exit /b 1
)
echo [1/6] OK Node.js: "%NODE_EXE%"

:: Dam bao driver MongoDB (node_modules\mongodb) va dich vu MongoDB Server (neu dung localhost:27017)
if not exist "%SERVER_DIR%\node_modules\mongodb" (
  for %%D in ("%NODE_EXE%") do if exist "%%~dpDnpm.cmd" call "%%~dpDnpm.cmd" install --omit=dev --no-audit --no-fund >nul 2>&1
)
where mongod >nul 2>&1
if !errorlevel! neq 0 (
  if not exist "%ProgramFiles%\MongoDB\Server" if not exist "%SERVER_DIR%\bin\mongodb\bin\mongod.exe" (
    where winget >nul 2>&1
    if !errorlevel! equ 0 (
      echo       Dang tu dong cai dat MongoDB Community Server qua Winget...
      winget install -e --id MongoDB.Server --accept-package-agreements --accept-source-agreements --silent >nul 2>&1
    )
  )
)
net start MongoDB >nul 2>&1

:: ============================================================================
:: 3. DONG BO CAU HINH TEN MIEN & TU CAI CONG CU CLOUDFLARE TUNNEL
:: ============================================================================
echo [2/6] Dang dong bo cau hinh ten mien ^& cong cu Cloudflare Tunnel...
if not exist "%SERVER_DIR%\bin" mkdir "%SERVER_DIR%\bin"
if exist "%SERVER_DIR%\.cloudflared\config.yml" (
  if not exist "%USERPROFILE%\.cloudflared" mkdir "%USERPROFILE%\.cloudflared"
  xcopy /Y /Q "%SERVER_DIR%\.cloudflared\*" "%USERPROFILE%\.cloudflared\" >nul 2>&1
)
"%NODE_EXE%" "%SERVER_DIR%\cardreader-central-server.js" --ensure-cloudflared

:: ============================================================================
:: 4. CAU HINH NGUON DIEN MAY CHU 24/24 & MO TUONG LUA MANG LAN
:: ============================================================================
echo [3/6] Dang toi uu Nguon dien 24/24 ^(Chong Sleep, Gap Laptop van chay^) ^& Mo Tuong lua LAN...
powercfg /change standby-timeout-ac 0 >nul 2>&1
powercfg /change hibernate-timeout-ac 0 >nul 2>&1
powercfg /change disk-timeout-ac 0 >nul 2>&1
powercfg /change monitor-timeout-ac 15 >nul 2>&1
powercfg -setacvalueindex SCHEME_CURRENT 4f971e89-eebd-4455-a8de-9e59040e7347 5ca83367-6e45-459f-a27b-476b1d01c936 0 >nul 2>&1
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 >nul 2>&1
powercfg -setactive SCHEME_CURRENT >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Disable-NetAdapterPowerManagement -NoRestart -ErrorAction SilentlyContinue } catch {}" >nul 2>&1

netsh advfirewall firewall delete rule name="CMIS Central Server HTTP WS" >nul 2>&1
netsh advfirewall firewall delete rule name="CMIS Central Server UDP Discovery" >nul 2>&1
netsh advfirewall firewall add rule name="CMIS Central Server HTTP WS" dir=in action=allow protocol=TCP localport=%PORT% profile=any >nul 2>&1
netsh advfirewall firewall add rule name="CMIS Central Server UDP Discovery" dir=in action=allow protocol=UDP localport=53541,5353 profile=any >nul 2>&1

:: ============================================================================
:: 5. DANG KY DICH VU CHAY NGAM 24/24 (CHONG TRUNG TIEN TRINH) & KHOI CHAY NGAY
:: ============================================================================
echo [4/6] Dang dang ky Dich vu chay ngam 24/24 ^(tu bat ngay khi mat dien co lai^)...
set "PORT=%PORT%"
"%NODE_EXE%" "%SERVER_DIR%\cardreader-central-server.js" --install-autostart >nul 2>&1
set "PS_GUARD=%SERVER_DIR%\bin\cmis-ensure-running.ps1"

schtasks /Delete /TN "CMIS_Central_Server_24x7_Boot" /F >nul 2>&1
schtasks /Delete /TN "CMIS_Central_Server_24x7_Logon" /F >nul 2>&1
schtasks /Create /TN "CMIS_Central_Server_24x7_Boot" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%PS_GUARD%\"" /F >nul 2>&1
schtasks /Create /TN "CMIS_Central_Server_24x7_Logon" /SC ONLOGON /RL HIGHEST /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%PS_GUARD%\"" /F >nul 2>&1

if exist "%USERPROFILE%\Desktop" (
  (
    echo [InternetShortcut]
    echo URL=http://localhost:%PORT%
  ) > "%USERPROFILE%\Desktop\Mo Web Tong CMIS 24-7.url"
)

echo [5/6] Dang khoi dong Dich vu Server CMIS ngam 24/24 voi cau hinh moi nhat...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*cardreader-central-server.js*' -or $_.CommandLine -like '*backend*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 700; & '%PS_GUARD%'"

echo [6/6] Dang xac minh Server song 100%% va mo giao dien Web Quan Tri...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ok=$false; for($i=0;$i -lt 30;$i++){ try { $r=Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2; if($r.ok){ $ok=$true; Write-Host ('      -> THANH CONG! CMIS Server v' + $r.version + ' dang chay 24/24 tai cong :' + $r.port) -ForegroundColor Green; break } } catch {}; Start-Sleep -Milliseconds 500 }; if($ok){ Start-Process 'http://localhost:%PORT%' } else { Write-Host '      [CANH BAO] Chua nhan phan hoi cong %PORT%, hay kiem tra phan mem chiem cong.' -ForegroundColor Yellow }"

set "CRED_HINT=admin ^& admin_phu ^(xem mat khau trong file TAI_KHOAN_ADMIN.local.txt^)"
if not exist "%SERVER_DIR%\TAI_KHOAN_ADMIN.local.txt" if not exist "%SERVER_DIR%\.tai-khoan-admin.local.txt" (
  set "CRED_HINT=admin ^(theo ADMIN_PASSWORD trong .env hoac mat khau da doi^)"
)

echo.
echo ============================================================================
echo   HOAN TAT 100%%! MAY TINH NAY DA CAI DAT ^& CHAY SERVER CMIS 24/24!
echo ============================================================================
echo   - Mo tren may tinh nay    : http://localhost:%PORT%
echo   - Truy cap trong mang LAN : http://cmis.local:%PORT%  ^(hoac IP LAN :%PORT%^)
echo   - Truy cap tu xa Internet : https://%PRIMARY_DOMAIN%
echo   - Tai khoan Quan tri vien : %CRED_HINT%
echo   - Chay ngam vinh vien     : BAN CO THE DONG CUA SO NAY ^(Server van chay 24/24!^)
echo   - Gap nap Laptop/Mat dien : Giu nguyen ket noi, co dien bat may tu chay lai!
echo ============================================================================
pause
