package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الفتحة التانية ما بتعملش شغل الترقية** (P0 عكسي، ١ يناير ٢٠٢٧): لو `shapeOk` بتفشل كل مرة،
 * كل فتحة بتعيد ~٢٥ `CREATE INDEX` + `ANALYZE` على القاعدة كلها.
 */
class AdditionsRunOnceTest {

    /** يعدّ أوامر إنشاء الفهارس اللي بتوصل للقاعدة. */
    private class CountingSql(private val inner: Sql) : Sql {
        var indexCommands = 0
        var analyzes = 0
        override fun exec(sql: String, args: List<Any?>) {
            if (sql.contains("CREATE INDEX", ignoreCase = true) && !sql.contains("IF NOT EXISTS", ignoreCase = true)) {
                indexCommands++
            }
            if (sql.trim().equals("ANALYZE", ignoreCase = true)) analyzes++
            inner.exec(sql, args)
        }
        override fun query(sql: String, args: List<Any?>): List<List<Any?>> = inner.query(sql, args)
        override fun <T> transaction(block: () -> T): T = inner.transaction(block)
    }

    @Test
    fun secondOpenDoesNoIndexWork() {
        val file = File.createTempFile("almandoub-open-once", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val counting = CountingSql(TestSql(conn))
        val store = BackupStore(counting) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        assertTrue("الفتحة الأولى بتعمل ANALYZE", counting.analyzes > 0)

        counting.indexCommands = 0
        counting.analyzes = 0
        store.ensureAdditions()
        assertEquals("الفتحة التانية ما بتبنيش ولا فهرس", 0, counting.indexCommands)
        assertEquals("وما بتعملش ANALYZE على القاعدة", 0, counting.analyzes)
    }
}
