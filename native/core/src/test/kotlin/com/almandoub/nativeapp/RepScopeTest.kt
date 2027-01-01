package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **عيب ١١ (١ يناير ٢٠٢٧)**: المندوب كان بيشوف فواتير غيره في القايمة ويقرا أرقامها.
 * القاعدة: `rep_id` فاضي = ظاهر للكل · ليه مندوب = لصاحبه والمالك/المدير بس.
 */
class RepScopeTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-repscope", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun sale(s: BackupStore, c: String, rep: String?, total: Double): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = c, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(null, "صنف", "قطعة", 1.0, total)),
                repId = rep, repName = rep?.let { "مندوب" },
            ),
        )

    @Test
    fun aRepSeesOnlyHisOwnAndUnassignedInvoices() {
        val s = bench()
        val c = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val mine = sale(s, c, "rep-1", 100.0)
        val his = sale(s, c, "rep-2", 200.0)
        val imported = sale(s, c, null, 300.0)

        // من غير فلتر: الكل
        s.repScope = RepScope(false, null)
        assertEquals(3, s.countInvoices())

        // مندوب ١
        s.repScope = RepScope(true, "rep-1")
        val page = s.pageInvoices(0, 50)
        assertEquals("فاتورته + المستورد", 2, page.size)
        assertEquals("وفاتورة زميله مش موجودة", false, page.any { it.id == his })
        assertEquals("وعدّاد الفلتر كمان", 2, s.countInvoicesFiltered(BackupStore.InvoiceFilter()))
        // والبحث بالاسم ما يخرّجش فاتورة زميله
        assertEquals(2, s.pageInvoices(0, 50, "عميل").size)

        // والمالك بيشوف الكل
        s.repScope = RepScope(false, "owner")
        assertEquals(3, s.countInvoices())
        assertEquals(true, s.pageInvoices(0, 50).any { it.id == his })
        assertEquals(true, s.pageInvoices(0, 50).any { it.id == mine })
    }
}
