package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupManifest
import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupRestore
import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import java.io.File
import java.io.FileOutputStream

/**
 * **رفض الاستعادة عند مينا** (٢ يناير ٢٠٢٧): نفس حالة جهازه بالحرف، وعلى ملفه الحقيقي.
 *
 * اللي اتكسر: التحذير «الملف من نسخة قديمة» كان بيظهر، والاستعادة بتترفض من بعده. السبب إن بوابة
 * «شغل هيضيع» كانت بتقارن جداول الشغل على الجهاز بالملف — وجهازه فيه **قايمة أسعار**، والملف
 * القديم (٢٦ ديسمبر) مش شايل `price_lists` لأن الميزة جت بعده ⇒ رفض.
 *
 * القاعدة دلوقتي: **ملف من البرنامج القديم (مفيش بيان) ما بيترفضش أبدًا بسبب المقارنة دي** —
 * المقارنة بتظهر تحذير جوّه نفس دايلوج «نكمّل؟» واللي على الجهاز في الجداول دي بيتبدّل بعلم
 * المستخدم. **ملف فيه بيان** (من نفس البرنامج) لسه بيترفض لو ناقصه جدول موجود على الجهاز.
 */
class LegacyBackupRestoreTest {

    private val file = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    /** حالته: ١ عميل + ١ قايمة أسعار + ٠ فواتير. */
    private fun deviceWithOneCustomerAndOnePriceList(): Pair<TestDb, BackupNumbers.Numbers> {
        val db = TestDb.open(File(TestDb.tempDir(), "device-" + System.nanoTime() + ".db"))
        val store = db.store
        store.createSchema()
        store.markSchemaReady()
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        store.savePriceList("قايمة الأسعار")
        return db to BackupNumbers.fromSql(db.sql)
    }

    @Test
    fun his_legacy_file_passes_and_the_tables_that_get_replaced_are_named() {
        Assume.assumeTrue("نسخة مينا مش موجودة", file.exists())
        val (db, device) = deviceWithOneCustomerAndOnePriceList()
        println("== الجهاز: " + device.totalRows + " صف · " + device.rows.entries.joinToString(" · ") { it.key + "=" + it.value })

        val inspection = BackupRestore(db.store, TestDb.tempDir()).inspect(file, device)
        println("== البوابة: ok=" + inspection.ok + " · legacy=" + inspection.legacyFile)
        for (w in inspection.warnings) println("== تحذير: " + w)
        for (p in inspection.problems) println("== سبب رفض: " + p)

        assertTrue("ملف البرنامج القديم ما بيترفضش بسبب المقارنة: " + inspection.problems, inspection.ok)
        assertTrue("لازم يبان إنه ملف قديم", inspection.legacyFile)
        assertTrue("الملف لازم يكون فيه صفوف", inspection.file.totalRows > 0)
        val replaced = inspection.warnings.filter { it.contains("هيتم استبداله") }
        assertTrue("لازم تحذير بيسمّي الجداول اللي هتتستبدل — التحذيرات: " + inspection.warnings, replaced.isNotEmpty())
        println("== التحذير اللي بيشوفه المستخدم: " + replaced.joinToString(" | "))
        // **عيب ٥٤**: السطر اللي جاي من `BackupNumbers` مش اسم جدول — لازم يتترجم بالجزء اللي
        // قبل النقطتين، وإلا الدايلوج بيوري `price_lists` إنجليزي للمستخدم.
        val text = replaced.joinToString(" | ")
        assertTrue("التحذير لازم يسمّي الجدول بالعربي: " + text, text.contains("قوايم أسعار"))
        assertFalse("مفيش اسم جدول إنجليزي في التحذير: " + text, text.contains("price_lists"))
        // والترجمة نفسها ما بتكسرش السطر لو جه من غير نقطتين.
        assertEquals("قوايم أسعار", BackupRestore.named("price_lists"))
        assertEquals("قوايم أسعار: الجهاز 1 · الملف 0", BackupRestore.named("price_lists: الجهاز 1 · الملف 0"))
        assertEquals("نص غريب", BackupRestore.named("نص غريب"))
    }

    @Test
    fun a_new_file_that_lacks_a_table_present_on_the_device_is_still_refused() {
        // ملف **فيه بيان** (من نفس البرنامج): بيطلع من تصدير عادي، والبيان بيحسب من محتواه.
        val src = TestDb.open(File(TestDb.tempDir(), "src-" + System.nanoTime() + ".db"))
        src.store.createSchema()
        src.store.markSchemaReady()
        src.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val body = File(TestDb.tempDir(), "body-" + System.nanoTime() + ".gz")
        FileOutputStream(body).use { src.store.exportBackup(it) }
        val numbers = BackupFile.read(body).numbers
        val withManifest = File(TestDb.tempDir(), "new-" + System.nanoTime() + ".gz")
        BackupFile.withManifest(
            body,
            withManifest,
            BackupManifest(
                createdAt = "2027-01-02T16:00:00Z", appVersion = "2.3.3", schemaVersion = 0, device = "test",
                bytes = body.length(), exportMs = 0, numbers = numbers,
            ),
            password = "",
        )
        println("== الملف الجديد: " + numbers.totalRows + " صف · فيه بيان=" + (BackupFile.read(withManifest).manifest != null))
        assertTrue("الملف التجريبي لازم يكون فيه بيان", BackupFile.read(withManifest).manifest != null)

        // جهاز فيه قايمة أسعار مش موجودة في الملف.
        val (db, device) = deviceWithOneCustomerAndOnePriceList()
        val inspection = BackupRestore(db.store, TestDb.tempDir()).inspect(withManifest, device)
        println("== البوابة: ok=" + inspection.ok + " · أسباب: " + inspection.problems)
        assertFalse("الملف الجديد الناقص لازم يترفض", inspection.ok)
        assertTrue(
            "سبب الرفض لازم يسمّي الجدول: " + inspection.problems,
            inspection.problems.any { it.contains("price_lists") },
        )
    }
}
