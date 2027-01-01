package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/** **ترقيم المستندات**: رقم بلا بادئة، عدّاد واحد لكل الأنواع، وما يرجعش لورا بعد الحذف. */
class NumberingTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-number", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    private fun save(s: BackupStore, type: String): String {
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = type, partyId = null, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 100.0)),
            ),
        )
        return s.dumpQuery("SELECT number FROM invoices WHERE id = ?", listOf(id)).first()[0] as String
    }

    @Test
    fun numbersAreBareAndSharedAcrossTypes() {
        val s = bench()
        assertEquals("00001", save(s, "credit_sale"))
        assertEquals("00002", save(s, "cash_sale"))
        assertEquals("00003", save(s, "purchase"))
        assertTrue("مفيش بادئة", save(s, "credit_sale").all { it.isDigit() })
    }

    @Test
    fun deletingTheLastDocumentDoesNotRewindTheCounter() {
        val s = bench()
        save(s, "credit_sale")
        val second = s.dumpQuery("SELECT id FROM invoices ORDER BY number_tail DESC LIMIT 1").first()[0] as String
        assertEquals("00002", save(s, "credit_sale"))
        assertEquals(null, s.deleteInvoice(second))
        assertEquals("بعد حذف ٠٠٠٠٢ — الرقم اللي بعده ٠٠٠٠٣ مش ٠٠٠٠٢", "00003", save(s, "credit_sale"))
    }
}
