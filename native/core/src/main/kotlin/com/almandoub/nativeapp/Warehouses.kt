package com.almandoub.nativeapp

import org.json.JSONObject
import java.time.Instant

/**
 * **المخازن والتحويل** — أكتر من مخزن، رصيد كل صنف في كل مخزن، تحويل بين المخازن
 * (طلب + تنفيذ)، وسجل التحويلات.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **مفيش رصيد بيتغيّر من غير حركة**: كل تحويل بيكتب **حركتين** في `stock_movements`
 *   (خارج من المخزن المصدر · داخل للمخزن المستلم)، و`product_stock` بيتحدّث بعدهم.
 * - **التحويل بين المخازن ما بيغيّرش إجمالي الشركة**: نفس الكمية بتتنقل، فمجموع كل المخازن
 *   قبل التحويل = بعده بالحرف. (`products.qty` هو إجمالي الشركة ومش بيتلمس في التحويل.)
 * - **الطلب قبل التنفيذ**: التحويل بيتسجل «مطلوب»، وبيتنفّذ لما يتأكد إن المصدر فيه الكمية.
 *   التنفيذ مرة واحدة، والطلب الملغي مش بيتنفّذ.
 * - **أوفلاين بالكامل**، وكل صف بيتكتب في `chunks` بنفس شكل الويب.
 */
class WarehouseStore(sql: Sql, private val store: BackupStore) : RowFile(sql, store) {

    companion object {
        const val WAREHOUSES = "warehouses"
        const val STOCK = "product_stock"
        const val TRANSFERS = "stock_transfers"
        const val MOVEMENTS = "stock_movements"
        private const val SIG = "warehouses_sig"
        const val REQUESTED = "requested"
        const val DONE = "done"
        const val CANCELLED = "cancelled"
        const val MAIN = "main"
        const val VEHICLE = "vehicle"
    }

    data class Warehouse(val id: String, val name: String, val kind: String, val memberId: String?, val createdAt: String) {
        val kindLabel: String get() = if (kind == VEHICLE) "سيارة" else "مخزن"
    }

    data class StockRow(val productId: String, val productName: String, val qty: Double)

    data class Transfer(
        val id: String,
        val fromId: String,
        val fromName: String,
        val toId: String,
        val toName: String,
        val productId: String?,
        val productName: String,
        val qty: Double,
        val status: String,
        val createdAt: String,
        val doneAt: String?,
        val note: String?,
    ) {
        val done: Boolean get() = status == DONE
        val statusLabel: String
            get() = when (status) {
                DONE -> "اتنفّذ"
                CANCELLED -> "ملغي"
                else -> "مطلوب"
            }
    }

    init {
        ensureSchema()
    }

    private fun ensureSchema() {
        sql.exec(
            """CREATE TABLE IF NOT EXISTS warehouses (
                id TEXT PRIMARY KEY, name TEXT, kind TEXT, member_id TEXT, branch_id TEXT,
                created_at TEXT, created_ms INTEGER
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_stock (
                id TEXT PRIMARY KEY, product_id TEXT, warehouse_id TEXT, qty REAL, branch_id TEXT
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS stock_transfers (
                id TEXT PRIMARY KEY, from_warehouse TEXT, from_name TEXT, to_warehouse TEXT, to_name TEXT,
                product_id TEXT, product_name TEXT, qty REAL, status TEXT, note TEXT,
                created_at TEXT, done_at TEXT, created_ms INTEGER
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_stock_wh ON product_stock(warehouse_id, product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_stock_prod ON product_stock(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_transfer_day ON stock_transfers(created_at DESC)")
        ensureTableOrder(WAREHOUSES, STOCK, TRANSFERS)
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
        val sig = chunkSignature(WAREHOUSES, STOCK, TRANSFERS)
        if (meta(SIG) == sig) return
        sql.transaction {
            sql.exec("DELETE FROM warehouses")
            sql.exec("DELETE FROM product_stock")
            sql.exec("DELETE FROM stock_transfers")
            for (row in rowsOf(WAREHOUSES)) projectWarehouse(row)
            for (row in rowsOf(STOCK)) projectStock(row)
            for (row in rowsOf(TRANSFERS)) projectTransfer(row)
            putMeta(SIG, sig)
        }
    }

    private fun projectWarehouse(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val at = str(row, "created_at").orEmpty()
        sql.exec(
            "INSERT OR REPLACE INTO warehouses(id, name, kind, member_id, branch_id, created_at, created_ms) VALUES(?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "name").orEmpty(), str(row, "kind") ?: MAIN, str(row, "member_id"),
                str(row, "branch_id"), at, msOf(at),
            ),
        )
    }

    private fun projectStock(row: JSONObject) {
        val productId = str(row, "product_id") ?: return
        val warehouseId = str(row, "warehouse_id") ?: return
        val id = str(row, "id") ?: stockId(productId, warehouseId)
        sql.exec(
            "INSERT OR REPLACE INTO product_stock(id, product_id, warehouse_id, qty, branch_id) VALUES(?,?,?,?,?)",
            listOf(id, productId, warehouseId, num(row, "qty"), str(row, "branch_id")),
        )
    }

    private fun projectTransfer(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val at = str(row, "created_at").orEmpty()
        sql.exec(
            """INSERT OR REPLACE INTO stock_transfers(id, from_warehouse, from_name, to_warehouse, to_name,
                    product_id, product_name, qty, status, note, created_at, done_at, created_ms)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            listOf(
                id, str(row, "from_warehouse"), str(row, "from_name"), str(row, "to_warehouse"),
                str(row, "to_name"), str(row, "product_id"), str(row, "product_name").orEmpty(),
                num(row, "qty"), str(row, "status") ?: REQUESTED, str(row, "note"), at,
                str(row, "done_at"), msOf(at),
            ),
        )
    }

    private fun msOf(at: String): Long? = try {
        if (at.isBlank()) null else Instant.parse(at).toEpochMilli()
    } catch (e: Exception) {
        null
    }

    private fun stockId(productId: String, warehouseId: String) = productId + "@" + warehouseId

    // ===================== المخازن =====================

    fun warehouses(): List<Warehouse> = sql.query(
        "SELECT id, COALESCE(name,''), COALESCE(kind,'main'), member_id, COALESCE(created_at,'') FROM warehouses ORDER BY created_ms, name",
        emptyList<String>(),
    ).map {
        Warehouse(it[0] as String, it[1] as? String ?: "", it[2] as? String ?: MAIN, it[3] as? String, it[4] as? String ?: "")
    }

    /** إضافة مخزن. الاسم مكرر بيترفض — مخزنين بنفس الاسم بيلخبطوا الأرصدة. */
    fun saveWarehouse(name: String, kind: String = MAIN, memberId: String? = null, id: String = java.util.UUID.randomUUID().toString()): String? {
        val clean = name.trim()
        if (clean.isBlank()) return "اكتب اسم المخزن"
        if (warehouses().any { it.id != id && it.name == clean }) return "فيه مخزن بالاسم ده"
        val at = Instant.now().toString()
        val o = JSONObject()
        o.put("id", id)
        o.put("name", clean)
        o.put("kind", if (kind == VEHICLE) VEHICLE else MAIN)
        o.put("member_id", memberId ?: JSONObject.NULL)
        o.put("created_at", at)
        sql.transaction {
            writeRow(WAREHOUSES, id, o)
            projectWarehouse(o)
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    /** حذف مخزن: بيترفض لو فيه رصيد — الرصيد ما يضيعش مع المخزن. */
    fun deleteWarehouse(id: String): String? {
        val qty = warehouseTotal(id)
        if (qty > 0.004) return "المخزن فيه رصيد ($qty) — انقله الأول"
        sql.transaction {
            deleteRow(WAREHOUSES, id)
            sql.exec("DELETE FROM warehouses WHERE id = ?", listOf(id))
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    fun warehouseName(id: String): String =
        warehouses().firstOrNull { it.id == id }?.name ?: ""

    // ===================== الأرصدة =====================

    fun stockOf(productId: String, warehouseId: String): Double =
        (sql.query("SELECT COALESCE(qty,0) FROM product_stock WHERE product_id = ? AND warehouse_id = ? LIMIT 1", listOf(productId, warehouseId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    fun warehouseTotal(warehouseId: String): Double =
        Money.round2((sql.query("SELECT COALESCE(SUM(qty),0) FROM product_stock WHERE warehouse_id = ?", listOf(warehouseId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0)

    /** إجمالي كل المخازن — الرقم اللي التحويل ما بيغيّرش فيه. */
    fun companyTotal(): Double =
        Money.round2((sql.query("SELECT COALESCE(SUM(qty),0) FROM product_stock", emptyList<String>())
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0)

    /** رصيد صنف في كل المخازن — الشاشة بتعرضه تحت اسم الصنف. */
    fun stockByWarehouse(productId: String): Map<String, Double> =
        sql.query(
            "SELECT warehouse_id, COALESCE(SUM(qty),0) FROM product_stock WHERE product_id = ? GROUP BY warehouse_id",
            listOf(productId),
        ).associate { (it[0] as? String ?: "") to ((it[1] as? Number)?.toDouble() ?: 0.0) }

    /** أصناف المخزن بالأحدث — الأصناف اللي ليها رصيد في المخزن ده. */
    fun stockPage(warehouseId: String, query: String? = null, offset: Int = 0, limit: Int = 50): List<StockRow> {
        val w = StringBuilder("s.warehouse_id = ?")
        val args = ArrayList<Any?>(listOf(warehouseId))
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like)
        }
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT s.product_id, COALESCE(p.name,''), COALESCE(SUM(s.qty),0)
               FROM product_stock s LEFT JOIN products p ON p.id = s.product_id
               WHERE $w
               GROUP BY s.product_id
               ORDER BY COALESCE(SUM(s.qty),0) DESC, p.name
               LIMIT ? OFFSET ?""",
            args,
        ).map { StockRow(it[0] as String, it[1] as? String ?: "", Money.round2((it[2] as? Number)?.toDouble() ?: 0.0)) }
    }

    fun stockCount(warehouseId: String, query: String? = null): Int {
        val w = StringBuilder("s.warehouse_id = ?")
        val args = ArrayList<Any?>(listOf(warehouseId))
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like)
        }
        return (sql.query(
            "SELECT COUNT(DISTINCT s.product_id) FROM product_stock s LEFT JOIN products p ON p.id = s.product_id WHERE $w",
            args,
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /** بحث الأصناف للتحويل: الاسم والكود، والرصيد في المخزن المصدر. */
    fun productsForTransfer(fromWarehouseId: String, query: String?, offset: Int = 0, limit: Int = 50): List<StockRow> {
        val args = ArrayList<Any?>()
        val w = StringBuilder("1=1")
        val q = query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ? OR COALESCE(p.barcode,'') LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like)
        }
        args.add(fromWarehouseId); args.add(limit); args.add(offset)
        return sql.query(
            """SELECT p.id, COALESCE(p.name,''), COALESCE((SELECT SUM(s.qty) FROM product_stock s
                        WHERE s.product_id = p.id AND s.warehouse_id = ?), 0)
               FROM products p WHERE $w ORDER BY p.name LIMIT ? OFFSET ?""",
            args,
        ).map { StockRow(it[0] as String, it[1] as? String ?: "", Money.round2((it[2] as? Number)?.toDouble() ?: 0.0)) }
    }

    // ===================== التحويل =====================

    data class TransferDraft(
        val fromId: String,
        val toId: String,
        val productId: String,
        val qty: Double,
        val note: String? = null,
    )

    /** **طلب تحويل**: بيتسجل من غير ما يلمس أي رصيد — الرصيد بيتحرك في التنفيذ بس. */
    fun requestTransfer(draft: TransferDraft, id: String = java.util.UUID.randomUUID().toString()): String? {
        if (draft.fromId.isBlank() || draft.toId.isBlank()) return "اختار المخزن المصدر والمستلم"
        if (draft.fromId == draft.toId) return "مش ينفع تحوّل لنفس المخزن"
        if (draft.productId.isBlank()) return "اختار الصنف"
        if (!(draft.qty > 0)) return "اكتب كمية صحيحة"
        val name = productName(draft.productId) ?: return "الصنف مش موجود"
        val o = JSONObject()
        o.put("id", id)
        o.put("from_warehouse", draft.fromId)
        o.put("from_name", warehouseName(draft.fromId))
        o.put("to_warehouse", draft.toId)
        o.put("to_name", warehouseName(draft.toId))
        o.put("product_id", draft.productId)
        o.put("product_name", name)
        o.put("qty", Money.round2(draft.qty))
        o.put("status", REQUESTED)
        o.put("note", draft.note ?: JSONObject.NULL)
        o.put("created_at", Instant.now().toString())
        o.put("created_by", "native")
        sql.transaction {
            writeRow(TRANSFERS, id, o)
            projectTransfer(o)
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    private fun productName(productId: String): String? =
        sql.query("SELECT COALESCE(name,'') FROM products WHERE id = ? LIMIT 1", listOf(productId))
            .firstOrNull()?.get(0) as? String

    /**
     * **تنفيذ التحويل**: بيتأكد إن المصدر فيه الكمية، بينقلها في `product_stock`، وبيكتب
     * **حركتين** في `stock_movements` — والطلب يتعلّم «اتنفّذ». التنفيذ مرة واحدة.
     */
    fun executeTransfer(id: String, at: String = Instant.now().toString()): String? {
        val t = transfer(id) ?: return "التحويل مش موجود"
        if (t.done) return "التحويل اتنفّذ خلاص"
        if (t.status == CANCELLED) return "التحويل ملغي"
        val productId = t.productId ?: return "التحويل مالوش صنف"
        val available = stockOf(productId, t.fromId)
        if (available + 0.0001 < t.qty) {
            return "المخزن المصدر فيه ${Money.round2(available)} بس — مش كفاية لتحويل ${Money.round2(t.qty)}"
        }
        sql.transaction {
            setStock(productId, t.fromId, Money.round2(available - t.qty))
            val toQty = stockOf(productId, t.toId)
            setStock(productId, t.toId, Money.round2(toQty + t.qty))
            movement(productId, t.fromId, -t.qty, "transfer_out", at)
            movement(productId, t.toId, t.qty, "transfer_in", at)
            val o = JSONObject()
            o.put("id", t.id)
            o.put("from_warehouse", t.fromId)
            o.put("from_name", t.fromName)
            o.put("to_warehouse", t.toId)
            o.put("to_name", t.toName)
            o.put("product_id", productId)
            o.put("product_name", t.productName)
            o.put("qty", Money.round2(t.qty))
            o.put("status", DONE)
            o.put("note", t.note ?: JSONObject.NULL)
            o.put("created_at", t.createdAt)
            o.put("done_at", at)
            writeRow(TRANSFERS, t.id, o)
            projectTransfer(o)
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    fun cancelTransfer(id: String): String? {
        val t = transfer(id) ?: return "التحويل مش موجود"
        if (t.done) return "التحويل اتنفّذ — مش ينفع يتلغي"
        if (t.status == CANCELLED) return null
        val o = JSONObject()
        o.put("id", t.id)
        o.put("from_warehouse", t.fromId)
        o.put("from_name", t.fromName)
        o.put("to_warehouse", t.toId)
        o.put("to_name", t.toName)
        o.put("product_id", t.productId ?: JSONObject.NULL)
        o.put("product_name", t.productName)
        o.put("qty", Money.round2(t.qty))
        o.put("status", CANCELLED)
        o.put("note", t.note ?: JSONObject.NULL)
        o.put("created_at", t.createdAt)
        o.put("done_at", JSONObject.NULL)
        sql.transaction {
            writeRow(TRANSFERS, t.id, o)
            projectTransfer(o)
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    /** رصيد مخزن لصنف: بيتكتب في `product_stock` وفي الملف بنفس الشكل. */
    private fun setStock(productId: String, warehouseId: String, qty: Double) {
        val id = stockId(productId, warehouseId)
        val o = JSONObject()
        o.put("id", id)
        o.put("product_id", productId)
        o.put("warehouse_id", warehouseId)
        o.put("qty", Money.round2(qty))
        writeRow(STOCK, id, o)
        projectStock(o)
    }

    /**
     * **حركة مخزون مسجّلة**: صف في `stock_movements` (جدول العرض) وفي الملف بنفس شكل الويب.
     * مفيش رصيد بيتغيّر في التحويل من غير الصفين دول.
     */
    private fun movement(productId: String, warehouseId: String, qty: Double, kind: String, at: String) {
        val id = java.util.UUID.randomUUID().toString()
        val o = JSONObject()
        o.put("id", id)
        o.put("product_id", productId)
        o.put("warehouse_id", warehouseId)
        o.put("qty", Money.round2(qty))
        o.put("kind", kind)
        o.put("created_at", at)
        sql.exec(
            "INSERT OR REPLACE INTO stock_movements(id, product_id, warehouse_id, qty, kind, created_at, created_ms) VALUES(?,?,?,?,?,?,?)",
            listOf(id, productId, warehouseId, Money.round2(qty), kind, at, msOf(at)),
        )
        appendRow(MOVEMENTS, o)
    }

    // ===================== سجل التحويلات =====================

    private val COLUMNS =
        "id, COALESCE(from_warehouse,''), COALESCE(from_name,''), COALESCE(to_warehouse,''), COALESCE(to_name,''), " +
            "product_id, COALESCE(product_name,''), COALESCE(qty,0), COALESCE(status,'requested'), " +
            "COALESCE(created_at,''), done_at, note"

    private fun transferRow(r: List<Any?>): Transfer = Transfer(
        id = r[0] as? String ?: "",
        fromId = r[1] as? String ?: "",
        fromName = (r[2] as? String ?: "").ifBlank { warehouseName(r[1] as? String ?: "") },
        toId = r[3] as? String ?: "",
        toName = (r[4] as? String ?: "").ifBlank { warehouseName(r[3] as? String ?: "") },
        productId = r[5] as? String,
        productName = r[6] as? String ?: "",
        qty = Money.round2((r[7] as? Number)?.toDouble() ?: 0.0),
        status = r[8] as? String ?: REQUESTED,
        createdAt = r[9] as? String ?: "",
        doneAt = r[10] as? String,
        note = r[11] as? String,
    )

    fun transfer(id: String): Transfer? =
        sql.query("SELECT $COLUMNS FROM stock_transfers WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()?.let { transferRow(it) }

    /** **سجل التحويلات**: الأحدث أول، والمطلوب فوق عشان يبان اللي محتاج تنفيذ. */
    fun transfers(status: String? = null, offset: Int = 0, limit: Int = 50): List<Transfer> {
        val w = StringBuilder("1=1")
        val args = ArrayList<Any?>()
        if (!status.isNullOrBlank() && status != "all") {
            w.append(" AND status = ?")
            args.add(status)
        }
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT $COLUMNS FROM stock_transfers WHERE $w
               ORDER BY CASE COALESCE(status,'requested') WHEN 'requested' THEN 0 WHEN 'done' THEN 1 ELSE 2 END,
                        COALESCE(created_ms,0) DESC, id DESC
               LIMIT ? OFFSET ?""",
            args,
        ).map { transferRow(it) }
    }

    fun transferCount(status: String? = null): Int {
        val w = StringBuilder("1=1")
        val args = ArrayList<Any?>()
        if (!status.isNullOrBlank() && status != "all") {
            w.append(" AND status = ?")
            args.add(status)
        }
        return (sql.query("SELECT COUNT(*) FROM stock_transfers WHERE $w", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /** حركات صنف في المخازن — الشاشة بتقول الحركة اللي ورا الرقم. */
    fun movements(productId: String, limit: Int = 50): List<Triple<String, Double, String>> =
        sql.query(
            "SELECT COALESCE(warehouse_id,''), COALESCE(qty,0), COALESCE(created_at,'') FROM stock_movements WHERE product_id = ? ORDER BY COALESCE(created_ms,0) DESC LIMIT ?",
            listOf(productId, limit),
        ).map { Triple(it[0] as? String ?: "", (it[1] as? Number)?.toDouble() ?: 0.0, it[2] as? String ?: "") }
}
