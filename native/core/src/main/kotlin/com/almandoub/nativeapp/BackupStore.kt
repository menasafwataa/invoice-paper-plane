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
    }

    fun createSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS rows (
                tbl TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, json TEXT NOT NULL,
                PRIMARY KEY (tbl, seq)
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_rows_tbl_id ON rows(tbl, id)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoices (
                id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT,
                party_id TEXT, party_name TEXT, total REAL, paid REAL,
                created_at TEXT, cairo_day TEXT, cairo_month TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_page ON invoices(created_at DESC, number_tail DESC, id DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_party ON invoices(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_day ON invoices(cairo_day)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoice_items (
                id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, product_name TEXT,
                unit TEXT, qty REAL, price REAL, total REAL, unit_cost REAL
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
                method TEXT, created_at TEXT, invoice_id TEXT, cairo_day TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_party ON payments(party_id)")
        sql.exec(
            """CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL
            )"""
        )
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
            for (t in listOf("rows", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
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
                    while (j.hasNext()) {
                        val row = j.value() as JSONObject
                        storeRow(name, seq, row)
                        seq++
                        rows++
                        when (name) {
                            "invoices" -> invoices++
                            "invoice_items" -> items++
                            "payments" -> payments++
                        }
                    }
                    j.endArray()
                    onProgress("$name: $seq")
                }
                j.endObject()
            }
            putMeta("table_order", JSONArray(order).toString())
        }

        return ImportStats(tables, rows, invoices, items, payments, System.currentTimeMillis() - started)
    }

    private fun storeRow(table: String, seq: Int, row: JSONObject) {
        val json = row.toString()
        val id = row.optString("id", "").ifEmpty { null }
        sql.exec(
            "INSERT OR REPLACE INTO rows(tbl, seq, id, json) VALUES(?,?,?,?)",
            listOf(table, seq, id, json),
        )
        when (table) {
            "invoices" -> projectInvoice(row, id)
            "invoice_items" -> projectItem(row, id)
            "customers" -> projectParty(row, id, "customer")
            "suppliers" -> projectParty(row, id, "supplier")
            "payments" -> projectPayment(row, id)
            "products" -> projectProduct(row, id)
        }
    }

    private fun projectInvoice(row: JSONObject, id: String?) {
        if (id == null) return
        val createdAt = str(row, "created_at")
        val day = cairoDay(createdAt)
        sql.exec(
            "INSERT OR REPLACE INTO invoices(id, number, number_tail, type, party_id, party_name, total, paid, created_at, cairo_day, cairo_month) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "number"), numberTail(str(row, "number")), str(row, "invoice_type"),
                str(row, "party_id"), str(row, "party_name"), num(row, "total"), num(row, "paid_amount"),
                createdAt, day, day.take(7),
            ),
        )
    }

    private fun projectItem(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO invoice_items(id, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost) VALUES(?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "invoice_id"), str(row, "product_id"), str(row, "product_name"),
                str(row, "unit"), num(row, "qty"), num(row, "price"), num(row, "total"), num(row, "unit_cost"),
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
            "INSERT OR REPLACE INTO payments(id, party_type, party_id, amount, method, created_at, invoice_id, cairo_day) VALUES(?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "party_type"), str(row, "party_id"), num(row, "amount"),
                str(row, "method"), at, str(row, "invoice_id"), cairoDay(at),
            ),
        )
    }

    private fun projectProduct(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO products(id, name, code, qty, sale_price, cost_price) VALUES(?,?,?,?,?,?)",
            listOf(id, str(row, "name"), str(row, "code"), num(row, "qty"), num(row, "sale_price"), num(row, "cost_price")),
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
                var firstRow = true
                for (r in sql.query("SELECT json FROM rows WHERE tbl = ? ORDER BY seq", listOf(t))) {
                    if (!firstRow) w.write(",")
                    firstRow = false
                    w.write(r[0] as String)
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

    // ---------------------------------------------------------------- قراءة

    data class InvoiceRow(
        val id: String,
        val number: String,
        val partyName: String,
        val total: Double,
        val createdAt: String,
        val type: String,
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
                "SELECT id, number, party_name, total, created_at, type FROM invoices " +
                    "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                listOf(limit, offset),
            )
        } else {
            sql.query(
                "SELECT id, number, party_name, total, created_at, type FROM invoices " +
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
            )
        }
    }

    fun invoiceJson(id: String): String? =
        sql.query("SELECT json FROM rows WHERE tbl = 'invoices' AND id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String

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
