import java.io.File
import java.security.KeyStore
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * **بصمة شهادة التوقيع المتوقعة** — بتتحسب من نفس المفتاح اللي البناء بيتوقّع بيه، فمافيش
 * احتمال إن الرقم المكتوب يختلف عن الـAPK اللي بيتوزّع:
 * ١) `-Palmandoub.certSha256=...` لو اتحددت (للتجارب).
 * ٢) وإلا: من الـkeystore نفسه عبر متغيرات البناء `ALMANDOUB_KEYSTORE` ·
 *    `ALMANDOUB_KEYSTORE_PASSWORD` · `ALMANDOUB_KEY_ALIAS` (ده اللي الـCI بيعمله).
 * ٣) وإلا فاضية ⇒ فحص التوقيع ما بيتنفذش (بناء محلي) — ما بنقفلش ميزات على حد بالغلط.
 */
fun certSha256(): String {
    (project.findProperty("almandoub.certSha256") as String?)?.trim()?.let { if (it.isNotEmpty()) return it }
    // **بناء من غير مفتاح = APK ببصمة فاضية = فحص «النسخة أصلية» مقفول**: بنطبع تحذير صريح
    // (مش بنفشل البناء، عشان البناء المحلي والـCI الحالي ما يتكسروش)، وأي بناء للنشر لازم يمرر
    // ALMANDOUB_KEYSTORE + ALMANDOUB_KEYSTORE_PASSWORD + ALMANDOUB_KEY_ALIAS.
    if (!System.getenv("CI").isNullOrBlank() && System.getenv("ALMANDOUB_KEYSTORE").isNullOrBlank()) {
        project.logger.warn(
            "⚠ بناء من غير ALMANDOUB_KEYSTORE: CERT_SHA256 هتطلع فاضية وفحص «النسخة أصلية» مش هيشتغل",
        )
    }
    val path = System.getenv("ALMANDOUB_KEYSTORE") ?: return ""
    val password = System.getenv("ALMANDOUB_KEYSTORE_PASSWORD") ?: return ""
    val alias = System.getenv("ALMANDOUB_KEY_ALIAS") ?: return ""
    return try {
        val ks = KeyStore.getInstance(File(path), password.toCharArray())
        val cert = ks.getCertificate(alias) ?: return ""
        MessageDigest.getInstance("SHA-256")
            .digest(cert.encoded)
            .joinToString("") { "%02x".format(it) }
    } catch (e: Throwable) {
        ""
    }
}

android {
    namespace = "com.almandoub.nativeapp"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.almandoub.nativeapp"
        minSdk = 23
        targetSdk = 34
        versionCode = 20018
        versionName = "2.1.8"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    /**
     * **توقيع النسخة الرسمية** (١ يناير ٢٠٢٧): البناء بيسجّل بمفتاح جاي من متغيرات بيئة الـCI —
     * **مفيش أي مفتاح ولا كلمة سر في الريبو**. لو المتغيرات مش موجودة (بناء محلي) بيرجع لتوقيع
     * الـdebug، والبصمة في `BuildConfig.CERT_SHA256` بتفضل فاضية فحص «النسخة أصلية» مش بيقفل حاجة.
     */
    signingConfigs {
        create("release") {
            val store = System.getenv("ALMANDOUB_KEYSTORE")
            val storePassword = System.getenv("ALMANDOUB_KEYSTORE_PASSWORD")
            val aliasName = System.getenv("ALMANDOUB_KEY_ALIAS")
            val keyPassword = System.getenv("ALMANDOUB_KEY_PASSWORD") ?: storePassword
            if (!store.isNullOrBlank() && !storePassword.isNullOrBlank() && !aliasName.isNullOrBlank()) {
                storeFile = File(store)
                this.storePassword = storePassword
                this.keyAlias = aliasName
                this.keyPassword = keyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // لو المفتاح متاح في البيئة، النسخة الرسمية بتتوقّع بيه — والبصمة بتتحسب منه تحت.
            val hasKey = !System.getenv("ALMANDOUB_KEYSTORE").isNullOrBlank() &&
                !System.getenv("ALMANDOUB_KEYSTORE_PASSWORD").isNullOrBlank() &&
                !System.getenv("ALMANDOUB_KEY_ALIAS").isNullOrBlank()
            if (hasKey) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // **desugaring**: minSdk 23 بيحتاج java.time وjava.util.Base64 على أندرويد ٦-٨.
        isCoreLibraryDesugaringEnabled = true
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        // بصمة شهادة التوقيع المتوقعة بتيجي وقت البناء (`-Palmandoub.certSha256=...`) — مفيش
        // بصمة مكتوبة في الكود، وبناء محلي من غيرها ما بيقفلش أي ميزة.
        buildConfig = true
    }
    defaultConfig {
        buildConfigField("String", "CERT_SHA256", "\"" + certSha256() + "\"")
        // **بيلد اختبار بس**: بيقبل بصمة إضافية (توقيع البيلدات اللي بتوصل لمينا) — والشرط
        // مربوط بمتغيّر بناء، مش بعلامة في الكود. بيلد الإصدار ما بيتمررش له المتغيّر ده،
        // فالتوقيع الرسمي يفضل صارم زي ما هو. (٢ يناير ٢٠٢٧)
        val testBuild = (project.findProperty("almandoub.testBuild") as String?)?.toBoolean() ?: false
        val testCert = (project.findProperty("almandoub.testCertSha256") as String?)?.trim().orEmpty()
        buildConfigField("boolean", "TEST_BUILD", testBuild.toString())
        buildConfigField("String", "TEST_CERT_SHA256", "\"" + testCert + "\"")
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all { it.maxHeapSize = "800m" }
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.0.4")
    implementation("org.jetbrains.kotlin:kotlin-stdlib:1.9.24")
    // **FileProvider** لمشاركة الـPDF كـcontent:// (مشاركة الفاتورة والسند والكشف).
    implementation("androidx.core:core:1.13.1")
    // **البصمة وقفل شاشة الموبايل** (قرار مينا، ٢ يناير ٢٠٢٧): فتح البرنامج بالبصمة، والرقم
    // السري بديل، و«نسيت الرقم» و«تغيير الرقم» بيعدّوا من البصمة أو قفل الجهاز.
    // `biometric` بيدّي `BiometricPrompt` بواجهة واحدة على كل إصدارات أندرويد (بدل
    // `FingerprintManager` القديم اللي ما بيعرفش `DEVICE_CREDENTIAL`).
    implementation("androidx.biometric:biometric:1.1.0")
    implementation(project(":core"))
    // التحديث من جوه البرنامج: وحدة لوحدها (التحقق، التنزيل، الفحص، التثبيت).
    implementation(project(":update"))

    // **الكاميرا والمسح**: كاميرا إكس للعرض والتحليل، وZXing بيفكّ الباركود جوّه التطبيق.
    // مفيش أي حاجة من جوجل بلاي سرفيسز، فالمسح بيشتغل أوفلاين على أي موبايل.
    implementation("androidx.camera:camera-core:1.3.4")
    implementation("androidx.camera:camera-camera2:1.3.4")
    implementation("androidx.camera:camera-lifecycle:1.3.4")
    implementation("androidx.camera:camera-view:1.3.4")
    implementation("androidx.lifecycle:lifecycle-runtime:2.6.2")
    implementation("com.google.zxing:core:3.5.3")

    // **الإعلانات (AdMob)**: البانر بس — الحزمة **الخفيفة** `play-services-ads-lite`، مش
    // `play-services-ads` الكاملة (٤٫٦ ميجا مقابل ٠٫٩٥ ميجا، وفرقها ميزات مش مستخدمة عندنا).
    // 23.2.0 هي آخر إصدار متوافق مع `compileSdk 34` (الإصدارات الأحدث بتطلب 35).
    // الـAPK بيكبر تقريبًا ١٫٧–٢ ميجا (الـSDK + اللي بيجرّه: play-services-basement و
    // work-runtime وuser-messaging-platform) — البناء هو اللي يقول الرقم النهائي.
    implementation("com.google.android.gms:play-services-ads-lite:23.2.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.12.2")
    // **تشفير القاعدة** (١ يناير ٢٠٢٧): SQLCipher في التطبيق نفسه، مش في الاختبارات بس.
    // ملف القاعدة قبل كده كان SQLite عادي — أي حد يوصله يقرا كل العملاء والأرصدة.
    implementation("net.zetetic:android-database-sqlcipher:4.5.4")
    implementation("androidx.sqlite:sqlite:2.4.0")
}
