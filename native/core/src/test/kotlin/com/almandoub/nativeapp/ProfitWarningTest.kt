package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **تحذير تقرير الأرباح**: كل سبب بيتحسب لوحده.
 *
 * العيب اللي التست بيقفله: التحذير كان بيختفي خالص لما `fewer == 0`، فبنود المبيعات اللي
 * تكلفتها صفر (ربح ١٠٠٪ وهمي) كانت بتعدي من غير أي تنبيه.
 */
class ProfitWarningTest {

    @Test
    fun uncosted_lines_warn_even_when_no_broken_purchases() {
        val t = ProfitWarning.text(profit = true, fewer = 0, uncosted = 3)
        assertTrue("لازم يظهر", t.isNotBlank())
        assertTrue("لازم يقول عدد البنود", t.contains("3 بند"))
        assertTrue("لازم يقول إن الربح ممكن يكون مختلف", t.contains("الربح الحقيقي"))
    }

    @Test
    fun broken_purchases_still_warn() {
        val t = ProfitWarning.text(profit = true, fewer = 2, uncosted = 0)
        assertTrue(t.contains("2 فاتورة شراء"))
        assertTrue(t.contains("الربح الحقيقي"))
    }

    @Test
    fun both_reasons_are_mentioned_together() {
        val t = ProfitWarning.text(profit = true, fewer = 2, uncosted = 5)
        assertTrue(t.contains("2 فاتورة شراء"))
        assertTrue(t.contains("5 بند من غير تكلفة"))
    }

    @Test
    fun nothing_to_warn_about_means_no_text() {
        assertEquals("", ProfitWarning.text(profit = true, fewer = 0, uncosted = 0))
        assertEquals("", ProfitWarning.text(profit = false, fewer = 0, uncosted = 0))
    }

    @Test
    fun uncosted_is_ignored_on_non_profit_reports() {
        // التحذير ده بتاع تقرير الأرباح بس — باقي التقارير ما بتقولش «بنود من غير تكلفة».
        assertEquals("", ProfitWarning.text(profit = false, fewer = 0, uncosted = 9))
        val t = ProfitWarning.text(profit = false, fewer = 1, uncosted = 9)
        assertTrue(t.contains("فاتورة شراء"))
        assertTrue("ما يقولش بنود من غير تكلفة في تقرير مش أرباح", !t.contains("من غير تكلفة"))
    }
}
