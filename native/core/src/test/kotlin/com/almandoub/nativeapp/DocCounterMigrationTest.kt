package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **عدّاد الترقيم بينتقل لشركة `main`** (١ يناير ٢٠٢٧).
 *
 * المفتاح بقى `doc_counter:<company>`. من غير الترحيل، شركة `main` بتبدأ من `MAX(number_tail)` —
 * ولو آخر فاتورة اتحذفت الرقم يرجع يتكرر، وده اللي العدّاد موجود عشانه.
 */
class DocCounterMigrationTest {

    private fun bench(): Pair<BackupStore, Connection> {
        val file = File.createTempFile("almandoub-doccounter", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store to conn
    }

    private fun sale(s: BackupStore, party: String, item: String, total: Double): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, total)),
            ),
        )

    @Test
    fun a_deleted_last_invoice_never_gives_its_number_back() {
        val (s, _) = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        sale(s, party, item, 100.0)
        val second = sale(s, party, item, 200.0)
        assertEquals("00002", s.invoiceNumber(second))

        s.deleteInvoice(second)
        assertEquals("الرقم الممسوح ما يرجعش", "00003", s.nextInvoiceNumber("credit_sale"))
    }

    @Test
    fun the_old_counter_is_copied_to_main_once() {
        val (s, conn) = bench()
        conn.createStatement().use { st ->
            st.executeUpdate("INSERT OR REPLACE INTO meta(key, value) VALUES('doc_counter','7')")
            st.executeUpdate("DELETE FROM meta WHERE key = 'doc_counter:main'")
        }
        s.ensureAdditions()

        assertEquals("العدّاد القديم اتنقل", "7",
            s.dumpQuery("SELECT value FROM meta WHERE key = 'doc_counter:main'").firstOrNull()?.firstOrNull() as? String)
        assertEquals("والفاتورة الجاية بعده", "00008", s.nextInvoiceNumber("credit_sale"))
    }
}
