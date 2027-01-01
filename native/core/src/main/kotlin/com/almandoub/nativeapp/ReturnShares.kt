package com.almandoub.nativeapp

/**
 * **نصيب المرتجع من خصم الفاتورة الأصلية وضريبتها وإضافاتها** — الخصم والضريبة منقولين حرف بحرف
 * من البرنامج الحالي (`src/routes/_authenticated/new-invoice.tsx:1262-1302` و`src/lib/tax.ts`
 * `returnTaxShare`). **الإضافات نسبة** — استثناء مقصود عن القديم، وتفصيله تحت.
 *
 * العيب اللي الحساب ده بيصلحه (١٨ ديسمبر ٢٠٢٦ في الويب): مرتجع على فاتورة عليها خصم ١٠٠ وضريبة
 * ١٤٪ كان بيرجّع ٥٧٠ بدل ٥١٣ — العميل بيتقيد بزيادة، والربح شايف رقم تالت. المرتجع بياخد **نصيبه**
 * من خصم الأصل ومن ضريبته بنسبة قيمة اللي رجع، مش الخصم كله ولا صفر.
 *
 * **التراكم هو الحقيقة**: لو كل مرتجع اتقرّب لوحده، مجموع المرتجعات بيختلف عن الأصل بقرش (أصل ٣
 * وحدات × ١٠٠ بضريبة ٣٧٫٨١، و٣ مرتجعات وحدة وحدة: ١٢٫٦٠ × ٣ = ٣٧٫٨٠، والباقي عند العميل ٣٣٧٫٨٠
 * بدل ٣٣٧٫٨١). فبنحسب نصيب **كل** اللي اترجع (السابق + الحالي) ونطرح اللي اترجع خلاص — آخر مرتجع
 * بياخد الباقي بالظبط، والمجموع = رقم الأصل بالقرش.
 *
 * **الإضافات: نسبة، مش نقل كامل** (قرار مينا، ١ يناير ٢٠٢٧). القديم كان بينقل «نقل ٥٠» كلها على
 * مرتجع نص فاتورة — يعني العميل يرجّع نص البضاعة ويرجع له النقل كله. ده غلط، فالإضافة بتتوزع بنفس
 * نسبة الخصم (قيمة المرتجع ÷ قيمة الأصل) وبحد أقصى قيمتها، وتراكمي زي الضريبة. أسماء السطور بتفضل،
 * ومجموعها بيساوي النصيب بالقرش.
 */
object ReturnShares {

    private fun r2(v: Double): Double = Money.round2(v)

    /**
     * **سقف المرتجع — بالوحدة الأساسية** (مراجعة ١ يناير ٢٠٢٧). الأصل بيتخزن بكميته ووحدة سطره،
     * والمستخدم بيغيّر وحدة سطر المرتجع من زرار الوحدة. فالمقارنة لازم تكون بالوحدة الصغرى:
     * أصل ٢ كرتونة (١٢ في الكرتونة) = ٢٤ وحدة أساسية، فترجيع ٢٤ قطعة **مسموح**.
     *
     * @return `null` لو الكمية في حدود المتاح، وإلا **المتاح بوحدة سطر المرتجع** (عشان الرسالة
     * تبقى بنفس الوحدة اللي المستخدم كاتبها).
     */
    fun overCapLeft(
        origQty: Double,
        origUnitFactor: Double,
        alreadyReturnedBase: Double,
        askedQty: Double,
        rowUnitFactor: Double,
    ): Double? {
        val origFactor = if (origUnitFactor > 0) origUnitFactor else 1.0
        val rowFactor = if (rowUnitFactor > 0) rowUnitFactor else 1.0
        return overCapLeftBase(origQty * origFactor, alreadyReturnedBase, askedQty * rowFactor, rowUnitFactor)
    }

    /**
     * **سقف المرتجع بالصنف مش بالسطر** (عيب جديد، ١ يناير ٢٠٢٧): نفس الصنف ممكن يكون على أكتر
     * من سطر (في الأصل وفي المرتجع). المقارنة لكل سطر لوحده كانت بتسمح بـ٢٠ من ١٥: أصل ١٠+٥
     * والمستخدم رفع السطرين لـ١٠ و١٠، كل سطر «في الحدود» لوحده.
     *
     * المدخلات **بالوحدة الأساسية** (المجموع على كل سطور الصنف)، والمتاح بيرجع بوحدة السطر.
     *
     * @return `null` لو الكمية في حدود المتاح، وإلا **المتاح بوحدة السطر**.
     */
    fun overCapLeftBase(
        origBase: Double,
        alreadyReturnedBase: Double,
        askedBase: Double,
        rowUnitFactor: Double,
    ): Double? {
        val rowFactor = if (rowUnitFactor > 0) rowUnitFactor else 1.0
        val leftBase = r2(origBase - alreadyReturnedBase)
        return if (r2(askedBase) > leftBase + 0.004) r2(leftBase / rowFactor) else null
    }

    /**
     * نصيب المرتجع من خصم الأصل: `min(خصم الأصل × (قيمة المرتجع ÷ قيمة الأصل), قيمة المرتجع)`.
     * مرتجع كامل = الخصم كامل، ونصّي = نصيبه بالظبط. صفر لو الأصل مالهوش خصم أو مالهوش بنود.
     */
    fun discountShare(origDiscount: Double, origSubtotal: Double, returnSubtotal: Double): Double {
        val d = r2(Math.abs(origDiscount))
        val orig = r2(origSubtotal)
        val sub = r2(Math.abs(returnSubtotal))
        if (d <= 0.0 || orig <= 0.0 || sub <= 0.0) return 0.0
        return r2(Math.min(d * (sub / orig), sub))
    }

    /**
     * **النصيب التراكمي** لأي مبلغ على الأصل (ضريبة أو إضافة): نصيب كل اللي اترجع ناقص اللي اتسجل.
     *
     * @param total مبلغ الأصل (ضريبته أو إضافته).
     * @param origSubtotal إجمالي بنود الفاتورة الأصلية.
     * @param returnSubtotal إجمالي بنود المرتجع الحالي.
     * @param alreadyReturnedSubtotal إجمالي بنود المرتجعات السابقة على نفس الأصل (بلا الحالي).
     * @param alreadyReturned المبلغ اللي اترجع خلاص من نفس النوع في المرتجعات السابقة.
     */
    fun cumulativeShare(
        total: Double,
        origSubtotal: Double,
        returnSubtotal: Double,
        alreadyReturnedSubtotal: Double = 0.0,
        alreadyReturned: Double = 0.0,
    ): Double {
        val amount = r2(Math.abs(total))
        val sub = r2(Math.abs(returnSubtotal))
        if (amount <= 0.0 || sub <= 0.0) return 0.0
        val prev = r2(Math.max(alreadyReturned, 0.0))
        val prevSub = r2(Math.max(alreadyReturnedSubtotal, 0.0))
        val orig = r2(origSubtotal)
        // أصل بلا بنود (أو قديم مالوش إجمالي): مفيش نسبة تتحسب، فالباقي كله للمرتجع ده.
        if (orig <= 0.0) return r2(Math.max(amount - prev, 0.0))
        val cumSub = Math.min(r2(prevSub + sub), orig)
        val shouldHaveReturned = r2(amount * cumSub / orig)
        val share = r2(shouldHaveReturned - prev)
        // مرتجع اتسجل بنصيب أكبر من حقه (نسخة قديمة من الشاشة): مفيش زيادة، والباقي بيتسوّى
        // في المرتجع اللي بعده.
        if (share <= 0.0) return 0.0
        return share
    }

    /** نصيب المرتجع من ضريبة الأصل (تراكمي). */
    fun taxShare(
        origTax: Double,
        origSubtotal: Double,
        returnSubtotal: Double,
        alreadyReturnedSubtotal: Double = 0.0,
        alreadyReturnedTax: Double = 0.0,
    ): Double = cumulativeShare(origTax, origSubtotal, returnSubtotal, alreadyReturnedSubtotal, alreadyReturnedTax)

    /**
     * **سطور إضافات المرتجع بأسمائها**: النصيب الكلي بيتوزع على سطور الأصل بنسبة وزن كل سطر،
     * والسطر الأخير بياخد الباقي — فمجموع السطور = النصيب بالقرش، والأسماء ما تضيعش.
     *
     * @param lines سطور إضافات الأصل (اسم + مبلغ).
     */
    fun extrasLines(
        lines: List<Pair<String, Double>>,
        origSubtotal: Double,
        returnSubtotal: Double,
        alreadyReturnedSubtotal: Double = 0.0,
        alreadyReturnedExtras: Double = 0.0,
    ): List<Pair<String, Double>> {
        if (lines.isEmpty()) return emptyList()
        val weight = r2(lines.sumOf { Math.max(it.second, 0.0) })
        if (weight <= 0.0) return emptyList()
        val share = cumulativeShare(
            total = weight,
            origSubtotal = origSubtotal,
            returnSubtotal = returnSubtotal,
            alreadyReturnedSubtotal = alreadyReturnedSubtotal,
            alreadyReturned = alreadyReturnedExtras,
        )
        if (share <= 0.0) return emptyList()
        val out = ArrayList<Pair<String, Double>>(lines.size)
        var given = 0.0
        for ((i, line) in lines.withIndex()) {
            val last = i == lines.lastIndex
            val amount = if (last) r2(share - given) else r2(share * Math.max(line.second, 0.0) / weight)
            given = r2(given + amount)
            if (amount > 0.0) out.add(line.first to amount)
        }
        return out
    }

    /** هل السطر ده سطر ضريبة؟ (نفس `isTaxLine` في الويب: الاسم فيه نسبة أو فيه «ضريبة/vat/tax»). */
    fun isTaxLine(name: String?): Boolean {
        val text = (name ?: "").trim()
        if (text.isEmpty()) return false
        if (Regex("([\\d.]+)\\s*%").containsMatchIn(text)) return true
        return text.contains("ضريبة") || Regex("vat|tax", RegexOption.IGNORE_CASE).containsMatchIn(text)
    }
}
