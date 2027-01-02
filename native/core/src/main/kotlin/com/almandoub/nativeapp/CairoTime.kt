package com.almandoub.nativeapp

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.time.Instant
import java.time.format.DateTimeFormatter

/**
 * **كل تاريخ مكتوب للمستخدم بيوم القاهرة** (٢ يناير ٢٠٢٧ · ob-112).
 *
 * كان في أربع أماكن بتاخد منطقة **الجهاز** بدل منطقة الشغل: اسم ملف النسخة الاحتياطية (مكانين)،
 * وقت الصورة، وسطر سجل الأعطال. مينا في القاهرة، لكن أي حد سافر أو غيّر منطقة التليفون كان
 * بيشوف «نسخة النهاردة» بتاريخ امبارح أو بكرة — وده اللي بيلبّس النسختين على بعض.
 *
 * الفورمات هنا **نفس** اللي كان في الشاشات بالحرف (نفس النمط ونفس اللغة)، اللي اتغيّر هو المنطقة.
 */
object CairoTime {

    private val ZONE: TimeZone get() = TimeZone.getTimeZone(BackupStore.CAIRO)

    /** `yyyy-MM-dd'T'HH-mm-ss` — الجزء اللي في اسم ملف النسخة الاحتياطية. */
    fun fileNameStamp(ms: Long = System.currentTimeMillis()): String =
        format("yyyy-MM-dd'T'HH-mm-ss", Locale.US, ms)

    /** `d MMM yyyy · HH:mm` — وقت الصورة زي ما بيتعرض في الشاشة. */
    fun shown(ms: Long): String = format("d MMM yyyy · HH:mm", Locale("ar", "EG"), ms)

    /** `yyyy-MM-dd HH:mm:ss` — سطر سجل الأعطال. */
    fun logStamp(ms: Long): String = format("yyyy-MM-dd HH:mm:ss", Locale.US, ms)

    /** نفس `logStamp` لكن بـ`Instant`/`DateTimeFormatter` — للسجل اللي بيتبني من نص ISO. */
    fun logStampOf(iso: String): String = try {
        Instant.parse(iso).atZone(BackupStore.CAIRO)
            .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss", Locale.US))
    } catch (e: Throwable) {
        iso
    }

    private fun format(pattern: String, locale: Locale, ms: Long): String =
        SimpleDateFormat(pattern, locale).apply { timeZone = ZONE }.format(Date(ms))
}
