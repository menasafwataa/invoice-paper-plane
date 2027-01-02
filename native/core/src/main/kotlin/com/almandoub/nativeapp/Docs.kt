package com.almandoub.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * **الطلبيات وعروض الأسعار** — مستندات زي الفاتورة، بس **مش بتحرّك مخزون ولا حساب**:
 * الطلبية اللي العميل طلبها والعرض اللي اتبعتله أسعار مش بيع، والبيع بيحصل لما يتحوّلوا لفاتورة.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **مفيش أثر قبل التحويل**: المستند بيتخزّن في جدولين لوحدهم (`orders` · `quotations`) بعيد خالص
 *   عن `invoices` · `invoice_items` · `products` · `payments`، فمستحيل يلمس رصيد أو مخزون بالغلط.
 * - **تحويل مرة واحدة**: أول تحويل بيكتب `invoice_id` على المستند قبل ما الفاتورة تتولد؛ دوسة تانية
 *   بتلاقيه فبترجّع نفس الفاتورة بدل ما تعمل فاتورة تانية للعميل (نفس `quotation_invoiced_once`).
 *   ولو الفاتورة اللي اتولدت اتحذفت، المستند بيرجع قابل للتحويل تاني والكلام بيقول إنها اتلغت.
 * - **الأسعار بتتجمّد وقت التحويل**: الفاتورة بتحمل بنودها وأسعارها، فتغيير سعر الصنف بعد كده
 *   ما بيغيّرش فاتورة اتولدت.
 * - **سلسلة أرقام لكل نوع**: الطلبية أرقامها لوحدها (00001…) وعرض السعر `QT-00001`، ومفيش رقم
 *   بيتكرر بعد حذف — الرقم الجاي = أكبر رقم استُخدم + ١.
 * - **النسخة الاحتياطية**: الصفوف بتتكتب في نفس مكان باقي المستندات (`chunks`) بنفس شكل الويب،
 *   فبتطلع في ملف النسخة الاحتياطية وتدخل منه من غير ما نلمس كود الاستيراد ولا التصدير.
 * - **مصدر واحد للرقم**: الإجمالي بيتحسب مرة واحدة هنا، والشاشات والورق بيقروا المخزَّن.
 */
enum class DocKind(
    /** اسم الجدول في ملف النسخة الاحتياطية (نفس اسمه في الويب). */
    val table: String,
    /** عنوان شاشة القايمة. */
    val listTitle: String,
    /** اسم المستند في الكلام: «طلبية» / «عرض سعر». */
    val label: String,
    /** بادئة الرقم لما مفيش مستند سابق يكمّل عليه. */
    val defaultPrefix: String,
) {
    ORDER("orders", "الطلبيات", "طلبية", ""),
    QUOTE("quotations", "عروض الأسعار", "عرض سعر", "QT-");

    companion object {
        /** من مفتاح الشاشة (`orders` · `quotations`) أو من قيمة مخزّنة. */
        fun of(key: String?): DocKind = when (key) {
            QUOTE.table, QUOTE.name -> QUOTE
            else -> ORDER
        }
    }
}

class DocStore(private val sql: Sql, private val store: BackupStore) {

    companion object {
        /** بصمة الإسقاط: لو الاستيراد أو مسح القاعدة غيّر صفوف الجدولين، الجداول المقروءة تتبنى تاني. */
        private const val SIG_KEY = "docs_sig"

        /**
         * **الحالة بتتقرا من الفاتورة نفسها مش من عمود مخزّن**: لو الفاتورة اللي اتولدت اتحذفت،
         * المستند بيرجع «مفتوح» وقابل للتحويل تاني في نفس اللحظة — من غير ما نعيد بناء أي حاجة.
         */
        private const val STATUS_SQL =
            "CASE WHEN COALESCE(d.status,'open') = 'canceled' THEN 'canceled' " +
                "WHEN d.invoice_id IS NOT NULL AND d.invoice_id <> '' AND i.id IS NOT NULL THEN 'done' " +
                "ELSE 'open' END"
    }

    /** إضافة مسماة على المستند (تحميل · توصيل · **ضريبة**). الضريبة بتفضل اسمها عشان تتحوّل ضريبة. */
    data class Extra(val name: String, val amount: Double)

    /** بند في المستند — نفس حقول بند الفاتورة، عشان التحويل ما يفقدش حاجة. */
    data class Line(
        val productId: String?,
        val productName: String,
        val unit: String?,
        val qty: Double,
        val price: Double,
        val unitFactor: Double = 1.0,
    ) {
        val total: Double get() = Money.round2(qty * price)
    }

    /** اللي شاشة المستند بتجمعه. مفيش هنا أي رقم محسوب إلا في `total`. */
    data class Draft(
        val kind: DocKind,
        val partyId: String?,
        val partyName: String,
        val partyPhone: String? = null,
        val lines: List<Line> = emptyList(),
        val discount: Double = 0.0,
        val extras: List<Extra> = emptyList(),
        val deliveryDate: String? = null,
        val notes: String? = null,
    ) {
        val linesTotal: Double get() = Money.round2(lines.sumOf { it.total })
        val extraCharges: Double get() = Money.round2(extras.sumOf { it.amount })
        val total: Double get() = Money.round2(linesTotal - discount + extraCharges)
        val qtyTotal: Double get() = Money.round2(lines.sumOf { if (it.qty > 0) it.qty else 0.0 })
    }

    data class Doc(
        val id: String,
        val kind: DocKind,
        val number: String,
        val partyId: String?,
        val partyName: String,
        val partyPhone: String?,
        val lines: List<Line>,
        val discount: Double,
        val extras: List<Extra>,
        val extrasRaw: String?,
        val total: Double,
        val deliveryDate: String?,
        val status: String,
        val invoiceId: String?,
        val invoiceNumber: String?,
        val notes: String?,
        val createdAt: String,
    ) {
        val linesTotal: Double get() = Money.round2(lines.sumOf { it.total })
        val extraCharges: Double get() = Money.round2(extras.sumOf { it.amount })
        val qtyTotal: Double get() = Money.round2(lines.sumOf { if (it.qty > 0) it.qty else 0.0 })
        /** اتحوّل لفاتورة؟ (وجود `invoice_id` **وفاتورة موجودة** هو العلامة). */
        val converted: Boolean get() = !invoiceId.isNullOrBlank() && !invoiceNumber.isNullOrBlank()
        /** التحويل بدأ والفاتورة لسه ما اتولدتش (الجهاز اتقفل في النص) — دوسة تاني تكمّله. */
        val conversionUnfinished: Boolean get() = !invoiceId.isNullOrBlank() && invoiceNumber.isNullOrBlank()
        /** الفاتورة اللي كانت اتولدت اتشالت من الفواتير — المستند رجع قابل للتحويل. */
        val invoiceCanceled: Boolean get() = conversionUnfinished
        /** ينفع يتحوّل دلوقتي؟ */
        val convertible: Boolean get() = status != "canceled" && !converted
    }

    /** سطر في القايمة — من غير البنود، عشان الصفحة تفتح في أقل من ثانية. */
    data class Row(
        val id: String,
        val number: String,
        val partyName: String,
        val total: Double,
        val status: String,
        val day: String,
        val invoiceNumber: String?,
        val createdAt: String,
    )

    /** نتيجة التحويل: نجح ولا لأ، والفاتورة اللي المستند بقى عليها، والرسالة اللي تتعرض. */
    data class Conversion(
        val ok: Boolean,
        val invoiceId: String?,
        val invoiceNumber: String?,
        val message: String,
    )

    init {
        ensureSchema()
    }

    // ===================== الشكل =====================

    private fun ensureSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS docs (
                id TEXT PRIMARY KEY, kind TEXT, number TEXT, number_tail INTEGER,
                party_id TEXT, party_name TEXT, party_phone TEXT,
                total REAL, discount REAL, extra_charges REAL, extras_raw TEXT,
                delivery_date TEXT, status TEXT, invoice_id TEXT, invoice_number TEXT,
                notes TEXT, created_at TEXT, updated_at TEXT, cairo_day TEXT, lines_count INTEGER
            )"""
        )
        // قاعدة اتبنت قبل ما عمود الإضافات المسمّاة يتضاف — بيتضاف مرة واحدة.
        try {
            sql.exec("ALTER TABLE docs ADD COLUMN extras_raw TEXT", emptyList<Any?>())
        } catch (ignored: Throwable) {
        }
        sql.exec(
            """CREATE TABLE IF NOT EXISTS doc_lines (
                id TEXT PRIMARY KEY, doc_id TEXT, position INTEGER, product_id TEXT,
                product_name TEXT, unit TEXT, qty REAL, price REAL, total REAL, unit_factor REAL
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_docs_kind ON docs(kind, created_at DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_docs_party ON docs(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_docs_invoice ON docs(invoice_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_doclines_doc ON doc_lines(doc_id)")
        exportOrder()
        syncProjection()
    }

    /**
     * **الجدولين لازم يكونوا في ترتيب ملف النسخة الاحتياطية**: التصدير بيمشي على `table_order`،
     * فأي جدول مش فيه بيتكتب في القاعدة ويغيب عن الملف — يعني الطلبيات تضيع في أول نسخة احتياطية.
     */
    private fun exportOrder() {
        val raw = meta("table_order")
        val order = if (raw == null) {
            // **قاعدة لسه ما استوردتش ملف**: ترتيب الملف بيتكتب بالجدولين بس، وإلا طلبية
            // اتعملت قبل الاستيراد تغيب عن أول نسخة احتياطية. الاستيراد بعد كده بيكتب الترتيب
            // من الملف نفسه زي ما هو.
            mutableListOf<String>()
        } else {
            try {
                val arr = JSONArray(raw)
                (0 until arr.length()).map { arr.getString(it) }.toMutableList()
            } catch (e: Exception) {
                return
            }
        }
        var changed = raw == null
        for (k in DocKind.values()) if (!order.contains(k.table)) {
            order.add(k.table)
            changed = true
        }
        if (changed) putMeta("table_order", JSONArray(order).toString())
    }

    /**
     * **إسقاط الجداول المقروءة من الملف**: الصفوف الحقيقية في `chunks` (زي الفواتير)، والجداول دي
     * للقراءة السريعة بس. لو الاستيراد زوّد صفوف أو المسح شالها، البصمة بتختلف فبنعيد البناء.
     */
    private fun syncProjection() {
        val sig = signature()
        if (meta(SIG_KEY) == sig) return
        sql.transaction {
            sql.exec("DELETE FROM docs")
            sql.exec("DELETE FROM doc_lines")
            for (k in DocKind.values()) for (row in rows(k)) project(row, k)
            putMeta(SIG_KEY, sig)
        }
    }

    private fun signature(): String = DocKind.values().joinToString("|") { k ->
        val r = sql.query(
            "SELECT COUNT(*), COALESCE(MAX(seq),-1), COALESCE(SUM(rows),0) FROM chunks WHERE tbl = ?",
            listOf(k.table),
        ).firstOrNull()
        k.table + ":" + (r?.get(0) ?: 0) + ":" + (r?.get(1) ?: 0) + ":" + (r?.get(2) ?: 0)
    }

    private fun meta(key: String): String? =
        sql.query("SELECT value FROM meta WHERE key = ?", listOf(key)).firstOrNull()?.get(0) as? String

    private fun putMeta(key: String, value: String) {
        sql.exec("INSERT OR REPLACE INTO meta(key, value) VALUES(?,?)", listOf(key, value))
    }

    // ===================== القراءة والكتابة في الملف =====================

    private fun readChunk(blob: ByteArray): MutableList<JSONObject> {
        val text = GZIPInputStream(blob.inputStream(), 1 shl 15).reader(Charsets.UTF_8).readText()
        val arr = JSONArray("[" + text + "]")
        val out = ArrayList<JSONObject>(arr.length())
        for (i in 0 until arr.length()) out.add(arr.getJSONObject(i))
        return out
    }

    private fun appendRow(tbl: String, row: JSONObject) {
        val seq = ((sql.query("SELECT COALESCE(MAX(seq), -1) FROM chunks WHERE tbl = ?", listOf(tbl))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: -1) + 1
        val bytes = row.toString().toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        sql.exec("INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)", listOf(tbl, seq, 1, out.toByteArray()))
    }

    private fun replaceChunk(tbl: String, seq: Int, rows: List<JSONObject>) {
        if (rows.isEmpty()) {
            sql.exec("DELETE FROM chunks WHERE tbl = ? AND seq = ?", listOf(tbl, seq))
            return
        }
        val text = rows.joinToString(",") { it.toString() }
        val bytes = text.toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        sql.exec("UPDATE chunks SET data = ?, rows = ? WHERE tbl = ? AND seq = ?", listOf(out.toByteArray(), rows.size, tbl, seq))
    }

    /** كل صفوف النوع من الملف. بيستخدم في الإسقاط وفي الترقيم. */
    private fun rows(kind: DocKind): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        for (r in sql.query("SELECT data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(kind.table))) {
            val blob = r[0] as? ByteArray ?: continue
            out.addAll(readChunk(blob))
        }
        return out
    }

    /** كتابة صف: بيستبدل صف بنفس المعرّف لو موجود، وإلا بيضيفه. */
    private fun writeRow(kind: DocKind, id: String, row: JSONObject) {
        // **الجدول لازم يكون في ترتيب الملف قبل أي كتابة**: الاستيراد بيكتب الترتيب من الملف
        // اللي دخل، فمستند اتعمل بعد استيراد ملف قديم ما كانش هيطلع في النسخة الاحتياطية.
        exportOrder()
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(kind.table))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val chunk = readChunk(r[1] as? ByteArray ?: continue)
            val idx = chunk.indexOfFirst { it.optString("id") == id }
            if (idx < 0) continue
            chunk[idx] = row
            replaceChunk(kind.table, seq, chunk)
            return
        }
        appendRow(kind.table, row)
    }

    private fun deleteRow(kind: DocKind, id: String) {
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(kind.table))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val chunk = readChunk(r[1] as? ByteArray ?: continue)
            if (chunk.none { it.optString("id") == id }) continue
            replaceChunk(kind.table, seq, chunk.filter { it.optString("id") != id })
            return
        }
    }

    // ===================== الحفظ والتعديل =====================

    fun save(draft: Draft, id: String = java.util.UUID.randomUUID().toString()): String {
        if (draft.lines.isEmpty()) throw IllegalArgumentException("المستند مالهوش أصناف")
        // **الخصم ما يزيدش عن إجمالي البنود** (٢ يناير ٢٠٢٧): نفس حارس الفاتورة. عرض سعر
        // بخصم أكبر من بنوده كان بيتحفظ بإجمالي **سالب** ويتبعت للعميل ويتطبع كده.
        // ما بنقصّش الخصم من عندنا — بنمنع الحفظ ونقول السبب.
        if (InvoiceGuards.discountOverSubtotal(draft.linesTotal, draft.discount)) {
            throw IllegalArgumentException("الخصم أكبر من إجمالي البنود")
        }
        val existing = number(id)
        sql.transaction {
            val number = existing ?: nextNumber(draft.kind)
            if (existing == null) {
                numberTail(number)?.let { putMeta("doc_seq:" + draft.kind.name, it.toString()) }
            }
            val at = Instant.now().toString()
            val row = rowJson(id, draft.kind, number, draft, at)
            writeRow(draft.kind, id, row)
            project(row, draft.kind)
            putMeta(SIG_KEY, signature())
        }
        return id
    }

    fun update(id: String, draft: Draft): Boolean {
        val number = number(id) ?: return false
        if (InvoiceGuards.discountOverSubtotal(draft.linesTotal, draft.discount)) {
            throw IllegalArgumentException("الخصم أكبر من إجمالي البنود")
        }
        sql.transaction {
            val at = Instant.now().toString()
            // **الفاتورة المربوطة والحالة بيفضلوا زي ما هما**: التعديل مش بيلغي التحويل
            // ومش بيرجّع طلبية ملغية «مفتوحة».
            val old = sql.query("SELECT COALESCE(invoice_id,''), COALESCE(status,'open') FROM docs WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()
            val invoiceId = (old?.get(0) as? String)?.ifBlank { null }
            val status = old?.get(1) as? String ?: "open"
            val row = rowJson(id, draft.kind, number, draft, at, invoiceId)
            if (draft.kind == DocKind.ORDER || status == "canceled") row.put("status", status)
            writeRow(draft.kind, id, row)
            project(row, draft.kind)
            putMeta(SIG_KEY, signature())
        }
        return true
    }

    fun delete(id: String): Boolean {
        val kind = kindOf(id) ?: return false
        sql.transaction {
            deleteRow(kind, id)
            sql.exec("DELETE FROM doc_lines WHERE doc_id = ?", listOf(id))
            sql.exec("DELETE FROM docs WHERE id = ?", listOf(id))
            putMeta(SIG_KEY, signature())
        }
        return true
    }

    /** الرقم الحالي للمستند (للتعديل: الرقم ما بيتغيّرش). */
    fun number(id: String): String? =
        sql.query("SELECT COALESCE(number,'') FROM docs WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String

    private fun kindOf(id: String): DocKind? =
        sql.query("SELECT COALESCE(kind,'') FROM docs WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0)?.let { DocKind.of(it as? String) }

    /**
     * **الرقم الجاي = أكبر رقم استُخدم للنوع ده + ١**، بخمس خانات على الأقل.
     * البادئة من آخر مستند من نفس النوع (لو الويب أو ملف قديم عمل `ORD-00012` بنكمّل بنفس الشكل).
     */
    fun nextNumber(kind: DocKind): String {
        val max = (sql.query(
            "SELECT COALESCE(MAX(number_tail), 0) FROM docs WHERE kind = ?",
            listOf(kind.name),
        ).firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
        // **العدّاد ما بيرجعش لورا بعد حذف**: أكبر رقم اتستخدم بيتحفظ في `meta`، فالرقم اللي
        // اتشال مستند بيه ما بيتوزّعش على مستند تاني (نفس قاعدة أرقام الفواتير).
        val issued = meta("doc_seq:" + kind.name)?.toLongOrNull() ?: 0L
        val next = maxOf(max, issued) + 1
        val last = sql.query(
            "SELECT number FROM docs WHERE kind = ? AND number IS NOT NULL AND number <> '' ORDER BY number_tail DESC LIMIT 1",
            listOf(kind.name),
        ).firstOrNull()?.get(0) as? String
        val fromLast = last?.replace(Regex("\\d+\\s*$"), "")?.trimEnd('-', ' ')
        val prefix = (if (!fromLast.isNullOrBlank()) fromLast else kind.defaultPrefix).trimEnd('-', ' ')
        return if (prefix.isEmpty()) next.toString().padStart(5, '0')
        else prefix + "-" + next.toString().padStart(5, '0')
    }

    private fun extrasJson(extras: List<Extra>): String {
        val arr = JSONArray()
        for (e in extras) {
            if (Math.abs(e.amount) < 0.0001) continue
            val o = JSONObject()
            o.put("name", e.name)
            o.put("amount", Money.round2(e.amount))
            arr.put(o)
        }
        return arr.toString()
    }

    private fun rowJson(
        id: String,
        kind: DocKind,
        number: String,
        draft: Draft,
        at: String,
        invoiceId: String? = null,
    ): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("number", number)
        // **أسماء الأعمدة زي الويب بالحرف**: الطلبية `customer_*` والعرض `party_*`، عشان الصف
        // اللي بيتصدّر يتقرا في النسختين، والملف اللي جاي من الويب يفتح هنا زي ما هو.
        if (kind == DocKind.ORDER) {
            o.put("customer_id", draft.partyId ?: JSONObject.NULL)
            o.put("customer_name", draft.partyName)
            o.put("customer_phone", draft.partyPhone ?: JSONObject.NULL)
            o.put("delivery_date", draft.deliveryDate ?: JSONObject.NULL)
            o.put("status", if (invoiceId.isNullOrBlank()) "open" else "done")
        } else {
            o.put("party_id", draft.partyId ?: JSONObject.NULL)
            o.put("party_name", draft.partyName)
            o.put("party_phone", draft.partyPhone ?: JSONObject.NULL)
            o.put("discount", Money.round2(draft.discount))
            o.put("extra_charges", JSONArray(extrasJson(draft.extras)))
            o.put("extra_total", Money.round2(draft.extraCharges))
        }
        val items = JSONArray()
        for (l in draft.lines) {
            val item = JSONObject()
            item.put("product_id", l.productId ?: JSONObject.NULL)
            item.put("product_name", l.productName)
            item.put("unit", l.unit ?: JSONObject.NULL)
            item.put("qty", l.qty)
            item.put("price", l.price)
            item.put("total", l.total)
            item.put("unit_factor", l.unitFactor)
            items.put(item)
        }
        o.put("items", items)
        o.put("total", draft.total)
        o.put("notes", draft.notes ?: JSONObject.NULL)
        o.put("invoice_id", invoiceId ?: JSONObject.NULL)
        o.put("created_at", at)
        o.put("updated_at", at)
        o.put("source", "native")
        return o
    }

    // ===================== الإسقاط للقراءة =====================

    private fun project(row: JSONObject, kind: DocKind) {
        val id = row.optString("id").ifBlank { return }
        val number = row.optString("number")
        val partyId = str(row, if (kind == DocKind.ORDER) "customer_id" else "party_id")
        val partyName = str(row, if (kind == DocKind.ORDER) "customer_name" else "party_name").orEmpty()
        val partyPhone = str(row, if (kind == DocKind.ORDER) "customer_phone" else "party_phone")
        val invoiceId = str(row, "invoice_id")
        val invoiceNumber = invoiceNumber(invoiceId)
        val lines = linesOf(row)
        val discount = row.optDouble("discount", 0.0).let { if (it.isNaN()) 0.0 else it }
        val extras = extrasOf(row)
        val extrasRaw = row.optJSONArray("extra_charges")?.toString()
        val extraTotal = row.optDouble("extra_total", Double.NaN).let { if (it.isNaN()) Money.round2(extras.sumOf { e -> e.amount }) else it }
        val linesTotal = Money.round2(lines.sumOf { it.total })
        val stored = row.optDouble("total", Double.NaN)
        // **الرقم المخزّن هو المعتمد** (صف قديم من الويب ممكن مجموعه يختلف بقرش) — ونفس الرقم
        // هو اللي التحويل بياخده، فمافيش رقمين لنفس المستند.
        val total = if (stored.isNaN()) Money.round2(linesTotal - discount + extraTotal) else Money.round2(stored)
        // **الحالة بتتحسب من الفاتورة نفسها**: لو الفاتورة اللي اتولدت اتشالت، المستند بيرجع
        // قابل للتحويل بدل ما يفضل شايل «اتحوّل» وهو مش متحوّل.
        val storedStatus = row.optString("status").ifBlank { "open" }
        val status = when {
            storedStatus == "canceled" -> "canceled"
            !invoiceId.isNullOrBlank() && invoiceNumber != null -> "done"
            else -> "open"
        }
        val createdAt = str(row, "created_at").orEmpty()
        sql.exec(
            "INSERT OR REPLACE INTO docs(id, kind, number, number_tail, party_id, party_name, party_phone, total, discount, extra_charges, extras_raw, delivery_date, status, invoice_id, invoice_number, notes, created_at, updated_at, cairo_day, lines_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, kind.name, number, numberTail(number) ?: 0L, partyId, partyName, partyPhone,
                total, discount, extraTotal, extrasRaw, str(row, "delivery_date"), status,
                invoiceId?.ifBlank { null }, invoiceNumber, str(row, "notes"),
                createdAt, str(row, "updated_at") ?: createdAt, cairoDay(createdAt), lines.size,
            ),
        )
        sql.exec("DELETE FROM doc_lines WHERE doc_id = ?", listOf(id))
        for ((i, l) in lines.withIndex()) {
            sql.exec(
                "INSERT OR REPLACE INTO doc_lines(id, doc_id, position, product_id, product_name, unit, qty, price, total, unit_factor) VALUES(?,?,?,?,?,?,?,?,?,?)",
                listOf(
                    id + ":" + i, id, i, l.productId, l.productName, l.unit, l.qty, l.price, l.total, l.unitFactor,
                ),
            )
        }
    }

    /** رقم الفاتورة اللي المستند اتحوّل لها (لو الفاتورة موجودة على الجهاز). */
    private fun invoiceNumber(invoiceId: String?): String? =
        if (invoiceId.isNullOrBlank()) null else store.invoiceNumber(invoiceId)

    private fun linesOf(row: JSONObject): List<Line> {
        val arr = row.optJSONArray("items") ?: row.optJSONArray("lines") ?: return emptyList()
        val out = ArrayList<Line>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val qty = o.optDouble("qty", 0.0).let { if (it.isNaN()) 0.0 else it }
            val price = o.optDouble("price", 0.0).let { if (it.isNaN()) 0.0 else it }
            out.add(
                Line(
                    productId = str(o, "product_id"),
                    productName = str(o, "product_name").orEmpty(),
                    unit = str(o, "unit"),
                    qty = qty,
                    price = price,
                    unitFactor = o.optDouble("unit_factor", 1.0).let { if (it.isNaN() || it <= 0.0) 1.0 else it },
                )
            )
        }
        return out
    }

    private fun extrasOf(row: JSONObject): List<Extra> {
        val arr = row.optJSONArray("extra_charges") ?: return emptyList()
        val out = ArrayList<Extra>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val amount = o.optDouble("amount", 0.0).let { if (it.isNaN()) 0.0 else it }
            out.add(Extra(o.optString("name"), amount))
        }
        return out
    }

    private fun str(row: JSONObject, key: String): String? {
        if (!row.has(key) || row.isNull(key)) return null
        return row.optString(key, null)?.takeIf { it.isNotBlank() }
    }

    // ===================== القراءة للشاشات =====================

    /** شرط البحث الواحد لكل استعلامات القايمة (العدّاد · العنوان · الصفحة). */
    private fun docWhere(kind: DocKind, query: String?): Pair<String, ArrayList<Any?>> {
        val q = query?.trim().orEmpty()
        val where = StringBuilder("d.kind = ?")
        val args = arrayListOf<Any?>(kind.name)
        if (q.isNotEmpty()) {
            where.append(" AND (d.number LIKE ? OR d.party_name LIKE ? OR i.number LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like)
        }
        return where.toString() to args
    }

    fun count(kind: DocKind, query: String? = null): Int {
        val (where, args) = docWhere(kind, query)
        return (sql.query("SELECT COUNT(*) FROM docs d LEFT JOIN invoices i ON i.id = d.invoice_id WHERE $where", args)
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /**
     * **الأحدث الأول، والمفتوحة فوق**: القايمة بتتجمّع بعناوين (مفتوحة · اتحوّلت لفاتورة · ملغية)
     * وكل حالة بلونها، فالترتيب لازم يخلّي المجموعة واحدة ورا التانية.
     */
    fun page(kind: DocKind, offset: Int, limit: Int, query: String? = null): List<Row> {
        val (where, args) = docWhere(kind, query)
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT d.id, COALESCE(d.number,''), COALESCE(d.party_name,''), COALESCE(d.total,0),
                      $STATUS_SQL AS st, COALESCE(d.cairo_day,''), i.number, COALESCE(d.created_at,'')
               FROM docs d LEFT JOIN invoices i ON i.id = d.invoice_id WHERE $where
               ORDER BY CASE $STATUS_SQL WHEN 'open' THEN 0 WHEN 'done' THEN 1 ELSE 2 END,
                        d.created_at DESC, d.number_tail DESC
               LIMIT ? OFFSET ?""",
            args,
        ).map {
            Row(
                id = it[0] as? String ?: "",
                number = it[1] as? String ?: "",
                partyName = it[2] as? String ?: "",
                total = (it[3] as? Number)?.toDouble() ?: 0.0,
                status = it[4] as? String ?: "open",
                day = it[5] as? String ?: "",
                invoiceNumber = it[6] as? String,
                createdAt = it[7] as? String ?: "",
            )
        }
    }

    /** عدد وإجمالي كل حالة — عنوان المجموعة في القايمة. **بنفس البحث** اللي في القايمة. */
    fun statusCounts(kind: DocKind, query: String? = null): List<Triple<String, Int, Double>> {
        val (where, args) = docWhere(kind, query)
        return sql.query(
            """SELECT $STATUS_SQL AS st, COUNT(*), COALESCE(SUM(d.total),0)
               FROM docs d LEFT JOIN invoices i ON i.id = d.invoice_id WHERE $where GROUP BY 1""",
            args,
        ).map {
            Triple(it[0] as? String ?: "open", (it[1] as? Number)?.toInt() ?: 0, (it[2] as? Number)?.toDouble() ?: 0.0)
        }
    }

    fun get(id: String): Doc? {
        val r = sql.query(
            """SELECT d.kind, COALESCE(d.number,''), d.party_id, COALESCE(d.party_name,''), d.party_phone,
                      COALESCE(d.discount,0), COALESCE(d.extra_charges,0), d.extras_raw, COALESCE(d.total,0),
                      d.delivery_date, $STATUS_SQL, d.invoice_id, i.number,
                      d.notes, COALESCE(d.created_at,'')
               FROM docs d LEFT JOIN invoices i ON i.id = d.invoice_id
               WHERE d.id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return null
        val kind = DocKind.of(r[0] as? String)
        val lines = sql.query(
            "SELECT product_id, COALESCE(product_name,''), unit, COALESCE(qty,0), COALESCE(price,0), COALESCE(unit_factor,1) FROM doc_lines WHERE doc_id = ? ORDER BY position",
            listOf(id),
        ).map {
            Line(
                productId = it[0] as? String,
                productName = it[1] as? String ?: "",
                unit = it[2] as? String,
                qty = (it[3] as? Number)?.toDouble() ?: 0.0,
                price = (it[4] as? Number)?.toDouble() ?: 0.0,
                unitFactor = (it[5] as? Number)?.toDouble() ?: 1.0,
            )
        }
        val extrasRaw = r[7] as? String
        return Doc(
            id = id,
            kind = kind,
            number = r[1] as? String ?: "",
            partyId = r[2] as? String,
            partyName = r[3] as? String ?: "",
            partyPhone = r[4] as? String,
            lines = lines,
            discount = (r[5] as? Number)?.toDouble() ?: 0.0,
            extras = extrasOf(extrasRaw),
            extrasRaw = extrasRaw,
            total = (r[8] as? Number)?.toDouble() ?: 0.0,
            deliveryDate = r[9] as? String,
            status = r[10] as? String ?: "open",
            invoiceId = r[11] as? String,
            invoiceNumber = r[12] as? String,
            notes = r[13] as? String,
            createdAt = r[14] as? String ?: "",
        )
    }

    /** **الفاتورة دي اتولدت من أنهي مستند؟** — عشان الفاتورة تفتح عرض السعر اللي جابها. */
    fun byInvoice(invoiceId: String): Doc? {
        val id = sql.query("SELECT id FROM docs WHERE invoice_id = ? LIMIT 1", listOf(invoiceId))
            .firstOrNull()?.get(0) as? String ?: return null
        return get(id)
    }

    private fun extrasOf(raw: String?): List<Extra> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                Extra(o.optString("name"), o.optDouble("amount", 0.0))
            }
        } catch (e: Throwable) {
            emptyList()
        }
    }

    // ===================== التحويل لفاتورة =====================

    /**
     * **تحويل المستند لفاتورة بضغطة، ومرة واحدة**.
     *
     * الترتيب مقصود: بنكتب `invoice_id` على المستند **قبل** ما نعمل الفاتورة، وبعدين نعمل الفاتورة
     * بنفس المعرّف، وبعدين نعلّم المستند «اتحوّل». لو الجهاز اتقفل في أي لحظة، الدوسة اللي بعدها
     * بتلاقي المعرّف فبتكمّل نفس الفاتورة بدل ما تعمل فاتورة تانية — والعميل ما يتسجلش عليه المبلغ مرتين.
     *
     * ولو الفاتورة اللي اتولدت **اتشالت** من الفواتير، المستند بيرجع قابل للتحويل والرسالة بتقول
     * إن الفاتورة القديمة اتلغت (قرار مينا ١ يناير ٢٠٢٧).
     */
    fun convert(id: String, invoiceType: String = "credit_sale", at: String = Instant.now().toString()): Conversion {
        val doc = get(id) ?: return Conversion(false, null, null, "المستند مش موجود")
        if (doc.status == "canceled") {
            return Conversion(false, null, null, "المستند ده ملغي — مش هيتحوّل لفاتورة")
        }
        doc.invoiceId?.takeIf { it.isNotBlank() }?.let { existing ->
            val number = store.invoiceNumber(existing)
            if (number != null) {
                return Conversion(
                    false, existing, number,
                    "المستند ده اتحوّل قبل كده لفاتورة $number — مش هيتحوّل تاني",
                )
            }
            // الفاتورة مش موجودة: اتحذفت أو التحويل ما كملش. بنكمّل بنفس المعرّف.
        }
        val wasCanceled = doc.conversionUnfinished
        val invoiceId = doc.invoiceId?.takeIf { it.isNotBlank() } ?: java.util.UUID.randomUUID().toString()
        sql.transaction { setInvoice(doc, invoiceId, null, "open", at) }
        val created = try {
            store.saveInvoice(invoiceDraft(doc, invoiceType), invoiceId)
        } catch (e: Throwable) {
            // الفاتورة ما اتعملتش: المستند بيرجع زي ما كان عشان الدوسة التانية تبدأ من الأول.
            sql.transaction { setInvoice(doc, null, null, doc.status, at) }
            throw e
        }
        val number = store.invoiceNumber(created) ?: ""
        sql.transaction { setInvoice(doc, created, number, "done", at) }
        val message = if (wasCanceled) {
            "الفاتورة القديمة اتلغت — اتعملت فاتورة جديدة $number"
        } else {
            "اتحوّل لفاتورة $number"
        }
        return Conversion(true, created, number, message)
    }

    private fun invoiceDraft(doc: Doc, type: String): BackupStore.InvoiceDraft = BackupStore.InvoiceDraft(
        type = type,
        partyId = doc.partyId,
        partyName = doc.partyName,
        createdAt = Instant.now().toString(),
        // **البنود بأسعارها وقت التحويل**: الفاتورة بتحمل أرقامها، فتغيير سعر الصنف بعد كده
        // ما بيغيّرش فاتورة اتولدت.
        lines = doc.lines.map { BackupStore.DraftLine(it.productId, it.productName, it.unit, it.qty, it.price, it.unitFactor) },
        discount = doc.discount,
        extraCharges = doc.extraCharges,
        // **الضريبة بتفضل ضريبة**: أسطر الإضافات المسمّاة بتتنقل زي ما هي، مش رقم واحد اسمه «إضافات».
        extraChargesRaw = doc.extrasRaw,
        // **الدفع بيتقرر وقت التحويل** (قرار مينا ١ يناير ٢٠٢٧): المستند نفسه مالهوش نقدي/آجل.
        // نقدي = الفاتورة بتتولد مدفوعة بالكامل (أثرها على الحساب صفر)، وآجل = مادفعش حاجة.
        paid = if (type == "cash_sale") doc.total else 0.0,
        paymentRecorded = true,
        notes = conversionNotes(doc),
        // صف جاي من الويب ومجموع بنوده مش مساوي إجماليه: الإجمالي المخزّن هو المعتمد.
        overrideTotal = doc.total.takeIf { doc.lines.isNotEmpty() && Math.abs(doc.linesTotal - doc.total) > 0.004 },
    )

    private fun conversionNotes(doc: Doc): String? {
        val tag = "من " + doc.kind.label + " " + doc.number
        val notes = doc.notes?.trim().orEmpty()
        return if (notes.isEmpty()) tag else notes + "\n" + tag
    }

    /** كتابة حالة التحويل على المستند: الملف والجداول المقروءة مع بعض. */
    private fun setInvoice(doc: Doc, invoiceId: String?, invoiceNumber: String?, status: String, at: String) {
        val row = rowJson(
            doc.id, doc.kind, doc.number,
            Draft(
                kind = doc.kind,
                partyId = doc.partyId,
                partyName = doc.partyName,
                partyPhone = doc.partyPhone,
                lines = doc.lines,
                discount = doc.discount,
                extras = doc.extras,
                deliveryDate = doc.deliveryDate,
                notes = doc.notes,
            ),
            at,
            invoiceId,
        )
        if (doc.kind == DocKind.ORDER) row.put("status", status) else if (status == "canceled") row.put("status", status)
        writeRow(doc.kind, doc.id, row)
        project(row, doc.kind)
        putMeta(SIG_KEY, signature())
    }

    /** إلغاء طلبية أو عرض سعر — المستند بيفضل في القايمة بلون «ملغية»، مش بيتشال. */
    fun cancel(id: String, at: String = Instant.now().toString()): Boolean {
        val doc = get(id) ?: return false
        if (doc.converted) return false
        sql.transaction { setInvoice(doc, null, null, "canceled", at) }
        return true
    }
}
