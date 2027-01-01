package com.almandoub.nativeapp

/**
 * **عمولة المندوب** — رقم واحد بيتحسب في مكان واحد.
 *
 * قواعد مينا:
 * - كل مندوب ليه **نسبة** من قيمة الفاتورة، أو **مبلغ ثابت** لكل فاتورة، أو الاتنين مع بعض.
 * - الحساب على **الصافي بعد المرتجعات**: مرتجع البيع بيمسح من مبيعات المندوب بنفس طريقته —
 *   النسبة على قيمة المرتجع، والمبلغ الثابت كمان بيرجع (وإلا مرتجع كامل كان ساب عمولة كاملة).
 * - **العمولة بتتجمّد على المستند وقت الحفظ**: تغيير نسبة المندوب بعد كده ما بيغيّرش فاتورة قديمة.
 * - المشتريات ومرتجع المشتريات مالهاش عمولة مندوب (المندوب بيبيع، ما بيشتريش).
 */
object Commission {

    fun isSale(type: String): Boolean = type == "cash_sale" || type == "credit_sale"

    fun isSaleReturn(type: String): Boolean = type == "sale_return"

    /** هل المستند ده بيدخل في حساب مبيعات المندوب أصلًا؟ */
    fun counts(type: String): Boolean = isSale(type) || isSaleReturn(type)

    /**
     * عمولة مستند واحد: النسبة على قيمته + المبلغ الثابت، بإشارة المستند.
     * المرتجع سالب — فمجموع المستندات بيدي الصافي بعد المرتجعات على طول.
     */
    fun of(type: String, total: Double, rate: Double, fixed: Double): Double {
        if (!counts(type)) return 0.0
        val r = if (rate > 0.0) rate else 0.0
        val f = if (fixed > 0.0) fixed else 0.0
        if (r == 0.0 && f == 0.0) return 0.0
        val value = Math.abs(total)
        val per = Money.round2(value * r / 100.0)
        val gross = Money.round2(per + f)
        return if (isSaleReturn(type)) -gross else gross
    }

    /** قيمة المستند في مبيعات المندوب: البيع موجب والمرتجع سالب. */
    fun netValue(type: String, total: Double): Double = when {
        isSale(type) -> Math.abs(total)
        isSaleReturn(type) -> -Math.abs(total)
        else -> 0.0
    }
}
