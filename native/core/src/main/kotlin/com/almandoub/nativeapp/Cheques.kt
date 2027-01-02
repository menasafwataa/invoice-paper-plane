package com.almandoub.nativeapp

import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * **الشيكات** — قايمة · إضافة · تعديل · حالة (معلق · محصّل · مرتجع · ملغي) · استحقاق · طرف ·
 * مبلغ · رقم الشيك · البنك · تنبيه المتأخر · وتحويل الشيك لسند قبض لما يتحصّل.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **الشيك مش فلوس لحد ما يتحصّل**: وهو معلّق أو مرتجع أو ملغي **مش** بيلمس رصيد العميل.
 *   التحصيل بيكتب سند قبض (`payments`) بالطريقة «شيك»، والسند هو اللي بيحرّك الرصيد.
 * - **الارتجاع بيمسح السند**: الشيك اللي رجع من البنك فلوسه بتتشال من حساب العميل معاه،
 *   مش بيفضل السند شغّال والشيك بيقول حاجة تانية.
 * - **أوفلاين بالكامل**: مفيش سيرفر ولا شاشة تحميل. كل حاجة على الجهاز.
 * - **النسخة الاحتياطية**: الصف بيتكتب في `chunks` بنفس شكل الويب (`cheques`).
 */
class ChequeStore(sql: Sql, private val store: BackupStore) : RowFile(sql, store) {

    companion object {
        const val TABLE = "cheques"
        private const val SIG = "cheques_sig"
        const val PENDING = "pending"
        const val COLLECTED = "collected"
        const val RETURNED = "returned"
        const val CANCELLED = "cancelled"
        const val DAY_MS = 86_400_000L
        val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")
    }

    data class Draft(
        val customerId: String,
        val customerName: String,
        val amount: Double,
        val number: String? = null,
        val bank: String? = null,
        val dueDate: String,
        val notes: String? = null,
    )

    data class Cheque(
        val id: String,
        val customerId: String?,
        val customerName: String,
        val amount: Double,
        val number: String?,
        val bank: String?,
        val dueDate: String,
        val status: String,
        val collectedAt: String?,
        val returnedAt: String?,
        val paymentId: String?,
        val notes: String?,
        val createdAt: String,
        /** كام يوم فاتوا على الاستحقاق — للشيك المعلّق بس. */
        val daysLate: Int,
    ) {
        val pending: Boolean get() = status == PENDING
        val overdue: Boolean get() = pending && daysLate > 0
        val statusLabel: String
            get() = when (status) {
                "collected" -> "محصّل"
                "returned" -> "مرتجع"
                "cancelled" -> "ملغي"
                else -> "معلق"
            }
    }

    /** ملخّص فوق القايمة: المعلّق · المتأخر · المحصّل الشهر ده · عدد كل حالة. */
    data class Summary(
        val pending: Double,
        val pendingCount: Int,
        val overdue: Double,
        val overdueCount: Int,
        val collectedThisMonth: Double,
        val counts: Map<String, Int>,
    )

    init {
        ensureSchema()
    }

    private fun ensureSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS cheques (
                id TEXT PRIMARY KEY, customer_id TEXT, customer_name TEXT, amount REAL,
                cheque_number TEXT, bank TEXT, due_date TEXT, status TEXT,
                collected_at TEXT, returned_at TEXT, payment_id TEXT, notes TEXT,
                created_at TEXT, cairo_day TEXT, due_ms INTEGER, created_ms INTEGER,
                company_id TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_cheque_due ON cheques(status, due_date)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_cheque_day ON cheques(created_at DESC)")
        // **عمود الشركة**: الجدول ده بيتعمل هنا مش في `BackupStore`، فالقاعدة القديمة كانت
        // بتفضل من غير العمود (الـALTER اللي هناك بيشتغل بس لو الجدول موجود ساعتها).
        try { sql.exec("ALTER TABLE cheques ADD COLUMN company_id TEXT DEFAULT 'main'") } catch (ignored: Throwable) {}

        // **الصفوف اللي اتكتبت قبل العمود**: بتاخد الشركة الأولى مرة واحدة (علامة `company_stamp_cheques`) —
        // من غيرها تفضل يتيمة ومش بتظهر في أي شركة.
        if (meta("company_stamp_cheques") != "1") {
            try {
                sql.exec("UPDATE cheques SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''", listOf(DEFAULT_COMPANY_ID))
                putMeta("company_stamp_cheques", "1")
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
            sql.exec("DELETE FROM cheques")
            for (row in rowsOf(TABLE)) project(row)
            putMeta(SIG, sig)
        }
    }

    private fun project(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val due = str(row, "due_date").orEmpty()
        sql.exec(
            """INSERT OR REPLACE INTO cheques(id, customer_id, customer_name, amount, cheque_number, bank,
                    due_date, status, collected_at, returned_at, payment_id, notes, created_at, cairo_day, due_ms, created_ms, company_id)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            listOf(
                id, str(row, "customer_id"), str(row, "customer_name").orEmpty(), num(row, "amount"),
                str(row, "cheque_number"), str(row, "bank"), due,
                str(row, "status") ?: PENDING, str(row, "collected_at"), str(row, "returned_at"),
                str(row, "payment_id"), str(row, "notes"), str(row, "created_at").orEmpty(),
                dayOf(str(row, "created_at")), dueMs(due), createdMs(row), companyOf(row),
            ),
        )
    }

    private fun dueMs(due: String): Long? = try {
        if (due.isBlank()) null else LocalDate.parse(due).atStartOfDay(CAIRO).toInstant().toEpochMilli()
    } catch (e: Exception) {
        null
    }

    private fun createdMs(row: JSONObject): Long? {
        val at = str(row, "created_at") ?: return null
        return try { Instant.parse(at).toEpochMilli() } catch (e: Exception) { null }
    }

    private fun rowJson(id: String, draft: Draft, at: String): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("customer_id", draft.customerId)
        o.put("customer_name", draft.customerName)
        o.put("amount", Money.round2(draft.amount))
        o.put("cheque_number", draft.number ?: JSONObject.NULL)
        o.put("bank", draft.bank ?: JSONObject.NULL)
        o.put("due_date", draft.dueDate)
        o.put("notes", draft.notes ?: JSONObject.NULL)
        o.put("status", PENDING)
        o.put("collected_at", JSONObject.NULL)
        o.put("returned_at", JSONObject.NULL)
        o.put("payment_id", JSONObject.NULL)
        o.put("created_at", at)
        o.put("created_by", "native")
        o.put("company_id", store.companyId())
        return o
    }

    /** **شركة الصف**: اللي جاية مع الملف لو موجودة، وإلا الشركة النشطة (قرار مينا ١ يناير ٢٠٢٧). */
    private fun companyOf(row: JSONObject): String = str(row, "company_id") ?: store.companyId()


    // ===================== الحفظ والتعديل =====================

    /** شيك جديد. بيرجع رسالة الخطأ، أو `null` لو اتسجل. */
    fun save(draft: Draft, id: String = java.util.UUID.randomUUID().toString()): String? {
        if (draft.customerId.isBlank()) return "اختار العميل"
        if (!(draft.amount > 0)) return "اكتب مبلغ صحيح"
        if (draft.dueDate.isBlank()) return "اختار تاريخ الاستحقاق"
        val existing = get(id)
        if (existing == null) {
            sql.transaction {
                writeRow(TABLE, id, rowJson(id, draft, Instant.now().toString()))
                project(rowsOf(TABLE).lastOrNull { it.optString("id") == id } ?: return@transaction)
                putMeta(SIG, chunkSignature(TABLE))
            }
            return null
        }
        // **المحصّل بيتعدّل بس بعد ما يرجع**: تعديل مبلغ شيك محصّل لازم يحرّك السند معاه،
        // والحركة دي مش بتتعمل في الخلف — بنقولها صريح بدل ما نحفظ نص تعديل.
        if (existing.status == COLLECTED) return "الشيك محصّل — ارجعه الأول لو عايز تعدّل"
        sql.transaction {
            for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(TABLE))) {
                val seq = (r[0] as? Number)?.toInt() ?: continue
                val chunk = readChunk(r[1] as? ByteArray ?: continue)
                val idx = chunk.indexOfFirst { it.optString("id") == id }
                if (idx < 0) continue
                val old = chunk[idx]
                val o = rowJson(id, draft, str(old, "created_at") ?: Instant.now().toString())
                // الحالة اللي اتغيّرت بمستند تاني (ارتجاع/إلغاء) بتفضل زي ما هي.
                o.put("status", str(old, "status") ?: PENDING)
                o.put("returned_at", str(old, "returned_at") ?: JSONObject.NULL)
                chunk[idx] = o
                writeChunk(TABLE, seq, chunk)
                break
            }
            project(rowsOf(TABLE).firstOrNull { it.optString("id") == id } ?: return@transaction)
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    private fun writeChunk(tbl: String, seq: Int, rows: List<JSONObject>) {
        val bytes = rows.joinToString(",") { it.toString() }.toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        java.util.zip.GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        sql.exec("UPDATE chunks SET data = ?, rows = ? WHERE tbl = ? AND seq = ?", listOf(out.toByteArray(), rows.size, tbl, seq))
    }

    /** تحديث حقول الحالة على الصف في الملف وفي جدول العرض. */
    private fun setStatus(id: String, fields: Map<String, Any?>) {
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(TABLE))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val chunk = readChunk(r[1] as? ByteArray ?: continue)
            val idx = chunk.indexOfFirst { it.optString("id") == id }
            if (idx < 0) continue
            val o = chunk[idx]
            for ((k, v) in fields) o.put(k, v ?: JSONObject.NULL)
            chunk[idx] = o
            writeChunk(TABLE, seq, chunk)
            break
        }
        rowsOf(TABLE).firstOrNull { it.optString("id") == id }?.let { project(it) }
        putMeta(SIG, chunkSignature(TABLE))
    }

    /**
     * **تحصيل الشيك**: بيكتب سند قبض على العميل بنفس المبلغ ويربطه بالشيك.
     * الشيك المعلّق بس هو اللي بيتحصّل، والتحصيل مرة واحدة.
     */
    fun collect(id: String, at: String = Instant.now().toString()): String? {
        val c = get(id) ?: return "الشيك مش موجود"
        if (c.status == COLLECTED) return "الشيك محصّل خلاص"
        if (c.status == CANCELLED) return "الشيك ملغي — مش بيتحصّل"
        if (c.customerId.isNullOrBlank()) return "الشيك مالوش عميل — مش ينفع يتحصّل"
        val paymentId = java.util.UUID.randomUUID().toString()
        // **الشيك على عميل مش موجود** (عيب ٢٣): `saveVoucher` بقت ترفض الطرف الغائب برمي
        // `IllegalArgumentException`، والنداء ده بيتنادى من خيط الواجهة — الاستثناء كان بيقفل
        // البرنامج. هنا بنحوّله لرسالة، والفلوس ما بتتحصّلش من غير رصيد حد.
        val problem: String? = try {
            sql.transaction {
            store.saveVoucher(
                BackupStore.VoucherDraft(
                    partyType = "customer",
                    partyId = c.customerId,
                    amount = c.amount,
                    method = "cheque",
                    direction = "in",
                    createdAt = at,
                    number = null,
                ),
                paymentId,
            )
            setStatus(id, mapOf("status" to COLLECTED, "collected_at" to at, "payment_id" to paymentId))
            }
            null
        } catch (e: IllegalArgumentException) {
            e.message ?: "مش قادر أتحصّل الشيك — العميل مش موجود"
        } catch (e: Throwable) {
            "مش قادر أتحصّل الشيك دلوقتي — جرّب تاني"
        }
        return problem
    }

    /** **ارتجاع الشيك**: بيرجّع حالة الشيك وبيشيل السند اللي اتعمل بالتحصيل — الرصيد يرجع زي ما كان. */
    fun markReturned(id: String): String? {
        val c = get(id) ?: return "الشيك مش موجود"
        if (c.status == RETURNED) return "الشيك مرتجع خلاص"
        if (c.status == CANCELLED) return "الشيك ملغي — مش بيتسجل مرتجع"
        sql.transaction {
            c.paymentId?.let { store.deleteVoucher(it) }
            setStatus(
                id,
                mapOf(
                    "status" to RETURNED, "returned_at" to Instant.now().toString(),
                    "collected_at" to null, "payment_id" to null,
                ),
            )
        }
        return null
    }

    /** **إلغاء الشيك**: بيقفله من غير ما يبقى محصّل ولا مرتجع، وبيشيل أي سند كان اتعلّق بيه. */
    fun cancel(id: String): String? {
        val c = get(id) ?: return "الشيك مش موجود"
        if (c.status == CANCELLED) return null
        sql.transaction {
            c.paymentId?.let { store.deleteVoucher(it) }
            setStatus(
                id,
                mapOf(
                    "status" to CANCELLED, "collected_at" to null,
                    "payment_id" to null, "returned_at" to null,
                ),
            )
        }
        return null
    }

    /** حذف نهائي: بيشيل السند كمان لو الشيك كان محصّل. */
    fun delete(id: String): String? {
        val c = get(id) ?: return "الشيك مش موجود"
        sql.transaction {
            c.paymentId?.let { store.deleteVoucher(it) }
            deleteRow(TABLE, id)
            sql.exec("DELETE FROM cheques WHERE id = ?", listOf(id))
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    // ===================== القراءة =====================

    private fun today(): String = LocalDate.now(CAIRO).toString()

    fun daysLate(dueDate: String, today: String = today()): Int = try {
        val a = LocalDate.parse(dueDate)
        val b = LocalDate.parse(today)
        (b.toEpochDay() - a.toEpochDay()).toInt()
    } catch (e: Exception) {
        0
    }

    fun get(id: String): Cheque? = row(
        sql.query("SELECT $COLUMNS FROM cheques WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()
    )

    /** نفس الشيك بس بيوم مرجعي — للاختبار وللتقارير اللي بتسأل عن يوم معيّن. */
    fun get(id: String, today: String): Cheque? = row(
        sql.query("SELECT $COLUMNS FROM cheques WHERE id = ? LIMIT 1", listOf(id)).firstOrNull(), today
    )

    private val COLUMNS =
        "id, customer_id, COALESCE(customer_name,''), COALESCE(amount,0), cheque_number, bank, " +
            "COALESCE(due_date,''), COALESCE(status,'pending'), collected_at, returned_at, payment_id, " +
            "notes, COALESCE(created_at,'')"

    private fun row(r: List<Any?>?, today: String = today()): Cheque? {
        if (r == null) return null
        val due = r[6] as? String ?: ""
        return Cheque(
            id = r[0] as? String ?: return null,
            customerId = r[1] as? String,
            customerName = r[2] as? String ?: "",
            amount = Money.round2((r[3] as? Number)?.toDouble() ?: 0.0),
            number = r[4] as? String,
            bank = r[5] as? String,
            dueDate = due,
            status = r[7] as? String ?: PENDING,
            collectedAt = r[8] as? String,
            returnedAt = r[9] as? String,
            paymentId = r[10] as? String,
            notes = r[11] as? String,
            createdAt = r[12] as? String ?: "",
            daysLate = if ((r[7] as? String) == PENDING) daysLate(due, today) else 0,
        )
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

    private fun where(status: String?, query: String?): Pair<String, MutableList<Any?>> {
        val w = StringBuilder("1=1 AND " + companyClause())
        val args = ArrayList<Any?>()
        if (!status.isNullOrBlank() && status != "all") {
            w.append(" AND status = ?")
            args.add(status)
        }
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(customer_name,'') LIKE ? OR COALESCE(cheque_number,'') LIKE ? OR COALESCE(bank,'') LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like)
        }
        return w.toString() to args
    }

    /** الأحدث أول · المعلّق قبل المحصّل · والمتأخر قبل المستحق (المتأخر أهم من الجديد). */
    fun page(status: String? = null, query: String? = null, offset: Int = 0, limit: Int = 50): List<Cheque> {
        val (w, args) = where(status, query)
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT $COLUMNS FROM cheques WHERE $w
               ORDER BY CASE COALESCE(status,'pending') WHEN 'pending' THEN 0 WHEN 'returned' THEN 1
                        WHEN 'collected' THEN 2 ELSE 3 END,
                        CASE WHEN status = 'pending' THEN COALESCE(due_ms,0) ELSE -COALESCE(created_ms,0) END ASC,
                        COALESCE(created_ms,0) DESC, id DESC
               LIMIT ? OFFSET ?""",
            args,
        ).mapNotNull { row(it) }
    }

    fun count(status: String? = null, query: String? = null): Int {
        val (w, args) = where(status, query)
        return (sql.query("SELECT COUNT(*) FROM cheques WHERE $w", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /** عدد الشيكات المتأخرة النهاردة — للتنبيه في الرئيسية والقايمة. */
    fun overdue(today: String = today()): List<Cheque> =
        sql.query(
            """SELECT $COLUMNS FROM cheques WHERE status = 'pending' AND COALESCE(due_date,'') <> '' AND due_date < ?
               AND """ + companyClause() + """
               ORDER BY due_date ASC LIMIT 200""",
            listOf(today),
        ).mapNotNull { row(it, today) }

    fun summary(today: String = today()): Summary {
        val month = today.substring(0, 7)
        val pending = sql.query(
            "SELECT COALESCE(SUM(amount),0), COUNT(*) FROM cheques WHERE status = 'pending' AND " + companyClause(),
            emptyList<String>(),
        ).firstOrNull()
        val late = sql.query(
            "SELECT COALESCE(SUM(amount),0), COUNT(*) FROM cheques WHERE status = 'pending' AND due_date < ? AND " + companyClause(),
            listOf(today),
        ).firstOrNull()
        // **شهر القاهرة مش UTC**: التحصيل بيتحسب بالشهر اللي على الشاشة.
        val collected = sql.query(
            "SELECT COALESCE(SUM(amount),0) FROM cheques WHERE status = 'collected' AND substr(COALESCE(collected_at,''),1,7) = ? AND " + companyClause(),
            listOf(month),
        ).firstOrNull()
        val counts = sql.query("SELECT status, COUNT(*) FROM cheques WHERE " + companyClause() + " GROUP BY status", emptyList<String>())
            .associate { (it[0] as? String ?: PENDING) to ((it[1] as? Number)?.toInt() ?: 0) }
        return Summary(
            pending = Money.round2((pending?.get(0) as? Number)?.toDouble() ?: 0.0),
            pendingCount = (pending?.get(1) as? Number)?.toInt() ?: 0,
            overdue = Money.round2((late?.get(0) as? Number)?.toDouble() ?: 0.0),
            overdueCount = (late?.get(1) as? Number)?.toInt() ?: 0,
            collectedThisMonth = Money.round2((collected?.get(0) as? Number)?.toDouble() ?: 0.0),
            counts = counts,
        )
    }
}
