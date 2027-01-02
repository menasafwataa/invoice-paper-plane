package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **صور المستندات مشفّرة على القرص** (٢ يناير ٢٠٢٧).
 *
 * القاعدة مشفّرة (SQLCipher) والنسخ AES-GCM، لكن الصور كانت ملفات JPEG خام — نفس بيانات العميل
 * بحماية أقل. الاختبار بيثبت إن:
 * 1. اللي بيتكتب على القرص **مش صورة خام** (مفيش بصمة JPEG/PNG، وفيه علامة `ALM1`).
 * 2. اللي بيترجع من `read` هو **نفس بايتات الصورة الأصلية** بالحرف.
 * 3. مفتاح تاني ما بيفتحش، وبايت اتغيّر ما بيفتحش.
 * 4. الصور القديمة (اللي قبل التشفير) لسه بتتقرا، وبتتشفّر مرة واحدة بـ`sealExisting`.
 */
class PhotoSealTest {

    private val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 1, 2, 3, 4, 5, 6, 7, 8)

    private fun key(seed: String) = AesGcmPhotoSeal.keyFrom(seed)

    private class Bench(val sql: Sql, val photos: Photos, val dir: File)

    private fun bench(seal: PhotoSeal): Bench {
        val root = TestDb.tempDir()
        val db = TestDb.open(File(root, "photos.db"))
        val dir = File(root, "photos")
        val photos = Photos(db.sql, dir, seal)
        photos.ensureTable()
        return Bench(db.sql, photos, dir)
    }

    private fun row(b: Bench, id: String, docId: String, file: String, size: Long) {
        b.sql.exec(
            "INSERT OR REPLACE INTO doc_photos(id, doc_id, file, bytes, created_ms, created_by) VALUES(?,?,?,?,?,?)",
            listOf(id, docId, file, size, 0L, ""),
        )
    }

    @Test
    fun the_file_on_disk_is_not_a_raw_jpeg() {
        val b = bench(AesGcmPhotoSeal(key("pass-1")))
        val (id, error) = b.photos.add("doc-1", jpeg)
        assertNull(error)
        assertNotNull(id)
        val raw = b.photos.fileOf(b.photos.list("doc-1").first()).readBytes()
        assertTrue("الملف مش مشفّر (علامة ALM1 مش موجودة)", AesGcmPhotoSeal.looksSealed(raw))
        assertNull("الملف لسه بيتقرا كصورة JPEG خام", Photos.kindOf(raw))
        assertFalse("بصمة JPEG لسه في أول الملف", raw[0] == 0xFF.toByte() && raw[1] == 0xD8.toByte())
        assertTrue("الحجم على القرص لازم يزيد بـIV وtag", raw.size > jpeg.size)
    }

    @Test
    fun read_returns_the_original_bytes() {
        val b = bench(AesGcmPhotoSeal(key("pass-1")))
        b.photos.add("doc-1", jpeg)
        val p = b.photos.list("doc-1").first()
        assertArrayEquals("الصورة رجعت مختلفة", jpeg, b.photos.read(p))
    }

    @Test
    fun another_key_cannot_open_it() {
        val b = bench(AesGcmPhotoSeal(key("pass-1")))
        b.photos.add("doc-1", jpeg)
        val p = b.photos.list("doc-1").first()
        val stranger = Photos(b.sql, b.dir, AesGcmPhotoSeal(key("pass-2")))
        assertNull("مفتاح تاني فتح الصورة", stranger.read(p))
    }

    @Test
    fun a_changed_byte_does_not_open() {
        val b = bench(AesGcmPhotoSeal(key("pass-1")))
        b.photos.add("doc-1", jpeg)
        val p = b.photos.list("doc-1").first()
        val file = b.photos.fileOf(p)
        val raw = file.readBytes()
        raw[raw.size - 1] = (raw[raw.size - 1].toInt() xor 0x01).toByte()
        file.writeBytes(raw)
        assertNull("الملف المتعبّث فيه اتفك", b.photos.read(p))
    }

    @Test
    fun an_old_plain_photo_still_reads_and_gets_sealed_once() {
        val b = bench(AesGcmPhotoSeal(key("pass-1")))
        // صورة قديمة زي ما كان البرنامج بيكتبها: ملف خام + صف في القاعدة
        val old = File(b.dir, "doc-9/old.jpg")
        old.parentFile?.mkdirs()
        old.writeBytes(jpeg)
        row(b, "old-1", "doc-9", "doc-9/old.jpg", jpeg.size.toLong())

        val p = b.photos.list("doc-9").first()
        assertArrayEquals("الصورة القديمة ما اتقراتش", jpeg, b.photos.read(p))

        assertEquals("عدد اللي اتشفّر", 1, b.photos.sealExisting())
        assertTrue("الملف القديم لسه خام", AesGcmPhotoSeal.looksSealed(old.readBytes()))
        assertArrayEquals("الصورة القديمة بعد التشفير", jpeg, b.photos.read(p))
        assertEquals("اتشفّرت مرتين", 0, b.photos.sealExisting())
    }

    @Test
    fun no_key_means_no_plain_write_when_the_app_configured_one() {
        // التطبيق حط مزوّد مفتاح والمفتاح مش راجع (Keystore مش متاح) ⇒ ما ينفعش نكتب خام
        Photos.sealProvider = { null }
        try {
            val root = TestDb.tempDir()
            val db = TestDb.open(File(root, "p.db"))
            val photos = Photos(db.sql, File(root, "photos"))
            photos.ensureTable()
            val (id, error) = photos.add("doc-1", jpeg)
            assertNull("اتكتبت صورة خام من غير مفتاح", id)
            assertNotNull(error)
            assertEquals(0, photos.list("doc-1").size)
        } finally {
            Photos.sealProvider = null
        }
    }

    @Test
    fun the_key_depends_on_the_database_key() {
        assertArrayEquals(key("same"), key("same"))
        assertFalse(key("a").contentEquals(key("b")))
        assertEquals(32, key("x").size)
    }
}
