package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **سطر سجل واحد لكل استيراد** (قرار مينا، ١ يناير ٢٠٢٧ — اتعدّل بعد مراجعة الأداء):
 * الاستيراد بيسجّل سطر ملخّص واحد في `activity_log` بـ`action = "مستورد"` فيه عدد الفواتير
 * والسندات ووقت الاستيراد — مش سطر لكل مستند. السبب: على ٣٠٠ ألف فاتورة كان السطر-لكل-مستند
 * بيعمل ٤٠٠ ألف صف، وده ٤٠٪ من حجم النسخة الاحتياطية.
 *
 * اللي بيتقاس:
 * 1. **سطر واحد** لكل استيراد، وفيه العددين.
 * 2. إعادة الاستيراد ما بتضاعفش السجل (الاستيراد استبدال كامل).
 * 3. أرقام المستندات ما اتغيّرتش.
 * 4. سطور الاستيراد القديمة (سطر لكل مستند) بتتشال مرة واحدة عند الفتح.
 */
class ImportLogTest {

    private fun shape() = RealSizeData.Shape(
        invoices = 40, customers = 8, suppliers = 2, products = 12,
        payments = 15, movements = 5, expenses = 2, cheques = 1, priceLists = 1,
    )

    /** عدد سطور **الملخّص** (مش السطور القديمة سطر-لكل-مستند). */
    private fun summaryRows(db: TestDb): Int =
        (db.sql.query("SELECT COUNT(*) FROM activity_log WHERE action = ?", listOf(BackupStore.IMPORT_SUMMARY_ACTION))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    /** عدد السطور القديمة (سطر لكل مستند). */
    private fun legacyRows(db: TestDb): Int =
        (db.sql.query("SELECT COUNT(*) FROM activity_log WHERE action = ?", listOf(BackupStore.IMPORT_ACTION))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    @Test
    fun every_import_gets_one_summary_row() {
        val dir = TestDb.tempDir()
        val source = File(dir, "src.json.gz")
        RealSizeData.write(source, shape())

        val db = TestDb.open(File(dir, "a.db"))
        val stats = source.inputStream().use { db.store.importBackup(it) }
        assertTrue("ملف فاضي؟", stats.invoices > 0)

        assertEquals("سطر ملخّص واحد لكل استيراد", 1, summaryRows(db))

        val summary = db.sql.query(
            "SELECT COALESCE(new_value,''), COALESCE(doc_type,'') FROM activity_log WHERE action = ? LIMIT 1",
            listOf(BackupStore.IMPORT_SUMMARY_ACTION),
        ).firstOrNull()
        val text = summary?.get(0) as? String ?: ""
        assertTrue("الملخّص فيه عدد الفواتير: $text", text.contains(stats.invoices.toString()))
        assertTrue("والملخّص فيه عدد السندات: $text", text.contains(stats.payments.toString()))
        assertEquals("نوع السطر", "import", summary?.get(1) as? String)

        val totalBefore = (db.sql.query("SELECT COALESCE(SUM(total),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

        // **إعادة الاستيراد ما بتضاعفش السجل**
        source.inputStream().use { db.store.importBackup(it) }
        assertEquals("إعادة الاستيراد ضاعفت السجل", 1, summaryRows(db))

        val totalAfter = (db.sql.query("SELECT COALESCE(SUM(total),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        assertEquals("الاستيراد التاني غيّر رقم", totalBefore, totalAfter, 0.0001)
    }

    @Test
    fun old_per_document_import_rows_are_pruned_and_the_summary_stays() {
        val dir = TestDb.tempDir()
        val source = File(dir, "src.json.gz")
        RealSizeData.write(source, shape())
        val db = TestDb.open(File(dir, "b.db"))
        db.store.importBackup(source.inputStream())
        assertEquals("الملخّص موجود بعد الاستيراد", 1, summaryRows(db))

        // جهاز قديم: ٥٠ سطر سطر-لكل-مستند
        repeat(50) { i ->
            db.sql.exec(
                "INSERT INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who)" +
                    " VALUES('old$i','doc-$i','invoice',? ,NULL,NULL,NULL,'2027-01-01T10:00:00Z',1,'استيراد')",
                listOf(BackupStore.IMPORT_ACTION),
            )
        }
        assertEquals("السطور القديمة موجودة", 50, legacyRows(db))
        db.sql.exec("DELETE FROM meta WHERE key = 'import_log_pruned'", emptyList())

        db.store.ensureAdditions()

        assertEquals("السطور القديمة اتشالت", 0, legacyRows(db))
        assertEquals("**والملخّص فضل**", 1, summaryRows(db))
    }

    @Test
    fun pruning_does_nothing_on_a_clean_database() {
        val dir = TestDb.tempDir()
        val db = TestDb.open(File(dir, "c.db"))
        assertEquals("مفيش سطور", 0, legacyRows(db))
        db.store.ensureAdditions()
        assertEquals("التنضيف ما عملش حاجة", 0, legacyRows(db))
        assertEquals("ولا أنشأ ملخّص من نفسه", 0, summaryRows(db))
    }
}
