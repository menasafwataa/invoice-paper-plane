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
 * **العهدة والسلف على قاعدة حقيقية.**
 *
 * الحرّاس (قواعد مينا):
 * ١. رصيد العهدة = التسليم − التسويات، محسوب من الحركات مش من رقم مخزّن.
 * ٢. كل تسليم وتسوية صف مسجّل، والتعديل والحذف بيغيّروا الرصيد معاهم.
 * ٣. المندوب اللي مالوش حركة بيظهر بصفر (مش مختفي).
 * ٤. النسخة الاحتياطية بتحمل العهد وترجّعها.
 */
class CustodyTest {

    private class Bench(val file: File, val sql: Sql, val store: BackupStore, var custody: CustodyStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-custody", ".db")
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
        return Bench(file, sql, store, CustodyStore(sql, store))
    }

    private fun rep(b: Bench, name: String): BackupStore.Member {
        b.store.saveMember(name, "01000000000", Role.REP)
        return b.store.members().first { it.name == name }
    }

    @Test
    fun the_balance_is_given_minus_settled_and_never_a_stored_number() {
        val b = bench()
        val m = rep(b, "مندوب العهدة")

        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 500.0, "عهدة أول الشهر")))
        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 200.0, "زيادة")))
        assertEquals(700.0, b.custody.balance(m.id), 0.001)

        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.SETTLE, 300.0, "تسوية فواتير")))
        val balance = b.custody.balances().first { it.memberId == m.id }
        assertEquals(700.0, balance.given, 0.001)
        assertEquals(300.0, balance.settled, 0.001)
        assertEquals(400.0, balance.due, 0.001)
        assertTrue(balance.owedToCompany)
        assertEquals(400.0, b.custody.totalDue(), 0.001)

        // الأحدث الأول في القايمة
        val page = b.custody.page()
        assertEquals(3, page.size)
        assertEquals("تسوية", page.first().kindLabel)
        assertEquals("تسليم", page.last().kindLabel)
    }

    @Test
    fun editing_and_deleting_a_movement_moves_the_balance_with_it() {
        val b = bench()
        val m = rep(b, "مندوب التعديل")
        val id = java.util.UUID.randomUUID().toString()
        b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 1000.0), id)
        assertEquals(1000.0, b.custody.balance(m.id), 0.001)

        assertNull(b.custody.update(id, CustodyStore.Draft(m.id, CustodyStore.GIVE, 1200.0, "تصحيح")))
        assertEquals(1200.0, b.custody.balance(m.id), 0.001)

        assertTrue(b.custody.delete(id))
        assertEquals(0.0, b.custody.balance(m.id), 0.001)
        assertEquals(0, b.custody.count())
    }

    @Test
    fun a_rep_with_no_movement_shows_zero_instead_of_disappearing() {
        val b = bench()
        val m = rep(b, "مندوب جديد")
        val balance = b.custody.balances().first { it.memberId == m.id }
        assertEquals(0.0, balance.due, 0.001)
        assertFalse(balance.owedToCompany)
        assertFalse(balance.owedToRep)
        assertEquals(0.0, b.custody.totalDue(), 0.001)
    }

    @Test
    fun bad_input_is_refused() {
        val b = bench()
        val m = rep(b, "مندوب الأخطاء")
        assertNotNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 0.0)))
        assertNotNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, -5.0)))
        assertNotNull(b.custody.save(CustodyStore.Draft("", CustodyStore.GIVE, 100.0)))
        assertEquals(0, b.custody.count())
    }

    @Test
    fun custody_survives_the_backup_roundtrip() {
        val b = bench()
        val m = rep(b, "مندوب النسخة")
        b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 900.0, "تسليم"))
        b.custody.save(CustodyStore.Draft(m.id, CustodyStore.SETTLE, 400.0, "تسوية"))

        val out = File.createTempFile("almandoub-custody-backup", ".json.gz")
        FileOutputStream(out).use { b.store.exportBackup(it) }

        val fresh = bench()
        FileInputStream(out).use { fresh.store.importBackup(it) }
        val custody = CustodyStore(fresh.sql, fresh.store)
        assertEquals(2, custody.count())
        assertEquals(500.0, custody.balance(m.id), 0.001)
        assertEquals(900.0, custody.balances().first { it.memberId == m.id }.given, 0.001)
    }

    @Test
    fun search_matches_rep_name_amount_note_and_day() {
        val b = bench()
        val m = rep(b, "مندوب البحث")
        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 500.0, "عهدة أول الشهر")))
        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.SETTLE, 125.0, "تسوية فواتير")))
        assertEquals(2, b.custody.count(query = "مندوب البحث"))
        assertEquals(1, b.custody.count(query = "500"))
        assertEquals(1, b.custody.count(query = "تسوية"))
        assertEquals(2, b.custody.count(query = ""))
        assertEquals(1, b.custody.page(query = "125").size)
    }

    @Test
    fun update_refuses_unknown_kind_and_blank_member_like_save() {
        val b = bench()
        val m = rep(b, "مندوب التحقق")
        val id = java.util.UUID.randomUUID().toString()
        assertNull(b.custody.save(CustodyStore.Draft(m.id, CustodyStore.GIVE, 500.0, "عهدة"), id))
        // نوع مش معروف: كان بيخفي الـ٥٠٠ من الإجمالي
        assertNotNull(b.custody.update(id, CustodyStore.Draft(m.id, "transfer", 500.0, "عهدة")))
        assertNotNull(b.custody.update(id, CustodyStore.Draft("", CustodyStore.GIVE, 500.0, "عهدة")))
        assertEquals(500.0, b.custody.balance(m.id), 0.001)
        assertEquals(500.0, b.custody.totalDue(), 0.001)
        assertEquals(CustodyStore.GIVE, b.custody.page().first().kind)
    }
}
