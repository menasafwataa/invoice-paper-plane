package com.almandoub.nativeapp

import org.json.JSONObject
import java.time.Instant

/**
 * **المخازن والتحويل** — أكتر من مخزن، رصيد كل صنف في كل مخزن، تحويل بين المخازن
 * (طلب + تنفيذ)، وسجل التحويلات.
 *
 * قواعد مينا اللي الملف ده بيحرسها:
 * - **مفيش رصيد بيتغيّر من غير حركة**: كل تحويل بيكتب **حركتين** في `stock_movements`
 *   (خارج من المخزن المصدر · داخل للمخزن المستلم).
 * - **الرصيد مشتق، مش مخزّن**: رصيد المخزن بيتحسب من الحركات + صفوف الافتتاح اللي جت مع
 *   الملف، والمخزن الأول شايل الباقي — فمجموع أرصدة المخازن لصنف = رصيد الصنف بالحرف،
 *   ومستحيل يتفرّقوا. التفصيل في قسم «الأرصدة» تحت.
 * - **التحويل بين المخازن ما بيغيّرش إجمالي الشركة**: نفس الكمية بتتنقل، فمجموع كل المخازن
 *   قبل التحويل = بعده بالحرف. (رصيد الصنف نفسه مش بيتلمس في التحويل.)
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
        /** شركة التحويل — بتفضل زي ما هي لما الطلب يتنفّذ أو يتلغي. */
        val companyId: String = "",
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
                created_at TEXT, created_ms INTEGER, company_id TEXT
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_stock (
                id TEXT PRIMARY KEY, product_id TEXT, warehouse_id TEXT, qty REAL, branch_id TEXT,
                company_id TEXT
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS stock_transfers (
                id TEXT PRIMARY KEY, from_warehouse TEXT, from_name TEXT, to_warehouse TEXT, to_name TEXT,
                product_id TEXT, product_name TEXT, qty REAL, status TEXT, note TEXT,
                created_at TEXT, done_at TEXT, created_ms INTEGER, company_id TEXT
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_stock_wh ON product_stock(warehouse_id, product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_stock_prod ON product_stock(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_transfer_day ON stock_transfers(created_at DESC)")
        // **عمود الشركة على جداول المخازن**: الجداول دي بتتعمل هنا مش في `BackupStore`، فالقاعدة
        // القديمة كانت بتفضل من غير العمود، والصفوف تتكتب من غير شركة (قرار مينا ١ يناير ٢٠٢٧).
        // **الصفوف اللي اتكتبت قبل العمود** بتاخد الشركة الأولى مرة واحدة (علامة
        // `company_stamp_warehouses`) — من غيرها تفضل يتيمة ومش بتظهر في أي شركة.
        val firstStamp = meta("company_stamp_warehouses") != "1"
        for (t in listOf(WAREHOUSES, STOCK, TRANSFERS, MOVEMENTS)) {
            try { sql.exec("ALTER TABLE " + t + " ADD COLUMN company_id TEXT DEFAULT 'main'") } catch (ignored: Throwable) {}
            if (firstStamp) {
                try {
                    sql.exec("UPDATE " + t + " SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''", listOf(DEFAULT_COMPANY_ID))
                } catch (ignored: Throwable) {}
            }
        }
        if (firstStamp) putMeta("company_stamp_warehouses", "1")
        ensureTableOrder(WAREHOUSES, STOCK, TRANSFERS, MOVEMENTS)
        dropLegacyStockRows()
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
            "INSERT OR REPLACE INTO warehouses(id, name, kind, member_id, branch_id, created_at, created_ms, company_id) VALUES(?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "name").orEmpty(), str(row, "kind") ?: MAIN, str(row, "member_id"),
                str(row, "branch_id"), at, msOf(at), companyOf(row),
            ),
        )
    }

    private fun projectStock(row: JSONObject) {
        val productId = str(row, "product_id") ?: return
        val warehouseId = str(row, "warehouse_id") ?: return
        val id = str(row, "id") ?: stockId(productId, warehouseId)
        sql.exec(
            "INSERT OR REPLACE INTO product_stock(id, product_id, warehouse_id, qty, branch_id, company_id) VALUES(?,?,?,?,?,?)",
            listOf(id, productId, warehouseId, num(row, "qty"), str(row, "branch_id"), companyOf(row)),
        )
    }

    private fun projectTransfer(row: JSONObject) {
        val id = row.optString("id").ifBlank { return }
        val at = str(row, "created_at").orEmpty()
        sql.exec(
            """INSERT OR REPLACE INTO stock_transfers(id, from_warehouse, from_name, to_warehouse, to_name,
                    product_id, product_name, qty, status, note, created_at, done_at, created_ms, company_id)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            listOf(
                id, str(row, "from_warehouse"), str(row, "from_name"), str(row, "to_warehouse"),
                str(row, "to_name"), str(row, "product_id"), str(row, "product_name").orEmpty(),
                num(row, "qty"), str(row, "status") ?: REQUESTED, str(row, "note"), at,
                str(row, "done_at"), msOf(at), companyOf(row),
            ),
        )
    }


    /** **شركة الصف**: اللي جاية مع الملف لو موجودة، وإلا الشركة النشطة (قرار مينا ١ يناير ٢٠٢٧). */
    private fun companyOf(row: JSONObject): String = str(row, "company_id") ?: store.companyId()


    /**
     * **شرط الشركة النشطة**: `company_id = ? OR company_id IS NULL`.
     *
     * الصف اللي لسه ما اتختمش بيتعرض بدل ما يختفي — مينا شغال بشركة واحدة، ومخزن أو رصيد مختفي
     * = رقم غلط. ولما كل الصفوف تتختم، الشرط يتشال من هنا في مكان واحد.
     */
    private fun companyClause(alias: String = ""): String {
        val col = if (alias.isEmpty()) "company_id" else alias + ".company_id"
        val id = store.companyId().replace("'", "''")
        return "(" + col + " = '" + id + "' OR " + col + " IS NULL)"
    }

    private fun msOf(at: String): Long? = try {
        if (at.isBlank()) null else Instant.parse(at).toEpochMilli()
    } catch (e: Exception) {
        null
    }

    private fun stockId(productId: String, warehouseId: String) = productId + "@" + warehouseId

    // ===================== المخازن =====================

    /** **الأحدث فوق** (قرار مينا ١٨ ديسمبر: الفواتير والحسابات والحاجات اللي زي دي الأحدث الأول). */
    fun warehouses(): List<Warehouse> = sql.query(
        "SELECT id, COALESCE(name,''), COALESCE(kind,'main'), member_id, COALESCE(created_at,'') FROM warehouses WHERE " + companyClause() + " ORDER BY COALESCE(created_ms,0) DESC, name",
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
        o.put("company_id", store.companyId())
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

    /**
     * **رقم المخزن مشتق، مش مخزّن.**
     *
     * - **إجمالي الشركة** لصنف = رصيد الصنف اللي كل الشاشات بتقراه
     *   (`qty_on_hand`، ولو لسه ما اتحسبش بيرجع لـ`qty`) — نفس رقم شاشة المخزون وكارت الصنف
     *   بالحرف. مفيش جمع تاني ولا نسخة تانية من الرقم.
     * - **رصيد أي مخزن** = صفوف الافتتاح اللي جت مع الملف (`product_stock`) + حركاته
     *   (`stock_movements`)، والمخزن **الأول** (الأقدم) شايل الباقي: إجمالي الصنف ناقص اللي
     *   متخصّص لمخازن تانية.
     *
     * يعني مجموع أرصدة المخازن لصنف = إجمالي الصنف **دايمًا**، ومفيش رقم مخزّن يقدر يتفرّق عن
     * الأصل: البيع والمرتجع والجرد بيغيّروا رصيد الصنف، والمخزن الأول بيتحرك معاهم في نفس اللحظة
     * اللي الشاشة بتقرا فيها. والتحويل بيكتب حركتين بس — مش بيلمس رصيد الصنف ولا إجماليه.
     *
     * المخزن الأول هو أول مخزن اتعمل، فبيستقبل الرصيد الحالي كله كرصيد افتتاحي من غير أي خطوة
     * ترحيل، والباقي بيتوزّع بالتحويل.
     */
    fun homeWarehouseId(): String? =
        sql.query(
            "SELECT id FROM warehouses WHERE " + companyClause() + " ORDER BY COALESCE(created_ms,0), COALESCE(name,''), id LIMIT 1",
            emptyList<String>(),
        ).firstOrNull()?.get(0) as? String

    /** صفوف التخصيص: افتتاح الملف + حركات المخزن — للمخازن والأصناف اللي لسه موجودة بس. */
    private val allocatedRows: String
        get() = """SELECT s.product_id AS product_id, s.warehouse_id AS warehouse_id, COALESCE(s.qty,0) AS qty
                     FROM product_stock s
                     JOIN warehouses w ON w.id = s.warehouse_id
                     JOIN products p ON p.id = s.product_id
                    WHERE """ + companyClause("s") + """
                   UNION ALL
                   SELECT m.product_id AS product_id, m.warehouse_id AS warehouse_id, COALESCE(m.qty,0) AS qty
                     FROM stock_movements m
                     JOIN warehouses w2 ON w2.id = m.warehouse_id
                     JOIN products p2 ON p2.id = m.product_id
                    WHERE """ + companyClause("m")

    /** اللي متخصّص لمخازن غير المخزن الأول، صنف صنف. */
    private val allocatedElsewhereRows: String
        get() = "SELECT product_id, SUM(qty) AS s FROM ($allocatedRows) WHERE warehouse_id <> ? GROUP BY product_id"

    /** اللي متخصّص لمخزن واحد، صنف صنف. */
    private val allocatedInRows: String
        get() = "SELECT product_id, SUM(qty) AS s FROM ($allocatedRows) WHERE warehouse_id = ? GROUP BY product_id"

    /**
     * **صفوف تخصيص صنف واحد** — الاستعلام بيدخل بالفهرس على `product_id` بدل ما يلف على كل
     * الحركات، عشان فتح كارت صنف أو تحويل ما يتأثرش بكتر البيانات.
     */
    private val allocOfProductRows: String
        get() = """SELECT s.warehouse_id AS warehouse_id, COALESCE(s.qty,0) AS qty
                     FROM product_stock s JOIN warehouses w ON w.id = s.warehouse_id
                    WHERE s.product_id = ? AND """ + companyClause("s") + """
                   UNION ALL
                   SELECT m.warehouse_id AS warehouse_id, COALESCE(m.qty,0) AS qty
                     FROM stock_movements m JOIN warehouses w2 ON w2.id = m.warehouse_id
                    WHERE m.product_id = ? AND """ + companyClause("m")

    /** رصيد الصنف اللي الشاشات بتقراه — نفس رقم شاشة المخزون. */
    private fun productQty(productId: String): Double =
        (sql.query("SELECT COALESCE(qty_on_hand, COALESCE(qty,0)) FROM products WHERE id = ? LIMIT 1", listOf(productId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    /** إجمالي كل الأصناف — نفس مجموع أرصدة شاشة المخزون. */
    private fun companyQty(): Double =
        (sql.query("SELECT COALESCE(SUM(COALESCE(qty_on_hand, COALESCE(qty,0))),0) FROM products WHERE " + companyClause(), emptyList<String>())
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    private fun allocatedElsewhere(productId: String, homeId: String): Double =
        (sql.query(
            "SELECT COALESCE(SUM(qty),0) FROM ($allocOfProductRows) WHERE warehouse_id <> ?",
            listOf(productId, productId, homeId),
        ).firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    private fun allocatedIn(productId: String, warehouseId: String): Double =
        (sql.query(
            "SELECT COALESCE(SUM(qty),0) FROM ($allocOfProductRows) WHERE warehouse_id = ?",
            listOf(productId, productId, warehouseId),
        ).firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    /** رصيد صنف في مخزن: مشتق من الحركات، والمخزن الأول شايل الباقي. */
    fun stockOf(productId: String, warehouseId: String): Double {
        val home = homeWarehouseId() ?: return 0.0
        return Money.round2(
            if (warehouseId == home) productQty(productId) - allocatedElsewhere(productId, home)
            else allocatedIn(productId, warehouseId),
        )
    }

    fun warehouseTotal(warehouseId: String): Double {
        val home = homeWarehouseId() ?: return 0.0
        val raw = if (warehouseId == home) {
            companyQty() - ((sql.query("SELECT COALESCE(SUM(qty),0) FROM ($allocatedRows) WHERE warehouse_id <> ?", listOf(home))
                .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0)
        } else {
            (sql.query("SELECT COALESCE(SUM(qty),0) FROM ($allocatedRows) WHERE warehouse_id = ?", listOf(warehouseId))
                .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        }
        return Money.round2(raw)
    }

    /**
     * **إجمالي الشركة = مجموع اللي معروض في كل مخزن** (قرار مينا، ١ يناير ٢٠٢٧).
     *
     * قبل كده كان `round2(companyQty())` — رقم مستقل، والمخازن كل واحد بيتقرّب لوحده، فممكن
     * مجموع المخازن يختلف عن الإجمالي بقرش في صنف بكسر. دلوقتي الرقم مصدره واحد: المخازن نفسها،
     * فالشاشة ما تقدرش تعرض مجموع مش مطابق.
     */
    fun companyTotal(): Double {
        val list = warehouses()
        if (list.isEmpty()) return 0.0
        var sum = 0.0
        for (w in list) sum += warehouseTotal(w.id)
        return Money.round2(sum)
    }

    /** رصيد صنف في كل المخازن — الشاشة بتعرضه تحت اسم الصنف. */
    fun stockByWarehouse(productId: String): Map<String, Double> {
        val home = homeWarehouseId() ?: return emptyMap()
        val out = LinkedHashMap<String, Double>()
        for (w in warehouses()) out[w.id] = 0.0
        for (r in sql.query(
            "SELECT warehouse_id, COALESCE(SUM(qty),0) FROM ($allocOfProductRows) GROUP BY warehouse_id",
            listOf(productId, productId),
        )) {
            val id = r[0] as? String ?: continue
            if (id == home) continue
            out[id] = Money.round2((r[1] as? Number)?.toDouble() ?: 0.0)
        }
        out[home] = Money.round2(productQty(productId) - allocatedElsewhere(productId, home))
        return out
    }

    /** أصناف المخزن بالأحدث — الأصناف اللي ليها رصيد في المخزن ده. */
    fun stockPage(warehouseId: String, query: String? = null, offset: Int = 0, limit: Int = 50): List<StockRow> {
        val home = homeWarehouseId() ?: return emptyList()
        val q = query?.trim().orEmpty()
        val like = "%$q%"
        if (warehouseId == home) {
            val search = if (q.isEmpty()) "" else " WHERE (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)"
            val args = ArrayList<Any?>(listOf(home))
            if (q.isNotEmpty()) {
                args.add(like); args.add(like)
            }
            args.add(limit); args.add(offset)
            return sql.query(
                """SELECT id, name, qty FROM (
                       SELECT p.id AS id, COALESCE(p.name,'') AS name,
                              COALESCE(p.qty_on_hand, COALESCE(p.qty,0)) - COALESCE(a.s,0) AS qty
                       FROM products p LEFT JOIN ($allocatedElsewhereRows) a ON a.product_id = p.id$search
                   ) WHERE ABS(qty) > 0.0001
                   ORDER BY qty DESC, name
                   LIMIT ? OFFSET ?""",
                args,
            ).map { StockRow(it[0] as String, it[1] as? String ?: "", Money.round2((it[2] as? Number)?.toDouble() ?: 0.0)) }
        }
        val search = if (q.isEmpty()) "" else " AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)"
        val args = ArrayList<Any?>(listOf(warehouseId))
        if (q.isNotEmpty()) {
            args.add(like); args.add(like)
        }
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT a.product_id, COALESCE(p.name,''), SUM(a.qty)
               FROM ($allocatedRows) a LEFT JOIN products p ON p.id = a.product_id
               WHERE a.warehouse_id = ?$search
               GROUP BY a.product_id
               HAVING ABS(SUM(a.qty)) > 0.0001
               ORDER BY SUM(a.qty) DESC, p.name
               LIMIT ? OFFSET ?""",
            args,
        ).map { StockRow(it[0] as String, it[1] as? String ?: "", Money.round2((it[2] as? Number)?.toDouble() ?: 0.0)) }
    }

    fun stockCount(warehouseId: String, query: String? = null): Int {
        val home = homeWarehouseId() ?: return 0
        val q = query?.trim().orEmpty()
        val like = "%$q%"
        val args = ArrayList<Any?>(listOf(if (warehouseId == home) home else warehouseId))
        val inner: String
        if (warehouseId == home) {
            val search = if (q.isEmpty()) "" else " WHERE (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)"
            if (q.isNotEmpty()) {
                args.add(like); args.add(like)
            }
            inner = """SELECT p.id AS id, COALESCE(p.qty_on_hand, COALESCE(p.qty,0)) - COALESCE(a.s,0) AS qty
                        FROM products p LEFT JOIN ($allocatedElsewhereRows) a ON a.product_id = p.id$search"""
        } else {
            val search = if (q.isEmpty()) "" else " AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ?)"
            if (q.isNotEmpty()) {
                args.add(like); args.add(like)
            }
            inner = """SELECT a.product_id AS id, SUM(a.qty) AS qty
                        FROM ($allocatedRows) a LEFT JOIN products p ON p.id = a.product_id
                        WHERE a.warehouse_id = ?$search GROUP BY a.product_id"""
        }
        return (sql.query("SELECT COUNT(*) FROM ($inner) WHERE ABS(qty) > 0.0001", args)
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    /** بحث الأصناف للتحويل: الاسم والكود، والرصيد في المخزن المصدر. */
    fun productsForTransfer(fromWarehouseId: String, query: String?, offset: Int = 0, limit: Int = 50): List<StockRow> {
        val home = homeWarehouseId() ?: return emptyList()
        val q = query?.trim().orEmpty()
        val like = "%$q%"
        val w = StringBuilder("1=1")
        val tail = ArrayList<Any?>()
        if (q.isNotEmpty()) {
            w.append(" AND (COALESCE(p.name,'') LIKE ? OR COALESCE(p.code,'') LIKE ? OR COALESCE(p.barcode,'') LIKE ?)")
            tail.add(like); tail.add(like); tail.add(like)
        }
        val args = ArrayList<Any?>()
        val sqlText = if (fromWarehouseId == home) {
            args.add(home)
            args.addAll(tail)
            """SELECT p.id, COALESCE(p.name,''),
                      COALESCE(p.qty_on_hand, COALESCE(p.qty,0)) - COALESCE(a.s,0)
               FROM products p LEFT JOIN ($allocatedElsewhereRows) a ON a.product_id = p.id
               WHERE $w ORDER BY p.name LIMIT ? OFFSET ?"""
        } else {
            args.add(fromWarehouseId)
            args.addAll(tail)
            """SELECT p.id, COALESCE(p.name,''), COALESCE(a.s,0)
               FROM products p LEFT JOIN ($allocatedInRows) a ON a.product_id = p.id
               WHERE $w ORDER BY p.name LIMIT ? OFFSET ?"""
        }
        args.add(limit); args.add(offset)
        return sql.query(sqlText, args)
            .map { StockRow(it[0] as String, it[1] as? String ?: "", Money.round2((it[2] as? Number)?.toDouble() ?: 0.0)) }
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
        if (warehouses().none { it.id == draft.fromId }) return "المخزن المصدر مش موجود"
        if (warehouses().none { it.id == draft.toId }) return "المخزن المستلم مش موجود"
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
        o.put("company_id", store.companyId())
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
     * **تنفيذ التحويل**: بيتأكد إن المصدر فيه الكمية، وبيكتب **حركتين** في `stock_movements`
     * (خارج من المصدر · داخل للمستلم) — والطلب يتعلّم «اتنفّذ». التنفيذ مرة واحدة.
     * رصيد الصنف وإجمالي الشركة ما بيتلمسوش: الكمية بتتوزّع بس.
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
            o.put("company_id", if (t.companyId.isBlank()) store.companyId() else t.companyId)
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
        o.put("company_id", if (t.companyId.isBlank()) store.companyId() else t.companyId)
        sql.transaction {
            writeRow(TRANSFERS, t.id, o)
            projectTransfer(o)
            putMeta(SIG, chunkSignature(WAREHOUSES, STOCK, TRANSFERS))
        }
        return null
    }

    /**
     * **تنضيف صفوف الرصيد القديمة**: قبل التعديل ده كان التحويل بيكتب رصيد مطلق في
     * `product_stock` بمعرّف `صنف@مخزن`. الرصيد بقى مشتق من الحركات، فالصفوف دي كانت هتحسب
     * التحويل مرتين. بتتشال مرة واحدة، ومعرّفها هو اللي بيميّزها عن صفوف الافتتاح اللي جت
     * مع ملف البرنامج. وبعد أي استعادة القاعدة بتبقى جديدة والعلم مش موجود، فبتتشال تاني
     * لو النسخة القديمة رجّعتها — وده مأمون لأن مفيش صف جديد بيتكتب بالمعرّف ده.
     */
    private fun dropLegacyStockRows() {
        if (meta("stock_rows_v2") == "1") return
        val legacy = rowsOf(STOCK)
            .filter { it.optString("product_id").isNotBlank() && it.optString("warehouse_id").isNotBlank() }
            .filter { it.optString("id") == stockId(it.optString("product_id"), it.optString("warehouse_id")) }
            .map { it.optString("id") }
        sql.transaction {
            for (id in legacy) deleteRow(STOCK, id)
            putMeta("stock_rows_v2", "1")
        }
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
        o.put("company_id", store.companyId())
        sql.exec(
            "INSERT OR REPLACE INTO stock_movements(id, product_id, warehouse_id, qty, kind, created_at, created_ms, company_id) VALUES(?,?,?,?,?,?,?,?)",
            listOf(id, productId, warehouseId, Money.round2(qty), kind, at, msOf(at), store.companyId()),
        )
        appendRow(MOVEMENTS, o)
    }

    // ===================== سجل التحويلات =====================

    private val COLUMNS =
        "id, COALESCE(from_warehouse,''), COALESCE(from_name,''), COALESCE(to_warehouse,''), COALESCE(to_name,''), " +
            "product_id, COALESCE(product_name,''), COALESCE(qty,0), COALESCE(status,'requested'), " +
            "COALESCE(created_at,''), done_at, note, COALESCE(company_id,'')"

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
        companyId = r[12] as? String ?: "",
    )

    fun transfer(id: String): Transfer? =
        sql.query("SELECT $COLUMNS FROM stock_transfers WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()?.let { transferRow(it) }

    /** **سجل التحويلات**: الأحدث أول، والمطلوب فوق عشان يبان اللي محتاج تنفيذ. */
    fun transfers(status: String? = null, offset: Int = 0, limit: Int = 50): List<Transfer> {
        val w = StringBuilder("1=1 AND " + companyClause())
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
        val w = StringBuilder("1=1 AND " + companyClause())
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
            "SELECT COALESCE(warehouse_id,''), COALESCE(qty,0), COALESCE(created_at,'') FROM stock_movements WHERE product_id = ? AND " + companyClause() + " ORDER BY COALESCE(created_ms,0) DESC LIMIT ?",
            listOf(productId, limit),
        ).map { Triple(it[0] as? String ?: "", (it[1] as? Number)?.toDouble() ?: 0.0, it[2] as? String ?: "") }
}
