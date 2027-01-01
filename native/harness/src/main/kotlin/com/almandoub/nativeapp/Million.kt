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

fun gen(dim: String, n: Int, path: String, linesPer: Int = 5) {
    val t0 = System.nanoTime()
    schema(path)
    val c = conn(path)
    c.autoCommit = false
    val ins = when (dim) {
        "customers", "suppliers" -> c.prepareStatement("INSERT INTO parties(id,kind,name,phone,opening_balance,balance) VALUES(?,?,?,?,?,?)")
        "products" -> c.prepareStatement("INSERT INTO products(id,name,code,qty,qty_on_hand,sale_price,cost_price,unit,min_qty) VALUES(?,?,?,?,?,?,?,?,?)")
        "vouchers" -> c.prepareStatement(
            "INSERT INTO payments(id,party_type,party_id,amount,method,created_at,cairo_day,direction,party_key,voucher_delta,number,created_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        "returns" -> c.prepareStatement(
            "INSERT INTO invoices(id,number,number_tail,type,party_id,party_name,total,paid,created_at,cairo_day,cairo_month," +
                "subtotal,discount,extra_charges,payment_recorded,refund_cash,kept,party_key,party_effect,effect_side,stock_applied," +
                "remaining,paid_shown,created_ms,lines_count,lines_sum) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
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
            "vouchers" -> {
                val at = java.time.Instant.ofEpochMilli(base + i * 60_000L).toString()
                val day = java.time.LocalDate.of(2024, 1, 1).plusDays((i % 900).toLong()).toString()
                ins.setString(1, "v-$i"); ins.setString(2, "customer"); ins.setString(3, "p-0-${i % 100}")
                ins.setDouble(4, (50 + i % 500).toDouble()); ins.setString(5, "cash"); ins.setString(6, at)
                ins.setString(7, day); ins.setString(8, "in"); ins.setString(9, "p-0-${i % 100}")
                ins.setDouble(10, -(50 + i % 500).toDouble()); ins.setString(11, "RC-" + i)
                ins.setLong(12, base + i * 60_000L)
            }
            "returns" -> {
                val at = java.time.Instant.ofEpochMilli(base + i * 60_000L).toString()
                val day = java.time.LocalDate.of(2024, 1, 1).plusDays((i % 900).toLong()).toString()
                ins.setString(1, "ret-$i"); ins.setString(2, (500000 + i).toString()); ins.setInt(3, 500000 + i)
                ins.setString(4, "sale_return"); ins.setString(5, "p-0-${i % 100}"); ins.setString(6, "عميل ${i % 100}")
                ins.setDouble(7, (300 + i % 200).toDouble()); ins.setDouble(8, 0.0)
                ins.setString(9, at); ins.setString(10, day); ins.setString(11, day.substring(0, 7))
                ins.setDouble(12, (300 + i % 200).toDouble()); ins.setDouble(13, 0.0); ins.setDouble(14, 0.0)
                ins.setInt(15, 1); ins.setDouble(16, 0.0); ins.setInt(17, 1)
                ins.setString(18, "p-0-${i % 100}"); ins.setDouble(19, -(300 + i % 200).toDouble()); ins.setString(20, "customer")
                ins.setInt(21, 1); ins.setDouble(22, 0.0); ins.setDouble(23, 0.0)
                ins.setLong(24, base + i * 60_000L); ins.setInt(25, 3); ins.setDouble(26, (300 + i % 200).toDouble())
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
    // **بنود الفواتير** (٤–٥ لكل فاتورة): من غيرها تقارير البنود والربح مش مقياس حقيقي.
    if ((dim == "invoices" || dim == "returns") && linesPer > 0) {
        val lineOwner = if (dim == "returns") "ret-" else "inv-"
        val li = c.prepareStatement(
            "INSERT INTO invoice_items(id,invoice_id,product_id,product_name,unit,qty,price,total,unit_cost,unit_factor) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        var k = 0
        for (i in 0 until n) {
            for (m in 0 until linesPer) {
                li.setString(1, "line-$i-$m"); li.setString(2, lineOwner + i)
                li.setString(3, "p-${(i + m) % 100}"); li.setString(4, "صنف ${(i + m) % 100}")
                li.setString(5, "علبة"); li.setDouble(6, (1 + m % 4).toDouble())
                li.setDouble(7, (100 + m).toDouble()); li.setDouble(8, (1 + m % 4) * (100 + m).toDouble())
                li.setDouble(9, (50 + m).toDouble()); li.setDouble(10, 1.0)
                li.addBatch(); k++
                if (k % 100_000 == 0) li.executeBatch()
            }
        }
        li.executeBatch()
        c.commit()
    }
    // **أطراف وأصناف قليلة** في مقاس الفواتير عشان الحفظ والكشف يشتغلوا
    if (dim == "invoices" || dim == "years" || dim == "returns" || dim == "vouchers") {
        val pp = c.prepareStatement("INSERT INTO parties(id,kind,name,phone,opening_balance,balance) VALUES(?,?,?,?,?,?)")
        for (i in 0 until 100) {
            pp.setString(1, "p-0-$i"); pp.setString(2, "customer"); pp.setString(3, "عميل $i")
            pp.setString(4, "0100000$i"); pp.setDouble(5, 0.0); pp.setDouble(6, 0.0); pp.addBatch()
        }
        pp.executeBatch()
        val pr = c.prepareStatement("INSERT INTO products(id,name,code,qty,qty_on_hand,sale_price,cost_price,unit,min_qty) VALUES(?,?,?,?,?,?,?,?,?)")
        for (i in 0 until 100) {
            pr.setString(1, "p-$i"); pr.setString(2, "صنف $i"); pr.setString(3, "P$i")
            pr.setDouble(4, 50.0); pr.setDouble(5, 50.0); pr.setDouble(6, 100.0); pr.setDouble(7, 50.0)
            pr.setString(8, "علبة"); pr.setDouble(9, 0.0); pr.addBatch()
        }
        pr.executeBatch()
        c.commit()
    }
    c.createStatement().use { it.execute("ANALYZE") }
    c.close()
    println("GEN $dim n=$n path=$path bytes=" + File(path).length() + " ms=" + (System.nanoTime() - t0) / 1_000_000)
}

/** **البوابة**: أي عملية تعدّي ١٠٠٠ مللي أو الرام تعدّي ٥٠ ميجا ⇒ فشل البناء. */
var anyFailed = false

fun gate(dir: String) {
    var ran = 0
    for (dim in listOf("customers", "suppliers", "products", "invoices", "years")) {
        val f = File(dir, "$dim.db")
        if (!f.exists()) continue
        ran++
        println("== $dim ==")
        measure(dim, f.path)
    }
    if (ran == 0) {
        println("GATE: مفيش قواعد في $dir — شغّل المولّد الأول (Million gen <dim> 1000000 <dir>/<dim>.db)")
        kotlin.system.exitProcess(2)
    }
    println("GATE: قِيس $ran مقاس")
    kotlin.system.exitProcess(if (anyFailed) 1 else 0)
}

fun measure(dim: String, path: String) {
    val c = conn(path)
    val store = BackupStore(JdbcSql(c)) { File(path).length() }
    println("SIZE\t$dim\t" + File(path).length() / 1024 / 1024 + "MB")
    val bean = ManagementFactory.getMemoryMXBean()
    var failed = false
    fun ram(): Long { System.gc(); Thread.sleep(120); return bean.heapMemoryUsage.used / 1024 / 1024 }
    fun row(op: String, block: () -> Unit) {
        // **٣ قياسات** — مينا بيطلب المدى مش المتوسط
        val runs = ArrayList<Long>()
        var ramMb = 0L
        repeat(3) {
            val t = System.nanoTime()
            block()
            runs.add((System.nanoTime() - t) / 1_000_000)
            ramMb = ram()
        }
        val min = runs.min(); val max = runs.max()
        val ok = max <= 1000 && ramMb <= 50
        println("ROW\t$dim\t$op\t" + runs.joinToString(",") + "\t$min\t$max\t" + ramMb + "\t" + (if (ok) "PASS" else "FAIL"))
        if (!ok) anyFailed = true
        System.out.flush()
    }
    row("فتح البرنامج (فتح القاعدة)") { store.countInvoices() }
    val anyParty = store.pagePartiesFiltered(0, 1, BackupStore.PartyFilter(kind = "customer")).firstOrNull()
    val anyItems = store.pageItemsFiltered(0, 5, BackupStore.ItemFilter())
    if (anyParty != null && anyItems.size >= 3) {
        row("حفظ فاتورة") {
            store.saveInvoice(
                BackupStore.InvoiceDraft(
                    type = "credit_sale", partyId = anyParty.id, partyName = anyParty.name,
                    createdAt = java.time.Instant.now().toString(),
                    lines = anyItems.take(5).map { BackupStore.DraftLine(it.id, it.name, it.unit, 2.0, 50.0, unitCost = 25.0) },
                    paid = 0.0, paymentRecorded = false,
                ),
            )
        }
        row("حفظ سند") {
            store.saveVoucher(
                BackupStore.VoucherDraft(
                    partyType = "customer", partyId = anyParty.id, amount = 10.0, method = "cash",
                    direction = "in", createdAt = java.time.Instant.now().toString(),
                ),
            )
        }
        row("كشف حساب بفترة") { store.partyStatement(anyParty.id, "2024-01-01", "2027-12-31") }
    }
    when (dim) {
        "vouchers" -> {
            row("قايمة السندات — أول صفحة") { store.vouchersPage(0, 30, null) }
            row("بحث سند") { store.vouchersPage(0, 30, "RC-999") }
            row("عدد السندات") { store.countVouchers() }
            row("حفظ سند") {
                store.saveVoucher(
                    BackupStore.VoucherDraft(
                        partyType = "customer", partyId = "p-0-1", amount = 25.0, method = "cash",
                        direction = "in", createdAt = java.time.Instant.now().toString(),
                    ),
                )
            }
        }
        "returns" -> {
            row("قايمة المرتجعات — أول صفحة") {
                store.pageInvoicesFiltered(0, 30, BackupStore.InvoiceFilter(types = listOf("sale_return")))
            }
            row("بحث مرتجع برقم") {
                store.pageInvoicesFiltered(0, 30, BackupStore.InvoiceFilter(types = listOf("sale_return"), query = "500999"))
            }
            row("فتح مرتجع") {
                val r = store.pageInvoicesFiltered(0, 1, BackupStore.InvoiceFilter(types = listOf("sale_return"))).firstOrNull()
                if (r != null) store.invoiceDetail(r.id)
            }
            row("حفظ مرتجع") {
                val srcRow = store.pageInvoicesFiltered(0, 1, BackupStore.InvoiceFilter(types = listOf("sale_return"))).firstOrNull()
                val ref = srcRow?.let { store.returnSource(it.id) }
                if (ref != null) {
                    store.saveInvoice(
                        BackupStore.InvoiceDraft(
                            type = "sale_return", partyId = ref.partyId, partyName = ref.partyName,
                            createdAt = java.time.Instant.now().toString(), lines = ref.lines,
                            paid = 0.0, paymentRecorded = false, refundCash = 0.0, refInvoiceId = ref.id,
                        ),
                    )
                }
            }
        }
        "customers", "suppliers" -> {
            val kind = if (dim == "customers") "customer" else "supplier"
            row("قايمة الأطراف أول صفحة") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind)) }
            row("ترتيب الرصيد الأكبر") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, sort = "balance_desc")) }
            row("ترتيب الاسم") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, sort = "name_asc")) }
            row("بحث طرف") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, query = "عميل 9999")) }
            row("بحث نصي (LIKE %q%)") { store.pagePartiesFiltered(0, 30, BackupStore.PartyFilter(kind = kind, query = "ميل 99")) }
            row("عدد الأطراف") { store.countParties(kind) }
            row("إجمالي المستحق") { store.receivables() }
            val one = store.pagePartiesFiltered(0, 1, BackupStore.PartyFilter(kind = kind)).firstOrNull()
            if (one != null) row("كشف حساب طرف") { store.partyStatement(one.id) }
        }
        "products" -> {
            row("قايمة الأصناف أول صفحة") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter()) }
            row("بحث صنف بالاسم") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(query = "صنف 999999")) }
            row("بحث صنف بالكود") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(query = "P999999")) }
            row("بحث نصي (LIKE %q%)") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(query = "نف 999")) }
            row("فلتر خلص") { store.pageItemsFiltered(0, 30, BackupStore.ItemFilter(status = "out")) }
            row("قايمة الأصناف (itemsPage)") { store.itemsPage(0, 30, null) }
            val one = store.pageItemsFiltered(0, 1, BackupStore.ItemFilter()).firstOrNull()
            if (one != null) row("كارت صنف") { store.itemDetail(one.id) }
            row("تقرير الأصناف الأسبوعي") { Reports.sheet(store, Reports.Kind.PRODUCTS_WEEK, "1900-01-01", "9999-12-31", "2027-01-01") }
        }
        "invoices", "years" -> {
            row("قايمة الفواتير — أول صفحة") { store.pageInvoices(0, 30, null) }
            val totalInv = store.countInvoices()
            row("قايمة الفواتير — آخر صفحة") { store.pageInvoices(maxOf(0, totalInv - 30), 30, null) }
            val oneId = store.pageInvoices(0, 1, null).firstOrNull()?.id
            if (oneId != null) row("فتح فاتورة واحدة") { store.invoiceDetail(oneId) }
            row("بحث برقم") { store.pageInvoices(0, 30, "1000") }
            row("بحث نصي (LIKE %q%)") { store.pageInvoices(0, 30, "500") }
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
        "gen" -> {
            val n = args[2].toInt()
            val dir = args[3]
            if (args[1] == "all") {
                File(dir).mkdirs()
                for (dim in listOf("customers", "suppliers", "products", "years", "invoices")) {
                    gen(dim, n, File(dir, "$dim.db").path, args.getOrNull(4)?.toInt() ?: 5)
                }
            } else {
                gen(args[1], n, args[3], args.getOrNull(4)?.toInt() ?: 5)
            }
        }
        "measure" -> measure(args[1], args[2])
        "gate" -> gate(args[1])
        else -> error("mode")
    }
}
