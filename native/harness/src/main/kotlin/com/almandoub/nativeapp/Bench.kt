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
