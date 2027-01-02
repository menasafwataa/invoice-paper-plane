package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupRestore
import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assume
import org.junit.Test
import java.io.File

/**
 * **تشخيص رفض الاستعادة عند مينا** (٢ يناير ٢٠٢٧): نفس حالة جهازه بالحرف، وعلى ملفه الحقيقي.
 * التست بتطبع قايمة الأسباب اللي البوابة بترجّعها — مش تخمين.
 */
class LegacyBackupRestoreTest {

    private val file = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    @Test
    fun what_exactly_refuses_his_restore() {
        Assume.assumeTrue("نسخة مينا مش موجودة", file.exists())
        val db = TestDb.open(File(TestDb.tempDir(), "device.db"))
        val store = db.store
        store.createSchema()
        store.markSchemaReady()
        // حالته: ١ عميل + ١ قايمة أسعار + ٠ فواتير (والأدوار/السجل/الشركة بتيجي من createSchema)
        store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val device = BackupNumbers.fromSql(db.sql)
        println("== الجهاز: " + device.totalRows + " صف · " + device.rows.entries.joinToString(" · ") { it.key + "=" + it.value })

        val inspection = BackupRestore(store, TestDb.tempDir()).inspect(file, device)
        println("== البوابة: ok=" + inspection.ok + " · legacy=" + inspection.legacyFile)
        for (w in inspection.warnings) println("== تحذير: " + w)
        for (p in inspection.problems) println("== سبب: " + p)
        // **ملف البرنامج القديم بيعدّي** (٢ يناير ٢٠٢٧): مفيش بيان ⇒ البيان اتبنى من محتواه،
        // والتحذير بيتقال للمستخدم قبل التنفيذ.
        org.junit.Assert.assertTrue("الملف القديم لازم يعدّي: " + inspection.problems, inspection.ok)
        org.junit.Assert.assertTrue("لازم يبان إنه ملف قديم", inspection.legacyFile)
        org.junit.Assert.assertTrue("لازم يكون فيه تحذير", inspection.warnings.isNotEmpty())
        org.junit.Assert.assertTrue("الملف لازم يكون فيه صفوف", inspection.file.totalRows > 0)
    }
}