package com.example.cardreader

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Bundle
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.InputDevice
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.LanConstants
import com.example.cardreader.lan.QrCodeHelper
import com.example.cardreader.lan.ScreenType
import com.example.cardreader.lan.UpdateStatus

/**
 * Màn hình 1 (`MainActivity`):
 * - Giữ trọn vẹn luồng cấu hình tài khoản, cổng điều khiển LAN `http://dontra.local:8686` (kèm IP + QR)
 *   và nút Cập nhật ứng dụng qua GitHub.
 * - Hỗ trợ vận hành ngay cả khi khởi động TV Box lúc mất mạng: vẫn tự đếm ngược vào chế độ Quẹt Thẻ Ngoại Tuyến,
 *   và nếu học sinh quẹt thẻ USB ngay trong lúc đang đếm ngược thì ghi nhận luôn mã thẻ đầu tiên rồi mở thẳng màn hình Đón Trả.
 */
class MainActivity : FragmentActivity() {

    companion object {
        @Volatile
        private var hasPromptedOverlayOnceInSession = false
    }

    private lateinit var tvDeviceTitle: TextView
    private lateinit var tvHwBoxBadge: TextView
    private lateinit var rgSystemDomain: RadioGroup
    private lateinit var rbDomainDontra: RadioButton
    private lateinit var rbDomainDiemdanh: RadioButton
    private lateinit var rbDomainPaluzz: RadioButton
    private lateinit var etUsername: EditText
    private lateinit var etPassword: EditText
    private lateinit var etDeviceName: EditText
    private lateinit var etSchoolGroup: EditText
    private lateinit var btnSaveAndConnect: Button
    private lateinit var tvWarning: TextView
    private lateinit var tvCountdown: TextView

    private lateinit var tvLanStatusBadge: TextView
    private lateinit var tvLanDomainUrl: TextView
    private lateinit var tvLanIpUrl: TextView
    private lateinit var ivLanQr: ImageView
    private lateinit var tvCentralTitle: TextView
    private lateinit var tvRootStatusBadge: TextView
    private lateinit var tvCentralStatus: TextView
    private lateinit var etCentralServerUrl: EditText
    private lateinit var tvVersionLabel: TextView
    private lateinit var etGithubRepo: EditText
    private lateinit var tvUpdateStatus: TextView
    private lateinit var btnGithubUpdate: Button
    private lateinit var btnUnlockBoxOneClick: Button
    private lateinit var btnTvToggleDetails: Button
    private lateinit var layoutTvTechDetails: View
    private lateinit var tvHwHiddenCode: TextView

    private var isTvDetailsVisible = false

    private lateinit var configStore: AppConfigStore
    private val mainHandler = Handler(Looper.getMainLooper())
    private val earlyScannerBuffer = RfidScannerBuffer()
    private var isEarlyFlushScheduled = false

    private var countDownTimer: CountDownTimer? = null
    private var isUserInteracting = false
    private var isProgrammaticUpdate = false
    private var hasUserChangedDomainRadio = false
    private var isNetworkConnected = false
    private var pauseAutoCountdown = false
    private var lastRenderedQrContent: String = ""

    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val earlyScannerIdleFlushRunnable = object : Runnable {
        override fun run() {
            isEarlyFlushScheduled = false
            if (isFinishing || isDestroyed) return
            val flushed = earlyScannerBuffer.flushIdleDevices(
                nowEventTimeMs = SystemClock.uptimeMillis(),
                idleThresholdMs = 145L
            )
            if (flushed.isNotEmpty()) {
                for (scan in flushed) {
                    recordEarlyCardScanAndEnterKiosk(scan)
                }
            } else if (earlyScannerBuffer.hasAnyPendingChars()) {
                isEarlyFlushScheduled = true
                mainHandler.postDelayed(this, 145L)
            }
        }
    }

    private val configListener: (AppConfig) -> Unit = { updatedConfig ->
        runOnUiThread {
            if (!isFinishing && !isDestroyed) {
                applyRemoteConfigToUi(updatedConfig)
            }
        }
    }

    private val hubStateListener: () -> Unit = {
        runOnUiThread {
            if (!isFinishing && !isDestroyed) {
                renderLanAndUpdatePanel()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Giữ màn hình sáng 24/7 & tự vượt qua màn hình chờ/khóa của Android TV Box sau khi mất điện / khởi động lại
        com.example.cardreader.lan.SystemRebootAndBootBridge.applyWakeAndDismissKeyguard(this)
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
        setContentView(R.layout.activity_main)

        LanControlService.ensureStarted(this)
        configStore = AppConfigStore(this)

        bindViews()
        // Đặt focus mặc định vào nút 'Lưu và Kết Nối' ngay khi mở app như bản gốc
        btnSaveAndConnect.requestFocus()

        isNetworkConnected = checkInitialNetworkState()
        setupNetworkMonitoring()

        // Zero-Touch Kiosk: tuyệt đối không tự bật màn Cài đặt Android che mất ứng dụng khi cắm TV Box mới tại trường!
        setupListeners()
        AppConfigStore.addListener(configListener)
        AppStateHub.addStateListener(hubStateListener)

        applyInitialStateFromIntent(intent)
        renderLanAndUpdatePanel()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        isUserInteracting = false
        applyInitialStateFromIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        AppStateHub.setActiveActivity(this, ScreenType.MAIN)
        LanControlService.getUpdater(this).resumePendingInstallIfPermitted()
        com.example.cardreader.lan.SystemRebootAndBootBridge.autoUnlockOnInstallOrForegroundAsync(
            context = applicationContext,
            isFirstInstallUnconfigured = !configStore.load().hasCredentials,
        )
        renderLanAndUpdatePanel()
    }

    override fun onPause() {
        super.onPause()
        AppStateHub.clearActiveActivityIfMatches(this)
    }

    private fun bindViews() {
        tvDeviceTitle = findViewById(R.id.tvDeviceTitle)
        tvHwBoxBadge = findViewById(R.id.tvHwBoxBadge)
        rgSystemDomain = findViewById(R.id.rgSystemDomain)
        rbDomainDontra = findViewById(R.id.rbDomainDontra)
        rbDomainDiemdanh = findViewById(R.id.rbDomainDiemdanh)
        rbDomainPaluzz = findViewById(R.id.rbDomainPaluzz)
        etUsername = findViewById(R.id.etUsername)
        etPassword = findViewById(R.id.etPassword)
        etDeviceName = findViewById(R.id.etDeviceName)
        etSchoolGroup = findViewById(R.id.etSchoolGroup)
        btnSaveAndConnect = findViewById(R.id.btnSaveAndConnect)
        tvWarning = findViewById(R.id.tvWarning)
        tvCountdown = findViewById(R.id.tvCountdown)

        tvLanStatusBadge = findViewById(R.id.tvLanStatusBadge)
        tvLanDomainUrl = findViewById(R.id.tvLanDomainUrl)
        tvLanIpUrl = findViewById(R.id.tvLanIpUrl)
        ivLanQr = findViewById(R.id.ivLanQr)
        tvCentralTitle = findViewById(R.id.tvCentralTitle)
        tvRootStatusBadge = findViewById(R.id.tvRootStatusBadge)
        tvCentralStatus = findViewById(R.id.tvCentralStatus)
        etCentralServerUrl = findViewById(R.id.etCentralServerUrl)
        tvVersionLabel = findViewById(R.id.tvVersionLabel)
        etGithubRepo = findViewById(R.id.etGithubRepo)
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus)
        btnGithubUpdate = findViewById(R.id.btnGithubUpdate)
        btnUnlockBoxOneClick = findViewById(R.id.btnUnlockBoxOneClick)
        btnTvToggleDetails = findViewById(R.id.btnTvToggleDetails)
        layoutTvTechDetails = findViewById(R.id.layoutTvTechDetails)
        tvHwHiddenCode = findViewById(R.id.tvHwHiddenCode)
    }

    private fun setupListeners() {
        val textWatcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (isProgrammaticUpdate) return
                if (!isUserInteracting) {
                    isUserInteracting = true
                    stopCountdown(paused = true)
                    tvCountdown.visibility = View.VISIBLE
                    tvCountdown.text = "Đã dừng đếm ngược. Nhấn 'Lưu và Kết Nối' khi thay đổi xong."
                }
            }
            override fun afterTextChanged(s: Editable?) {}
        }

        etUsername.addTextChangedListener(textWatcher)
        etPassword.addTextChangedListener(textWatcher)
        etDeviceName.addTextChangedListener(textWatcher)
        etSchoolGroup.addTextChangedListener(textWatcher)
        etCentralServerUrl.addTextChangedListener(textWatcher)
        etGithubRepo.addTextChangedListener(textWatcher)

        etCentralServerUrl.setOnEditorActionListener { _, _, _ ->
            val rawServer = etCentralServerUrl.text.toString().trim()
            val current = configStore.load()
            val saved = configStore.save(current.copy(centralServerUrl = rawServer))
            LanControlService.ensureStarted(this)
            tvCentralStatus.text = if (saved.centralServerUrl.isNotEmpty()) {
                "Đang kết nối tới ${saved.centralServerUrl}..."
            } else {
                "Đang tự động tìm máy tính Server trong cùng mạng LAN..."
            }
            tvCentralStatus.setTextColor(0xFF1D4ED8.toInt())
            true
        }

        rgSystemDomain.setOnCheckedChangeListener { _, _ ->
            if (isProgrammaticUpdate) return@setOnCheckedChangeListener
            hasUserChangedDomainRadio = true
            if (!isUserInteracting) {
                isUserInteracting = true
                stopCountdown(paused = true)
                tvCountdown.visibility = View.VISIBLE
                tvCountdown.text = "Đã chọn hệ thống Web. Nhấn 'Lưu và Kết Nối' để áp dụng."
            }
        }

        // Bắt phím máy quét thẻ USB ngay cả khi nút Lưu đang giữ focus (không để Enter của máy quét biến thành click nút làm rơi mã thẻ)
        val scannerKeyInterceptor = View.OnKeyListener { _, _, event ->
            if (event != null && shouldInterceptEarlyScannerKey(event)) {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    handleEarlyScannerKeyDown(event)
                }
                true
            } else {
                false
            }
        }
        btnSaveAndConnect.setOnKeyListener(scannerKeyInterceptor)
        btnGithubUpdate.setOnKeyListener(scannerKeyInterceptor)
        btnUnlockBoxOneClick.setOnKeyListener(scannerKeyInterceptor)
        btnTvToggleDetails.setOnKeyListener(scannerKeyInterceptor)
        rbDomainDontra.setOnKeyListener(scannerKeyInterceptor)
        rbDomainDiemdanh.setOnKeyListener(scannerKeyInterceptor)
        rbDomainPaluzz.setOnKeyListener(scannerKeyInterceptor)

        btnUnlockBoxOneClick.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            btnUnlockBoxOneClick.isEnabled = false
            btnUnlockBoxOneClick.text = "Đang tự mở khóa quyền TV Box..."
            tvWarning.text = "Đang mở khóa quyền Nguồn, Tự cập nhật & 24/7 — nếu trên TV hiện bảng hỏi quyền Root / ADB hãy bấm Cho phép!"
            tvWarning.setTextColor(0xFF1D4ED8.toInt())
            tvWarning.visibility = View.VISIBLE
            Thread({
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.unlockAllTvBoxPermissionsOneClick(
                    context = this@MainActivity,
                    interactiveOnTv = true,
                )
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    btnUnlockBoxOneClick.isEnabled = true
                    tvWarning.text = res.message
                    tvWarning.setTextColor(if (res.ok) 0xFF15803D.toInt() else 0xFFB45309.toInt())
                    tvWarning.visibility = View.VISIBLE
                    renderLanAndUpdatePanel()
                }
            }, "CR-OneClick-Unlock").apply { isDaemon = true }.start()
        }

        btnTvToggleDetails.setOnClickListener {
            isTvDetailsVisible = !isTvDetailsVisible
            layoutTvTechDetails.visibility = if (isTvDetailsVisible) View.VISIBLE else View.GONE
            btnTvToggleDetails.text = if (isTvDetailsVisible) "Ẩn chi tiết" else "Xem chi tiết"
            renderLanAndUpdatePanel()
        }

        btnSaveAndConnect.setOnClickListener {
            val user = etUsername.text.toString().trim()
            val pass = etPassword.text.toString().trim()
            val devName = etDeviceName.text.toString().trim()
            val grpName = etSchoolGroup.text.toString().trim()
            val centralUrl = etCentralServerUrl.text.toString().trim()
            val repo = etGithubRepo.text.toString().trim()
            val current = configStore.load()

            // Cho phép kỹ thuật lưu Tên TV Box + Nhóm phân loại + Link Web Tổng ngay trên TV kể cả khi chưa biết tài khoản trường (để nạp từ nhà!)
            val identityOrServerChanged =
                centralUrl != current.centralServerUrl || devName != current.deviceName || grpName != current.schoolGroup
            if ((user.isEmpty() || pass.isEmpty()) && identityOrServerChanged && (centralUrl.isNotEmpty() || devName.isNotEmpty() || grpName.isNotEmpty())) {
                val savedServerOnly = configStore.save(
                    current.copy(
                        deviceName = devName.ifEmpty { current.deviceName },
                        schoolGroup = grpName,
                        centralServerUrl = centralUrl,
                        githubRepo = repo.ifEmpty { current.githubRepo }
                    )
                )
                LanControlService.ensureStarted(this)
                renderLanAndUpdatePanel()
                tvWarning.text = "Đã lưu định danh TV Box (${savedServerOnly.deviceName}) & kết nối Web Tổng — có thể nạp tài khoản từ xa."
                tvWarning.setTextColor(0xFF15803D.toInt())
                tvWarning.visibility = View.VISIBLE
                return@setOnClickListener
            }

            if (user.isEmpty() || pass.isEmpty()) {
                if (user.isEmpty()) etUsername.error = "Vui lòng nhập tên đăng nhập"
                if (pass.isEmpty()) etPassword.error = "Vui lòng nhập mật khẩu"
                return@setOnClickListener
            }

            val resolvedDomainUrl = resolveSelectedDomainUrl(current.targetUrl)
            val saved = configStore.save(
                current.copy(
                    username = user,
                    password = pass,
                    deviceName = devName.ifEmpty { current.deviceName },
                    schoolGroup = grpName,
                    targetUrl = resolvedDomainUrl,
                    centralServerUrl = centralUrl,
                    githubRepo = repo.ifEmpty { current.githubRepo }
                )
            )
            hasUserChangedDomainRadio = false
            stopCountdown(paused = false)
            navigateToWebView(saved.username, saved.password)
        }

        btnGithubUpdate.setOnClickListener {
            // Dừng đếm ngược tự động để không bị chuyển màn hình trong lúc đang kiểm tra/tải bản cập nhật
            isUserInteracting = true
            stopCountdown(paused = true)
            tvCountdown.visibility = View.VISIBLE
            tvCountdown.text = "Đã tạm dừng đếm ngược để kiểm tra/cập nhật phần mềm từ GitHub."

            val repoInput = etGithubRepo.text.toString().trim()
            val current = configStore.load()
            if (repoInput.isNotEmpty() && repoInput != current.githubRepo) {
                configStore.save(current.copy(githubRepo = repoInput))
            }

            val updater = LanControlService.getUpdater(this)
            val updateSnap = AppStateHub.getUpdateSnapshot()
            if (updateSnap.updateAvailable && updateSnap.apkDownloadUrl.isNotEmpty()) {
                updater.triggerDownloadAndInstallAsync(forceInstall = false)
            } else {
                val res = updater.triggerCheckAsync(repoInput)
                if (!res.ok) {
                    tvUpdateStatus.text = res.message
                    tvUpdateStatus.setTextColor(0xFFB91C1C.toInt())
                }
            }
        }
    }

    private fun applyInitialStateFromIntent(incomingIntent: Intent?) {
        val loginError = incomingIntent?.getStringExtra("login_error")
        pauseAutoCountdown = incomingIntent?.getBooleanExtra("pause_auto_countdown", false) == true

        val config = configStore.load()
        populateFieldsSafely(config)

        val launchedAsHome = incomingIntent?.categories?.contains(Intent.CATEGORY_HOME) == true
        val forcedDirectAfterReboot = com.example.cardreader.lan.SystemRebootAndBootBridge.hasPendingBootStraightIntoApp(this)
        if (
            config.hasCredentials &&
            loginError.isNullOrEmpty() &&
            !pauseAutoCountdown &&
            (forcedDirectAfterReboot || launchedAsHome || SystemClock.elapsedRealtime() < 180_000L)
        ) {
            com.example.cardreader.lan.SystemRebootAndBootBridge.consumePendingBootStraightIntoApp(this)
            stopCountdown(paused = false)
            navigateToWebView(config.username, config.password)
            return
        }

        val pendingOffline = OfflineCardQueue.getInstance(this).size()

        if (config.hasCredentials) {
            tvCountdown.visibility = View.VISIBLE

            if (!loginError.isNullOrEmpty()) {
                tvWarning.text = loginError
                tvWarning.visibility = View.VISIBLE
            } else if (!isNetworkConnected) {
                val pendingNote = if (pendingOffline > 0) " (đang lưu $pendingOffline thẻ chờ gửi)" else ""
                tvWarning.text = "Đang mất Internet$pendingNote — Vẫn tự mở chế độ Quẹt Thẻ Ngoại Tuyến và tự cập nhật khi có mạng."
                tvWarning.visibility = View.VISIBLE
            } else {
                tvWarning.visibility = View.GONE
            }

            if (pauseAutoCountdown) {
                stopCountdown(paused = true)
                tvCountdown.text = "Đang tạm dừng tự động chuyển màn hình theo lệnh từ LAN."
            } else {
                // Vẫn đếm ngược vào màn hình nhận thẻ kể cả khi đang mất mạng!
                startCountdown(config.username, config.password, config.countdownSeconds)
            }
        } else {
            stopCountdown(paused = false)
            if (!loginError.isNullOrEmpty()) {
                tvWarning.text = loginError
            } else if (!isNetworkConnected) {
                tvWarning.text = "Mất kết nối mạng và chưa có tài khoản. Vui lòng nhập Tên đăng nhập và Mật khẩu."
            } else {
                tvWarning.text = "Chưa có thông tin đăng nhập. Vui lòng nhập Tên đăng nhập và Mật khẩu để tiếp tục."
            }
            tvWarning.visibility = View.VISIBLE
            tvCountdown.visibility = View.GONE
        }
    }

    private fun resolveSelectedDomainUrl(existingTargetUrl: String): String {
        val lowerExisting = existingTargetUrl.lowercase()
        val isKnownPreset = lowerExisting.contains("dontrahs.com") ||
            lowerExisting.contains("diemdanhhs.com") ||
            lowerExisting.contains("paluzz.com") ||
            lowerExisting.isBlank()
        if (!hasUserChangedDomainRadio && !isKnownPreset) {
            return existingTargetUrl
        }
        return when (rgSystemDomain.checkedRadioButtonId) {
            R.id.rbDomainDiemdanh -> LanConstants.DIEMDANH_TARGET_URL
            R.id.rbDomainPaluzz -> LanConstants.PALUZZ_TARGET_URL
            else -> LanConstants.DONTRA_TARGET_URL
        }
    }

    private fun populateFieldsSafely(config: AppConfig) {
        isProgrammaticUpdate = true
        try {
            val lowerUrl = config.targetUrl.lowercase()
            val targetRadioId = when {
                lowerUrl.contains("diemdanhhs.com") -> R.id.rbDomainDiemdanh
                lowerUrl.contains("paluzz.com") -> R.id.rbDomainPaluzz
                else -> R.id.rbDomainDontra
            }
            if (rgSystemDomain.checkedRadioButtonId != targetRadioId) {
                rgSystemDomain.check(targetRadioId)
            }
            hasUserChangedDomainRadio = false

            if (etUsername.text.toString() != config.username) {
                etUsername.setText(config.username)
            }
            if (etPassword.text.toString() != config.password) {
                etPassword.setText(config.password)
            }
            val cleanDevName = if (config.deviceName == LanConstants.DEFAULT_DEVICE_NAME) "" else config.deviceName
            if (!etDeviceName.hasFocus() && etDeviceName.text.toString() != cleanDevName && !(etDeviceName.text.toString() == config.deviceName)) {
                etDeviceName.setText(config.deviceName)
            }
            if (!etSchoolGroup.hasFocus() && etSchoolGroup.text.toString() != config.schoolGroup) {
                etSchoolGroup.setText(config.schoolGroup)
            }
            if (!etCentralServerUrl.hasFocus() && etCentralServerUrl.text.toString() != config.centralServerUrl) {
                etCentralServerUrl.setText(config.centralServerUrl)
            }
            if (!etGithubRepo.hasFocus() && etGithubRepo.text.toString() != config.githubRepo) {
                etGithubRepo.setText(config.githubRepo)
            }
        } finally {
            isProgrammaticUpdate = false
        }
    }

    private fun applyRemoteConfigToUi(updatedConfig: AppConfig) {
        populateFieldsSafely(updatedConfig)
        if (updatedConfig.hasCredentials && !isUserInteracting && !pauseAutoCountdown) {
            if (isNetworkConnected) {
                tvWarning.visibility = View.GONE
            }
            tvCountdown.visibility = View.VISIBLE
            startCountdown(updatedConfig.username, updatedConfig.password, updatedConfig.countdownSeconds)
        } else if (!updatedConfig.hasCredentials) {
            stopCountdown(paused = false)
            tvCountdown.visibility = View.GONE
            tvWarning.text = "Chưa có thông tin đăng nhập trường. Có thể nạp tài khoản trực tiếp từ Web Tổng hoặc trên màn hình này."
            tvWarning.visibility = View.VISIBLE
        }
    }

    private fun renderLanAndUpdatePanel() {
        val cfg = configStore.load()
        val peers = AppStateHub.getPeersSnapshot(cfg)
        val onlineCount = peers.count { it.online }
        val net = AppStateHub.getNetworkSnapshot()
        val domainUrl = "http://${AppStateHub.mdnsHostname}:${AppStateHub.httpPort}"
        val primaryIp = net.lanIps.firstOrNull()
        val ipUrl = if (!primaryIp.isNullOrEmpty()) "http://$primaryIp:${AppStateHub.httpPort}" else ""
        val uniqueUrl = "http://${cfg.uniqueFqdn}:${AppStateHub.httpPort}"

        val grpBadge = if (cfg.schoolGroup.isNotBlank()) " · ${cfg.schoolGroup}" else ""
        tvDeviceTitle.text = if (cfg.deviceName.isNotBlank() && cfg.deviceName != "TV Box Đón Trả") {
            "${cfg.deviceName}$grpBadge"
        } else {
            "TV Box Đón Trả · Đầu đọc USB$grpBadge"
        }

        tvLanDomainUrl.text = domainUrl
        tvLanIpUrl.text = if (ipUrl.isNotEmpty()) ipUrl else "Đang chờ mạng..."

        if (net.httpRunning) {
            val fleetNote = if (onlineCount > 1) " · $onlineCount máy LAN" else ""
            tvLanStatusBadge.text = "Đang bật$fleetNote"
            tvLanStatusBadge.setTextColor(0xFF15803D.toInt())
        } else {
            tvLanStatusBadge.text = "Đang khởi tạo..."
            tvLanStatusBadge.setTextColor(0xFFB45309.toInt())
        }

        val qrTarget = if (ipUrl.isNotEmpty() && cfg.deviceId.isNotEmpty()) {
            "$ipUrl/?device=${cfg.deviceId}"
        } else if (ipUrl.isNotEmpty()) {
            ipUrl
        } else {
            domainUrl
        }
        if (qrTarget != lastRenderedQrContent) {
            val qrBitmap = QrCodeHelper.generateQrBitmap(qrTarget, sizePx = 240)
            if (qrBitmap != null) {
                ivLanQr.setImageBitmap(qrBitmap)
                lastRenderedQrContent = qrTarget
            }
        }

        val hwInfo = com.example.cardreader.lan.HardwareBoxIdentity.getFast(this)
        com.example.cardreader.lan.HardwareBoxIdentity.warmUpAsync(this)
        val central = AppStateHub.getCentralSnapshot()
        val assignedSid = central.shortId.ifEmpty {
            com.example.cardreader.lan.HardwareBoxIdentity.getAssignedShortId(this)
        }
        val idDisplay = if (assignedSid.isNotEmpty()) "ID $assignedSid" else "ID ---"
        tvHwBoxBadge.text = idDisplay
        val pairingCode = central.pairingCode.ifEmpty { configStore.getOrCreateCentralPairingCode() }
        val rootSnap = com.example.cardreader.lan.SystemRebootAndBootBridge.currentRootStatus
        tvRootStatusBadge.text = rootSnap.shortLabel
        tvRootStatusBadge.setTextColor(
            when {
                !rootSnap.checked -> 0xFF1D4ED8.toInt()
                rootSnap.isRooted -> 0xFF15803D.toInt()
                else -> 0xFFB45309.toInt()
            }
        )
        tvCentralTitle.text = if (isTvDetailsVisible) "$idDisplay · Ghép: $pairingCode" else idDisplay
        tvHwHiddenCode.text = "Mã: ${hwInfo.hwBoxId} · ${rootSnap.detailLabel}"
        layoutTvTechDetails.visibility = if (isTvDetailsVisible) View.VISIBLE else View.GONE
        btnTvToggleDetails.text = if (isTvDetailsVisible) "Ẩn chi tiết" else "Xem chi tiết"
        val powerUnlocked = com.example.cardreader.lan.SystemRebootAndBootBridge.isFullRemotePowerAndOtaUnlocked(this)
        if (btnUnlockBoxOneClick.isEnabled) {
            if (isTvDetailsVisible) {
                btnUnlockBoxOneClick.visibility = View.VISIBLE
                btnUnlockBoxOneClick.text = if (powerUnlocked) {
                    "✓ Đã tự mở khóa Nguồn & Tự cập nhật (Bấm nạp lại)"
                } else {
                    "Mở khóa quyền hệ thống thủ công"
                }
            } else {
                btnUnlockBoxOneClick.visibility = View.GONE
            }
        }
        if (central.connected) {
            tvCentralStatus.text = "Đã nối Web Tổng"
            tvCentralStatus.setTextColor(0xFF15803D.toInt())
        } else {
            tvCentralStatus.text = "Tự động kết nối"
            tvCentralStatus.setTextColor(0xFF1D4ED8.toInt())
        }
        if (!etCentralServerUrl.hasFocus() && etCentralServerUrl.text.toString() != cfg.centralServerUrl) {
            isProgrammaticUpdate = true
            try {
                etCentralServerUrl.setText(cfg.centralServerUrl)
            } finally {
                isProgrammaticUpdate = false
            }
        }

        val upd = AppStateHub.getUpdateSnapshot()
        tvVersionLabel.text = "Phiên bản v${upd.currentVersion}"
        if (upd.message.isNotEmpty()) {
            tvUpdateStatus.text = upd.message
        }

        when (upd.status) {
            UpdateStatus.UPDATE_AVAILABLE -> {
                tvUpdateStatus.setTextColor(0xFF15803D.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Tải & Cập Nhật (${upd.latestVersion})"
            }
            UpdateStatus.CHECKING -> {
                tvUpdateStatus.setTextColor(0xFF1D4ED8.toInt())
                btnGithubUpdate.isEnabled = false
                btnGithubUpdate.text = "Đang Kiểm Tra..."
            }
            UpdateStatus.DOWNLOADING -> {
                tvUpdateStatus.setTextColor(0xFF1D4ED8.toInt())
                btnGithubUpdate.isEnabled = false
                btnGithubUpdate.text = "Đang Tải APK (${upd.downloadProgress}%)..."
            }
            UpdateStatus.READY_TO_INSTALL -> {
                tvUpdateStatus.setTextColor(0xFF15803D.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Cài Đặt Bản Mới Ngay"
            }
            UpdateStatus.INSTALLING -> {
                tvUpdateStatus.setTextColor(0xFFB45309.toInt())
                btnGithubUpdate.isEnabled = false
                btnGithubUpdate.text = "Đang Cài Đặt Bản Mới..."
            }
            UpdateStatus.NEEDS_PERMISSION -> {
                tvUpdateStatus.setTextColor(0xFFB45309.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Cấp Quyền & Cài Đặt"
            }
            UpdateStatus.ERROR -> {
                tvUpdateStatus.setTextColor(0xFFB91C1C.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Thử Kiểm Tra Lại"
            }
            else -> {
                tvUpdateStatus.setTextColor(0xFF475569.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Cập nhật"
            }
        }
    }

    private fun checkInitialNetworkState(): Boolean {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork
        val capabilities = cm.getNetworkCapabilities(network)
        return capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun setupNetworkMonitoring() {
        connectivityManager = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                super.onAvailable(network)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    isNetworkConnected = true
                    if (tvWarning.text.toString().contains("Internet") || tvWarning.text.toString().contains("Mất kết nối mạng")) {
                        tvWarning.visibility = View.GONE
                    }
                    val cfg = configStore.load()
                    if (cfg.hasCredentials && !isUserInteracting && !pauseAutoCountdown && countDownTimer == null) {
                        tvCountdown.visibility = View.VISIBLE
                        startCountdown(cfg.username, cfg.password, cfg.countdownSeconds)
                    }
                }
            }

            override fun onLost(network: Network) {
                super.onLost(network)
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    isNetworkConnected = false
                    val cfg = configStore.load()
                    if (cfg.hasCredentials) {
                        tvWarning.text = "📡 Đang mất Internet — Vẫn tự mở chế độ Quẹt Thẻ Ngoại Tuyến và tự cập nhật khi có mạng."
                        tvWarning.visibility = View.VISIBLE
                        if (!isUserInteracting && !pauseAutoCountdown && countDownTimer == null) {
                            startCountdown(cfg.username, cfg.password, cfg.countdownSeconds)
                        }
                    } else {
                        tvWarning.text = "⚠️ Mất kết nối mạng. Vui lòng nhập tài khoản để dùng chế độ Ngoại tuyến."
                        tvWarning.visibility = View.VISIBLE
                    }
                }
            }
        }

        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        try {
            connectivityManager?.registerNetworkCallback(request, networkCallback!!)
        } catch (_: Exception) {
        }
    }

    private fun startCountdown(user: String, pass: String, countdownSeconds: Int = 30) {
        stopCountdown(paused = false)
        val durationMs = countdownSeconds.coerceIn(3, 300) * 1000L
        AppStateHub.countdownRemainingSeconds = countdownSeconds
        AppStateHub.countdownPaused = false

        countDownTimer = object : CountDownTimer(durationMs, 1000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = (millisUntilFinished / 1000L).toInt()
                AppStateHub.countdownRemainingSeconds = seconds
                tvCountdown.text = if (isNetworkConnected) {
                    "Tự động mở màn hình Đón Trả sau ${seconds}s (hoặc quẹt thẻ ngay)..."
                } else {
                    "📡 Mất mạng — Tự động mở Chế độ Quẹt Thẻ Ngoại Tuyến sau ${seconds}s (hoặc quẹt thẻ ngay)..."
                }
            }

            override fun onFinish() {
                AppStateHub.countdownRemainingSeconds = 0
                countDownTimer = null
                if (!isFinishing && !isDestroyed) {
                    val current = configStore.load()
                    configStore.save(current.copy(username = user, password = pass))
                    navigateToWebView(user, pass)
                }
            }
        }.start()
    }

    private fun stopCountdown(paused: Boolean) {
        countDownTimer?.cancel()
        countDownTimer = null
        AppStateHub.countdownPaused = paused
        if (!paused) {
            AppStateHub.countdownRemainingSeconds = 0
        }
    }

    private fun shouldInterceptEarlyScannerKey(event: KeyEvent): Boolean {
        val devId = event.deviceId
        if (devId <= 0) return false
        if (
            etUsername.hasFocus() ||
            etPassword.hasFocus() ||
            etDeviceName.hasFocus() ||
            etSchoolGroup.hasFocus() ||
            etCentralServerUrl.hasFocus() ||
            etGithubRepo.hasFocus()
        ) return false
        if (!configStore.load().hasCredentials) return false
        if (event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) return false

        val dev = InputDevice.getDevice(devId)
        if (dev?.isVirtual == true) return false

        val keyCode = event.keyCode
        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN,
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_BACK,
            KeyEvent.KEYCODE_MENU,
            KeyEvent.KEYCODE_HOME,
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_DOWN,
            KeyEvent.KEYCODE_VOLUME_MUTE -> return false
        }

        val isTerminator = keyCode == KeyEvent.KEYCODE_ENTER ||
            keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER ||
            keyCode == KeyEvent.KEYCODE_TAB
        if (isTerminator || keyCode == KeyEvent.KEYCODE_DEL) {
            return earlyScannerBuffer.hasPendingChars(devId)
        }
        if (keyCode == KeyEvent.KEYCODE_SHIFT_LEFT ||
            keyCode == KeyEvent.KEYCODE_SHIFT_RIGHT ||
            keyCode == KeyEvent.KEYCODE_CAPS_LOCK
        ) {
            return true
        }
        val unicode = event.unicodeChar
        val ch = if (unicode > 0) unicode.toChar() else null
        return ch != null && RfidScannerBuffer.isAllowedCardChar(ch)
    }

    private fun handleEarlyScannerKeyDown(event: KeyEvent) {
        val devId = event.deviceId
        val keyCode = event.keyCode
        val isTerminator = keyCode == KeyEvent.KEYCODE_ENTER ||
            keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER ||
            keyCode == KeyEvent.KEYCODE_TAB
        val isBackspace = keyCode == KeyEvent.KEYCODE_DEL
        val unicode = event.unicodeChar
        val keyChar = if (unicode > 0) unicode.toChar() else null
        val devName = InputDevice.getDevice(devId)?.name.orEmpty()

        val completedScan = earlyScannerBuffer.onDeviceKey(
            deviceId = devId,
            deviceName = devName,
            keyChar = keyChar,
            isTerminator = isTerminator,
            isBackspace = isBackspace,
            eventTimeMs = event.eventTime
        )
        if (completedScan != null) {
            recordEarlyCardScanAndEnterKiosk(completedScan)
            return
        }
        if (!isEarlyFlushScheduled && earlyScannerBuffer.hasAnyPendingChars()) {
            isEarlyFlushScheduled = true
            mainHandler.postDelayed(earlyScannerIdleFlushRunnable, 155L)
        }
    }

    private fun recordEarlyCardScanAndEnterKiosk(scan: DemuxedCardScan) {
        val cfg = configStore.load()
        if (!cfg.hasCredentials) return
        val nowEpoch = System.currentTimeMillis()
        val count = OfflineCardQueue.getInstance(this).enqueue(
            PendingOfflineCard(
                cardId = scan.cardId,
                scannerSlot = scan.scannerSlot,
                scannerLabel = scan.scannerLabel,
                deviceId = scan.deviceId,
                capturedAtEpochMs = nowEpoch
            ),
            nowEpochMs = nowEpoch
        )
        AppStateHub.updateWebView { it.copy(offlinePendingCards = count) }
        val masked = if (scan.cardId.length > 4) "***${scan.cardId.takeLast(4)}" else scan.cardId
        AppStateHub.log(
            "INFO",
            "Nhận quẹt thẻ sớm ($masked) tại màn hình chờ — đã ghi nhận vào hàng đợi và mở ngay màn hình Đón Trả."
        )
        stopCountdown(paused = false)
        navigateToWebView(cfg.username, cfg.password)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (event != null && shouldInterceptEarlyScannerKey(event)) {
            handleEarlyScannerKeyDown(event)
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent?): Boolean {
        if (event != null && shouldInterceptEarlyScannerKey(event)) {
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    private fun navigateToWebView(user: String, pass: String) {
        val intent = Intent(this, WebViewActivity::class.java).apply {
            putExtra("username", user)
            putExtra("password", pass)
            addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
        }
        startActivity(intent)
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    override fun onDestroy() {
        super.onDestroy()
        mainHandler.removeCallbacksAndMessages(null)
        stopCountdown(paused = false)
        AppConfigStore.removeListener(configListener)
        AppStateHub.removeStateListener(hubStateListener)
        AppStateHub.clearActiveActivityIfMatches(this)
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager?.unregisterNetworkCallback(networkCallback!!)
            } catch (_: Exception) {
            }
        }
    }
}
