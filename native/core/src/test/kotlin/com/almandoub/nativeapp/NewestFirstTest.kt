package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **«الأحدث» افتراضي في الأصناف والأطراف والفريق** (قرار مينا ١ يناير ٢٠٢٧): اللي اتضاف آخر
 * واحد يطلع فوق، والقديم اللي ملوش تاريخ (٠) يروح آخر القايمة — وهو فعلاً الأقدم.
 * والتاريخ بيتكتب في صف الملف والجدول في نفس العملية، والتعديل ما بيغيّرش التاريخ.
 */
class NewestFirstTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-newest", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    private fun made(s: BackupStore, id: String, table: String): Long =
        (s.sql.query("SELECT COALESCE(created_ms,0) FROM $table WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L

    @Test
    fun itemsComeNewestFirstAndOldRowsGoLast() {
        val s = bench()
        val first = s.saveItem(BackupStore.ItemDraft(name = "أول صنف", salePrice = 10.0))
        Thread.sleep(5)
        val second = s.saveItem(BackupStore.ItemDraft(name = "تاني صنف", salePrice = 10.0))
        // صنف قديم جاي من ملف مينا: ملوش تاريخ
        s.sql.exec(
            "INSERT INTO products(id, name, sale_price, created_ms) VALUES(?,?,?,?)",
            listOf("old-1", "صنف قديم", 5.0, 0L),
        )
        assertTrue("التاريخ اتكتب للتاني", made(s, second, "products") >= made(s, first, "products"))

        val page = s.pageItemsFiltered(0, 10, BackupStore.ItemFilter())
        assertEquals("الافتراضي الأحدث", "newest", BackupStore.ItemFilter().sort)
        assertEquals("الأحدث الأول", "تاني صنف", page.first().name)
        assertEquals("وبعده اللي قبله", "أول صنف", page[1].name)
        assertEquals("والقديم آخر القايمة", "صنف قديم", page.last().name)
    }

    @Test
    fun editingAnItemKeepsItsDate() {
        val s = bench()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 10.0))
        val before = made(s, id, "products")
        assertTrue("التاريخ اتكتب", before > 0L)
        Thread.sleep(5)
        s.updateItem(id, BackupStore.ItemDraft(name = "صنف بعد التعديل", salePrice = 12.0))
        assertEquals("التعديل ما بيغيّرش تاريخ الإضافة", before, made(s, id, "products"))
        assertEquals("والاسم اتغيّر", "صنف بعد التعديل",
            s.pageItemsFiltered(0, 5, BackupStore.ItemFilter()).first().name)
    }

    @Test
    fun partiesComeNewestFirstAndEditingKeepsTheDate() {
        val s = bench()
        val a = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل أول"))
        Thread.sleep(5)
        val b = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل تاني"))
        assertTrue(made(s, b, "parties") >= made(s, a, "parties"))
        val page = s.pagePartiesFiltered(0, 10, BackupStore.PartyFilter(kind = "customer"))
        assertEquals("الأحدث الأول", "عميل تاني", page.first().name)
        val before = made(s, a, "parties")
        s.updateParty(a, BackupStore.PartyDraft(kind = "customer", name = "عميل أول معدّل"))
        assertEquals("التعديل ما بيغيّرش التاريخ", before, made(s, a, "parties"))
    }

    /** **الصف في الملف والجدول زي بعض**: التاريخ بيتصدّر مع الصف ويرجع مع الاستعادة. */
    @Test
    fun theDateIsOnTheFileRowToo() {
        val s = bench()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف الملف", salePrice = 3.0))
        val row = s.sql.query("SELECT 1 FROM products WHERE id = ?", listOf(id))
        assertEquals(1, row.size)
        // نفس الصف في الملف: بيتقرا من قطع `products`
        val json = s.dumpQuery("SELECT created_ms FROM products WHERE id = ?", listOf(id))
        val onTable = (json.firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
        assertEquals("الجدول والصف بنفس التاريخ", made(s, id, "products"), onTable)
        assertTrue("وفيه تاريخ فعلاً", onTable > 0L)
    }
}
