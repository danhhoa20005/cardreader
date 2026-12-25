@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ================================================================
echo  MO KHOA TV BOX 1 LAN VINH VIEN (DEVICE OWNER - THAY THE ROOT)
echo ================================================================

set "ADB_BIN="
where adb >nul 2>&1 && set "ADB_BIN=adb"
if "%ADB_BIN%"=="" if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB_BIN=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if "%ADB_BIN%"=="" if exist "%CD%\adb.exe" set "ADB_BIN=%CD%\adb.exe"
if "%ADB_BIN%"=="" if exist "%CD%\.platform-tools\platform-tools\adb.exe" set "ADB_BIN=%CD%\.platform-tools\platform-tools\adb.exe"

if "%ADB_BIN%"=="" (
  echo [+] May tinh chua co ADB - dang tu dong tai cong cu chinh chu Google ^(5 giay^)...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; New-Item -ItemType Directory -Force -Path '.platform-tools' | Out-Null; Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile '.platform-tools\pt.zip'; Expand-Archive -Path '.platform-tools\pt.zip' -DestinationPath '.platform-tools' -Force; Remove-Item '.platform-tools\pt.zip' -Force"
  if exist "%CD%\.platform-tools\platform-tools\adb.exe" (
    set "ADB_BIN=%CD%\.platform-tools\platform-tools\adb.exe"
    echo [OK] Da tai xong cong cu ADB!
  ) else (
    echo [LOI] Khong tai duoc platform-tools. Kiem tra ket noi Internet roi thu lai.
    pause
    exit /b 1
  )
)

echo.
echo Luu y nhanh tren TV Box ^(neu chua bat Go loi USB / ADB^):
echo   Vao Cai dat -^> Tuy chon thiet bi -^> Gioi thieu -^> bam 7 lan vao "Ban dung (Build)"
echo   -^> quay ra vao "Tuy chon nha phat trien" -^> bat "Go loi USB (USB debugging)".
echo.
set "BOX_IP="
set /p BOX_IP="Nhap IP mang LAN cua TV Box (VD: 192.168.1.55, hoac Enter neu cam cap USB): "
set "BOX_IP=%BOX_IP: =%"

set "TARGET_S="
if not "%BOX_IP%"=="" (
  echo %BOX_IP% | find ":" >nul
  if errorlevel 1 (
    set "TARGET_ADDR=%BOX_IP%:5555"
  ) else (
    set "TARGET_ADDR=%BOX_IP%"
  )
  echo [+] Dang ket noi toi TV Box tai !TARGET_ADDR! ...
  "%ADB_BIN%" connect !TARGET_ADDR!
  echo [!] Neu tren man hinh Tivi hien bang hoi "Cho phep go loi USB?", hay tich "Luon cho phep" roi bam OK!
  timeout /t 3 >nul
  "%ADB_BIN%" connect !TARGET_ADDR! >nul 2>&1
  set "TARGET_S=-s !TARGET_ADDR!"
)

echo Dang cho ket noi TV Box...
"%ADB_BIN%" %TARGET_S% wait-for-device

echo.
echo Chon phan mem muon mo khoa toan quyen tren TV Box:
echo   [1] PM Cham Cong Van Tay ^& Khuon Mat (paluzz)
echo   [2] PM Quet The Don Tra USB (cardreader)
echo   [3] Cai ^& Mo khoa ca 2 phan mem (Mac dinh)
set "MODE_CHOICE=3"
set /p MODE_CHOICE="Lua chon (1/2/3, Enter = 3): "

set "PALUZZ_APK="
for /f "delims=" %%F in ('dir /b /o-d "..\ChamCong_DiemDanh_v*.apk" "..\paluzz-v*.apk" "ChamCong_DiemDanh_v*.apk" "paluzz-v*.apk" "%USERPROFILE%\Downloads\ChamCong_DiemDanh_v*.apk" "%USERPROFILE%\Downloads\paluzz-v*.apk" 2^>nul') do (
  if "!PALUZZ_APK!"=="" (
    if exist "..\%%F" set "PALUZZ_APK=..\%%F"
    if exist "%%F" set "PALUZZ_APK=%%F"
    if exist "%USERPROFILE%\Downloads\%%F" set "PALUZZ_APK=%USERPROFILE%\Downloads\%%F"
  )
)

set "CARD_APK="
for /f "delims=" %%F in ('dir /b /o-d "..\CardReader_v*.apk" "..\cardreader-v*.apk" "CardReader_v*.apk" "cardreader-v*.apk" "%USERPROFILE%\Downloads\CardReader_v*.apk" "%USERPROFILE%\Downloads\cardreader-v*.apk" 2^>nul') do (
  if "!CARD_APK!"=="" (
    if exist "..\%%F" set "CARD_APK=..\%%F"
    if exist "%%F" set "CARD_APK=%%F"
    if exist "%USERPROFILE%\Downloads\%%F" set "CARD_APK=%USERPROFILE%\Downloads\%%F"
  )
)

"%ADB_BIN%" %TARGET_S% root >nul 2>&1
if not "%BOX_IP%"=="" "%ADB_BIN%" connect !TARGET_ADDR! >nul 2>&1

if "%MODE_CHOICE%"=="1" goto INSTALL_PALUZZ
if "%MODE_CHOICE%"=="3" goto INSTALL_PALUZZ
goto CHECK_CARD

:INSTALL_PALUZZ
if "%PALUZZ_APK%"=="" (
  "%ADB_BIN%" %TARGET_S% shell pm path com.edusing.chamcongtvbox >nul 2>&1
  if errorlevel 1 (
    echo [+] Dang tu tai APK PM Cham Cong ban moi nhat tu GitHub...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$m = Invoke-RestMethod 'https://raw.githubusercontent.com/danhhoa20005/paluzz/main/releases/version.json'; Invoke-WebRequest -Uri $m.apkUrl -OutFile 'ChamCong_DiemDanh_latest.apk'"
    if exist "ChamCong_DiemDanh_latest.apk" set "PALUZZ_APK=ChamCong_DiemDanh_latest.apk"
  )
)
if not "%PALUZZ_APK%"=="" (
  echo [+] Dang cai dat/cap nhat PM Cham Cong tu: %PALUZZ_APK%
  "%ADB_BIN%" %TARGET_S% install -r -g -d -i com.edusing.chamcongtvbox "%PALUZZ_APK%" || "%ADB_BIN%" %TARGET_S% install -r -g "%PALUZZ_APK%"
)
"%ADB_BIN%" %TARGET_S% shell dumpsys deviceidle whitelist +com.edusing.chamcongtvbox >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd deviceidle whitelist +com.edusing.chamcongtvbox >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox SYSTEM_ALERT_WINDOW allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox REQUEST_INSTALL_PACKAGES allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox PROJECT_MEDIA allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox WRITE_SETTINGS allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox RUN_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.edusing.chamcongtvbox RUN_ANY_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell pm grant com.edusing.chamcongtvbox android.permission.POST_NOTIFICATIONS >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell pm grant com.edusing.chamcongtvbox android.permission.WRITE_SECURE_SETTINGS >nul 2>&1

:CHECK_CARD
if "%MODE_CHOICE%"=="2" goto INSTALL_CARD
if "%MODE_CHOICE%"=="3" goto INSTALL_CARD
goto ENABLE_A11Y

:INSTALL_CARD
if "%CARD_APK%"=="" (
  "%ADB_BIN%" %TARGET_S% shell pm path com.example.cardreader >nul 2>&1
  if errorlevel 1 (
    echo [+] Dang tu tai APK PM Quet The ban moi nhat tu GitHub...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$m = Invoke-RestMethod 'https://raw.githubusercontent.com/danhhoa20005/cardreader/main/releases/version.json'; Invoke-WebRequest -Uri $m.apkUrl -OutFile 'CardReader_latest.apk'"
    if exist "CardReader_latest.apk" set "CARD_APK=CardReader_latest.apk"
  )
)
if not "%CARD_APK%"=="" (
  echo [+] Dang cai dat/cap nhat PM Quet The tu: %CARD_APK%
  "%ADB_BIN%" %TARGET_S% install -r -g -d -i com.example.cardreader "%CARD_APK%" || "%ADB_BIN%" %TARGET_S% install -r -g "%CARD_APK%"
)
"%ADB_BIN%" %TARGET_S% shell dumpsys deviceidle whitelist +com.example.cardreader >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd deviceidle whitelist +com.example.cardreader >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader SYSTEM_ALERT_WINDOW allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader REQUEST_INSTALL_PACKAGES allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader PROJECT_MEDIA allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader WRITE_SETTINGS allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader RUN_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell cmd appops set com.example.cardreader RUN_ANY_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell pm grant com.example.cardreader android.permission.POST_NOTIFICATIONS >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell pm grant com.example.cardreader android.permission.WRITE_SECURE_SETTINGS >nul 2>&1

:ENABLE_A11Y
if "%MODE_CHOICE%"=="1" (
  "%ADB_BIN%" %TARGET_S% shell settings put secure enabled_accessibility_services com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService
  "%ADB_BIN%" %TARGET_S% shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" %TARGET_S% shell settings put secure enabled_accessibility_services com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService
  "%ADB_BIN%" %TARGET_S% shell dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver
)
if "%MODE_CHOICE%"=="3" (
  "%ADB_BIN%" %TARGET_S% shell settings put secure enabled_accessibility_services com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService:com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService
  "%ADB_BIN%" %TARGET_S% shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver
)
"%ADB_BIN%" %TARGET_S% shell settings put secure accessibility_enabled 1
"%ADB_BIN%" %TARGET_S% shell svc power stayon true >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global stay_on_while_plugged_in 7 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put secure screensaver_enabled 0 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global hdmi_control_auto_device_off_enabled 0 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global wifi_sleep_policy 2 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global auto_time 1 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global auto_time_zone 1 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global window_animation_scale 0 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global transition_animation_scale 0 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell settings put global animator_duration_scale 0 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell locksettings set-disabled true >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell wm dismiss-keyguard >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell setprop persist.adb.tcp.port 5555 >nul 2>&1
"%ADB_BIN%" %TARGET_S% shell setprop service.adb.tcp.port 5555 >nul 2>&1
"%ADB_BIN%" %TARGET_S% tcpip 5555 >nul 2>&1
if not "%BOX_IP%"=="" "%ADB_BIN%" connect !TARGET_ADDR! >nul 2>&1

if "%MODE_CHOICE%"=="1" (
  "%ADB_BIN%" %TARGET_S% shell pm enable com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >nul 2>&1
  "%ADB_BIN%" %TARGET_S% shell cmd package set-home-activity com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >nul 2>&1
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" %TARGET_S% shell pm enable com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >nul 2>&1
  "%ADB_BIN%" %TARGET_S% shell cmd package set-home-activity com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >nul 2>&1
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" %TARGET_S% shell monkey -p com.example.cardreader -c android.intent.category.LAUNCHER 1 >nul 2>&1
) else (
  "%ADB_BIN%" %TARGET_S% shell monkey -p com.edusing.chamcongtvbox -c android.intent.category.LAUNCHER 1 >nul 2>&1
)

echo.
echo [HOAN TAT 100%%] TV Box da mo khoa toan quyen vinh vien (Khoi dong lai nguon tu xa + Tu cap nhat ngam + 24/7)!
pause
