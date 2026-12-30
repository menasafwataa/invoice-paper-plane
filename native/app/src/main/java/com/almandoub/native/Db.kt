package com.almandoub.native

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.util.JsonReader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * قاعدة البيانات المحلية للنسخة الـnative.
 *
 * التصميم: كل صف من صفوف النسخة الاحتياطية بيتخزّن **زي ما هو** في `rows` (نص JSON بالحرف)،
 * فالتصدير بيرجّع نفس الملف بنفس الجداول ونفس الصفوف من غير أي فقد. وفوقه جداول مقروءة
 * (`invoices`, `invoice_items`, `parties`, `payments`, `products`) للعرض والبحث والصفحات،
 * والأعمدة المحسوبة (number_tail, cairo_day, cairo_month) بتتحسب مرة واحدة وقت الاستيراد —
 * نفس فكرة `local-db.ts` في البرنامج الحالي: رقم واحد محسوب في مكان واحد.
 */
class BackupDb private constructor(context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    private val appContext: Context = context.applicationContext

    companion object {
        const val DB_NAME = "almandoub-native.db"
        const val DB_VERSION = 1
        val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

        @Volatile
        private var inst: BackupDb? = null

        fun get(context: Context): BackupDb =
            inst ?: synchronized(this) { inst ?: BackupDb(context.applicationContext).also { inst = it } }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE rows (
                tbl TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, json TEXT NOT NULL,
                PRIMARY KEY (tbl, seq)
            )"""
        )
        db.execSQL("CREATE INDEX i_rows_tbl_id ON rows(tbl, id)")
        db.execSQL(
            """CREATE TABLE invoices (
                id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT,
                party_id TEXT, party_name TEXT, total REAL, paid REAL,
                created_at TEXT, cairo_day TEXT, cairo_month TEXT
            )"""
        )
        db.execSQL("CREATE INDEX i_inv_page ON invoices(created_at DESC, number_tail DESC, id DESC)")
        db.execSQL("CREATE INDEX i_inv_party ON invoices(party_id)")
        db.execSQL("CREATE INDEX i_inv_day ON invoices(cairo_day)")
        db.execSQL(
            """CREATE TABLE invoice_items (
                id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, product_name TEXT,
                unit TEXT, qty REAL, price REAL, total REAL, unit_cost REAL
            )"""
        )
        db.execSQL("CREATE INDEX i_line_inv ON invoice_items(invoice_id)")
        db.execSQL(
            """CREATE TABLE parties (
                id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL
            )"""
        )
        db.execSQL(
            """CREATE TABLE payments (
                id TEXT PRIMARY KEY, party_type TEXT, party_id TEXT, amount REAL,
                method TEXT, created_at TEXT, invoice_id TEXT, cairo_day TEXT
            )"""
        )
        db.execSQL("CREATE INDEX i_pay_party ON payments(party_id)")
        db.execSQL(
            """CREATE TABLE products (
                id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL
            )"""
        )
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // النسخة الأولى: أي تغيير في الشكل يبقى ترقية حقيقية بتحافظ على البيانات، مش مسح.
    }

    // ---------------------------------------------------------------- استيراد

    data class ImportStats(
        val tables: Int,
        val rows: Int,
        val invoices: Int,
        val items: Int,
        val payments: Int,
        val ms: Long,
        val dbBytes: Long,
    )

    /** يقرا ملف `.json.gz` بنفس صيغة البرنامج الحالي ويحمّله في القاعدة. */
    fun importBackup(input: InputStream, onProgress: (String) -> Unit = {}): ImportStats {
        val started = System.currentTimeMillis()
        val db = writableDatabase
        var tables = 0
        var rows = 0
        var invoices = 0
        var items = 0
        var payments = 0
        val order = ArrayList<String>()

        db.beginTransaction()
        try {
            db.delete("rows", null, null)
            db.delete("invoices", null, null)
            db.delete("invoice_items", null, null)
            db.delete("parties", null, null)
            db.delete("payments", null, null)
            db.delete("products", null, null)
            db.delete("meta", null, null)

            GZIPInputStream(input, 1 shl 16).use { gz ->
                JsonReader(InputStreamReader(gz, Charsets.UTF_8)).use { r ->
                    r.beginObject()
                    while (r.hasNext()) {
                        val name = r.nextName()
                        if (name == "_meta" || name == "_pending") {
                            val obj = readValue(r)
                            putMeta(name, obj.toString())
                            continue
                        }
                        order.add(name)
                        tables++
                        r.beginArray()
                        var seq = 0
                        while (r.hasNext()) {
                            val row = readObject(r)
                            storeRow(db, name, seq, row)
                            seq++
                            rows++
                            when (name) {
                                "invoices" -> invoices++
                                "invoice_items" -> items++
                                "payments" -> payments++
                            }
                        }
                        r.endArray()
                        onProgress("$name: $seq")
                    }
                    r.endObject()
                }
            }
            putMeta("table_order", JSONArray(order).toString())
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }

        return ImportStats(
            tables = tables, rows = rows, invoices = invoices, items = items,
            payments = payments, ms = System.currentTimeMillis() - started, dbBytes = dbBytes(),
        )
    }

    private fun storeRow(db: SQLiteDatabase, table: String, seq: Int, row: JSONObject) {
        val json = row.toString()
        val id = row.optString("id", "").ifEmpty { null }
        db.execSQL(
            "INSERT OR REPLACE INTO rows(tbl, seq, id, json) VALUES(?,?,?,?)",
            arrayOf(table, seq, id, json),
        )
        when (table) {
            "invoices" -> projectInvoice(db, row, id)
            "invoice_items" -> projectItem(db, row, id)
            "customers" -> projectParty(db, row, id, "customer")
            "suppliers" -> projectParty(db, row, id, "supplier")
            "payments" -> projectPayment(db, row, id)
            "products" -> projectProduct(db, row, id)
        }
    }

    private fun projectInvoice(db: SQLiteDatabase, row: JSONObject, id: String?) {
        if (id == null) return
        val createdAt = str(row, "created_at")
        val cv = ContentValues().apply {
            put("id", id)
            put("number", str(row, "number"))
            put("number_tail", numberTail(str(row, "number")))
            put("type", str(row, "invoice_type"))
            put("party_id", str(row, "party_id"))
            put("party_name", str(row, "party_name"))
            put("total", num(row, "total"))
            put("paid", num(row, "paid_amount"))
            put("created_at", createdAt)
            put("cairo_day", cairoDay(createdAt))
            put("cairo_month", cairoDay(createdAt).take(7))
        }
        db.insertWithOnConflict("invoices", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun projectItem(db: SQLiteDatabase, row: JSONObject, id: String?) {
        if (id == null) return
        val cv = ContentValues().apply {
            put("id", id)
            put("invoice_id", str(row, "invoice_id"))
            put("product_id", str(row, "product_id"))
            put("product_name", str(row, "product_name"))
            put("unit", str(row, "unit"))
            put("qty", num(row, "qty"))
            put("price", num(row, "price"))
            put("total", num(row, "total"))
            put("unit_cost", num(row, "unit_cost"))
        }
        db.insertWithOnConflict("invoice_items", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun projectParty(db: SQLiteDatabase, row: JSONObject, id: String?, kind: String) {
        if (id == null) return
        val cv = ContentValues().apply {
            put("id", id)
            put("kind", kind)
            put("name", str(row, "name"))
            put("phone", str(row, "phone"))
            put("opening_balance", num(row, "opening_balance"))
        }
        db.insertWithOnConflict("parties", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun projectPayment(db: SQLiteDatabase, row: JSONObject, id: String?) {
        if (id == null) return
        val at = str(row, "created_at")
        val cv = ContentValues().apply {
            put("id", id)
            put("party_type", str(row, "party_type"))
            put("party_id", str(row, "party_id"))
            put("amount", num(row, "amount"))
            put("method", str(row, "method"))
            put("created_at", at)
            put("invoice_id", str(row, "invoice_id"))
            put("cairo_day", cairoDay(at))
        }
        db.insertWithOnConflict("payments", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun projectProduct(db: SQLiteDatabase, row: JSONObject, id: String?) {
        if (id == null) return
        val cv = ContentValues().apply {
            put("id", id)
            put("name", str(row, "name"))
            put("code", str(row, "code"))
            put("qty", num(row, "qty"))
            put("sale_price", num(row, "sale_price"))
            put("cost_price", num(row, "cost_price"))
        }
        db.insertWithOnConflict("products", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    // ---------------------------------------------------------------- تصدير

    /**
     * يكتب ملف `.json.gz` بنفس صيغة البرنامج: نفس الجداول، نفس الصفوف بالحرف (مخزّنة من الاستيراد)،
     * ونفس `_meta` و`_pending`. يعني الملف يطلع ويدخل بين النسختين من غير فقد.
     */
    fun exportBackup(out: OutputStream): Long {
        val db = readableDatabase
        val started = System.currentTimeMillis()
        val order = try {
            JSONArray(meta("table_order") ?: "[]").let { arr -> (0 until arr.length()).map { arr.getString(it) } }
        } catch (e: Exception) {
            emptyList<String>()
        }
        GZIPOutputStream(out, 1 shl 16).bufferedWriter(Charsets.UTF_8).use { w ->
            w.write("{")
            var first = true
            for (t in order) {
                if (!first) w.write(",")
                first = false
                w.write(JSONObject.quote(t))
                w.write(":[")
                db.rawQuery("SELECT json FROM rows WHERE tbl = ? ORDER BY seq", arrayOf(t)).use { c ->
                    var firstRow = true
                    while (c.moveToNext()) {
                        if (!firstRow) w.write(",")
                        firstRow = false
                        w.write(c.getString(0))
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

    // ---------------------------------------------------------------- قراءة

    data class InvoiceRow(
        val id: String,
        val number: String,
        val partyName: String,
        val total: Double,
        val createdAt: String,
        val type: String,
    )

    fun hasData(): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM invoices LIMIT 1", null).use { it.moveToFirst() }

    fun countInvoices(): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM invoices", null).use { c ->
            if (c.moveToFirst()) c.getInt(0) else 0
        }

    /** صفحة من القايمة: الأحدث فوق — نفس ترتيب `compareNewest` في البرنامج الحالي. */
    fun pageInvoices(offset: Int, limit: Int, query: String? = null): List<InvoiceRow> {
        val q = query?.trim().orEmpty()
        val sql: String
        val args: Array<String>
        if (q.isEmpty()) {
            sql = "SELECT id, number, party_name, total, created_at, type FROM invoices " +
                "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?"
            args = arrayOf(limit.toString(), offset.toString())
        } else {
            sql = "SELECT id, number, party_name, total, created_at, type FROM invoices " +
                "WHERE number LIKE ? OR party_name LIKE ? " +
                "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?"
            args = arrayOf("%$q%", "%$q%", limit.toString(), offset.toString())
        }
        val out = ArrayList<InvoiceRow>(limit)
        readableDatabase.rawQuery(sql, args).use { c ->
            while (c.moveToNext()) {
                out.add(
                    InvoiceRow(
                        id = c.getString(0) ?: "",
                        number = c.getString(1) ?: "",
                        partyName = c.getString(2) ?: "",
                        total = c.getDouble(3),
                        createdAt = c.getString(4) ?: "",
                        type = c.getString(5) ?: "",
                    )
                )
            }
        }
        return out
    }

    fun invoiceJson(id: String): String? =
        readableDatabase.rawQuery("SELECT json FROM rows WHERE tbl = 'invoices' AND id = ? LIMIT 1", arrayOf(id))
            .use { c -> if (c.moveToFirst()) c.getString(0) else null }

    fun invoiceLines(invoiceId: String): List<String> {
        val out = ArrayList<String>()
        readableDatabase.rawQuery(
            "SELECT product_name, qty, price, total FROM invoice_items WHERE invoice_id = ? ORDER BY rowid",
            arrayOf(invoiceId),
        ).use { c ->
            while (c.moveToNext()) {
                val name = c.getString(0) ?: ""
                val qty = c.getDouble(1)
                val price = c.getDouble(2)
                val total = c.getDouble(3)
                out.add("$name × ${fmt(qty)} × ${fmt(price)} = ${fmt(total)}")
            }
        }
        return out
    }

    fun dbBytes(): Long = try {
        File(appContext.getDatabasePath(DB_NAME)).length()
    } catch (e: Exception) {
        0L
    }

    // ---------------------------------------------------------------- أدوات

    private fun meta(key: String): String? =
        readableDatabase.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    private fun putMeta(key: String, value: String) {
        writableDatabase.execSQL("INSERT OR REPLACE INTO meta(key, value) VALUES(?,?)", arrayOf(key, value))
    }

    private fun str(row: JSONObject, key: String): String? {
        if (!row.has(key) || row.isNull(key)) return null
        return row.optString(key, null)
    }

    private fun num(row: JSONObject, key: String): Double {
        if (!row.has(key) || row.isNull(key)) return 0.0
        return row.optDouble(key, 0.0)
    }

    private fun readObject(r: JsonReader): JSONObject {
        val obj = JSONObject()
        r.beginObject()
        while (r.hasNext()) {
            val name = r.nextName()
            val v = readValue(r)
            obj.put(name, v)
        }
        r.endObject()
        return obj
    }

    private fun readValue(r: JsonReader): Any {
        return when (r.peek()) {
            android.util.JsonToken.BEGIN_OBJECT -> readObject(r)
            android.util.JsonToken.BEGIN_ARRAY -> {
                val arr = JSONArray()
                r.beginArray()
                while (r.hasNext()) arr.put(readValue(r))
                r.endArray()
                arr
            }
            android.util.JsonToken.STRING -> r.nextString()
            android.util.JsonToken.NUMBER -> {
                val s = r.nextString()
                s.toLongOrNull() ?: s.toDoubleOrNull() ?: s
            }
            android.util.JsonToken.BOOLEAN -> r.nextBoolean()
            else -> {
                r.nextNull()
                JSONObject.NULL
            }
        }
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
                    LocalDateTime.parse(s.replace(' ', 'T')).atZone(BackupDb.CAIRO).toInstant()
                }
            }
        }
        instant.atZone(BackupDb.CAIRO).toLocalDate().toString()
    } catch (e: Exception) {
        ""
    }
}

fun fmt(v: Double): String {
    val rounded = Math.round(v * 100.0) / 100.0
    return if (rounded == Math.floor(rounded)) rounded.toLong().toString() else rounded.toString()
}
