package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **صافي الربح بالحساب اليدوي** — الرقم اللي مينا بيحسبه بالورقة والقلم، بنفس ترتيب سطور التقرير:
 *
 * | المستند | البنود | التكلفة | خصم | ضريبة | الإجمالي |
 * |---|---|---|---|---|---|
 * | بيع نقدي ١ | ١٠٠٠ | ٦٠٠ (١٠ × ٦٠) | ٥٠ | ٢٠ | ٩٧٠ |
 * | بيع آجل ٢ | ٤٠٠ | ٢٠٠ (٤ × ٥٠) | — | — | ٤٠٠ |
 * | بيع ٣ (من غير تكلفة) | ١٠٠ | — | — | — | ١٠٠ |
 * | مرتجع بيع | ٢٠٠ | ١٢٠ (٢ × ٦٠) | — | — | ٢٠٠ |
 * | مشتريات | ٣٠٠ | — | — | ٣٠ | ٣٠٠ |
 * | مصروف | — | — | — | — | ٣٠ |
 *
 * الحساب:
 * - إجمالي المبيعات = ١٠٠٠ + ٤٠٠ + ١٠٠ = **١٥٠٠**
 * - إجمالي التكلفة = ٦٠٠ + ٢٠٠ = **٨٠٠**
 * - الكمية المباعة = ١٠ + ٤ + ١ = **١٥**
 * - إجمالي الأرباح = (١٥٠٠ − ١٠٠ اللي من غير تكلفة) − ٨٠٠ = **٦٠٠**
 * - ربح المرتجع = ٢٠٠ − ١٢٠ = **٨٠**
 * - الخصم = **٥٠** · المصروفات = **٣٠**
 * - **صافي الربح = ٦٠٠ − ٨٠ − ٥٠ − ٣٠ = ٤٤٠**
 *
 * والضريبة: بيع ٢٠ − مرتجع ٠ − مشتريات ٣٠ = **−١٠**.
 * وأعمار الديون: على العملاء ٩٧٠ + ٤٠٠ + ١٠٠ = **١٤٧٠** (المرتجع مش دين)، وللموردين **٣٠٠**.
 */
class ProfitReportTest {

    private fun open(): Pair<BackupStore, Connection> {
        val path = "/tmp/profit-report-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        conn.createStatement().use { it.execute("PRAGMA journal_mode=WAL") }
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store to conn
    }

    private fun Connection.exec(sql: String) {
        createStatement().use { it.execute(sql) }
    }

    /** تصريح مدفوع للاختبار — نفس اللي البوابة بتصدره بعد التحقق. */
    private fun grant(feature: PaidFeature = PaidFeature.PROFIT): PaidEntitlement =
        PaidEntitlement.grant(feature, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 100))!!

    private fun seed(conn: Connection) {
        conn.exec("INSERT INTO parties(id, kind, name, opening_balance, balance) VALUES('c1','customer','عميل أ',0,1470)")
        conn.exec("INSERT INTO parties(id, kind, name, opening_balance, balance) VALUES('s1','supplier','مورد أ',0,-300)")
        conn.exec("INSERT INTO products(id, name, code, sale_price, cost_price) VALUES('p1','صنف أ','1001',100,60)")

        fun invoice(
            id: String, number: String, type: String, party: String, day: String, total: Double,
            paid: Double, discount: Double, extras: Double, extrasRaw: String,
        ) {
            conn.exec(
                "INSERT INTO invoices(id, number, number_tail, type, party_id, party_name, party_key, total, paid," +
                    " cairo_day, cairo_month, discount, extra_charges, extra_charges_raw, kept, payment_recorded)" +
                    " VALUES('$id','$number',${number.filter { it.isDigit() }},'$type','$party','طرف','$party',$total,$paid," +
                    "'$day','${day.take(7)}',$discount,$extras,'$extrasRaw',1,1)",
            )
        }

        fun line(id: String, invoice: String, qty: Double, price: Double, total: Double, cost: Double?) {
            conn.exec(
                "INSERT INTO invoice_items(id, invoice_id, product_id, product_name, qty, price, total, unit_cost, unit_factor)" +
                    " VALUES('$id','$invoice','p1','صنف أ',$qty,$price,$total,${cost ?: "NULL"},1)",
            )
        }

        // ١) بيع نقدي: بنود ١٠٠٠ وتكلفة ٦٠٠، خصم ٥٠، ضريبة ٢٠
        invoice("i1", "S-1", "cash_sale", "c1", "2026-12-05", 970.0, 0.0, 50.0, 20.0, """[{"name":"ضريبة 14%","amount":20}]""")
        line("l1", "i1", 10.0, 100.0, 1000.0, 60.0)
        // ٢) بيع آجل: ٤٠٠ وتكلفة ٢٠٠
        invoice("i2", "S-2", "credit_sale", "c1", "2026-12-06", 400.0, 0.0, 0.0, 0.0, "[]")
        line("l2", "i2", 4.0, 100.0, 400.0, 50.0)
        // ٣) بيع ببند من غير تكلفة مسجّلة
        invoice("i3", "S-3", "cash_sale", "c1", "2026-12-07", 100.0, 0.0, 0.0, 0.0, "[]")
        line("l3", "i3", 1.0, 100.0, 100.0, null)
        // ٤) مرتجع بيع: ٢٠٠ وتكلفته ١٢٠
        invoice("i4", "R-1", "sale_return", "c1", "2026-12-08", 200.0, 0.0, 0.0, 0.0, "[]")
        line("l4", "i4", 2.0, 100.0, 200.0, 60.0)
        // ٥) مشتريات بضريبة ٣٠
        invoice("i5", "P-1", "purchase", "s1", "2026-12-09", 300.0, 0.0, 0.0, 30.0, """[{"name":"ضريبة 14%","amount":30}]""")
        // ٦) مستند بره الفترة — مش بيتحسب
        invoice("i6", "S-4", "cash_sale", "c1", "2026-11-30", 999.0, 0.0, 0.0, 0.0, "[]")
        line("l6", "i6", 1.0, 999.0, 999.0, 500.0)
        // ٧) مستند مكرر (kept = 0) — مش بيتحسب
        invoice("i7", "S-5", "cash_sale", "c1", "2026-12-10", 777.0, 0.0, 0.0, 0.0, "[]")
        conn.exec("UPDATE invoices SET kept = 0 WHERE id = 'i7'")
        line("l7", "i7", 1.0, 777.0, 777.0, 100.0)
    }

    @Test
    fun the_net_profit_report_matches_the_hand_calculation_to_the_piastre() {
        val (store, conn) = open()
        seed(conn)
        store.saveExpense("إيجار المحل", "إيجار", 30.0, "2026-12-15")

        val sheet = Reports.profit(store, "2026-12-01", "2026-12-31", grant = grant())
        val v = sheet.summary.associate { it.label to it.value }
        fun money(x: Double) = Paper.money(x)

        assertEquals(money(1500.0), v["إجمالي المبيعات"])
        assertEquals(money(800.0), v["إجمالي التكلفة"])
        assertEquals("15", v["الكمية المباعة"])
        assertEquals("الأرباح = المبيعات ناقص التكلفة ناقص البنود اللي من غير تكلفة", money(600.0), v["إجمالي الأرباح"])
        assertEquals(money(120.0), v["تكلفة المرتجع"])
        assertEquals("2", v["كمية المرتجع"])
        assertEquals(money(80.0), v["ربح المرتجع"])
        assertEquals(money(50.0), v["الخصم"])
        assertEquals(money(30.0), v["المصروفات"])
        assertEquals("صافي الربح = ٦٠٠ − ٨٠ − ٥٠ − ٣٠", money(440.0), v["صافي الربح"])
        // البند اللي من غير تكلفة بيتقال صريح، مش بيتخم
        assertTrue(sheet.note.contains("1 بند من غير تكلفة"))
    }

    @Test
    fun the_tax_report_is_sales_minus_returns_minus_purchases() {
        val (store, conn) = open()
        seed(conn)
        val sheet = Reports.tax(store, "2026-12-01", "2026-12-31")
        val v = sheet.summary.associate { it.label to it.value }
        assertEquals(Paper.money(20.0), v["ضريبة البيع"])
        assertEquals(Paper.money(0.0), v["ضريبة المرتجع"])
        assertEquals(Paper.money(30.0), v["ضريبة المشتريات"])
        assertEquals("٢٠ − ٠ − ٣٠", Paper.money(-10.0), v["الصافي"])
        // مستند واحد بس عليه ضريبة في كل جانب: البيع والمشتريات
        assertEquals(2, sheet.blocks.first().rows.size)
    }

    private fun agingGrant(): PaidEntitlement =
        PaidEntitlement.grant(PaidFeature.AGING, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!

    @Test
    fun aging_refuses_a_grant_for_another_feature() {
        // **التصريح مش عام**: تصريح Excel ما بيفتحش أعمار الديون — الحكم في الـcore مش في الشاشة.
        val (store, conn) = open()
        seed(conn)
        val excel = PaidEntitlement.grant(PaidFeature.EXCEL, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!
        var refused = false
        try {
            Reports.aging(store, "2026-12-01", "2026-12-31", "2026-12-31", grant = excel)
        } catch (e: IllegalArgumentException) {
            refused = true
        }
        assertTrue("تصريح غلط لازم يترفض في الـcore", refused)
    }

    @Test
    fun aging_counts_what_is_still_due_and_leaves_returns_out() {
        val (store, conn) = open()
        seed(conn)
        val sheet = Reports.aging(store, "2026-12-01", "2026-12-31", "2026-12-31", grant = agingGrant())
        val v = sheet.summary.associate { it.label to it.value }
        assertEquals("٩٧٠ + ٤٠٠ + ١٠٠", Paper.money(1470.0), v["إجمالي اللي على العملاء"])
        assertEquals(Paper.money(300.0), v["للموردين — إجمالي"])
        // كل المستندات عمرها ٣١ يوم أو أقل من ٣١-١٢ ⇒ الشريحة الأولى
        assertEquals(Paper.money(1470.0), v["على العملاء — ٠–٣٠"])
        assertEquals(Paper.money(0.0), v["على العملاء — أكتر من ٩٠"])
    }

    @Test
    fun the_reports_that_need_data_we_do_not_have_say_so_instead_of_inventing_a_number() {
        val (store, conn) = open()
        seed(conn)
        // **بعد #547 عمود المندوب موجود**، فتقرير المناديب بقى بيشتغل فعلًا. اللي بيتحرس عليه
        // هنا إنه ما يخترعش رقم: كل فاتورة من غير مندوب لازم تظهر في صف «من غير مندوب»
        // بمجموعها بالظبط، ومجموع صفوف التقرير = إجمالي الفواتير.
        val rep = Reports.sheet(store, Reports.Kind.BY_REP, "2026-12-01", "2026-12-31", "2026-12-31")
        fun sum(query: String): Double = conn.createStatement().use { st ->
            st.executeQuery(query).use { rs -> if (rs.next()) rs.getDouble(1) else 0.0 }
        }
        val salesAll = sum(
            "SELECT COALESCE(SUM(total),0) FROM invoices WHERE rep_id IS NULL AND COALESCE(kept,1)=1 " +
                "AND type IN ('cash_sale','credit_sale') AND cairo_day BETWEEN '2026-12-01' AND '2026-12-31'",
        )
        val retAll = sum(
            "SELECT COALESCE(SUM(total),0) FROM invoices WHERE rep_id IS NULL AND COALESCE(kept,1)=1 " +
                "AND type = 'sale_return' AND cairo_day BETWEEN '2026-12-01' AND '2026-12-31'",
        )
        val rows = rep.blocks.first().rows
        assertEquals("كل الفواتير في صف واحد لأن مفيش مندوب متسجّل", 1, rows.size)
        val noRep = rows.first()
        assertEquals("من غير مندوب", noRep[0])
        assertEquals("مبيعات «من غير مندوب» = مجموع الفواتير اللي مفيهاش مندوب", Paper.money(salesAll), noRep[2])
        assertEquals("مرتجع «من غير مندوب»", Paper.money(retAll), noRep[3])
        val v = rep.summary.associate { it.label to it.value }
        assertEquals("إجمالي مبيعات التقرير = إجمالي الفواتير", Paper.money(salesAll), v["إجمالي المبيعات"])
        assertEquals("المرتجعات", Paper.money(retAll), v["المرتجعات"])

        // **تقرير الموظف لسه مفيهوش بيانات** — لازم يقول كده، مش يطلّع رقم مخترع.
        val emp = Reports.sheet(store, Reports.Kind.BY_EMPLOYEE, "2026-12-01", "2026-12-31", "2026-12-31")
        assertTrue(emp.note.contains("الموظف"))
        assertTrue("مفيش صفوف مخترعة", emp.blocks.all { it.rows.isEmpty() })

        // **مفيش فواتير خالص**: التقرير بيقول كده بدل ما يطلّع صفر كأنه حقيقة.
        val (empty, _) = open()
        val none = Reports.sheet(empty, Reports.Kind.BY_REP, "2026-12-01", "2026-12-31", "2026-12-31")
        assertTrue("لازم يقول مفيش بيانات", none.note.contains("مفيش"))
        assertTrue("مفيش صفوف", none.blocks.all { it.rows.isEmpty() })
    }

    /** الورق بيحمل الفترة وتاريخ ووقت الطباعة، والرقم اللي على الشاشة هو نفسه على الورق. */
    @Test
    fun the_printed_sheet_carries_the_period_and_the_print_time() {
        val (store, conn) = open()
        seed(conn)
        store.saveExpense("إيجار المحل", "إيجار", 30.0, "2026-12-15")
        val sheet = Reports.profit(store, "2026-12-01", "2026-12-31", grant = grant())
        val a4 = Reports.html(sheet, "بقالة النور", thermal = false)
        val thermal = Reports.html(sheet, "بقالة النور", thermal = true)
        for (paper in listOf(a4, thermal)) {
            assertTrue(paper.contains("تقرير المبيعات والأرباح"))
            assertTrue("الفترة على الورق", paper.contains("01-12-2026"))
            assertTrue("وقت الطباعة على الورق", paper.contains("تاريخ الطباعة"))
            assertTrue("صافي الربح", paper.contains(Paper.money(440.0)))
        }
        assertTrue("A4", a4.contains("size:A4"))
        assertTrue("حراري ٨٠ مم", thermal.contains("size:80mm auto"))
    }

    /** المصروف بيتشال بالكامل: مش بيرجع في التقرير، والملف (النسخة الاحتياطية) بيتشال منه كمان. */
    @Test
    fun a_deleted_expense_leaves_the_report_and_the_file() {
        val (store, conn) = open()
        seed(conn)
        val id = store.saveExpense("نت", "نت", 30.0, "2026-12-15")
        assertEquals(Paper.money(30.0), Paper.money(store.expenseTotal("2026-12-01", "2026-12-31")))
        assertTrue(store.deleteExpense(id))
        assertEquals(0.0, store.expenseTotal("2026-12-01", "2026-12-31"), 0.001)
        assertEquals(0, store.expenses("2026-12-01", "2026-12-31").size)
    }

    /** المصروف بيتكتب في ملف النسخة (القطع) زي أي مستند — عشان يطلع مع النسخة ويرجع بيها. */
    @Test
    fun an_expense_is_written_into_the_backup_file_too() {
        val (store, conn) = open()
        seed(conn)
        store.saveExpense("بترول العربية", "بترول", 250.0, "2026-12-20")
        val out = java.io.ByteArrayOutputStream()
        store.exportBackup(out)
        // الملف مضغوط gzip زي ملف النسخة اللي بيطلع من البرنامج
        val text = java.util.zip.GZIPInputStream(out.toByteArray().inputStream(), 1 shl 15)
            .reader(Charsets.UTF_8).readText()
        assertTrue("الجدول في الملف", text.contains("expenses"))
        assertTrue("المبلغ في الملف", text.contains("250"))
        // ومجموع المصروفات بيتقرا من الجدول المقروء
        assertEquals(250.0, store.expenseTotal("2026-12-20", "2026-12-20"), 0.001)
    }
}
