package com.almandoub.nativeapp

import java.io.File
import java.sql.DriverManager

/**
 * **قياس على مقياس مليون**: بيفتح قاعدة مولّدة بنفس شكل قاعدة التطبيق، ويقيس كل عملية
 * ٣ مرات وبيطبع التلاتة (مش المتوسط). الحدود: كل عملية تحت ثانية، والرام تحت ٥٠ ميجا.
 */
private fun mb(b: Long) = Math.round(b / 1048576.0 * 10) / 10.0

private fun <T> three(label: String, block: () -> T): List<Pair<Long, T>> {
    val out = ArrayList<Pair<Long, T>>()
    repeat(3) {
        val t = System.nanoTime()
        val r = block()
        out.add(((System.nanoTime() - t) / 1_000_000) to r)
    }
    return out
}

fun main(args: Array<String>) {
    val path = args.getOrNull(0) ?: "/workspace/bench/b100k.db"
    val lines = StringBuilder()
    fun row(label: String, times: List<Long>, note: String = "") {
        val worst = times.maxOrNull() ?: 0
        val ok = if (worst < 1000) "✓" else "✗"
        val spread = if (times.minOrNull()!! > 0) (times.maxOrNull()!!.toDouble() / times.minOrNull()!!) else 1.0
        lines.appendLine("| $label | ${times.getOrElse(0){0}} | ${times.getOrElse(1){0}} | ${times.getOrElse(2){0}} | $worst | $ok | ${if (spread > 1.1) "±>١٠٪" else "ثابت"} | $note |")
    }

    val conn = DriverManager.getConnection("jdbc:sqlite:$path")
    if (args.contains("--stock")) {
        // **المخزون على بيانات مينا الحقيقية**: أي عمود فيه الرقم الحيّ، والاتنين بيفترقوا فين.
        val tmp = File.createTempFile("stock", ".db").also { it.delete() }
        val c2 = DriverManager.getConnection("jdbc:sqlite:${tmp.path}")
        val s2 = BackupStore(JdbcSql(c2)) { 0L }
        s2.createSchema()
        s2.markSchemaReady()
        java.io.FileInputStream("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz").use { s2.importBackup(it) }
        fun q(sql: String): List<List<Any?>> {
            val st = c2.createStatement(); val rs = st.executeQuery(sql)
            val cols = rs.metaData.columnCount
            val out = ArrayList<List<Any?>>()
            while (rs.next()) out.add((1..cols).map { rs.getObject(it) })
            rs.close(); st.close(); return out
        }
        println("أصناف = " + q("SELECT COUNT(*) FROM products")[0][0])
        println("qty ≠ qty_on_hand = " + q("SELECT COUNT(*) FROM products WHERE ABS(COALESCE(qty,0) - COALESCE(qty_on_hand,0)) > 0.004")[0][0])
        println("مجموع qty = " + q("SELECT ROUND(SUM(COALESCE(qty,0)),2) FROM products")[0][0] +
            " · مجموع qty_on_hand = " + q("SELECT ROUND(SUM(COALESCE(qty_on_hand,0)),2) FROM products")[0][0])
        println("qty_on_hand NULL = " + q("SELECT COUNT(*) FROM products WHERE qty_on_hand IS NULL")[0][0])
        println("فواتير stock_applied=1 = " + q("SELECT COUNT(*) FROM invoices WHERE COALESCE(stock_applied,0) = 1")[0][0] +
            " · =0 = " + q("SELECT COUNT(*) FROM invoices WHERE COALESCE(stock_applied,0) = 0")[0][0])
        println("حركات المخزون: " + q("SELECT COALESCE(kind,''), COUNT(*) FROM stock_movements GROUP BY kind").joinToString(" · ") { it[0].toString() + "=" + it[1] })
        println("حركات kind فاضي — التواريخ: " + q("SELECT COUNT(*), MIN(created_at), MAX(created_at) FROM stock_movements WHERE COALESCE(kind,'') = ''").joinToString(" | ") { it.toString() })
        println("نماذج من الفاضية (id · صنف · كمية · تاريخ):")
        for (r in q("SELECT id, COALESCE(product_id,''), COALESCE(qty,0), COALESCE(created_at,'') FROM stock_movements WHERE COALESCE(kind,'') = '' LIMIT 6")) println("   " + r)
        println("نماذج من «جرد»: ")
        for (r in q("SELECT id, COALESCE(product_id,''), COALESCE(qty,0), COALESCE(created_at,'') FROM stock_movements WHERE kind = 'count' LIMIT 3")) println("   " + r)
        println("أمثلة اختلفت:")
        for (r in q("SELECT name, COALESCE(qty,0), COALESCE(qty_on_hand,0) FROM products WHERE ABS(COALESCE(qty,0)-COALESCE(qty_on_hand,0)) > 0.004 LIMIT 5")) println("   " + r)
        c2.close(); tmp.delete()
        return
    }
    if (args.contains("--perm")) {
        // **تشخيص الصلاحيات والنسخة**: تصدير → استيراد في قاعدة تانية، وطباعة اللي رجع.
        fun fresh(): Pair<BackupStore, java.sql.Connection> {
            val f = File.createTempFile("perm", ".db").also { it.delete() }
            val c = DriverManager.getConnection("jdbc:sqlite:${f.path}")
            val st = BackupStore(JdbcSql(c)) { f.length() }
            st.createSchema()
            st.markSchemaReady()
            return st to c
        }
        val (a, ca) = fresh()
        ca.createStatement().use {
            it.execute("INSERT INTO members(id,name,phone,role,locked,created_ms) VALUES('member-1','سعيد','01000000000','supervisor',0,0)")
        }
        println("setMemberCode = " + a.setMemberCode(Role.OWNER, "member-1", "4821", null))
        println("setPermission = " + a.setPermission(Role.OWNER, "role", "supervisor", "cheques", true))
        println("قبل: members=" + a.members().size + " perms=" + a.permissionRows().roles)
        val out = java.io.ByteArrayOutputStream()
        a.exportBackup(out)
        val json = String(out.toByteArray(), Charsets.UTF_8)
        val keys = Regex("\"([a-z_]+)\":\\[").findAll(json).map { it.groupValues[1] }.toList()
        println("جداول الملف: " + keys)
        val (b, cb) = fresh()
        b.importBackup(java.io.ByteArrayInputStream(out.toByteArray()))
        println("بعد: members=" + b.members().size + " perms=" + b.permissionRows().roles + " code=" + (b.memberByCode("4821")?.id ?: "null"))
        println("صفوف permissions في القاعدة: " + b.dumpQuery("SELECT COUNT(*) FROM permissions").firstOrNull()?.get(0))
        ca.close(); cb.close()
        return
    }
    if (args.contains("--audit")) {
        // **جرد الأرصدة قبل/بعد على بيانات مينا الحقيقية**: بيفتح نسخة مؤقتة، بيستورد النسخة
        // الاحتياطية، وبيطلّع رصيد كل طرف وباقي/حساب كل فاتورة في ملف JSON عشان يتقارن.
        val out = args.firstOrNull { it.startsWith("--out=") }?.substringAfter('=') ?: "/tmp/audit.json"
        val backup = args.firstOrNull { it.startsWith("--backup=") }?.substringAfter('=') ?: "/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz"
        val tmp = File.createTempFile("audit", ".db").also { it.delete() }
        val c2 = DriverManager.getConnection("jdbc:sqlite:${tmp.path}")
        val s2 = BackupStore(JdbcSql(c2)) { 0L }
        s2.createSchema()
        s2.markSchemaReady()
        val t0 = System.nanoTime()
        java.io.FileInputStream(backup).use { s2.importBackup(it) }
        println("استورد في ${(System.nanoTime() - t0) / 1_000_000} مللي")
        val sb = StringBuilder()
        fun q(sql: String): List<List<Any?>> {
            val st = c2.createStatement()
            val rs = st.executeQuery(sql)
            val cols = rs.metaData.columnCount
            val rows = ArrayList<List<Any?>>()
            while (rs.next()) rows.add((1..cols).map { rs.getObject(it) })
            rs.close(); st.close()
            return rows
        }
        fun esc(v: Any?): String = when (v) {
            null -> "null"
            is Number -> v.toString()
            else -> "\"" + v.toString().replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        }
        sb.append("{\"parties\":[")
        q("SELECT id, COALESCE(name,''), COALESCE(balance,0), COALESCE(opening_balance,0) FROM parties ORDER BY id").forEachIndexed { i, r ->
            if (i > 0) sb.append(',')
            sb.append("{\"id\":").append(esc(r[0])).append(",\"name\":").append(esc(r[1]))
                .append(",\"balance\":").append(esc(r[2])).append(",\"opening\":").append(esc(r[3])).append('}')
        }
        sb.append("],\"invoices\":[")
        q("SELECT id, COALESCE(number,''), COALESCE(party_id,''), COALESCE(type,''), COALESCE(total,0), COALESCE(paid,0), COALESCE(remaining,0), COALESCE(previous,0), COALESCE(balance_after,0), COALESCE(paid_shown,0), COALESCE(kept,1) FROM invoices ORDER BY id").forEachIndexed { i, r ->
            if (i > 0) sb.append(',')
            sb.append("{\"id\":").append(esc(r[0])).append(",\"number\":").append(esc(r[1]))
                .append(",\"party\":").append(esc(r[2])).append(",\"type\":").append(esc(r[3]))
                .append(",\"total\":").append(esc(r[4])).append(",\"paid\":").append(esc(r[5]))
                .append(",\"remaining\":").append(esc(r[6])).append(",\"previous\":").append(esc(r[7]))
                .append(",\"after\":").append(esc(r[8])).append(",\"paidShown\":").append(esc(r[9]))
                .append(",\"kept\":").append(esc(r[10])).append('}')
        }
        sb.append("],\"payments\":[")
        q("SELECT id, COALESCE(party_id,''), COALESCE(invoice_id,''), COALESCE(direction,''), COALESCE(party_type,''), COALESCE(amount,0), COALESCE(voucher_delta,0) FROM payments ORDER BY id").forEachIndexed { i, r ->
            if (i > 0) sb.append(',')
            sb.append("{\"id\":").append(esc(r[0])).append(",\"party\":").append(esc(r[1]))
                .append(",\"invoice\":").append(esc(r[2])).append(",\"direction\":").append(esc(r[3]))
                .append(",\"partyType\":").append(esc(r[4])).append(",\"amount\":").append(esc(r[5]))
                .append(",\"delta\":").append(esc(r[6])).append('}')
        }
        sb.append("]}")
        File(out).writeText(sb.toString())
        println("AUDIT $out  أطراف=" + q("SELECT COUNT(*) FROM parties")[0][0] + " فواتير=" + q("SELECT COUNT(*) FROM invoices")[0][0] + " سندات=" + q("SELECT COUNT(*) FROM payments")[0][0])
        c2.close()
        tmp.delete()
        return
    }
    if (args.any { it == "--price" || it.startsWith("--price=") }) {
        // **استعلام السعر على صنف عنده N فاتورة شراء** — قاعدة مؤقتة، أرقام من الاستعلام نفسه.
        val n = args.firstOrNull { it.startsWith("--price=") }?.substringAfter('=')?.toInt() ?: 500
        val tmp = File.createTempFile("price", ".db").also { it.delete() }
        val c2 = DriverManager.getConnection("jdbc:sqlite:${tmp.path}")
        val s2 = BackupStore(JdbcSql(c2)) { 0L }
        s2.createSchema()
        s2.markSchemaReady()
        c2.createStatement().use { st ->
            st.execute("INSERT INTO products(id,name,code,qty,unit,sale_price,cost_price) VALUES('p1','صنف التجربة','SKU1',0,'علبة',20,10)")
        }
        val insInv = c2.prepareStatement(
            "INSERT INTO invoices(id,number,number_tail,type,party_id,party_name,total,paid,created_at,cairo_day,cairo_month,payment_recorded,kept,created_ms,stock_applied) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        val insLine = c2.prepareStatement(
            "INSERT INTO invoice_items(id,invoice_id,product_id,product_name,unit,qty,price,total,unit_factor) VALUES(?,?,?,?,?,?,?,?,?)",
        )
        val base = java.time.LocalDate.of(2025, 1, 1).toEpochDay()
        for (k in 1..n) {
            val day = java.time.LocalDate.ofEpochDay(base + k).toString()
            val ms = (base + k) * 86_400_000L + 43_200_000L
            insInv.setString(1, "inv$k"); insInv.setString(2, "P-$k"); insInv.setInt(3, k); insInv.setString(4, "purchase")
            insInv.setString(5, "s1"); insInv.setString(6, "مورد التجربة"); insInv.setDouble(7, 2 * (100.0 + k)); insInv.setDouble(8, 0.0)
            insInv.setString(9, day + "T10:00:00Z"); insInv.setString(10, day); insInv.setString(11, day.substring(0, 7))
            insInv.setInt(12, 1); insInv.setInt(13, 1); insInv.setLong(14, ms); insInv.setInt(15, 1)
            insInv.executeUpdate()
            insLine.setString(1, "l$k"); insLine.setString(2, "inv$k"); insLine.setString(3, "p1"); insLine.setString(4, "صنف التجربة")
            insLine.setString(5, "علبة"); insLine.setDouble(6, 2.0); insLine.setDouble(7, 100.0 + k); insLine.setDouble(8, 2 * (100.0 + k)); insLine.setDouble(9, 1.0)
            insLine.executeUpdate()
        }
        insInv.close(); insLine.close()
        fun three(label: String, block: () -> Any?) {
            val ts = ArrayList<Long>()
            var out: Any? = null
            repeat(3) { val t = System.nanoTime(); out = block(); ts.add((System.nanoTime() - t) / 1_000_000) }
            println("| $label | ${ts[0]} | ${ts[1]} | ${ts[2]} |  ← $out")
        }
        val sum = s2.purchasePriceSummary("p1")
        println("عدد مرات الشراء = ${sum?.count} · آخر ${sum?.last} · أقل ${sum?.lowest} · متوسط آخر ٣ ${sum?.avgLast3}")
        three("ملخص السعر (٣ استعلامات)") { s2.purchasePriceSummary("p1")?.count }
        three("صفحة أولى (٥ أسطر)") { s2.purchasePricePage("p1", 0, 5).size }
        three("«المزيد» (٥ اللي بعدهم)") { s2.purchasePricePage("p1", 5, 5).size }
        three("صفحة ٢٠ سطر") { s2.purchasePricePage("p1", 0, 20).size }
        val p = s2.purchasePricePage("p1", 0, 5)
        println("أول ٥: " + p.joinToString(" · ") { it.date + "/" + it.price })
        println("مفيش مشتريات: " + (s2.purchasePriceSummary("nope") ?: "null (بيقول مفيش مشتريات)"))
        c2.close(); tmp.delete()
        return
    }
    if (args.contains("--sheet")) {
        // **اختبار استيراد Excel/CSV** من غير أندرويد: ملف بسيط زي اللي مينا هيبعته.
        var fails = 0
        fun check(label: String, got: Any?, want: Any?) {
            val ok = got == want
            if (!ok) fails++
            println((if (ok) "✓ " else "✗ ") + label + " = " + got + (if (ok) "" else "  (المتوقع $want)"))
        }
        val csv = "\uFEFFكشف حساب العملاء\n" +
            "اسم العميل,رقم الفاتورة,التاريخ,الإجمالي (ج.م),المدفوع,الباقي\n" +
            "\"محمد, أحمد\",1001,31/12/2026,\"1,500.50\",500,1000.50\n" +
            "سعيد علي,1002,45657,(200),0,200\n"
        val bytes = csv.toByteArray(Charsets.UTF_8)
        check("كشف النوع", SheetImport.detect(bytes), SheetImport.Format.CSV)
        check("كشف xlsx", SheetImport.detect(byteArrayOf(0x50, 0x4B, 3, 4)), SheetImport.Format.XLSX)
        val text = SheetImport.decodeCsv(bytes)
        val lines = text.split("\n").filter { it.isNotBlank() }
        check("الفاصل", SheetImport.guessSeparator(lines), ',')
        val rows = lines.map { SheetImport.splitLine(it, ',') }
        check("عمود فيه فاصلة", rows[2][0], "محمد, أحمد")
        val fields = listOf("party_name", "doc_number", "doc_date", "doc_total", "doc_paid", "doc_remaining")
        val h = SheetImport.headerRow(rows, fields)
        check("صف العناوين", h, 1)
        val guess = SheetImport.guess(rows[h], fields)
        check("اسم العميل", guess[0], "party_name")
        check("رقم الفاتورة", guess[1], "doc_number")
        check("التاريخ", guess[2], "doc_date")
        check("الإجمالي (ج.م)", guess[3], "doc_total")
        check("المدفوع", guess[4], "doc_paid")
        check("الباقي", guess[5], "doc_remaining")
        check("تطبيع", SheetImport.normalize("الإجمالــي (ج.م)"), "اجماليجم")
        check("رقم بفاصلة", SheetImport.number("1,500.50"), 1500.5)
        check("رقم أوروبي", SheetImport.number("1.500,50"), 1500.5)
        check("رقم بين قوسين", SheetImport.number("(200)"), -200.0)
        check("رقم عربي", SheetImport.number("٥٠٠"), 500.0)
        check("رقم بجنيه", SheetImport.number("500 ج.م"), 500.0)
        check("فاضي", SheetImport.number(""), null)
        check("تاريخ مصري", SheetImport.date("31/12/2026"), "2026-12-31")
        check("تاريخ إكسل", SheetImport.date("45657"), "2024-12-31")
        check("تاريخ نص", SheetImport.date("31 ديسمبر 2026"), "2026-12-31")
        check("تاريخ غلط", SheetImport.date("32/13/2026"), null)
        println(if (fails == 0) "SHEET PASS" else "SHEET FAIL ($fails)")
        return
    }
    if (args.contains("--guard")) {
        // **اختبار الحارس من غير أندرويد**: قاعدة فاضية، الحد -١، ولازم يرمي ويبلّغ المستخدم.
        val tmp = File.createTempFile("guard", ".db").also { it.delete() }
        val c2 = DriverManager.getConnection("jdbc:sqlite:${tmp.path}")
        val s2 = BackupStore(JdbcSql(c2)) { 0L }
        s2.createSchema()
        s2.markSchemaReady()
        s2.derivedMaxInvoices = -1
        var notice: String? = null
        s2.onBigDataNotice = { notice = it }
        var msg: String? = null
        val threw = try { s2.derivedPassMs(); false } catch (e: BackupStore.DerivedTooLarge) { msg = e.message; true }
        var fell = false
        try { s2.recomputeAll(); fell = true } catch (e: Throwable) { msg = (msg ?: "") + " / أعد الحساب وقع: " + e.message }
        println("GUARD thrown=$threw fallbackOk=$fell notice=$notice")
        println("GUARD msg=$msg")
        println(if (threw && fell && notice != null) "GUARD PASS" else "GUARD FAIL")
        c2.close()
        tmp.delete()
        return
    }
    if (args.contains("--init")) {
        val st0 = BackupStore(JdbcSql(conn)) { File(path).length() }
        st0.createSchema()
        st0.markSchemaReady()
        println("SCHEMA READY $path")
        conn.close()
        return
    }
    conn.createStatement().use { st ->
        st.execute("PRAGMA journal_mode=WAL")
        st.execute("PRAGMA synchronous=NORMAL")
        st.execute("PRAGMA cache_size=-64000")
    }
    val store = BackupStore(JdbcSql(conn)) { File(path).length() }
    // حد الأمان قابل للتغيير من بره عشان نقيس الحساب الكامل على قاعدة كبيرة برضه.
    args.firstOrNull { it.startsWith("--derived-limit=") }?.let { store.derivedMaxInvoices = it.substringAfter('=').toInt() }
    if (args.contains("--migrate")) {
        val tm = System.nanoTime()
        store.migrate()
        println("MIGRATED ${(System.nanoTime() - tm) / 1_000_000} ms  $path")
        conn.close()
        return
    }
    val rt = Runtime.getRuntime()
    var peak = 0L
    fun used(): Long = (rt.totalMemory() - rt.freeMemory()).also { peak = maxOf(peak, it) }

    val counts = StringBuilder()
    for (t in listOf("invoices", "invoice_items", "parties", "products")) {
        val n = store.dumpQuery("SELECT COUNT(*) FROM $t").firstOrNull()?.get(0)
        counts.append("$t=$n ")
    }
    lines.appendLine("### $path")
    lines.appendLine("قاعدة: $counts· حجم الملف: ${mb(File(path).length())} ميجا")
    lines.appendLine()
    lines.appendLine("| العملية | مرة ١ | مرة ٢ | مرة ٣ | الأسوأ | الحد | التفاوت | ملاحظة |")
    lines.appendLine("|---|---|---|---|---|---|---|---|")

    row("فتح البرنامج (فتح القاعدة + أول ٢٠)", three("open") {
        val c2 = DriverManager.getConnection("jdbc:sqlite:$path")
        val s2 = BackupStore(JdbcSql(c2)) { 0 }
        val r = s2.pageInvoices(0, 20, null).size
        c2.close(); r
    }.map { it.first })
    used()

    val page = store.pageInvoices(0, 50, null)
    row("فتح قايمة الفواتير (٥٠)", three("list") { store.pageInvoices(0, 50, null).size }.map { it.first })
    used()
    row("صفحة تانية (keyset)", three("p2") { store.pageInvoices(50, 50, null).size }.map { it.first })

    val partyName = page.firstOrNull()?.partyName ?: "عميل رقم 1"
    row("بحث باسم طرف", three("q1") { store.pageInvoices(0, 50, partyName).size }.map { it.first }, partyName.take(14))
    used()
    row("بحث برقم فاتورة", three("q2") { store.pageInvoices(0, 50, (page.firstOrNull()?.number ?: "1").take(4)).size }.map { it.first })
    row("بحث صنف بالكود", three("q3") { store.itemsPage(0, 50, "P42").size }.map { it.first })

    val invId = page.firstOrNull()?.id
    if (invId != null) {
        row("فتح فاتورة (رأس + بنود)", three("detail") { store.invoiceDetail(invId)?.lines?.size ?: 0 }.map { it.first })
        used()
    }

    // كشف حساب أكبر طرف (أكتر مستندات)
    val big = store.dumpQuery("SELECT party_id, COUNT(*) c FROM invoices WHERE party_id IS NOT NULL GROUP BY party_id ORDER BY c DESC LIMIT 1").firstOrNull()
    val bigParty = big?.get(0) as? String
    if (bigParty != null) {
        val n = big[1]
        row("كشف حساب أكبر طرف", three("stmt") { store.partyStatement(bigParty)?.rows?.size ?: 0 }.map { it.first }, "$n مستند")
        used()
    }

    val today = cairoDay(java.time.Instant.now().toString())
    row("تقرير ربح الأصناف (يوم)", three("rep") { store.itemProfitReport(today, today, 200).rows.size }.map { it.first })
    used()

    if (args.contains("--reads-only")) {
        lines.appendLine()
        lines.appendLine("**أقصى رام (JVM):** ${mb(peak)} ميجا · **حجم القاعدة:** ${mb(File(path).length())} ميجا")
        println(lines)
        conn.close()
        return
    }

    val party = store.partiesPage(0, 1, "customer", null).firstOrNull()
    val item = store.itemsPage(0, 1, null).firstOrNull()
    if (party != null && item != null) {
        fun draft() = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = party.id, partyName = party.name,
            createdAt = java.time.Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(item.id, item.name, item.unit, qty = 1.0, price = 10.0)),
        )
        if (args.contains("--save-once")) {
            val t = System.nanoTime()
            store.saveInvoice(draft())
            lines.appendLine("| حفظ فاتورة (مرة واحدة) | ${(System.nanoTime() - t) / 1_000_000} | — | — | — | | | |")
            used()
            val pAfterSave = peak
            val t2 = System.nanoTime()
            try {
                store.derivedPassMs()
                lines.appendLine("| إعادة حساب القاعدة (مرة واحدة) | ${(System.nanoTime() - t2) / 1_000_000} | — | — | — | | | |")
            } catch (e: BackupStore.DerivedTooLarge) {
                lines.appendLine("| إعادة حساب القاعدة (مرة واحدة) | **اتوقفت بالحارس** | — | — | — | | | ${e.message} |")
            }
            used()
            val pAfterFull = peak
            val t3 = System.nanoTime()
            store.derivedChunkedMs()
            lines.appendLine("| إعادة حساب القاعدة بالدفعات (مرة واحدة) | ${(System.nanoTime() - t3) / 1_000_000} | — | — | — | | | |")
            used()
            lines.appendLine()
            lines.appendLine("**رام:** بعد الحفظ ${mb(pAfterSave)} · بعد الحساب الكامل ${mb(pAfterFull)} · بعد الدفعات ${mb(peak)} ميجا")
        } else {
            row("حفظ فاتورة", three("save") { store.saveInvoice(draft()).length }.map { it.first })
            used()
            try {
                row("منها: إعادة حساب القاعدة كلها", three("derived") { store.derivedPassMs() }.map { it.first })
            } catch (e: BackupStore.DerivedTooLarge) {
                lines.appendLine("| إعادة حساب القاعدة كلها | **اتوقفت بالحارس** | — | — | — | | | ${e.message} |")
            }
            used()
        }
    }

    row("عدّ الفواتير", three("count") { store.countInvoices() }.map { it.first })
    row("قايمة الأطراف (٥٠)", three("parties") { store.partiesPage(0, 50, "customer", null).size }.map { it.first })
    row("قايمة الأصناف (٥٠)", three("items") { store.itemsPage(0, 50, null).size }.map { it.first })

    lines.appendLine()
    lines.appendLine("**أقصى رام (JVM):** ${mb(peak)} ميجا · **حجم القاعدة:** ${mb(File(path).length())} ميجا")
    println(lines)
    conn.close()
}
