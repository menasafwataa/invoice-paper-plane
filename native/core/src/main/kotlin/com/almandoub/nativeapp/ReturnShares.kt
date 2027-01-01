package com.almandoub.nativeapp

/**
 * **نصيب المرتجع من خصم الفاتورة الأصلية وضريبتها** — منقول حرف بحرف من البرنامج الحالي
 * (`src/routes/_authenticated/new-invoice.tsx:1262-1302` و`src/lib/tax.ts` `returnTaxShare`).
 *
 * العيب اللي الحساب ده بيصلحه (١٨ ديسمبر ٢٠٢٦ في الويب): مرتجع على فاتورة عليها خصم ١٠٠ وضريبة
 * ١٤٪ كان بيرجّع ٥٧٠ بدل ٥١٣ — العميل بيتقيد بزيادة، والربح شايف رقم تالت. المرتجع بياخد **نصيبه**
 * من خصم الأصل ومن ضريبته بنسبة قيمة اللي رجع، مش الخصم كله ولا صفر.
 *
 * **التراكم هو الحقيقة في الضريبة**: لو كل مرتجع اتقرّب لوحده، مجموع المرتجعات بيختلف عن ضريبة
 * الأصل بقرش (أصل ٣ وحدات × ١٠٠ بضريبة ٣٧٫٨١، و٣ مرتجعات وحدة وحدة: ١٢٫٦٠ × ٣ = ٣٧٫٨٠، والباقي
 * عند العميل ٣٣٧٫٨٠ بدل ٣٣٧٫٨١). فبنحسب نصيب **كل** اللي اترجع (السابق + الحالي) ونطرح اللي
 * اترجع خلاص — آخر مرتجع بياخد الباقي بالظبط، والمجموع = ضريبة الأصل بالقرش.
 */
object ReturnShares {

    private fun r2(v: Double): Double = Money.round2(v)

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
     * نصيب المرتجع الحالي من ضريبة الأصل، على أساس تراكمي.
     *
     * @param origTax ضريبة الفاتورة الأصلية (المبلغ المحفوظ عليها).
     * @param origSubtotal إجمالي بنود الفاتورة الأصلية.
     * @param returnSubtotal إجمالي بنود المرتجع الحالي.
     * @param alreadyReturnedSubtotal إجمالي بنود المرتجعات السابقة على نفس الأصل (بلا الحالي).
     * @param alreadyReturnedTax الضريبة اللي اترجعت خلاص في المرتجعات السابقة.
     */
    fun taxShare(
        origTax: Double,
        origSubtotal: Double,
        returnSubtotal: Double,
        alreadyReturnedSubtotal: Double = 0.0,
        alreadyReturnedTax: Double = 0.0,
    ): Double {
        val tax = r2(Math.abs(origTax))
        val sub = r2(Math.abs(returnSubtotal))
        if (tax <= 0.0 || sub <= 0.0) return 0.0
        val prevTax = r2(Math.max(alreadyReturnedTax, 0.0))
        val prevSub = r2(Math.max(alreadyReturnedSubtotal, 0.0))
        val orig = r2(origSubtotal)
        // أصل بلا بنود (أو قديم مالوش إجمالي): مفيش نسبة تتحسب، فالباقي كله للمرتجع ده.
        if (orig <= 0.0) return r2(Math.max(tax - prevTax, 0.0))
        val cumSub = Math.min(r2(prevSub + sub), orig)
        val shouldHaveReturned = r2(tax * cumSub / orig)
        val share = r2(shouldHaveReturned - prevTax)
        // مرتجع اتسجل بضريبة أكتر من نصيبه (نسخة قديمة من الشاشة): مفيش زيادة، والباقي بيتسوّى
        // في المرتجع اللي بعده.
        if (share <= 0.0) return 0.0
        return share
    }

    /** هل السطر ده سطر ضريبة؟ (نفس `isTaxLine` في الويب: الاسم فيه نسبة أو فيه «ضريبة/vat/tax»). */
    fun isTaxLine(name: String?): Boolean {
        val text = (name ?: "").trim()
        if (text.isEmpty()) return false
        if (Regex("([\\d.]+)\\s*%").containsMatchIn(text)) return true
        return text.contains("ضريبة") || Regex("vat|tax", RegexOption.IGNORE_CASE).containsMatchIn(text)
    }
}
