package com.almandoub.nativeapp

import org.json.JSONObject
import java.time.Instant

/**
 * **الزيارات** — زيارة لعميل: التاريخ، الملاحظات، الموقع (اختياري)، والهدف.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **الزيارة مش فاتورة**: مش بتلمس رصيد ولا مخزون، وبس بتتسجّل.
 * - **التاريخ هو وقت الزيارة**: بيتخزّن ISO زي الويب، واليوم المحسوب بالتقويم المصري
 *   (زيارة ١٢:٣٠ بعد نص الليل تخص اليوم اللي بدأ).
 * - **أوفلاين بالكامل**، والصف بيتكتب في `chunks` بنفس شكل الويب (`customer_visits`).
 */
class VisitStore(sql: Sql, private val store: BackupStore) : RowFile(sql, store) {

    companion object {
        const val TABLE = "customer_visits"
        private const val SIG = "visits_sig"
    }

    data class Draft(
        val customerId: String,
        val customerName: String,
        val note: String? = null,
        val purpose: String? = null,
        val visitedAt: String,
        val lat: Double? = null,
        val lon: Double? = null,
        val by: String? = null,
    )

    data class Visit(
        val id: String,
        val customerId: String?,
        val customerName: String,
        val note: String?,
        val purpose: String?,
        val visitedAt: String,
        val day: String,
        val lat: Double?,
        val lon: Double?,
        val by: String?,
    ) {
        val hasLocation: Boolean get() = lat != null && lon != null
    }

    init {
        ensureSchema()
    }

    private fun ensureSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS customer_visits (
                id TEXT PRIMARY KEY, customer_id TEXT, customer_name TEXT, note TEXT, purpose TEXT,
                visited_at TEXT, cairo_day TEXT, lat REAL, lon REAL, created_by TEXT, created_ms INTEGER,
                company_id TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_visit_day ON customer_visits(visited_at DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_visit_customer ON customer_visits(customer_id)")
        // **عمود الشركة**: الجدول بيتعمل هنا، فالقاعدة القديمة كانت بتفضل من غيره.
        try { sql.exec("ALTER TABLE customer_visits ADD COLUMN company_id TEXT DEFAULT 'main'") } catch (ignored: Throwable) {}

        // **الصفوف اللي اتكتبت قبل العمود**: بتاخد الشركة الأولى مرة واحدة (علامة `company_stamp_visits`) —
        // من غيرها تفضل يتيمة ومش بتظهر في أي شركة.
        if (meta("company_stamp_visits") != "1") {
            try {
                sql.exec("UPDATE customer_visits SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''", listOf(DEFAULT_COMPANY_ID))
                putMeta("company_stamp_visits", "1")
            } catch (ignored: Throwable) {}
        }
        ensureTableOrder(TABLE)
        syncProjection()
    }

    /**
     * **إعادة بناء جدول القراءة من الملف** لو صفوف `chunks` اتغيّرت (استيراد · استعادة).
     * عام عشان `BackupStore` بيناديها مع فتح القاعدة والاستيراد، مش بس لما الشاشة تتفتح —
     * العدّاد والنسخة الاحتياطية بيقروا الجدول ده.
     */
    fun sync() {
        syncProjection()
    }

    private fun syncProjection() {
        val sig = chunkSignature(TABLE)
        if (meta(SIG) == sig) return
        sql.transaction {
            sql.exec("DELETE FROM customer_visits")
            for (row in rowsOf(TABLE)) project(row)
            putMeta(SIG, sig)
        }
    }

    private fun project(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val at = str(row, "visited_at") ?: str(row, "created_at").orEmpty()
        sql.exec(
            """INSERT OR REPLACE INTO customer_visits(id, customer_id, customer_name, note, purpose,
                    visited_at, cairo_day, lat, lon, created_by, created_ms, company_id)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            listOf(
                id, str(row, "customer_id"), str(row, "customer_name").orEmpty(), str(row, "note"),
                str(row, "purpose"), at, dayOf(at),
                row.optDouble("lat", Double.NaN).let { if (it.isNaN()) null else it },
                row.optDouble("lon", Double.NaN).let { if (it.isNaN()) null else it },
                str(row, "created_by"), msOf(at), companyOf(row),
            ),
        )
    }


    /** **شركة الصف**: اللي جاية مع الملف لو موجودة، وإلا الشركة النشطة (قرار مينا ١ يناير ٢٠٢٧). */
    private fun companyOf(row: JSONObject): String = str(row, "company_id") ?: store.companyId()

    private fun msOf(at: String): Long? = try {
        if (at.isBlank()) null else Instant.parse(at).toEpochMilli()
    } catch (e: Exception) {
        null
    }

    // ===================== الحفظ =====================

    fun save(draft: Draft, id: String = java.util.UUID.randomUUID().toString()): String? {
        if (draft.customerId.isBlank() && draft.customerName.isBlank()) return "اختار العميل"
        if (draft.visitedAt.isBlank()) return "اختار تاريخ الزيارة"
        val o = JSONObject()
        o.put("id", id)
        o.put("customer_id", if (draft.customerId.isBlank()) JSONObject.NULL else draft.customerId)
        o.put("customer_name", draft.customerName)
        o.put("note", draft.note ?: JSONObject.NULL)
        o.put("purpose", draft.purpose ?: JSONObject.NULL)
        o.put("visited_at", draft.visitedAt)
        o.put("lat", draft.lat ?: JSONObject.NULL)
        o.put("lon", draft.lon ?: JSONObject.NULL)
        o.put("created_by", draft.by ?: "native")
        o.put("created_at", draft.visitedAt)
        o.put("company_id", store.companyId())
        sql.transaction {
            writeRow(TABLE, id, o)
            project(o)
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    fun update(id: String, draft: Draft): String? {
        if (draft.visitedAt.isBlank()) return "اختار تاريخ الزيارة"
        // **نفس فحص `save`** (عيب ٢٤): زيارة ما تتفضّاش باسم عميل فاضي — كانت `save` بتمنع
        // و`update` مش بتمنع، فالتعديل كان بيمسح اسم العميل من زيارة موجودة.
        if (draft.customerId.isBlank() && draft.customerName.isBlank()) return "اختار العميل"
        val old = sql.query("SELECT COALESCE(created_by,'') FROM customer_visits WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull() ?: return "الزيارة مش موجودة"
        val o = JSONObject()
        o.put("id", id)
        o.put("customer_id", if (draft.customerId.isBlank()) JSONObject.NULL else draft.customerId)
        o.put("customer_name", draft.customerName)
        o.put("note", draft.note ?: JSONObject.NULL)
        o.put("purpose", draft.purpose ?: JSONObject.NULL)
        o.put("visited_at", draft.visitedAt)
        o.put("lat", draft.lat ?: JSONObject.NULL)
        o.put("lon", draft.lon ?: JSONObject.NULL)
        o.put("created_by", draft.by ?: (old[0] as? String)?.ifBlank { null } ?: "native")
        o.put("created_at", draft.visitedAt)
        o.put("company_id", store.companyId())
        sql.transaction {
            writeRow(TABLE, id, o)
            project(o)
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    fun delete(id: String): Boolean {
        if (sql.query("SELECT 1 FROM customer_visits WHERE id = ? LIMIT 1", listOf(id)).isEmpty()) return false
        sql.transaction {
            deleteRow(TABLE, id)
            sql.exec("DELETE FROM customer_visits WHERE id = ?", listOf(id))
            putMeta(SIG, chunkSignature(TABLE))
        }
        return true
    }

    // ===================== القراءة =====================

    private val COLUMNS =
        "id, customer_id, COALESCE(customer_name,''), note, purpose, COALESCE(visited_at,''), " +
            "COALESCE(cairo_day,''), lat, lon, created_by"

    private fun row(r: List<Any?>): Visit = Visit(
        id = r[0] as? String ?: "",
        customerId = r[1] as? String,
        customerName = r[2] as? String ?: "",
        note = r[3] as? String,
        purpose = r[4] as? String,
        visitedAt = r[5] as? String ?: "",
        day = r[6] as? String ?: "",
        lat = (r[7] as? Number)?.toDouble(),
        lon = (r[8] as? Number)?.toDouble(),
        by = r[9] as? String,
    )

    /**
     * **الأحدث أول**، مع فلترة بالعميل والمندوب والتاريخ.
     * `from` و`to` باليوم (`YYYY-MM-DD`) — شاملين الطرفين.
     */
    fun page(
        customerId: String? = null,
        by: String? = null,
        from: String? = null,
        to: String? = null,
        query: String? = null,
        offset: Int = 0,
        limit: Int = 50,
    ): List<Visit> {
        val (w, args) = where(customerId, by, from, to, query)
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT $COLUMNS FROM customer_visits WHERE $w ORDER BY visited_at DESC, id DESC LIMIT ? OFFSET ?",
            args,
        ).map { row(it) }
    }

    fun count(
        customerId: String? = null,
        by: String? = null,
        from: String? = null,
        to: String? = null,
        query: String? = null,
    ): Int {
        val (w, args) = where(customerId, by, from, to, query)
        return (sql.query("SELECT COUNT(*) FROM customer_visits WHERE $w", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }


    /**
     * **شرط الشركة النشطة**: `company_id = ? OR company_id IS NULL`.
     *
     * الصف اللي لسه ما اتختمش بيتعرض بدل ما يختفي — مينا شغال بشركة واحدة، وصف قديم مختفي =
     * شيك أو عهدة ضايعة. لما كل الصفوف تتختم، الشرط يتشال من هنا في مكان واحد.
     */
    private fun companyClause(alias: String = ""): String {
        val col = if (alias.isEmpty()) "company_id" else alias + ".company_id"
        val id = store.companyId().replace("'", "''")
        return "(" + col + " = '" + id + "' OR " + col + " IS NULL)"
    }

    private fun where(
        customerId: String?,
        by: String?,
        from: String?,
        to: String?,
        query: String?,
    ): Pair<String, MutableList<Any?>> {
        val w = StringBuilder("1=1 AND " + companyClause())
        val args = ArrayList<Any?>()
        if (!customerId.isNullOrBlank()) {
            w.append(" AND customer_id = ?")
            args.add(customerId)
        }
        if (!by.isNullOrBlank()) {
            w.append(" AND created_by = ?")
            args.add(by)
        }
        if (!from.isNullOrBlank()) {
            w.append(" AND COALESCE(cairo_day,'') >= ?")
            args.add(from)
        }
        if (!to.isNullOrBlank()) {
            w.append(" AND COALESCE(cairo_day,'') <= ?")
            args.add(to)
        }
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(customer_name,'') LIKE ? OR COALESCE(note,'') LIKE ? OR COALESCE(purpose,'') LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like)
        }
        return w.toString() to args
    }

    fun get(id: String): Visit? =
        sql.query("SELECT $COLUMNS FROM customer_visits WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()?.let { row(it) }

    /** عدد الزيارات في اليوم — للرئيسية والشاشة. */
    fun countOn(day: String): Int =
        (sql.query("SELECT COUNT(*) FROM customer_visits WHERE cairo_day = ? AND " + companyClause(), listOf(day))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
}
