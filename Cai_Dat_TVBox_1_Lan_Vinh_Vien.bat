@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ================================================================
echo  NẠP TV BOX 1 LẦN DÙNG VĨNH VIỄN (TỰ CẬP NHẬT OTA TỪ XA 100%%)
echo ================================================================

set "ADB_BIN="
where adb >nul 2>&1 && set "ADB_BIN=adb"
if "%ADB_BIN%"=="" if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB_BIN=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if "%ADB_BIN%"=="" if exist "%CD%\adb.exe" set "ADB_BIN=%CD%\adb.exe"

if "%ADB_BIN%"=="" (
  echo [LOI] Chua tim thay cong cu adb.exe ^(Android Platform-Tools^).
  echo Hay tai platform-tools cua Google va giai nen adb.exe vao cung thu muc nay.
  pause
  exit /b 1
)

set /p BOX_IP="Nhap IP mang LAN cua TV Box (hoac bam Enter neu da cam cap USB): "
if not "%BOX_IP%"=="" (
  echo %BOX_IP% | find ":" >nul
  if errorlevel 1 (
    "%ADB_BIN%" connect %BOX_IP%:5555
  ) else (
    "%ADB_BIN%" connect %BOX_IP%
  )
)

echo Dang cho ket noi TV Box...
"%ADB_BIN%" wait-for-device

echo.
echo Chon ung dung muon nap cho TV Box:
echo   [1] Chi App Cham Cong Van Tay ^& Khuon Mat (paluzz)
echo   [2] Chi App Quet The Don Tra USB (cardreader)
echo   [3] Cai ca 2 ung dung tren cung TV Box (Mac dinh)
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

if "%MODE_CHOICE%"=="1" goto INSTALL_PALUZZ
if "%MODE_CHOICE%"=="3" goto INSTALL_PALUZZ
goto CHECK_CARD

:INSTALL_PALUZZ
if not "%PALUZZ_APK%"=="" (
  echo [+] Dang cai dat Paluzz tu: %PALUZZ_APK%
  "%ADB_BIN%" install -r -g -i com.edusing.chamcongtvbox "%PALUZZ_APK%" || "%ADB_BIN%" install -r -g "%PALUZZ_APK%"
)
"%ADB_BIN%" shell dumpsys deviceidle whitelist +com.edusing.chamcongtvbox >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.edusing.chamcongtvbox SYSTEM_ALERT_WINDOW allow >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.edusing.chamcongtvbox REQUEST_INSTALL_PACKAGES allow >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.edusing.chamcongtvbox RUN_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" shell pm grant com.edusing.chamcongtvbox android.permission.POST_NOTIFICATIONS >nul 2>&1
"%ADB_BIN%" shell pm grant com.edusing.chamcongtvbox android.permission.WRITE_SECURE_SETTINGS >nul 2>&1

:CHECK_CARD
if "%MODE_CHOICE%"=="2" goto INSTALL_CARD
if "%MODE_CHOICE%"=="3" goto INSTALL_CARD
goto ENABLE_A11Y

:INSTALL_CARD
if not "%CARD_APK%"=="" (
  echo [+] Dang cai dat CardReader tu: %CARD_APK%
  "%ADB_BIN%" install -r -g -i com.example.cardreader "%CARD_APK%" || "%ADB_BIN%" install -r -g "%CARD_APK%"
)
"%ADB_BIN%" shell dumpsys deviceidle whitelist +com.example.cardreader >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.example.cardreader SYSTEM_ALERT_WINDOW allow >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.example.cardreader REQUEST_INSTALL_PACKAGES allow >nul 2>&1
"%ADB_BIN%" shell cmd appops set com.example.cardreader RUN_IN_BACKGROUND allow >nul 2>&1
"%ADB_BIN%" shell pm grant com.example.cardreader android.permission.POST_NOTIFICATIONS >nul 2>&1
"%ADB_BIN%" shell pm grant com.example.cardreader android.permission.WRITE_SECURE_SETTINGS >nul 2>&1

:ENABLE_A11Y
if "%MODE_CHOICE%"=="1" (
  "%ADB_BIN%" shell settings put secure enabled_accessibility_services com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService
  "%ADB_BIN%" shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver >nul 2>&1
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" shell settings put secure enabled_accessibility_services com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService
  "%ADB_BIN%" shell dpm set-device-owner com.example.cardreader/.CardReaderDeviceAdminReceiver >nul 2>&1
)
if "%MODE_CHOICE%"=="3" (
  "%ADB_BIN%" shell settings put secure enabled_accessibility_services com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService:com.example.cardreader/com.example.cardreader.CardReaderAccessibilityService
  "%ADB_BIN%" shell dpm set-device-owner com.edusing.chamcongtvbox/.service.TvDeviceAdminReceiver >nul 2>&1
)
"%ADB_BIN%" shell settings put secure accessibility_enabled 1
"%ADB_BIN%" shell svc power stayon true >nul 2>&1
"%ADB_BIN%" shell settings put global stay_on_while_plugged_in 7 >nul 2>&1
"%ADB_BIN%" shell settings put secure screensaver_enabled 0 >nul 2>&1
"%ADB_BIN%" shell settings put global hdmi_control_auto_device_off_enabled 0 >nul 2>&1
"%ADB_BIN%" shell settings put global wifi_sleep_policy 2 >nul 2>&1
"%ADB_BIN%" shell settings put global auto_time 1 >nul 2>&1
"%ADB_BIN%" shell settings put global auto_time_zone 1 >nul 2>&1
"%ADB_BIN%" shell settings put global window_animation_scale 0 >nul 2>&1
"%ADB_BIN%" shell settings put global transition_animation_scale 0 >nul 2>&1
"%ADB_BIN%" shell settings put global animator_duration_scale 0 >nul 2>&1
"%ADB_BIN%" shell locksettings set-disabled true >nul 2>&1
"%ADB_BIN%" shell wm dismiss-keyguard >nul 2>&1
"%ADB_BIN%" shell setprop persist.adb.tcp.port 5555 >nul 2>&1
"%ADB_BIN%" shell setprop service.adb.tcp.port 5555 >nul 2>&1
"%ADB_BIN%" tcpip 5555 >nul 2>&1
if not "%BOX_IP%"=="" (
  echo %BOX_IP% | find ":" >nul
  if errorlevel 1 (
    "%ADB_BIN%" connect %BOX_IP%:5555 >nul 2>&1
  ) else (
    "%ADB_BIN%" connect %BOX_IP% >nul 2>&1
  )
)
if "%MODE_CHOICE%"=="1" (
  "%ADB_BIN%" shell pm enable com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >nul 2>&1
  "%ADB_BIN%" shell cmd package set-home-activity com.edusing.chamcongtvbox/com.edusing.chamcongtvbox.TvHomeLauncherAlias >nul 2>&1
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" shell pm enable com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >nul 2>&1
  "%ADB_BIN%" shell cmd package set-home-activity com.example.cardreader/com.example.cardreader.TvHomeLauncherAlias >nul 2>&1
)
if "%MODE_CHOICE%"=="2" (
  "%ADB_BIN%" shell monkey -p com.example.cardreader -c android.intent.category.LAUNCHER 1 >nul 2>&1
) else (
  "%ADB_BIN%" shell monkey -p com.edusing.chamcongtvbox -c android.intent.category.LAUNCHER 1 >nul 2>&1
)

echo.
echo [HOAN TAT 100%%] TV Box da duoc cap du quyen 24/7 va tu dong cap nhat OTA vinh vien!
echo Tu nay moi ban cap nhat tren GitHub se tu dong tai va cai dat tu xa khong can toi tan noi.
pause
