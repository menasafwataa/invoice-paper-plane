# =============================================================================
# **قواعد الحفظ لـR8** (٣٠ ديسمبر ٢٠٢٦).
#
# الـAPK كان ١١٬٣٩٨٬٦٩٠ بايت، وأكبر جزء فيه كود جافا مش مستخدم: classes.dex ٧٬٦٩٠٬٤٢٠ بايت
# وclasses3.dex ٨٬٢٤١٬٤٣٢ بايت خام. R8 بيشيل غير المستخدم ويقصّر الأسماء — بس بيشيل كمان أي حاجة
# بتتنادى **بالاسم** من الجافاسكريبت أو بالـreflection، والتطبيق بيكسر من غير أي رسالة.
#
# فالقاعدة هنا: **نحفظ أوسع من اللازم**. ميجا زيادة أرخص بكتير من شاشة بتفشل على جهاز مينا في
# نص شغل، وخصوصًا الحاجات اللي مفيش اختبار بيغطيها: الطباعة الحرارية، الإعلانات، الدخول، التذكيرات.
# =============================================================================

# ---- Capacitor نفسه -----------------------------------------------------------
# الـBridge بيقرا أسماء الپلجنز من `capacitor.plugins.json` وينشئها بـClass.forName، وبيتنادى على
# الميثودز بالـreflection (اللي عليها @PluginMethod). أي قص للأسماء هنا = پلجن مش بيتحمّل.
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclasseswithmembers class * extends com.getcapacitor.Plugin { <init>(...); }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.Permission <fields>;
}

# ---- جسر الجافاسكريبت --------------------------------------------------------
# أي ميثود عليها @JavascriptInterface بتتنادى بالاسم من الـWebView.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# ---- پلجنز Cordova (الطبقة اللي Capacitor بيشيلها) ---------------------------
-keep class org.apache.cordova.** { *; }

# ---- كود التطبيق: الپلجنز والمستقبلات والنشاط الرئيسي -------------------------
# الطباعة (NativePrintPlugin / ReceiptPrinterPlugin)، الإعلانات، الترخيص، التحديث، البصمة، الجهاز،
# التذكيرات — والمستقبلات اللي أندرويد بينشئها بالاسم من المانيفست.
-keep class com.almandoub.app.** { *; }

# ---- Google Play services -----------------------------------------------------
# الإعلانات مصدر دخل النسخة المجانية، والدخول بيجيب توكن الطباعة (GoogleAuthUtil). الاتنين بيتنادوا
# بالـreflection من جوه الـSDK، فبيتحفظوا كاملين زي ما هم.
-keep class com.google.android.gms.ads.** { *; }
-keep class com.google.android.gms.auth.** { *; }
-keep class com.google.android.gms.common.** { *; }
-keep class com.google.android.gms.common.api.** { *; }
-keep class com.google.ads.** { *; }

# ---- الموارد ------------------------------------------------------------------
# أسماء R وثوابت الموارد اللي بتتقرا بالاسم من الكود.
-keepclassmembers class **.R$* { public static <fields>; }

# ---- الأسماء اللي بتتحوّل لـJSON أو بتتقري بالاسم ------------------------------
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions, SourceFile, LineNumberTable
-keepnames class * implements java.io.Serializable

# ---- كلاسات اختيارية مش موجودة على الجهاز -------------------------------------
# تحذيرات مش أخطاء: مش عايزين البناء يقف على كلاس مش موجود أصلًا في وقت التشغيل.
-ignorewarnings
-dontwarn com.google.android.gms.**
-dontwarn com.google.android.ads.**
-dontwarn org.apache.cordova.**
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
