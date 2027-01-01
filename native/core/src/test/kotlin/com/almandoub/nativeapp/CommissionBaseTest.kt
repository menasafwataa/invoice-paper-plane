package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * **أساس العمولة = `subtotal − discount`** (قرار مينا ١ يناير ٢٠٢٧): الإضافات (توصيل/تحميل)
 * والضريبة **مش** جزء من أساس العمولة. الإضافة فلوس شحن مش بضاعة بيتباع عليها عمولة.
 */
class CommissionBaseTest {

    private fun draft(extra: Double = 0.0, discount: Double = 0.0, taxRate: Double = 0.0) =
        BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = null, partyName = "عميل",
            createdAt = "2027-01-01T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 1000.0)),
            discount = discount, extraCharges = extra, taxRate = taxRate,
            commissionRate = 5.0,
        )

    @Test
    fun extrasAreNotCommissionable() {
        val d = draft(extra = 50.0)
        assertEquals("الأساس ١٠٠٠ مش ١٠٥٠", 1000.0, d.commissionBase, 0.001)
        assertEquals("العمولة ٥٪ من ١٠٠٠ = ٥٠", 50.0, d.commission, 0.001)
        assertEquals("والإجمالي لسه فيه التوصيل", 1050.0, d.total, 0.001)
    }

    @Test
    fun discountLowersTheBaseAndTaxStaysOut() {
        val d = draft(extra = 50.0, discount = 100.0, taxRate = 14.0)
        assertEquals("الأساس ١٠٠٠ − ١٠٠ = ٩٠٠", 900.0, d.commissionBase, 0.001)
        assertEquals("العمولة ٤٥", 45.0, d.commission, 0.001)
        // الإجمالي = ١٠٠٠ − ١٠٠ + ٥٠ + ضريبة ١٤٪ على ٩٥٠
        assertEquals(950.0, d.linesTotal, 0.001)
        assertEquals(133.0, d.tax, 0.001)
        assertEquals(1083.0, d.total, 0.001)
    }
}
