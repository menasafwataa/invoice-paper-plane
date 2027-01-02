package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupNumbers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import java.util.zip.GZIPInputStream

/**
 * **عيب ٥٧**: الصف المدمج لازم يتكتب في **شرائح الملف** زي أي حفظ عادي، مش في جدول القراءة بس.
 * من غير كده الصف بيغيب عن أول نسخة احتياطية تطلع من الجهاز، وأي إعادة بناء من الشرائح بتمسحه.
 */
class MergeWritesChunksTest {

    private fun bench(): Pair<BackupStore, File> {
        val file = File.createTempFile("almandoub-merge", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store to file
    }

    @Test
    fun a_merged_row_lands_in_the_backup_file() {
        val (s, _) = bench()
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "قديم", phone = "0100"))
        val incoming = JSONObject()
            .put("id", id).put("name", "اسم جديد").put("kind", "customer")
            .put("company_id", "main").put("created_ms", 1L)
            .put("updated_ms", System.currentTimeMillis() + 60_000)
        val stats = s.mergeIncoming("customers", listOf(incoming))
        assertEquals("الصف اتدمج", 1, stats.applied)
        assertEquals("الجدول اتحدّث", "اسم جديد", s.partyById(id)?.name)

        // **النسخة الاحتياطية**: الملف بيتبني من الشرائح — الاسم الجديد لازم يبان جواها.
        val out = File.createTempFile("almandoub-merge-export", ".json.gz")
        try {
            out.outputStream().use { s.exportBackup(it) }
            val text = GZIPInputStream(out.inputStream(), 1 shl 16).reader(Charsets.UTF_8).readText()
            println("== حجم النسخة: " + out.length() + " بايت · فيه الاسم الجديد: " + text.contains("اسم جديد"))
            assertTrue("الصف المدمج لازم يكون في النسخة الاحتياطية", text.contains("اسم جديد"))
            // **وصف واحد مش اتنين**: الدمج بيستبدل مش بيضيف.
            val numbers = BackupNumbers.fromStream(out.inputStream()) { _, _ -> }
            assertEquals("صف عميل واحد", 1, numbers.count("customers"))
        } finally {
            out.delete()
        }
    }
}
