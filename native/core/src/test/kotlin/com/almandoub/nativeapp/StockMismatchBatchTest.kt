package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **التشخيص: آخر حركة لكل صنف على دفعة واحدة** (مراجعة ١ يناير).
 *
 * `stockMismatches` كانت بتنادي استعلامين لكل صف — ٤١ استعلام على خيط الواجهة لـ٢٠ صنف.
 * بقت استعلامين للصفحة كلها، والنتيجة لازم تفضل هي هي: آخر حركة لكل صنف، والأحدث بيفوز.
 */
class StockMismatchBatchTest {

    private fun bench(): Pair<BackupStore, Connection> {
        val file = File.createTempFile("almandoub-stockbatch", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store to conn
    }

    private fun purchase(s: BackupStore, supplier: String, item: String, day: String) {
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase", partyId = supplier, partyName = "مورد",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 10.0)),
            ),
        )
    }

    @Test
    fun every_product_on_the_page_gets_its_last_movement() {
        val (s, _) = bench()
        val supplier = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد"))
        val ids = (1..20).map { i ->
            val id = s.saveItem(BackupStore.ItemDraft(name = "صنف $i", salePrice = 100.0))
            purchase(s, supplier, id, "2027-01-%02d".format(i))
            id
        }

        val rows = s.stockMismatches(20)
        assertEquals("الصفحة كلها", 20, rows.size)
        for (r in rows) {
            assertNotNull("آخر حركة للصنف ${r.name}", r.lastMoveAt)
            assertTrue("ونوعها مكتوب", !r.lastMoveLabel.isNullOrBlank())
        }
        assertTrue("كل الأصناف ظاهرة", ids.toSet().containsAll(rows.map { it.id }))
    }

    @Test
    fun a_stock_count_after_the_invoice_is_the_last_movement() {
        val (s, conn) = bench()
        val supplier = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        purchase(s, supplier, item, "2027-01-05")

        // جرد بعد الفاتورة — هو آخر حركة
        s.applyCount(listOf(BackupStore.CountLine(item, 3.0)), "2027-01-09T10:00:00Z")
        // **فرق حقيقي** بين المخزّن والمحسوب: التقرير بيعرض الأصناف اللي عليها فرق بس
        conn.createStatement().use { st ->
            st.executeUpdate("UPDATE products SET qty = 9 WHERE id = '$item'")
        }

        val row = s.stockMismatches(20).firstOrNull { it.id == item }
        assertNotNull(row)
        assertEquals("الجرد هو آخر حركة", "جرد", row!!.lastMoveLabel)
    }
}
