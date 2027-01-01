package com.almandoub.nativeapp.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.MessageDigest

/**
 * **تشفير النسخة الاحتياطية**: الملف المشفّر مايتقراش من غير كلمة السر، وبيتفك بكلمة السر على
 * أي جهاز، والملف اللي اتعبث فيه بيترفض — مش بيتفك لنص بيانات.
 */
class BackupCryptoTest {

    private fun dir(): File =
        File(System.getProperty("java.io.tmpdir"), "almandoub-crypto-" + System.nanoTime()).also { it.mkdirs() }

    private fun sample(dir: File, size: Int = 200_000): File {
        val f = File(dir, "plain.bin")
        val bytes = ByteArray(size)
        java.util.Random(7).nextBytes(bytes)
        // نص عربي في النص — بنتأكد إنه مش ظاهر في الملف المشفّر.
        val mark = "أحمد محمد — رصيد ١٥٠٠ جنيه".toByteArray(Charsets.UTF_8)
        System.arraycopy(mark, 0, bytes, size / 2, mark.size)
        f.writeBytes(bytes)
        return f
    }

    private fun sha(f: File): String =
        MessageDigest.getInstance("SHA-256").digest(f.readBytes()).joinToString("") { "%02x".format(it) }

    @Test
    fun round_trip_keeps_every_byte() {
        val d = dir()
        val plain = sample(d)
        val enc = File(d, "backup.enc")
        val back = File(d, "back.out")

        BackupCrypto.encrypt(plain, enc, "كلمة-سر-قوية-123")

        assertTrue("الملف لازم يبان مشفّر", BackupCrypto.isEncrypted(enc))
        assertNotEquals("المحتوى لازم يختلف", sha(plain), sha(enc))
        assertTrue("الملف لازم يبقى أكبر من الرأس", enc.length() > BackupCrypto.HEADER_BYTES)

        BackupCrypto.decrypt(enc, back, "كلمة-سر-قوية-123")
        assertEquals("الفك لازم يرجّع نفس البايتات", sha(plain), sha(back))
    }

    @Test
    fun no_plaintext_leaks_into_the_file() {
        val d = dir()
        val plain = sample(d)
        val enc = File(d, "backup.enc")
        BackupCrypto.encrypt(plain, enc, "pass")
        val text = String(enc.readBytes(), Charsets.ISO_8859_1)
        assertFalse("مفيش اسم عميل في الملف المشفّر", text.contains("أحمد محمد"))
        // أول ٨ بايت هي بصمة الشكل، مش بصمة gzip.
        val head = enc.readBytes().copyOf(2)
        assertNotEquals("مش gzip", 0x1f, head[0].toInt() and 0xFF)
    }

    @Test
    fun wrong_password_is_refused_and_leaves_nothing() {
        val d = dir()
        val plain = sample(d)
        val enc = File(d, "backup.enc")
        val back = File(d, "back.out")
        BackupCrypto.encrypt(plain, enc, "الصح")

        var thrown: Throwable? = null
        try {
            BackupCrypto.decrypt(enc, back, "الغلط")
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("كلمة سر غلط لازم تترفض", thrown is BackupCrypto.WrongPassword)
        assertFalse("ما يسيبهاش ملف نص على القرص", back.exists())
    }

    @Test
    fun tampered_file_is_refused() {
        val d = dir()
        val plain = sample(d, 4096)
        val enc = File(d, "backup.enc")
        BackupCrypto.encrypt(plain, enc, "pass")

        // نعدّل بايت في المشفّر نفسه
        val bytes = enc.readBytes()
        bytes[bytes.size - 3] = (bytes[bytes.size - 3].toInt() xor 0x5A).toByte()
        enc.writeBytes(bytes)

        var thrown: Throwable? = null
        try {
            BackupCrypto.decrypt(enc, File(d, "out.bin"), "pass")
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("ملف متعبّث لازم يترفض", thrown is BackupCrypto.WrongPassword)
    }

    @Test
    fun tampered_header_is_refused() {
        val d = dir()
        val plain = sample(d, 4096)
        val enc = File(d, "backup.enc")
        BackupCrypto.encrypt(plain, enc, "pass")

        // نخلي عدد التكرارات ١ — محاولة تخفيف الحماية
        val bytes = enc.readBytes()
        bytes[10] = 0
        bytes[11] = 0
        bytes[12] = 0
        bytes[13] = 1
        enc.writeBytes(bytes)

        var thrown: Throwable? = null
        try {
            BackupCrypto.readHeader(enc)
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("رأس متعبّث لازم يترفض", thrown is BackupCrypto.Damaged)
    }

    @Test
    fun same_password_different_salt_gives_different_files() {
        val d = dir()
        val plain = sample(d, 2048)
        val a = File(d, "a.enc")
        val b = File(d, "b.enc")
        BackupCrypto.encrypt(plain, a, "نفس-الكلمة")
        BackupCrypto.encrypt(plain, b, "نفس-الكلمة")
        assertNotEquals("ملحين عشوائيين ⇒ ملفين مختلفين", sha(a), sha(b))

        // والاتنين بيتفكوا بنفس الكلمة — كل ملف شايل ملحه في رأسه.
        val outA = File(d, "a.out")
        val outB = File(d, "b.out")
        BackupCrypto.decrypt(a, outA, "نفس-الكلمة")
        BackupCrypto.decrypt(b, outB, "نفس-الكلمة")
        assertEquals(sha(plain), sha(outA))
        assertEquals(sha(plain), sha(outB))
    }

    @Test
    fun key_comes_from_the_password_alone_so_another_device_can_open_it() {
        val d = dir()
        val plain = sample(d, 1024)
        val enc = File(d, "backup.enc")
        BackupCrypto.encrypt(plain, enc, "كلمة-المستخدم", iterations = 50_000)

        // «جهاز تاني»: بيقرا الرأس من الملف بس (ملح + تكرارات) وبيشتق المفتاح بنفسه.
        val header = BackupCrypto.readHeader(enc)
        assertEquals("عدد التكرارات بيتحفظ في الملف", 50_000, header.iterations)
        assertEquals(BackupCrypto.SALT_BYTES, header.salt.size)
        assertEquals(BackupCrypto.IV_BYTES, header.iv.size)

        val k1 = BackupCrypto.derive("كلمة-المستخدم", header.salt, header.iterations).encoded
        val k2 = BackupCrypto.derive("كلمة-المستخدم", header.salt, header.iterations).encoded
        assertEquals("نفس الكلمة + نفس الملح ⇒ نفس المفتاح", k1.toList(), k2.toList())
        assertFalse("كلمة غلط ⇒ مفتاح تاني", k1.contentEquals(
            BackupCrypto.derive("كلمة-تانية", header.salt, header.iterations).encoded,
        ))
    }

    @Test
    fun plain_gzip_file_is_not_reported_as_encrypted() {
        val d = dir()
        val plain = File(d, "x.json.gz")
        java.util.zip.GZIPOutputStream(plain.outputStream()).use { it.write("{\"a\":1}".toByteArray()) }
        assertFalse(BackupCrypto.isEncrypted(plain))
    }
}
