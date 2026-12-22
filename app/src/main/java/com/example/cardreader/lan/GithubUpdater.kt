package com.example.cardreader.lan

import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.example.cardreader.CardReaderAccessibilityService
import com.example.cardreader.KioskReliabilityPolicy
import com.example.cardreader.UpdateInstallReceiver
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

sealed class GithubTargetSpec {
    data class RepoReleaseApi(val repoSlug: String, val apiUrl: String) : GithubTargetSpec()
    data class DirectApkUrl(val apkUrl: String) : GithubTargetSpec()
    data class JsonManifestUrl(val manifestUrl: String) : GithubTargetSpec()
}

data class ParsedGithubRelease(
    val versionTag: String,
    val title: String,
    val notes: String,
    val publishedAt: String,
    val apkFileName: String,
    val apkBrowserDownloadUrl: String,
    val apkApiAssetUrl: String,
    val apkSizeBytes: Long,
    val isNewer: Boolean,
    val sha256: String = ""
)

/**
 * Bộ phân tích cú pháp GitHub Repository, phiên bản Semantic và phản hồi JSON của GitHub Releases API.
 * Thuần Kotlin/JVM để kiểm thử đơn vị độc lập 100%.
 */
object GithubReleaseParser {

    private val REPO_SLUG_REGEX = Regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
    private val GITHUB_URL_REGEX = Regex(
        "^https?://(?:www\\.)?github\\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)(?:/.*)?$",
        RegexOption.IGNORE_CASE
    )
    private val GITHUB_API_REGEX = Regex(
        "^https?://api\\.github\\.com/repos/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)(?:/.*)?$",
        RegexOption.IGNORE_CASE
    )

    fun resolveTargetSpec(rawInput: String): GithubTargetSpec? {
        val trimmed = rawInput.trim().removeSuffix("/")
        if (trimmed.isEmpty()) return null

        val lower = trimmed.lowercase(Locale.ROOT)
        if ((lower.startsWith("http://") || lower.startsWith("https://")) &&
            lower.substringBefore('?').endsWith(".apk")
        ) {
            return GithubTargetSpec.DirectApkUrl(trimmed)
        }

        if ((lower.startsWith("http://") || lower.startsWith("https://")) &&
            lower.substringBefore('?').endsWith(".json")
        ) {
            return GithubTargetSpec.JsonManifestUrl(trimmed)
        }

        if (REPO_SLUG_REGEX.matches(trimmed)) {
            val cleanRepo = trimmed.removeSuffix(".git")
            return GithubTargetSpec.RepoReleaseApi(
                repoSlug = cleanRepo,
                apiUrl = "https://api.github.com/repos/$cleanRepo/releases/latest"
            )
        }

        GITHUB_URL_REGEX.matchEntire(trimmed)?.let { match ->
            val owner = match.groupValues[1]
            val repo = match.groupValues[2].removeSuffix(".git")
            val slug = "$owner/$repo"
            return GithubTargetSpec.RepoReleaseApi(
                repoSlug = slug,
                apiUrl = "https://api.github.com/repos/$slug/releases/latest"
            )
        }

        GITHUB_API_REGEX.matchEntire(trimmed)?.let { match ->
            val owner = match.groupValues[1]
            val repo = match.groupValues[2].removeSuffix(".git")
            val slug = "$owner/$repo"
            val apiUrl = if (lower.contains("/releases")) {
                trimmed
            } else {
                "https://api.github.com/repos/$slug/releases/latest"
            }
            return GithubTargetSpec.RepoReleaseApi(repoSlug = slug, apiUrl = apiUrl)
        }

        return null
    }

    fun parseReleaseJson(jsonText: String, currentVersion: String): ParsedGithubRelease {
        val root = JSONObject(jsonText)
        val rawTag = root.optString("tag_name", "").trim()
            .ifEmpty { root.optString("versionName", "").trim() }
            .ifEmpty { root.optString("version", "").trim() }
        val normalizedTag = rawTag.ifEmpty { "latest" }
        val title = root.optString("name", "").trim().ifEmpty { "Bản phát hành $normalizedTag" }
        val notes = root.optString("body", "").trim()
            .ifEmpty { root.optString("notes", "").trim() }
        val publishedAt = root.optString("published_at", "").trim()
        val sha256 = root.optString("sha256", "").trim().lowercase(Locale.ROOT)

        var apkName = ""
        var browserUrl = ""
        var apiAssetUrl = ""
        var apkSize = 0L

        val assets = root.optJSONArray("assets")
        if (assets != null && assets.length() > 0) {
            // Ưu tiên asset có đuôi .apk
            for (i in 0 until assets.length()) {
                val item = assets.optJSONObject(i) ?: continue
                val name = item.optString("name", "").trim()
                val contentType = item.optString("content_type", "").trim()
                if (name.endsWith(".apk", ignoreCase = true) ||
                    contentType.equals("application/vnd.android.package-archive", ignoreCase = true)
                ) {
                    apkName = name.ifEmpty { "update-$normalizedTag.apk" }
                    browserUrl = item.optString("browser_download_url", "").trim()
                    apiAssetUrl = item.optString("url", "").trim()
                    apkSize = item.optLong("size", 0L)
                    break
                }
            }
        }

        // Hỗ trợ cả JSON manifest tùy chỉnh { "version": "2.1.0", "apkUrl": "https://.../app.apk" }
        if (browserUrl.isEmpty()) {
            browserUrl = root.optString("apkUrl", "").trim()
                .ifEmpty { root.optString("download_url", "").trim() }
            if (browserUrl.isNotEmpty() && apkName.isEmpty()) {
                apkName = browserUrl.substringBefore('?').substringAfterLast('/').ifEmpty { "update.apk" }
            }
        }

        val newer = isNewerVersion(normalizedTag, currentVersion)
        return ParsedGithubRelease(
            versionTag = normalizedTag,
            title = title,
            notes = notes,
            publishedAt = publishedAt,
            apkFileName = apkName,
            apkBrowserDownloadUrl = browserUrl,
            apkApiAssetUrl = apiAssetUrl,
            apkSizeBytes = apkSize,
            isNewer = newer,
            sha256 = sha256
        )
    }

    /**
     * So sánh chuỗi phiên bản từ GitHub tag (ví dụ `v2.1.0`, `release-2.0.5`) với phiên bản đang chạy (`2.0.0`).
     */
    fun isNewerVersion(remoteTag: String, currentVersion: String): Boolean {
        val cleanRemote = remoteTag.trim().removePrefix("v").removePrefix("V")
        val cleanCurrent = currentVersion.trim().removePrefix("v").removePrefix("V")
        if (cleanRemote.isEmpty() || cleanRemote.equals("latest", ignoreCase = true)) {
            return true
        }
        if (cleanRemote.equals(cleanCurrent, ignoreCase = true)) {
            return false
        }

        val remoteNums = extractVersionNumbers(cleanRemote)
        val currentNums = extractVersionNumbers(cleanCurrent)
        if (remoteNums.isEmpty() || currentNums.isEmpty()) {
            return !cleanRemote.equals(cleanCurrent, ignoreCase = true)
        }

        val maxLen = maxOf(remoteNums.size, currentNums.size)
        for (i in 0 until maxLen) {
            val r = remoteNums.getOrElse(i) { 0 }
            val c = currentNums.getOrElse(i) { 0 }
            if (r != c) return r > c
        }
        return false
    }

    fun extractVersionNumbers(text: String): List<Int> {
        return Regex("\\d+").findAll(text)
            .mapNotNull { it.value.toIntOrNull() }
            .take(5)
            .toList()
    }

    fun hasZipApkMagicBytes(header: ByteArray, length: Int = header.size): Boolean {
        return length >= 4 &&
            header[0] == 0x50.toByte() &&
            header[1] == 0x4B.toByte() &&
            header[2] == 0x03.toByte() &&
            header[3] == 0x04.toByte()
    }
}

/**
 * Bộ quản lý kiểm tra, tải xuống và cài đặt bản cập nhật APK trực tiếp từ GitHub Releases cho Android TV Box.
 */
class GithubUpdater(
    context: Context,
    private val configStore: AppConfigStore
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "CardReader-GithubUpdater").apply { isDaemon = true }
    }
    private val busyFlag = AtomicBoolean(false)

    @Volatile
    private var lastParsedRelease: ParsedGithubRelease? = null

    @Volatile
    private var pendingInstallFile: File? = null

    @Volatile
    private var lastAutoCheckAtMs: Long = 0L

    private val rootSuCandidates = listOf(
        "/system/xbin/su",
        "/system/bin/su",
        "/sbin/su",
        "/vendor/bin/su",
        "/product/bin/su",
        "/su/bin/su",
        "/system/su/bin/su",
        "su"
    )

    @Volatile
    private var cachedRootSuAvailable: Boolean? = null

    fun triggerAutoCheckIfDue(minIntervalMs: Long = 10L * 60L * 1000L) {
        val cfg = configStore.load()
        if (!cfg.autoCheckUpdate || cfg.githubRepo.isBlank()) return
        val now = System.currentTimeMillis()
        if (lastAutoCheckAtMs > 0L && (now - lastAutoCheckAtMs) < minIntervalMs) return
        lastAutoCheckAtMs = now
        triggerCheckAsync(backgroundAutoCheck = true)
    }

    init {
        val installedVer = resolveInstalledVersionName()
        AppStateHub.updateGithubState { it.copy(currentVersion = installedVer) }
    }

    fun resolveInstalledVersionName(): String {
        return try {
            val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.getPackageInfo(
                    appContext.packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.getPackageInfo(appContext.packageName, 0)
            }
            pInfo.versionName ?: LanConstants.APP_VERSION_NAME
        } catch (_: Exception) {
            LanConstants.APP_VERSION_NAME
        }
    }

    /**
     * Khởi chạy kiểm tra bản cập nhật mới từ GitHub bất đồng bộ.
     */
    fun triggerCheckAsync(
        repoOverride: String = "",
        backgroundAutoCheck: Boolean = false,
        forceAutoInstall: Boolean? = null
    ): CommandResult {
        val config = configStore.load()
        val effectiveRepo = repoOverride.trim().ifEmpty { config.githubRepo }
        val spec = GithubReleaseParser.resolveTargetSpec(effectiveRepo)
            ?: return CommandResult(
                ok = false,
                message = "Vui lòng nhập GitHub Repository hợp lệ (VD: ten-tai-khoan/CardReader hoặc link APK)."
            )

        if (!busyFlag.compareAndSet(false, true)) {
            return CommandResult(
                ok = false,
                message = "Hệ thống đang xử lý một tiến trình kiểm tra/tải cập nhật khác."
            )
        }

        AppStateHub.updateGithubState {
            it.copy(
                status = UpdateStatus.CHECKING,
                currentVersion = resolveInstalledVersionName(),
                message = "Đang kiểm tra bản phát hành mới trên GitHub..."
            )
        }

        executor.execute {
            var shouldAutoInstallAfterCheck = false
            try {
                val parsed = performCheckInternal(spec, config.githubToken, backgroundAutoCheck, config)
                val shouldAutoInstallSetting = forceAutoInstall ?: config.autoInstallUpdate
                if (parsed != null && parsed.isNewer && shouldAutoInstallSetting) {
                    val isDismissed = forceAutoInstall != true &&
                        config.dismissedUpdateVersion.isNotEmpty() &&
                        config.dismissedUpdateVersion.equals(parsed.versionTag, ignoreCase = true)
                    if (!isDismissed) {
                        shouldAutoInstallAfterCheck = true
                    }
                }
            } finally {
                busyFlag.set(false)
            }
            if (shouldAutoInstallAfterCheck) {
                AppStateHub.log("INFO", "Chế độ Tự động cập nhật OTA đang bật -> bắt đầu tải gói APK bản mới...")
                triggerDownloadAndInstallAsync(forceInstall = false, backgroundAutoInstall = backgroundAutoCheck)
            }
        }

        return CommandResult(
            ok = true,
            message = "Đang kiểm tra bản cập nhật từ GitHub..."
        )
    }

    /**
     * Khởi chạy tải file APK từ GitHub và mở trình cài đặt cập nhật trên TV Box.
     * Khi [backgroundAutoInstall] = true (tự chạy ngầm không có người trực TV):
     * - Luôn tự động tải sẵn & xác minh SHA-256 gói APK.
     * - Chỉ tự cài đè khi thiết bị có quyền cài âm thầm (Root `su` / Device Owner) VÀ cổng trường đang không quẹt thẻ dồn dập.
     * - Trên TV Box thường không Root/Device Owner: giữ ở trạng thái `READY_TO_INSTALL` để không bật hộp thoại hệ thống che màn hình Đón Trả làm liệt máy quét thẻ USB!
     */
    fun triggerDownloadAndInstallAsync(
        forceInstall: Boolean = false,
        directApkUrl: String = "",
        backgroundAutoInstall: Boolean = false
    ): CommandResult {
        val config = configStore.load()
        if (!backgroundAutoInstall && directApkUrl.isBlank()) {
            val cachedApk = pendingInstallFile
            val snap = AppStateHub.getUpdateSnapshot()
            if (cachedApk != null && cachedApk.isFile && cachedApk.length() > 50_000L &&
                (snap.status == UpdateStatus.READY_TO_INSTALL || snap.status == UpdateStatus.NEEDS_PERMISSION)
            ) {
                mainHandler.post { initiateApkInstallOnUiThread(cachedApk) }
                return CommandResult(
                    ok = true,
                    message = "Đang kích hoạt cài đặt ngay từ gói APK đã tải sẵn & xác minh trên TV Box."
                )
            }
        }
        if (directApkUrl.isBlank() && config.githubRepo.isBlank() && lastParsedRelease == null) {
            return CommandResult(
                ok = false,
                message = "Chưa cấu hình GitHub Repository hoặc đường dẫn APK cập nhật."
            )
        }

        if (!busyFlag.compareAndSet(false, true)) {
            return CommandResult(
                ok = false,
                message = "Hệ thống đang bận kiểm tra hoặc tải bản cập nhật."
            )
        }

        AppStateHub.updateGithubState {
            it.copy(
                status = UpdateStatus.DOWNLOADING,
                downloadProgress = 0,
                downloadedBytes = 0L,
                message = "Đang chuẩn bị tải gói cập nhật APK từ GitHub..."
            )
        }

        executor.execute {
            try {
                performDownloadAndInstallInternal(config, forceInstall, directApkUrl.trim(), backgroundAutoInstall)
            } finally {
                busyFlag.set(false)
            }
        }

        return CommandResult(
            ok = true,
            message = "Đã bắt đầu tải gói cập nhật APK về TV Box."
        )
    }

    fun isDeviceOwner(): Boolean = isDeviceOwnerApp()

    private fun isAndroid12UnattendedSelfUpdater(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !canInstallUnknownSources()) return false
        return try {
            val installerPkg = appContext.packageManager.getInstallSourceInfo(appContext.packageName).installingPackageName
            installerPkg == appContext.packageName
        } catch (_: Throwable) {
            false
        }
    }

    fun isSilentInstallCapable(): Boolean =
        isDeviceOwnerApp() ||
            hasRootSuBinary() ||
            isAndroid12UnattendedSelfUpdater() ||
            (canInstallUnknownSources() && CardReaderAccessibilityService.isEnabled(appContext))

    private fun canInstallUnknownSources(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            appContext.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    /**
     * Gọi từ `MainActivity.onResume` hoặc `WebViewActivity.onResume` để tự động cài tiếp sau khi người dùng bật quyền cài đặt.
     */
    fun resumePendingInstallIfPermitted() {
        val apkFile = pendingInstallFile ?: return
        if (!apkFile.isFile) {
            pendingInstallFile = null
            return
        }
        if (canInstallUnknownSources()) {
            pendingInstallFile = null
            mainHandler.post {
                launchPackageInstaller(apkFile)
            }
        }
    }

    private fun nowTimeText(): String =
        SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())

    private fun performCheckInternal(
        spec: GithubTargetSpec,
        githubToken: String,
        backgroundAutoCheck: Boolean = false,
        configSnapshot: AppConfig? = null
    ): ParsedGithubRelease? {
        val currentVersion = resolveInstalledVersionName()
        return try {
            val parsed = when (spec) {
                is GithubTargetSpec.DirectApkUrl -> {
                    val fileName = spec.apkUrl.substringBefore('?').substringAfterLast('/').ifEmpty { "update.apk" }
                    ParsedGithubRelease(
                        versionTag = "direct-apk",
                        title = "Gói APK trực tiếp ($fileName)",
                        notes = "Cài đặt trực tiếp từ đường dẫn APK đã cấu hình.",
                        publishedAt = "",
                        apkFileName = fileName,
                        apkBrowserDownloadUrl = spec.apkUrl,
                        apkApiAssetUrl = "",
                        apkSizeBytes = 0L,
                        isNewer = true
                    )
                }

                is GithubTargetSpec.JsonManifestUrl -> {
                    val jsonText = fetchTextWithRedirects(spec.manifestUrl, githubToken, acceptJson = true)
                    GithubReleaseParser.parseReleaseJson(jsonText, currentVersion)
                }

                is GithubTargetSpec.RepoReleaseApi -> {
                    val rawManifestUrl =
                        "https://raw.githubusercontent.com/${spec.repoSlug}/main/releases/version.json?t=${System.currentTimeMillis() / 60_000L}"
                    val fromManifest = if (githubToken.isEmpty()) {
                        try {
                            val rawText = fetchTextWithRedirects(rawManifestUrl, "", acceptJson = false)
                            GithubReleaseParser.parseReleaseJson(rawText, currentVersion)
                        } catch (_: Exception) {
                            null
                        }
                    } else {
                        null
                    }
                    val fromApi = try {
                        val apiText = fetchTextWithRedirects(spec.apiUrl, githubToken, acceptJson = true)
                        GithubReleaseParser.parseReleaseJson(apiText, currentVersion)
                    } catch (apiErr: Exception) {
                        if (fromManifest != null) null else throw apiErr
                    }
                    when {
                        fromManifest != null && fromApi != null -> {
                            if (GithubReleaseParser.isNewerVersion(fromApi.versionTag, fromManifest.versionTag)) {
                                fromApi
                            } else {
                                fromManifest
                            }
                        }
                        fromManifest != null -> fromManifest
                        else -> fromApi!!
                    }
                }
            }

            if (parsed.apkBrowserDownloadUrl.isEmpty() && parsed.apkApiAssetUrl.isEmpty()) {
                val noApkMsg = "Bản Release '${parsed.versionTag}' trên GitHub chưa đính kèm file .apk trong mục Assets."
                AppStateHub.updateGithubState {
                    it.copy(
                        status = UpdateStatus.ERROR,
                        currentVersion = currentVersion,
                        latestVersion = parsed.versionTag,
                        releaseTitle = parsed.title,
                        releaseNotes = parsed.notes,
                        updateAvailable = false,
                        lastCheckedTime = nowTimeText(),
                        message = noApkMsg
                    )
                }
                AppStateHub.log("WARN", noApkMsg)
                return null
            }

            lastParsedRelease = parsed
            val cfgNow = configSnapshot ?: configStore.load()
            val cleanDismissed = cfgNow.dismissedUpdateVersion.trim().trimStart('v', 'V')
            val cleanParsedTag = parsed.versionTag.trim().trimStart('v', 'V')
            val isDismissed = backgroundAutoCheck &&
                cleanDismissed.isNotEmpty() &&
                cleanDismissed.equals(cleanParsedTag, ignoreCase = true)

            val effectiveAvail = parsed.isNewer && !isDismissed
            val status = when {
                effectiveAvail -> UpdateStatus.UPDATE_AVAILABLE
                else -> UpdateStatus.UP_TO_DATE
            }
            val msg = when {
                isDismissed -> "Đã bỏ qua bản ${parsed.versionTag} theo lựa chọn quản trị (không bắt buộc cập nhật)."
                parsed.isNewer -> "Có bản cập nhật tùy chọn ${parsed.versionTag} trên GitHub (hiện tại: v$currentVersion — không bắt buộc)."
                else -> "Ứng dụng đang ở phiên bản mới nhất (v$currentVersion / GitHub: ${parsed.versionTag})."
            }

            AppStateHub.updateGithubState {
                it.copy(
                    status = status,
                    currentVersion = currentVersion,
                    latestVersion = parsed.versionTag,
                    releaseTitle = parsed.title,
                    releaseNotes = parsed.notes,
                    publishedAt = parsed.publishedAt,
                    apkFileName = parsed.apkFileName,
                    apkDownloadUrl = parsed.apkBrowserDownloadUrl.ifEmpty { parsed.apkApiAssetUrl },
                    apkSizeBytes = parsed.apkSizeBytes,
                    updateAvailable = effectiveAvail,
                    lastCheckedTime = nowTimeText(),
                    message = msg
                )
            }
            AppStateHub.log(if (parsed.isNewer) "SUCCESS" else "INFO", msg)
            parsed
        } catch (e: Exception) {
            val errMsg = "Không thể kiểm tra cập nhật GitHub: ${e.message ?: e.javaClass.simpleName}"
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.ERROR,
                    currentVersion = currentVersion,
                    lastCheckedTime = nowTimeText(),
                    message = errMsg
                )
            }
            AppStateHub.log("ERROR", errMsg)
            null
        }
    }

    private fun performDownloadAndInstallInternal(
        config: AppConfig,
        forceInstall: Boolean,
        directApkUrl: String,
        backgroundAutoInstall: Boolean = false
    ) {
        try {
            val release: ParsedGithubRelease = when {
                directApkUrl.isNotEmpty() -> {
                    val fName = directApkUrl.substringBefore('?').substringAfterLast('/').ifEmpty { "update.apk" }
                    ParsedGithubRelease(
                        versionTag = "direct",
                        title = fName,
                        notes = "",
                        publishedAt = "",
                        apkFileName = fName,
                        apkBrowserDownloadUrl = directApkUrl,
                        apkApiAssetUrl = "",
                        apkSizeBytes = 0L,
                        isNewer = true
                    )
                }
                lastParsedRelease != null -> lastParsedRelease!!
                else -> {
                    val spec = GithubReleaseParser.resolveTargetSpec(config.githubRepo)
                        ?: throw IllegalArgumentException("Chưa nhập GitHub Repository hợp lệ.")
                    performCheckInternal(spec, config.githubToken)
                        ?: return
                }
            }

            if (!release.isNewer && !forceInstall) {
                AppStateHub.updateGithubState {
                    it.copy(
                        status = UpdateStatus.UP_TO_DATE,
                        message = "TV Box đã ở phiên bản mới nhất (${release.versionTag}). Bấm 'Cài đặt lại' nếu muốn cài đè."
                    )
                }
                return
            }

            val useApiAsset = config.githubToken.isNotEmpty() && release.apkApiAssetUrl.isNotEmpty()
            val targetUrl = if (useApiAsset) release.apkApiAssetUrl else release.apkBrowserDownloadUrl
            if (targetUrl.isEmpty()) {
                throw IllegalStateException("Không tìm thấy đường dẫn tải file APK trên GitHub Release.")
            }

            val baseCache = appContext.externalCacheDir ?: appContext.cacheDir
            val updatesDir = File(baseCache, "updates").apply { mkdirs() }
            val tempFile = File(updatesDir, "downloading-update.apk.part")
            val finalApkFile = File(updatesDir, "cardreader-github-update.apk")

            AppStateHub.log("INFO", "Bắt đầu tải gói cập nhật '${release.apkFileName}' (${release.versionTag}) từ GitHub...")
            downloadBinaryWithRedirects(
                initialUrl = targetUrl,
                githubToken = config.githubToken,
                useOctetStreamAccept = useApiAsset,
                expectedSize = release.apkSizeBytes,
                destination = tempFile
            )

            // Xác minh file tải về là gói ZIP/APK hợp lệ
            val magic = ByteArray(4)
            val readLen = FileInputStream(tempFile).use { it.read(magic) }
            if (!GithubReleaseParser.hasZipApkMagicBytes(magic, readLen) || tempFile.length() < 50_000L) {
                tempFile.delete()
                throw IllegalStateException("Tệp tải về không phải là gói cài đặt APK hợp lệ (có thể link yêu cầu xác thực).")
            }

            // Kiểm tra thông tin gói APK bằng PackageManager
            val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.getPackageArchiveInfo(
                    tempFile.absolutePath,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.getPackageArchiveInfo(tempFile.absolutePath, 0)
            }
            if (archiveInfo == null) {
                tempFile.delete()
                throw IllegalStateException("Gói APK tải về bị lỗi cấu trúc hoặc chưa hoàn chỉnh.")
            }
            if (!archiveInfo.packageName.isNullOrBlank() && archiveInfo.packageName != appContext.packageName) {
                tempFile.delete()
                throw IllegalStateException("Từ chối cài đặt: gói APK (${archiveInfo.packageName}) không khớp ứng dụng hiện tại.")
            }
            if (release.sha256.length == 64) {
                val digest = MessageDigest.getInstance("SHA-256")
                FileInputStream(tempFile).use { fis ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = fis.read(buf)
                        if (n <= 0) break
                        digest.update(buf, 0, n)
                    }
                }
                val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actualSha.equals(release.sha256, ignoreCase = true)) {
                    tempFile.delete()
                    throw IllegalStateException("Mã kiểm tra toàn vẹn SHA-256 không khớp — đã hủy cài đặt để bảo vệ TV Box.")
                }
            }

            if (finalApkFile.exists()) {
                finalApkFile.delete()
            }
            if (!tempFile.renameTo(finalApkFile)) {
                tempFile.copyTo(finalApkFile, overwrite = true)
                tempFile.delete()
            }

            pendingInstallFile = finalApkFile
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.READY_TO_INSTALL,
                    downloadProgress = 100,
                    downloadedBytes = finalApkFile.length(),
                    apkSizeBytes = finalApkFile.length(),
                    message = "Đã tải xong ${release.apkFileName} (${finalApkFile.length() / 1024} KB). Đang kiểm tra chế độ cài đặt an toàn..."
                )
            }
            AppStateHub.log("SUCCESS", "Đã tải & xác minh hoàn tất APK ${release.versionTag} (${finalApkFile.length() / 1024} KB).")

            if (backgroundAutoInstall) {
                val canProceedUnattended = isSilentInstallCapable() || canInstallUnknownSources()
                if (!canProceedUnattended) {
                    val safeStandbyMsg =
                        "Đã tự tải sẵn & xác minh ${release.versionTag} (${finalApkFile.length() / 1024} KB) — Giữ nguyên màn hình Đón Trả không gián đoạn máy quét USB. Bấm 'Tải & Cập nhật ngay' khi có người trực TV."
                    AppStateHub.updateGithubState {
                        it.copy(status = UpdateStatus.READY_TO_INSTALL, message = safeStandbyMsg)
                    }
                    AppStateHub.log("INFO", safeStandbyMsg)
                    return
                }
                val lastCardElapsed = AppStateHub.lastCardActivityElapsedMs
                val isGateBusyScanning = lastCardElapsed > 0L &&
                    (SystemClock.elapsedRealtime() - lastCardElapsed) in 0 until KioskReliabilityPolicy.SILENT_OTA_SCAN_QUIET_WINDOW_MS
                if (isGateBusyScanning) {
                    val deferMsg =
                        "Đã tải sẵn ${release.versionTag} — cổng trường đang có học sinh quẹt thẻ liên tục, tự động lùi cài đè âm thầm sau 30 giây khi cổng vắng..."
                    AppStateHub.updateGithubState {
                        it.copy(status = UpdateStatus.READY_TO_INSTALL, message = deferMsg)
                    }
                    AppStateHub.log("INFO", deferMsg)
                    scheduleDeferredSilentInstall(finalApkFile, release.versionTag)
                    return
                }
            }

            // Tầng 1: Tự cài đè âm thầm 100% nếu TV Box có quyền Root `su` (phổ biến trên Android TV Box trường học)
            if (trySilentInstallViaRootSu(finalApkFile, release.versionTag)) {
                return
            }

            mainHandler.post {
                initiateApkInstallOnUiThread(finalApkFile)
            }
        } catch (e: Exception) {
            val errMsg = "Lỗi tải/cập nhật từ GitHub: ${e.message ?: e.javaClass.simpleName}"
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.ERROR,
                    message = errMsg
                )
            }
            AppStateHub.log("ERROR", errMsg)
        }
    }

    private fun scheduleDeferredSilentInstall(apkFile: File, versionTag: String) {
        mainHandler.postDelayed({
            if (!apkFile.isFile || !isSilentInstallCapable()) return@postDelayed
            val lastCardElapsed = AppStateHub.lastCardActivityElapsedMs
            val stillBusy = lastCardElapsed > 0L &&
                (SystemClock.elapsedRealtime() - lastCardElapsed) in 0 until KioskReliabilityPolicy.SILENT_OTA_SCAN_QUIET_WINDOW_MS
            if (stillBusy) {
                scheduleDeferredSilentInstall(apkFile, versionTag)
                return@postDelayed
            }
            executor.execute {
                if (trySilentInstallViaRootSu(apkFile, versionTag)) return@execute
                if (isSilentInstallCapable()) {
                    mainHandler.post { initiateApkInstallOnUiThread(apkFile) }
                }
            }
        }, 30_000L)
    }

    private fun isDeviceOwnerApp(): Boolean {
        return try {
            val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            dpm?.isDeviceOwnerApp(appContext.packageName) == true
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Thực hiện khởi động lại phần cứng TV Box từ xa nếu thiết bị là Device Owner (API 24+) hoặc có sẵn Root `su`.
     */
    fun tryHardwareReboot(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isDeviceOwnerApp()) {
            try {
                val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                val adminComp = android.content.ComponentName(
                    appContext,
                    com.example.cardreader.CardReaderDeviceAdminReceiver::class.java
                )
                dpm?.reboot(adminComp)
                return true
            } catch (_: Throwable) {
            }
        }
        if (hasRootSuBinary()) {
            if (runRootShellCommand("svc power reboot || reboot", timeoutSec = 4L)) {
                return true
            }
        }
        return false
    }

    /**
     * Thực thi lệnh Root tương thích toàn diện cả 3 chuẩn Android TV Box:
     * 1. AOSP TV Box (`su 0 sh -c "<cmd>"` — dùng trên Rockchip RK3566/RK3328, Allwinner H616/H313, Amlogic S905...)
     * 2. Magisk / SuperSU (`su -c "<cmd>"`)
     * 3. Pipe qua `stdin` của `su` (khi ROM giới hạn cờ dòng lệnh).
     */
    private fun runRootShellCommand(
        script: String,
        timeoutSec: Long = 10L,
        requireOutputToken: String? = null
    ): Boolean {
        for (suBin in rootSuCandidates) {
            if (suBin.startsWith("/") && !File(suBin).exists()) continue
            val invocations = listOf<Pair<Array<String>, String?>>(
                arrayOf(suBin, "0", "sh", "-c", script) to null,
                arrayOf(suBin, "-c", script) to null,
                arrayOf(suBin) to "$script\nexit\n"
            )
            for ((cmdArr, stdinPayload) in invocations) {
                var proc: Process? = null
                try {
                    proc = Runtime.getRuntime().exec(cmdArr)
                    if (stdinPayload != null) {
                        proc.outputStream.use { out ->
                            out.write(stdinPayload.toByteArray(Charsets.UTF_8))
                            out.flush()
                        }
                    } else {
                        try { proc.outputStream.close() } catch (_: Throwable) {}
                    }
                    val finished = proc.waitFor(timeoutSec, java.util.concurrent.TimeUnit.SECONDS)
                    if (!finished) {
                        proc.destroyForcibly()
                        continue
                    }
                    if (proc.exitValue() == 0) {
                        if (requireOutputToken == null) return true
                        val stdout = try {
                            proc.inputStream.bufferedReader(Charsets.UTF_8).readText()
                        } catch (_: Throwable) {
                            ""
                        }
                        if (stdout.contains(requireOutputToken)) return true
                    }
                } catch (_: Throwable) {
                    try { proc?.destroyForcibly() } catch (_: Throwable) {}
                }
            }
        }
        return false
    }

    /**
     * Tự động cấp trọn bộ quyền vận hành 24/7 không chạm (Zero-Touch Setup) ngay khi mở máy
     * trên các dòng TV Box có sẵn Root `su` (kể cả AOSP `su 0`) hoặc Device Owner — kỹ thuật viên không cần cầm Remote!
     */
    fun autoProvisionZeroTouchPermissions() {
        executor.execute {
            val pkg = appContext.packageName
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && isDeviceOwnerApp()) {
                try {
                    val dpm = appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                    val adminComp = android.content.ComponentName(
                        appContext,
                        com.example.cardreader.CardReaderDeviceAdminReceiver::class.java
                    )
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        dpm?.setPermissionGrantState(
                            adminComp,
                            pkg,
                            android.Manifest.permission.POST_NOTIFICATIONS,
                            DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                        )
                    }
                } catch (_: Throwable) {
                }
            }
            if (!hasRootSuBinary()) return@execute
            try {
                val ownA11y = "$pkg/com.example.cardreader.CardReaderAccessibilityService"
                val siblingPaluzzPkg = "com.edusing.chamcongtvbox"
                val siblingPaluzzInstalled = try {
                    appContext.packageManager.getPackageInfo(siblingPaluzzPkg, 0) != null
                } catch (_: Throwable) {
                    false
                }
                val siblingA11y = "$siblingPaluzzPkg/com.edusing.chamcongtvbox.service.remote.TvRemoteAccessibilityService"
                val curServices = try {
                    Settings.Secure.getString(appContext.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
                } catch (_: Throwable) {
                    ""
                }
                val parts = curServices.split(':').map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
                if (parts.none { it.equals(ownA11y, ignoreCase = true) }) {
                    parts.add(ownA11y)
                }
                if (siblingPaluzzInstalled && parts.none { it.equals(siblingA11y, ignoreCase = true) }) {
                    parts.add(siblingA11y)
                }
                val nextServices = parts.joinToString(":")

                val cmds = buildString {
                    append("dpm set-device-owner $pkg/.CardReaderDeviceAdminReceiver >/dev/null 2>&1; ")
                    append("dumpsys deviceidle whitelist +$pkg >/dev/null 2>&1; ")
                    append("appops set $pkg SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1; ")
                    append("appops set $pkg REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1; ")
                    append("appops set $pkg RUN_IN_BACKGROUND allow >/dev/null 2>&1; ")
                    if (siblingPaluzzInstalled) {
                        append("dumpsys deviceidle whitelist +$siblingPaluzzPkg >/dev/null 2>&1; ")
                        append("appops set $siblingPaluzzPkg SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1; ")
                        append("appops set $siblingPaluzzPkg REQUEST_INSTALL_PACKAGES allow >/dev/null 2>&1; ")
                        append("appops set $siblingPaluzzPkg RUN_IN_BACKGROUND allow >/dev/null 2>&1; ")
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        append("pm grant $pkg android.permission.POST_NOTIFICATIONS >/dev/null 2>&1; ")
                    }
                    append("settings put secure enabled_accessibility_services '$nextServices' >/dev/null 2>&1; ")
                    append("settings put secure accessibility_enabled 1 >/dev/null 2>&1; ")
                    append("settings put secure screensaver_enabled 0 >/dev/null 2>&1; ")
                    append("settings put global hdmi_control_auto_device_off_enabled 0 >/dev/null 2>&1; ")
                    append("settings put global wifi_sleep_policy 2 >/dev/null 2>&1; ")
                    append("settings put global stay_on_while_plugged_in 7 >/dev/null 2>&1; ")
                    append("settings put global auto_time 1 >/dev/null 2>&1; ")
                    append("settings put global auto_time_zone 1 >/dev/null 2>&1; ")
                    append("settings put global window_animation_scale 0 >/dev/null 2>&1; ")
                    append("settings put global transition_animation_scale 0 >/dev/null 2>&1; ")
                    append("settings put global animator_duration_scale 0 >/dev/null 2>&1")
                }
                runRootShellCommand(cmds, timeoutSec = 8L)
            } catch (_: Throwable) {
            }
        }
    }

    private fun hasRootSuBinary(): Boolean {
        cachedRootSuAvailable?.let { return it }
        val hasCandidateFile = rootSuCandidates.any { path ->
            path == "su" || try { File(path).exists() } catch (_: Throwable) { false }
        }
        if (!hasCandidateFile) {
            cachedRootSuAvailable = false
            return false
        }
        val ok = runRootShellCommand("id", timeoutSec = 3L, requireOutputToken = "uid=0")
        cachedRootSuAvailable = ok
        return ok
    }

    private fun trySilentInstallViaRootSu(apkFile: File, versionTag: String): Boolean {
        if (!hasRootSuBinary()) return false
        return try {
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.INSTALLING,
                    message = "Đang tự động cài đè âm thầm bản $versionTag trên TV Box (0 cần bấm Cập nhật)..."
                )
            }
            val pkg = appContext.packageName
            val safePath = apkFile.absolutePath.replace("'", "'\\''")
            val cmd = buildString {
                append("cp '$safePath' /data/local/tmp/cardreader_ota.apk && ")
                append("chmod 644 /data/local/tmp/cardreader_ota.apk && ")
                append("(nohup sh -c \"sleep 4; monkey -p $pkg -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || am start -n $pkg/.MainActivity >/dev/null 2>&1\" >/dev/null 2>&1 &) && ")
                append("(pm install -r -g -d /data/local/tmp/cardreader_ota.apk || pm install -r -g /data/local/tmp/cardreader_ota.apk || cmd package install -r -g /data/local/tmp/cardreader_ota.apk) && ")
                append("rm -f /data/local/tmp/cardreader_ota.apk")
            }
            val ok = runRootShellCommand(cmd, timeoutSec = 90L)
            if (ok) {
                AppStateHub.log("SUCCESS", "Đã tự động cài đặt âm thầm bản $versionTag thành công (0 hộp thoại) — ứng dụng tự khởi động lại!")
                true
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun initiateApkInstallOnUiThread(apkFile: File) {
        // Nếu ứng dụng là Device Owner, PackageInstaller cài đè 100% âm thầm mà không cần bật quyền nguồn không xác định
        if (!isDeviceOwnerApp() && !canInstallUnknownSources()) {
            pendingInstallFile = apkFile
            val msg = "Cần cấp quyền 'Cài đặt ứng dụng không rõ nguồn gốc' trên màn hình TV Box để hoàn tất cập nhật."
            AppStateHub.updateGithubState {
                it.copy(status = UpdateStatus.NEEDS_PERMISSION, message = msg)
            }
            AppStateHub.log("WARN", msg)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    AppStateHub.pauseKioskWatchdogForSystemFlow()
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${appContext.packageName}")
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    appContext.startActivity(permIntent)
                } else {
                    launchFallbackViewInstaller(apkFile)
                }
            } catch (_: Exception) {
                launchFallbackViewInstaller(apkFile)
            }
            return
        }

        AppStateHub.pauseKioskWatchdogForSystemFlow()
        launchPackageInstaller(apkFile)
    }

    private fun launchPackageInstaller(apkFile: File) {
        try {
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.INSTALLING,
                    message = "Đang kích hoạt cài đặt bản cập nhật trên TV Box (hãy xác nhận 'Cập nhật' nếu hộp thoại xuất hiện)..."
                )
            }

            CardReaderAccessibilityService.armSelfOtaAutoConfirm(appContext, durationMs = 90_000L)
            val packageInstaller = appContext.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(appContext.packageName)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
            }
            val sessionId = packageInstaller.createSession(params)
            packageInstaller.openSession(sessionId).use { session ->
                FileInputStream(apkFile).use { input ->
                    session.openWrite("cardreader_update.apk", 0, apkFile.length()).use { output ->
                        input.copyTo(output, bufferSize = 64 * 1024)
                        session.fsync(output)
                    }
                }

                val callbackIntent = Intent(appContext, UpdateInstallReceiver::class.java).apply {
                    setPackage(appContext.packageName)
                }
                val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                val pendingIntent = PendingIntent.getBroadcast(appContext, sessionId, callbackIntent, flags)
                session.commit(pendingIntent.intentSender)
            }
            AppStateHub.log("INFO", "Đã chuyển gói APK sang trình cài đặt hệ thống (Session #$sessionId).")
        } catch (e: Exception) {
            AppStateHub.log("WARN", "Session installer không khả dụng (${e.javaClass.simpleName}), dùng trình cài đặt trực tiếp.")
            launchFallbackViewInstaller(apkFile)
        }
    }

    private fun launchFallbackViewInstaller(apkFile: File) {
        try {
            CardReaderAccessibilityService.armSelfOtaAutoConfirm(appContext, durationMs = 90_000L)
            val contentUri = FileProvider.getUriForFile(
                appContext,
                "${appContext.packageName}.fileprovider",
                apkFile
            )
            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            appContext.startActivity(viewIntent)
            AppStateHub.updateGithubState {
                it.copy(
                    status = UpdateStatus.INSTALLING,
                    message = "Đã mở hộp thoại cài đặt trên TV Box. Hãy chọn 'Cài đặt / Cập nhật'."
                )
            }
        } catch (e: Exception) {
            val errMsg = "Không thể mở trình cài đặt APK trên thiết bị: ${e.message ?: e.javaClass.simpleName}"
            AppStateHub.updateGithubState {
                it.copy(status = UpdateStatus.ERROR, message = errMsg)
            }
            AppStateHub.log("ERROR", errMsg)
        }
    }

    private fun fetchTextWithRedirects(urlStr: String, githubToken: String, acceptJson: Boolean): String {
        var currentUrl = urlStr
        for (hop in 0 until 5) {
            val url = URL(currentUrl)
            val conn = (url.openConnection() as HttpURLConnection).apply {
                TlsCompatHelper.configureHttpsConnection(this)
                instanceFollowRedirects = false
                connectTimeout = 12_000
                readTimeout = 15_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "CardReader-AndroidTV/${LanConstants.APP_VERSION_NAME}")
                if (acceptJson && isGithubDomain(url.host)) {
                    setRequestProperty("Accept", "application/vnd.github+json")
                }
                if (githubToken.isNotEmpty() && isGithubDomain(url.host)) {
                    setRequestProperty("Authorization", "Bearer $githubToken")
                }
            }

            try {
                val code = conn.responseCode
                if (code in 301..308) {
                    val loc = conn.getHeaderField("Location")
                        ?: throw IllegalStateException("Thiếu header chuyển hướng Location (HTTP $code).")
                    currentUrl = URL(url, loc).toString()
                    continue
                }
                if (code !in 200..299) {
                    val errDetail = try {
                        conn.errorStream?.bufferedReader()?.readText()?.take(200).orEmpty()
                    } catch (_: Exception) {
                        ""
                    }
                    throw IllegalStateException("GitHub trả mã lỗi HTTP $code ${errDetail.trim()}".trim())
                }
                return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } finally {
                conn.disconnect()
            }
        }
        throw IllegalStateException("Quá nhiều lần chuyển hướng HTTP khi gọi GitHub.")
    }

    private fun downloadBinaryWithRedirects(
        initialUrl: String,
        githubToken: String,
        useOctetStreamAccept: Boolean,
        expectedSize: Long,
        destination: File
    ) {
        var currentUrl = initialUrl
        for (hop in 0 until 6) {
            val url = URL(currentUrl)
            val onGithubHost = isGithubDomain(url.host)
            val conn = (url.openConnection() as HttpURLConnection).apply {
                TlsCompatHelper.configureHttpsConnection(this)
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "CardReader-AndroidTV/${LanConstants.APP_VERSION_NAME}")
                if (useOctetStreamAccept && onGithubHost && hop == 0) {
                    setRequestProperty("Accept", "application/octet-stream")
                }
                // Chỉ gắn Authorization trên miền github.com / api.github.com; không gắn sang S3 redirect
                if (githubToken.isNotEmpty() && onGithubHost) {
                    setRequestProperty("Authorization", "Bearer $githubToken")
                }
            }

            try {
                val code = conn.responseCode
                if (code in 301..308) {
                    val loc = conn.getHeaderField("Location")
                        ?: throw IllegalStateException("Thiếu Location khi tải APK (HTTP $code).")
                    currentUrl = URL(url, loc).toString()
                    continue
                }
                if (code !in 200..299) {
                    throw IllegalStateException("Tải APK thất bại với mã HTTP $code.")
                }

                val rawLen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    conn.contentLengthLong
                } else {
                    conn.contentLength.toLong()
                }
                val totalBytes = rawLen.takeIf { it > 0L } ?: expectedSize
                var downloaded = 0L
                var lastReportMs = 0L

                BufferedInputStream(conn.inputStream, 32 * 1024).use { input ->
                    FileOutputStream(destination).use { output ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read

                            val now = System.currentTimeMillis()
                            if (now - lastReportMs >= 150L) {
                                lastReportMs = now
                                val pct = if (totalBytes > 0L) {
                                    ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                } else {
                                    50
                                }
                                AppStateHub.updateGithubState {
                                    it.copy(
                                        status = UpdateStatus.DOWNLOADING,
                                        downloadedBytes = downloaded,
                                        apkSizeBytes = totalBytes.coerceAtLeast(downloaded),
                                        downloadProgress = pct,
                                        message = "Đang tải gói APK: $pct% (${downloaded / 1024} KB)..."
                                    )
                                }
                            }
                        }
                        output.flush()
                    }
                }
                return
            } finally {
                conn.disconnect()
            }
        }
        throw IllegalStateException("Quá nhiều lần chuyển hướng khi tải file APK từ GitHub.")
    }

    private fun isGithubDomain(host: String?): Boolean {
        val h = host?.lowercase(Locale.ROOT).orEmpty()
        return h == "github.com" || h == "api.github.com" || h.endsWith(".github.com")
    }
}
