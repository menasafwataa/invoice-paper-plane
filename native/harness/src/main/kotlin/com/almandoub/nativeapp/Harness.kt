package com.almandoub.nativeapp

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.sql.DriverManager
import java.util.zip.GZIPOutputStream

/**
 * قياس طبقة البيانات اللي في الـAPK — نفس `BackupStore` بالحرف، على الـJVM بقاعدة SQLite على القرص.
 * بيقيس على ملف مينا الحقيقي، وبعدين على ١٠٠٬٠٠٠ فاتورة مولّدة بنفس الشكل.
 */
private fun mb(bytes: Long): Double = Math.round(bytes / 1024.0 / 1024.0 * 10) / 10.0

private fun openStore(path: String): BackupStore {
    File(path).delete()
    val conn = DriverManager.getConnection("jdbc:sqlite:$path")
    conn.createStatement().use { st ->
        st.execute("PRAGMA journal_mode=WAL")
        st.execute("PRAGMA synchronous=NORMAL")
    }
    val sql = JdbcSql(conn)
    val store = BackupStore(sql) { File(path).length() }
    store.createSchema()
    return store
}

private fun measure(label: String, store: BackupStore, importMs: Long, out: StringBuilder) {
    val rt = Runtime.getRuntime()
    fun heap(): Double = mb(rt.totalMemory() - rt.freeMemory())

    var t = System.nanoTime()
    val page1 = store.pageInvoices(0, 50)
    val firstPageMs = (System.nanoTime() - t) / 1_000_000

    t = System.nanoTime()
    for (p in 1..20) store.pageInvoices(p * 50, 50)
    val pagesMs = (System.nanoTime() - t) / 1_000_000

    val someInvoice = page1.firstOrNull()
    val numberQuery = someInvoice?.number?.take(4) ?: "1"
    t = System.nanoTime()
    val byNumber = store.pageInvoices(0, 50, numberQuery)
    val searchNumberMs = (System.nanoTime() - t) / 1_000_000

    t = System.nanoTime()
    val byParty = store.pageInvoices(0, 50, someInvoice?.partyName ?: "ا")
    val searchPartyMs = (System.nanoTime() - t) / 1_000_000

    t = System.nanoTime()
    val json = someInvoice?.let { store.invoiceJson(it.id) }
    val openMs = (System.nanoTime() - t) / 1_000_000

    t = System.nanoTime()
    val lines = someInvoice?.let { store.invoiceLines(it.id) } ?: emptyList()
    val linesMs = (System.nanoTime() - t) / 1_000_000

    // تكلفة فتح القاعدة: فحص الشكل (اللي بقى بيحصل كل فتحة) مقابل إعادة بناء الجداول (اللي كان بيحصل قبل كده)
    var schemaCheck = System.nanoTime()
    store.schemaReady()
    schemaCheck = (System.nanoTime() - schemaCheck) / 1_000_000
    var ddl = System.nanoTime()
    store.createSchema()
    ddl = (System.nanoTime() - ddl) / 1_000_000

    t = System.nanoTime()
    val d1 = page1.firstOrNull()?.let { store.invoiceDetail(it.id) }
    val detailMs = (System.nanoTime() - t) / 1_000_000
    t = System.nanoTime()
    var detailWarm = 0L
    for (p in page1.take(20)) { store.invoiceDetail(p.id) }
    detailWarm = (System.nanoTime() - t) / 1_000_000

    t = System.nanoTime()
    val items1 = store.itemsPage(0, 50, null)
    val itemsMs = (System.nanoTime() - t) / 1_000_000
    t = System.nanoTime()
    val firstItem = items1.firstOrNull()?.let { store.itemDetail(it.id) }
    val itemDetailMs = (System.nanoTime() - t) / 1_000_000
    t = System.nanoTime()
    val count = store.countInvoices()
    val countMs = (System.nanoTime() - t) / 1_000_000

    out.appendLine(
        "### $label\n" +
            "- فواتير: $count · استيراد: $importMs مللي\n" +
            "- أول صفحة ٥٠: $firstPageMs مللي · ٢٠ صفحة ورا بعض: $pagesMs مللي\n" +
            "- بحث برقم ($numberQuery): $searchNumberMs مللي → ${byNumber.size} صف\n" +
            "- بحث باسم عميل: $searchPartyMs مللي → ${byParty.size} صف\n" +
            "- فتح فاتورة (رأس): $openMs مللي · بنودها (${lines.size}): $linesMs مللي\n" +
            "- فحص شكل القاعدة عند الفتح: $schemaCheck مللي · إعادة بناء الجداول (اللي كانت بتحصل كل فتحة): $ddl مللي\n" +
            "- **شاشة الفاتورة كاملة** (رأس + بنود + رصيد الحساب): $detailMs مللي · ٢٠ فاتورة ورا بعض: $detailWarm مللي\n" +
            (d1?.let { "  نموذج: ${it.number} · ${it.partyName} · إجمالي ${it.total} · مدفوع ${it.paidShown} · باقي ${it.remaining} · رصيد ${it.partyBalance} · ${it.lines.size} بند\n" } ?: "") +
            "- **المخزون**: أول صفحة ٥٠ صنف: $itemsMs مللي · فتح صنف (رصيد + حركات): $itemDetailMs مللي · أصناف: ${store.countItems()}\n" +
            (firstItem?.let { "  نموذج: ${it.name} · معروض ${it.onHand} = مخزّن ${it.stored} + حركة ${it.delta} · ${it.movements.size} مستند\n" } ?: "") +
            "- عدّ الفواتير: $countMs مللي · حجم القاعدة: ${mb(store.dbBytes())} ميجا · رام JVM: ${heap()} ميجا\n" +
            "- رأس مقروء: ${json != null}"
    )
}

/** يولّد نسخة احتياطية بنفس شكل ملف مينا (نفس الجداول ونفس الحقول) بحجم ١٠٠٬٠٠٠ فاتورة. */
private fun generate(path: String, invoices: Int, itemsPerInvoice: Int) {
    val sb = StringBuilder(1 shl 20)
    fun flush(out: java.io.Writer, force: Boolean = false) {
        if (sb.length > (1 shl 20) || force) { out.write(sb.toString()); sb.setLength(0) }
    }
    GZIPOutputStream(FileOutputStream(path), 1 shl 16).bufferedWriter(Charsets.UTF_8).use { w ->
        w.write("{")
        // منتجات
        w.write("\"products\":[")
        for (i in 0 until 400) {
            if (i > 0) sb.append(',')
            sb.append("{\"name\":\"صنف $i\",\"code\":\"P$i\",\"sale_price\":${10 + i % 90},\"cost_price\":${5 + i % 50},\"min_qty\":0,\"id\":\"p-$i\",\"created_at\":\"2024-01-01T10:00:00.000Z\",\"qty\":${i % 20}}")
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        // عملاء
        w.write("\"customers\":[")
        for (i in 0 until 500) {
            if (i > 0) sb.append(',')
            sb.append("{\"id\":\"c-$i\",\"name\":\"عميل رقم $i\",\"phone\":\"0100000$i\",\"code\":\"C$i\",\"opening_balance\":${i % 7 * 100},\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        w.write("\"suppliers\":[")
        for (i in 0 until 10) {
            if (i > 0) sb.append(',')
            sb.append("{\"id\":\"s-$i\",\"name\":\"مورد $i\",\"opening_balance\":0,\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        // فواتير
        w.write("\"invoices\":[")
        val base = 1_700_000_000_000L
        for (i in 0 until invoices) {
            if (i > 0) sb.append(',')
            val at = java.time.Instant.ofEpochMilli(base + i * 60_000L).toString()
            val type = if (i % 9 == 0) "purchase" else "credit_sale"
            val party = if (type == "purchase") "s-${i % 10}" else "c-${i % 500}"
            val name = if (type == "purchase") "مورد ${i % 10}" else "عميل رقم ${i % 500}"
            sb.append("{\"invoice_type\":\"$type\",\"party_id\":\"$party\",\"party_name\":\"$name\",\"subtotal\":${700 + i % 300},\"discount\":0,\"total\":${700 + i % 300},\"paid_amount\":${i % 3 * 100},\"notes\":null,\"created_at\":\"$at\",\"number\":\"${1000 + i}\",\"id\":\"inv-$i\"}")
            flush(w)
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        // بنود
        w.write("\"invoice_items\":[")
        var lineId = 0
        for (i in 0 until invoices) {
            for (k in 0 until itemsPerInvoice) {
                if (lineId > 0) sb.append(',')
                sb.append("{\"product_id\":\"p-${(i + k) % 400}\",\"product_name\":\"صنف ${(i + k) % 400}\",\"unit\":\"علبة\",\"qty\":${1 + k % 4},\"price\":${10 + k},\"total\":${(1 + k % 4) * (10 + k)},\"unit_cost\":${5 + k},\"invoice_id\":\"inv-$i\",\"id\":\"line-$lineId\",\"created_at\":\"2024-01-01T10:00:00.000Z\"}")
                lineId++
                flush(w)
            }
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        // سندات
        w.write("\"payments\":[")
        val payCount = invoices / 3
        for (i in 0 until payCount) {
            if (i > 0) sb.append(',')
            val at = java.time.Instant.ofEpochMilli(base + i * 120_000L).toString()
            sb.append("{\"party_type\":\"customer\",\"party_id\":\"c-${i % 500}\",\"party_name\":\"عميل رقم ${i % 500}\",\"amount\":${100 + i % 400},\"method\":\"نقدي\",\"created_at\":\"$at\",\"number\":\"${5000 + i}\",\"id\":\"pay-$i\"}")
            flush(w)
        }
        w.write(sb.toString()); sb.setLength(0)
        w.write("],")
        w.write("\"branches\":[{\"id\":\"b-1\",\"name\":\"الفرع الرئيسي\",\"is_default\":true}],")
        w.write("\"_meta\":{\"version\":4,\"complete\":true,\"generated\":\"harness\"},")
        w.write("\"_pending\":{\"at\":null,\"invoices\":[],\"writes\":[]}")
        w.write("}")
    }
}

/**
 * **تفريغ كامل** لكل رقم في التطبيق لملفات CSV، عشان أي حد يعيد الحساب من الملف الخام ويقارن.
 * مش ملخص: كل فاتورة، كل طرف، كل صنف، كل سند.
 */
private fun dumpAll(store: BackupStore, outDir: File) {
    fun q(sql: String, args: List<Any?> = emptyList()) = store.dumpQuery(sql, args)

    File(outDir, "invoices.csv").bufferedWriter().use { w ->
        w.write("id,number,type,party_id,party_name,created_at,total,paid_stored,paid_shown,remaining,overpaid,previous_balance,balance_after,subtotal,lines_count,lines_sum,kept,effect_side,party_effect\n")
        for (r in q("SELECT id, number, type, party_id, party_name, created_at, total, paid, subtotal, lines_count, lines_sum, kept, effect_side, party_effect, payment_recorded, refund_cash FROM invoices ORDER BY created_at")) {
            val id = r[0] as String
            val d = store.invoiceDetail(id)!!
            w.write(csv(listOf(id, d.number, d.type, d.partyId ?: "", d.partyName, d.createdAt, d.total, d.paidStored, d.paidShown, d.remaining ?: "", d.overpaid, d.previousBalance, d.balanceAfter, d.subtotal, d.linesCount, d.linesSum, d.kept, d.effectSide ?: "", d.effect ?: 0.0)))
        }
    }

    File(outDir, "parties.csv").bufferedWriter().use { w ->
        w.write("id,kind,name,phone,opening_balance,balance,invoices,vouchers\n")
        for (r in q("SELECT id, kind, name, phone, opening_balance, balance FROM parties ORDER BY kind, name")) {
            val st = store.partyStatement(r[0] as String)!!
            w.write(csv(listOf(r[0], r[1] ?: "", r[2] ?: "", r[3] ?: "", r[4] ?: 0.0, r[5] ?: 0.0, st.invoiceCount, st.voucherCount)))
        }
    }

    File(outDir, "items.csv").bufferedWriter().use { w ->
        w.write("id,name,code,unit,stored,delta,on_hand,min_qty,status\n")
        for (r in q("SELECT id, name, code, alt_code, unit, qty, qty_delta, qty_on_hand, min_qty FROM products ORDER BY name")) {
            val item = store.itemDetail(r[0] as String)!!
            val row = BackupStore.ItemRow(item.id, item.name, r[2] as? String, r[3] as? String, item.unit, item.onHand, item.stored, item.minQty)
            w.write(csv(listOf(item.id, item.name, r[2] ?: "", item.unit ?: "", item.stored, item.delta, item.onHand, item.minQty, row.status)))
        }
    }

    File(outDir, "vouchers.csv").bufferedWriter().use { w ->
        w.write("id,party_type,party_id,amount,method,direction,created_at,voucher_delta\n")
        for (r in q("SELECT id, party_type, party_id, amount, method, direction, created_at, voucher_delta FROM payments ORDER BY created_at")) {
            w.write(csv(r))
        }
    }

    File(outDir, "meta.txt").writeText(
        "invoices=" + store.countInvoices() +
            " customers=" + store.countParties("customer") +
            " suppliers=" + store.countParties("supplier") +
            " items=" + store.countItems() + "\n"
    )
}

private fun readGz(path: String): String =
    java.util.zip.GZIPInputStream(FileInputStream(path), 1 shl 16).use { it.readBytes().toString(Charsets.UTF_8) }

private fun csv(values: List<Any?>): String =
    values.joinToString(",") { v ->
        val s = when (v) {
            null -> ""
            is Double -> if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else v.toString()
            else -> v.toString()
        }
        if (s.contains(',') || s.contains('"') || s.contains('\n')) "\"" + s.replace("\"", "\"\"") + "\"" else s
    } + "\n"

fun main(args: Array<String>) {
    val realFile = args.getOrNull(0) ?: "/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz"
    val outDir = File(args.getOrNull(1) ?: "/tmp/measure").apply { mkdirs() }
    val out = StringBuilder()
    val mode = args.getOrNull(2) ?: "all"

    if (mode == "roundtrip") {
        val store = openStore(File(outDir, "rt.db").path)
        FileInputStream(realFile).use { store.importBackup(it) }
        val exported = File(outDir, "rt-export.json.gz")
        FileOutputStream(exported).use { store.exportBackup(it) }
        // مقارنة **قيمة بقيمة** لكل جدول وكل صف — مش بايت ببايت (الترتيب ممكن يختلف، القيم لأ).
        val orig = org.json.JSONObject(readGz(realFile))
        val back = org.json.JSONObject(readGz(exported.path))
        val report = StringBuilder()
        var bad = 0
        for (k in orig.keys()) {
            if (k == "_meta" || k == "_pending") {
                val same = orig.opt(k).toString() == back.opt(k).toString()
                report.appendLine("$k: " + (if (same) "متطابق" else "مختلف"))
                if (!same) bad++
                continue
            }
            val a = orig.optJSONArray(k) ?: continue
            val b = back.optJSONArray(k)
            if (b == null) { bad++; report.appendLine("$k: ناقص في الملف المصدَّر"); continue }
            var diff = 0
            if (a.length() != b.length()) { bad++; report.appendLine("$k: عدد ${a.length()} مقابل ${b.length()}") }
            for (i in 0 until minOf(a.length(), b.length())) {
                if (a.opt(i).toString() != b.opt(i).toString()) diff++
            }
            if (diff > 0) bad++
            report.appendLine("$k: ${a.length()} صف · مختلف $diff")
        }
        File(outDir, "roundtrip-report.txt").writeText(report.toString())
        println(report.toString())
        return
    }

    // **فحص إقفال الخمسة سطور**: على كل فاتورة في ملف مينا.
    if (mode == "closecheck") {
        val store = openStore(File(outDir, "close.db").path)
        FileInputStream(realFile).use { store.importBackup(it) }
        var total = 0
        var open = 0
        var negativePaid = 0
        var currentDiffersFromParty = 0
        var offset = 0
        val seen = HashSet<String>()
        while (true) {
            val page = store.pageInvoices(offset, 500, null)
            if (page.isEmpty()) break
            for (row in page) {
                val d = store.invoiceDetail(row.id) ?: continue
                if (!d.kept) continue
                if (!seen.add(d.id)) continue
                total++
                val isReturn = d.type == "sale_return" || d.type == "purchase_return"
                val signed = if (isReturn) -Math.abs(d.total) else d.total
                val paid = Math.round((d.previousBalance + signed - d.balanceAfter) * 100.0) / 100.0
                val sum = Math.round((d.previousBalance + signed - paid) * 100.0) / 100.0
                if (Math.abs(sum - d.balanceAfter) > 0.005) open++
                if (!isReturn && paid < -0.004) negativePaid++
                if (d.partyBalance != null && Math.abs(d.balanceAfter - d.partyBalance!!) > 0.005) currentDiffersFromParty++
            }
            offset += page.size
            if (page.size < 500) break
        }
        println("CLOSE total=$total open=$open negativePaid=$negativePaid currentDiffersFromParty=$currentDiffersFromParty")
        return
    }

    // **الورق**: إيصال ٨٠ مم وكشف حساب من ملف مينا الحقيقي، كملفات HTML للمعاينة.
    if (mode == "paper") {
        val store = openStore(File(outDir, "paper.db").path)
        FileInputStream(realFile).use { store.importBackup(it) }
        val dir = outDir.apply { mkdirs() }
        for ((num, file) in listOf("L-CR-16715" to "thermal-1.html", "L-CR-16709" to "thermal-2.html", "CR-10730" to "thermal-3.html")) {
            val row = store.pageInvoices(0, 5, num).firstOrNull { it.number == num } ?: continue
            val d = store.invoiceDetail(row.id) ?: continue
            java.io.File(dir, file).writeText(Paper.thermalHtml(d, Paper.Ctx("محل مينا", "01000000000")), Charsets.UTF_8)
        }
        val party = store.partiesPage(0, 1, "customer", "اسلام سوبر ماركت الاسراء").first()
        val st = store.partyStatement(party.id)!!
        java.io.File(dir, "statement.html").writeText(Paper.statementHtml(st, Paper.Ctx("محل مينا", "01000000000")), Charsets.UTF_8)
        println("PAPER written to " + dir.absolutePath)
        return
    }

    // **قياس زمن الحفظ**: إضافة فاتورة وتعديلها على ملف مينا الحقيقي.
    if (mode == "save") {
        val store = openStore(File(outDir, "save.db").path)
        FileInputStream(realFile).use { store.importBackup(it) }
        val party = store.partiesPage(0, 1, "customer", "اسلام سوبر ماركت الاسراء").first()
        val product = store.itemsPage(0, 1, "الحمد ابيض ٥٠٠ جم").first()
        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = party.id, partyName = party.name,
            createdAt = java.time.Instant.now().toString(),
            lines = listOf(
                BackupStore.DraftLine(product.id, product.name, product.unit, qty = 3.0, price = 78.0, unitFactor = 1.0),
                BackupStore.DraftLine(null, "صنف بلا كارت", null, qty = 2.0, price = 50.0),
                BackupStore.DraftLine(null, "صنف تالت", null, qty = 1.0, price = 20.0),
            ),
            discount = 10.0, paid = 100.0,
        )
        var t = System.nanoTime()
        val id = store.saveInvoice(draft)
        val addMs = (System.nanoTime() - t) / 1_000_000
        t = System.nanoTime()
        store.updateInvoice(id, draft.copy(discount = 5.0))
        val editMs = (System.nanoTime() - t) / 1_000_000
        t = System.nanoTime()
        val vid = store.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party.id, amount = 150.0, method = "نقدي",
                createdAt = java.time.Instant.now().toString(),
            )
        )
        val voucherMs = (System.nanoTime() - t) / 1_000_000
        t = System.nanoTime()
        store.deleteVoucher(vid)
        val voucherDeleteMs = (System.nanoTime() - t) / 1_000_000
        t = System.nanoTime()
        FileOutputStream(File(outDir, "save-export.json.gz")).use { store.exportBackup(it) }
        val exportMs = (System.nanoTime() - t) / 1_000_000
        println("SAVE add=${addMs}ms edit=${editMs}ms voucher=${voucherMs}ms voucherDelete=${voucherDeleteMs}ms export=${exportMs}ms")
        return
    }

    if (mode == "dump") {
        val store = openStore(File(outDir, "dump.db").path)
        FileInputStream(realFile).use { store.importBackup(it) }
        dumpAll(store, outDir)
        println("dump written to " + outDir.absolutePath)
        return
    }

    // ١. ملف مينا الحقيقي
    if (mode == "all" || mode == "real") run {
        val store = openStore(File(outDir, "real.db").path)
        var importMs = 0L
        var stats: BackupStore.ImportStats? = null
        FileInputStream(realFile).use { input ->
            stats = store.importBackup(input)
            importMs = stats!!.ms
        }
        measure("ملف مينا الحقيقي (٢٨/١٢)", store, importMs, out)
        val t = System.nanoTime()
        FileOutputStream(File(outDir, "real-export.json.gz")).use { fos -> store.exportBackup(fos) }
        out.appendLine("- تصدير: ${(System.nanoTime() - t) / 1_000_000} مللي · حجم الملف: ${mb(File(outDir, "real-export.json.gz").length())} ميجا")
    }

    // ٢. ١٠٠٬٠٠٠ فاتورة مولّدة بنفس الشكل
    if (mode == "all" || mode == "gen") run {
        val gen = File(outDir, "gen-100k.json.gz")
        if (mode != "gen" && (!gen.exists() || gen.length() < 1_000_000)) generate(gen.path, 100_000, 5)
        out.appendLine("- ملف ١٠٠ ألف: ${mb(gen.length())} ميجا مضغوط")
        val store = openStore(File(outDir, "gen.db").path)
        val stats = FileInputStream(gen).use { store.importBackup(it) }
        measure("١٠٠٬٠٠٠ فاتورة (مولّدة بنفس الشكل)", store, stats.ms, out)
    }

    File(outDir, "report-$mode.txt").writeText(out.toString())
    println(out)
}
