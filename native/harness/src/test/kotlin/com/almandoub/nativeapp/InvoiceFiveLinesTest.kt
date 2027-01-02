package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **الخمسة سطور** (قرار مينا، ٢ يناير ٢٠٢٧: «الاجمالي شامل الضريبة»).
 *
 * فاتورة ١٢٠٠ + ضريبة ١٦٨ + رصيد سابق ٢٥٠ + مدفوع ٣٠٠ ⇒
 * ٢٥٠ · ١٣٦٨ · ١٦١٨ · ٣٠٠ · ١٣١٨ بنفس الأسماء ونفس الترتيب على الشاشة والورق.
 * الشاشة والورق بيقروا من `Paper.accountLines` — فالتست دي بتحرس المصدر الواحد.
 */
class InvoiceFiveLinesTest {

    private fun store(): BackupStore {
        val path = "/tmp/five-lines.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        return s
    }

    @Test
    fun the_five_lines_carry_the_five_numbers() {
        val s = store()
        val partyId = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل الخمسة"))
        // رصيد سابق ٢٥٠: فاتورة قديمة غير مدفوعة.
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = partyId, partyName = "عميل الخمسة",
                createdAt = "2026-12-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "بضاعة قديمة", unit = null, qty = 1.0, price = 250.0)),
            ),
        )
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = partyId, partyName = "عميل الخمسة",
                createdAt = "2026-12-20T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "بضاعة", unit = null, qty = 1.0, price = 1200.0)),
                paid = 300.0,
                taxRate = 14.0,
            ),
        )
        val d = s.invoiceDetail(id)!!
        assertEquals("رصيد سابق ٢٥٠", 250.0, d.previousBalance, 0.005)
        assertEquals("الفاتورة شاملة الضريبة ١٣٦٨", 1368.0, d.total, 0.005)
        assertEquals("الباقي ١٣١٨", 1318.0, d.balanceAfter, 0.005)

        val lines = Paper.accountLines(d)
        val labels = lines.map { it.label }
        // **الخمسة أسماء بنفس الترتيب** (كلمة الاتجاه («عليكم») جزء من العنوان، فالمقارنة بالبداية).
        val order = listOf("الحساب السابق", "اجمالي الفاتورة", "الاجمالي", "المدفوع", "الحساب الحالي")
        var from = 0
        for (name in order) {
            val at = (from until labels.size).firstOrNull { labels[it].startsWith(name) }
            assertTrue("السطر «$name» موجود وبالترتيب — الموجود: $labels", at != null)
            from = at!! + 1
        }
        // **الخمسة أرقام**، كل واحد على السطر بتاعه.
        fun valueOf(name: String) = lines.first { it.label.startsWith(name) }.value
        // الرقم في أول السطر (رمز العملة بعده من الإعدادات).
        assertTrue("الحساب السابق ٢٥٠", valueOf("الحساب السابق").startsWith("250.00"))
        assertTrue("اجمالي الفاتورة شامل الضريبة ١٣٦٨", valueOf("اجمالي الفاتورة").startsWith("1,368.00"))
        assertTrue("الاجمالي = سابق + فاتورة ١٦١٨", valueOf("الاجمالي").startsWith("1,618.00"))
        assertTrue("المدفوع ٣٠٠", valueOf("المدفوع").startsWith("300.00"))
        assertTrue("الحساب الحالي ١٣١٨", valueOf("الحساب الحالي").startsWith("1,318.00"))

        val ctx = Paper.Ctx(storeName = "محل")
        for (paper in listOf(Paper.printHtml(d, ctx), Paper.thermalHtml(d, ctx), Paper.shareText(d, ctx))) {
            for (n in listOf("1,368.00", "1,618.00", "1,318.00")) {
                assertTrue("الرقم $n على الورق", paper.contains(n))
            }
        }
    }
}
