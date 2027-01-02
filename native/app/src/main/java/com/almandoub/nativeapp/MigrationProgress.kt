package com.almandoub.nativeapp

/**
 * **حالة ترقية القاعدة** (ob-116 · ب٣-٢٨).
 *
 * الترقية على قاعدة كبيرة بتاخد ٣٤ ثانية على ٣٠٠ ألف مستند (و٦١ ثانية على المليون) — وقبل كده
 * الشاشة كانت ساكتة طول الوقت، فالمستخدم يفتكر البرنامج واقف. الكائن ده بيتكتب من خيط فتح القاعدة
 * وبيتقرا من الشاشة عشان تقول «بحدّث بياناتك…» ومرحلتها.
 */
object MigrationProgress {

    /** المرحلة الحالية، أو `null` لو مفيش ترقية شغالة. */
    @Volatile
    var message: String? = null
        private set

    fun start() {
        message = "بجهّز بياناتك…"
    }

    fun update(stage: String) {
        message = stage
    }

    fun finish() {
        message = null
    }
}
