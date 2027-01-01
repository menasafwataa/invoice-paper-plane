package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **رقمين مختلفين عن قصد** (مراجعة ١ يناير): `countInvoices` للشاشات (المحتفظ بيه + الشركة +
 * نطاق المندوب)، و`countAllInvoicesRaw` للتشخيص (إجمالي القاعدة).
 */
class InvoiceCountSplitTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-countsplit", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun sale(s: BackupStore, party: String, item: String, total: Double, day: String): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, total)),
            ),
        )

    @Test
    fun the_diagnostic_total_is_the_whole_database_not_the_visible_list() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        sale(s, party, item, 100.0, "2027-01-01")

        // شركة تانية فيها فاتورة — الشاشة ما بتشوفهاش، التشخيص بيشوفها
        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        val p2 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))
        val i2 = s.saveItem(BackupStore.ItemDraft(name = "صنف ٢", salePrice = 50.0))
        sale(s, p2, i2, 50.0, "2027-01-01")

        assertEquals("الشاشة: فواتير الشركة النشطة", 1, s.countInvoices())
        assertEquals("التشخيص: إجمالي القاعدة", 2, s.countAllInvoicesRaw())
    }
}
