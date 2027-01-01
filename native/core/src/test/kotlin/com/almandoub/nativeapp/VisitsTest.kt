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
import java.sql.DriverManager

/**
 * **الزيارات على قاعدة حقيقية.**
 *
 * الحرّاس (قواعد مينا):
 * ١. الزيارة مش فاتورة: مش بتلمس رصيد ولا مخزون.
 * ٢. التاريخ والملاحظات والهدف والموقع بيتسجلوا زي ما هم.
 * ٣. الفلترة بالعميل والمندوب والتاريخ بترجّع اللي بيتسأل عنه بس.
 * ٤. النسخة الاحتياطية بتحمل الزيارات وترجّعها.
 */
class VisitsTest {

    private class Bench(val file: File, val sql: Sql, val store: BackupStore, var visits: VisitStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-visits", ".db")
        file.delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val sql = TestSql(conn)
        val store = BackupStore(sql) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, sql, store, VisitStore(sql, store))
    }

    private fun customer(b: Bench, name: String): BackupStore.PartyRow {
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return b.store.partiesPage(0, 50, "customer", name).first { it.name == name }
    }

    private fun draft(c: BackupStore.PartyRow, at: String = "2027-01-05T09:30:00Z", by: String = "مندوب أ") =
        VisitStore.Draft(
            customerId = c.id, customerName = c.name, note = "طلب بضاعة الأسبوع",
            purpose = "تحصيل ومتابعة", visitedAt = at, lat = 30.0444, lon = 31.2357, by = by,
        )

    @Test
    fun a_visit_is_recorded_and_moves_no_money_and_no_stock() {
        val b = bench()
        val c = customer(b, "عميل الزيارات")
        val balanceBefore = b.store.partyStatement(c.id)!!.closing
        val invoicesBefore = b.store.countInvoices()

        val id = java.util.UUID.randomUUID().toString()
        assertNull(b.visits.save(draft(c), id))

        val v = b.visits.get(id)!!
        assertEquals(c.id, v.customerId)
        assertEquals("طلب بضاعة الأسبوع", v.note)
        assertEquals("تحصيل ومتابعة", v.purpose)
        assertEquals("2027-01-05T09:30:00Z", v.visitedAt)
        assertTrue(v.hasLocation)
        assertEquals(30.0444, v.lat!!, 0.0001)
        assertEquals("مندوب أ", v.by)

        assertEquals(invoicesBefore, b.store.countInvoices())
        assertEquals(balanceBefore, b.store.partyStatement(c.id)!!.closing, 0.001)
        assertEquals(1, b.visits.count())
    }

    @Test
    fun filters_by_customer_rep_and_date_are_exact() {
        val b = bench()
        val c1 = customer(b, "عميل أول")
        val c2 = customer(b, "عميل تاني")
        b.visits.save(draft(c1, "2027-01-03T10:00:00Z", "مندوب أ"))
        b.visits.save(draft(c1, "2027-01-10T10:00:00Z", "مندوب ب"))
        b.visits.save(draft(c2, "2027-01-12T10:00:00Z", "مندوب أ").copy(note = "زيارة تعريفية"))

        assertEquals(3, b.visits.count())
        assertEquals(2, b.visits.count(customerId = c1.id))
        assertEquals(2, b.visits.count(by = "مندوب أ"))
        assertEquals(1, b.visits.count(from = "2027-01-05", to = "2027-01-11"))
        assertEquals(2, b.visits.count(query = "طلب"))

        // الأحدث الأول
        val page = b.visits.page()
        assertEquals("2027-01-12T10:00:00Z", page.first().visitedAt)
        assertEquals("2027-01-03T10:00:00Z", page.last().visitedAt)
    }

    @Test
    fun editing_and_deleting_a_visit() {
        val b = bench()
        val c = customer(b, "عميل التعديل")
        val id = java.util.UUID.randomUUID().toString()
        b.visits.save(draft(c), id)

        assertNull(b.visits.update(id, draft(c, at = "2027-01-06T11:00:00Z").copy(note = "اتأجلت", purpose = "تعريف بالمنتج")))
        val edited = b.visits.get(id)!!
        assertEquals("اتأجلت", edited.note)
        assertEquals("تعريف بالمنتج", edited.purpose)
        assertEquals("2027-01-06T11:00:00Z", edited.visitedAt)

        assertTrue(b.visits.delete(id))
        assertEquals(0, b.visits.count())
        assertFalse(b.visits.delete(id))
    }

    @Test
    fun a_visit_without_a_customer_is_refused() {
        val b = bench()
        val empty = VisitStore.Draft(customerId = "", customerName = "", visitedAt = "2027-01-01T00:00:00Z")
        assertNotNull(b.visits.save(empty))
        assertEquals(0, b.visits.count())
    }

    @Test
    fun visits_survive_the_backup_roundtrip() {
        val b = bench()
        val c = customer(b, "عميل نسخة الزيارات")
        val id = java.util.UUID.randomUUID().toString()
        b.visits.save(draft(c), id)

        val out = File.createTempFile("almandoub-visits-backup", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val visits = VisitStore(fresh.sql, fresh.store)
        assertEquals(1, visits.count())
        val v = visits.get(id)!!
        assertEquals("طلب بضاعة الأسبوع", v.note)
        assertEquals("تحصيل ومتابعة", v.purpose)
        assertTrue(v.hasLocation)
    }
}
