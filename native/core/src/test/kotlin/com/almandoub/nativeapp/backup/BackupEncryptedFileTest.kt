package com.almandoub.nativeapp.backup

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.zip.GZIPOutputStream

/**
 * **النسخة الاحتياطية بعد التشفير**: نفس المسار المستخدم في الشاشة — `withManifest` بيكتب،
 * و`read` بيقرا. الملفات القديمة غير المشفّرة لازم تفضل تتقرا، والملف المشفّر لازم يطلب كلمة السر
 * بدل ما يقول «الملف تالف».
 */
class BackupEncryptedFileTest {

    private val made = ArrayList<File>()

    private fun dir(): File =
        File(System.getProperty("java.io.tmpdir"), "almandoub-bfile-" + System.nanoTime())
            .also { it.mkdirs(); made.add(it) }

    @After
    fun clean() {
        BackupPassword.clear()
        for (d in made) d.deleteRecursively()
    }

    private fun body(d: File): File {
        val text = """
            {"invoices":[{"id":"1","total":100},{"id":"2","total":50}],
             "customers":[{"id":"c1","name":"أحمد","opening_balance":200}]}
        """.trimIndent()
        val f = File(d, "body.json.gz")
        GZIPOutputStream(f.outputStream()).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return f
    }

    private fun manifest(numbers: BackupNumbers.Numbers) = BackupManifest(
        createdAt = "2027-01-01T10:00:00Z",
        appVersion = "test",
        schemaVersion = 3,
        device = "jvm",
        bytes = 1234,
        exportMs = 5,
        numbers = numbers,
    )

    @Test
    fun encrypted_backup_round_trips_with_the_password() {
        val d = dir()
        val out = File(d, "sales-backup.json.gz")
        BackupFile.withManifest(
            body(d),
            out,
            manifest(
                BackupNumbers.Numbers(
                    mapOf("invoices" to 2, "customers" to 1),
                    mapOf("invoices.total" to 150.0, "customers.opening_balance" to 200.0),
                ),
            ),
            password = "كلمة-المستخدم",
        )

        assertTrue("الملف على القرص لازم يكون مشفّر", BackupCrypto.isEncrypted(out))

        val read = BackupFile.read(out, "كلمة-المستخدم")
        assertEquals(2, read.numbers.count("invoices"))
        assertEquals(1, read.numbers.count("customers"))
        assertEquals(150.0, read.numbers.sum("invoices.total"), 0.001)
        assertNotNull("البيان لازم يفضل جوه الملف", read.manifest)
        assertEquals("test", read.manifest!!.appVersion)
        assertEquals(read.numbers.fingerprint(), read.manifest!!.fingerprint)
    }

    @Test
    fun encrypted_backup_without_password_asks_for_it() {
        val d = dir()
        val out = File(d, "sales-backup.json.gz")
        BackupFile.withManifest(body(d), out, manifest(BackupNumbers.Numbers(mapOf("invoices" to 2), emptyMap())), password = "س")

        var thrown: Throwable? = null
        try {
            BackupFile.read(out, null)
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("لازم يطلب كلمة السر مش يقول تالف", thrown is BackupFile.PasswordRequired)
    }

    @Test
    fun old_unencrypted_backup_still_opens() {
        val d = dir()
        val out = File(d, "old-backup.json.gz")
        // نسخة من قبل التشفير: gzip عادي بدون رأس
        BackupFile.withManifest(
            body(d),
            out,
            manifest(BackupNumbers.Numbers(mapOf("invoices" to 2), emptyMap())),
            password = null,
        )
        assertFalse(BackupCrypto.isEncrypted(out))

        val read = BackupFile.read(out) // مفيش كلمة سر — وبتتقرا زي الأول
        assertEquals(2, read.numbers.count("invoices"))
        assertNotNull(read.manifest)
    }

    @Test
    fun password_from_the_session_is_used_by_default() {
        val d = dir()
        val out = File(d, "session-backup.json.gz")
        BackupPassword.set("كلمة-الجلسة")
        BackupFile.withManifest(body(d), out, manifest(BackupNumbers.Numbers(mapOf("invoices" to 2), emptyMap())))
        assertTrue(BackupCrypto.isEncrypted(out))
        assertEquals(2, BackupFile.read(out).numbers.count("invoices"))
    }

    @Test
    fun provider_supplies_the_saved_password() {
        val d = dir()
        val out = File(d, "provider-backup.json.gz")
        BackupPassword.provider = { "المحفوظة-على-الجهاز" }
        try {
            BackupFile.withManifest(body(d), out, manifest(BackupNumbers.Numbers(mapOf("invoices" to 2), emptyMap())))
            assertTrue(BackupCrypto.isEncrypted(out))
            assertEquals(2, BackupFile.read(out).numbers.count("invoices"))
        } finally {
            BackupPassword.provider = null
        }
    }

    @Test
    fun wrong_password_does_not_look_like_a_corrupt_file() {
        val d = dir()
        val out = File(d, "sales-backup.json.gz")
        BackupFile.withManifest(body(d), out, manifest(BackupNumbers.Numbers(mapOf("invoices" to 2), emptyMap())), password = "الصح")
        var thrown: Throwable? = null
        try {
            BackupFile.read(out, "الغلط")
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("كلمة سر غلط = رسالة كلمة سر، مش «الملف تالف»", thrown is BackupCrypto.WrongPassword)
    }
}
