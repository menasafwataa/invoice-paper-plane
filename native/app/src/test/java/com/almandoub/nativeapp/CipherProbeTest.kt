package com.almandoub.nativeapp

import android.content.Context
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **سؤال واحد**: هل تشفير القاعدة بيتقاس في البيئة دي أصلًا؟
 * لو المكتبة الأصلية ما اتحمّلتش، الرقم مش موجود — وما بنخترعش رقم.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class CipherProbeTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun can_the_encryption_library_load_here() {
        val out = StringBuilder()
        try {
            net.sqlcipher.database.SQLiteDatabase.loadLibs(ctx)
            out.append("loaded=yes\n")
            val plain = java.io.File(ctx.cacheDir, "probe-plain.db").also { if (it.exists()) it.delete() }
            val enc = java.io.File(ctx.cacheDir, "probe-enc.db").also { if (it.exists()) it.delete() }

            // نفس الشغل على القاعدتين: كتابة ٢٠٠٠ صف وقراءة صفحة.
            val plainMs = timeWrites {
                android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(plain, null).use { db ->
                    db.execSQL("CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT, amount REAL)")
                    db.beginTransaction()
                    for (i in 0 until 2000) db.execSQL("INSERT INTO t(name, amount) VALUES(?,?)", arrayOf("صنف $i", i * 1.5))
                    db.setTransactionSuccessful()
                    db.endTransaction()
                }
            }
            val encMs = timeWrites {
                val db = net.sqlcipher.database.SQLiteDatabase.openOrCreateDatabase(enc, "probe-pass", null)
                db.execSQL("CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT, amount REAL)")
                db.beginTransaction()
                for (i in 0 until 2000) db.execSQL("INSERT INTO t(name, amount) VALUES(?,?)", arrayOf<Any>("صنف $i", i * 1.5))
                db.setTransactionSuccessful()
                db.endTransaction()
                db.close()
            }
            out.append("plainMs=").append(plainMs).append("\nencMs=").append(encMs).append("\n")
            out.append("encFileIsPlaintext=").append(looksLikeSqlite(enc)).append("\n")
        } catch (t: Throwable) {
            out.append("loaded=no\nreason=").append(t.javaClass.simpleName).append(": ").append(t.message?.take(200)).append("\n")
        }
        RealData.require("/downloads/cipher-probe.txt").writeText(out.toString())
        println("CIPHER-PROBE\n" + out)
    }

    private fun timeWrites(block: () -> Unit): Long {
        val t0 = System.nanoTime()
        block()
        return (System.nanoTime() - t0) / 1_000_000
    }

    /** أول ١٦ بايت في قاعدة SQLite العادية: "SQLite format 3". */
    private fun looksLikeSqlite(f: java.io.File): Boolean {
        if (!f.exists()) return false
        val head = ByteArray(15)
        f.inputStream().use { it.read(head) }
        return String(head, Charsets.US_ASCII).startsWith("SQLite format 3")
    }
}
