package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **زمن كشف الحساب** (ob-109): ٦٦٦٧ مستند على طرف واحد. القياس بيطبع المللي في مخرجات التست
 * عشان يتقارن قبل/بعد على نفس الجهاز ونفس البيانات.
 */
class StatementSpeedTest {

    private fun store(count: Int): Pair<BackupStore, String> {
        val path = "/tmp/statement-speed.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        val partyId = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "طرف سرعة"))
        conn.createStatement().use { st ->
            for (i in 1..count) {
                val day = "2026-12-0" + (1 + i % 9)
                val at = day + "T10:00:00Z"
                st.execute(
                    "INSERT INTO invoices(id, number, number_tail, type, party_id, party_name, party_key, total, paid," +
                        " created_at, cairo_day, cairo_month, kept, party_effect, payment_recorded)" +
                        " VALUES('i$i','S-$i',$i,'cash_sale','$partyId','طرف سرعة','$partyId',100,100," +
                        " '$at','$day','${day.take(7)}',1,100,1)",
                )
            }
        }
        return s to partyId
    }

    @Test
    fun statement_of_6667_documents() {
        val (s, partyId) = store(6667)
        // تسخين مرة (كاش الصفحات) — القياس على ٣ تشغيلات، كلها مطبوعة، مش متوسط.
        s.partyStatement(partyId)
        val times = ArrayList<Long>()
        var rows = 0
        repeat(3) {
            val t0 = System.nanoTime()
            val st = s.partyStatement(partyId)
            times.add((System.nanoTime() - t0) / 1_000_000)
            rows = st?.rows?.size ?: 0
        }
        println("STATEMENT_6667_MS=" + times.joinToString(","))
        assertEquals("كل المستندات في الكشف", 6667, rows)
    }
}
