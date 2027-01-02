package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **فهرس البحث ما بيتبنيش عند أول حرف** (ob-108): الاستيراد/الاستعادة بيعلّموه «محتاج بناء»،
 * والشاشة بتقرا الحالة دي وتقول «بجهّز البحث…». والبحث لسه شغّال قبل البناء (شبكة الأمان).
 */
class ItemIndexWarmTest {

    private fun store(): BackupStore {
        val path = "/tmp/item-index-warm.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        for ((name, code) in listOf("قهوة تركي" to "1001", "سكر" to "1002")) {
            s.saveItem(BackupStore.ItemDraft(name = name, code = code, unit = "قطعة", salePrice = 10.0))
        }
        return s
    }

    @Test
    fun the_index_is_built_once_and_the_state_is_visible() {
        val s = store()
        // **نفس حالة ما بعد الاستيراد**: الفهرس بقى قديم (البيانات اتغيّرت).
        s.invalidateItemIndex()
        assertTrue("بعد الاستيراد = محتاج بناء", s.itemIndexPending())
        s.ensureItemIndex()
        assertFalse("بعد البناء = مش محتاج", s.itemIndexPending())
    }

    @Test
    fun search_still_works_before_the_index_is_built() {
        val s = store()
        s.invalidateItemIndex()
        assertTrue("الفهرس لسه ما اتبناش", s.itemIndexPending())
        // **شبكة الأمان**: `itemMatch` بتبني لو لزم — البحث ما بيرجعش فاضي في أي حال.
        val hits = s.itemsPage(0, 10, "قهوه").map { it.name }
        assertTrue("بحث قبل البناء لازم يلاقي: $hits", hits.contains("قهوة تركي"))
    }
}
