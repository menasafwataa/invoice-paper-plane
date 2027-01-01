package com.almandoub.nativeapp

import org.json.JSONObject
import java.time.Instant

/**
 * **العهدة والسلف** — تسليم واستلام، ورصيد العهدة لكل مندوب، ومستحقاته.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **العهدة حركة مسجّلة**: كل تسليم (`give`) وكل تسوية (`settle`) صف في الملف، والرصيد
 *   **مجموع الصفوف** — مفيش رقم بيتخزّن لوحده ويتغيّر من غير حركة.
 * - **الرصيد في ذمّة المندوب** = التسليم − التسويات. موجب يعني معاه فلوس الشركة.
 * - **أوفلاين بالكامل**، والصف بيتكتب في `chunks` بنفس شكل الويب (`rep_advances`).
 */
class CustodyStore(sql: Sql, private val store: BackupStore) : RowFile(sql, store) {

    companion object {
        const val TABLE = "rep_advances"
        private const val SIG = "custody_sig"
        const val GIVE = "give"
        const val SETTLE = "settle"
    }

    data class Draft(
        val memberId: String,
        val kind: String,
        val amount: Double,
        val note: String? = null,
    )

    data class Movement(
        val id: String,
        val memberId: String,
        val memberName: String,
        val kind: String,
        val amount: Double,
        val note: String?,
        val createdAt: String,
        val day: String,
    ) {
        val given: Boolean get() = kind == GIVE
        val kindLabel: String get() = if (given) "تسليم" else "تسوية"
    }

    /** رصيد مندوب واحد: اللي اتسلّمه، اللي سدّده، والباقي في ذمته. */
    data class Balance(
        val memberId: String,
        val memberName: String,
        val role: String,
        val given: Double,
        val settled: Double,
    ) {
        val due: Double get() = Money.round2(given - settled)
        val owedToCompany: Boolean get() = due > 0.004
        val owedToRep: Boolean get() = due < -0.004
    }

    init {
        ensureSchema()
    }

    private fun ensureSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS rep_advances (
                id TEXT PRIMARY KEY, member_id TEXT, member_name TEXT, kind TEXT, amount REAL,
                note TEXT, created_at TEXT, cairo_day TEXT, created_ms INTEGER, company_id TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_adv_member ON rep_advances(member_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_adv_day ON rep_advances(created_at DESC)")
        // **عمود الشركة**: `BackupStore.ensureColumns` بيعمل ALTER على جدول اسمه `custody`،
        // والجدول الحقيقي `rep_advances` — فالعمود كان بيغيب خالص (قرار مينا ١ يناير ٢٠٢٧).
        try { sql.exec("ALTER TABLE rep_advances ADD COLUMN company_id TEXT DEFAULT 'main'") } catch (ignored: Throwable) {}

        // **الصفوف اللي اتكتبت قبل العمود**: بتاخد الشركة الأولى مرة واحدة (علامة `company_stamp_custody`) —
        // من غيرها تفضل يتيمة ومش بتظهر في أي شركة.
        if (meta("company_stamp_custody") != "1") {
            try {
                sql.exec("UPDATE rep_advances SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''", listOf(DEFAULT_COMPANY_ID))
                putMeta("company_stamp_custody", "1")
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
            sql.exec("DELETE FROM rep_advances")
            for (row in rowsOf(TABLE)) project(row)
            putMeta(SIG, sig)
        }
    }

    private fun project(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val memberId = str(row, "member_id").orEmpty()
        val at = str(row, "created_at").orEmpty()
        sql.exec(
            """INSERT OR REPLACE INTO rep_advances(id, member_id, member_name, kind, amount, note, created_at, cairo_day, created_ms, company_id)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            listOf(
                id, memberId, str(row, "member_name") ?: nameOf(memberId), str(row, "kind") ?: GIVE,
                num(row, "amount"), str(row, "note"), at, dayOf(at), msOf(at), companyOf(row),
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

    /** اسم المندوب من جدول الفريق — الصف بيحمل الاسم كمان عشان النسخة الاحتياطية تقرا لوحدها. */
    private fun nameOf(memberId: String): String =
        store.members().firstOrNull { it.id == memberId }?.name ?: ""

    // ===================== الحفظ =====================

    fun save(draft: Draft, id: String = java.util.UUID.randomUUID().toString()): String? {
        if (draft.memberId.isBlank()) return "اختار المندوب"
        if (!(draft.amount > 0)) return "اكتب مبلغ صحيح"
        if (draft.kind != GIVE && draft.kind != SETTLE) return "نوع الحركة مش معروف"
        val at = Instant.now().toString()
        val o = JSONObject()
        o.put("id", id)
        o.put("member_id", draft.memberId)
        o.put("member_name", nameOf(draft.memberId))
        o.put("kind", draft.kind)
        o.put("amount", Money.round2(draft.amount))
        o.put("note", draft.note ?: JSONObject.NULL)
        o.put("created_at", at)
        o.put("created_by", "native")
        o.put("company_id", store.companyId())
        sql.transaction {
            writeRow(TABLE, id, o)
            project(o)
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    /** تعديل حركة: نفس المعرّف، والمبلغ/النوع/الملاحظة بيتغيّروا — والرصيد يتبعهم. */
    fun update(id: String, draft: Draft): String? {
        // **نفس تحققات `save` بالحرف**: نوع مش معروف كان بيخفي المبلغ من `balances()`،
        // ومندوب فاضي كان بينزل تحت «مندوب محذوف».
        if (draft.memberId.isBlank()) return "اختار المندوب"
        if (!(draft.amount > 0)) return "اكتب مبلغ صحيح"
        if (draft.kind != GIVE && draft.kind != SETTLE) return "نوع الحركة مش معروف"
        val old = sql.query("SELECT COALESCE(created_at,'') FROM rep_advances WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String ?: return "الحركة مش موجودة"
        val o = JSONObject()
        o.put("id", id)
        o.put("member_id", draft.memberId)
        o.put("member_name", nameOf(draft.memberId))
        o.put("kind", draft.kind)
        o.put("amount", Money.round2(draft.amount))
        o.put("note", draft.note ?: JSONObject.NULL)
        o.put("created_at", old.ifBlank { Instant.now().toString() })
        o.put("created_by", "native")
        o.put("company_id", store.companyId())
        sql.transaction {
            writeRow(TABLE, id, o)
            project(o)
            putMeta(SIG, chunkSignature(TABLE))
        }
        return null
    }

    fun delete(id: String): Boolean {
        if (sql.query("SELECT 1 FROM rep_advances WHERE id = ? LIMIT 1", listOf(id)).isEmpty()) return false
        sql.transaction {
            deleteRow(TABLE, id)
            sql.exec("DELETE FROM rep_advances WHERE id = ?", listOf(id))
            putMeta(SIG, chunkSignature(TABLE))
        }
        return true
    }

    // ===================== القراءة =====================

    private val COLUMNS =
        "id, COALESCE(member_id,''), COALESCE(member_name,''), COALESCE(kind,'give'), COALESCE(amount,0), " +
            "note, COALESCE(created_at,''), COALESCE(cairo_day,'')"

    private fun row(r: List<Any?>): Movement = Movement(
        id = r[0] as? String ?: "",
        memberId = r[1] as? String ?: "",
        memberName = (r[2] as? String ?: "").ifBlank { nameOf(r[1] as? String ?: "") },
        kind = r[3] as? String ?: GIVE,
        amount = Money.round2((r[4] as? Number)?.toDouble() ?: 0.0),
        note = r[5] as? String,
        createdAt = r[6] as? String ?: "",
        day = r[7] as? String ?: "",
    )

    /** شرط واحد للفلترة بالمندوب والبحث (اسم المندوب · المبلغ · الملاحظة · التاريخ). */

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

    private fun where(memberId: String?, query: String?): Pair<String, ArrayList<Any?>> {
        val w = StringBuilder("1=1 AND " + companyClause())
        val args = ArrayList<Any?>()
        if (!memberId.isNullOrBlank()) {
            w.append(" AND member_id = ?")
            args.add(memberId)
        }
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(
                " AND (COALESCE(member_name,'') LIKE ? OR CAST(COALESCE(amount,0) AS TEXT) LIKE ?" +
                    " OR COALESCE(note,'') LIKE ? OR COALESCE(cairo_day,'') LIKE ?)"
            )
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like); args.add(like)
        }
        return w.toString() to args
    }

    /** الأحدث الأول، مع فلترة بالمندوب والبحث لو اتحددوا. */
    fun page(memberId: String? = null, offset: Int = 0, limit: Int = 50, query: String? = null): List<Movement> {
        val (w, args) = where(memberId, query)
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT $COLUMNS FROM rep_advances WHERE $w ORDER BY COALESCE(created_ms,0) DESC, rowid DESC LIMIT ? OFFSET ?",
            args,
        ).map { row(it) }
    }

    fun count(memberId: String? = null, query: String? = null): Int {
        val (w, args) = where(memberId, query)
        return (sql.query("SELECT COUNT(*) FROM rep_advances WHERE $w", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /**
     * **رصيد كل مندوب** — من مجموع الحركات، مش من رقم مخزّن.
     * المندوب اللي لسه مالوش حركة بيظهر بصفر عشان الشاشة تقول الحقيقة عنه.
     */
    fun balances(): List<Balance> {
        val sums = sql.query(
            """SELECT member_id,
                      COALESCE(SUM(CASE WHEN kind = 'give' THEN amount ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN kind = 'settle' THEN amount ELSE 0 END),0)
               FROM rep_advances WHERE """ + companyClause() + """ GROUP BY member_id""",
            emptyList<String>(),
        ).associate {
            (it[0] as? String ?: "") to
                (((it[1] as? Number)?.toDouble() ?: 0.0) to ((it[2] as? Number)?.toDouble() ?: 0.0))
        }
        val members = store.members()
        val out = ArrayList<Balance>()
        for (m in members) {
            val (given, settled) = sums[m.id] ?: (0.0 to 0.0)
            out.add(Balance(m.id, m.name, m.role.label, Money.round2(given), Money.round2(settled)))
        }
        // حركة لمندوب اتشال من الفريق: بتفضل باينة بدل ما تختفي فلوسها.
        for ((memberId, sumsPair) in sums) {
            if (members.any { it.id == memberId }) continue
            val (given, settled) = sumsPair
            out.add(Balance(memberId, nameOf(memberId).ifBlank { "مندوب محذوف" }, "rep", Money.round2(given), Money.round2(settled)))
        }
        return out.sortedByDescending { it.due }
    }

    fun balance(memberId: String): Double =
        balances().firstOrNull { it.memberId == memberId }?.due ?: 0.0

    /** إجمالي العهدة في ذمم المناديب — الرقم اللي فوق الشاشة. */
    fun totalDue(): Double = Money.round2(balances().filter { it.due > 0.004 }.sumOf { it.due })
}
