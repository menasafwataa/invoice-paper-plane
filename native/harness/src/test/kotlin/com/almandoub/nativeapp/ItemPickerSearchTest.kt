package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **بحث منتقي الأصناف = بحث شاشة المخزون** (عيب ٢٧): كان `itemsPage` بيدوّر على النص الخام
 * بـLIKE، فـ«قهوه» مكانتش تلاقي «قهوة» — والصنف اللي المندوب مش لاقيه بيتكتب يدوي أو البيع يضيع.
 */
class ItemPickerSearchTest {

    private fun store(): BackupStore {
        val path = "/tmp/item-picker-search.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        for ((name, code) in listOf(
            "قهوة تركي" to "1001",
            "أحمد شاي" to "1002",
            "على فطار" to "1003",
            "سكر" to "2001",
        )) {
            s.saveItem(BackupStore.ItemDraft(name = name, code = code, unit = "قطعة", salePrice = 10.0))
        }
        return s
    }

    private fun names(s: BackupStore, q: String): List<String> =
        s.itemsPage(0, 50, q).map { it.name }

    private fun stockNames(s: BackupStore, q: String): List<String> =
        s.pageItemsFiltered(0, 50, BackupStore.ItemFilter(query = q)).map { it.name }

    @Test
    fun the_picker_finds_the_same_names_the_stock_screen_finds() {
        val s = store()
        for (q in listOf("قهوه", "احمد", "علي")) {
            assertEquals(
                "بحث «$q» لازم يدّي نفس نتيجة شاشة المخزون",
                stockNames(s, q).sorted(),
                names(s, q).sorted(),
            )
            assertTrue("بحث «$q» لازم يلاقي حاجة أصلًا", names(s, q).isNotEmpty())
        }
    }

    @Test
    fun spelling_variants_find_the_item() {
        val s = store()
        assertTrue("«قهوه» تلاقي «قهوة تركي»", names(s, "قهوه").contains("قهوة تركي"))
        assertTrue("«احمد» تلاقي «أحمد شاي»", names(s, "احمد").contains("أحمد شاي"))
        assertTrue("«علي» تلاقي «على فطار»", names(s, "علي").contains("على فطار"))
    }

    @Test
    fun code_search_still_works() {
        val s = store()
        assertTrue("البحث بالكود لسه شغال", names(s, "2001").contains("سكر"))
        assertTrue("نفس الكود في المخزون", stockNames(s, "2001").contains("سكر"))
    }
}
