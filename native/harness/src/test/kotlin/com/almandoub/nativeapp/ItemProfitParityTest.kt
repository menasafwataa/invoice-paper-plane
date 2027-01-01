package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **تقرير ربح الأصناف: التجميع في SQL = الحساب في الرام، بالحرف.**
 *
 * نفس البيانات، والاتنين بيتشغلوا: `itemProfitReport` (تجميع في SQL، مسار الشاشة) و
 * `itemProfitReportInMemory` (التنفيذ القديم اللي بيسحب كل البنود — مرجع للمقارنة).
 * المقارنة على: كل صنف وكل رقم، الإجمالي، عدد البنود اللي من غير تكلفة، ومبيعاتها.
 */
class ItemProfitParityTest {

    private lateinit var conn: Connection
    private lateinit var store: BackupStore

    private fun open() {
        val dir = File("/tmp/itemprofit").apply { mkdirs() }
        val file = File(dir, "profit.db")
        file.delete(); File(file.path + "-wal").delete()
        conn = DriverManager.getConnection("jdbc:sqlite:${file.path}")
        conn.createStatement().use { it.execute("PRAGMA journal_mode=WAL") }
        store = BackupStore(JdbcSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()

        fun invoice(
            id: String, type: String, day: String, discount: Double, extras: Double, extrasRaw: String,
            ref: String?, lines: List<Triple<String, Double, Double>>, factors: List<Double>,
            costs: List<Double>, names: List<String>,
        ) {
            val total = lines.sumOf { it.second }
            conn.prepareStatement(
                "INSERT INTO invoices(id, number, type, party_id, party_name, total, paid, created_at, cairo_day, " +
                    "subtotal, discount, extra_charges, extra_charges_raw, payment_recorded, kept, ref_invoice_id, number_tail) " +
                    "VALUES(?,?,?,?,?,?,0,?,?,?,?,?,?,0,1,?,?)",
            ).use { ps ->
                ps.setString(1, id); ps.setString(2, id); ps.setString(3, type); ps.setString(4, "c-1")
                ps.setString(5, "عميل"); ps.setDouble(6, total); ps.setString(7, "$day" + "T10:00:00.000Z")
                ps.setString(8, day); ps.setDouble(9, total); ps.setDouble(10, discount); ps.setDouble(11, extras)
                ps.setString(12, extrasRaw); ps.setString(13, ref); ps.setInt(14, id.hashCode())
                ps.executeUpdate()
            }
            lines.forEachIndexed { i, l ->
                conn.prepareStatement(
                    "INSERT INTO invoice_items(id, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, unit_factor) " +
                        "VALUES(?,?,?,?,?,?,?,?,?,?)",
                ).use { ps ->
                    ps.setString(1, "$id-line-$i"); ps.setString(2, id); ps.setString(3, l.first)
                    ps.setString(4, names.getOrElse(i) { "صنف ${l.first}" }); ps.setString(5, "علبة")
                    ps.setDouble(6, l.second); ps.setDouble(7, l.third); ps.setDouble(8, l.second * l.third)
                    ps.setDouble(9, costs.getOrElse(i) { 0.0 }); ps.setDouble(10, factors.getOrElse(i) { 1.0 })
                    ps.executeUpdate()
                }
            }
        }

        // بيع آجل بخصم وإضافة وضريبة
        invoice(
            "i1", "credit_sale", "2026-12-01", discount = 15.0, extras = 40.0,
            extrasRaw = """[{"name":"ضريبة","amount":12.5},{"name":"شحن","amount":27.5}]""",
            ref = null,
            lines = listOf(Triple("p-1", 3.0, 50.0), Triple("p-2", 2.0, 30.0)),
            factors = listOf(1.0, 1.0), costs = listOf(20.0, 12.0), names = listOf("صنف واحد", "صنف اتنين"),
        )
        // بيع نقدي بلا خصم، وبند من غير تكلفة، ووحدة كبيرة
        invoice(
            "i2", "cash_sale", "2026-12-02", discount = 0.0, extras = 0.0, extrasRaw = "",
            ref = null,
            lines = listOf(Triple("p-1", 4.0, 25.0), Triple("p-3", 1.0, 80.0)),
            factors = listOf(2.0, 1.0), costs = listOf(20.0, 0.0), names = listOf("صنف واحد", "صنف تلاتة"),
        )
        // مرتجع على الفاتورة الأولى: بياخد نصيبه من خصم الأصل
        invoice(
            "i3", "sale_return", "2026-12-03", discount = 0.0, extras = 0.0, extrasRaw = "",
            ref = "i1",
            lines = listOf(Triple("p-1", 1.0, 50.0)),
            factors = listOf(1.0), costs = listOf(20.0), names = listOf("صنف واحد"),
        )
        // مرتجع على فاتورة برّه الفترة (مالوش أصل) — لازم يتعامل زي القديم بالحرف
        invoice(
            "i4", "sale_return", "2026-12-04", discount = 0.0, extras = 0.0, extrasRaw = "",
            ref = "i-old",
            lines = listOf(Triple("p-2", 1.0, 30.0)),
            factors = listOf(1.0), costs = listOf(12.0), names = listOf("صنف اتنين"),
        )
        // فاتورة برّه الفترة
        invoice(
            "i-old", "credit_sale", "2026-11-01", discount = 20.0, extras = 0.0, extrasRaw = "",
            ref = null,
            lines = listOf(Triple("p-2", 5.0, 30.0)),
            factors = listOf(1.0), costs = listOf(12.0), names = listOf("صنف اتنين"),
        )
    }

    private fun compare(from: String, to: String, limit: Int) {
        val fast = store.itemProfitReport(from, to, limit)
        val ref = store.itemProfitReportInMemory(from, to, limit)
        assertEquals("عدد الأصناف", ref.rows.size, fast.rows.size)
        assertEquals("إجمالي الربح", ref.profitTotal, fast.profitTotal, 0.005)
        assertEquals("بنود من غير تكلفة", ref.uncostedLines, fast.uncostedLines)
        assertEquals("مبيعات بلا تكلفة", ref.uncostedSales, fast.uncostedSales, 0.005)
        for (i in ref.rows.indices) {
            val a = ref.rows[i]
            val b = fast.rows[i]
            assertEquals("صنف $i", a.productId, b.productId)
            assertEquals("كمية ${a.productId}", a.qty, b.qty, 0.005)
            assertEquals("مبيعات ${a.productId}", a.sales, b.sales, 0.005)
            assertEquals("تكلفة ${a.productId}", a.cost, b.cost, 0.005)
            assertEquals("ربح ${a.productId}", a.profit, b.profit, 0.005)
        }
    }

    @Test
    fun sql_aggregation_matches_the_in_memory_math() {
        open()
        compare("2026-12-01", "2026-12-31", 200)
    }

    @Test
    fun a_short_limit_takes_the_same_top_rows() {
        open()
        compare("2026-12-01", "2026-12-31", 2)
    }

    @Test
    fun a_range_with_no_invoices_is_empty() {
        open()
        val empty = store.itemProfitReport("2026-01-01", "2026-01-31", 200)
        assertEquals(0, empty.rows.size)
        assertEquals(0.0, empty.profitTotal, 0.001)
    }
}
