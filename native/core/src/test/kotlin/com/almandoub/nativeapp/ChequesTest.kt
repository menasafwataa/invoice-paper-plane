package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الشيكات على قاعدة حقيقية**: نفس `BackupStore` اللي في الـAPK، على SQLite على القرص.
 *
 * الحرّاس (قواعد مينا):
 * ١. الشيك المعلّق مش بيلمس رصيد العميل — التحصيل بس هو اللي بيكتب سند قبض.
 * ٢. الارتجاع بيشيل السند، فرصيد العميل يرجع زي ما كان.
 * ٣. الحالات الأربعة (معلق · محصّل · مرتجع · ملغي) وكل واحدة بتحكم اللي بعدها.
 * ٤. النسخة الاحتياطية بتحمل الشيكات وترجّعها زي ما هي.
 */
class ChequesTest {

    private class Bench(val file: File, val sql: Sql, val store: BackupStore, var cheques: ChequeStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-cheques", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val sql = TestSql(conn)
        val store = BackupStore(sql) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, sql, store, ChequeStore(sql, store))
    }

    private fun customer(b: Bench, name: String = "عميل الشيكات"): BackupStore.PartyRow {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return b.store.partiesPage(0, 50, "customer", name).first { it.name == name }
    }

    private fun draft(c: BackupStore.PartyRow, amount: Double = 1500.0, due: String = "2027-02-10") =
        ChequeStore.Draft(
            customerId = c.id, customerName = c.name, amount = amount,
            number = "123456", bank = "البنك الأهلي", dueDate = due, notes = "شيك أمانة",
        )

    @Test
    fun a_pending_cheque_moves_no_money_until_it_is_collected() {
        val b = bench()
        val c = customer(b)
        val before = b.store.partyStatement(c.id)!!.closing
        val vouchersBefore = b.store.countVouchers()

        val id = java.util.UUID.randomUUID().toString()
        assertNull(b.cheques.save(draft(c), id))

        val saved = b.cheques.get(id)!!
        assertEquals(1500.0, saved.amount, 0.001)
        assertEquals("123456", saved.number)
        assertEquals("البنك الأهلي", saved.bank)
        assertEquals("2027-02-10", saved.dueDate)
        assertEquals(ChequeStore.PENDING, saved.status)
        assertEquals("معلق", saved.statusLabel)
        // معلّق = صفر أثر على الحساب وصفر سندات
        assertEquals(before, b.store.partyStatement(c.id)!!.closing, 0.001)
        assertEquals(vouchersBefore, b.store.countVouchers())

        assertEquals(1, b.cheques.count())
        assertEquals(1, b.cheques.page().size)
        assertEquals(1500.0, b.cheques.summary("2027-01-20").pending, 0.001)
    }

    @Test
    fun collecting_writes_a_receipt_voucher_and_returning_takes_it_back() {
        val b = bench()
        val c = customer(b, "عميل التحصيل")
        val before = b.store.partyStatement(c.id)!!.closing
        val id = java.util.UUID.randomUUID().toString()
        b.cheques.save(draft(c, amount = 700.0), id)

        assertNull(b.cheques.collect(id, "2027-01-15T10:00:00Z"))
        val collected = b.cheques.get(id)!!
        assertEquals(ChequeStore.COLLECTED, collected.status)
        assertEquals("محصّل", collected.statusLabel)
        assertNotNull(collected.paymentId)
        // سند قبض واحد، والرصيد نزل بالمبلغ (العميل مدين)
        assertEquals(1, b.store.countVouchers())
        assertEquals(before - 700.0, b.store.partyStatement(c.id)!!.closing, 0.001)
        // التحصيل مرة واحدة
        assertNotNull(b.cheques.collect(id))

        // **الارتجاع**: السند بيتشال والرصيد يرجع بالحرف
        assertNull(b.cheques.markReturned(id))
        val bounced = b.cheques.get(id)!!
        assertEquals(ChequeStore.RETURNED, bounced.status)
        assertEquals("مرتجع", bounced.statusLabel)
        assertNull(bounced.paymentId)
        assertEquals(0, b.store.countVouchers())
        assertEquals(before, b.store.partyStatement(c.id)!!.closing, 0.001)
    }

    @Test
    fun cancel_and_delete_leave_the_balance_untouched() {
        val b = bench()
        val c = customer(b, "عميل الإلغاء")
        val before = b.store.partyStatement(c.id)!!.closing
        val a = java.util.UUID.randomUUID().toString()
        val d = java.util.UUID.randomUUID().toString()
        b.cheques.save(draft(c, amount = 300.0), a)
        b.cheques.save(draft(c, amount = 400.0), d)

        assertNull(b.cheques.cancel(a))
        assertEquals(ChequeStore.CANCELLED, b.cheques.get(a)!!.status)
        assertEquals("ملغي", b.cheques.get(a)!!.statusLabel)
        // الشيك الملغي مش بيتحصّل
        assertNotNull(b.cheques.collect(a))

        assertNull(b.cheques.delete(d))
        assertNull(b.cheques.get(d))
        assertEquals(1, b.cheques.count())
        assertEquals(before, b.store.partyStatement(c.id)!!.closing, 0.001)
    }

    @Test
    fun editing_a_pending_cheque_is_allowed_and_a_collected_one_is_not() {
        val b = bench()
        val c = customer(b, "عميل التعديل")
        val id = java.util.UUID.randomUUID().toString()
        b.cheques.save(draft(c, amount = 500.0), id)

        assertNull(b.cheques.save(draft(c, amount = 650.0).copy(bank = "بنك مصر"), id))
        val edited = b.cheques.get(id)!!
        assertEquals(650.0, edited.amount, 0.001)
        assertEquals("بنك مصر", edited.bank)

        b.cheques.collect(id, "2027-01-10T09:00:00Z")
        // التعديل بعد التحصيل بيترفض برسالة واضحة بدل ما يحفظ نص تعديل
        assertNotNull(b.cheques.save(draft(c, amount = 900.0), id))
        assertEquals(650.0, b.cheques.get(id)!!.amount, 0.001)
    }

    @Test
    fun an_overdue_cheque_is_flagged_and_counted() {
        val b = bench()
        val c = customer(b, "عميل المتأخر")
        b.cheques.save(draft(c, amount = 200.0, due = "2027-01-01"), java.util.UUID.randomUUID().toString())
        b.cheques.save(draft(c, amount = 900.0, due = "2027-06-01"), java.util.UUID.randomUUID().toString())

        val late = b.cheques.overdue("2027-01-20")
        assertEquals(1, late.size)
        assertEquals(200.0, late.single().amount, 0.001)
        assertTrue(late.single().overdue)
        assertTrue(late.single().daysLate > 0)
        assertTrue(late.single().overdue)

        val s = b.cheques.summary("2027-01-20")
        assertEquals(1100.0, s.pending, 0.001)
        assertEquals(200.0, s.overdue, 0.001)
        assertEquals(1, s.overdueCount)
        assertEquals(2, s.counts[ChequeStore.PENDING])
    }

    @Test
    fun cheques_survive_the_backup_roundtrip() {
        val b = bench()
        val c = customer(b, "عميل النسخة")
        val pending = java.util.UUID.randomUUID().toString()
        val collected = java.util.UUID.randomUUID().toString()
        b.cheques.save(draft(c, amount = 250.0, due = "2027-03-01"), pending)
        b.cheques.save(draft(c, amount = 800.0, due = "2027-03-05"), collected)
        b.cheques.collect(collected, "2027-02-01T08:00:00Z")

        val out = File.createTempFile("almandoub-cheques-backup", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val cheques = ChequeStore(fresh.sql, fresh.store)

        assertEquals(2, cheques.count())
        assertEquals(ChequeStore.PENDING, cheques.get(pending)!!.status)
        val after = cheques.get(collected)!!
        assertEquals(ChequeStore.COLLECTED, after.status)
        assertEquals(800.0, after.amount, 0.001)
        assertNotNull(after.paymentId)
        assertFalse(after.pending)
    }
}
