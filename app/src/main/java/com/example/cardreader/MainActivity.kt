package com.example.cardreader

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Bundle
import android.os.CountDownTimer
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.example.cardreader.lan.AppConfig
import com.example.cardreader.lan.AppConfigStore
import com.example.cardreader.lan.AppStateHub
import com.example.cardreader.lan.QrCodeHelper
import com.example.cardreader.lan.ScreenType
import com.example.cardreader.lan.UpdateStatus

/**
 * Màn hình 1 (`MainActivity`):
 * - Giữ trọn vẹn 100% luồng tính năng gốc (Muted Dark UI, focus mặc định vào nút 'Lưu và Kết Nối',
 *   xin quyền Overlay để tự khởi động cùng Box, đếm ngược 30s phụ thuộc mạng Internet, tự hủy đếm ngược khi sửa chữ).
 * - Bổ sung hiển thị cổng điều khiển LAN `http://diemdanh.local:8888` (kèm IP + QR) và nút Cập nhật ứng dụng qua GitHub.
 */
class MainActivity : FragmentActivity() {

    private lateinit var tvDeviceTitle: TextView
    private lateinit var etUsername: EditText
    private lateinit var etPassword: EditText
    private lateinit var btnSaveAndConnect: Button
    private lateinit var tvWarning: TextView
    private lateinit var tvCountdown: TextView

    private lateinit var tvLanStatusBadge: TextView
    private lateinit var tvLanDomainUrl: TextView
    private lateinit var tvLanIpUrl: TextView
    private lateinit var ivLanQr: ImageView
    private lateinit var tvVersionLabel: TextView
    private lateinit var etGithubRepo: EditText
    private lateinit var tvUpdateStatus: TextView
    private lateinit var btnGithubUpdate: Button

    private lateinit var configStore: AppConfigStore
    private var countDownTimer: CountDownTimer? = null
    private var isUserInteracting = false
    private var isProgrammaticUpdate = false
    private var isNetworkConnected = false
    private var pauseAutoCountdown = false
    private var lastRenderedQrContent: String = ""

    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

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
        // Giữ màn hình sáng 24/7 cho Android TV Box
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)

        LanControlService.ensureStarted(this)
        configStore = AppConfigStore(this)

        bindViews()
        // Đặt focus mặc định vào nút 'Lưu và Kết Nối' ngay khi mở app như bản gốc
        btnSaveAndConnect.requestFocus()

        isNetworkConnected = checkInitialNetworkState()
        setupNetworkMonitoring()

        // Giữ đúng hành vi xin quyền SYSTEM_ALERT_WINDOW của bản gốc để tự bật lên khi boot trên Android 10+
        if (!Settings.canDrawOverlays(this)) {
            try {
                val overlayIntent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                startActivity(overlayIntent)
            } catch (_: Exception) {
            }
        }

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
        renderLanAndUpdatePanel()
    }

    override fun onPause() {
        super.onPause()
        AppStateHub.clearActiveActivityIfMatches(this)
    }

    private fun bindViews() {
        tvDeviceTitle = findViewById(R.id.tvDeviceTitle)
        etUsername = findViewById(R.id.etUsername)
        etPassword = findViewById(R.id.etPassword)
        btnSaveAndConnect = findViewById(R.id.btnSaveAndConnect)
        tvWarning = findViewById(R.id.tvWarning)
        tvCountdown = findViewById(R.id.tvCountdown)

        tvLanStatusBadge = findViewById(R.id.tvLanStatusBadge)
        tvLanDomainUrl = findViewById(R.id.tvLanDomainUrl)
        tvLanIpUrl = findViewById(R.id.tvLanIpUrl)
        ivLanQr = findViewById(R.id.ivLanQr)
        tvVersionLabel = findViewById(R.id.tvVersionLabel)
        etGithubRepo = findViewById(R.id.etGithubRepo)
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus)
        btnGithubUpdate = findViewById(R.id.btnGithubUpdate)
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
        etGithubRepo.addTextChangedListener(textWatcher)

        btnSaveAndConnect.setOnClickListener {
            val user = etUsername.text.toString().trim()
            val pass = etPassword.text.toString().trim()
            val repo = etGithubRepo.text.toString().trim()

            if (user.isEmpty() || pass.isEmpty()) {
                if (user.isEmpty()) etUsername.error = "Vui lòng nhập tên đăng nhập"
                if (pass.isEmpty()) etPassword.error = "Vui lòng nhập mật khẩu"
                return@setOnClickListener
            }

            val current = configStore.load()
            val saved = configStore.save(
                current.copy(
                    username = user,
                    password = pass,
                    githubRepo = repo.ifEmpty { current.githubRepo }
                )
            )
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
                    tvUpdateStatus.setTextColor(0xFFFCA5A5.toInt())
                }
            }
        }
    }

    private fun applyInitialStateFromIntent(incomingIntent: Intent?) {
        val loginError = incomingIntent?.getStringExtra("login_error")
        pauseAutoCountdown = incomingIntent?.getBooleanExtra("pause_auto_countdown", false) == true

        val config = configStore.load()
        populateFieldsSafely(config)

        if (config.hasCredentials) {
            tvCountdown.visibility = View.VISIBLE

            if (!loginError.isNullOrEmpty()) {
                tvWarning.text = loginError
                tvWarning.visibility = View.VISIBLE
            } else if (!isNetworkConnected) {
                tvWarning.text = "⚠️ Mất kết nối mạng. Vui lòng kiểm tra lại kết nối internet."
                tvWarning.visibility = View.VISIBLE
            } else {
                tvWarning.visibility = View.GONE
            }

            if (pauseAutoCountdown) {
                stopCountdown(paused = true)
                tvCountdown.text = "Đang tạm dừng tự động chuyển màn hình theo lệnh từ LAN."
            } else if (isNetworkConnected) {
                startCountdown(config.username, config.password, config.countdownSeconds)
            } else {
                stopCountdown(paused = true)
                tvCountdown.text = "Đang chờ kết nối internet để đếm ngược..."
            }
        } else {
            stopCountdown(paused = false)
            if (!loginError.isNullOrEmpty()) {
                tvWarning.text = loginError
            } else if (!isNetworkConnected) {
                tvWarning.text = "⚠️ Mất kết nối mạng. Vui lòng kiểm tra lại kết nối internet."
            } else {
                tvWarning.text = "⚠️ Cảnh báo: Chưa có thông tin đăng nhập. Vui lòng nhập Tên đăng nhập và Mật khẩu để tiếp tục."
            }
            tvWarning.visibility = View.VISIBLE
            tvCountdown.visibility = View.GONE
        }
    }

    private fun populateFieldsSafely(config: AppConfig) {
        isProgrammaticUpdate = true
        try {
            if (etUsername.text.toString() != config.username) {
                etUsername.setText(config.username)
            }
            if (etPassword.text.toString() != config.password) {
                etPassword.setText(config.password)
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
        if (updatedConfig.hasCredentials && isNetworkConnected && !isUserInteracting && !pauseAutoCountdown) {
            tvWarning.visibility = View.GONE
            tvCountdown.visibility = View.VISIBLE
            startCountdown(updatedConfig.username, updatedConfig.password, updatedConfig.countdownSeconds)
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

        tvDeviceTitle.text = if (cfg.deviceName.isNotBlank() && cfg.deviceName != "TV Box Điểm Danh") {
            "Điểm Danh — ${cfg.deviceName}"
        } else {
            "Hệ Thống Điểm Danh Học Sinh"
        }

        tvLanDomainUrl.text = domainUrl
        tvLanIpUrl.text = if (ipUrl.isNotEmpty()) {
            "IP: $ipUrl\nRiêng: $uniqueUrl"
        } else {
            "Đang chờ mạng Wi-Fi / LAN..."
        }

        if (net.httpRunning) {
            val fleetNote = if (onlineCount > 1) " • $onlineCount TV Box trong LAN" else ""
            tvLanStatusBadge.text = if (net.mdnsRunning) {
                "● Đang hoạt động (Hub LAN + mDNS)$fleetNote"
            } else {
                "● Đang hoạt động (LAN)$fleetNote"
            }
            tvLanStatusBadge.setTextColor(0xFF34D399.toInt())
        } else {
            tvLanStatusBadge.text = "● Đang khởi tạo..."
            tvLanStatusBadge.setTextColor(0xFFFBBF24.toInt())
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

        val upd = AppStateHub.getUpdateSnapshot()
        tvVersionLabel.text = "Cập nhật qua GitHub (v${upd.currentVersion})"
        if (upd.message.isNotEmpty()) {
            tvUpdateStatus.text = upd.message
        }

        when (upd.status) {
            UpdateStatus.UPDATE_AVAILABLE -> {
                tvUpdateStatus.setTextColor(0xFF34D399.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Tải & Cập Nhật (${upd.latestVersion})"
            }
            UpdateStatus.CHECKING -> {
                tvUpdateStatus.setTextColor(0xFF93C5FD.toInt())
                btnGithubUpdate.isEnabled = false
                btnGithubUpdate.text = "Đang Kiểm Tra..."
            }
            UpdateStatus.DOWNLOADING -> {
                tvUpdateStatus.setTextColor(0xFF38BDF8.toInt())
                btnGithubUpdate.isEnabled = false
                btnGithubUpdate.text = "Đang Tải APK (${upd.downloadProgress}%)..."
            }
            UpdateStatus.ERROR -> {
                tvUpdateStatus.setTextColor(0xFFFCA5A5.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Thử Kiểm Tra Lại"
            }
            else -> {
                tvUpdateStatus.setTextColor(0xFF94A3B8.toInt())
                btnGithubUpdate.isEnabled = true
                btnGithubUpdate.text = "Kiểm Tra / Cập Nhật GitHub"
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
                    if (tvWarning.text.toString().contains("Mất kết nối mạng")) {
                        tvWarning.visibility = View.GONE
                    }
                    val cfg = configStore.load()
                    if (cfg.hasCredentials && !isUserInteracting && !pauseAutoCountdown) {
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
                    tvWarning.text = "⚠️ Mất kết nối mạng. Vui lòng kiểm tra lại kết nối internet."
                    tvWarning.visibility = View.VISIBLE
                    stopCountdown(paused = true)
                    tvCountdown.text = "Đã tạm dừng đếm ngược (Mất kết nối mạng)..."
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
        if (!isNetworkConnected) return
        stopCountdown(paused = false)
        val durationMs = countdownSeconds.coerceIn(3, 300) * 1000L
        AppStateHub.countdownRemainingSeconds = countdownSeconds
        AppStateHub.countdownPaused = false

        countDownTimer = object : CountDownTimer(durationMs, 1000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = (millisUntilFinished / 1000L).toInt()
                AppStateHub.countdownRemainingSeconds = seconds
                tvCountdown.text = "Tự động chuyển sang màn hình 2 sau ${seconds}s..."
            }

            override fun onFinish() {
                AppStateHub.countdownRemainingSeconds = 0
                countDownTimer = null
                if (!isFinishing && !isDestroyed && isNetworkConnected) {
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

    private fun navigateToWebView(user: String, pass: String) {
        val intent = Intent(this, WebViewActivity::class.java).apply {
            putExtra("username", user)
            putExtra("password", pass)
        }
        startActivity(intent)
        finish()
    }

    override fun onDestroy() {
        super.onDestroy()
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
