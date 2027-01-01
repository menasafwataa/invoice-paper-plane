package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **التقارير ما بتخلطش شركتين** (مراجعة ١ يناير).
 *
 * أول ما يبقى فيه شركة تانية، أي استعلام بلا `companyClause` بيجمع الشركتين: الأرباح والإجماليات
 * اليومية والأرصدة وعمولات المناديب والباركود. الاختبار ده بيقيس ربح المستندات من الشركتين —
 * ولازم يساوي `profitByCustomer` على نفس الشركة.
 */
class CompanyReportFilterTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-reportfilter", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun sale(s: BackupStore, party: String, item: String, total: Double, cost: Double, day: String): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, total, unitCost = cost)),
            ),
        )

    @Test
    fun the_profit_total_and_the_customer_profit_agree_inside_each_company() {
        val s = bench()
        val p1 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ١"))
        val i1 = s.saveItem(BackupStore.ItemDraft(name = "صنف ١", salePrice = 100.0))
        sale(s, p1, i1, 100.0, 60.0, "2027-01-01")   // ربح ٤٠

        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        val p2 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))
        val i2 = s.saveItem(BackupStore.ItemDraft(name = "صنف ٢", salePrice = 200.0))
        sale(s, p2, i2, 200.0, 100.0, "2027-01-01")  // ربح ١٠٠

        // **كل شركة لوحدها**
        assertEquals("ربح شركة ٢", 100.0, s.invoiceProfitTotal("2027-01-01", "2027-01-31"), 0.01)
        assertEquals("وربح عملائها زيها بالحرف", s.invoiceProfitTotal("2027-01-01", "2027-01-31"),
            s.profitByCustomer("2027-01-01", "2027-01-31").sumOf { it.profit }, 0.011)

        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals("ربح شركة ١", 40.0, s.invoiceProfitTotal("2027-01-01", "2027-01-31"), 0.01)
        assertEquals("وربح عملائها زيها بالحرف", s.invoiceProfitTotal("2027-01-01", "2027-01-31"),
            s.profitByCustomer("2027-01-01", "2027-01-31").sumOf { it.profit }, 0.011)

        // **والإجمالي اليومي** كمان
        assertEquals("يوم واحد في شركة ١", 1, s.dailyTotals("2027-01-01", "2027-01-31").size)
        assertEquals(100.0, s.dailyTotals("2027-01-01", "2027-01-31").first().sales, 0.01)
    }

    @Test
    fun the_receivables_and_the_party_report_count_one_company() {
        val s = bench()
        val p1 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ١"))
        val i1 = s.saveItem(BackupStore.ItemDraft(name = "صنف ١", salePrice = 100.0))
        sale(s, p1, i1, 100.0, 60.0, "2027-01-01")

        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        val p2 = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))
        val i2 = s.saveItem(BackupStore.ItemDraft(name = "صنف ٢", salePrice = 200.0))
        sale(s, p2, i2, 200.0, 100.0, "2027-01-01")

        assertEquals("مستحق شركة ٢", 200.0, s.receivables().owed, 0.01)
        assertEquals("عميل واحد", 1, s.receivables().debtors)
        assertEquals("وتقرير العملاء عميل واحد", 1, s.partyReport("2027-01-01", "2027-01-31", "customer").size)
    }
}
