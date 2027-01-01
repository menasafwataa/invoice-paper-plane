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
        minSdk = 26
        targetSdk = 34
        versionCode = 20000
        versionName = "2.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // المفتاح الحقيقي للنسخة الـnative خطوة لوحدها؛ البناء التجريبي بمفتاح debug.
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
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
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all { it.maxHeapSize = "800m" }
    }
}

dependencies {
    implementation("org.jetbrains.kotlin:kotlin-stdlib:1.9.24")
    // **FileProvider** لمشاركة الـPDF كـcontent:// (مشاركة الفاتورة والسند والكشف).
    implementation("androidx.core:core:1.13.1")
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

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.12.2")
    // **قياس التشفير**: نفس المكتبة اللي التطبيق هيستخدمها، عشان الرقم يطلع من الشغل الحقيقي.
    testImplementation("net.zetetic:android-database-sqlcipher:4.5.4")
    testImplementation("androidx.sqlite:sqlite:2.4.0")
}
