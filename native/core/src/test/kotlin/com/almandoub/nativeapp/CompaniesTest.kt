package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الشركات** (قرار مينا ١ يناير ٢٠٢٧): كل شركة بياناتها وترقيمها لوحدها. الشركة المزروعة `main`
 * بتاخد كل الصفوف القديمة، وشركة جديدة بتبدأ ترقيمها من ١.
 */
class CompaniesTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-companies", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun party(s: BackupStore, name: String): String =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))

    private fun item(s: BackupStore, name: String): String =
        s.saveItem(BackupStore.ItemDraft(name = name, salePrice = 10.0))

    private fun sale(s: BackupStore, c: String, p: String): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = c, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(p, "صنف", "قطعة", 1.0, 10.0)),
            ),
        )

    @Test
    fun aFreshDatabaseHasTheSeededCompanyAndEverythingIsStamped() {
        val s = bench()
        val list = s.companies()
        assertEquals("شركة واحدة مزروعة", 1, list.size)
        assertEquals(DEFAULT_COMPANY_ID, list.first().id)
        assertEquals("والنشطة هي المزروعة", DEFAULT_COMPANY_ID, s.companyId())

        val c = party(s, "عميل")
        val p = item(s, "صنف")
        val inv = sale(s, c, p)
        assertEquals(DEFAULT_COMPANY_ID, s.dumpQuery("SELECT company_id FROM invoices WHERE id = ?", listOf(inv)).first().first().toString())
        assertEquals(DEFAULT_COMPANY_ID, s.dumpQuery("SELECT company_id FROM parties WHERE id = ?", listOf(c)).first().first().toString())
        assertEquals(DEFAULT_COMPANY_ID, s.dumpQuery("SELECT company_id FROM products WHERE id = ?", listOf(p)).first().first().toString())
    }

    @Test
    fun eachCompanyHasItsOwnNumbering() {
        val s = bench()
        val c = party(s, "عميل")
        val p = item(s, "صنف")
        val first = sale(s, c, p)
        assertEquals("شركة ١: 00001", "00001", s.invoiceNumber(first))
        assertEquals("واللي بعده 00002", "00002", s.nextInvoiceNumber("cash_sale"))

        // شركة تانية
        val (err, id2) = s.addCompany(Role.OWNER, "الفرع التاني", "شارع ٢", "0100")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, id2!!))
        assertEquals("الشركة التانية نشطة", id2, s.companyId())
        assertEquals("ترقيمها بيبدأ من ١", "00001", s.nextInvoiceNumber("cash_sale"))

        val second = sale(s, c, p)
        assertEquals("ومستندها 00001", "00001", s.invoiceNumber(second))
        assertEquals("مش بيتأثر بشركة ١", id2, s.dumpQuery("SELECT company_id FROM invoices WHERE id = ?", listOf(second)).first().first().toString())

        // رجوع لشركة ١: الترقيم مكمّل من مكانه
        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals("شركة ١ عند 00002", "00002", s.nextInvoiceNumber("cash_sale"))
    }

    @Test
    fun aCompanyWithDocumentsCannotBeRemovedAndTheLastOneNever() {
        val s = bench()
        val c = party(s, "عميل")
        val p = item(s, "صنف")
        sale(s, c, p)

        val (_, emptyId) = s.addCompany(Role.OWNER, "فاضية", "", "")
        assertNotNull(emptyId)
        // الفاضية تتشال
        assertNull(s.removeCompany(Role.OWNER, emptyId!!))
        assertEquals("فضلت واحدة", 1, s.companies().size)
        // واللي عليها مستندات ما تتشالش
        assertTrue(s.removeCompany(Role.OWNER, DEFAULT_COMPANY_ID)!!.contains("ما ينفعش"))
        // والوحيدة ما تتشالش
        assertTrue(s.removeCompany(Role.OWNER, DEFAULT_COMPANY_ID) != null)
    }

    @Test
    fun onlyTheOwnerOrManagerManagesCompanies() {
        val s = bench()
        assertEquals("الشركات لصاحب الحساب والمدير بس.", s.addCompany(Role.REP, "شركة", "", "").first)
        assertEquals("الشركات لصاحب الحساب والمدير بس.", s.setCompany(Role.REP, DEFAULT_COMPANY_ID))
        assertEquals("الشركات لصاحب الحساب والمدير بس.", s.removeCompany(Role.REP, DEFAULT_COMPANY_ID))
        assertEquals("الشركة مش موجودة.", s.setCompany(Role.OWNER, "مش-موجودة"))
    }

    @Test
    fun companiesTravelWithTheBackup() {
        val s = bench()
        val (_, id2) = s.addCompany(Role.OWNER, "شركة النسخة", "عنوان", "0100")
        assertNotNull(id2)
        // **النسخة مضغوطة (gzip)** — فالدليل الحقيقي هو استعادة الملف في قاعدة تانية.
        val out = java.io.ByteArrayOutputStream()
        s.exportBackup(out)
        val target = bench()
        target.importBackup(java.io.ByteArrayInputStream(out.toByteArray()))
        val names = target.companies().map { it.name }
        assertTrue("الشركة رجعت مع النسخة: $names", names.contains("شركة النسخة"))
        assertEquals("والشركة المزروعة زي ما هي", 2, target.companies().size)
    }
}
