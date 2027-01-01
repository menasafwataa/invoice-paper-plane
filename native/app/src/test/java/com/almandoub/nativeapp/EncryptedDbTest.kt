package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/**
 * **قاعدة البيانات مشفّرة، والترقية من قاعدة قديمة ما بتضيّعش صف**.
 *
 * التست ده بيشتغل على قاعدة SQLite حقيقية: بيعمل قاعدة عادية (زي اللي على أجهزة المناديب
 * دلوقتي)، بينادي نفس المسار اللي التطبيق بينادي عليه ([EncryptedDb.open])، وبيتأكد إن:
 * ١) الملف على القرص بقى مش SQLite عادي (رأسه اتغيّر)، ٢) كل الصفوف لسه موجودة، ٣) الفتح تاني
 * ما بيعملش ترقية تانية ولا بيضيّع حاجة.
 *
 * لو مكتبة التشفير الأصلية ما اتحمّلتش في بيئة الاختبار دي، التست بيتخطى نفسه بدل ما يفشل
 * (زي `CipherProbeTest`) — القرار الحقيقي على التليفون.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class EncryptedDbTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private val name = "enc-test.db"

    private fun dbFile(): File = ctx.getDatabasePath(name)

    private fun plainHeader(f: File): String {
        val head = ByteArray(15)
        f.inputStream().use { it.read(head) }
        return String(head, Charsets.US_ASCII)
    }

    /** قاعدة قديمة غير مشفّرة فيها ٣ عملاء — نفس شكل قاعدة الإنتاج. */
    private fun makePlainDatabase() {
        val file = dbFile()
        file.parentFile?.mkdirs()
        if (file.exists()) file.delete()
        val db = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(file, null)
        try {
            db.execSQL("CREATE TABLE parties(id TEXT PRIMARY KEY, name TEXT, opening_balance REAL)")
            db.execSQL("INSERT INTO parties VALUES('c1','أحمد',200)")
            db.execSQL("INSERT INTO parties VALUES('c2','محمود',150)")
            db.execSQL("INSERT INTO parties VALUES('c3','وليد',-50)")
            db.version = 3
        } finally {
            db.close()
        }
    }

    private fun libraryLoaded(): Boolean = try {
        net.sqlcipher.database.SQLiteDatabase.loadLibs(ctx)
        true
    } catch (t: Throwable) {
        false
    }

    @Test
    fun plain_database_is_encrypted_in_place_and_keeps_every_row() {
        assumeTrue("مكتبة SQLCipher مش متاحة في بيئة الاختبار دي", libraryLoaded())
        makePlainDatabase()
        val file = dbFile()
        assertTrue("قبل: SQLite عادي", plainHeader(file).startsWith("SQLite format 3"))
        assertFalse(EncryptedDb.isEncrypted(file))

        val handle = EncryptedDb.open(ctx, name, 3)
        val rows = try {
            handle.sql.query("SELECT count(*) FROM parties", emptyList()).first().first()
        } finally {
            handle.close()
        }
        assertEquals("الصفوف كلها لسه موجودة", 3L, (rows as Number).toLong())

        // الملف نفسه ما بقاش قاعدة عادية: أي حد يفتحه بـSQLite هيقول «file is not a database».
        assertTrue("بعد: مش SQLite عادي", EncryptedDb.isEncrypted(file))
        assertFalse(plainHeader(file).startsWith("SQLite format 3"))
        assertTrue("ومفيش ملف مشفّر زيادة جنبه", !File(file.path + "-enc").exists())
    }

    @Test
    fun opening_again_does_not_re_encrypt_or_lose_rows() {
        assumeTrue("مكتبة SQLCipher مش متاحة في بيئة الاختبار دي", libraryLoaded())
        makePlainDatabase()
        EncryptedDb.open(ctx, name, 3).close()

        val again = EncryptedDb.open(ctx, name, 3)
        val rows = try {
            again.sql.query("SELECT name FROM parties WHERE id = 'c1'", emptyList()).first().first()
        } finally {
            again.close()
        }
        assertEquals("أحمد", rows)
        // إصدار الشكل محفوظ — من غيره التطبيق يفتكر القاعدة قديمة ويمسح الجداول.
        val check = net.sqlcipher.database.SQLiteDatabase.openDatabase(
            dbFile().path, EncryptedDb.passphrase(ctx), null,
            net.sqlcipher.database.SQLiteDatabase.OPEN_READONLY,
        )
        val version = try { check.version } finally { check.close() }
        assertEquals("إصدار الشكل محفوظ", 3, version)
    }

    @Test
    fun the_key_is_not_written_next_to_the_data() {
        assumeTrue("مكتبة SQLCipher مش متاحة في بيئة الاختبار دي", libraryLoaded())
        makePlainDatabase()
        EncryptedDb.open(ctx, name, 3).close()
        val pass = EncryptedDb.passphrase(ctx)
        // المفتاح جوه Keystore/الـprefs المشفّرة، ومش موجود في ملف القاعدة ولا في ملف جانبه.
        val bytes = dbFile().readBytes()
        assertFalse(
            "مفتاح القاعدة مش مكتوب جوه الملف",
            String(bytes, Charsets.ISO_8859_1).contains(pass),
        )
        assertTrue("المفتاح ليه طول معقول", pass.length >= 32)
    }
}
