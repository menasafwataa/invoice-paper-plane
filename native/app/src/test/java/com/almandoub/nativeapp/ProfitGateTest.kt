package com.almandoub.nativeapp

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **صافي الربح مقفول على النسخة المجانية** — ده فلوس، مش شاشة تجميل.
 *
 * الشاشة (`ReportScreenActivity`) بتسأل [PaidGate] قبل ما تبني أي حاجة، والاختبار ده بيحرس
 * القرار نفسه: غير مفعّل ⇒ ممنوع مهما كان الدور، ومفعّل بصلاحية ⇒ مسموح.
 */
class ProfitGateTest {

    @Test
    fun profit_is_blocked_on_an_unpaid_copy_even_for_the_owner() {
        val reason = PaidFeatures.blocked(PaidFeature.PROFIT, paid = false, roleAllows = true)
        assertNotNull("النسخة المجانية ما تشوفش صافي الربح", reason)
        assertTrue("السبب بيقول إنها مدفوعة", reason!!.contains("المدفوعة"))
        assertTrue("وفيه طريق للتفعيل", PaidFeatures.fixLabel(PaidFeature.PROFIT, false, true) == "الإعدادات")
    }

    @Test
    fun profit_needs_its_own_permission_not_just_payment() {
        assertNotNull(
            "مدفوع من غير صلاحية الأرباح = ممنوع",
            PaidFeatures.blocked(PaidFeature.PROFIT, paid = true, roleAllows = false),
        )
        assertNull(
            "مدفوع + صلاحية = مسموح",
            PaidFeatures.blocked(PaidFeature.PROFIT, paid = true, roleAllows = true),
        )
    }

    @Test
    fun the_profit_permission_is_a_real_key() {
        assertTrue("profits", PaidFeature.PROFIT.permission in PERMISSION_KEYS.map { it.key })
        assertTrue("reports", PaidFeature.EXCEL.permission in PERMISSION_KEYS.map { it.key })
    }
}
