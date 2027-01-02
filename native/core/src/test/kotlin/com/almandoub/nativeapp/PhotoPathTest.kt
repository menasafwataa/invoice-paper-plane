package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **مسار الصورة ما يطلعش بره مجلد الصور** (٢ يناير ٢٠٢٧).
 *
 * `doc_photos.file` بييجي من القاعدة، والقاعدة بترجع من نسخة احتياطية — يعني ملف ممكن حد
 * يعدّله. مسار زي `../almandoub.db` كان بيخلّي التطبيق يقرا أو **يمسح** ملف بره مجلد الصور
 * (قاعدة البيانات نفسها مثلًا) عند حذف صورة أو مستند.
 */
class PhotoPathTest {

    private class Bench(val store: BackupStore, val sql: Sql, val photos: Photos, val dir: File, val root: File)

    private fun bench(): Bench {
        val root = TestDb.tempDir()
        val db = TestDb.open(File(root, "photos.db"))
        val dir = File(root, "photos")
        val photos = Photos(db.sql, dir)
        photos.ensureTable()
        return Bench(db.store, db.sql, photos, dir, root)
    }

    /** صف زي اللي الاستعادة بتحطه: القيم من الملف بالحرف. */
    private fun row(b: Bench, id: String, docId: String, file: String) {
        b.sql.exec(
            "INSERT OR REPLACE INTO doc_photos(id, doc_id, file, bytes, created_ms, created_by) VALUES(?,?,?,?,?,?)",
            listOf(id, docId, file, 6L, 0L, ""),
        )
    }

    @Test
    fun a_backup_cannot_point_a_photo_outside_the_photo_folder() {
        val b = bench()
        val secret = File(b.root, "almandoub.db").apply { writeText("secret-data") }
        assertTrue(secret.isFile)

        row(b, "p1", "doc-1", "../almandoub.db")

        val p = b.photos.list("doc-1").first()
        val f = b.photos.fileOf(p)
        assertTrue("المسار طلع بره مجلد الصور: ${f.path}", f.canonicalPath.startsWith(b.dir.canonicalPath))
        assertFalse("قرأ الملف اللي بره", f.canonicalPath == secret.canonicalPath)

        // الحذف ما يمسحش الملف اللي بره
        b.photos.delete("p1")
        assertTrue("الملف اللي بره المجلد اتمسح", secret.exists())
        assertEquals("الصف ما اتمسحش", 0, b.photos.list("doc-1").size)
    }

    @Test
    fun deleting_a_document_does_not_delete_files_outside_the_folder() {
        val b = bench()
        val secret = File(b.root, "important.txt").apply { writeText("keep me") }
        row(b, "p1", "doc-9", "../../important.txt")
        b.photos.deleteForDoc("doc-9")
        assertTrue("الملف اللي بره المجلد اتمسح مع المستند", secret.exists())
    }

    @Test
    fun a_document_id_with_a_slash_is_refused() {
        val b = bench()
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 1, 2, 3, 4, 5)
        val (id, error) = b.photos.add("../../outside", jpeg)
        assertNull("اتقبل معرّف مستند فيه مسار", id)
        assertNotNull(error)
        assertFalse(File(b.dir, "../../outside").exists())
    }

    @Test
    fun a_normal_photo_still_works() {
        val b = bench()
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 1, 2, 3, 4, 5)
        val (id, error) = b.photos.add("doc-7", jpeg)
        assertNull(error)
        val p = b.photos.list("doc-7").first()
        assertEquals(id, p.id)
        val f = b.photos.fileOf(p)
        assertTrue("الصورة الطبيعية مش موجودة", f.isFile)
        assertEquals("البايتات اتغيّرت", jpeg.size, f.readBytes().size)
        b.photos.delete(p.id)
        assertFalse(f.exists())
    }

    @Test
    fun only_relative_paths_inside_the_folder_are_accepted() {
        assertTrue(Photos.isSafeRelative("doc-1/abc.jpg"))
        assertFalse(Photos.isSafeRelative("../x.jpg"))
        assertFalse(Photos.isSafeRelative("a/../../x.jpg"))
        assertFalse(Photos.isSafeRelative("/etc/passwd"))
        assertFalse(Photos.isSafeRelative("a\\b.jpg"))
        assertFalse(Photos.isSafeRelative(""))
        assertFalse(Photos.isSafeRelative("a//b.jpg"))
    }
}
