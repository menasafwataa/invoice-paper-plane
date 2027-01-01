package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **مكان الطرف** (١ يناير ٢٠٢٧): عمودين `lat`/`lon` على `parties` بنفس تسمية `visits`.
 *
 * اللي بيتقاس:
 * 1. طرف جديد ملهوش مكان → `null` (مش صفر).
 * 2. الحفظ بيقرا زي ما اتكتب.
 * 3. **المكان بيعيش في النسخة الاحتياطية**: تصدير ← استعادة على قاعدة فاضية ← نفس الخط والطول.
 *    (لو الصف ما اتكتبش في الملف، الاختبار ده بيسقط — وده اللي بيحمي الباتش اللي مستني.)
 */
class PartyLocationTest {

    private fun shape() = RealSizeData.Shape(
        invoices = 40, customers = 8, suppliers = 2, products = 10,
        payments = 10, movements = 5, expenses = 2, cheques = 1, priceLists = 1,
    )

    @Test
    fun party_location_survives_backup_and_restore() {
        val dir = TestDb.tempDir()
        val source = File(dir, "src.json.gz")
        RealSizeData.write(source, shape())

        val db = TestDb.open(File(dir, "a.db"))
        db.store.importBackup(source.inputStream())

        val pid = (db.sql.query("SELECT id FROM parties WHERE COALESCE(kind,'customer') = 'customer' LIMIT 1")
            .firstOrNull()?.get(0) as? String)
        assertTrue("مفيش طرف في الملف المولّد", pid != null)
        val id = pid!!

        assertNull("طرف جديد المفروض ملهوش مكان", db.store.partyLocation(id))

        db.store.setPartyLocation(id, 30.0444, 31.2357)
        val saved = db.store.partyLocation(id)
        assertTrue("المكان مش محفوظ", saved != null)
        assertEquals(30.0444, saved!!.first, 0.000001)
        assertEquals(31.2357, saved.second, 0.000001)

        val backup = File(dir, "b.json.gz")
        val written = BackupWriter(db.store, dir, appVersion = "test", device = "jvm", sql = db.sql).writeToFile(backup)
        assertTrue("مشاكل في النسخة: " + written.problems.joinToString(" · "), written.ok)

        val phone = TestDb.open(File(dir, "b.db"))
        phone.store.importBackup(backup.inputStream())
        val restored = phone.store.partyLocation(id)
        assertTrue("المكان ضاع في النسخة الاحتياطية", restored != null)
        assertEquals(30.0444, restored!!.first, 0.000001)
        assertEquals(31.2357, restored.second, 0.000001)

        // صف الطرف في الملف نفسه شايل المكان (مش العمود بس)
        val rowLat = phone.sql.query("SELECT lat, lon FROM parties WHERE id = ?", listOf(id)).firstOrNull()
        assertEquals(30.0444, (rowLat?.get(0) as? Number)?.toDouble() ?: 0.0, 0.000001)
        assertEquals(31.2357, (rowLat?.get(1) as? Number)?.toDouble() ?: 0.0, 0.000001)
    }
}
