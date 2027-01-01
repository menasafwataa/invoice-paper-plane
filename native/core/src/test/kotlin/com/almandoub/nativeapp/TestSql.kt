package com.almandoub.nativeapp

import java.sql.Connection
import java.sql.PreparedStatement

/**
 * تنفيذ `Sql` فوق JDBC/SQLite لاختبارات الـcore — نفس الواجهة اللي التليفون بيستخدمها،
 * فالكود اللي بيتقاس هنا هو الكود اللي بيشتغل على الجهاز.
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
