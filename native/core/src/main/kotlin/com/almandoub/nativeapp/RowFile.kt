package com.almandoub.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * **أساس الجداول اللي صفوفها الحقيقية في الملف** (`chunks`) وجدول قراءة سريع جانبها.
 *
 * نفس فكرة `DocStore`: الصف بيتكتب في `chunks` بنفس شكل الويب (فيطلع في النسخة الاحتياطية
 * ويرجع منها زي ما هو)، وجدول العرض بيتحدّث معاه عشان الشاشة تقرا في لمحة.
 *
 * كل حاجة هنا **إضافية**: `CREATE TABLE IF NOT EXISTS` وجداول جديدة — مفيش `DROP` ولا
 * تعديل على أي صف موجود، ومفيش لمس لأي رقم محسوب (`computeDerived` ومشتقاته).
 */
open class RowFile(protected val sql: Sql, private val orderStore: BackupStore? = null) {

    // ===================== الملف =====================

    protected fun meta(key: String): String? =
        sql.query("SELECT value FROM meta WHERE key = ?", listOf(key)).firstOrNull()?.get(0) as? String

    protected fun putMeta(key: String, value: String) {
        sql.exec("INSERT OR REPLACE INTO meta(key, value) VALUES(?,?)", listOf(key, value))
    }

    protected fun readChunk(blob: ByteArray): MutableList<JSONObject> {
        val text = GZIPInputStream(blob.inputStream(), 1 shl 15).reader(Charsets.UTF_8).readText()
        if (text.isBlank()) return ArrayList()
        val arr = JSONArray("[" + text + "]")
        val out = ArrayList<JSONObject>(arr.length())
        for (i in 0 until arr.length()) out.add(arr.getJSONObject(i))
        return out
    }

    private fun blobOf(rows: List<JSONObject>): ByteArray {
        val bytes = rows.joinToString(",") { it.toString() }.toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        return out.toByteArray()
    }

    protected fun rowsOf(tbl: String): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        for (r in sql.query("SELECT data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val blob = r[0] as? ByteArray ?: continue
            out.addAll(readChunk(blob))
        }
        return out
    }

    protected fun appendRow(tbl: String, row: JSONObject) {
        val seq = ((sql.query("SELECT COALESCE(MAX(seq), -1) FROM chunks WHERE tbl = ?", listOf(tbl))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: -1) + 1
        val out = blobOf(listOf(row))
        sql.exec("INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)", listOf(tbl, seq, 1, out))
    }

    private fun replaceChunk(tbl: String, seq: Int, rows: List<JSONObject>) {
        if (rows.isEmpty()) {
            sql.exec("DELETE FROM chunks WHERE tbl = ? AND seq = ?", listOf(tbl, seq))
            return
        }
        sql.exec(
            "UPDATE chunks SET data = ?, rows = ? WHERE tbl = ? AND seq = ?",
            listOf(blobOf(rows), rows.size, tbl, seq),
        )
    }

    /** كتابة صف: بيستبدل صف بنفس المعرّف في مكانه، وإلا بيضيفه في الآخر. */
    protected fun writeRow(tbl: String, id: String, row: JSONObject) {
        ensureTableOrder(tbl)
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val chunk = readChunk(r[1] as? ByteArray ?: continue)
            val idx = chunk.indexOfFirst { it.optString("id") == id }
            if (idx < 0) continue
            chunk[idx] = row
            replaceChunk(tbl, seq, chunk)
            return
        }
        appendRow(tbl, row)
    }

    protected fun deleteRow(tbl: String, id: String) {
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val chunk = readChunk(r[1] as? ByteArray ?: continue)
            if (chunk.none { it.optString("id") == id }) continue
            replaceChunk(tbl, seq, chunk.filter { it.optString("id") != id })
            return
        }
    }

    /**
     * **الجدول لازم يكون في ترتيب ملف النسخة الاحتياطية**: التصدير بيمشي على `table_order`،
     * فجدول مش فيه بيتكتب في القاعدة ويغيب عن الملف.
     */
    protected fun ensureTableOrder(vararg tables: String) {
        // **الترتيب من `BackupStore` نفسه**: القاعدة اللي لسه ما استوردتش ملف بتبدأ بترتيبها
        // الافتراضي، ولو بنينا ترتيب جديد من الصفر هنا الجداول القديمة كانت هتغيب عن التصدير.
        if (orderStore != null) {
            orderStore.ensureTablesInExportOrder(*tables)
            return
        }
        val raw = meta("table_order") ?: return
        val order = try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { arr.getString(it) }.toMutableList()
        } catch (e: Exception) {
            return
        }
        var changed = false
        for (t in tables) if (!order.contains(t)) {
            order.add(t)
            changed = true
        }
        if (changed) putMeta("table_order", JSONArray(order).toString())
    }

    /** بصمة صفوف الجداول: لو الاستيراد أو الاستعادة غيّرها، جداول العرض تتبني تاني. */
    protected fun chunkSignature(vararg tables: String): String = tables.joinToString("|") { t ->
        val r = sql.query(
            "SELECT COUNT(*), COALESCE(MAX(seq),-1), COALESCE(SUM(rows),0) FROM chunks WHERE tbl = ?",
            listOf(t),
        ).firstOrNull()
        t + ":" + (r?.get(0) ?: 0) + ":" + (r?.get(1) ?: 0) + ":" + (r?.get(2) ?: 0)
    }

    // ===================== أدوات =====================

    protected fun str(row: JSONObject, key: String): String? {
        if (!row.has(key) || row.isNull(key)) return null
        return row.optString(key, null)?.takeIf { it.isNotBlank() }
    }

    protected fun num(row: JSONObject, key: String): Double =
        row.optDouble(key, 0.0).let { if (it.isNaN()) 0.0 else it }

    protected fun dayOf(iso: String?): String = cairoDay(iso)

    /** الأحدث الأول: الوقت بالملي لو موجود، وإلا النص، وإلا المعرّف. */
    protected fun newestFirst(created: String?, ms: Long?): Long = ms ?: 0L
}
