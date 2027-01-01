package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **ختم الشركة على السند والمصروف والحركة** (P0، مراجعة ١ يناير).
 *
 * قبل كده `projectPayment` و`projectExpense` و`projectMovement` كانوا بيكتبوا من غير `company_id`،
 * والعمود `DEFAULT 'main'` — فسند أو مصروف في شركة تانية بيروح لـ`main`: يختفي من قوايم شركته
 * ويظهر في الأولى، وترقيم السندات يتكرر.
 */
class CompanyStampingTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-stamp", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun companyOf(s: BackupStore, table: String, id: String): String? =
        s.dumpQuery("SELECT company_id FROM " + table + " WHERE id = ?", listOf(id)).firstOrNull()?.firstOrNull() as? String

    private fun voucher(s: BackupStore, party: String, amount: Double, at: String): String =
        s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party, amount = amount,
                method = "cash", createdAt = at,
            ),
        )

    @Test
    fun a_voucher_and_an_expense_saved_in_company_two_stay_in_company_two() {
        val s = bench()
        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))

        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))
        val v = voucher(s, party, 50.0, "2027-01-01T10:00:00Z")
        val e = s.saveExpense("بند", "عام", 25.0, "2027-01-01")

        // **الصف في شركته مش في `main`**
        assertEquals("السند في شركة ٢", co2, companyOf(s, "payments", v))
        assertEquals("المصروف في شركة ٢", co2, companyOf(s, "expenses", e))

        // والشاشات بتشوفه في شركته بس
        assertEquals("سند واحد في شركة ٢", 1, s.countVouchers())
        assertEquals("مصروف شركة ٢", 25.0, s.expenseTotal("2027-01-01", "2027-01-31"), 0.001)

        assertNull(s.setCompany(Role.OWNER, DEFAULT_COMPANY_ID))
        assertEquals("شركة ١ مفيش فيها سندات", 0, s.countVouchers())
        assertEquals("ولا مصروفات", 0.0, s.expenseTotal("2027-01-01", "2027-01-31"), 0.001)
    }

    @Test
    fun voucher_numbers_do_not_repeat_inside_the_same_company() {
        val s = bench()
        val (err, co2) = s.addCompany(Role.OWNER, "شركة تانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, co2!!))
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل ٢"))

        val first = voucher(s, party, 10.0, "2027-01-01T10:00:00Z")
        val second = voucher(s, party, 20.0, "2027-01-02T10:00:00Z")
        val n1 = s.dumpQuery("SELECT number FROM payments WHERE id = ?", listOf(first)).firstOrNull()?.firstOrNull() as? String
        val n2 = s.dumpQuery("SELECT number FROM payments WHERE id = ?", listOf(second)).firstOrNull()?.firstOrNull() as? String

        // **مفيش رقمين متكررين في نفس الشركة**
        assertNotEquals("رقمين مختلفين", n1, n2)
    }
}
