package com.almandoub.nativeapp

/**
 * **قالب الورق**: ترتيب السطور، اللي يظهر واللي يتخبى، حجم الخط، والمحاذاة.
 *
 * المصدر واحد لكل المخرجات (فاتورة A4 · إيصال ٨٠ مم · مشاركة واتساب · كشف الحساب · السند):
 * نفس الكائن ده، فمستحيل ورقتين يطلعوا بشكلين.
 *
 * **الافتراضي = الورقة اللي المستخدم بيشوفها النهاردة بالحرف**: نفس السطور بنفس الترتيب،
 * من غير لوجو ولا توقيع ولا QR (دول موجودين كخيارات مقفولة لحد ما المستخدم يفتحهم).
 */
data class PaperTemplate(
    val order: List<String> = DEFAULT_ORDER,
    val hidden: Set<String> = DEFAULT_HIDDEN,
    val font: PaperFont = PaperFont.MEDIUM,
    val align: PaperAlign = PaperAlign.RIGHT,
) {

    fun shows(key: String): Boolean = !hidden.contains(key)

    /** السطور اللي هتتطبع بالترتيب — أي سطر مش في الترتيب بيتحط في آخره بترتيبه الأصلي. */
    fun sections(): List<String> {
        val out = ArrayList<String>(order.size + 2)
        for (k in order) if (k in SECTION_KEYS && shows(k) && !out.contains(k)) out.add(k)
        for (k in DEFAULT_ORDER) if (!out.contains(k) && shows(k)) out.add(k)
        return out
    }

    fun withToggle(key: String): PaperTemplate =
        copy(hidden = if (hidden.contains(key)) hidden - key else hidden + key)

    fun withVisible(key: String): PaperTemplate = copy(hidden = hidden - key)

    /** تحريك سطر لفوق أو لتحت — والأول/الأخير ما بيتحركوش (بيرجع زي ما هو). */
    fun moved(key: String, delta: Int): PaperTemplate {
        val list = ArrayList(order)
        val i = list.indexOf(key)
        if (i < 0) return this
        val j = i + delta
        if (j < 0 || j >= list.size) return this
        val tmp = list[i]
        list[i] = list[j]
        list[j] = tmp
        return copy(order = list)
    }

    fun withFont(f: PaperFont): PaperTemplate = copy(font = f)
    fun withAlign(a: PaperAlign): PaperTemplate = copy(align = a)

    /** مقاس خط النص الأساسي بالبكسل لورقة معيّنة. */
    fun bodyPx(kind: PaperKind): Double {
        val base = when (kind) {
            PaperKind.A4 -> 13.0
            PaperKind.THERMAL -> 11.0
            PaperKind.STATEMENT -> 12.0
            PaperKind.VOUCHER -> 13.0
        }
        return when (font) {
            PaperFont.SMALL -> base * 0.88
            PaperFont.MEDIUM -> base
            PaperFont.LARGE -> base * 1.25
        }
    }

    fun alignCss(): String = if (align == PaperAlign.CENTER) "center" else "right"

    fun css(): String =
        "font-family: sans-serif; font-size: " + fmtPx(bodyPx(PaperKind.A4)) + "px; text-align: " + alignCss() + ";"

    fun encode(): String =
        "1|" + order.joinToString(",") + "|" + hidden.joinToString(",") + "|" + font.key + "|" + align.key

    companion object {
        // ——— مفاتيح السطور (ثابتة — بتتحفظ على الجهاز، فما تتغيّرش) ———
        const val LOGO = "logo"
        const val STORE = "store"
        const val CONTACT = "contact"
        const val DOC = "doc"
        const val PARTY = "party"
        const val DATE = "date"
        const val ITEMS = "items"
        const val QTY = "qty_total"
        const val BALANCE = "balance"

        const val NOTES = "notes"
        const val SIGNATURE = "signature"
        const val QR = "qr"

        /** خيار جوّه سطر البنود: كود الصنف — مش سطر لوحده في الترتيب. */
        const val ITEM_CODE = "item_code"

        val SECTION_KEYS: List<String> = listOf(LOGO, STORE, CONTACT, DOC, PARTY, DATE, ITEMS, QTY, BALANCE, NOTES, SIGNATURE, QR)

        /**
         * **الترتيب الافتراضي**: إجمالي الكمية تحت رقم المستند على طول — مش بعد جدول البنود.
         *
         * ده قرار مينا (٢٥ ديسمبر ٢٠٢٦): «كل فاتورة تطلع رقمها وتحته إجمالي الكمية». الترتيب
         * القديم كان بيحط السطر بعد البنود، فالسطر كان بيبعد عن الرقم اللي بيفسّره.
         */
        val DEFAULT_ORDER: List<String> =
            listOf(LOGO, STORE, CONTACT, DOC, QTY, PARTY, DATE, ITEMS, BALANCE, NOTES, SIGNATURE, QR)

        /**
         * **الترتيب اللي كان محفوظ على الأجهزة قبل التغيير** (إجمالي الكمية بعد البنود).
         *
         * اللي عنده الترتيب ده بالحرف ما اختارش حاجة بنفسه — يعني لسه على الافتراضي — فبيترقّى
         * للترتيب الجديد. اللي رتّب سطوره بنفسه ترتيبه بيفضل زي ما هو.
         */
        val LEGACY_ORDER: List<String> = SECTION_KEYS

        /**
         * المقفول افتراضيًا: اللوجو والتوقيع والملاحظات والـQR — مفيش حاجة منهم على ورقة
         * المستخدم النهاردة، فما تظهرش من غير ما هو يطلبها.
         */
        val DEFAULT_HIDDEN: Set<String> = setOf(LOGO, NOTES, SIGNATURE, QR)

        /** اسم كل سطر بالعربي — الشاشة والقايمة بتقرا من هنا. */
        fun label(key: String): String = when (key) {
            LOGO -> "اللوجو"
            STORE -> "اسم المحل"
            CONTACT -> "العنوان والتليفون"
            DOC -> "رقم المستند ونوعه"
            PARTY -> "اسم العميل ورقمه"
            DATE -> "التاريخ"
            ITEMS -> "البنود"
            QTY -> "إجمالي الكمية"
            BALANCE -> "سطور الرصيد (الخمسة)"
            NOTES -> "الملاحظات"
            SIGNATURE -> "التوقيع"
            QR -> "رمز QR"
            ITEM_CODE -> "كود الصنف في البنود"
            else -> key
        }

        val DEFAULT = PaperTemplate()

        /** قراءة المحفوظ على الجهاز — أي نص تالف بيرجّع الافتراضي بدل ما الشاشة تقع. */
        fun decode(raw: String?): PaperTemplate {
            if (raw.isNullOrBlank()) return DEFAULT
            val parts = raw.split("|")
            if (parts.size < 5) return DEFAULT
            val order = ArrayList<String>()
            for (k in parts[1].split(",")) if (k in SECTION_KEYS && !order.contains(k)) order.add(k)
            // **ترقية الافتراضي القديم**: ترتيب مالوش لازمة يتثبّت على الجهاز يمنع الإصلاح للأبد.
            if (order == LEGACY_ORDER) {
                order.clear()
                order.addAll(DEFAULT_ORDER)
            }
            for (k in DEFAULT_ORDER) if (!order.contains(k)) order.add(k)
            val hidden = HashSet<String>()
            for (k in parts[2].split(",")) if (k.isNotBlank() && (k in SECTION_KEYS || k == ITEM_CODE)) hidden.add(k)
            val font = PaperFont.entries.firstOrNull { it.key == parts[3] } ?: PaperFont.MEDIUM
            val align = PaperAlign.entries.firstOrNull { it.key == parts[4] } ?: PaperAlign.RIGHT
            return PaperTemplate(order, hidden, font, align)
        }

        private fun fmtPx(v: Double): String =
            if (v == Math.floor(v)) v.toInt().toString() else String.format(java.util.Locale.US, "%.1f", v)
    }
}

/** الورقة اللي بنرسمها — كل واحدة ليها مقاس أساس مختلف. */
enum class PaperKind { A4, THERMAL, STATEMENT, VOUCHER }

enum class PaperFont(val key: String, val label: String) {
    SMALL("small", "صغير"),
    MEDIUM("medium", "متوسط"),
    LARGE("large", "كبير"),
}

enum class PaperAlign(val key: String, val label: String) {
    RIGHT("right", "يمين"),
    CENTER("center", "وسط"),
}
