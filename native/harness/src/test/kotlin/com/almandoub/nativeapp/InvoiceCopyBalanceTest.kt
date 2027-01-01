package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **نسخ فاتورة مدفوعة جزئيًا ما بيرصّعش رصيد الطرف (#54)**.
 *
 * العيب: النسخة كانت بتورّث «المدفوع» من الأصل. المستند الجديد بيتسجل مدفوع من غير أي سند،
 * فرصيد الطرف بينقص بمبلغ ما دخلش خزنة أصلًا. النسخة لازم تكون مستند جديد **غير مدفوع**،
 * ورصيد الطرف يتحرك بقيمة الفاتورة الجديدة بس.
 */
class InvoiceCopyBalanceTest {

    private fun open(): BackupStore {
        val path = "/tmp/invoice-copy-balance.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store
    }

    private fun draft(pid: String, paid: Double) = BackupStore.InvoiceDraft(
        type = "credit_sale",
        partyId = pid,
        partyName = "عميل",
        createdAt = "2026-12-20T10:00:00Z",
        lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 100.0)),
        paid = paid,
        paymentRecorded = true,
    )

    @Test
    fun copying_a_partly_paid_invoice_does_not_touch_the_balance_with_its_paid_amount() {
        val store = open()
        val pid = store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val original = store.saveInvoice(draft(pid, 40.0))
        val afterOriginal = store.partyBalanceOf(pid)
        assertEquals("الأصل: ١٠٠ إجمالي − ٤٠ مدفوع = ٦٠ على العميل", 60.0, Money.round2(afterOriginal), 0.01)

        // النسخة زي ما الشاشة بتبعتها بعد الإصلاح: نفس البنود والطرف، ومدفوع صفر
        val copy = store.saveInvoice(draft(pid, 0.0))
        val afterCopy = store.partyBalanceOf(pid)
        assertEquals("النسخة مستند جديد: الرصيد زاد بقيمتها كاملة (١٠٠) وبس", 100.0, Money.round2(afterCopy - afterOriginal), 0.01)
        assertEquals("مستند جديد برقم جديد", true, store.invoiceDetail(copy)!!.number != store.invoiceDetail(original)!!.number)
        assertEquals("النسخة مسجلة مدفوع صفر", 0.0, store.invoiceDetail(copy)!!.paidStored, 0.0)
        // الأصل ما اتغيّرش
        assertEquals("الأصل زي ما هو", 40.0, store.invoiceDetail(original)!!.paidStored, 0.0)
    }
}
