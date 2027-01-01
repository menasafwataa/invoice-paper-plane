package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الضريبة اتشالت من البرنامج** (قرار مينا، ١٩ ديسمبر ٢٠٢٦: «لا احنا نشيلها خالص الضريبه»).
 *
 * اللي التست ده بيحرسه:
 * - مفيش سطر ضريبة على أي ورقة (فاتورة · حراري · مشاركة · كشف حساب)، حتى على مستند قديم
 *   متسجّلة عليه ضريبة.
 * - **الأرقام المحفوظة ما بتتغيّرش**: «اجمالي الفاتورة» هو إجمالي المستند المخزّن زي ما هو،
 *   والسطور الخمسة بتقفل على بعضها بالقرش.
 * - تقرير الضريبة مش موجود في قايمة التقارير أصلًا.
 * - ورقة الفاتورة A4 ليها مقاس وهوامش، ورؤوس الأعمدة بتتكرر على كل صفحة.
 */
class TaxRemovedTest {

    /** فاتورة قديمة: بنود ٩٠٠ + ضريبة ١٢٦ = إجمالي مخزّن ١٠٢٦، والسابق ١٠٠ والمدفوع ٢٠٠. */
    private fun invoiceWithStoredTax(): BackupStore.InvoiceDetail = BackupStore.InvoiceDetail(
        id = "inv-tax-0001",
        number = "L-CR-16730",
        type = "credit_sale",
        partyId = "p1",
        partyName = "بيت الراوي",
        createdAt = "2026-12-15T10:00:00+02:00",
        subtotal = 900.0,
        discount = 0.0,
        extraCharges = 0.0,
        total = 1026.0,
        paidStored = 200.0,
        paidShown = 200.0,
        remaining = 826.0,
        effectSide = "customer",
        effect = 1026.0,
        notes = null,
        lines = listOf(
            BackupStore.Line(productName = "بضاعة", unit = "كرتونة", qty = 1.0, price = 900.0, total = 900.0, productId = "p1"),
        ),
        linesTotal = 900.0,
        partyBalance = 926.0,
        partyBalanceNote = null,
        kept = true,
        linesCount = 1,
        linesSum = 900.0,
        previousBalance = 100.0,
        balanceAfter = 926.0,
        balanceBlockJson = null,
        paidParts = listOf(BackupStore.PaidPart("نقدي", 200.0)),
        refInvoiceId = null,
        refundCash = 0.0,
        extraChargesRaw = null,
        overpaid = 0.0,
        taxRate = 14.0,
        taxAmount = 126.0,
    )

    private fun statement(withTax: Boolean): BackupStore.Statement = BackupStore.Statement(
        id = "p1",
        name = "بيت الراوي",
        phone = null,
        kind = "customer",
        opening = 100.0,
        rows = listOf(
            BackupStore.StatementRow(
                date = "2026-12-15", label = "فاتورة بيع آجل", number = "L-CR-16730",
                amount = 1026.0, effect = 1026.0, running = 1126.0, isVoucher = false, invoiceId = "inv-tax-0001",
            ),
        ),
        closing = 1126.0,
        invoiceCount = 1,
        voucherCount = 0,
        debit = 1026.0,
        credit = 0.0,
        taxTotal = if (withTax) 126.0 else 0.0,
    )

    private fun ctx() = Paper.Ctx("محل مينا", "01000000000")

    @Test
    fun no_tax_line_on_any_paper_even_on_an_old_document_that_carries_tax() {
        val d = invoiceWithStoredTax()
        val lines = Paper.accountLines(d)
        assertFalse(
            "مفيش سطر ضريبة على الورق: " + lines.map { it.label },
            lines.any { it.label.contains("ضريبة") },
        )
        assertFalse(Paper.printHtml(d, ctx()).contains("ضريبة"))
        assertFalse(Paper.thermalHtml(d, ctx()).contains("ضريبة"))
        assertFalse(Paper.shareText(d, ctx()).contains("ضريبة"))
        assertFalse(Paper.statementHtml(statement(withTax = true), ctx()).contains("ضريبة"))
    }

    @Test
    fun the_five_lines_still_close_and_the_stored_total_is_untouched() {
        val d = invoiceWithStoredTax()
        val v = Paper.accountLines(d).associate { it.label to it.value }
        // **الإجمالي المخزّن زي ما هو** — الضريبة جواه، ومفيش سطر زيادة يفسّره.
        assertEquals(Paper.money(1026.0), v["اجمالي الفاتورة"])
        assertEquals(Paper.money(100.0), v["الحساب السابق (عليكم)"])
        assertEquals(Paper.money(1126.0), v["الاجمالي"])
        assertEquals(Paper.money(200.0), v["المدفوع"])
        assertEquals(Paper.money(926.0), v["الحساب الحالي (عليكم)"])
        // **السطور بتقفل**: السابق + الإجمالي − المدفوع = الحالي (100 + 1026 − 200 = 926)
        assertEquals(
            "السطور الخمسة بتقفل على بعضها",
            926.0,
            Money.round2(100.0 + 1026.0 - 200.0),
            0.005,
        )
    }

    @Test
    fun the_tax_report_is_gone_from_the_report_list() {
        assertTrue(
            "مفيش تقرير ضريبة في القايمة",
            Reports.Kind.values().none { it.name == "TAX" || it.title.contains("ضريبة") },
        )
    }

    @Test
    fun the_a4_invoice_has_a_page_size_and_margins() {
        val html = Paper.printHtml(invoiceWithStoredTax(), ctx())
        assertTrue("مقاس الورقة ١٢ مم A4", html.contains("@page { size: A4; margin: 12mm; }"))
    }

    @Test
    fun table_headers_repeat_on_every_page() {
        val invoice = Paper.printHtml(invoiceWithStoredTax(), ctx())
        assertTrue("رؤوس أعمدة الفاتورة", invoice.contains("<thead>") && invoice.contains("<tbody>"))
        assertTrue("السطر ما بيتقسمش بين صفحتين", invoice.contains("tr { page-break-inside: avoid; }"))

        val report = Reports.html(
            Reports.Sheet(
                kind = Reports.Kind.INVOICES,
                title = "الفواتير حسب المدة",
                from = "2026-12-01",
                to = "2026-12-31",
                printedAt = "٣١-١٢-٢٠٢٦ ١٢:٠٠",
                summary = listOf(Reports.Line("عدد المستندات", "1")),
                blocks = listOf(
                    Reports.Block(
                        title = "الفواتير",
                        headers = listOf("الرقم", "التاريخ", "الطرف", "الإجمالي"),
                        rows = listOf(listOf("L-CR-16730", "١٥-١٢-٢٠٢٦", "بيت الراوي", "1,026.00")),
                    ),
                ),
                note = "",
            ),
            store = "محل مينا",
            thermal = false,
        )
        assertTrue("رؤوس أعمدة التقرير", report.contains("<thead><tr>") && report.contains("<tbody>"))
        assertTrue("السطر ما بيتقسمش بين صفحتين", report.contains("tr{page-break-inside:avoid}"))
    }
}
