package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **ربح العملاء والأعلى ربحًا** (١ يناير ٢٠٢٧): نفس حساب `invoiceProfitTotal` بالحرف، بس
 * مجموع لكل عميل ولكل فاتورة. الحاكم: مجموع الأرباح في التقريرين = إجمالي ربح المستندات.
 */
class ProfitByCustomerTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-profit", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun sale(s: BackupStore, party: String, item: String, qty: Double, price: Double, cost: Double): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                // اسم العميل الحقيقي — التقرير بيعرض اسمه من جدول الأطراف
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", qty, price, unitCost = cost)),
            ),
        )

    @Test
    fun the_customer_profit_adds_up_to_the_document_profit() {
        val s = bench()
        val a = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "أحمد"))
        val b = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "منى"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))

        sale(s, a, item, 2.0, 100.0, 60.0)  // ربح ٨٠
        sale(s, a, item, 1.0, 100.0, 60.0)  // ربح ٤٠
        sale(s, b, item, 1.0, 100.0, 90.0)  // ربح ١٠

        val rows = s.profitByCustomer("2027-01-01", "2027-01-31")
        assertEquals("عميلين", 2, rows.size)
        assertEquals("الأعلى ربحًا الأول", "أحمد", rows[0].name)
        assertEquals(120.0, rows[0].profit, 0.01)
        // **أحمد عنده فاتورتين** (اللي بيسأل عن العدد ده)، ومنى فاتورة واحدة
        assertEquals(2, rows[0].documents)
        assertEquals(10.0, rows[1].profit, 0.01)
        assertEquals(1, rows[1].documents)

        // **قاعدة المصدر الواحد**: مجموع أرباح العملاء = إجمالي ربح المستندات بالحرف
        assertEquals(
            "مجموع أرباح العملاء لازم يساوي ربح المستندات",
            s.invoiceProfitTotal("2027-01-01", "2027-01-31"),
            rows.sumOf { it.profit },
            0.011,
        )
    }

    @Test
    fun the_invoice_profit_is_ranked_by_profit_not_by_quantity() {
        val s = bench()
        val p = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))

        // كمية كبيرة بربح صغير · كمية صغيرة بربح كبير
        val many = sale(s, p, item, 100.0, 10.0, 9.0)     // ربح ١٠٠
        val few = sale(s, p, item, 1.0, 500.0, 100.0)     // ربح ٤٠٠

        val rows = s.profitByInvoice("2027-01-01", "2027-01-31")
        assertEquals(2, rows.size)
        assertEquals("الفاتورة الأقل كمية والأعلى ربحًا الأول", few, rows[0].id)
        assertEquals(many, rows[1].id)
        assertTrue(rows[0].profit > rows[1].profit)
        assertEquals(
            s.invoiceProfitTotal("2027-01-01", "2027-01-31"),
            rows.sumOf { it.profit },
            0.011,
        )
    }
}
