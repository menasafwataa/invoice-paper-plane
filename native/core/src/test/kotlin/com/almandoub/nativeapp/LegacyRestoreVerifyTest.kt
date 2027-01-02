package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupManifest
import com.almandoub.nativeapp.backup.BackupRestore
import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import java.io.File
import java.io.FileInputStream

/**
 * **التحقق اللي بعد الاستعادة على ملف مينا القديم** (٢ يناير ٢٠٢٧): التست اللي ما كانش موجود.
 * استيراد الملف على قاعدة فاضية ⇒ `verifyLanded` لازم تقول «تم».
 */
class LegacyRestoreVerifyTest {

    private val file = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    @Test
    fun the_post_restore_check_passes_on_his_legacy_file() {
        Assume.assumeTrue("نسخة مينا مش موجودة", file.exists())
        val db = TestDb.open(File(TestDb.tempDir(), "verify-" + System.nanoTime() + ".db"))
        db.store.createSchema()
        db.store.markSchemaReady()
        val fromFile = BackupFile.read(file).numbers
        FileInputStream(file).use { db.store.importInto(it) }

        val manifest = BackupManifest(
            createdAt = "2026-12-28T17:28:39Z", appVersion = "legacy", schemaVersion = 0,
            device = "legacy", bytes = file.length(), exportMs = 0, numbers = fromFile,
        )
        val landing = BackupRestore(db.store, TestDb.tempDir()).verifyLanded(manifest, db.sql, legacyFile = true)
        println("== التحقق: ok=" + landing.ok + " · ms=" + landing.ms)
        println("== ملف: " + landing.expected.rows)
        println("== نزل (export): " + landing.stored.rows)
        println("== قاعدة (sql): " + landing.projected?.rows)
        for (p in landing.problems) println("== سبب: " + p)
        assertTrue("التحقق لازم يعدّي على ملفه: " + landing.problems, landing.ok)
    }
}
