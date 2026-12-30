package com.almandoub.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/** الوصول للقاعدة — أندرويد (SQLiteDatabase) أو JVM (JDBC) ورا نفس الواجهة، فالمنطق واحد. */
interface Sql {
    fun exec(sql: String, args: List<Any?> = emptyList())
    fun query(sql: String, args: List<Any?> = emptyList()): List<List<Any?>>
    fun <T> transaction(block: () -> T): T
}

/**
 * قاعدة البيانات المحلية للنسخة الـnative — نفس الكود بيشتغل على التليفون وعلى الـJVM (القياس).
 *
 * كل صف من صفوف النسخة الاحتياطية بيتخزّن **نصه بالحرف** في `rows`، فالتصدير بيرجّع نفس الملف
 * بنفس الجداول ونفس الصفوف من غير فقد. وفوقه جداول مقروءة للعرض والصفحات، وأعمدة محسوبة مرة واحدة
 * وقت الاستيراد (`number_tail` · `cairo_day` · `cairo_month`) — رقم واحد بيتحسب في مكان واحد.
 */
class BackupStore(private val sql: Sql, private val dbBytesProvider: () -> Long = { 0L }) {

    companion object {
        val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

        /** إصدار شكل القاعدة. لو الموجود على الجهاز بنفس الرقم، مش بنعيد إنشاء الجداول كل فتحة. */
        const val SCHEMA_VERSION = 5
    }

    /**
     * هل القاعدة اللي فتحناها بنفس الشكل الحالي؟ قراءتين رخيصين بس، بدل ١٥ عملية إنشاء في كل فتحة.
     * (مش بنستخدم `user_version` لأن `SQLiteOpenHelper` بيكتبه لوحده فبيبقى مضلّل.)
     */
    fun schemaReady(): Boolean {
        val hasTable = sql.query(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunks' LIMIT 1",
        ).isNotEmpty()
        if (!hasTable) return false
        val v = sql.query("SELECT value FROM meta WHERE key = 'schema_version'").firstOrNull()?.get(0) as? String
        return v == SCHEMA_VERSION.toString()
    }

    fun markSchemaReady() {
        putMeta("schema_version", SCHEMA_VERSION.toString())
    }

    /**
     * شكل القاعدة اتغيّر: في بناء تجريبي بنمسح ونبني من جديد، والتطبيق بيرجع لشاشة الاستيراد.
     * (في نسخة الإصدار لازم ترقية بتحافظ على البيانات — دي مش هنا.)
     */
    fun dropAll() {
        for (t in listOf("chunks", "invoice_raw", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
            sql.exec("DROP TABLE IF EXISTS $t")
        }
    }

    fun createSchema() {
        // النسخة الأصلية من كل صف (نص JSON بالحرف) محفوظة مضغوطة في قطع ميجا: أمين ١٠٠٪ عند
        // التصدير، ومساحته أقل من عُشر النص الخام.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS chunks (
                tbl TEXT NOT NULL, seq INTEGER NOT NULL, rows INTEGER NOT NULL,
                data BLOB NOT NULL, PRIMARY KEY (tbl, seq)
            )"""
        )
        // مكان فاتورة واحدة جوه القطع — عشان فتح فاتورة يقرا قطعة واحدة مش الجدول كله.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoice_raw (
                id TEXT PRIMARY KEY, chunk INTEGER NOT NULL, idx INTEGER NOT NULL
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoices (
                id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT,
                party_id TEXT, party_name TEXT, total REAL, paid REAL,
                created_at TEXT, cairo_day TEXT, cairo_month TEXT,
                subtotal REAL, discount REAL, extra_charges REAL, notes TEXT,
                payment_recorded INTEGER, refund_cash REAL,
                -- طبقة الرقم الواحد (نفس local-db.ts): أثر المستند على حساب طرفه، ومبيعاته،
                -- وهل هو النسخة المحتفظ بيها من مستند مكرر، والمفتاح الموحّد للطرف.
                party_effect REAL, effect_side TEXT, sales_effect REAL,
                kept INTEGER DEFAULT 1, party_key TEXT, stock_applied INTEGER,
                -- مجموع البنود وعددها محسوبين مرة واحدة وقت الاستيراد: القايمة بتعرض إجمالي
                -- الفاتورة دايمًا، والفرق مع البنود بيتقال صريح بدل ما يتخم.
                lines_count INTEGER, lines_sum REAL
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_page ON invoices(created_at DESC, number_tail DESC, id DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_party ON invoices(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_key ON invoices(party_key)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_ident ON invoices(type, number)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_day ON invoices(cairo_day)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoice_items (
                id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, product_name TEXT,
                unit TEXT, qty REAL, price REAL, total REAL, unit_cost REAL, unit_factor REAL
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_line_inv ON invoice_items(invoice_id)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS parties (
                id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS payments (
                id TEXT PRIMARY KEY, party_type TEXT, party_id TEXT, amount REAL,
                method TEXT, created_at TEXT, invoice_id TEXT, cairo_day TEXT,
                direction TEXT, party_key TEXT, voucher_delta REAL
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_party ON payments(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_key ON payments(party_key)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL,
                unit TEXT, min_qty REAL,
                -- الرصيد المعروض = المخزّن (qty) + صافي حركة المستندات اللي لسه ما اتطبقتش عليه.
                -- نفس قاعدة stock-onhand.ts في البرنامج الحالي.
                qty_delta REAL, qty_on_hand REAL
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS stock_movements (
                id TEXT PRIMARY KEY, product_id TEXT, warehouse_id TEXT, qty REAL,
                kind TEXT, created_at TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_mv_prod ON stock_movements(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_line_prod ON invoice_items(product_id)")
        sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    }

    data class ImportStats(
        val tables: Int,
        val rows: Int,
        val invoices: Int,
        val items: Int,
        val payments: Int,
        val ms: Long,
    )

    /** يقرا ملف `.json.gz` بنفس صيغة البرنامج الحالي ويحمّله في القاعدة. */
    fun importBackup(input: InputStream, onProgress: (String) -> Unit = {}): ImportStats {
        val started = System.currentTimeMillis()
        var tables = 0
        var rows = 0
        var invoices = 0
        var items = 0
        var payments = 0
        val order = ArrayList<String>()

        sql.transaction {
            for (t in listOf("chunks", "invoice_raw", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
                sql.exec("DELETE FROM $t")
            }
            GZIPInputStream(input, 1 shl 16).use { gz ->
                val j = JsonIn(InputStreamReader(gz, Charsets.UTF_8))
                j.beginObject()
                while (j.hasNext()) {
                    val name = j.nextName()
                    if (name == "_meta" || name == "_pending") {
                        putMeta(name, j.value().toString())
                        continue
                    }
                    order.add(name)
                    tables++
                    j.beginArray()
                    var seq = 0
                    var chunkNo = 0
                    var inChunk = 0
                    val buf = StringBuilder(1 shl 20)
                    fun flushChunk() {
                        if (inChunk == 0) return
                        val bytes = buf.toString().toByteArray(Charsets.UTF_8)
                        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
                        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
                        sql.exec(
                            "INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)",
                            listOf(name, chunkNo, inChunk, out.toByteArray()),
                        )
                        chunkNo++
                        inChunk = 0
                        buf.setLength(0)
                    }
                    while (j.hasNext()) {
                        val row = j.value() as JSONObject
                        if (inChunk > 0) buf.append(',')
                        buf.append(row.toString())
                        if (name == "invoices") {
                            val id = row.optString("id", "").ifEmpty { null }
                            if (id != null) sql.exec(
                                "INSERT OR REPLACE INTO invoice_raw(id, chunk, idx) VALUES(?,?,?)",
                                listOf(id, chunkNo, inChunk),
                            )
                        }
                        inChunk++
                        storeRow(name, row)
                        seq++
                        rows++
                        when (name) {
                            "invoices" -> invoices++
                            "invoice_items" -> items++
                            "payments" -> payments++
                        }
                        if (buf.length >= (1 shl 20)) flushChunk()
                    }
                    flushChunk()
                    j.endArray()
                    onProgress("$name: $seq")
                }
                j.endObject()
            }
            putMeta("table_order", JSONArray(order).toString())
            computeDerived()
            writeImportCheck()
        }

        return ImportStats(tables, rows, invoices, items, payments, System.currentTimeMillis() - started)
    }

    private fun storeRow(table: String, row: JSONObject) {
        val id = row.optString("id", "").ifEmpty { null }
        when (table) {
            "invoices" -> projectInvoice(row, id)
            "invoice_items" -> projectItem(row, id)
            "customers" -> projectParty(row, id, "customer")
            "suppliers" -> projectParty(row, id, "supplier")
            "payments" -> projectPayment(row, id)
            "products" -> projectProduct(row, id)
            "stock_movements" -> projectMovement(row, id)
        }
    }

    private fun projectInvoice(row: JSONObject, id: String?) {
        if (id == null) return
        val createdAt = str(row, "created_at")
        val day = cairoDay(createdAt)
        sql.exec(
            "INSERT OR REPLACE INTO invoices(id, number, number_tail, type, party_id, party_name, total, paid, created_at, cairo_day, cairo_month, subtotal, discount, extra_charges, notes, payment_recorded, refund_cash, stock_applied) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "number"), numberTail(str(row, "number")), str(row, "invoice_type"),
                str(row, "party_id"), str(row, "party_name"), num(row, "total"), num(row, "paid_amount"),
                createdAt, day, day.take(7),
                num(row, "subtotal"), num(row, "discount"), num(row, "extra_charges"), str(row, "notes"),
                if (row.has("payment_recorded") && !row.isNull("payment_recorded")) (if (row.optBoolean("payment_recorded")) 1 else 0) else null,
                num(row, "refund_cash"),
                if (row.has("stock_applied") && !row.isNull("stock_applied")) (if (row.optBoolean("stock_applied")) 1 else 0) else 0,
            ),
        )
    }

    private fun projectItem(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO invoice_items(id, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, unit_factor) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "invoice_id"), str(row, "product_id"), str(row, "product_name"),
                str(row, "unit"), num(row, "qty"), num(row, "price"), num(row, "total"), num(row, "unit_cost"),
                if (row.has("unit_factor") && !row.isNull("unit_factor")) num(row, "unit_factor") else 1.0,
            ),
        )
    }

    private fun projectParty(row: JSONObject, id: String?, kind: String) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO parties(id, kind, name, phone, opening_balance) VALUES(?,?,?,?,?)",
            listOf(id, kind, str(row, "name"), str(row, "phone"), num(row, "opening_balance")),
        )
    }

    private fun projectPayment(row: JSONObject, id: String?) {
        if (id == null) return
        val at = str(row, "created_at")
        sql.exec(
            "INSERT OR REPLACE INTO payments(id, party_type, party_id, amount, method, created_at, invoice_id, cairo_day, direction) VALUES(?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "party_type"), str(row, "party_id"), num(row, "amount"),
                str(row, "method"), at, str(row, "invoice_id"), cairoDay(at), str(row, "direction"),
            ),
        )
    }

    private fun projectProduct(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO products(id, name, code, qty, sale_price, cost_price, unit, min_qty) VALUES(?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "name"), str(row, "code"), num(row, "qty"), num(row, "sale_price"),
                num(row, "cost_price"), str(row, "unit"), num(row, "min_qty"),
            ),
        )
    }

    /**
     * يكتب ملف `.json.gz` بنفس صيغة البرنامج: نفس الجداول ونفس الصفوف بالحرف (مخزّنة من الاستيراد)،
     * ونفس `_meta` و`_pending`. الملف يطلع ويدخل بين النسختين من غير فقد.
     */
    fun exportBackup(out: OutputStream): Long {
        val started = System.currentTimeMillis()
        val order = tableOrder()
        GZIPOutputStream(out, 1 shl 16).bufferedWriter(Charsets.UTF_8).use { w ->
            w.write("{")
            var first = true
            for (t in order) {
                if (!first) w.write(",")
                first = false
                w.write(JSONObject.quote(t))
                w.write(":[")
                var firstChunk = true
                for (r in sql.query("SELECT data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(t))) {
                    if (!firstChunk) w.write(",")
                    firstChunk = false
                    val blob = r[0] as ByteArray
                    java.util.zip.GZIPInputStream(blob.inputStream(), 1 shl 15).use { gz ->
                        val reader = InputStreamReader(gz, Charsets.UTF_8)
                        val cb = CharArray(1 shl 15)
                        while (true) {
                            val n = reader.read(cb)
                            if (n <= 0) break
                            w.write(cb, 0, n)
                        }
                    }
                }
                w.write("]")
            }
            for (k in listOf("_pending", "_meta")) {
                val v = meta(k) ?: continue
                if (!first) w.write(",")
                first = false
                w.write(JSONObject.quote(k))
                w.write(":")
                w.write(v)
            }
            w.write("}")
        }
        return System.currentTimeMillis() - started
    }

    private fun projectMovement(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO stock_movements(id, product_id, warehouse_id, qty, kind, created_at) VALUES(?,?,?,?,?,?)",
            listOf(id, str(row, "product_id"), str(row, "warehouse_id"), num(row, "qty"), str(row, "kind"), str(row, "created_at")),
        )
    }

    /**
     * الطبقة المشتقة بتتحسب مرة واحدة بعد الاستيراد، جوه نفس المعاملة: أثر كل مستند على حساب طرفه،
     * مبيعاته، مفتاح الطرف الموحّد، والنسخة المحتفظ بيها من أي مستند مكرر (نفس `type:number`).
     * بعد كده كل رقم في الشاشات بيقرا من الأعمدة دي — مفيش حساب في مكان تاني.
     */
    /**
     * **بصمة الاستيراد**: عدد الصفوف في القاعدة مقابل اللي الملف نفسه بيقوله (`_meta.rows_per_table`)،
     * عشان أي استيراد ناقص يبان على الشاشة بدل ما يتحسب غلط بصمت.
     */
    private fun writeImportCheck() {
        val metaRaw = meta("_meta")
        val parts = ArrayList<String>()
        var mismatch = false
        try {
            val m = org.json.JSONObject(metaRaw ?: "{}")
            val per = m.optJSONObject("rows_per_table")
            if (per != null) {
                for (t in listOf("invoices", "invoice_items", "payments", "products", "customers", "suppliers")) {
                    if (!per.has(t)) continue
                    val expected = per.optInt(t, -1)
                    val actual = (sql.query("SELECT COUNT(*) FROM chunks WHERE tbl = ?", listOf(t))
                        .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
                    val got = countRows(t)
                    if (got != expected) {
                        mismatch = true
                        parts.add("$t: الملف $expected · القاعدة $got")
                    }
                }
            }
            val exportedAt = m.optString("exported_at", "")
            val stamp = if (mismatch) "⚠ استيراد ناقص — " + parts.joinToString(" · ")
            else "✓ مطابق للملف" + (if (exportedAt.isNotEmpty()) " (ملف بتاريخ ${exportedAt.take(10)})" else "")
            putMeta("import_check", stamp)
        } catch (e: Exception) {
            putMeta("import_check", "تعذر فحص الاستيراد: ${e.message}")
        }
    }

    private fun countRows(table: String): Int {
        val real = when (table) {
            "invoices" -> "invoices"
            "invoice_items" -> "invoice_items"
            "payments" -> "payments"
            "products" -> "products"
            "customers", "suppliers" -> "parties"
            else -> return 0
        }
        val where = if (table == "customers" || table == "suppliers") " WHERE kind = '$table'" else ""
        return (sql.query("SELECT COUNT(*) FROM $real$where").firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun importCheckLine(): String? = meta("import_check")

    private fun computeDerived() {
        sql.exec("UPDATE invoices SET party_key = party_id")
        sql.exec("UPDATE payments SET party_key = party_id")

        // نسخة واحدة من كل مستند: الأحدث تعديلًا، وعند التساوي الأكبر معرّفًا (نفس قاعدة
        // uniqueInvoicesByIdentity في accounting.ts).
        sql.exec("UPDATE invoices SET kept = 1")
        sql.exec(
            """UPDATE invoices SET kept = 0
               WHERE number IS NOT NULL AND TRIM(number) <> '' AND id NOT IN (
                 SELECT i1.id FROM invoices i1
                 WHERE i1.number IS NOT NULL AND TRIM(i1.number) <> ''
                   AND NOT EXISTS (
                     SELECT 1 FROM invoices i2
                     WHERE i2.type = i1.type AND i2.number = i1.number
                       AND (COALESCE(i2.created_at,'') > COALESCE(i1.created_at,'')
                            OR (COALESCE(i2.created_at,'') = COALESCE(i1.created_at,'') AND i2.id > i1.id))
                   )
               )"""
        )

        for (r in sql.query("SELECT id, type, total, paid, payment_recorded, refund_cash FROM invoices")) {
            val id = r[0] as? String ?: continue
            val type = r[1] as? String
            val total = (r[2] as? Number)?.toDouble() ?: 0.0
            val paid = (r[3] as? Number)?.toDouble() ?: 0.0
            val recorded = (r[4] as? Number)?.toInt()?.let { it != 0 }
            val refund = (r[5] as? Number)?.toDouble() ?: 0.0
            val eff = invoiceEffect(type, total, paid, recorded, refund)
            sql.exec(
                "UPDATE invoices SET party_effect = ?, effect_side = ?, sales_effect = ? WHERE id = ?",
                listOf(eff?.amount ?: 0.0, eff?.side, salesEffect(type, total), id),
            )
        }

        sql.exec(
            """UPDATE invoices SET
                 lines_count = COALESCE((SELECT COUNT(*) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0),
                 lines_sum = COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0)"""
        )

        // **المخزون** (نفس `stock-onhand.ts`): المعروض = المخزّن + صافي حركة المستندات اللي لسه
        // ما اتطبقتش على الرقم المخزّن (`stock_applied = true` مستبعدة عشان ما نعدّش مرتين).
        sql.exec(
            """UPDATE products SET qty_delta = COALESCE((
                 SELECT SUM((CASE WHEN i.type IN ('purchase','sale_return') THEN 1 ELSE -1 END)
                            * COALESCE(t.qty, 0) * COALESCE(t.unit_factor, 1))
                 FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                 WHERE t.product_id = products.id AND COALESCE(i.stock_applied, 0) = 0
               ), 0)"""
        )
        sql.exec("UPDATE products SET qty_on_hand = COALESCE(qty, 0) + COALESCE(qty_delta, 0)")

        for (r in sql.query("SELECT id, party_type, direction, amount FROM payments")) {
            val id = r[0] as? String ?: continue
            val partyType = r[1] as? String
            val direction = r[2] as? String
            val amount = (r[3] as? Number)?.toDouble() ?: 0.0
            sql.exec(
                "UPDATE payments SET voucher_delta = ? WHERE id = ?",
                listOf(voucherEffect(partyType, direction, amount), id),
            )
        }
    }

    data class Line(
        val productName: String,
        val unit: String?,
        val qty: Double,
        val price: Double,
        val total: Double,
    )

    /**
     * كل اللي شاشة الفاتورة محتاجاه، في قراءة واحدة. أي رقم مش مقدر يتحسب بيرجع `null` مع سبب،
     * مش صفر ولا تخمين.
     */
    data class InvoiceDetail(
        val id: String,
        val number: String,
        val type: String,
        val partyId: String?,
        val partyName: String,
        val createdAt: String,
        val subtotal: Double,
        val discount: Double,
        val extraCharges: Double,
        val total: Double,
        val paidStored: Double,
        val paidShown: Double,
        val remaining: Double?,
        val effectSide: String?,
        val effect: Double?,
        val salesEffect: Double,
        val notes: String?,
        val lines: List<Line>,
        val linesTotal: Double,
        val partyBalance: Double?,
        val partyBalanceNote: String?,
        val kept: Boolean,
    )

    fun invoiceDetail(id: String): InvoiceDetail? {
        val head = sql.query(
            """SELECT id, number, type, party_id, party_name, created_at, subtotal, discount,
                      extra_charges, total, paid, payment_recorded, refund_cash, party_effect,
                      effect_side, sales_effect, notes, kept
               FROM invoices WHERE id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return null

        val type = head[2] as? String ?: ""
        val total = (head[9] as? Number)?.toDouble() ?: 0.0
        val paidStored = (head[10] as? Number)?.toDouble() ?: 0.0
        val recorded = (head[11] as? Number)?.toInt()?.let { it != 0 }
        val partyId = head[3] as? String

        val lines = sql.query(
            "SELECT product_name, unit, qty, price, total FROM invoice_items WHERE invoice_id = ? ORDER BY rowid",
            listOf(id),
        ).map {
            Line(
                productName = it[0] as? String ?: "",
                unit = it[1] as? String,
                qty = (it[2] as? Number)?.toDouble() ?: 0.0,
                price = (it[3] as? Number)?.toDouble() ?: 0.0,
                total = (it[4] as? Number)?.toDouble() ?: 0.0,
            )
        }

        val eff = invoiceEffect(type, total, paidStored, recorded, (head[12] as? Number)?.toDouble() ?: 0.0)
        val paidShown = paidOnInvoice(type, total, paidStored, recorded)

        var partyBalance: Double? = null
        var note: String? = null
        if (partyId == null) {
            note = "الفاتورة مش مربوطة بعميل أو مورد"
        } else {
            val row = sql.query(
                """SELECT p.opening_balance
                          + COALESCE((SELECT SUM(i.party_effect) FROM invoices i
                                      WHERE i.party_key = p.id AND COALESCE(i.kept,1) = 1), 0)
                          + COALESCE((SELECT SUM(y.voucher_delta) FROM payments y
                                      WHERE y.party_key = p.id), 0)
                   FROM parties p WHERE p.id = ? LIMIT 1""",
                listOf(partyId),
            ).firstOrNull()
            if (row == null) note = "العميل مش موجود في قايمة العملاء، فالرصيد مش مقدر يتحسب"
            else partyBalance = Money.round2((row[0] as? Number)?.toDouble() ?: 0.0)
        }

        return InvoiceDetail(
            id = head[0] as String,
            number = head[1] as? String ?: "",
            type = type,
            partyId = partyId,
            partyName = head[4] as? String ?: "",
            createdAt = head[5] as? String ?: "",
            subtotal = (head[6] as? Number)?.toDouble() ?: 0.0,
            discount = (head[7] as? Number)?.toDouble() ?: 0.0,
            extraCharges = (head[8] as? Number)?.toDouble() ?: 0.0,
            total = total,
            paidStored = paidStored,
            paidShown = Money.round2(paidShown),
            remaining = eff?.amount,
            effectSide = eff?.side,
            effect = eff?.amount,
            salesEffect = (head[15] as? Number)?.toDouble() ?: salesEffect(type, total),
            notes = head[16] as? String,
            lines = lines,
            linesTotal = Money.round2(lines.sumOf { it.total }),
            partyBalance = partyBalance,
            partyBalanceNote = note,
            kept = ((head[17] as? Number)?.toInt() ?: 1) != 0,
        )
    }

    // ---------------------------------------------------------------- المخزون

    data class ItemRow(
        val id: String,
        val name: String,
        val code: String?,
        val unit: String?,
        val onHand: Double,
        val stored: Double,
        val minQty: Double,
    ) {
        /** «خلص» غير «وصل حد الطلب» — وصنف رصيده صفر وحد طلبه صفر مش «وصل حد الطلب». */
        val status: String
            get() = when {
                onHand <= 0.0 -> "خلص"
                minQty > 0.0 && onHand <= minQty -> "وصل حد الطلب"
                else -> ""
            }
    }

    fun countItems(): Int =
        (sql.query("SELECT COUNT(*) FROM products").firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    fun itemsPage(offset: Int, limit: Int, query: String? = null): List<ItemRow> {
        val q = query?.trim().orEmpty()
        val rows = if (q.isEmpty()) {
            sql.query(
                "SELECT id, name, code, unit, qty_on_hand, qty, min_qty FROM products ORDER BY name LIMIT ? OFFSET ?",
                listOf(limit, offset),
            )
        } else {
            sql.query(
                "SELECT id, name, code, unit, qty_on_hand, qty, min_qty FROM products WHERE name LIKE ? OR code LIKE ? ORDER BY name LIMIT ? OFFSET ?",
                listOf("%$q%", "%$q%", limit, offset),
            )
        }
        return rows.map {
            ItemRow(
                id = it[0] as String,
                name = it[1] as? String ?: "",
                code = it[2] as? String,
                unit = it[3] as? String,
                onHand = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                stored = (it[5] as? Number)?.toDouble() ?: 0.0,
                minQty = (it[6] as? Number)?.toDouble() ?: 0.0,
            )
        }
    }

    data class ItemMovement(
        val kind: String,
        val label: String,
        val number: String,
        val date: String,
        val effect: Double,
        val counted: Boolean,
        /** حركة اتطبقت خلاص على الرقم المخزّن — بتتعرض للتاريخ بس، مش بتتضاف تاني. */
        val alreadyApplied: Boolean = false,
    )

    data class ItemDetail(
        val id: String,
        val name: String,
        val unit: String?,
        val stored: Double,
        val delta: Double,
        val onHand: Double,
        val minQty: Double,
        val movements: List<ItemMovement>,
        val countRows: List<ItemMovement>,
    )

    fun itemDetail(id: String): ItemDetail? {
        val head = sql.query(
            "SELECT id, name, unit, qty, qty_delta, qty_on_hand, min_qty FROM products WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return null

        val movements = sql.query(
            """SELECT i.type, i.number, i.created_at, t.qty, COALESCE(t.unit_factor, 1), COALESCE(i.stock_applied, 0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE t.product_id = ? ORDER BY i.created_at DESC LIMIT 200""",
            listOf(id),
        ).map {
            val type = it[0] as? String ?: ""
            val qty = (it[3] as? Number)?.toDouble() ?: 0.0
            val factor = (it[4] as? Number)?.toDouble() ?: 1.0
            val sign = if (type == "purchase" || type == "sale_return") 1 else -1
            ItemMovement(
                kind = type,
                label = docLabel(type),
                number = it[1] as? String ?: "",
                date = (it[2] as? String ?: "").take(10),
                effect = Money.round2(sign * qty * factor),
                counted = false,
                alreadyApplied = ((it[5] as? Number)?.toInt() ?: 0) != 0,
            )
        }

        val counts = sql.query(
            "SELECT qty, created_at, kind FROM stock_movements WHERE product_id = ? ORDER BY created_at DESC LIMIT 100",
            listOf(id),
        ).map {
            ItemMovement(
                kind = it[2] as? String ?: "count",
                label = "جرد",
                number = "",
                date = (it[1] as? String ?: "").take(10),
                effect = (it[0] as? Number)?.toDouble() ?: 0.0,
                counted = true,
            )
        }

        return ItemDetail(
            id = head[0] as String,
            name = head[1] as? String ?: "",
            unit = head[2] as? String,
            stored = (head[3] as? Number)?.toDouble() ?: 0.0,
            delta = (head[4] as? Number)?.toDouble() ?: 0.0,
            onHand = Money.round2((head[5] as? Number)?.toDouble() ?: 0.0),
            minQty = (head[6] as? Number)?.toDouble() ?: 0.0,
            movements = movements,
            countRows = counts,
        )
    }

    private fun docLabel(type: String): String = when (type) {
        "cash_sale" -> "بيع نقدي"
        "credit_sale" -> "بيع آجل"
        "purchase" -> "مشتريات"
        "sale_return" -> "مرتجع بيع"
        "purchase_return" -> "مرتجع شراء"
        else -> type
    }

    // ---------------------------------------------------------------- قراءة

    data class InvoiceRow(
        val id: String,
        val number: String,
        val partyName: String,
        /** إجمالي الفاتورة نفسه — أبدًا مجموع البنود. */
        val total: Double,
        val createdAt: String,
        val type: String,
        val subtotal: Double,
        val linesCount: Int,
        val linesSum: Double,
    )

    fun countInvoices(): Int {
        val r = sql.query("SELECT COUNT(*) FROM invoices")
        return (r.firstOrNull()?.firstOrNull() as? Number)?.toInt() ?: 0
    }

    fun hasData(): Boolean = sql.query("SELECT 1 FROM invoices LIMIT 1").isNotEmpty()

    /** صفحة من القايمة: الأحدث فوق — نفس ترتيب `compareNewest` في البرنامج الحالي. */
    fun pageInvoices(offset: Int, limit: Int, query: String? = null): List<InvoiceRow> {
        val q = query?.trim().orEmpty()
        val rows = if (q.isEmpty()) {
            sql.query(
                "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                    "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                listOf(limit, offset),
            )
        } else {
            sql.query(
                "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                    "WHERE number LIKE ? OR party_name LIKE ? " +
                    "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                listOf("%$q%", "%$q%", limit, offset),
            )
        }
        return rows.map {
            InvoiceRow(
                id = it[0] as? String ?: "",
                number = it[1] as? String ?: "",
                partyName = it[2] as? String ?: "",
                total = (it[3] as? Number)?.toDouble() ?: 0.0,
                createdAt = it[4] as? String ?: "",
                type = it[5] as? String ?: "",
                subtotal = (it[6] as? Number)?.toDouble() ?: 0.0,
                linesCount = (it[7] as? Number)?.toInt() ?: 0,
                linesSum = (it[8] as? Number)?.toDouble() ?: 0.0,
            )
        }
    }

    /** فاتورة واحدة: بنقرا القطعة اللي فيها بس ونستخرج الصف منها. */
    fun invoiceJson(id: String): String? {
        val loc = sql.query("SELECT chunk, idx FROM invoice_raw WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()
            ?: return null
        val chunk = (loc[0] as? Number)?.toInt() ?: return null
        val idx = (loc[1] as? Number)?.toInt() ?: return null
        val data = sql.query("SELECT data FROM chunks WHERE tbl = 'invoices' AND seq = ?", listOf(chunk))
            .firstOrNull()?.get(0) as? ByteArray ?: return null
        val text = java.util.zip.GZIPInputStream(data.inputStream(), 1 shl 15)
            .use { it.readBytes().toString(Charsets.UTF_8) }
        val j = JsonIn(java.io.StringReader("[$text]"))
        j.beginArray()
        var i = 0
        while (j.hasNext()) {
            val v = j.value()
            if (i == idx) return v.toString()
            i++
        }
        j.endArray()
        return null
    }

    fun invoiceLines(invoiceId: String): List<String> =
        sql.query(
            "SELECT product_name, qty, price, total FROM invoice_items WHERE invoice_id = ? ORDER BY rowid",
            listOf(invoiceId),
        ).map {
            val name = it[0] as? String ?: ""
            val qty = (it[1] as? Number)?.toDouble() ?: 0.0
            val price = (it[2] as? Number)?.toDouble() ?: 0.0
            val total = (it[3] as? Number)?.toDouble() ?: 0.0
            "$name × ${fmt(qty)} × ${fmt(price)} = ${fmt(total)}"
        }

    fun dbBytes(): Long = dbBytesProvider()

    private fun tableOrder(): List<String> {
        val raw = meta("table_order") ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { arr.getString(it) }
        } catch (e: Exception) {
            emptyList()
        }
    }

    private fun meta(key: String): String? =
        sql.query("SELECT value FROM meta WHERE key = ?", listOf(key)).firstOrNull()?.get(0) as? String

    private fun putMeta(key: String, value: String) {
        sql.exec("INSERT OR REPLACE INTO meta(key, value) VALUES(?,?)", listOf(key, value))
    }

    private fun str(row: JSONObject, key: String): String? {
        if (!row.has(key) || row.isNull(key)) return null
        return row.optString(key, null)
    }

    private fun num(row: JSONObject, key: String): Double {
        if (!row.has(key) || row.isNull(key)) return 0.0
        return row.optDouble(key, 0.0)
    }

}

/** آخر رقم في رقم المستند كعدد — نفس `numberTail` في `invoice-order.ts`. */
fun numberTail(number: String?): Long? {
    if (number == null) return null
    val m = Regex("(\\d+)\\s*$").find(number) ?: return null
    return m.groupValues[1].toLongOrNull()
}

/** يوم القاهرة YYYY-MM-DD — نفس `cairoDay` في `cairo-time.ts` (بيقرا ISO أو epoch رقم). */
fun cairoDay(value: String?): String {
    if (value.isNullOrBlank()) return ""
    val s = value.trim()
    return try {
        val instant: Instant = if (Regex("^\\d{9,14}(\\.\\d+)?$").matches(s)) {
            Instant.ofEpochMilli(if (s.contains('.')) s.toDouble().toLong() else s.toLong())
        } else {
            try {
                Instant.parse(s)
            } catch (e: Exception) {
                try {
                    OffsetDateTime.parse(s).toInstant()
                } catch (e2: Exception) {
                    LocalDateTime.parse(s.replace(' ', 'T')).atZone(BackupStore.CAIRO).toInstant()
                }
            }
        }
        instant.atZone(BackupStore.CAIRO).toLocalDate().toString()
    } catch (e: Exception) {
        ""
    }
}

fun fmt(v: Double): String {
    val rounded = Math.round(v * 100.0) / 100.0
    return if (rounded == Math.floor(rounded)) rounded.toLong().toString() else rounded.toString()
}
