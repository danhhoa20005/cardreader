package com.example.cardreader

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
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
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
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

    private lateinit var scrollMainLoginContainer: View
    private lateinit var tvDeviceTitle: TextView
    private lateinit var tvHwBoxBadge: TextView
    private lateinit var tvInstallOverallHeaderBadge: TextView
    private lateinit var tvAccessibilityHeaderBadge: TextView
    private lateinit var tvHomeOsHeaderBadge: TextView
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
    private lateinit var tvAccessibilityStatusBadge: TextView
    private lateinit var tvStep2InfoBadge: TextView
    private lateinit var tvStep3UsbBadge: TextView
    private lateinit var tvCentralStatus: TextView
    private lateinit var etCentralServerUrl: EditText
    private lateinit var tvVersionLabel: TextView
    private lateinit var etGithubRepo: EditText
    private lateinit var tvUpdateStatus: TextView
    private lateinit var btnGithubUpdate: Button
    private lateinit var btnHardRebootIntoApp: Button
    private lateinit var btnOpenAndroidSettings: Button
    private lateinit var btnEnableAccessibilityOneStep: Button
    private lateinit var btnSetSystemHomeOs: Button
    private lateinit var btnUnlockBoxOneClick: Button
    private lateinit var btnTvToggleDetails: Button
    private lateinit var layoutTvTechDetails: View
    private lateinit var tvHwHiddenCode: TextView

    private lateinit var layoutMandatoryAccessibilityGate: View
    private lateinit var tvGateAccStatusPill: TextView
    private lateinit var tvGateChecklist: TextView
    private lateinit var tvGateStepGuide: TextView
    private lateinit var btnGateEnableAccessibility: Button
    private lateinit var btnGateUnlockOneClick: Button
    private lateinit var btnGateRecheckAccessibility: Button
    private lateinit var tvGateDeviceIdentity: TextView

    private var isTvDetailsVisible = false
    private var wasBlockedByMandatoryA11y = false
    private var notificationPermissionRequestedOnce = false
    private var roleHomeRequestStartedElapsedMs = 0L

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

    private val mandatoryAccessibilityWatchRunnable = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            AppStateHub.refreshAccessibilityState(this@MainActivity)
            val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this@MainActivity)
            if (snap.allMandatoryGranted) {
                onMandatoryAccessibilitySatisfied()
            } else {
                renderMandatoryGateContent(snap)
                mainHandler.postDelayed(this, 850L)
            }
        }
    }

    private fun isMandatoryAccessibilityRequired(): Boolean {
        return !com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this).allMandatoryGranted
    }

    private fun renderMandatoryGateContent(snap: com.example.cardreader.lan.MandatoryPermissionsSnapshot) {
        val done = snap.grantedMandatoryCount
        val total = snap.totalMandatoryCount.coerceAtLeast(1)
        val a11yMissing = !snap.isAccessibilityGranted
        val homeMissing = !snap.isSystemHomeOsGranted
        tvGateAccStatusPill.text = when {
            !snap.allMandatoryGranted -> "KHÓA ĐĂNG NHẬP · CHƯA BẬT HẾT YÊU CẦU HỆ THỐNG ($done/$total — BẬT ĐỦ MỚI MỞ TRANG ĐĂNG NHẬP)"
            else -> "ĐÃ BẬT HẾT $done/$total YÊU CẦU HỆ THỐNG · SẴN SÀNG ĐĂNG NHẬP"
        }
        val anyPillarMissing = a11yMissing || homeMissing || !snap.allMandatoryGranted
        tvGateChecklist.text = snap.buildChecklistText()
        tvGateChecklist.setBackgroundColor(if (anyPillarMissing) 0xFFFEF2F2.toInt() else 0xFFF8FAFC.toInt())
        tvGateChecklist.setTextColor(if (anyPillarMissing) 0xFF991B1B.toInt() else 0xFF0F172A.toInt())
        val next = snap.nextPending
        if (next != null) {
            tvGateStepGuide.text = next.guideText
            btnGateEnableAccessibility.setBackgroundResource(R.drawable.bg_tv_btn_danger_selector)
            btnGateEnableAccessibility.text = "Bấm OK bật ngay (${done + 1}/$total): ${next.actionButtonText}"
        }
    }

    private fun syncMandatoryAccessibilityGateUi(): Boolean {
        val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
        val mustBlock = !snap.allMandatoryGranted
        if (mustBlock) {
            wasBlockedByMandatoryA11y = true
            stopCountdown(paused = true)
            // Ẩn hoàn toàn 100% trang đăng nhập cho tới khi BẬT HẾT toàn bộ yêu cầu hệ thống
            scrollMainLoginContainer.visibility = View.GONE
            renderMandatoryGateContent(snap)
            if (layoutMandatoryAccessibilityGate.visibility != View.VISIBLE) {
                layoutMandatoryAccessibilityGate.visibility = View.VISIBLE
            }
            btnGateEnableAccessibility.post {
                if (!isFinishing && !isDestroyed && layoutMandatoryAccessibilityGate.visibility == View.VISIBLE) {
                    btnGateEnableAccessibility.requestFocus()
                }
            }
            mainHandler.removeCallbacks(mandatoryAccessibilityWatchRunnable)
            mainHandler.postDelayed(mandatoryAccessibilityWatchRunnable, 850L)
            return true
        } else {
            mainHandler.removeCallbacks(mandatoryAccessibilityWatchRunnable)
            if (layoutMandatoryAccessibilityGate.visibility == View.VISIBLE) {
                layoutMandatoryAccessibilityGate.visibility = View.GONE
            }
            if (scrollMainLoginContainer.visibility != View.VISIBLE) {
                scrollMainLoginContainer.visibility = View.VISIBLE
            }
            return false
        }
    }

    private fun onMandatoryAccessibilitySatisfied() {
        mainHandler.removeCallbacks(mandatoryAccessibilityWatchRunnable)
        val justUnblocked = wasBlockedByMandatoryA11y || layoutMandatoryAccessibilityGate.visibility == View.VISIBLE
        wasBlockedByMandatoryA11y = false
        layoutMandatoryAccessibilityGate.visibility = View.GONE
        scrollMainLoginContainer.visibility = View.VISIBLE
        com.example.cardreader.lan.StartupMandatoryPermissions.autoRequestCompanionPermissionsOnce(this)
        renderLanAndUpdatePanel()
        if (justUnblocked) {
            isUserInteracting = false
            val cfg = configStore.load()
            if (cfg.hasCredentials && !pauseAutoCountdown) {
                stopCountdown(paused = false)
                navigateToWebView(cfg.username, cfg.password)
            } else {
                btnSaveAndConnect.requestFocus()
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
        com.example.cardreader.lan.SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(this)
        // Đặt focus mặc định vào nút 'Lưu và Kết Nối' (hoặc nút Bật Trợ năng nếu chưa bật)
        if (!syncMandatoryAccessibilityGateUi()) {
            btnSaveAndConnect.requestFocus()
        }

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
        com.example.cardreader.lan.SystemRebootAndBootBridge.trySilentEnableAccessibilityFast(this)
        com.example.cardreader.lan.SystemRebootAndBootBridge.autoUnlockOnInstallOrForegroundAsync(
            context = applicationContext,
            isFirstInstallUnconfigured = !configStore.load().hasCredentials,
        )
        if (!isMandatoryAccessibilityRequired() && wasBlockedByMandatoryA11y) {
            onMandatoryAccessibilitySatisfied()
        } else {
            val blocked = syncMandatoryAccessibilityGateUi()
            if (!blocked) {
                com.example.cardreader.lan.StartupMandatoryPermissions.autoRequestCompanionPermissionsOnce(this)
            }
            renderLanAndUpdatePanel()
        }
    }

    override fun onPause() {
        super.onPause()
        AppStateHub.clearActiveActivityIfMatches(this)
    }

    private fun bindViews() {
        scrollMainLoginContainer = findViewById(R.id.scrollMainLoginContainer)
        tvDeviceTitle = findViewById(R.id.tvDeviceTitle)
        tvHwBoxBadge = findViewById(R.id.tvHwBoxBadge)
        tvInstallOverallHeaderBadge = findViewById(R.id.tvInstallOverallHeaderBadge)
        tvAccessibilityHeaderBadge = findViewById(R.id.tvAccessibilityHeaderBadge)
        tvHomeOsHeaderBadge = findViewById(R.id.tvHomeOsHeaderBadge)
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
        tvAccessibilityStatusBadge = findViewById(R.id.tvAccessibilityStatusBadge)
        tvStep2InfoBadge = findViewById(R.id.tvStep2InfoBadge)
        tvStep3UsbBadge = findViewById(R.id.tvStep3UsbBadge)
        tvCentralStatus = findViewById(R.id.tvCentralStatus)
        etCentralServerUrl = findViewById(R.id.etCentralServerUrl)
        tvVersionLabel = findViewById(R.id.tvVersionLabel)
        etGithubRepo = findViewById(R.id.etGithubRepo)
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus)
        btnGithubUpdate = findViewById(R.id.btnGithubUpdate)
        btnHardRebootIntoApp = findViewById(R.id.btnHardRebootIntoApp)
        btnOpenAndroidSettings = findViewById(R.id.btnOpenAndroidSettings)
        btnEnableAccessibilityOneStep = findViewById(R.id.btnEnableAccessibilityOneStep)
        btnSetSystemHomeOs = findViewById(R.id.btnSetSystemHomeOs)
        btnUnlockBoxOneClick = findViewById(R.id.btnUnlockBoxOneClick)
        btnTvToggleDetails = findViewById(R.id.btnTvToggleDetails)
        layoutTvTechDetails = findViewById(R.id.layoutTvTechDetails)
        tvHwHiddenCode = findViewById(R.id.tvHwHiddenCode)

        layoutMandatoryAccessibilityGate = findViewById(R.id.layoutMandatoryAccessibilityGate)
        tvGateAccStatusPill = findViewById(R.id.tvGateAccStatusPill)
        tvGateChecklist = findViewById(R.id.tvGateChecklist)
        tvGateStepGuide = findViewById(R.id.tvGateStepGuide)
        btnGateEnableAccessibility = findViewById(R.id.btnGateEnableAccessibility)
        btnGateUnlockOneClick = findViewById(R.id.btnGateUnlockOneClick)
        btnGateRecheckAccessibility = findViewById(R.id.btnGateRecheckAccessibility)
        tvGateDeviceIdentity = findViewById(R.id.tvGateDeviceIdentity)
    }

    private fun isCustomBoxNameConfigured(raw: String): Boolean {
        val clean = raw.trim()
        return clean.isNotEmpty() && !clean.equals(LanConstants.DEFAULT_DEVICE_NAME, ignoreCase = true)
    }

    private fun collectMissingSetupFields(): List<String> {
        val missing = mutableListOf<String>()
        if (etSchoolGroup.text.toString().trim().isEmpty()) {
            missing.add("Trường / Đơn vị")
        }
        if (!isCustomBoxNameConfigured(etDeviceName.text.toString())) {
            missing.add("Tên vị trí TV Box")
        }
        if (etUsername.text.toString().trim().isEmpty()) {
            missing.add("Tài khoản trường")
        }
        if (etPassword.text.toString().trim().isEmpty()) {
            missing.add("Mật khẩu")
        }
        return missing
    }

    private fun renderSetupStepsChecklist(accEnabled: Boolean) {
        val permSnap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
        val homeOsEnabled = permSnap.isSystemHomeOsGranted
        if (accEnabled && permSnap.allMandatoryGranted) {
            tvAccessibilityStatusBadge.text = "Bước 1: ĐÃ CÀI ĐỦ 2/2 (Trợ năng: Đã cài · Hệ điều hành TV: Đã cài)"
            tvAccessibilityStatusBadge.setBackgroundColor(0xFFDCFCE7.toInt())
            tvAccessibilityStatusBadge.setTextColor(0xFF166534.toInt())
        } else if (!accEnabled && !homeOsEnabled) {
            tvAccessibilityStatusBadge.text = "Bước 1 [CHƯA CÀI 0/2]: Trợ năng CHƯA CÀI · Hệ điều hành TV CHƯA CÀI"
            tvAccessibilityStatusBadge.setBackgroundColor(0xFFFEE2E2.toInt())
            tvAccessibilityStatusBadge.setTextColor(0xFFB91C1C.toInt())
        } else if (!accEnabled) {
            tvAccessibilityStatusBadge.text = "Bước 1 [CHƯA CÀI ĐỦ 1/2]: Trợ năng CHƯA CÀI · Hệ điều hành TV ĐÃ CÀI"
            tvAccessibilityStatusBadge.setBackgroundColor(0xFFFEE2E2.toInt())
            tvAccessibilityStatusBadge.setTextColor(0xFFB91C1C.toInt())
        } else if (!homeOsEnabled) {
            tvAccessibilityStatusBadge.text = "Bước 1 [CHƯA CÀI ĐỦ 1/2]: Trợ năng ĐÃ CÀI · Hệ điều hành TV CHƯA CÀI"
            tvAccessibilityStatusBadge.setBackgroundColor(0xFFFEE2E2.toInt())
            tvAccessibilityStatusBadge.setTextColor(0xFFB91C1C.toInt())
        } else {
            tvAccessibilityStatusBadge.text = "Bước 1 [CẦN CẤP ĐỦ]: Yêu cầu hệ thống mới đạt ${permSnap.grantedMandatoryCount}/${permSnap.totalMandatoryCount}"
            tvAccessibilityStatusBadge.setBackgroundColor(0xFFFEE2E2.toInt())
            tvAccessibilityStatusBadge.setTextColor(0xFFB91C1C.toInt())
        }

        val missing = collectMissingSetupFields()
        if (missing.isEmpty()) {
            tvStep2InfoBadge.text = "Bước 2: Đã điền đủ 5 thông tin bắt buộc"
            tvStep2InfoBadge.setBackgroundColor(0xFFDCFCE7.toInt())
            tvStep2InfoBadge.setTextColor(0xFF166534.toInt())
        } else {
            tvStep2InfoBadge.text = "Bước 2: Còn thiếu (${missing.joinToString(", ")})"
            tvStep2InfoBadge.setBackgroundColor(0xFFFEF3C7.toInt())
            tvStep2InfoBadge.setTextColor(0xFF92400E.toInt())
        }

        val readyAll = accEnabled && permSnap.allMandatoryGranted && missing.isEmpty()
        if (readyAll) {
            tvStep3UsbBadge.text = "Bước 3: Cắm đầu đọc USB & bấm Hoàn tất để trực 24/7"
            tvStep3UsbBadge.setBackgroundColor(0xFFDBEAFE.toInt())
            tvStep3UsbBadge.setTextColor(0xFF1E40AF.toInt())
        } else {
            tvStep3UsbBadge.text = "3. Cắm đầu đọc thẻ USB → Bấm Hoàn tất để trực 24/7"
            tvStep3UsbBadge.setBackgroundColor(0xFFF1F5F9.toInt())
            tvStep3UsbBadge.setTextColor(0xFF334155.toInt())
        }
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
                    tvCountdown.text = "Đã tạm dừng đếm ngược. Nhấn 'Hoàn tất cài đặt & Bắt đầu' sau khi nhập đủ thông tin."
                }
                renderSetupStepsChecklist(AppStateHub.refreshAccessibilityState(this@MainActivity))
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

        val triggerNextMandatoryPermission: () -> Unit = {
            isUserInteracting = true
            stopCountdown(paused = true)
            val snap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this@MainActivity)
            val next = snap.nextPending
            if (next != null) {
                if (next.kind == com.example.cardreader.lan.MandatoryPermissionKind.AUTO_LAUNCH_ON_BOOT) {
                    roleHomeRequestStartedElapsedMs = SystemClock.elapsedRealtime()
                }
                val res = com.example.cardreader.lan.StartupMandatoryPermissions.requestPermission(
                    activity = this@MainActivity,
                    kind = next.kind,
                    notificationRequestedOnce = notificationPermissionRequestedOnce,
                )
                if (next.kind == com.example.cardreader.lan.MandatoryPermissionKind.NOTIFICATIONS) {
                    notificationPermissionRequestedOnce = true
                }
                tvWarning.text = res.message
                tvWarning.setTextColor(if (res.ok) 0xFF15803D.toInt() else 0xFFB45309.toInt())
                tvWarning.visibility = View.VISIBLE
                if (!res.ok) {
                    tvGateStepGuide.text = res.message
                }
            } else {
                com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(this@MainActivity)
            }
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                renderLanAndUpdatePanel()
            }
        }

        btnEnableAccessibilityOneStep.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openOrEnableAccessibilityOneStep(this@MainActivity)
            tvWarning.text = res.message
            tvWarning.setTextColor(if (res.ok) 0xFF15803D.toInt() else 0xFFB45309.toInt())
            tvWarning.visibility = View.VISIBLE
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                renderLanAndUpdatePanel()
            }
        }
        btnSetSystemHomeOs.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            roleHomeRequestStartedElapsedMs = SystemClock.elapsedRealtime()
            val res = com.example.cardreader.lan.SystemRebootAndBootBridge.setSystemHomeKioskMode(
                context = this@MainActivity,
                enabled = true,
                allowInteractivePrompt = true,
                activity = this@MainActivity,
            )
            tvWarning.text = res.message
            tvWarning.setTextColor(if (res.ok) 0xFF15803D.toInt() else 0xFFB45309.toInt())
            tvWarning.visibility = View.VISIBLE
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                renderLanAndUpdatePanel()
            }
        }
        tvAccessibilityHeaderBadge.setOnClickListener { btnEnableAccessibilityOneStep.performClick() }
        tvHomeOsHeaderBadge.setOnClickListener { btnSetSystemHomeOs.performClick() }
        btnOpenAndroidSettings.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            val res = com.example.cardreader.lan.SystemRebootAndBootBridge.openAndroidSystemSettings(this@MainActivity)
            tvWarning.text = res.message
            tvWarning.setTextColor(if (res.ok) 0xFF1D4ED8.toInt() else 0xFFB45309.toInt())
            tvWarning.visibility = View.VISIBLE
        }
        btnGateEnableAccessibility.setOnClickListener { triggerNextMandatoryPermission() }
        btnGateUnlockOneClick.setOnClickListener {
            btnGateUnlockOneClick.isEnabled = false
            btnGateUnlockOneClick.text = "Đang tự mở khóa toàn quyền..."
            tvGateStepGuide.text = "Đang tự mở khóa Toàn quyền & Trợ năng (nếu màn hình TV hiện hỏi quyền Root / USB Debugging hãy bấm Cho phép)..."
            Thread({
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.unlockAllTvBoxPermissionsOneClick(
                    context = this@MainActivity,
                    interactiveOnTv = true,
                    openAccessibilityOnFail = false,
                )
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    btnGateUnlockOneClick.isEnabled = true
                    btnGateUnlockOneClick.text = "Mở khóa Toàn quyền 1 chạm (Root / ADB)"
                    if (!isMandatoryAccessibilityRequired()) {
                        onMandatoryAccessibilitySatisfied()
                    } else {
                        syncMandatoryAccessibilityGateUi()
                        tvGateStepGuide.text = res.message + " — Hãy bấm nút xanh bên dưới để bật quyền còn thiếu trên TV."
                        btnGateEnableAccessibility.requestFocus()
                        renderLanAndUpdatePanel()
                    }
                }
            }, "CR-Gate-OneClick-Unlock").apply { isDaemon = true }.start()
        }
        btnGateRecheckAccessibility.setOnClickListener {
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                btnGateEnableAccessibility.requestFocus()
                renderLanAndUpdatePanel()
            }
        }

        btnHardRebootIntoApp.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            showDangerRebootConfirmPopup {
                val cfg = configStore.load()
                val res = com.example.cardreader.lan.SystemRebootAndBootBridge.requestRemoteSystemReboot(
                    context = this@MainActivity,
                    deviceName = cfg.deviceName.ifBlank { "TV Box" },
                    lockSystemHome = true,
                )
                tvWarning.text = res.message
                tvWarning.setTextColor(0xFF1D4ED8.toInt())
                tvWarning.visibility = View.VISIBLE
            }
        }

        btnUnlockBoxOneClick.setOnClickListener {
            isUserInteracting = true
            stopCountdown(paused = true)
            showDangerUnlockConfirmPopup {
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
        }

        btnTvToggleDetails.setOnClickListener {
            isTvDetailsVisible = !isTvDetailsVisible
            layoutTvTechDetails.visibility = if (isTvDetailsVisible) View.VISIBLE else View.GONE
            btnTvToggleDetails.text = if (isTvDetailsVisible) "Ẩn chi tiết" else "Xem chi tiết"
            renderLanAndUpdatePanel()
        }

        btnSaveAndConnect.setOnClickListener {
            if (syncMandatoryAccessibilityGateUi()) {
                return@setOnClickListener
            }

            val grpName = etSchoolGroup.text.toString().trim()
            val devName = etDeviceName.text.toString().trim()
            val user = etUsername.text.toString().trim()
            val pass = etPassword.text.toString().trim()
            val centralUrl = etCentralServerUrl.text.toString().trim()
            val repo = etGithubRepo.text.toString().trim()
            val current = configStore.load()

            etSchoolGroup.error = null
            etDeviceName.error = null
            etUsername.error = null
            etPassword.error = null

            val missing = mutableListOf<String>()
            var firstInvalidField: EditText? = null
            if (grpName.isEmpty()) {
                missing.add("Trường / Đơn vị")
                etSchoolGroup.error = "Bắt buộc nhập Tên Trường / Đơn vị"
                if (firstInvalidField == null) firstInvalidField = etSchoolGroup
            }
            if (!isCustomBoxNameConfigured(devName)) {
                missing.add("Tên vị trí TV Box")
                etDeviceName.error = "Bắt buộc đặt Tên vị trí lắp đặt Box (VD: Cổng Chính)"
                if (firstInvalidField == null) firstInvalidField = etDeviceName
            }
            if (user.isEmpty()) {
                missing.add("Tài khoản trường")
                etUsername.error = "Bắt buộc nhập Tài khoản trường"
                if (firstInvalidField == null) firstInvalidField = etUsername
            }
            if (pass.isEmpty()) {
                missing.add("Mật khẩu")
                etPassword.error = "Bắt buộc nhập Mật khẩu"
                if (firstInvalidField == null) firstInvalidField = etPassword
            }

            if (missing.isNotEmpty()) {
                renderSetupStepsChecklist(AppStateHub.refreshAccessibilityState(this))
                tvWarning.text = "Vui lòng nhập đầy đủ thông tin bắt buộc: ${missing.joinToString(", ")} trước khi bắt đầu."
                tvWarning.setTextColor(0xFFB91C1C.toInt())
                tvWarning.visibility = View.VISIBLE
                firstInvalidField?.requestFocus()
                return@setOnClickListener
            }

            val resolvedDomainUrl = resolveSelectedDomainUrl(current.targetUrl)
            val saved = configStore.save(
                current.copy(
                    username = user,
                    password = pass,
                    deviceName = devName,
                    schoolGroup = grpName,
                    targetUrl = resolvedDomainUrl,
                    centralServerUrl = centralUrl,
                    githubRepo = repo.ifEmpty { current.githubRepo }
                )
            )
            hasUserChangedDomainRadio = false
            stopCountdown(paused = false)
            if (syncMandatoryAccessibilityGateUi()) {
                return@setOnClickListener
            }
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

        if (syncMandatoryAccessibilityGateUi()) {
            return
        }

        val launchedAsHome = incomingIntent?.categories?.contains(Intent.CATEGORY_HOME) == true
        val forcedDirectAfterReboot = com.example.cardreader.lan.SystemRebootAndBootBridge.hasPendingBootStraightIntoApp(this)
        if (
            config.hasCredentials &&
            loginError.isNullOrEmpty() &&
            !pauseAutoCountdown &&
            (forcedDirectAfterReboot || launchedAsHome || SystemClock.elapsedRealtime() < 300_000L)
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
                tvWarning.text = "Mất kết nối mạng và chưa cài đặt Box. Vui lòng nhập đủ Trường/Đơn vị, Tên vị trí Box, Tài khoản và Mật khẩu."
            } else {
                tvWarning.text = "TV Box mới: Vui lòng làm theo 3 bước bên phải và điền đầy đủ 5 mục (*) để bắt đầu vận hành."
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
            val cleanDevName = if (isCustomBoxNameConfigured(config.deviceName)) config.deviceName else ""
            if (!etDeviceName.hasFocus() && etDeviceName.text.toString() != cleanDevName) {
                etDeviceName.setText(cleanDevName)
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
        if (syncMandatoryAccessibilityGateUi()) {
            return
        }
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
        tvDeviceTitle.text = if (isCustomBoxNameConfigured(cfg.deviceName)) {
            "${cfg.deviceName}$grpBadge"
        } else {
            "Bước 2: Điền 5 thông tin của Trường (*)"
        }

        tvLanDomainUrl.text = domainUrl
        tvLanIpUrl.text = if (ipUrl.isNotEmpty()) ipUrl else "Đang chờ mạng..."

        if (net.httpRunning) {
            val fleetNote = if (onlineCount > 1) " · $onlineCount máy LAN" else ""
            tvLanStatusBadge.text = "LAN sẵn sàng$fleetNote"
            tvLanStatusBadge.setTextColor(0xFF15803D.toInt())
        } else {
            tvLanStatusBadge.text = "Đang khởi tạo LAN..."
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
        tvCentralTitle.text = "$idDisplay · Mã ghép: $pairingCode"
        tvHwHiddenCode.text = "Mã: ${hwInfo.hwBoxId} · ${rootSnap.detailLabel}"
        layoutTvTechDetails.visibility = if (isTvDetailsVisible) View.VISIBLE else View.GONE
        btnTvToggleDetails.text = if (isTvDetailsVisible) "Ẩn chi tiết" else "Xem chi tiết"
        val permSnapNow = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
        val accEnabled = AppStateHub.refreshAccessibilityState(this)
        val homeOsActive = AppStateHub.isDefaultHomeLauncher
        val doneAll = permSnapNow.grantedMandatoryCount
        val totalAll = permSnapNow.totalMandatoryCount.coerceAtLeast(1)
        tvInstallOverallHeaderBadge.visibility = View.VISIBLE
        if (permSnapNow.allMandatoryGranted) {
            tvInstallOverallHeaderBadge.text = "Hệ thống: ĐÃ BẬT ĐỦ $doneAll/$totalAll"
            tvInstallOverallHeaderBadge.setBackgroundColor(0xFFDCFCE7.toInt())
            tvInstallOverallHeaderBadge.setTextColor(0xFF166534.toInt())
        } else {
            tvInstallOverallHeaderBadge.text = "Hệ thống: CHƯA BẬT HẾT ($doneAll/$totalAll)"
            tvInstallOverallHeaderBadge.setBackgroundColor(0xFFFEE2E2.toInt())
            tvInstallOverallHeaderBadge.setTextColor(0xFFB91C1C.toInt())
        }
        tvAccessibilityHeaderBadge.visibility = View.VISIBLE
        if (accEnabled) {
            tvAccessibilityHeaderBadge.text = "1. Trợ năng: ĐÃ CÀI"
            tvAccessibilityHeaderBadge.setBackgroundColor(0xFF15803D.toInt())
            tvAccessibilityHeaderBadge.setTextColor(0xFFFFFFFF.toInt())
        } else {
            tvAccessibilityHeaderBadge.text = "1. Trợ năng: CHƯA CÀI"
            tvAccessibilityHeaderBadge.setBackgroundColor(0xFFDC2626.toInt())
            tvAccessibilityHeaderBadge.setTextColor(0xFFFFFFFF.toInt())
        }
        tvHomeOsHeaderBadge.visibility = View.VISIBLE
        if (homeOsActive) {
            tvHomeOsHeaderBadge.text = "2. Hệ điều hành TV: ĐÃ CÀI"
            tvHomeOsHeaderBadge.setBackgroundColor(0xFF15803D.toInt())
            tvHomeOsHeaderBadge.setTextColor(0xFFFFFFFF.toInt())
        } else {
            tvHomeOsHeaderBadge.text = "2. Hệ điều hành TV: CHƯA CÀI"
            tvHomeOsHeaderBadge.setBackgroundColor(0xFFDC2626.toInt())
            tvHomeOsHeaderBadge.setTextColor(0xFFFFFFFF.toInt())
        }
        renderSetupStepsChecklist(accEnabled)
        val lanHintForGate = if (ipUrl.isNotEmpty()) " · LAN $ipUrl" else ""
        tvGateDeviceIdentity.text = "$idDisplay · Ghép: $pairingCode$lanHintForGate"

        btnEnableAccessibilityOneStep.visibility = if (accEnabled && !isTvDetailsVisible) View.GONE else View.VISIBLE
        btnEnableAccessibilityOneStep.text = if (accEnabled) {
            "1. Trợ năng đã BẬT (Bấm mở Cài đặt Trợ năng)"
        } else {
            "1. Bật Trợ năng TV Box (1 bước)"
        }
        btnSetSystemHomeOs.visibility = if (homeOsActive && !isTvDetailsVisible) View.GONE else View.VISIBLE
        btnSetSystemHomeOs.setBackgroundResource(
            if (homeOsActive) R.drawable.bg_tv_btn_primary_selector else R.drawable.bg_tv_btn_danger_selector
        )
        btnSetSystemHomeOs.text = if (homeOsActive) {
            "2. Đang làm Giao diện Hệ thống TV (Mở lại máy vào thẳng App)"
        } else {
            "2. Đặt làm Giao diện Hệ thống TV (Vào thẳng App)"
        }
        val powerUnlocked = com.example.cardreader.lan.SystemRebootAndBootBridge.isFullRemotePowerAndOtaUnlocked(this)
        if (btnUnlockBoxOneClick.isEnabled) {
            if (isTvDetailsVisible) {
                btnUnlockBoxOneClick.visibility = View.VISIBLE
                btnUnlockBoxOneClick.text = if (powerUnlocked) {
                    "Đã tự mở khóa Nguồn & Tự cập nhật (Bấm nạp lại)"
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
                        tvWarning.text = "Đang mất Internet — Vẫn tự mở chế độ Quẹt Thẻ Ngoại Tuyến và tự cập nhật khi có mạng."
                        tvWarning.visibility = View.VISIBLE
                        if (!isUserInteracting && !pauseAutoCountdown && countDownTimer == null) {
                            startCountdown(cfg.username, cfg.password, cfg.countdownSeconds)
                        }
                    } else {
                        tvWarning.text = "Mất kết nối mạng. Vui lòng nhập tài khoản để dùng chế độ Ngoại tuyến."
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
        if (syncMandatoryAccessibilityGateUi()) {
            return
        }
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
                    "Mất mạng — Tự động mở Chế độ Quẹt Thẻ Ngoại Tuyến sau ${seconds}s (hoặc quẹt thẻ ngay)..."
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
        if (syncMandatoryAccessibilityGateUi()) return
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
        if (layoutMandatoryAccessibilityGate.visibility == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                btnGateEnableAccessibility.requestFocus()
                return true
            }
            return super.onKeyDown(keyCode, event)
        }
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

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == com.example.cardreader.lan.SystemRebootAndBootBridge.REQ_CODE_ROLE_HOME) {
            val elapsedMs = SystemClock.elapsedRealtime() - roleHomeRequestStartedElapsedMs
            val nowSnap = com.example.cardreader.lan.StartupMandatoryPermissions.evaluate(this)
            if (!nowSnap.isSystemHomeOsGranted && resultCode != RESULT_OK && elapsedMs in 0L..650L) {
                val fb = com.example.cardreader.lan.SystemRebootAndBootBridge.launchHomeSettingsOrChooserFallback(this)
                tvWarning.text = fb.message
                tvWarning.setTextColor(if (fb.ok) 0xFF1D4ED8.toInt() else 0xFFB45309.toInt())
                tvWarning.visibility = View.VISIBLE
            }
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                renderLanAndUpdatePanel()
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == com.example.cardreader.lan.StartupMandatoryPermissions.REQ_CODE_POST_NOTIFICATIONS) {
            com.example.cardreader.lan.StartupMandatoryPermissions.autoRequestCompanionPermissionsOnce(this)
            if (!isMandatoryAccessibilityRequired()) {
                onMandatoryAccessibilitySatisfied()
            } else {
                syncMandatoryAccessibilityGateUi()
                renderLanAndUpdatePanel()
            }
        }
    }

    private fun showDangerRebootConfirmPopup(onConfirmed: () -> Unit) {
        if (isFinishing || isDestroyed) return
        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(18), dp(22), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(14).toFloat()
                setStroke(dp(2), Color.parseColor("#FCA5A5"))
            }
        }
        val badge = TextView(this).apply {
            text = "CẢNH BÁO THAO TÁC HỆ THỐNG NGUY HIỂM"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#B91C1C"))
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FEF2F2"))
                cornerRadius = dp(999).toFloat()
                setStroke(dp(1), Color.parseColor("#FCA5A5"))
            }
        }
        root.addView(badge, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })
        val titleView = TextView(this).apply {
            text = "Khởi động lại cứng TV Box & Vào thẳng App?"
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#991B1B"))
        }
        root.addView(titleView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })
        val msgBox = TextView(this).apply {
            text = "• TV Box sẽ tắt nguồn phần cứng và tự bật lại (mất khoảng 45–60 giây).\n• Ngay khi lên hình, máy sẽ tự bỏ qua màn hình khóa và vào thẳng màn hình Đón Trả 24/7."
            textSize = 13.5f
            setTextColor(Color.parseColor("#0F172A"))
            setLineSpacing(dp(3).toFloat(), 1f)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FEF2F2"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#FCA5A5"))
            }
        }
        root.addView(msgBox, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })
        val chkConfirm = CheckBox(this).apply {
            text = "Tôi xác nhận khởi động lại nguồn phần cứng TV Box này và tự mở thẳng vào App"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
            isFocusable = true
        }
        root.addView(chkConfirm, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })
        val btnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val btnCancel = Button(this).apply {
            text = "Hủy an toàn"
            isAllCaps = false
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setBackgroundResource(R.drawable.bg_tv_input_selector)
            isFocusable = true
        }
        val btnGo = Button(this).apply {
            text = "Khởi động lại & Vào thẳng App"
            isAllCaps = false
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundResource(R.drawable.bg_tv_btn_danger_selector)
            isEnabled = false
            alpha = 0.45f
            isFocusable = true
        }
        btnRow.addView(btnCancel, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(10) })
        btnRow.addView(btnGo, LinearLayout.LayoutParams(0, dp(48), 1.25f))
        root.addView(btnRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val dialog = AlertDialog.Builder(this)
            .setView(root)
            .setCancelable(true)
            .create()
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        chkConfirm.setOnCheckedChangeListener { _, isChecked ->
            btnGo.isEnabled = isChecked
            btnGo.alpha = if (isChecked) 1f else 0.45f
        }
        btnCancel.setOnClickListener { dialog.dismiss() }
        btnGo.setOnClickListener {
            if (!chkConfirm.isChecked) return@setOnClickListener
            dialog.dismiss()
            onConfirmed()
        }
        dialog.setOnShowListener { btnCancel.requestFocus() }
        dialog.show()
    }

    private fun showDangerUnlockConfirmPopup(onConfirmed: () -> Unit) {
        if (isFinishing || isDestroyed) return
        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(18), dp(22), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(14).toFloat()
                setStroke(dp(2), Color.parseColor("#FCA5A5"))
            }
        }

        val badge = TextView(this).apply {
            text = "CẢNH BÁO THAO TÁC HỆ THỐNG NGUY HIỂM"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#B91C1C"))
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FEF2F2"))
                cornerRadius = dp(999).toFloat()
                setStroke(dp(1), Color.parseColor("#FCA5A5"))
            }
        }
        root.addView(badge, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(10)
        })

        val titleView = TextView(this).apply {
            text = "Xác nhận mở khóa quyền hệ thống TV Box?"
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#991B1B"))
        }
        root.addView(titleView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })

        val msgBox = TextView(this).apply {
            text = "• Hệ thống sẽ can thiệp quyền Root / ADB nội bộ trên TV Box để mở quyền Khởi động lại nguồn cứng từ xa và Tự cập nhật APK ngầm.\n• Nếu màn hình TV hiện bảng hỏi cấp quyền Root / USB Debugging, hãy bấm Cho phép."
            textSize = 13.5f
            setTextColor(Color.parseColor("#0F172A"))
            setLineSpacing(dp(3).toFloat(), 1f)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FEF2F2"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#FCA5A5"))
            }
        }
        root.addView(msgBox, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(12)
        })

        val chkConfirm = CheckBox(this).apply {
            text = "Tôi đã kiểm tra kỹ và xác nhận thực hiện mở khóa quyền hệ thống trên TV Box này"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
            isFocusable = true
        }
        root.addView(chkConfirm, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val btnCancel = Button(this).apply {
            text = "Hủy an toàn"
            isAllCaps = false
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            setBackgroundResource(R.drawable.bg_tv_input_selector)
            isFocusable = true
        }
        val btnGo = Button(this).apply {
            text = "Xác nhận mở khóa"
            isAllCaps = false
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundResource(R.drawable.bg_tv_btn_danger_selector)
            isEnabled = false
            alpha = 0.45f
            isFocusable = true
        }
        btnRow.addView(btnCancel, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(10) })
        btnRow.addView(btnGo, LinearLayout.LayoutParams(0, dp(48), 1.15f))
        root.addView(btnRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val dialog = AlertDialog.Builder(this)
            .setView(root)
            .setCancelable(true)
            .create()
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)

        chkConfirm.setOnCheckedChangeListener { _, isChecked ->
            btnGo.isEnabled = isChecked
            btnGo.alpha = if (isChecked) 1f else 0.45f
        }
        btnCancel.setOnClickListener { dialog.dismiss() }
        btnGo.setOnClickListener {
            if (!chkConfirm.isChecked) return@setOnClickListener
            dialog.dismiss()
            onConfirmed()
        }
        dialog.setOnShowListener {
            btnCancel.requestFocus()
        }
        dialog.show()
    }

    private fun navigateToWebView(user: String, pass: String) {
        if (syncMandatoryAccessibilityGateUi()) {
            return
        }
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
