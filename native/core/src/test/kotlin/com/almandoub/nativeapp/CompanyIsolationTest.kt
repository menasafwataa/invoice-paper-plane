package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **عزل الشركات** (قرار مينا ١ يناير ٢٠٢٧): كل قايمة وعدّ وجمع بيفلتر بالشركة النشطة **قبل**
 * الجمع. شركة تانية نشطة = ما تشوفش صف واحد من غيرها، والأرقام كلها بتخصها لوحدها.
 */
class CompanyIsolationTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-isolation", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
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
    fun eachCompanySeesOnlyItsOwnRowsAndNumbers() {
        val s = bench()

        // ---- شركة ١
        val aParty = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل شركة ١"))
        val aItem = s.saveItem(BackupStore.ItemDraft(name = "صنف شركة ١", salePrice = 100.0))
        val aInv = sale(s, aParty, aItem, 100.0)
        assertEquals("00001", s.invoiceNumber(aInv))
        assertEquals(1, s.countInvoices())

        // ---- شركة ٢
        val (err, co2) = s.addCompany(Role.OWNER, "الشركة التانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))

        assertEquals("شركة ٢ فاضية: مفيش فواتير", 0, s.countInvoices())
        assertEquals("مفيش أصناف", 0, s.countItems())
        assertEquals("مفيش أطراف", 0, s.partiesPage(0, 50, "customer").size)
        assertEquals("مفيش سندات", 0, s.countVouchers())
        assertEquals("مفيش قوايم أسعار", 0, s.priceLists().size)
        assertEquals("الإجماليات صفر", 0.0, s.totals("2027-01-01", "2027-01-31").sales, 0.001)
        assertEquals("والمصروفات صفر", 0.0, s.expenseTotal("2027-01-01", "2027-01-31"), 0.001)

        // بيانات شركة ٢
        val bParty = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل شركة ٢"))
        val bItem = s.saveItem(BackupStore.ItemDraft(name = "صنف شركة ٢", salePrice = 50.0))
        val bInv = sale(s, bParty, bItem, 50.0)
        assertEquals("ترقيم شركة ٢ من الأول", "00001", s.invoiceNumber(bInv))
        assertEquals(1, s.countInvoices())
        assertEquals(1, s.countItems())
        assertEquals("عميل شركة ٢", s.partiesPage(0, 50, "customer").single().name)
        assertEquals("صنف شركة ٢", s.itemsPage(0, 50).single().name)
        assertEquals("إجمالي شركة ٢", 50.0, s.totals("2027-01-01", "2027-01-31").sales, 0.001)
        assertEquals("والبحث ما بيلاقيش شركة ١", 0,
            s.pageInvoices(0, 50, "عميل شركة ١").size)

        // ---- رجوع لشركة ١
        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals(1, s.countInvoices())
        assertEquals("00002", s.nextInvoiceNumber("credit_sale"))
        assertEquals("عميل شركة ١", s.partiesPage(0, 50, "customer").single().name)
        println("DEBUG2 raw=" + s.dumpQuery("SELECT COALESCE(SUM(total),0) FROM invoices WHERE COALESCE(kept,1)=1 AND cairo_day>='2027-01-01' AND cairo_day<='2027-01-31' AND COALESCE(company_id,'main')='main'"))
        assertEquals("إجمالي شركة ١", 100.0, s.totals("2027-01-01", "2027-01-31").sales, 0.001)
        assertEquals("وبحث شركة ٢ ما بيلاقيش حاجة", 0, s.pageInvoices(0, 50, "عميل شركة ٢").size)
        assertTrue("فاتورة شركة ٢ مش في قايمة شركة ١",
            s.pageInvoices(0, 50).none { it.id == bInv })
    }
}
