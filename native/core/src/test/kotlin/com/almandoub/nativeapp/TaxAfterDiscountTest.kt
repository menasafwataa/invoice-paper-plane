package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * **الضريبة على الإجمالي بعد الخصم** (قرار مينا، ١ يناير ٢٠٢٧ — زي العمولة بالظبط).
 *
 * الترتيب اللي الكود بيعمله بالحرف:
 * ١. خصم السطر: `netTotal = qty × price − خصم السطر`.
 * ٢. `subtotal` = مجموع `netTotal` (يعني **بعد** خصم كل سطر).
 * ٣. خصم الفاتورة: `linesTotal = subtotal − discount + extraCharges`.
 * ٤. **الضريبة على `linesTotal`** (بعد الخصمين) — `tax = linesTotal × النسبة`.
 * ٥. `computedTotal = linesTotal + tax`.
 *
 * الاختبار ده بيثبّت الرقم اللي مينا طلبه: ١٠٠٠ بخصم ١٠٠ وضريبة ١٤٪ ⇒ ضريبة **١٢٦** وإجمالي **١٠٢٦**.
 */
class TaxAfterDiscountTest {

    private fun draft(
        price: Double = 1000.0,
        qty: Double = 1.0,
        lineDiscountAmount: Double = 0.0,
        discount: Double = 0.0,
        extra: Double = 0.0,
        taxRate: Double = 14.0,
    ) = BackupStore.InvoiceDraft(
        type = "credit_sale", partyId = null, partyName = "عميل",
        createdAt = "2027-01-01T10:00:00Z",
        lines = listOf(
            BackupStore.DraftLine(
                productId = null, productName = "صنف", unit = "قطعة", qty = qty, price = price,
                discountKind = if (lineDiscountAmount > 0) "amount" else null,
                discountValue = lineDiscountAmount,
            ),
        ),
        discount = discount, extraCharges = extra, taxRate = taxRate,
    )

    @Test
    fun tax_is_charged_on_the_total_after_the_invoice_discount() {
        val d = draft(discount = 100.0)
        assertEquals("البنود ١٠٠٠", 1000.0, d.subtotal, 0.001)
        assertEquals("بعد خصم الفاتورة ٩٠٠", 900.0, d.linesTotal, 0.001)
        assertEquals("الضريبة ١٤٪ من ٩٠٠ = ١٢٦ (مش ١٤٠)", 126.0, d.tax, 0.001)
        assertEquals("الإجمالي ١٠٢٦ (مش ١١٤٠)", 1026.0, d.total, 0.001)
    }

    @Test
    fun tax_is_charged_after_the_line_discount_too() {
        // خصم على السطر نفسه: ١٠٠٠ − ١٠٠ = ٩٠٠، والضريبة على ٩٠٠
        val d = draft(lineDiscountAmount = 100.0)
        assertEquals("إجمالي السطر بعد خصمه", 900.0, d.subtotal, 0.001)
        assertEquals("الضريبة ١٢٦", 126.0, d.tax, 0.001)
        assertEquals("الإجمالي ١٠٢٦", 1026.0, d.total, 0.001)
    }

    @Test
    fun both_discounts_stack_before_the_tax() {
        // خصم سطر ١٠٠ + خصم فاتورة ٥٠ ⇒ ٨٥٠، ضريبة ١١٩، إجمالي ٩٦٩
        val d = draft(lineDiscountAmount = 100.0, discount = 50.0)
        assertEquals(850.0, d.linesTotal, 0.001)
        assertEquals("١٤٪ من ٨٥٠", 119.0, d.tax, 0.001)
        assertEquals(969.0, d.total, 0.001)
    }

    @Test
    fun extras_are_inside_the_tax_base() {
        // **الإضافات (توصيل/تحميل) جوه الوعاء الضريبي** في الكود الحالي: ١٠٠٠ − ١٠٠ + ٥٠ = ٩٥٠
        val d = draft(discount = 100.0, extra = 50.0)
        assertEquals(950.0, d.linesTotal, 0.001)
        assertEquals("١٤٪ من ٩٥٠ = ١٣٣", 133.0, d.tax, 0.001)
        assertEquals(1083.0, d.total, 0.001)
    }
}
