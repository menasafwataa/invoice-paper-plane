package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **سندات المندوب** (٢ يناير ٢٠٢٧): المندوب بيشوف ويعدّل سنداته هو بس.
 *
 * قبل كده السند كان بيتكتب بكاتبه في `created_by` بس **ما كانش بيتقرا**، والقايمة كانت
 * بتعرض سندات كل المناديب، والشاشة كانت بتفتح سند أي حد بالمعرّف وتعدّله.
 */
class RepVoucherScopeTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-repvoucher", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun draft(party: String, amount: Double) = BackupStore.VoucherDraft(
        partyType = "customer", partyId = party, amount = amount,
        method = "cash", createdAt = "2027-01-01T10:00:00Z",
    )

    @Test
    fun a_voucher_carries_its_writer_and_the_rep_scope_hides_the_others() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))

        s.currentUserId = "repA"
        val vA = s.saveVoucher(draft(party, 10.0))
        s.currentUserId = "repB"
        val vB = s.saveVoucher(draft(party, 20.0))

        // **الكاتب متسجّل على السند**
        assertEquals("سند أ", "repA", s.voucher(vA)!!.createdBy)
        assertEquals("سند ب", "repB", s.voucher(vB)!!.createdBy)

        // من غير نطاق: الاتنين
        assertEquals("كل السندات", 2, s.countVouchers())

        // **بنطاق مندوب أ: سنده بس** — العدّاد والقايمة نفس الرقم
        s.repScope = RepScope(true, "repA")
        assertEquals("عدّاد مندوب أ", 1, s.countVouchers())
        assertEquals(
            "وقايمته سنده بس",
            listOf(vA),
            s.pageVouchersFiltered(0, 10, BackupStore.VoucherFilter()).map { it.id },
        )

        // ومندوب ب يشوف سنده
        s.repScope = RepScope(true, "repB")
        assertEquals(listOf(vB), s.pageVouchersFiltered(0, 10, BackupStore.VoucherFilter()).map { it.id })
    }

    @Test
    fun the_owner_and_the_manager_see_every_voucher() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        s.currentUserId = "repA"
        s.saveVoucher(draft(party, 10.0))
        s.currentUserId = "repB"
        s.saveVoucher(draft(party, 20.0))

        // المالك والمدير: النطاق مش بيفلتر
        s.repScope = computeRepScope(Role.OWNER, "owner1")
        assertEquals("المالك بيشوف الكل", 2, s.countVouchers())
        s.repScope = computeRepScope(Role.MANAGER, "mgr1")
        assertEquals("والمدير كمان", 2, s.countVouchers())
    }
}
