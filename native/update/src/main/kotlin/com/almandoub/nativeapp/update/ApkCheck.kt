package com.almandoub.nativeapp.update

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File

/** معلومات نسخة APK على القرص (قبل تثبيتها). */
data class ApkInfo(
    val packageName: String?,
    val versionCode: Long,
    val versionName: String?,
    val signers: Set<String>,
)

/**
 * **فحص الملف قبل التثبيت**: الحزمة، الرقم، والمفتاح.
 *
 * ده اللي بيمنع «الحزمة تبدو غير صالحة» بعد ما الملف ينزل: أندرويد بيرفض أي نسخة
 * موقّعة بمفتاح مختلف أو برقم مش أعلى، فبنرفضها هنا برسالة مفهومة بدل ما النظام يرفضها.
 */
object ApkCheck {

    sealed class Result {
        object Ok : Result()
        data class Bad(val reason: String) : Result()
    }

    @Suppress("DEPRECATION")
    private fun flags(): Int =
        if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    /** النسخة المثبّتة على الجهاز. */
    fun installed(context: Context): BuildId {
        val pm = context.packageManager
        @Suppress("DEPRECATION")
        val info: PackageInfo = if (Build.VERSION.SDK_INT >= 33) {
            pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0L))
        } else {
            pm.getPackageInfo(context.packageName, 0)
        }
        val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        return BuildId(code, info.versionName ?: "")
    }

    /** مفاتيح التوقيع المثبّتة على الجهاز (بصمة SHA-256 لكل شهادة). */
    fun installedSigners(context: Context): Set<String> {
        val pm = context.packageManager
        @Suppress("DEPRECATION")
        val info = if (Build.VERSION.SDK_INT >= 33) {
            pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags().toLong()))
        } else {
            pm.getPackageInfo(context.packageName, flags())
        }
        return signersOf(info)
    }

    @Suppress("DEPRECATION")
    private fun signersOf(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
        if (sigs == null) return emptySet()
        return sigs.map { Sha256.hex(it.toByteArray()) }.toSet()
    }

    /** ملف APK على القرص: حزمته ورقمه ومفتاحه. */
    fun archive(context: Context, file: File): ApkInfo? {
        if (!file.exists() || file.length() == 0L) return null
        val info = try {
            context.packageManager.getPackageArchiveInfo(file.absolutePath, flags())
        } catch (e: Exception) {
            null
        } ?: return null
        val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        return ApkInfo(info.packageName, code, info.versionName, signersOf(info))
    }

    /**
     * الفحص الكامل: البصمة (لو معلنة)، الحزمة، الرقم أعلى من المثبَّت، والمفتاح نفسه.
     * بيتنادى من خيط خلفي — بيقرا الملف كله لحساب البصمة.
     */
    fun verify(context: Context, file: File, offer: UpdateOffer?): Result {
        if (!file.exists() || file.length() == 0L) return Result.Bad("الملف اللي نزل فاضي أو مش موجود. جرّب التنزيل تاني.")

        val expected = Sha256.normalize(offer?.sha256)
        if (expected != null) {
            val actual = try {
                Sha256.ofFile(file)
            } catch (e: Exception) {
                return Result.Bad("مش قادر أقرا الملف اللي نزل. جرّب التنزيل تاني.")
            }
            if (!Sha256.matches(expected, actual)) {
                return Result.Bad("الملف اللي نزل مش مطابق للبصمة المعلنة (ناقص أو اتغيّر في الطريق). اتمسح — جرّب التنزيل تاني.")
            }
        }

        val archive = archive(context, file) ?: return Result.Bad("الملف مش نسخة أندرويد صالحة.")
        if (archive.packageName != context.packageName) {
            return Result.Bad("الملف اللي نزل مش نسخة البرنامج ده. اتوقف التثبيت.")
        }
        val installed = installed(context)
        if (archive.versionCode <= installed.versionCode) {
            return Result.Bad("النسخة اللي نزلت (" + archive.versionCode + ") مش أحدث من اللي على الجهاز (" + installed.versionCode + ").")
        }
        val mine = installedSigners(context)
        if (mine.isNotEmpty() && archive.signers.isNotEmpty() && mine.intersect(archive.signers).isEmpty()) {
            return Result.Bad("النسخة الجديدة موقّعة بمفتاح مختلف عن المثبّت، وأندرويد هيرفضها. محتاجة نسخة بنفس مفتاح البرنامج.")
        }
        return Result.Ok
    }
}
