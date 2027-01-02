package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **عيب ٤٣**: سطر «الأصناف» تحت جدول البنود لازم يساوي **مجموع عمود «الإجمالي» بالحرف**.
 *
 * كان بياخد رقم «اجمالي الفاتورة» (بعد خصم الفاتورة والإضافات)، ففاتورة بخصم ٥٠ وإضافات ٢٠ كان
 * العميل بيجمع العمود على الورق يلاقي ٥٠٠ والسطر مكتوب فيه ٤٧٠ — فرق على الورقة.
 */
class PaperSumRowTest {

    private fun detail(discount: Double = 0.0, extras: Double = 0.0, tax: Double = 0.0): BackupStore.InvoiceDetail {
        val lines = listOf(
            BackupStore.Line(productName = "شاي", unit = "كرتونة", qty = 2.0, price = 150.0, total = 300.0, productId = "p1"),
            BackupStore.Line(productName = "سكر", unit = "شيكارة", qty = 4.0, price = 50.0, total = 200.0, productId = "p2"),
        )
        val subtotal = lines.sumOf { it.total }          // ٥٠٠ = مجموع العمود
        return BackupStore.InvoiceDetail(
            id = "inv-0043",
            number = "L-CS-43",
            type = "credit_sale",
            partyId = "p1",
            partyName = "بيت الراوي",
            createdAt = "2027-01-01T10:00:00+02:00",
            subtotal = subtotal,
            discount = discount,
            extraCharges = extras,
            total = subtotal - discount + extras + tax,
            paidStored = 0.0,
            paidShown = 0.0,
            remaining = subtotal - discount + extras + tax,
            effectSide = "customer",
            effect = subtotal - discount + extras + tax,
            notes = null,
            lines = lines,
            linesTotal = subtotal,
            partyBalance = 0.0,
            partyBalanceNote = null,
            kept = true,
            linesCount = lines.size,
            linesSum = subtotal,
            previousBalance = 0.0,
            balanceAfter = subtotal - discount + extras + tax,
            balanceBlockJson = null,
            paidParts = emptyList(),
            refInvoiceId = null,
            refundCash = 0.0,
            extraChargesRaw = null,
            overpaid = 0.0,
            taxAmount = tax,
        )
    }

    private fun sumRow(d: BackupStore.InvoiceDetail): String {
        val html = Paper.printHtml(d, Paper.Ctx("محل مينا", "01000000000"))
        return html.substringAfter("<tr class=\"sum\">").substringBefore("</tr>")
    }

    /** خصم ٥٠ وإضافات ٢٠: السطر = ٥٠٠ (مجموع العمود) مش ٤٧٠ (الإجمالي بعد الخصم). */
    @Test
    fun the_items_row_is_the_column_sum_with_a_discount_and_extra_charges() {
        val d = detail(discount = 50.0, extras = 20.0)
        val row = sumRow(d)
        assertTrue("مجموع العمود", row.contains(Paper.money(500.0)))
        assertFalse("مش الإجمالي بعد الخصم", row.contains(Paper.money(470.0)))
        // والإجمالي بعد الخصم لسه موجود في بلوك الحساب تحت.
        assertTrue(Paper.accountLines(d).any { it.value == Paper.money(470.0) })
    }

    /** الضريبة ما بتدخلش الجدول: مجموع العمود بنود بس، والضريبة سطرها في بلوك الحساب. */
    @Test
    fun tax_stays_out_of_the_items_row() {
        val d = detail(tax = 70.0)
        val row = sumRow(d)
        assertTrue(row.contains(Paper.money(500.0)))
        assertFalse("الضريبة مش في الجدول", row.contains(Paper.money(570.0)))
        // **قرار مينا ٢ يناير ٢٠٢٧**: الضريبة بقت جوّه «اجمالي الفاتورة» (٥٧٠ = ٥٠٠ + ٧٠).
        assertTrue(Paper.accountLines(d).any { it.label.startsWith("اجمالي الفاتورة") && it.value.startsWith("570.00") })
    }
}
