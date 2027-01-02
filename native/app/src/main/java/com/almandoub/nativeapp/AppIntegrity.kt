package com.almandoub.nativeapp

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest

/**
 * **فحص توقيع الـAPK مرة واحدة عند بدء التشغيل** — بيغذّي [PaidGate] وبانر في الرئيسية.
 *
 * البصمة المتوقعة بتيجي من `BuildConfig.CERT_SHA256` (بتتحدد وقت البناء). لو فاضية، الفحص
 * بيقول [Integrity.Result.NotConfigured] ومش بيقفل حاجة — بناء محلي ما بيكسرش البرنامج.
 */
object AppIntegrity {

    @Volatile
    private var cached: Integrity.Result? = null

    fun state(ctx: Context): Integrity.Result {
        cached?.let { return it }
        val actual = signatures(ctx)
        val expected = try {
            // **بيلد اختبار**: البصمة الرسمية + بصمة توقيع البيلدات التجريبية (من متغيّر البناء).
            // في بيلد الإصدار `TEST_BUILD` = false فالحقل التاني بيتجاهل والتوقيع يفضل صارم.
            val official = BuildConfig.CERT_SHA256
            val test = if (BuildConfig.TEST_BUILD) BuildConfig.TEST_CERT_SHA256 else ""
            listOf(official, test).filter { it.isNotBlank() }.joinToString(",")
        } catch (e: Throwable) {
            ""
        }
        val result = Integrity.check(actual, expected)
        cached = result
        return result
    }

    /** البصمات اللي التطبيق متثبت بيها فعلًا (SHA-256 hex). */
    private fun signatures(ctx: Context): List<String> = try {
        val pm = ctx.packageManager
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES)
        }
        val certs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners?.toList() ?: emptyList()
        } else {
            @Suppress("DEPRECATION")
            info.signatures?.toList() ?: emptyList()
        }
        certs.mapNotNull { cert ->
            try {
                MessageDigest.getInstance("SHA-256").digest(cert.toByteArray())
                    .joinToString("") { "%02x".format(it) }
            } catch (e: Throwable) {
                null
            }
        }
    } catch (e: Throwable) {
        emptyList()
    }

    /** رسالة للمستخدم لو النسخة مش أصلية. */
    fun message(result: Integrity.Result): String? = when (result) {
        is Integrity.Result.Mismatch ->
            "النسخة دي مش موقّعة بمفتاح المندوب الرسمي — الميزات المدفوعة مقفولة. نزّل النسخة من الرابط الرسمي."
        else -> null
    }
}
