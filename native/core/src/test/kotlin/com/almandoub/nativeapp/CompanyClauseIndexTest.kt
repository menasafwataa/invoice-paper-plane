package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **فلتر الشركة على الفهرس · عدّاد الأطراف · ترقيم السندات** (مراجعة ١ يناير).
 *
 * ١) `companyClause` بقت مساواة مباشرة (`company_id = ?`) مش `COALESCE` — الصفوف القديمة
 *    اللي `company_id` بتاعها فاضي بتتعبّى `main` أول فتح، فمفيش صف بيختفي.
 * ٢) `countParties` بيفلتر بالشركة زي القايمة.
 * ٣) ترقيم السندات لكل شركة لوحده — أول سند في شركة جديدة `RC-00001`.
 */
class CompanyClauseIndexTest {

    private fun bench(): Pair<BackupStore, Connection> {
        val file = File.createTempFile("almandoub-companyclause", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store to conn
    }

    @Test
    fun an_old_row_without_a_company_is_backfilled_to_main() {
        val (s, conn) = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        val inv = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0)),
            ),
        )
        // العدّاد قبل أي ترحيل — الفاتورة ظاهرة على الشركة النشطة
        val before = s.countInvoices()
        assertEquals("الفاتورة ظاهرة", 1, before)

        // نعمل الصف «قديم»: شركة فاضية زي ما كانت قبل كوميت الشركات
        conn.createStatement().use { st ->
            st.executeUpdate("UPDATE invoices SET company_id = NULL WHERE id = '$inv'")
            st.executeUpdate("DELETE FROM meta WHERE key = 'company_backfill'")
        }
        // بين التصفير والترحيل الصف مش ظاهر (الفلتر مساواة مباشرة) — ده متوقع
        assertEquals("الصف القديم مش ظاهر قبل الترحيل", 0, s.countInvoices())

        // الفتح التالي بيرحّل ويعبّي
        s.ensureAdditions()

        assertEquals("مفيش صف بلا شركة", 0,
            (s.dumpQuery("SELECT COUNT(*) FROM invoices WHERE company_id IS NULL OR TRIM(company_id) = ''")
                .firstOrNull()?.firstOrNull() as? Number)?.toInt())
        assertEquals("والعدّاد رجع زي ما كان بعد الترحيل", before, s.countInvoices())
    }

    @Test
    fun the_party_counter_counts_one_company_only() {
        val (s, _) = bench()
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل شركة ١"))
        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل شركة ٢"))

        assertEquals("عدّاد شركة ٢", 1, s.countParties("customer"))
        assertEquals("وعدد القايمة", s.partiesPage(0, 50, "customer").size, s.countParties("customer"))

        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals("عدّاد شركة ١", 1, s.countParties("customer"))
        assertEquals(s.partiesPage(0, 50, "customer").size, s.countParties("customer"))
    }

    @Test
    fun voucher_numbers_start_from_one_in_each_company() {
        val (s, _) = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val draft = BackupStore.VoucherDraft(
            partyType = "customer", partyId = party, amount = 50.0, method = "cash",
            createdAt = "2027-01-01T10:00:00Z",
        )
        assertEquals("أول سند في الشركة الأولى", "RC-00001", s.nextVoucherNumber(draft))
        s.saveVoucher(draft)
        assertEquals("وتاني سند", "RC-00002", s.nextVoucherNumber(draft))

        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        val party2 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))
        val draft2 = draft.copy(partyId = party2)
        assertEquals("أول سند في شركة ٢ يبدأ من ١", "RC-00001", s.nextVoucherNumber(draft2))
        assertTrue("مفيش سند في شركة ٢ لسه", s.countVouchers() == 0)
    }
}
