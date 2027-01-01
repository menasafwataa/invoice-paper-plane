package com.almandoub.nativeapp

import java.io.File
import java.sql.DriverManager
import java.lang.management.ManagementFactory

/**
 * **مولّد المقاسات الكبيرة** (قرار مينا: أي مقاس على مليون) + قياس كل شاشة/أمر.
 * الاستخدام:
 *   gen <dim> <count> <path>      dim = customers | suppliers | products | invoices | years
 *   measure <dim> <path>
 */
private fun conn(path: String) = DriverManager.getConnection("jdbc:sqlite:$path")

private fun schema(path: String) {
    File(path).delete()
    val c = conn(path)
    val s = BackupStore(JdbcSql(c)) { File(path).length() }
    s.migrate()
    s.ensureAdditions()
    c.close()
}

fun gen(dim: String, n: Int, path: String) {
    val t0 = System.nanoTime()
    schema(path)
    val c = conn(path)
    c.autoCommit = false
    val ins = when (dim) {
        "customers", "suppliers" -> c.prepareStatement("INSERT INTO parties(id,kind,name,phone,opening_balance,balance) VALUES(?,?,?,?,?,?)")
        "products" -> c.prepareStatement("INSERT INTO products(id,name,code,qty,qty_on_hand,sale_price,cost_price,unit,min_qty) VALUES(?,?,?,?,?,?,?,?,?)")
        "invoices", "years" -> c.prepareStatement(
            "INSERT INTO invoices(id,number,number_tail,type,party_id,party_name,total,paid,created_at,cairo_day,cairo_month," +
                "subtotal,discount,extra_charges,payment_recorded,refund_cash,kept,party_key,party_effect,effect_side,stock_applied," +
                "remaining,paid_shown,created_ms,lines_count,lines_sum) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        else -> error("dim غير معروف: $dim")
    }
    val base = 1_700_000_000_000L
    for (i in 0 until n) {
        when (dim) {
            "customers", "suppliers" -> {
                ins.setString(1, "p-$dim-$i"); ins.setString(2, if (dim == "customers") "customer" else "supplier")
                ins.setString(3, (if (dim == "customers") "عميل " else "مورد ") + i)
                ins.setString(4, "0100000" + i); ins.setDouble(5, (i % 7 * 100).toDouble()); ins.setDouble(6, (i % 11 * 50).toDouble())
            }
            "products" -> {
                ins.setString(1, "p-$i"); ins.setString(2, "صنف $i"); ins.setString(3, "P$i")
                ins.setDouble(4, (i % 50).toDouble()); ins.setDouble(5, (i % 50).toDouble())
                ins.setDouble(6, (10 + i % 90).toDouble()); ins.setDouble(7, (5 + i % 50).toDouble())
                ins.setString(8, "علبة"); ins.setDouble(9, 0.0)
            }
            "invoices", "years" -> {
                val at = java.time.Instant.ofEpochMilli(base + i * 60_000L).toString()
                val day = if (dim == "years") java.time.LocalDate.of(1000, 1, 1).plusDays(i.toLong()).toString()
                else java.time.LocalDate.of(2024, 1, 1).plusDays((i % 900).toLong()).toString()
                val type = if (i % 9 == 0) "purchase" else "credit_sale"
                ins.setString(1, "inv-$i"); ins.setString(2, (1000 + i).toString()); ins.setInt(3, 1000 + i)
                ins.setString(4, type); ins.setString(5, "p-0"); ins.setString(6, "عميل 0")
                ins.setDouble(7, (700 + i % 300).toDouble()); ins.setDouble(8, 0.0)
                ins.setString(9, at); ins.setString(10, day); ins.setString(11, day.substring(0, 7))
                ins.setDouble(12, (700 + i % 300).toDouble()); ins.setDouble(13, 0.0); ins.setDouble(14, 0.0)
                ins.setInt(15, 1); ins.setDouble(16, 0.0); ins.setInt(17, 1)
                ins.setString(18, "p-0"); ins.setDouble(19, (700 + i % 300).toDouble()); ins.setString(20, "customer")
                ins.setInt(21, 1); ins.setDouble(22, (700 + i % 300).toDouble()); ins.setDouble(23, 0.0)
                ins.setLong(24, base + i * 60_000L); ins.setInt(25, 0); ins.setDouble(26, 0.0)
            }
        }
        ins.addBatch()
        if (i % 50_000 == 49_999) ins.executeBatch()
    }
    ins.executeBatch()
    c.commit()
    c.createStatement().use { it.execute("ANALYZE") }
    c.close()
    println("GEN $dim n=$n path=$path bytes=" + File(path).length() + " ms=" + (System.nanoTime() - t0) / 1_000_000)
}

fun measure(dim: String, path: String) {
    val c = conn(path)
    val store = BackupStore(JdbcSql(c)) { File(path).length() }
    val bean = ManagementFactory.getMemoryMXBean()
    fun ram(): Long { System.gc(); Thread.sleep(120); return bean.heapMemoryUsage.used / 1024 / 1024 }
    fun row(op: String, block: () -> Unit) {
        val t = System.nanoTime()
        block()
        val ms = (System.nanoTime() - t) / 1_000_000
        println("ROW\t$dim\t$op\t$ms\t" + ram() + "\t" + (if (ms <= 1000) "PASS" else "FAIL"))
        System.out.flush()
    }
    when (dim) {
        "customers", "suppliers" -> {
            val kind = if (dim == "customers") "customer" else "supplier"
            row("قايمة الأطراف أول صفحة") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind)) }
            row("ترتيب الرصيد الأكبر") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, sort = "balance_desc")) }
            row("ترتيب الاسم") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, sort = "name_asc")) }
            row("بحث طرف") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, query = "عميل 9999")) }
            row("عدد الأطراف") { store.countParties(kind) }
            row("إجمالي المستحق") { store.receivables() }
            val one = store.pagePartiesFiltered(0, 1, BackupStore.PartyFilter(kind = kind)).firstOrNull()
            if (one != null) row("كشف حساب طرف") { store.partyStatement(one.id) }
        }
        "products" -> {
            row("قايمة الأصناف أول صفحة") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter()) }
            row("بحث صنف") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(query = "صنف 9999")) }
            row("فلتر خلص") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(status = "out")) }
            row("قايمة الأصناف (itemsPage)") { store.itemsPage(0, 30, null) }
            val one = store.pageItemsFiltered(0, 1, BackupStore.ItemFilter()).firstOrNull()
            if (one != null) row("كارت صنف") { store.itemDetail(one.id) }
            row("تقرير الأصناف الأسبوعي") { Reports.sheet(store, Reports.Kind.PRODUCTS_WEEK, "1900-01-01", "9999-12-31", "2027-01-01") }
        }
        "invoices", "years" -> {
            row("قايمة الفواتير") { store.pageInvoices(0, 30, null) }
            row("بحث برقم") { store.pageInvoices(0, 30, "1000") }
            row("عدد الفواتير") { store.countInvoices() }
            row("تقرير الأصناف") { Reports.sheet(store, Reports.Kind.PRODUCTS_DAY, "1900-01-01", "9999-12-31", "2027-01-01") }
            row("تقرير الضريبة") { Reports.sheet(store, Reports.Kind.TAX, "1900-01-01", "9999-12-31", "2027-01-01") }
            row("تقرير أعمار الديون") { Reports.sheet(store, Reports.Kind.AGING, "1900-01-01", "9999-12-31", "2027-01-01") }
        }
    }
    c.close()
}

fun main(args: Array<String>) {
    when (args[0]) {
        "gen" -> gen(args[1], args[2].toInt(), args[3])
        "measure" -> measure(args[1], args[2])
        else -> error("mode")
    }
}
