package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Sql
import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import java.sql.PreparedStatement

/**
 * تنفيذ [Sql] فوق JDBC/SQLite **لاختبارات الوحدة بس**.
 *
 * نسخة محلية من `JdbcSql` اللي في `:harness`، عشان اختبارات طبقة النسخ الاحتياطي تفضل مستقلة
 * عن وحدة القياس (اللي ليها مالكها) وتشتغل لوحدها في أي بناء.
 */
class TestSql(private val conn: Connection) : Sql {

    override fun exec(sql: String, args: List<Any?>) {
        conn.prepareStatement(sql).use { ps -> bind(ps, args); ps.execute() }
    }

    override fun query(sql: String, args: List<Any?>): List<List<Any?>> {
        conn.prepareStatement(sql).use { ps ->
            bind(ps, args)
            ps.executeQuery().use { rs ->
                val cols = rs.metaData.columnCount
                val out = ArrayList<List<Any?>>()
                while (rs.next()) {
                    val row = ArrayList<Any?>(cols)
                    for (i in 1..cols) row.add(rs.getObject(i))
                    out.add(row)
                }
                return out
            }
        }
    }

    override fun <T> transaction(block: () -> T): T {
        val auto = conn.autoCommit
        conn.autoCommit = false
        try {
            val r = block()
            conn.commit()
            return r
        } catch (e: Throwable) {
            conn.rollback()
            throw e
        } finally {
            conn.autoCommit = auto
        }
    }

    private fun bind(ps: PreparedStatement, args: List<Any?>) {
        args.forEachIndexed { i, v ->
            when (v) {
                null -> ps.setObject(i + 1, null)
                is Int -> ps.setInt(i + 1, v)
                is Long -> ps.setLong(i + 1, v)
                is Double -> ps.setDouble(i + 1, v)
                is Float -> ps.setDouble(i + 1, v.toDouble())
                is Boolean -> ps.setInt(i + 1, if (v) 1 else 0)
                is ByteArray -> ps.setBytes(i + 1, v)
                else -> ps.setString(i + 1, v.toString())
            }
        }
    }
}

/** قاعدة اختبار على ملف مؤقت: نفس `BackupStore` اللي على التليفون، بس على الـJVM. */
class TestDb private constructor(val path: File, private val conn: Connection, val sql: TestSql, val store: BackupStore) {

    companion object {
        fun open(path: File): TestDb {
            path.delete()
            File(path.path + "-wal").delete()
            File(path.path + "-shm").delete()
            path.parentFile?.mkdirs()
            val conn = DriverManager.getConnection("jdbc:sqlite:${path.absolutePath}")
            conn.createStatement().use { st ->
                st.execute("PRAGMA journal_mode=WAL")
                st.execute("PRAGMA synchronous=NORMAL")
            }
            val sql = TestSql(conn)
            val store = BackupStore(sql) { path.length() }
            store.createSchema()
            store.markSchemaReady()
            return TestDb(path, conn, sql, store)
        }

        fun tempDir(): File {
            val d = File(System.getProperty("java.io.tmpdir"), "almandoub-backup-test-" + System.nanoTime())
            d.mkdirs()
            return d
        }
    }

    fun close() {
        try { conn.close() } catch (ignored: Throwable) {}
    }
}
