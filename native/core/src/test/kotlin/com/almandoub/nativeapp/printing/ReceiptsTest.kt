package com.almandoub.nativeapp.printing

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Paper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الورقة بتقرا من نفس الأرقام**: الخمسة سطور اللي في الإيصال هي `Paper.accountLines` بالحرف —
 * نفس الاسم ونفس الترتيب ونفس القيمة. مفيش سطر سادس، ومفيش «الباقي» على فاتورة ليها طرف.
 */
class ReceiptsTest {

    private fun detail(
        partyId: String? = "p1",
        type: String = "credit_sale",
        total: Double = 250.0,
        previous: Double = 1000.0,
        after: Double = 1250.0,
        remaining: Double? = 1250.0,
    ) = BackupStore.InvoiceDetail(
        id = "inv-1",
        number = "L-CS-0001",
        type = type,
        partyId = partyId,
        partyName = "بيت الرحمة",
        createdAt = "2027-01-01T10:15:00+02:00",
        subtotal = total,
        discount = 0.0,
        extraCharges = 0.0,
        total = total,
        paidStored = 0.0,
        paidShown = 0.0,
        remaining = remaining,
        effectSide = "customer",
        effect = total,
        notes = null,
        lines = listOf(
            BackupStore.Line(productName = "سكر", unit = "كيس", qty = 2.0, price = 100.0, total = 200.0),
            BackupStore.Line(productName = "شاي", unit = "علبة", qty = 1.0, price = 50.0, total = 50.0),
        ),
        linesTotal = total,
        partyBalance = after,
        partyBalanceNote = null,
        kept = true,
        linesCount = 2,
        linesSum = total,
        previousBalance = previous,
        balanceAfter = after,
        balanceBlockJson = null,
        paidParts = emptyList(),
        refInvoiceId = null,
        refundCash = 0.0,
        extraChargesRaw = null,
        overpaid = 0.0,
    )

    @Test
    fun invoice_carries_the_five_account_lines_in_order() {
        val d = detail()
        val doc = Receipts.invoice(d, "محل الاختبار", "01000000000")
        val kvs = doc.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
        val expected = Paper.accountLines(d)

        assertEquals("خمسة سطور بس", 5, kvs.size)
        for (i in expected.indices) {
            assertEquals(expected[i].label, kvs[i].label)
            assertEquals(expected[i].value, kvs[i].value)
        }
        assertTrue(kvs[0].label.startsWith("الحساب السابق"))
        // الأرقام بقت بتيجي من Paper.money ومعاها رمز العملة (Currency)، فبنقارن الرقم نفسه
        assertTrue(kvs[0].value.startsWith("1,000.00"))
        assertTrue(kvs[4].value.startsWith("1,250.00"))
        assertFalse("الورق مش بيطبع «الباقي»", doc.blocks.any { it is ReceiptDoc.Block.Kv && it.label == "الباقي" })
    }

    /** فاتورة بلا طرف: تلات سطور بلا «حساب سابق» صفر. */
    @Test
    fun invoice_without_party_has_three_lines() {
        val d = detail(partyId = null, type = "cash_sale", total = 80.0, previous = 0.0, after = 0.0, remaining = 0.0)
        val kvs = Receipts.invoice(d, "محل").blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
        assertEquals(3, kvs.size)
        assertEquals("اجمالي الفاتورة", kvs[0].label)
        assertEquals("الباقي", kvs[2].label)
    }

    @Test
    fun invoice_items_and_logo_and_cut() {
        val doc = Receipts.invoice(detail(), "محل", "01000000000", logo = true)
        assertTrue(doc.blocks.first() is ReceiptDoc.Block.Logo)
        val items = doc.blocks.filterIsInstance<ReceiptDoc.Block.Item>()
        assertEquals(2, items.size)
        assertEquals("سكر", items[0].name)
        assertEquals("2", items[0].qty)
        assertTrue(items[0].price.startsWith("100.00"))
        assertTrue(items[0].total.startsWith("200.00"))
        assertTrue(doc.blocks.last() is ReceiptDoc.Block.Cut)
        assertTrue("الورقة فيها عربي", doc.hasArabic())

        val noLogo = Receipts.invoice(detail(), "محل", "", logo = false)
        assertFalse(noLogo.blocks.first() is ReceiptDoc.Block.Logo)
    }

    @Test
    fun voucher_and_statement_build_their_rows() {
        val v = BackupStore.Voucher(
            id = "v1",
            number = "L-CR-0007",
            partyType = "customer",
            partyId = "p1",
            partyName = "بيت الرحمة",
            amount = 300.0,
            method = "نقدي",
            direction = "in",
            invoiceId = null,
            createdAt = "2027-01-01T09:00:00+02:00",
        )
        val vDoc = Receipts.voucher(v, "محل")
        assertTrue(vDoc.blocks.any { it is ReceiptDoc.Block.Kv && it.label == "المبلغ" && it.value.startsWith("300.00") })
        assertTrue(vDoc.blocks.any { it is ReceiptDoc.Block.Meta && it.text.contains("L-CR-0007") })

        val st = BackupStore.Statement(
            id = "p1",
            name = "بيت الرحمة",
            phone = null,
            kind = "customer",
            opening = 500.0,
            rows = listOf(
                BackupStore.StatementRow("2027-01-01", "فاتورة", "L-CS-0001", 250.0, 250.0, 750.0, false, "inv-1"),
                BackupStore.StatementRow("2027-01-01", "سند", "L-CR-0007", 300.0, -300.0, 450.0, true, null),
            ),
            closing = 450.0,
            invoiceCount = 1,
            voucherCount = 1,
        )
        val sDoc = Receipts.statement(st, "محل")
        val moves = sDoc.blocks.filterIsInstance<ReceiptDoc.Block.Movement>()
        assertEquals(2, moves.size)
        assertEquals("L-CS-0001", moves[0].number)
        assertTrue(moves[0].balance.startsWith("750.00"))
        assertEquals("سند", moves[1].label)
        assertTrue(moves[1].amount.startsWith("-300.00"))
        assertTrue(sDoc.blocks.any { it is ReceiptDoc.Block.Kv && it.label == "الرصيد الحالي" && it.value.startsWith("450.00") })
    }

    @Test
    fun test_print_has_arabic_digits_and_the_five_lines() {
        val doc = Receipts.test("محل الاختبار")
        val kvs = doc.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
        assertEquals(5, kvs.size)
        assertTrue(doc.blocks.any { it is ReceiptDoc.Block.Line && it.text.contains("١٢٣٤٥٦٧٨٩٠") })
    }
}
