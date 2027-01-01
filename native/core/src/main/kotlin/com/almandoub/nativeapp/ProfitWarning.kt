package com.almandoub.nativeapp

/**
 * **نص تحذير تقرير الأرباح** (١ يناير ٢٠٢٧): الأرقام في التقرير محسوبة من بنود المستندات،
 * ففيه حالتين بيبقى الرقم فيهن أقل من الحقيقة:
 *
 * - `fewer` > 0: فواتير شراء بنودها أقل من إجماليها (بيانات قديمة).
 * - `uncosted` > 0: بنود مبيعات اتسجلت بتكلفة صفر — الربح بيطلع ١٠٠٪ وهمي.
 *
 * **العيب اللي الكلاس ده بيقفله**: قبل كده التحذير كله كان مربوط بـ`fewer` بس، يعني على قاعدة
 * نضيفة كان تحذير «بنود من غير تكلفة» بيختفي خالص — والربح يفضل يقول ١٠٠٪ من غير أي تنبيه.
 * دلوقتي كل سبب بيتحسب لوحده، والتحذير بيظهر لو فيه أي واحد منهم.
 */
object ProfitWarning {

    fun text(profit: Boolean, fewer: Int, uncosted: Int): String {
        val f = if (fewer > 0) fewer else 0
        val u = if (profit && uncosted > 0) uncosted else 0
        if (f == 0 && u == 0) return ""
        val head = "الأرقام محسوبة من بنود الفواتير."
        val parts = ArrayList<String>()
        if (f > 0) parts.add("فيه $f فاتورة شراء بنودها أقل من إجماليها")
        if (u > 0) parts.add("و$u بند من غير تكلفة مسجّلة")
        val body = if (parts.size == 1) parts[0] else parts[0] + "، " + parts[1]
        val tail = if (!profit) {
            " — يعني الأرقام ممكن تكون أقل من الحقيقة."
        } else {
            " — يعني الربح الحقيقي ممكن يكون مختلف."
        }
        return head + " " + body + tail
    }
}
