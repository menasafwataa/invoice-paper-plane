package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupReport
import com.almandoub.nativeapp.backup.BackupWriter
import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * **صور المستندات** (قرار مينا، ١ يناير ٢٠٢٧): ملفات على القرص مش BLOB.
 *
 * اللي بيتقاس:
 * 1. الحفظ بيرجّع الملف على القرص والقايمة في القاعدة.
 * 2. اللي مش صورة (أو أكبر من السقف) بيترفض — بالبصمة مش بالامتداد.
 * 3. سقف عدد الصور للمستند.
 * 4. الحذف بيشيل الصف **والملف**، وحذف المستند بيشيل كل صوره.
 * 5. النسخة الاحتياطية بترجّع القايمة، و`missing()` بتقول الصور الناقصة، والتنبيه بيظهر.
 */
class PhotosTest {

    private fun jpeg(size: Int = 64): ByteArray {
        val b = ByteArray(size)
        b[0] = 0xFF.toByte(); b[1] = 0xD8.toByte(); b[2] = 0xFF.toByte()
        for (i in 3 until size) b[i] = (i % 251).toByte()
        return b
    }

    @Test
    fun photos_live_on_disk_and_the_list_survives_the_backup() {
        val dir = TestDb.tempDir()
        val db = TestDb.open(File(dir, "a.db"))
        val photos = Photos(db.sql, File(dir, "photos"))

        val (id, error) = photos.add("inv-1", jpeg())
        assertNull("الصورة اترفضت: $error", error)
        assertNotNull(id)
        val list = photos.list("inv-1")
        assertEquals(1, list.size)
        assertTrue("الملف مش على القرص", photos.fileOf(list.first()).isFile)
        assertEquals("الحجم المسجّل", list.first().bytes, photos.fileOf(list.first()).length())

        // اللي مش صورة بيترفض بالبصمة
        val notImage = photos.add("inv-1", "سلام عليكم".toByteArray())
        assertNull("ملف مش صورة اتقبل", notImage.first)
        assertNotNull(notImage.second)

        // السقف: ٥ صور للمستند
        for (i in 2..Photos.MAX_PER_DOC) assertNull(photos.add("inv-1", jpeg()).second)
        assertEquals(Photos.MAX_PER_DOC, photos.list("inv-1").size)
        val sixth = photos.add("inv-1", jpeg())
        assertNull("الصورة السادسة اتقبلت", sixth.first)
        assertTrue(sixth.second!!.contains("صور"))

        // الحذف بيشيل الملف كمان
        val victim = photos.list("inv-1").first()
        val victimFile = photos.fileOf(victim)
        photos.delete(victim.id)
        assertFalse("الملف فضل على القرص", victimFile.exists())
        assertEquals(Photos.MAX_PER_DOC - 1, photos.list("inv-1").size)

        // النسخة الاحتياطية: القايمة بترجع، والصور ملفات فبتظهر «ناقصة» على جهاز تاني
        val out = ByteArrayOutputStream()
        db.store.exportBackup(out)
        val other = TestDb.open(File(dir, "b.db"))
        other.store.importBackup(out.toByteArray().inputStream())
        val otherPhotos = Photos(other.sql, File(dir, "photos-b"))
        assertEquals("قايمة الصور ما رجعتش", photos.list("inv-1").size, otherPhotos.list("inv-1").size)
        assertEquals("الصور المفروض ناقصة على الجهاز الجديد", otherPhotos.list("inv-1").size, otherPhotos.missing().size)

        val numbers = BackupNumbers.fromSql(other.sql)
        assertNotNull("التنبيه مش ظاهر", BackupReport.photoNote(numbers))
        assertTrue(BackupReport.photoNote(numbers)!!.contains("نسخة الصور"))

        // حذف المستند بيشيل كل صوره (الصفوف والملفات)
        val docPhotos = photos.list("inv-1")
        photos.deleteForDoc("inv-1")
        assertTrue(photos.list("inv-1").isEmpty())
        for (p in docPhotos) assertFalse("ملف يتيم: ${p.file}", photos.fileOf(p).exists())
    }
}
