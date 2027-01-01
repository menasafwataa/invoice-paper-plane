package com.almandoub.nativeapp.update

/**
 * هوية بناء: رقم الكود (اللي أندرويد بيقارن بيه قبل ما يقبل تثبيت نسخة فوق التانية)
 * والاسم اللي بيتعرض على الشاشة.
 */
data class BuildId(val versionCode: Long, val versionName: String)

/**
 * قواعد مقارنة النسخ — كلها دوال خالصة على نصوص، عشان تتختبر من غير أندرويد.
 *
 * أندرويد نفسه بيقارن بـ`versionCode` بس، وده الرقم اللي بيحدد لو النسخة أحدث.
 * اسم النسخة (1.5.4) بيتقارن كخطة تانية لما الوسم ما فيهوش رقم كود.
 */
object VersionRules {

    /** `vc34` · `native-vc34` · `vc481-release` · `1.9.465 (vc465)` → رقم الكود. */
    private val CODE_IN_TEXT = Regex("""(?i)vc[\s._-]*(\d{1,9})""")

    /** رقم الكود من أي نص (وسم إصدار أو اسمه). `null` يعني مفيش رقم مفهوم. */
    fun codeFrom(text: String?): Long? {
        if (text.isNullOrBlank()) return null
        return CODE_IN_TEXT.find(text)?.groupValues?.get(1)?.toLongOrNull()
    }

    /**
     * مقارنة أسماء نسخ زي `1.5.4` و`1.10`: كل جزء بيتقارن كرقم مش كنص،
     * والجزء الناقص بيتحسب صفر (`1.5` = `1.5.0`).
     * بترجّع 1 لو `a` أحدث، -1 لو أقدم، 0 لو متساويين أو مش مفهومين.
     */
    fun compareNames(a: String?, b: String?): Int {
        val pa = parts(a) ?: return 0
        val pb = parts(b) ?: return 0
        val size = maxOf(pa.size, pb.size)
        for (i in 0 until size) {
            val x = pa.getOrElse(i) { 0L }
            val y = pb.getOrElse(i) { 0L }
            if (x != y) return if (x > y) 1 else -1
        }
        return 0
    }

    private fun parts(name: String?): List<Long>? {
        val t = name?.trim().orEmpty()
        if (t.isEmpty()) return null
        // بنشيل أي بادئة حروف: `v1.5.4` → `1.5.4`، و`version 1.5` → `1.5`
        val start = t.indexOfFirst { it.isDigit() }
        if (start < 0) return null
        val digits = t.substring(start)
        val cut = digits.takeWhile { it.isDigit() || it == '.' }
        if (cut.isEmpty()) return null
        val list = cut.trim('.').split('.').map { it.toLongOrNull() ?: return null }
        return list
    }

    /**
     * هل العرض ده أحدث من المثبَّت؟ رقم الكود هو الحكم؛ ولو مش موجود، اسم النسخة.
     * أي شك (مفيش رقم ولا اسم مفهوم) = مش أحدث — التطبيق ما بيعرضش تحديث مش متأكد منه.
     */
    fun isNewer(offerCode: Long?, offerName: String?, installed: BuildId): Boolean {
        if (offerCode != null) return offerCode > installed.versionCode
        return compareNames(offerName, installed.versionName) > 0
    }
}
