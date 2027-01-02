package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **حارس الجدول المشتق** (`daily_product`): أي رقم في الجدول لازم يطابق إعادة حسابه من البنود
 * الخام بالحرف. الجدول مش مصدر حقيقة — لو اختلف، الاختبار بيفشل.
 */
class DailyProductsTest {

    private fun open(path: String): Pair<BackupStore, java.sql.Connection> {
        Class.forName("org.sqlite.JDBC")
        val c = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(c)) { File(path).length() }
        return s to c
    }

    private fun temp(): Pair<BackupStore, java.sql.Connection> {
        val p = File.createTempFile("daily-", ".db").path
        val (s, c) = open(p)
        s.createSchema()
        s.markSchemaReady()
        s.ensureAdditions()
        return s to c
    }

    /** تجميع البنود الخام — نفس استعلام التقرير الأصلي، من غير الجدول. */
    private fun rawRows(c: java.sql.Connection, from: String, to: String): List<List<Any?>> =
        c.prepareStatement(
            """SELECT i.cairo_day, COALESCE(t.product_id,''),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_factor,1)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_factor,1)
                                        ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.total
                                        WHEN i.type = 'sale_return' THEN -t.total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_cost,0)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_cost,0)
                                        ELSE 0 END),0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('cash_sale','credit_sale','sale_return')
               GROUP BY i.cairo_day, COALESCE(t.product_id,'')
               ORDER BY 1, 2""",
        ).use { ps ->
            ps.setString(1, from); ps.setString(2, to)
            ps.executeQuery().use { rs ->
                val out = ArrayList<List<Any?>>()
                while (rs.next()) {
                    out.add(listOf(rs.getObject(1), rs.getObject(2), rs.getDouble(3), rs.getDouble(4), rs.getDouble(5)))
                }
                out
            }
        }

    private fun derivedRows(s: BackupStore, from: String, to: String): List<List<Any?>> =
        s.dailyProductRows(from, to)
            .map { listOf(it[0], it[1], (it[3] as Number).toDouble(), (it[4] as Number).toDouble(), (it[5] as Number).toDouble()) }
            .sortedWith(compareBy({ it[0] as String }, { it[1] as String }))

    private fun same(s: BackupStore, c: java.sql.Connection, tag: String) {
        val from = "1900-01-01"; val to = "9999-12-31"
        val raw = rawRows(c, from, to).map {
            listOf(it[0], it[1], (it[2] as Number).toDouble(), (it[3] as Number).toDouble(), (it[4] as Number).toDouble())
        }
        val der = derivedRows(s, from, to)
        assertEquals("$tag: عدد صفوف الجدول لازم يساوي الخام", raw.size, der.size)
        for (i in raw.indices) {
            assertEquals("$tag: اليوم", raw[i][0] as String, der[i][0] as String)
            assertEquals("$tag: الصنف", raw[i][1] as String, der[i][1] as String)
            assertEquals("$tag: الكمية", raw[i][2] as Double, der[i][2] as Double, 0.0)
            assertEquals("$tag: البيع", raw[i][3] as Double, der[i][3] as Double, 0.0)
            assertEquals("$tag: التكلفة", raw[i][4] as Double, der[i][4] as Double, 0.0)
        }
    }

    /**
     * **الطرف لازم يكون موجود قبل السند** (٢ يناير ٢٠٢٧): `saveVoucher` بقت ترفض سند على طرف
     * مش مسجل — ده اللي بيمنع سند يتيم بفلوس من غير رصيد حد. التستات بقت تعمل الأطراف الأول.
     */
    private fun createPartyFor(store: BackupStore, id: String, kind: String = "customer") {
        store.saveParty(BackupStore.PartyDraft(kind = kind, name = "طرف $id"), id)
    }

    private fun line(pid: String, qty: Double = 2.0, price: Double = 50.0, cost: Double = 25.0) =
        BackupStore.DraftLine(pid, "صنف $pid", "علبة", qty, price, 1.0, unitCost = cost)

    @Test
    fun derivedMatchesRaw_throughEveryMutation() {
        val (s, c) = temp()
        s.rebuildDailyProducts()
        assertTrue("الجدول لازم يبقى جاهز بعد البناء", s.dailyProductsReady())
        same(s, c, "بعد البناء")

        val saleId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "عميل",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(line("p1"), line("p2", 3.0, 70.0, 30.0)), paid = 0.0, paymentRecorded = false,
            ),
        )
        same(s, c, "بعد حفظ فاتورة")

        val retId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = null, partyName = "عميل",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(line("p1", 1.0)), paid = 0.0, paymentRecorded = false,
                refundCash = 0.0, refInvoiceId = saleId,
            ),
        )
        same(s, c, "بعد مرتجع")

        createPartyFor(s, "p1")
        s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = "p1", amount = 10.0, method = "cash",
                direction = "in", createdAt = java.time.Instant.now().toString(),
            ),
        )
        same(s, c, "بعد سند")

        s.updateInvoice(
            saleId,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "عميل",
                createdAt = java.time.Instant.now().toString(),
                lines = listOf(line("p1", 5.0), line("p2", 1.0, 70.0, 30.0)), paid = 0.0, paymentRecorded = false,
            ),
        )
        same(s, c, "بعد تعديل الفاتورة")

        s.deleteInvoice(retId)
        same(s, c, "بعد حذف المرتجع")

        s.deleteInvoice(saleId)
        same(s, c, "بعد حذف الفاتورة")
    }

    @Test
    fun derivedMatchesRaw_onRealData() {
        val path = System.getenv("ALMANDOUB_REAL_DB") ?: "/tmp/audit/audit.db"
        assumeTrue("قاعدة مينا الحقيقية مش موجودة على الجهاز ده", File(path).exists())
        val (s, _) = open(path)
        // الجدول مش مبني على القاعدة دي: بنبنيه هنا ونقارن على بيانات حقيقية فيها كل الحالات القديمة
        s.rebuildDailyProducts()
        assertTrue(s.dailyProductsReady())
        val c = DriverManager.getConnection("jdbc:sqlite:$path")
        same(s, c, "بيانات مينا الحقيقية")
    }
}
