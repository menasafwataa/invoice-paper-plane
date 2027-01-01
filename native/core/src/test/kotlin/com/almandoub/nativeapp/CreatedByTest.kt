package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **هوية اللي كتب المستند** (١ يناير ٢٠٢٧): بتتكتب على الفاتورة والسند وقت الحفظ، وبترجع
 * مع النسخة — من غيرها فلتر المندوب أعمى.
 */
class CreatedByTest {

    private class Bench(val file: File, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-createdby", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, store)
    }

    private fun str(b: Bench, sql: String): String? =
        b.store.dumpQuery(sql).firstOrNull()?.get(0) as? String

    @Test
    fun invoiceAndVoucherCarryTheWriterAndSurviveTheBackup() {
        val a = bench()
        a.store.currentUserId = "member-7"
        a.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val party = str(a, "SELECT id FROM parties WHERE name = 'عميل'")!!
        val inv = a.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = 100.0)),
            ),
        )
        a.store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party, amount = 50.0, method = "نقدي",
                direction = "in", createdAt = "2027-01-01T12:00:00Z",
            ),
        )
        assertEquals("member-7", str(a, "SELECT created_by FROM invoices WHERE id = '$inv'"))
        assertEquals("member-7", str(a, "SELECT created_by FROM payments LIMIT 1"))

        val out = ByteArrayOutputStream()
        a.store.exportBackup(out)
        val b = bench()
        b.store.importBackup(ByteArrayInputStream(out.toByteArray()))
        assertEquals("الكاتب رجع مع النسخة", "member-7", str(b, "SELECT created_by FROM invoices WHERE id = '$inv'"))
        assertEquals("وسند كمان", "member-7", str(b, "SELECT created_by FROM payments LIMIT 1"))
    }
}
