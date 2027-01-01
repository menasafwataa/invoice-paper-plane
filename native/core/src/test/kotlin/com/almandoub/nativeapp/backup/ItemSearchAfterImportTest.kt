package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **عيب ٥٣**: البحث في الأصناف بيرجع صفر بعد أي استيراد أو استعادة.
 *
 * السبب: `ensureItemIndex` بتتنادى على قاعدة فاضية وقت إنشاء الشكل فبتختم
 * `meta("item_index") = "1"` والفهرس فاضي، و`parse()` كان بيصفّر `party_index` بس.
 *
 * الاختبار ده بيمنع رجوعه: استيراد ملف كامل ← بحث باسم صنف من الملف ← لازم يلاقيه.
 */
class ItemSearchAfterImportTest {

    @Test
    fun item_search_finds_rows_after_import() {
        val dir = TestDb.tempDir()
        val source = File(dir, "src.json.gz")
        RealSizeData.write(
            source,
            RealSizeData.Shape(
                invoices = 30, customers = 6, suppliers = 2, products = 25,
                payments = 8, movements = 4, expenses = 1, cheques = 1, priceLists = 1,
            ),
        )
        val db = TestDb.open(File(dir, "a.db"))
        db.store.importBackup(source.inputStream())

        val products = db.sql.query("SELECT COUNT(*) FROM products").firstOrNull()?.get(0) as? Number
        assertTrue("مفيش أصناف في الملف المولّد", (products?.toInt() ?: 0) > 0)

        val name = (db.sql.query("SELECT COALESCE(name,'') FROM products WHERE COALESCE(name,'') <> '' LIMIT 1")
            .firstOrNull()?.get(0) as? String) ?: ""
        assertTrue("مفيش اسم صنف", name.isNotBlank())

        val needle = name.trim().split(" ").first().take(4)
        val found = db.store.pageItemsFiltered(0, 50, BackupStore.ItemFilter(query = needle))
        assertTrue("البحث عن «$needle» بعد الاستيراد رجع فاضي", found.isNotEmpty())
        assertTrue(
            "البحث رجّع أصناف مش مطابقة: " + found.map { it.name }.take(3),
            found.any { it.name.contains(needle, ignoreCase = true) },
        )
        val count = db.store.countItemsFiltered(BackupStore.ItemFilter(query = needle))
        assertTrue("العدّ رجع صفر والبحث لقى ${found.size}", count > 0)
    }
}
