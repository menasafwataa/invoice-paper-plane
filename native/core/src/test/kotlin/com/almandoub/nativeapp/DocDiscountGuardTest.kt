package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **خصم عرض السعر ما يعدّيش إجمالي البنود** (عيب ١٥، ٢ يناير ٢٠٢٧).
 *
 * العيب: `Docs.save` ما كانش بيتحقق من الخصم، فعرض سعر بخصم ٥٠٠ على بنود ٣٠٠ كان بيتحفظ
 * بإجمالي **−٢٠٠** ويتبعت للعميل ويتطبع كده. الفاتورة عندها حارس، والمستند لأ.
 *
 * القاعدة: **منع الحفظ وسبب واضح** — مش قصّ الخصم من عندنا.
 */
class DocDiscountGuardTest {

    private fun draft(discount: Double): DocStore.Draft = DocStore.Draft(
        kind = DocKind.QUOTE,
        partyId = "p1",
        partyName = "عميل",
        lines = listOf(
            DocStore.Line(
                productId = "p1",
                productName = "صنف",
                unit = null,
                qty = 3.0,
                price = 100.0,
                unitFactor = 1.0,
            ),
        ),
        discount = discount,
    )

    @Test
    fun a_the_guard_catches_a_discount_bigger_than_the_lines() {
        assertTrue(InvoiceGuards.discountOverSubtotal(300.0, 500.0))
        assertTrue(InvoiceGuards.discountOverSubtotal(300.0, 300.01))
        // الخصم المساوي للإجمالي مسموح (إجمالي صفر، مش سالب)
        assertTrue(!InvoiceGuards.discountOverSubtotal(300.0, 300.0))
        assertTrue(!InvoiceGuards.discountOverSubtotal(300.0, 0.0))
    }

    @Test
    fun b_the_draft_total_is_still_the_same_formula() {
        assertEquals(300.0, draft(0.0).linesTotal, 0.001)
        assertEquals(300.0, draft(0.0).total, 0.001)
        assertEquals(0.0, draft(300.0).total, 0.001)
        // الحارس هو اللي بيمنع الباقي — الصيغة نفسها ما اتغيّرتش.
        assertEquals(-200.0, draft(500.0).total, 0.001)
    }
}
