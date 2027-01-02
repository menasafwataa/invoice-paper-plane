package com.almandoub.nativeapp

/**
 * **قايمة العملات** (قرار مينا ٢ يناير ٢٠٢٧): اسم عربي + اختصار، والاختصار هو اللي بيظهر على
 * الأرقام في كل الشاشات والتقارير والمطبوعات والمشاركة.
 *
 * **مهم: ده رمز مش تحويل.** تغيير العملة بيغيّر الاختصار المكتوب جنب الرقم بس — أي رقم محفوظ
 * في القاعدة بيفضل زي ما هو بالقرش، ومفيش أي معامل تحويل بيتطبق. عشان كده الاختيار مسموح في أي
 * وقت، والتحذير سطر واحد في الشاشة بيقول ده بالنص.
 *
 * الترتيب: الخليج والشام والعراق والسودان ومصر (السوق اللي البرنامج بيشتغل فيه) الأول، وبعدين
 * الجزائر والمغرب وتونس وليبيا، وبعدين العملات الأجنبية. **الافتراضي جنيه مصري.**
 */
object Currencies {

    data class Currency(val name: String, val code: String) {
        /** اللي بيتعرض في القايمة: «جنيه مصري (EGP)». */
        val label: String get() = "$name ($code)"
    }

    val ALL: List<Currency> = listOf(
        Currency("جنيه مصري", "EGP"),
        Currency("ريال سعودي", "SAR"),
        Currency("درهم إماراتي", "AED"),
        Currency("دينار كويتي", "KWD"),
        Currency("ريال قطري", "QAR"),
        Currency("دينار بحريني", "BHD"),
        Currency("ريال عماني", "OMR"),
        Currency("دينار أردني", "JOD"),
        Currency("ليرة لبنانية", "LBP"),
        Currency("دينار عراقي", "IQD"),
        Currency("جنيه سوداني", "SDG"),
        Currency("دينار ليبي", "LYD"),
        Currency("دينار تونسي", "TND"),
        Currency("دينار جزائري", "DZD"),
        Currency("درهم مغربي", "MAD"),
        Currency("دولار", "USD"),
        Currency("يورو", "EUR"),
        Currency("جنيه إسترليني", "GBP"),
    )

    /** الافتراضي لو مفيش اختيار محفوظ. */
    val DEFAULT: Currency = ALL.first()

    /** العملة اللي اختصارها `code`، أو `null` لو الاختصار مش من القايمة (زي «ج.م» القديم). */
    fun byCode(code: String?): Currency? = ALL.firstOrNull { it.code == (code ?: "").trim().uppercase() }

    /**
     * **اللي بيتحفظ في القاعدة**: الاختصار.
     *
     * الاختصار القديم («ج.م») بيفضل شغّال زي ما هو لحد ما المستخدم يختار من القايمة — مش بنغيّر
     * رمز حد من غير ما يلمس حاجة.
     */
    fun storedCode(current: String?): String = (current ?: "").trim().ifEmpty { DEFAULT.code }

    /** نص القايمة اللي بيتعرض: «جنيه مصري (EGP)» أو «ج.م» لو الاختيار القديم مش من القايمة. */
    fun labelFor(current: String?): String {
        val code = storedCode(current)
        return byCode(code)?.label ?: code
    }
}
