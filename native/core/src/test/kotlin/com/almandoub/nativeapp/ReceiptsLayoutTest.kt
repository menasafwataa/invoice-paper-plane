package com.almandoub.nativeapp

import com.almandoub.nativeapp.printing.ReceiptDoc
import com.almandoub.nativeapp.printing.Receipts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **ورق الإيصال الحراري ٨٠ مم** — ترتيب السطور وسطور الكشف والتقرير.
 *
 * السطور بتتقارن بالاسم بالحرف: أسماء السطور المطبوعة ما بتتغيّرش، اللي بيتغيّر هو مكانها.
 */
class ReceiptsLayoutTest {

    private fun invoice(): BackupStore.InvoiceDetail = BackupStore.InvoiceDetail(
        id = "inv-1", number = "L-CS-16730", type = "credit_sale", partyId = "p1", partyName = "بيت الراوي",
        createdAt = "2026-12-28T10:00:00+02:00", subtotal = 520.0, discount = 0.0, extraCharges = 0.0,
        total = 520.0, paidStored = 0.0, paidShown = 0.0, remaining = 520.0, effectSide = "customer",
        effect = 520.0, notes = null,
        lines = listOf(
            BackupStore.Line(productName = "شاي العروسة", unit = "كرتونة", qty = 10.0, price = 30.0, total = 300.0),
            BackupStore.Line(productName = "سكر", unit = "شيكارة", qty = 4.0, price = 55.0, total = 220.0),
        ),
        linesTotal = 520.0, partyBalance = 520.0, partyBalanceNote = null, kept = true, linesCount = 2,
        linesSum = 520.0, previousBalance = 0.0, balanceAfter = 520.0, balanceBlockJson = null,
        paidParts = emptyList(), refInvoiceId = null, refundCash = 0.0, extraChargesRaw = null, overpaid = 0.0,
    )

    private fun statement(tax: Double = 0.0): BackupStore.Statement = BackupStore.Statement(
        id = "p1", name = "بيت الراوي", phone = "01111111111", kind = "customer",
        opening = 100.0,
        rows = listOf(
            BackupStore.StatementRow(
                date = "2026-12-28", label = "فاتورة بيع آجل", number = "L-CS-16730",
                amount = 500.0, effect = 500.0, running = 600.0, isVoucher = false, invoiceId = "inv-1",
            ),
        ),
        closing = 300.0, invoiceCount = 1, voucherCount = 0,
        debit = 500.0, credit = 200.0, taxTotal = tax,
    )

    private fun text(block: ReceiptDoc.Block): String = when (block) {
        is ReceiptDoc.Block.Title -> block.text
        is ReceiptDoc.Block.Meta -> block.text
        is ReceiptDoc.Block.Line -> block.text
        is ReceiptDoc.Block.Kv -> block.label
        is ReceiptDoc.Block.Item -> block.name
        is ReceiptDoc.Block.Movement -> block.label
        else -> ""
    }

    /**
     * **إجمالي الكمية تحت رقم الفاتورة على طول** (قرار مينا ٢٥ ديسمبر: «كل فاتورة تطلع رقمها
     * وتحته إجمالي الكمية») — مش بعد جدول البنود زي ما كان.
     */
    @Test
    fun total_quantity_comes_right_under_the_invoice_number() {
        val doc = Receipts.invoice(invoice(), "محل مينا")
        val texts = doc.blocks.map { text(it) }
        val number = texts.indexOfFirst { it.startsWith("فاتورة L-CS-16730") }
        val qty = texts.indexOfFirst { it.startsWith("إجمالي الكمية") }
        val firstItem = doc.blocks.indexOfFirst { it is ReceiptDoc.Block.Item }

        assertTrue("سطر رقم الفاتورة مش موجود", number >= 0)
        assertEquals("إجمالي الكمية لازم يبقى السطر اللي بعد رقم الفاتورة", number + 1, qty)
        assertTrue("إجمالي الكمية لازم يبقى فوق البنود", qty < firstItem)
        assertEquals("إجمالي الكمية: 14", texts[qty])
    }

    /**
     * **الكشف الحراري فيه سطور الفترة** — بنفس كلمات كشف A4 بالحرف (مدين · دائن · صافي · ضريبة).
     * قبل كده كان الافتتاحي والحركات والرصيد الحالي بس، فالورقة كانت بأرقام أقل من الشاشة.
     */
    @Test
    fun statement_carries_the_period_lines_and_the_tax() {
        val doc = Receipts.statement(statement(tax = 70.0), "محل مينا")
        val kv = doc.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()

        assertEquals(
            listOf(
                "الرصيد الافتتاحي",
                "ضريبة القيمة المضافة",
                "إجمالي مدين (الفترة)",
                "إجمالي دائن (الفترة)",
                "الصافي (الفترة)",
                "الرصيد الحالي",
            ),
            kv.map { it.label },
        )
        assertEquals(Paper.money(70.0), kv.first { it.label == "ضريبة القيمة المضافة" }.value)
        assertEquals(Paper.money(500.0), kv.first { it.label == "إجمالي مدين (الفترة)" }.value)
        assertEquals(Paper.money(200.0), kv.first { it.label == "إجمالي دائن (الفترة)" }.value)
        assertEquals("الصافي = مدين − دائن", Paper.money(300.0), kv.first { it.label == "الصافي (الفترة)" }.value)
    }

    /** **من غير ضريبة مفيش سطر ضريبة** — نفس قاعدة A4 بالحرف. */
    @Test
    fun statement_without_tax_has_no_tax_line() {
        val doc = Receipts.statement(statement(tax = 0.0), "محل مينا")
        val labels = doc.blocks.filterIsInstance<ReceiptDoc.Block.Kv>().map { it.label }
        assertTrue(labels.none { it.contains("ضريبة") })
        assertTrue(labels.contains("إجمالي مدين (الفترة)"))
        assertTrue(labels.contains("الصافي (الفترة)"))
    }

    /** **التقرير على الحراري**: العنوان والفترة والملخص وكل جدول بعنوانه وصفوفه. */
    @Test
    fun report_prints_the_same_lines_as_the_screen() {
        val sheet = Reports.Sheet(
            kind = Reports.Kind.INVOICES,
            title = Reports.Kind.INVOICES.title,
            from = "2026-12-01",
            to = "2026-12-31",
            printedAt = "31-12-2026",
            summary = listOf(Reports.Line("عدد الفواتير", "12"), Reports.Line("الإجمالي", "6,240.00 ج.م", strong = true)),
            blocks = listOf(
                Reports.Block(
                    title = "الفواتير",
                    headers = listOf("التاريخ", "الفاتورة", "الإجمالي"),
                    rows = listOf(listOf("28-12-2026", "L-CS-16730", "520.00 ج.م")),
                )
            ),
            note = "",
        )
        val doc = Receipts.report(sheet, "محل مينا", "01000000000")
        val texts = doc.blocks.map { text(it) }

        assertTrue(texts.contains(Reports.Kind.INVOICES.title))
        assertTrue(texts.contains(sheet.period))
        val kv = doc.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
        assertEquals(listOf("عدد الفواتير", "الإجمالي"), kv.map { it.label })
        assertEquals("6,240.00 ج.م", kv.last().value)
        assertTrue("عنوان الجدول", texts.contains("الفواتير"))
        assertTrue("صف الجدول", texts.any { it.contains("L-CS-16730") })
    }
}
