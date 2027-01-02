package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الضريبة بتتبع الإعداد** (قرار مينا ١ يناير ٢٠٢٧): مفعّلة → بتتحسب على إجمالي الفاتورة بعد
 * الخصم وبتظهر سطر لوحدها؛ مطفية → صفر ومفيش سطر خالص. والمستند القديم اللي عليه ضريبة مخزّنة
 * بيفضل بضريبته، والمرتجع بنصيبه من الأصل.
 */
class TaxFollowsSettingsTest {

    private fun draft(rate: Double, override: Double? = null, overrideTax: Double? = null) =
        BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = null, partyName = "عميل",
            createdAt = "2027-01-01T10:00:00Z",
            lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 1000.0)),
            taxRate = rate, overrideTotal = override, overrideTax = overrideTax,
        )

    private fun invoice(total: Double, tax: Double, previous: Double, after: Double) =
        BackupStore.InvoiceDetail(
            id = "inv-1", number = "00001", type = "credit_sale", partyId = "p1", partyName = "بيت الراوي",
            createdAt = "2027-01-01T10:00:00+02:00", subtotal = total - tax, discount = 0.0, extraCharges = 0.0,
            total = total, paidStored = 0.0, paidShown = 0.0, remaining = after, effectSide = "customer",
            effect = total, notes = null,
            lines = listOf(BackupStore.Line(productName = "صنف", unit = null, qty = 1.0, price = total - tax, total = total - tax, code = null)),
            linesTotal = total - tax, partyBalance = after, partyBalanceNote = null, kept = true, linesCount = 1,
            linesSum = total - tax, previousBalance = previous, balanceAfter = after, balanceBlockJson = null,
            paidParts = emptyList(), refInvoiceId = null, refundCash = 0.0, extraChargesRaw = null, overpaid = 0.0,
            taxRate = if (tax != 0.0) 14.0 else 0.0, taxAmount = tax,
        )

    /** **الضريبة مفعّلة**: بتتحسب على إجمالي الفاتورة بعد الخصم، وبتظهر سطر لوحدها على الورق. */
    @Test
    fun enabledTaxIsChargedAndShown() {
        val d = draft(rate = 14.0)
        assertEquals("الضريبة = ١٤٪ من ١٠٠٠", 140.0, d.tax, 0.001)
        assertEquals("الإجمالي = البنود + الضريبة", 1140.0, d.total, 0.001)
        assertEquals("والعمولة على إجمالي الأصناف قبل الضريبة", 1000.0, d.commissionBase, 0.001)

        val lines = Paper.accountLines(invoice(total = 1140.0, tax = 140.0, previous = 0.0, after = 1140.0))
        // **قرار مينا ٢ يناير ٢٠٢٧ («الاجمالي شامل الضريبة»)**: الضريبة بقت جوّه «اجمالي الفاتورة»
        // ومفيش سطر ضريبة منفصل. الرقم المحسوب نفسه ما اتغيّرش.
        assertTrue(
            "اجمالي الفاتورة شامل الضريبة",
            lines.any { it.label.startsWith("اجمالي الفاتورة") && it.value.contains("1,140.00") },
        )
        assertTrue("«الاجمالي» بيساوي السابق + الفاتورة", lines.first { it.label.startsWith("الاجمالي") }.value.startsWith("1,140.00"))
    }

    /** **الضريبة مطفية**: صفر، ومفيش سطر ضريبة خالص — خمسة سطور بس بأسماء مينا. */
    @Test
    fun disabledTaxIsZeroAndHasNoLine() {
        val d = draft(rate = 0.0)
        assertEquals("مفيش ضريبة", 0.0, d.tax, 0.001)
        assertEquals("الإجمالي = البنود", 1000.0, d.total, 0.001)

        val lines = Paper.accountLines(invoice(total = 1000.0, tax = 0.0, previous = 100.0, after = 1100.0))
        // **السطور الخمسة بأسمائها وترتيبها** — والاتجاه بيتقارن ببداية الاسم مش بالحرف،
        // لأن «الاجمالي» بقى جنبه كلمة اتجاه (٢ يناير ٢٠٢٧).
        val labels = lines.map { it.label }
        assertEquals("خمسة سطور", 5, labels.size)
        assertTrue(labels[0], labels[0].startsWith("الحساب السابق"))
        assertEquals("اجمالي الفاتورة", labels[1])
        assertTrue(labels[2], labels[2].startsWith("الاجمالي"))
        assertEquals("المدفوع", labels[3])
        assertTrue(labels[4], labels[4].startsWith("الحساب الحالي"))
    }

    /** **المستند القديم**: ضريبته المخزّنة وإجماليه المحفوظ ما بيتغيّروش مهما كانت نسبة النهاردة. */
    @Test
    fun oldDocumentKeepsItsStoredTax() {
        val d = draft(rate = 14.0, override = 1140.0, overrideTax = 140.0)
        assertEquals("الضريبة المخزّنة زي ما هي", 140.0, d.tax, 0.001)
        assertEquals("والإجمالي المحفوظ زي ما هو", 1140.0, d.total, 0.001)
        assertEquals("والعمولة على إجمالي الأصناف قبل الضريبة", 1000.0, d.commissionBase, 0.001)
    }
}
