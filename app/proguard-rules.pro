# Quy tắc R8 / ProGuard rối mã & bảo vệ mã nguồn APK phát hành CardReader (chạy mượt trên TV Box Android 7–15)
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.**
-dontwarn sun.misc.**

# Giữ nguyên toàn bộ thành phần khai báo trong AndroidManifest.xml
-keep class com.example.cardreader.CardReaderApp { *; }
-keep class com.example.cardreader.MainActivity { *; }
-keep class com.example.cardreader.WebViewActivity { *; }
-keep class com.example.cardreader.LanControlService { *; }
-keep class com.example.cardreader.CardReaderAccessibilityService { *; }
-keep class com.example.cardreader.BootReceiver { *; }
-keep class com.example.cardreader.UpdateInstallReceiver { *; }
-keep class com.example.cardreader.CardReaderDeviceAdminReceiver { *; }

# Giữ nguyên 100% cầu nối JavascriptInterface giữa WebView và Native (CardReaderBridge)
-keepattributes JavascriptInterface,*Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.example.cardreader.WebViewActivity$* {
    @android.webkit.JavascriptInterface <methods>;
}

# Giữ nguyên thư viện JSON, ZXing QR & Glide
-keep class org.json.** { *; }
-keep class com.google.zxing.** { *; }
-keep public class * implements com.bumptech.glide.module.GlideModule
-keep class * extends com.bumptech.glide.module.AppGlideModule {
    <init>(...);
}
-keep public enum com.bumptech.glide.load.ImageHeaderParser$** {
    **[] $VALUES;
    public *;
}
